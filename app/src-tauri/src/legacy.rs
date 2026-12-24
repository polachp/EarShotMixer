//! EarShotMixer was FreeSeries until issue #21, under another identifier, so Windows keeps its settings in
//! other folders. The first start under the new name takes over what the old one saved, before the window
//! (and with it the webview) exists. The old folders stay as they were.

use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// The identifier the app had before: "dev.earshotmixer.app" was "dev.freeseries.app", the dev build likewise.
pub fn old_identifier(id: &str) -> String {
    id.replace("earshotmixer", "freeseries")
}

/// Copies the saved settings (the webview's Local Storage, under `local`) and the output to hand back to
/// Windows (under `roaming`) from the old identifier's folders to the new one's. Only what the new place
/// doesn't have yet, so it happens once. Says what it copied, for the log.
pub fn take_over(local: &Path, roaming: &Path, old: &str, new: &str, handback: &str) -> Vec<String> {
    let mut done = Vec::new();
    let storage: PathBuf = ["EBWebView", "Default", "Local Storage"].iter().collect();
    let (from, to) = (local.join(old).join(&storage), local.join(new).join(&storage));
    if from.is_dir() && !to.exists() {
        match copy_whole(&from, &to) {
            Ok(()) => done.push(format!("settings from {}", from.display())),
            Err(e) => done.push(format!("settings not taken over from {}: {e}", from.display())),
        }
    }
    let (from, to) = (roaming.join(old).join(handback), roaming.join(new).join(handback));
    if from.is_file() && !to.exists() {
        match to.parent().map(fs::create_dir_all).unwrap_or(Ok(())).and_then(|_| fs::copy(&from, &to)) {
            Ok(_) => done.push(format!("{handback} from {}", from.display())),
            Err(e) => done.push(format!("{handback} not taken over: {e}")),
        }
    }
    done
}

/// A copy of the folder `from` at `to`, all of it or nothing: it is put together beside `to` first, so a
/// copy cut short is tried again next time instead of passing for the settings.
fn copy_whole(from: &Path, to: &Path) -> io::Result<()> {
    let part = to.with_file_name(format!("{}.partial", to.file_name().map(|n| n.to_string_lossy()).unwrap_or_default()));
    let _ = fs::remove_dir_all(&part);
    copy_dir(from, &part)?;
    fs::rename(&part, to)
}

fn copy_dir(from: &Path, to: &Path) -> io::Result<()> {
    fs::create_dir_all(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else {
            fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_old_settings_come_over_once() {
        assert_eq!(old_identifier("dev.earshotmixer.app"), "dev.freeseries.app");
        assert_eq!(old_identifier("dev.earshotmixer.app.dev"), "dev.freeseries.app.dev");

        let root = std::env::temp_dir().join(format!("earshot-legacy-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let (local, roaming) = (root.join("Local"), root.join("Roaming"));
        let storage = local.join("dev.freeseries.app/EBWebView/Default/Local Storage/leveldb");
        fs::create_dir_all(&storage).unwrap();
        fs::write(storage.join("000003.log"), "the settings").unwrap();
        fs::create_dir_all(roaming.join("dev.freeseries.app")).unwrap();
        fs::write(roaming.join("dev.freeseries.app/handback.json"), "{}").unwrap();
        // The webview's own files from an earlier start under the new name are not settings.
        fs::create_dir_all(local.join("dev.earshotmixer.app/EBWebView")).unwrap();

        let done = take_over(&local, &roaming, "dev.freeseries.app", "dev.earshotmixer.app", "handback.json");
        assert_eq!(done.len(), 2, "{done:?}");
        let copied = local.join("dev.earshotmixer.app/EBWebView/Default/Local Storage/leveldb/000003.log");
        assert_eq!(fs::read_to_string(&copied).unwrap(), "the settings");
        assert_eq!(fs::read_to_string(roaming.join("dev.earshotmixer.app/handback.json")).unwrap(), "{}");
        assert!(!local.join("dev.earshotmixer.app/EBWebView/Default/Local Storage.partial").exists());
        assert!(storage.join("000003.log").exists(), "the old folder stays");

        // Once there, the new settings are never overwritten by the old ones.
        fs::write(&copied, "changed since").unwrap();
        assert!(take_over(&local, &roaming, "dev.freeseries.app", "dev.earshotmixer.app", "handback.json").is_empty());
        assert_eq!(fs::read_to_string(&copied).unwrap(), "changed since");

        // Nothing old: nothing to do.
        assert!(take_over(&local, &roaming, "dev.nothing.app", "dev.earshotmixer.app", "handback.json").is_empty());
        let _ = fs::remove_dir_all(&root);
    }
}
