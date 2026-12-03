//! A Shipyard vault is an ordinary folder of Markdown, canvas and other
//! files, usually an Obsidian vault. This module reads and writes it.
//!
//! Every path handed to the vault is relative to its root and uses `/`.
//! Paths are checked before use, so a caller can never reach outside the
//! vault (no absolute paths, no `..`).

use base64::Engine;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

use crate::{Error, Result};

/// Folder (inside the vault) where Shipyard keeps its own small state files.
pub const META_DIR: &str = ".shipyard";
/// Deleted files are moved here, matching Obsidian's "move to .trash" option.
pub const TRASH_DIR: &str = ".trash";

/// Folders never listed: app state, version control and dependency trees.
const SKIPPED_DIRS: &[&str] = &[
    ".git",
    ".obsidian",
    ".shipyard",
    ".trash",
    "node_modules",
    "target",
    ".venv",
    "__pycache__",
];
/// Stops a runaway walk (for example a vault pointed at a home folder).
const MAX_ENTRIES: usize = 50_000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub path: String,
    /// `file` or `dir`.
    pub kind: String,
    pub size: u64,
    /// Last modification time, Unix milliseconds.
    pub mtime: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ManifestEntry {
    pub path: String,
    pub size: u64,
    pub mtime: i64,
    /// SHA-256 of the contents, lowercase hex.
    pub hash: String,
}

pub struct Vault {
    root: PathBuf,
    /// path -> (mtime, size, hash), so unchanged files are not re-hashed.
    hash_cache: Mutex<HashMap<String, (i64, u64, String)>>,
}

/// Checks a vault-relative path and returns its components.
pub fn check_path(path: &str) -> Result<Vec<&str>> {
    let bad = || Error::InvalidInput(format!("invalid path: {path:?}"));
    if path.is_empty() || path.len() > 1024 || path.contains('\\') || path.contains('\0') {
        return Err(bad());
    }
    let parts: Vec<&str> = path.split('/').collect();
    for part in &parts {
        if part.is_empty() || *part == "." || *part == ".." {
            return Err(bad());
        }
    }
    // Reject anything Path would treat as rooted (e.g. "C:" on Windows).
    if Path::new(path)
        .components()
        .any(|c| !matches!(c, Component::Normal(_)))
    {
        return Err(bad());
    }
    Ok(parts)
}

fn mtime_ms(meta: &fs::Metadata) -> i64 {
    meta.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

/// Writes through a temporary file and a rename, so readers never see a
/// half-written file.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let tmp = path.with_file_name(format!(".{name}.{}.tmp", uuid::Uuid::new_v4().simple()));
    {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
    }
    fs::rename(&tmp, path).inspect_err(|_| {
        let _ = fs::remove_file(&tmp);
    })
}

impl Vault {
    /// Opens (or creates) a vault folder. Any folder can be a vault.
    pub fn open(root: impl AsRef<Path>) -> Result<Self> {
        let root = root.as_ref();
        fs::create_dir_all(root)?;
        let root = root.canonicalize()?;
        if !root.is_dir() {
            return Err(Error::InvalidInput(format!(
                "{} is not a folder",
                root.display()
            )));
        }
        Ok(Self {
            root,
            hash_cache: Mutex::new(HashMap::new()),
        })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn name(&self) -> String {
        self.root
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("Vault")
            .to_string()
    }

    fn abs(&self, path: &str) -> Result<PathBuf> {
        let parts = check_path(path)?;
        let mut out = self.root.clone();
        for part in parts {
            out.push(part);
        }
        Ok(out)
    }

    /// Every file and folder, skipping app state and dependency folders.
    pub fn list(&self) -> Result<Vec<Entry>> {
        let mut out = Vec::new();
        self.walk(&self.root, "", &mut out)?;
        out.sort_by(|a, b| a.path.cmp(&b.path));
        Ok(out)
    }

    fn walk(&self, dir: &Path, prefix: &str, out: &mut Vec<Entry>) -> Result<()> {
        let entries = match fs::read_dir(dir) {
            Ok(e) => e,
            Err(e) if prefix.is_empty() => return Err(e.into()),
            Err(_) => return Ok(()),
        };
        for entry in entries.flatten() {
            if out.len() >= MAX_ENTRIES {
                return Ok(());
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            // Temporary files from write_atomic and editors.
            if name.ends_with(".tmp") && name.starts_with('.') {
                continue;
            }
            let Ok(meta) = entry.metadata() else { continue };
            let path = if prefix.is_empty() {
                name.clone()
            } else {
                format!("{prefix}/{name}")
            };
            if meta.is_dir() {
                if SKIPPED_DIRS.contains(&name.as_str()) {
                    continue;
                }
                out.push(Entry {
                    path: path.clone(),
                    kind: "dir".into(),
                    size: 0,
                    mtime: mtime_ms(&meta),
                });
                self.walk(&entry.path(), &path, out)?;
            } else if meta.is_file() {
                if name == ".DS_Store" {
                    continue;
                }
                out.push(Entry {
                    path,
                    kind: "file".into(),
                    size: meta.len(),
                    mtime: mtime_ms(&meta),
                });
            }
        }
        Ok(())
    }

    fn entry_for(&self, path: &str) -> Result<Entry> {
        let meta = fs::metadata(self.abs(path)?)?;
        Ok(Entry {
            path: path.to_string(),
            kind: if meta.is_dir() { "dir" } else { "file" }.into(),
            size: meta.len(),
            mtime: mtime_ms(&meta),
        })
    }

    pub fn exists(&self, path: &str) -> Result<bool> {
        Ok(self.abs(path)?.exists())
    }

    /// Reads a text file. Invalid UTF-8 is replaced rather than refused.
    pub fn read(&self, path: &str) -> Result<String> {
        let bytes = fs::read(self.abs(path)?)?;
        Ok(match String::from_utf8(bytes) {
            Ok(s) => s,
            Err(e) => String::from_utf8_lossy(e.as_bytes()).into_owned(),
        })
    }

    /// Reads a file as base64 (images, PDFs and other binaries).
    pub fn read_binary(&self, path: &str) -> Result<String> {
        let bytes = fs::read(self.abs(path)?)?;
        Ok(base64::engine::general_purpose::STANDARD.encode(bytes))
    }

    pub fn write(&self, path: &str, content: &str) -> Result<Entry> {
        self.write_bytes(path, content.as_bytes())
    }

    pub fn write_binary(&self, path: &str, data_base64: &str) -> Result<Entry> {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(data_base64.trim())
            .map_err(|e| Error::InvalidInput(format!("invalid base64: {e}")))?;
        self.write_bytes(path, &bytes)
    }

    pub fn write_bytes(&self, path: &str, bytes: &[u8]) -> Result<Entry> {
        let abs = self.abs(path)?;
        if abs.is_dir() {
            return Err(Error::InvalidInput(format!("{path} is a folder")));
        }
        write_atomic(&abs, bytes)?;
        self.entry_for(path)
    }

    pub fn mkdir(&self, path: &str) -> Result<Entry> {
        fs::create_dir_all(self.abs(path)?)?;
        self.entry_for(path)
    }

    /// Moves a file or folder. Fails rather than overwriting.
    pub fn rename(&self, from: &str, to: &str) -> Result<Entry> {
        let src = self.abs(from)?;
        let dst = self.abs(to)?;
        if !src.exists() {
            return Err(Error::InvalidInput(format!("{from} does not exist")));
        }
        // A case-only rename on a case-insensitive disk is the same file.
        let same_file = from.eq_ignore_ascii_case(to);
        if dst.exists() && !same_file {
            return Err(Error::InvalidInput(format!("{to} already exists")));
        }
        if to.starts_with(&format!("{from}/")) {
            return Err(Error::InvalidInput(
                "cannot move a folder into itself".into(),
            ));
        }
        if let Some(parent) = dst.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::rename(&src, &dst)?;
        self.entry_for(to)
    }

    /// Moves a file or folder into `.trash/`, keeping its relative path.
    pub fn delete(&self, path: &str) -> Result<bool> {
        let src = self.abs(path)?;
        if !src.exists() {
            return Ok(false);
        }
        if path == TRASH_DIR || path.starts_with(&format!("{TRASH_DIR}/")) {
            if src.is_dir() {
                fs::remove_dir_all(&src)?;
            } else {
                fs::remove_file(&src)?;
            }
            return Ok(true);
        }
        let mut dst = self.root.join(TRASH_DIR).join(path);
        if dst.exists() {
            let stamp = crate::now_ms();
            let name = dst
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            dst.set_file_name(format!("{stamp}-{name}"));
        }
        if let Some(parent) = dst.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::rename(&src, &dst)?;
        Ok(true)
    }

    /// Path, size, time and content hash of every file, for sync.
    pub fn manifest(&self) -> Result<Vec<ManifestEntry>> {
        let mut out = Vec::new();
        let mut cache = self.hash_cache.lock().unwrap();
        for entry in self.list()? {
            if entry.kind != "file" {
                continue;
            }
            let cached = cache
                .get(&entry.path)
                .filter(|(m, s, _)| *m == entry.mtime && *s == entry.size)
                .map(|(_, _, h)| h.clone());
            let hash = match cached {
                Some(h) => h,
                None => {
                    let Ok(bytes) = fs::read(self.abs(&entry.path)?) else {
                        continue;
                    };
                    let h = sha256_hex(&bytes);
                    cache.insert(entry.path.clone(), (entry.mtime, entry.size, h.clone()));
                    h
                }
            };
            out.push(ManifestEntry {
                path: entry.path,
                size: entry.size,
                mtime: entry.mtime,
                hash,
            });
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_vault() -> (Vault, PathBuf) {
        let dir = std::env::temp_dir().join(format!("shipyard-vault-{}", uuid::Uuid::new_v4()));
        (Vault::open(&dir).unwrap(), dir)
    }

    #[test]
    fn rejects_paths_outside_the_vault() {
        for bad in [
            "",
            "/etc/passwd",
            "../x.md",
            "a/../../x",
            "a//b",
            "a/./b",
            "a\\b",
            "a/",
        ] {
            assert!(check_path(bad).is_err(), "{bad:?} should be rejected");
        }
        for good in ["a.md", "Project/Board.md", ".shipyard/sync.json", "A b/c (1).md"] {
            assert!(check_path(good).is_ok(), "{good:?} should be accepted");
        }
    }

    #[test]
    fn writes_lists_renames_and_trashes() {
        let (vault, dir) = temp_vault();
        vault.write("Ship/Ship.md", "# Ship").unwrap();
        vault.write("Ship/Board.md", "board").unwrap();
        vault.write(".obsidian/app.json", "{}").unwrap();
        let paths: Vec<String> = vault.list().unwrap().into_iter().map(|e| e.path).collect();
        assert_eq!(paths, vec!["Ship", "Ship/Board.md", "Ship/Ship.md"]);

        assert_eq!(vault.read("Ship/Ship.md").unwrap(), "# Ship");
        vault.rename("Ship/Board.md", "Ship/Sprint.md").unwrap();
        assert!(vault.rename("Ship/Ship.md", "Ship/Sprint.md").is_err());
        assert!(vault.rename("Ship", "Ship/inner").is_err());

        assert!(vault.delete("Ship/Sprint.md").unwrap());
        assert!(!vault.exists("Ship/Sprint.md").unwrap());
        assert!(dir.join(".trash/Ship/Sprint.md").exists());
        assert!(!vault.delete("Ship/Sprint.md").unwrap());
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn manifest_hashes_contents() {
        let (vault, dir) = temp_vault();
        vault.write("a.md", "hello").unwrap();
        vault
            .write_binary("img.png", &base64::engine::general_purpose::STANDARD.encode([1u8, 2, 3]))
            .unwrap();
        let manifest = vault.manifest().unwrap();
        assert_eq!(manifest.len(), 2);
        let a = manifest.iter().find(|m| m.path == "a.md").unwrap();
        assert_eq!(
            a.hash,
            "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
        );
        assert_eq!(vault.read_binary("img.png").unwrap(), "AQID");
        fs::remove_dir_all(dir).ok();
    }
}
