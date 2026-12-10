use crate::{err, matches_native_file, no_links, relative, Result};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::Deserialize;
use std::{
    collections::HashSet,
    fs::{self, OpenOptions},
    io::Write,
    path::{Path, PathBuf},
};

const LIMIT: usize = 512 * 1024 * 1024;
const INDEX: &str = "index.html";
const PLAYER: &str = "scripts/player.js";
const DATA: &str = "data/animation.js";
const LOCAL_MEDIA: &str = "data/local-media.js";

#[derive(Deserialize)]
pub struct Entry {
    path: String,
    text: Option<String>,
    base64: Option<String>,
}

fn numbered_asset(path: &str, prefix: &str, extension: &str) -> bool {
    path.strip_prefix(prefix)
        .and_then(|name| name.strip_suffix(extension))
        .is_some_and(|number| {
            !number.is_empty() && number.bytes().all(|byte| byte.is_ascii_digit())
        })
}

fn validate(entries: &[Entry]) -> Result<()> {
    let mut paths = HashSet::new();
    let mut bytes = 0usize;
    if entries.len() > 65535 {
        return Err("Too many web export files.".into());
    }
    for entry in entries {
        let path = entry.path.as_str();
        if !paths.insert(path) {
            return Err("Duplicate web export file.".into());
        }
        let size = match (&entry.text, &entry.base64) {
            (Some(text), None) if matches!(path, INDEX | PLAYER | DATA | LOCAL_MEDIA) => text.len(),
            (None, Some(encoded))
                if [".png", ".jpg", ".webp"]
                    .iter()
                    .any(|extension| numbered_asset(path, "assets/images/image-", extension))
                    || numbered_asset(path, "assets/fonts/font-", ".ttf")
                    || numbered_asset(path, "assets/audio/event-", ".wav")
                    || numbered_asset(path, "assets/audio/button-", ".wav")
                    || matches!(
                        path,
                        "assets/audio/soundtrack.wav" | "assets/audio/soundtrack.ogg"
                    ) =>
            {
                encoded.len() / 4 * 3
            }
            _ => return Err("Invalid web export file.".into()),
        };
        bytes = bytes.saturating_add(size);
        if bytes > LIMIT {
            return Err("Web folder exceeds the 512 MiB export limit.".into());
        }
    }
    if ![INDEX, PLAYER, DATA]
        .iter()
        .all(|path| paths.contains(path))
    {
        return Err("Incomplete web folder export.".into());
    }
    Ok(())
}

/// What to do when the export folder already exists.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Existing {
    Replace,
    /// Export to the first free name with a number appended, such as "Name-2".
    KeepBoth,
    Cancel,
}

/// Folder names the user may type: letters, digits, spaces, "_", "-" and ".", not starting
/// or ending with a space or dot, and not a name Windows reserves for devices.
pub fn valid_folder_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    !name.is_empty()
        && name.len() <= 74
        && name.bytes().all(|byte| byte.is_ascii_alphanumeric() || b" _-.".contains(&byte))
        && !name.starts_with([' ', '.'])
        && !name.ends_with([' ', '.'])
        && !matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        && !((stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.len() == 4
            && stem.as_bytes()[3].is_ascii_digit())
}

fn create_export(parent: &Path, parent_identity: &same_file::Handle, name: &str, entries: &[Entry]) -> Result<PathBuf> {
    let folder = tempfile::Builder::new()
        .prefix(name)
        .rand_bytes(0)
        .tempdir_in(parent)
        .map_err(err)?;
    write_export(folder, parent, parent_identity, entries)
}

pub fn publish(
    parent: &Path,
    name: &str,
    entries: &[Entry],
    existing: impl FnOnce(&Path) -> Existing,
) -> Result<Option<PathBuf>> {
    if !valid_folder_name(name) {
        return Err("Folder names can use letters, digits, spaces, '_', '-' and '.'.".into());
    }
    validate(entries)?;
    no_links(parent)?;
    let parent = parent.canonicalize().map_err(err)?;
    if parent.ancestors().any(|path| {
        path.extension()
            .and_then(|ext| ext.to_str())
            .is_some_and(|ext| ext.eq_ignore_ascii_case("spl"))
    }) {
        return Err("Choose an export location outside any .spl folder.".into());
    }
    let parent_identity = same_file::Handle::from_path(&parent).map_err(err)?;
    let target = parent.join(name);
    let metadata = match fs::symlink_metadata(&target) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return create_export(&parent, &parent_identity, name, entries).map(Some);
        }
        Err(error) => return Err(err(error)),
    };
    no_links(&target)?;
    #[cfg(windows)]
    if std::os::windows::fs::MetadataExt::file_attributes(&metadata) & 0x400 != 0 {
        return Err("Choose an export folder that is not a link or junction.".into());
    }
    if !metadata.is_dir() {
        return Err(format!("{name} already exists as a file."));
    }
    let original = same_file::Handle::from_path(&target).map_err(err)?;
    match existing(&target) {
        Existing::Cancel => return Ok(None),
        Existing::KeepBoth => {
            for number in 2..1000 {
                let numbered = format!("{name}-{number}");
                match fs::symlink_metadata(parent.join(&numbered)) {
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                        return create_export(&parent, &parent_identity, &numbered, entries).map(Some);
                    }
                    Err(error) => return Err(err(error)),
                    Ok(_) => {}
                }
            }
            return Err(format!("Too many folders named {name}. Choose another name."));
        }
        Existing::Replace => {}
    }
    let mut scratch = tempfile::Builder::new()
        .prefix(".splash-web-")
        .tempdir_in(&parent)
        .map_err(err)?;
    let scratch_id = same_file::Handle::from_path(scratch.path()).map_err(err)?;
    let stage = tempfile::tempdir_in(scratch.path()).map_err(err)?;
    let staged = write_export(stage, scratch.path(), &scratch_id, entries)?;
    let backup = scratch.path().join("previous");
    if !matches_native_file(&parent, &parent_identity)
        || !matches_native_file(scratch.path(), &scratch_id)
        || !matches_native_file(&target, &original)
    {
        if !matches_native_file(scratch.path(), &scratch_id) {
            scratch.disable_cleanup(true);
        }
        return Err("The export location changed. Choose it again.".into());
    }
    fs::rename(&target, &backup).map_err(err)?;
    scratch.disable_cleanup(true);
    if !matches_native_file(&backup, &original) {
        return Err(format!(
            "The export folder changed during replacement. Inspect {}.",
            backup.display()
        ));
    }
    if let Err(error) = fs::rename(&staged, &target) {
        if !matches!(fs::symlink_metadata(&target), Err(e) if e.kind() == std::io::ErrorKind::NotFound)
            || fs::rename(&backup, &target).is_err()
        {
            return Err(format!(
                "Could not replace the export. The previous folder is at {}. {error}",
                backup.display()
            ));
        }
        scratch.disable_cleanup(false);
        return Err(err(error));
    }
    scratch.disable_cleanup(false);
    scratch.close().map_err(|error| {
        format!(
            "Export saved. Could not clean up {}. {error}",
            backup.display()
        )
    })?;
    Ok(Some(target))
}

fn write_export(
    mut folder: tempfile::TempDir,
    parent: &Path,
    parent_identity: &same_file::Handle,
    entries: &[Entry],
) -> Result<PathBuf> {
    let identity = same_file::Handle::from_path(folder.path()).map_err(err)?;
    let owns_folder = |path: &Path| {
        matches_native_file(parent, parent_identity) && matches_native_file(path, &identity)
    };
    let result: Result<()> = (|| {
        // Publish the entry point after every dependency is complete.
        for entry in entries
            .iter()
            .filter(|entry| entry.path != INDEX)
            .chain(entries.iter().filter(|entry| entry.path == INDEX))
        {
            if !owns_folder(folder.path()) {
                return Err("The web export folder moved during export.".into());
            }
            let path = relative(folder.path(), &entry.path)?;
            let directory = path.parent().ok_or("Invalid web export path.")?;
            fs::create_dir_all(directory).map_err(err)?;
            let mut file = OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(path)
                .map_err(err)?;
            if let Some(text) = &entry.text {
                file.write_all(text.as_bytes()).map_err(err)?;
            } else {
                let encoded = entry.base64.as_deref().ok_or("Missing web export asset.")?;
                let bytes = STANDARD.decode(encoded).map_err(err)?;
                file.write_all(&bytes).map_err(err)?;
            }
            file.sync_all().map_err(err)?;
        }
        if !owns_folder(folder.path()) {
            return Err("The web export folder moved during export.".into());
        }
        Ok(())
    })();
    if result.is_err() && !owns_folder(folder.path()) {
        folder.disable_cleanup(true);
    }
    result?;
    Ok(folder.keep())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(path: &str, text: &str) -> Entry {
        Entry {
            path: path.into(),
            text: Some(text.into()),
            base64: None,
        }
    }

    #[test]
    fn creates_cancels_and_replaces_a_web_export() {
        let parent = crate::test_tempdir().unwrap();
        let entries = [
            entry(INDEX, "<canvas></canvas>"),
            entry(PLAYER, "const ready = true;"),
            entry(DATA, "{}"),
            Entry {
                path: "assets/images/image-1.png".into(),
                text: None,
                base64: Some("AQID".into()),
            },
        ];
        let folder = publish(parent.path(), "Example-web", &entries, |_| -> Existing {
            panic!("unexpected prompt")
        })
        .unwrap()
        .unwrap();
        assert_eq!(
            folder,
            parent.path().canonicalize().unwrap().join("Example-web")
        );
        assert_eq!(
            fs::read(folder.join("assets/images/image-1.png")).unwrap(),
            [1, 2, 3]
        );
        assert_eq!(
            publish(parent.path(), "Example-web", &entries, |path| {
                assert_eq!(path, folder);
                Existing::Cancel
            })
            .unwrap(),
            None
        );
        assert_eq!(
            fs::read_to_string(folder.join(INDEX)).unwrap(),
            "<canvas></canvas>"
        );
        let updated = [
            entry(INDEX, "updated"),
            entry(PLAYER, "player"),
            entry(DATA, "{}"),
        ];
        assert_eq!(
            publish(parent.path(), "Example-web", &updated, |_| Existing::Replace).unwrap(),
            Some(folder.clone())
        );
        assert_eq!(fs::read_to_string(folder.join(INDEX)).unwrap(), "updated");
        assert!(!folder.join("assets").exists());
    }

    #[test]
    fn keep_both_exports_to_the_next_numbered_folder() {
        let parent = crate::test_tempdir().unwrap();
        let entries = [entry(INDEX, "new"), entry(PLAYER, ""), entry(DATA, "{}")];
        for name in ["My film", "My film-2"] {
            fs::create_dir(parent.path().join(name)).unwrap();
            fs::write(parent.path().join(name).join(INDEX), "old").unwrap();
        }
        let folder = publish(parent.path(), "My film", &entries, |_| Existing::KeepBoth).unwrap().unwrap();
        assert_eq!(folder, parent.path().canonicalize().unwrap().join("My film-3"));
        assert_eq!(fs::read_to_string(folder.join(INDEX)).unwrap(), "new");
        assert_eq!(fs::read_to_string(parent.path().join("My film").join(INDEX)).unwrap(), "old");
    }

    #[test]
    fn folder_names_are_plain_names() {
        for name in ["Example-web", "My film", "v1.2 final"] {
            assert!(valid_folder_name(name), "{name}");
        }
        for name in ["", " lead", "trail.", "../up", "a/b", "CON", "com1", "LPT9.txt", "x".repeat(75).as_str()] {
            assert!(!valid_folder_name(name), "{name}");
        }
    }

    #[test]
    fn replacement_requires_the_directory_that_was_confirmed() {
        let parent = crate::test_tempdir().unwrap();
        let entries = [entry(INDEX, "new"), entry(PLAYER, ""), entry(DATA, "{}")];
        let target = parent.path().join("Example-web");
        fs::create_dir(&target).unwrap();
        let result = publish(parent.path(), "Example-web", &entries, |path| {
            fs::rename(path, parent.path().join("moved")).unwrap();
            fs::create_dir(path).unwrap();
            fs::write(path.join(INDEX), "different export").unwrap();
            Existing::Replace
        });
        assert!(result.is_err());
        assert_eq!(
            fs::read_to_string(target.join(INDEX)).unwrap(),
            "different export"
        );
    }

    #[test]
    fn rejects_invalid_paths_and_cleans_up_failed_writes() {
        let parent = crate::test_tempdir().unwrap();
        let mut entries = [
            entry(INDEX, "<canvas></canvas>"),
            entry(PLAYER, "const ready = true;"),
            entry(DATA, "{}"),
            Entry {
                path: "assets/images/image-1.png".into(),
                text: None,
                base64: Some("bad!".into()),
            },
        ];
        assert!(publish(parent.path(), "Example-web", &entries, |_| Existing::Replace).is_err());
        assert!(!parent.path().join("Example-web").exists());
        let original = parent.path().join("Original-web");
        fs::create_dir(&original).unwrap();
        fs::write(original.join(INDEX), "original").unwrap();
        assert!(publish(parent.path(), "Original-web", &entries, |_| Existing::Replace).is_err());
        assert_eq!(
            fs::read_to_string(original.join(INDEX)).unwrap(),
            "original"
        );
        entries[3].path = "../outside.png".into();
        assert!(publish(parent.path(), "Example-web", &entries, |_| Existing::Replace).is_err());
        assert!(!parent.path().join("Example-web").exists());
    }
}
