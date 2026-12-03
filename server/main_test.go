package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sort"
	"strings"
	"sync"
	"testing"
)

// memoryStore is a Store kept in memory, for tests.
type memoryStore struct {
	mu    sync.Mutex
	seq   int64
	files map[string]map[string]Change
}

func newMemoryStore() *memoryStore { return &memoryStore{files: map[string]map[string]Change{}} }

func (m *memoryStore) Ping(context.Context) error { return nil }

func (m *memoryStore) Changes(_ context.Context, vault string, since int64, limit int) ([]Change, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	var out []Change
	for _, c := range m.files[vault] {
		if c.Seq > since {
			out = append(out, c)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Seq < out[j].Seq })
	if len(out) > limit {
		out = out[:limit]
	}
	return out, nil
}

func (m *memoryStore) Apply(_ context.Context, vault string, changes []Change) (int64, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.files[vault] == nil {
		m.files[vault] = map[string]Change{}
	}
	for _, c := range changes {
		m.seq++
		c.Seq = m.seq
		m.files[vault][c.Path] = c
	}
	return m.seq, nil
}

const hash = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
const vaultID = "0b9a7f3e-1c2d-4e5f-8a9b-0c1d2e3f4a5b"

func str(s string) *string { return &s }

func TestValidation(t *testing.T) {
	for _, p := range []string{"", "/abs", "../x", "a/../b", "a//b", "a\\b", "a/./b"} {
		if ValidPath(p) {
			t.Errorf("path %q should be rejected", p)
		}
	}
	for _, p := range []string{"a.md", "Project/Board.md", ".obsidian/app.json"} {
		if !ValidPath(p) {
			t.Errorf("path %q should be accepted", p)
		}
	}
	if ValidVaultID("x") || ValidVaultID("a/b/c/d/e/f") || !ValidVaultID(vaultID) {
		t.Error("vault id validation is wrong")
	}
}

func TestNormalizeChanges(t *testing.T) {
	out, err := NormalizeChanges([]Change{
		{Path: "a.md", Hash: hash, Content: str("v1")},
		{Path: "b.md", Deleted: true, Content: str("ignored"), Hash: "x"},
		{Path: "a.md", Hash: hash, Content: str("v2")},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(out) != 2 || *out[0].Content != "v2" || out[0].Encoding != "utf8" {
		t.Fatalf("unexpected result: %+v", out)
	}
	if out[1].Content != nil || out[1].Hash != "" {
		t.Fatalf("deletions should carry no content: %+v", out[1])
	}
	bad := [][]Change{
		nil,
		{{Path: "../x", Hash: hash, Content: str("x")}},
		{{Path: "a.md", Hash: "short", Content: str("x")}},
		{{Path: "a.md", Hash: hash}},
		{{Path: "a.md", Hash: hash, Content: str("x"), Encoding: "gzip"}},
	}
	for i, b := range bad {
		if _, err := NormalizeChanges(b); err == nil {
			t.Errorf("case %d should fail", i)
		}
	}
}

type memCache struct{ heads map[string]int64 }

func (c *memCache) Head(_ context.Context, v string) (int64, bool) {
	h, ok := c.heads[v]
	return h, ok
}
func (c *memCache) SetHead(_ context.Context, v string, s int64) { c.heads[v] = s }

func TestFeed(t *testing.T) {
	store := newMemoryStore()
	srv := &Server{store: store, cache: &memCache{heads: map[string]int64{}}, token: "secret"}
	h := srv.routes()
	url := "/api/v1/vaults/" + vaultID + "/changes"

	do := func(method, target, body, token string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, target, strings.NewReader(body))
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	if rec := do(http.MethodGet, url, "", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", rec.Code)
	}
	if rec := do(http.MethodGet, "/api/v1/vaults/bad!/changes", "", "secret"); rec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for a bad vault id, got %d", rec.Code)
	}

	push, _ := json.Marshal(map[string]any{"changes": []Change{
		{Path: "Web/Board.md", Hash: hash, Content: str("## To do")},
		{Path: "img.png", Hash: hash, Content: str("AQID"), Encoding: "base64"},
	}})
	rec := do(http.MethodPost, url, string(push), "secret")
	if rec.Code != http.StatusOK {
		t.Fatalf("push failed: %d %s", rec.Code, rec.Body)
	}

	var feed struct {
		Changes []Change `json:"changes"`
		Cursor  int64    `json:"cursor"`
	}
	rec = do(http.MethodGet, url+"?since=0", "", "secret")
	if err := json.Unmarshal(rec.Body.Bytes(), &feed); err != nil {
		t.Fatal(err)
	}
	if len(feed.Changes) != 2 || feed.Cursor != 2 || feed.Changes[1].Encoding != "base64" {
		t.Fatalf("unexpected feed: %+v", feed)
	}

	// Up to date: answered from the cache.
	rec = do(http.MethodGet, url+"?since=2", "", "secret")
	if !bytes.Contains(rec.Body.Bytes(), []byte(`"changes":[]`)) {
		t.Fatalf("expected no changes, got %s", rec.Body)
	}

	// A deletion moves the file to the end of the feed.
	del, _ := json.Marshal(map[string]any{"changes": []Change{{Path: "Web/Board.md", Deleted: true}}})
	do(http.MethodPost, url, string(del), "secret")
	rec = do(http.MethodGet, url+"?since=2", "", "secret")
	_ = json.Unmarshal(rec.Body.Bytes(), &feed)
	if len(feed.Changes) != 1 || !feed.Changes[0].Deleted || feed.Cursor != 3 {
		t.Fatalf("unexpected feed after delete: %+v", feed)
	}

	// Vaults are separate.
	rec = do(http.MethodGet, "/api/v1/vaults/another-vault-id/changes", "", "secret")
	_ = json.Unmarshal(rec.Body.Bytes(), &feed)
	if len(feed.Changes) != 0 {
		t.Fatal("vaults leaked into each other")
	}
}

func TestHealthAndCORS(t *testing.T) {
	srv := &Server{store: newMemoryStore()}
	rec := httptest.NewRecorder()
	srv.routes().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/health", nil))
	if rec.Code != http.StatusOK || rec.Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Fatalf("health: %d %v", rec.Code, rec.Header())
	}
	rec = httptest.NewRecorder()
	srv.routes().ServeHTTP(rec, httptest.NewRequest(http.MethodOptions, "/api/v1/vaults/x/changes", nil))
	if rec.Code != http.StatusNoContent {
		t.Fatalf("preflight: %d", rec.Code)
	}
}
