//! Watches the open vault and tells the window which files changed, so edits
//! made in Obsidian, a text editor or by a sync tool show up straight away.

use notify::{RecursiveMode, Watcher as _};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};

pub const CHANGED_EVENT: &str = "vault-changed";

#[derive(Default)]
pub struct Watcher {
    current: Mutex<Option<(PathBuf, notify::RecommendedWatcher)>>,
}

impl Watcher {
    pub fn watch(&self, app: AppHandle, root: PathBuf) {
        let mut current = self.current.lock().unwrap();
        if current.as_ref().is_some_and(|(r, _)| *r == root) {
            return;
        }
        *current = None;
        let base = root.clone();
        let handler = move |res: notify::Result<notify::Event>| {
            let Ok(event) = res else { return };
            if matches!(event.kind, notify::EventKind::Access(_)) {
                return;
            }
            let paths: Vec<String> = event
                .paths
                .iter()
                .filter_map(|p| p.strip_prefix(&base).ok())
                .map(|p| p.to_string_lossy().replace('\\', "/"))
                .filter(|p| {
                    !p.is_empty()
                        && !p.starts_with(".git/")
                        && !p.starts_with(".shipyard/")
                        && !p.ends_with(".tmp")
                })
                .collect();
            if !paths.is_empty() {
                let _ = app.emit(CHANGED_EVENT, paths);
            }
        };
        match notify::recommended_watcher(handler) {
            Ok(mut watcher) => {
                if let Err(e) = watcher.watch(&root, RecursiveMode::Recursive) {
                    eprintln!("shipyard: cannot watch {}: {e}", root.display());
                    return;
                }
                *current = Some((root, watcher));
            }
            Err(e) => eprintln!("shipyard: file watcher unavailable: {e}"),
        }
    }

    pub fn stop(&self) {
        *self.current.lock().unwrap() = None;
    }
}
