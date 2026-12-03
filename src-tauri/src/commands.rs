use serde::Deserialize;
use serde_json::{json, Value};
use shipyard_core::{local_ip, Source, VaultOp};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tauri::{AppHandle, State};

use crate::state::{AppState, ShareConfig, SourceDescriptor};
use crate::watch::Watcher;

type AppStateRef<'a> = State<'a, Arc<AppState>>;

/// Runs blocking work (file or network I/O) off the UI thread.
async fn blocking<T, F>(f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}

fn require_source(state: &AppState) -> Result<Source, String> {
    state
        .current_source()
        .ok_or_else(|| "No vault is open. Open a vault to continue.".to_string())
}

// ── Vault files ──

#[tauri::command]
pub async fn vault_call(state: AppStateRef<'_>, op: VaultOp) -> Result<Value, String> {
    let source = require_source(&state)?;
    blocking(move || source.call(&op).map_err(|e| e.to_string())).await
}

// ── Choosing a vault ──

fn descriptor_json(descriptor: &SourceDescriptor) -> Value {
    let mut value = serde_json::to_value(descriptor).unwrap_or(Value::Null);
    value["label"] = json!(descriptor.label());
    value
}

fn restart_watcher(app: &AppHandle, state: &AppState, watcher: &Watcher) {
    match state.current_source() {
        Some(Source::Local(vault)) => watcher.watch(app.clone(), vault.root().to_path_buf()),
        _ => watcher.stop(),
    }
}

#[tauri::command]
pub async fn source_status(
    app: AppHandle,
    state: AppStateRef<'_>,
    watcher: State<'_, Watcher>,
) -> Result<Value, String> {
    restart_watcher(&app, &state, &watcher);
    let state = state.inner().clone();
    blocking(move || {
        let active = state.current_descriptor();
        let (reachable, error) = match state.current_source() {
            Some(Source::Remote(client)) => match client.connect_check() {
                Ok(_) => (true, None),
                Err(e) => (false, Some(e.to_string())),
            },
            Some(Source::Local(_)) => (true, None),
            None => (false, None),
        };
        let recent: Vec<Value> = state
            .config
            .lock()
            .unwrap()
            .recent
            .iter()
            .map(descriptor_json)
            .collect();
        Ok(json!({
            "active": active.as_ref().map(descriptor_json),
            "reachable": reachable,
            "error": error,
            "recent": recent,
            "portable": state.portable,
        }))
    })
    .await
}

#[tauri::command]
pub async fn source_open_local(
    app: AppHandle,
    state: AppStateRef<'_>,
    watcher: State<'_, Watcher>,
    path: String,
) -> Result<Value, String> {
    let state_arc = state.inner().clone();
    let result = blocking(move || {
        // Portable mode keeps its vault; other vaults open for this run only.
        let persist = !state_arc.portable;
        state_arc
            .open_local(&path, persist)
            .map(|d| descriptor_json(&d))
    })
    .await?;
    restart_watcher(&app, &state, &watcher);
    Ok(result)
}

#[tauri::command]
pub async fn source_open_remote(
    state: AppStateRef<'_>,
    watcher: State<'_, Watcher>,
    address: String,
    token: String,
) -> Result<Value, String> {
    watcher.stop();
    let state = state.inner().clone();
    blocking(move || {
        state
            .open_remote(&address, &token)
            .map(|d| descriptor_json(&d))
    })
    .await
}

#[tauri::command]
pub fn source_close(state: AppStateRef<'_>, watcher: State<'_, Watcher>) {
    watcher.stop();
    state.close();
}

#[tauri::command]
pub fn source_forget(state: AppStateRef<'_>, descriptor: SourceDescriptor) {
    state.forget(&descriptor);
}

// ── Network sharing ──

#[tauri::command]
pub fn share_status(state: AppStateRef<'_>) -> Value {
    let config = state.config.lock().unwrap().share.clone();
    let running = state.share.lock().unwrap().as_ref().map(|h| h.port());
    let is_local = matches!(state.current_source(), Some(Source::Local(_)));
    let ip = local_ip();
    json!({
        "running": running.is_some(),
        "canShare": is_local,
        "port": running.unwrap_or(config.port),
        "host": config.host,
        "token": config.token,
        "readOnly": config.read_only,
        "address": ip.map(|ip| format!("{}:{}", ip, running.unwrap_or(config.port))),
        "error": state.share_error.lock().unwrap().clone(),
    })
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareArgs {
    pub port: Option<u16>,
    pub token: Option<String>,
    pub host: Option<String>,
    pub read_only: Option<bool>,
}

#[tauri::command]
pub async fn share_start(state: AppStateRef<'_>, args: ShareArgs) -> Result<Value, String> {
    let state_arc = state.inner().clone();
    blocking(move || {
        let current = state_arc.config.lock().unwrap().share.clone();
        let next = ShareConfig {
            enabled: true,
            host: args.host.unwrap_or(current.host),
            port: args.port.unwrap_or(current.port),
            token: args.token.unwrap_or(current.token),
            read_only: args.read_only.unwrap_or(current.read_only),
        };
        state_arc.start_share(next)
    })
    .await?;
    Ok(share_status(state))
}

#[tauri::command]
pub fn share_stop(state: AppStateRef<'_>) -> Value {
    state.stop_share();
    share_status(state)
}

// ── Settings (stored per device, not in the vault) ──

#[tauri::command]
pub fn settings_get(state: AppStateRef<'_>) -> Value {
    state.config.lock().unwrap().settings.clone()
}

#[tauri::command]
pub fn settings_save(state: AppStateRef<'_>, settings: Value) -> Value {
    state.config.lock().unwrap().settings = settings.clone();
    state.save_config();
    settings
}

// ── Reading a code folder on this computer (read-only, outside the vault) ──

const CODE_SKIP: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    ".next",
    ".venv",
    "venv",
    "__pycache__",
    ".idea",
    ".vscode",
];
const CODE_MAX_ENTRIES: usize = 20_000;
const CODE_MAX_FILE: u64 = 2 * 1024 * 1024;

fn code_root(root: &str) -> Result<PathBuf, String> {
    let root = PathBuf::from(root);
    if !root.is_absolute() {
        return Err("The code folder must be an absolute path.".into());
    }
    root.canonicalize()
        .map_err(|e| format!("Cannot open {}: {e}", root.display()))
}

fn walk_code(dir: &Path, prefix: &str, out: &mut Vec<Value>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut entries: Vec<_> = entries.flatten().collect();
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        if out.len() >= CODE_MAX_ENTRIES {
            return;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        let Ok(meta) = entry.metadata() else { continue };
        let path = if prefix.is_empty() {
            name.clone()
        } else {
            format!("{prefix}/{name}")
        };
        if meta.is_dir() {
            if CODE_SKIP.contains(&name.as_str()) {
                continue;
            }
            out.push(json!({ "path": path, "kind": "dir", "size": 0 }));
            walk_code(&entry.path(), &path, out);
        } else if meta.is_file() {
            out.push(json!({ "path": path, "kind": "file", "size": meta.len() }));
        }
    }
}

#[tauri::command]
pub async fn code_list(root: String) -> Result<Value, String> {
    blocking(move || {
        let root = code_root(&root)?;
        let mut out = Vec::new();
        walk_code(&root, "", &mut out);
        Ok(json!(out))
    })
    .await
}

#[tauri::command]
pub async fn code_read(root: String, path: String) -> Result<Value, String> {
    blocking(move || {
        let root = code_root(&root)?;
        shipyard_core::vault::check_path(&path).map_err(|e| e.to_string())?;
        let file = root
            .join(&path)
            .canonicalize()
            .map_err(|e| e.to_string())?;
        // Symlinks may point anywhere; only follow ones that stay inside.
        if !file.starts_with(&root) {
            return Err("That file is outside the code folder.".into());
        }
        let meta = std::fs::metadata(&file).map_err(|e| e.to_string())?;
        if meta.len() > CODE_MAX_FILE {
            return Err("This file is larger than 2 MB and is not shown.".into());
        }
        let bytes = std::fs::read(&file).map_err(|e| e.to_string())?;
        if bytes.iter().take(8000).any(|b| *b == 0) {
            return Err("This looks like a binary file.".into());
        }
        Ok(json!(String::from_utf8_lossy(&bytes)))
    })
    .await
}

// ── Fetching a shared Google Doc as Markdown ──

/// Hosts the app may fetch documents from. Kept narrow on purpose.
const FETCH_HOSTS: &[&str] = &["docs.google.com"];

#[tauri::command]
pub async fn fetch_text(url: String) -> Result<Value, String> {
    blocking(move || {
        let parsed = url
            .strip_prefix("https://")
            .ok_or("Only https links can be fetched.")?;
        let host = parsed.split('/').next().unwrap_or("");
        if !FETCH_HOSTS.contains(&host) {
            return Err(format!("Fetching from {host} is not allowed."));
        }
        let agent = ureq::AgentBuilder::new()
            .timeout(std::time::Duration::from_secs(30))
            .build();
        let response = agent.get(&url).call().map_err(|e| match e {
            ureq::Error::Status(401 | 403 | 404, _) => {
                "Google refused the request. Share the doc as \"Anyone with the link\" and try again."
                    .to_string()
            }
            other => other.to_string(),
        })?;
        let mut body = String::new();
        response
            .into_reader()
            .take(10 * 1024 * 1024)
            .read_to_string(&mut body)
            .map_err(|e| e.to_string())?;
        if body.trim_start().starts_with("<!DOCTYPE") || body.trim_start().starts_with("<html") {
            return Err(
                "Google returned a sign-in page. Share the doc as \"Anyone with the link\" and try again."
                    .into(),
            );
        }
        Ok(json!(body))
    })
    .await
}

// ── Opening things outside the app ──

#[tauri::command]
#[allow(deprecated)]
pub fn open_external(app: AppHandle, target: String) -> Result<(), String> {
    use tauri_plugin_shell::ShellExt;
    let ok = target.starts_with("https://")
        || target.starts_with("http://")
        || target.starts_with("mailto:")
        || Path::new(&target).is_absolute();
    if !ok {
        return Err("Only web links and absolute paths can be opened.".into());
    }
    app.shell().open(&target, None).map_err(|e| e.to_string())
}
