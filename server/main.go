// Shipyard sync server: keeps a change feed of vault files so several
// devices can sync the same vault. Files are stored in PostgreSQL; Redis
// (optional) caches each vault's latest change number so idle devices
// polling for changes do not hit the database.
//
//	GET  /health
//	GET  /api/v1/vaults/{vault}/changes?since=N&limit=M
//	POST /api/v1/vaults/{vault}/changes   {"changes": [...]}
//
// Set SHIPYARD_TOKEN to require "Authorization: Bearer <token>".
package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
)

const version = "2.0.0"

func main() {
	ctx := context.Background()

	dbURL := getEnv("DATABASE_URL", "postgres://postgres:postgres@localhost:5432/shipyard?sslmode=disable")
	pool, err := pgxpool.New(ctx, dbURL)
	if err != nil {
		log.Fatalf("failed to connect to postgres: %v", err)
	}
	if err := pool.Ping(ctx); err != nil {
		log.Fatalf("postgres ping failed: %v", err)
	}
	store := &PostgresStore{db: pool}
	if err := store.EnsureSchema(ctx); err != nil {
		log.Fatalf("failed to ensure schema: %v", err)
	}

	var cache HeadCache
	if addr := os.Getenv("REDIS_ADDR"); addr != "" {
		client := redis.NewClient(&redis.Options{
			Addr:     addr,
			Password: os.Getenv("REDIS_PASSWORD"),
			DB:       getEnvAsInt("REDIS_DB", 0),
		})
		if err := client.Ping(ctx).Err(); err != nil {
			log.Printf("warning: redis unavailable, continuing without it: %v", err)
		} else {
			cache = &RedisCache{client: client}
		}
	}

	srv := &Server{store: store, cache: cache, token: os.Getenv("SHIPYARD_TOKEN"), started: time.Now().UTC()}
	if srv.token == "" {
		log.Printf("warning: SHIPYARD_TOKEN is not set; anyone who can reach this server can read and write vaults")
	}
	port := getEnv("PORT", "8080")
	log.Printf("shipyard sync server %s listening on :%s", version, port)
	if err := http.ListenAndServe(":"+port, srv.routes()); err != nil {
		log.Fatalf("server stopped: %v", err)
	}
}

// ── Model ──

// Change is one file's state in the feed.
type Change struct {
	Path     string  `json:"path"`
	Hash     string  `json:"hash"`
	Deleted  bool    `json:"deleted"`
	Content  *string `json:"content,omitempty"`
	Encoding string  `json:"encoding,omitempty"`
	Seq      int64   `json:"seq,omitempty"`
}

// Store keeps the latest version of every file per vault, each stamped
// with an increasing change number.
type Store interface {
	Changes(ctx context.Context, vault string, since int64, limit int) ([]Change, error)
	Apply(ctx context.Context, vault string, changes []Change) (int64, error)
	Ping(ctx context.Context) error
}

// HeadCache remembers the latest change number of each vault.
type HeadCache interface {
	Head(ctx context.Context, vault string) (int64, bool)
	SetHead(ctx context.Context, vault string, seq int64)
}

const (
	maxBody      = 64 << 20
	maxPathLen   = 1024
	defaultLimit = 5000
	maxLimit     = 20000
)

// ValidVaultID accepts the UUIDs the app creates and similar simple ids.
func ValidVaultID(id string) bool {
	if len(id) < 8 || len(id) > 64 {
		return false
	}
	for _, c := range id {
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '-' || c == '_') {
			return false
		}
	}
	return true
}

// ValidPath accepts vault-relative paths without "..", "." or empty parts.
func ValidPath(p string) bool {
	if p == "" || len(p) > maxPathLen || strings.ContainsAny(p, "\\\x00") || strings.HasPrefix(p, "/") {
		return false
	}
	for _, part := range strings.Split(p, "/") {
		if part == "" || part == "." || part == ".." {
			return false
		}
	}
	return true
}

// NormalizeChanges checks a pushed batch and keeps the last change per path.
func NormalizeChanges(in []Change) ([]Change, error) {
	if len(in) == 0 {
		return nil, errors.New("no changes")
	}
	last := map[string]int{}
	out := make([]Change, 0, len(in))
	for _, c := range in {
		if !ValidPath(c.Path) {
			return nil, errors.New("invalid path: " + strconv.Quote(c.Path))
		}
		if c.Deleted {
			c.Content = nil
			c.Hash = ""
			c.Encoding = ""
		} else {
			if c.Content == nil {
				return nil, errors.New("missing content for " + c.Path)
			}
			if len(c.Hash) != 64 {
				return nil, errors.New("invalid hash for " + c.Path)
			}
			if c.Encoding == "" {
				c.Encoding = "utf8"
			}
			if c.Encoding != "utf8" && c.Encoding != "base64" {
				return nil, errors.New("invalid encoding for " + c.Path)
			}
		}
		c.Seq = 0
		if i, ok := last[c.Path]; ok {
			out[i] = c
			continue
		}
		last[c.Path] = len(out)
		out = append(out, c)
	}
	return out, nil
}

// ── HTTP ──

type Server struct {
	store   Store
	cache   HeadCache
	token   string
	started time.Time
}

func (s *Server) routes() http.Handler {
	r := chi.NewRouter()
	r.Use(corsMiddleware)
	r.Use(middleware.RequestID, middleware.RealIP, middleware.Recoverer, middleware.Timeout(60*time.Second))
	r.Get("/health", s.handleHealth)
	r.Get("/", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "version": version})
	})
	r.Group(func(r chi.Router) {
		r.Use(s.auth)
		r.Get("/api/v1/vaults/{vault}/changes", s.handleChanges)
		r.Post("/api/v1/vaults/{vault}/changes", s.handlePush)
	})
	return r
}

func (s *Server) auth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.token != "" {
			got := strings.TrimSpace(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "))
			if subtle.ConstantTimeCompare([]byte(got), []byte(s.token)) != 1 {
				writeError(w, http.StatusUnauthorized, errors.New("invalid or missing token"))
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	status := http.StatusOK
	db := "ok"
	if err := s.store.Ping(ctx); err != nil {
		status = http.StatusServiceUnavailable
		db = err.Error()
	}
	writeJSON(w, status, map[string]any{
		"status":   map[bool]string{true: "ok", false: "degraded"}[status == http.StatusOK],
		"version":  version,
		"database": db,
		"cache":    s.cache != nil,
		"uptime":   time.Since(s.started).Round(time.Second).String(),
	})
}

func (s *Server) vault(w http.ResponseWriter, r *http.Request) (string, bool) {
	id := chi.URLParam(r, "vault")
	if !ValidVaultID(id) {
		writeError(w, http.StatusBadRequest, errors.New("invalid vault id"))
		return "", false
	}
	return id, true
}

func (s *Server) handleChanges(w http.ResponseWriter, r *http.Request) {
	vault, ok := s.vault(w, r)
	if !ok {
		return
	}
	since, err := strconv.ParseInt(r.URL.Query().Get("since"), 10, 64)
	if err != nil || since < 0 {
		since = 0
	}
	limit, err := strconv.Atoi(r.URL.Query().Get("limit"))
	if err != nil || limit <= 0 || limit > maxLimit {
		limit = defaultLimit
	}
	// Up to date: answer from the cache without touching the database.
	if s.cache != nil {
		if head, ok := s.cache.Head(r.Context(), vault); ok && since >= head {
			writeJSON(w, http.StatusOK, map[string]any{"changes": []Change{}, "cursor": since})
			return
		}
	}
	changes, err := s.store.Changes(r.Context(), vault, since, limit)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	cursor := since
	if n := len(changes); n > 0 {
		cursor = changes[n-1].Seq
	}
	if changes == nil {
		changes = []Change{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"changes": changes, "cursor": cursor})
}

func (s *Server) handlePush(w http.ResponseWriter, r *http.Request) {
	vault, ok := s.vault(w, r)
	if !ok {
		return
	}
	var body struct {
		Changes []Change `json:"changes"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody))
	if err := dec.Decode(&body); err != nil {
		writeError(w, http.StatusBadRequest, errors.New("invalid JSON body"))
		return
	}
	changes, err := NormalizeChanges(body.Changes)
	if err != nil {
		writeError(w, http.StatusBadRequest, err)
		return
	}
	head, err := s.store.Apply(r.Context(), vault, changes)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err)
		return
	}
	if s.cache != nil {
		s.cache.SetHead(r.Context(), vault, head)
	}
	writeJSON(w, http.StatusOK, map[string]any{"applied": len(changes), "cursor": head})
}

// ── PostgreSQL ──

type PostgresStore struct {
	db *pgxpool.Pool
}

func (p *PostgresStore) EnsureSchema(ctx context.Context) error {
	_, err := p.db.Exec(ctx, `
        CREATE SEQUENCE IF NOT EXISTS vault_change_seq;
        CREATE TABLE IF NOT EXISTS vault_files (
            vault_id   TEXT NOT NULL,
            path       TEXT NOT NULL,
            hash       TEXT NOT NULL DEFAULT '',
            content    TEXT,
            encoding   TEXT NOT NULL DEFAULT 'utf8',
            deleted    BOOLEAN NOT NULL DEFAULT false,
            seq        BIGINT NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            PRIMARY KEY (vault_id, path)
        );
        CREATE INDEX IF NOT EXISTS idx_vault_files_seq ON vault_files (vault_id, seq);
    `)
	return err
}

func (p *PostgresStore) Ping(ctx context.Context) error { return p.db.Ping(ctx) }

func (p *PostgresStore) Changes(ctx context.Context, vault string, since int64, limit int) ([]Change, error) {
	rows, err := p.db.Query(ctx, `
        SELECT path, hash, deleted, content, encoding, seq
        FROM vault_files WHERE vault_id = $1 AND seq > $2
        ORDER BY seq LIMIT $3`, vault, since, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Change
	for rows.Next() {
		var c Change
		if err := rows.Scan(&c.Path, &c.Hash, &c.Deleted, &c.Content, &c.Encoding, &c.Seq); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

func (p *PostgresStore) Apply(ctx context.Context, vault string, changes []Change) (int64, error) {
	tx, err := p.db.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)
	var head int64
	for _, c := range changes {
		err := tx.QueryRow(ctx, `
            INSERT INTO vault_files (vault_id, path, hash, content, encoding, deleted, seq, updated_at)
            VALUES ($1, $2, $3, $4, $5, $6, nextval('vault_change_seq'), now())
            ON CONFLICT (vault_id, path) DO UPDATE SET
                hash = EXCLUDED.hash, content = EXCLUDED.content, encoding = EXCLUDED.encoding,
                deleted = EXCLUDED.deleted, seq = EXCLUDED.seq, updated_at = now()
            RETURNING seq`,
			vault, c.Path, c.Hash, c.Content, c.Encoding, c.Deleted).Scan(&head)
		if err != nil {
			return 0, err
		}
	}
	return head, tx.Commit(ctx)
}

// ── Redis ──

type RedisCache struct {
	client *redis.Client
}

func (c *RedisCache) key(vault string) string { return "shipyard:head:" + vault }

func (c *RedisCache) Head(ctx context.Context, vault string) (int64, bool) {
	v, err := c.client.Get(ctx, c.key(vault)).Int64()
	return v, err == nil
}

func (c *RedisCache) SetHead(ctx context.Context, vault string, seq int64) {
	c.client.Set(ctx, c.key(vault), seq, 24*time.Hour)
}

// ── Helpers ──

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeError(w http.ResponseWriter, status int, err error) {
	writeJSON(w, status, map[string]any{"error": err.Error()})
}

func getEnv(key, fallback string) string {
	val := strings.TrimSpace(os.Getenv(key))
	if val == "" {
		return fallback
	}
	return val
}

func getEnvAsInt(key string, fallback int) int {
	n, err := strconv.Atoi(strings.TrimSpace(os.Getenv(key)))
	if err != nil {
		return fallback
	}
	return n
}

func corsMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
		w.Header().Set("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}
