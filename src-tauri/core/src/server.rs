//! Shares a local vault over the network so other Shipyard instances can
//! open it by IP address.
//!
//! Endpoints (JSON over HTTP):
//! - `GET  /health`      liveness check, no token needed
//! - `GET  /api/info`    vault name and protocol version
//! - `POST /api/call`    body: a [`VaultOp`], returns `{ "ok": true, "data": ... }`
//!
//! Every `/api` request must carry `Authorization: Bearer <token>`.

use serde_json::{json, Value};
use std::io::Read;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::Duration;
use tiny_http::{Header, Method, Request, Response, Server};

use crate::{execute, Error, Result, Vault, VaultOp};

const MAX_BODY_BYTES: u64 = 64 * 1024 * 1024;
const WORKERS: usize = 4;

#[derive(Debug, Clone)]
pub struct ServerConfig {
    /// Interface to bind, e.g. `0.0.0.0` for all networks or `127.0.0.1`.
    pub host: String,
    pub port: u16,
    pub token: String,
    pub read_only: bool,
}

pub struct ServerHandle {
    addr: SocketAddr,
    stop: Arc<AtomicBool>,
    workers: Vec<JoinHandle<()>>,
    pub config: ServerConfig,
}

impl ServerHandle {
    pub fn port(&self) -> u16 {
        self.addr.port()
    }

    pub fn stop(mut self) {
        self.shutdown();
    }

    fn shutdown(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        for worker in self.workers.drain(..) {
            let _ = worker.join();
        }
    }
}

impl Drop for ServerHandle {
    fn drop(&mut self) {
        self.shutdown();
    }
}

pub fn start(store: Arc<Vault>, config: ServerConfig) -> Result<ServerHandle> {
    if config.token.trim().is_empty() {
        return Err(Error::InvalidInput(
            "an access token is required to share a vault".into(),
        ));
    }
    let bind = format!("{}:{}", config.host, config.port);
    let server = Server::http(&bind)
        .map_err(|e| Error::InvalidInput(format!("could not listen on {bind}: {e}")))?;
    let addr = server
        .server_addr()
        .to_ip()
        .ok_or_else(|| Error::InvalidInput("server is not bound to an IP address".into()))?;

    let server = Arc::new(server);
    let stop = Arc::new(AtomicBool::new(false));
    let mut workers = Vec::with_capacity(WORKERS);
    for _ in 0..WORKERS {
        let server = server.clone();
        let stop = stop.clone();
        let store = store.clone();
        let config = config.clone();
        workers.push(std::thread::spawn(move || {
            while !stop.load(Ordering::SeqCst) {
                match server.recv_timeout(Duration::from_millis(250)) {
                    Ok(Some(request)) => handle(&store, &config, request),
                    Ok(None) => {}
                    Err(_) => break,
                }
            }
        }));
    }

    Ok(ServerHandle {
        addr,
        stop,
        workers,
        config,
    })
}

fn json_response(status: u16, body: &Value) -> Response<std::io::Cursor<Vec<u8>>> {
    let header = Header::from_bytes("Content-Type", "application/json").unwrap();
    Response::from_data(body.to_string().into_bytes())
        .with_status_code(status)
        .with_header(header)
}

fn authorized(request: &Request, token: &str) -> bool {
    request.headers().iter().any(|h| {
        if h.field.equiv("Authorization") {
            let value = h.value.as_str();
            let presented = value.strip_prefix("Bearer ").unwrap_or(value).trim();
            constant_time_eq(presented.as_bytes(), token.as_bytes())
        } else {
            false
        }
    })
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn handle(store: &Vault, config: &ServerConfig, mut request: Request) {
    let path = request.url().split('?').next().unwrap_or("").to_string();
    let method = request.method().clone();

    let response = match (method, path.as_str()) {
        (Method::Get, "/health") => json_response(200, &json!({ "status": "ok" })),
        (_, p) if p.starts_with("/api/") && !authorized(&request, &config.token) => json_response(
            401,
            &json!({ "ok": false, "error": "invalid or missing access token" }),
        ),
        (Method::Get, "/api/info") => json_response(
            200,
            &json!({
                "ok": true,
                "data": {
                    "name": store.name(),
                    "protocol": crate::PROTOCOL_VERSION,
                    "readOnly": config.read_only,
                }
            }),
        ),
        (Method::Post, "/api/call") => {
            let mut body = Vec::new();
            let read = request
                .as_reader()
                .take(MAX_BODY_BYTES + 1)
                .read_to_end(&mut body);
            if read.is_err() || body.len() as u64 > MAX_BODY_BYTES {
                json_response(413, &json!({ "ok": false, "error": "request too large" }))
            } else {
                match serde_json::from_slice::<VaultOp>(&body) {
                    Err(e) => json_response(400, &json!({ "ok": false, "error": e.to_string() })),
                    Ok(op) if config.read_only && op.is_write() => json_response(
                        403,
                        &json!({ "ok": false, "error": "this vault is shared read-only" }),
                    ),
                    Ok(op) => match execute(store, &op) {
                        Ok(data) => json_response(200, &json!({ "ok": true, "data": data })),
                        Err(e) => {
                            json_response(400, &json!({ "ok": false, "error": e.to_string() }))
                        }
                    },
                }
            }
        }
        _ => json_response(404, &json!({ "ok": false, "error": "not found" })),
    };
    let _ = request.respond(response);
}
