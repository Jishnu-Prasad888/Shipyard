//! Shipyard core: the vault (a folder of Markdown and canvas files), the
//! file protocol shared by the desktop app and the network server, and the
//! client used to open a vault shared from another machine.

pub mod remote;
pub mod server;
pub mod vault;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub use remote::RemoteClient;
pub use server::{ServerConfig, ServerHandle};
pub use vault::Vault;

pub const DEFAULT_PORT: u16 = 7420;
/// Version of the file protocol spoken over a LAN share.
pub const PROTOCOL_VERSION: u32 = 3;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("{0}")]
    InvalidInput(String),
    #[error("file error: {0}")]
    Io(#[from] std::io::Error),
    #[error("invalid JSON: {0}")]
    Json(#[from] serde_json::Error),
    #[error("{0}")]
    Remote(String),
}

pub type Result<T> = std::result::Result<T, Error>;

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// One file operation. The UI sends these to the app, and remote clients
/// send the same JSON to a sharing server.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum VaultOp {
    Info,
    List,
    Manifest,
    Read { path: String },
    ReadBinary { path: String },
    Write { path: String, content: String },
    WriteBinary { path: String, data: String },
    Mkdir { path: String },
    Rename { from: String, to: String },
    Delete { path: String },
}

impl VaultOp {
    pub fn is_write(&self) -> bool {
        matches!(
            self,
            VaultOp::Write { .. }
                | VaultOp::WriteBinary { .. }
                | VaultOp::Mkdir { .. }
                | VaultOp::Rename { .. }
                | VaultOp::Delete { .. }
        )
    }
}

/// Runs an operation against a local vault.
pub fn execute(vault: &Vault, op: &VaultOp) -> Result<Value> {
    Ok(match op {
        VaultOp::Info => json!({
            "name": vault.name(),
            "protocol": PROTOCOL_VERSION,
        }),
        VaultOp::List => json!(vault.list()?),
        VaultOp::Manifest => json!(vault.manifest()?),
        VaultOp::Read { path } => json!(vault.read(path)?),
        VaultOp::ReadBinary { path } => json!(vault.read_binary(path)?),
        VaultOp::Write { path, content } => json!(vault.write(path, content)?),
        VaultOp::WriteBinary { path, data } => json!(vault.write_binary(path, data)?),
        VaultOp::Mkdir { path } => json!(vault.mkdir(path)?),
        VaultOp::Rename { from, to } => json!(vault.rename(from, to)?),
        VaultOp::Delete { path } => json!(vault.delete(path)?),
    })
}

/// Where the app's files currently come from.
#[derive(Clone)]
pub enum Source {
    Local(std::sync::Arc<Vault>),
    Remote(RemoteClient),
}

impl Source {
    pub fn call(&self, op: &VaultOp) -> Result<Value> {
        match self {
            Source::Local(vault) => execute(vault, op),
            Source::Remote(client) => client.call(op),
        }
    }
}

/// Generates a random access token for sharing.
pub fn generate_token() -> String {
    uuid::Uuid::new_v4().simple().to_string()
}

/// Best-effort guess of this machine's LAN address, for display only.
pub fn local_ip() -> Option<String> {
    // Connecting a UDP socket sends no packets; it only selects a route.
    let socket = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("192.0.2.1:80").ok()?;
    let ip = socket.local_addr().ok()?.ip();
    if ip.is_unspecified() || ip.is_loopback() {
        None
    } else {
        Some(ip.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ops_round_trip_as_json() {
        let op: VaultOp =
            serde_json::from_value(json!({"op": "write", "path": "a.md", "content": "x"})).unwrap();
        assert!(op.is_write());
        let op: VaultOp = serde_json::from_value(json!({"op": "readBinary", "path": "a.png"})).unwrap();
        assert!(matches!(op, VaultOp::ReadBinary { .. }));
        assert!(serde_json::from_value::<VaultOp>(json!({"op": "nuke"})).is_err());
    }
}
