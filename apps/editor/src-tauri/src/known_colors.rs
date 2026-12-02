//! The color names file users can extend: `resources/known-colors.json` beside the executable.
use serde::Serialize;
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::{Path, PathBuf},
};
use tauri::{Manager, WebviewWindow};

const FILE: &str = "known-colors.json";
const MAX_BYTES: u64 = 1024 * 1024;
const BUILT_IN: &[u8] = include_bytes!("../resources/known-colors.json");

#[derive(Serialize, Debug, PartialEq)]
pub struct KnownColors {
    /// The file in use, or where a new one belongs.
    path: String,
    text: Option<String>,
    error: Option<String>,
}

/// `resources` beside the executable (beside the AppImage on Linux), where installers place it.
fn executable_resources() -> Option<PathBuf> {
    let executable = std::env::current_exe().ok()?;
    #[cfg(target_os = "linux")]
    let executable = std::env::var_os("APPIMAGE")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .unwrap_or(executable);
    executable.parent().map(|parent| parent.join("resources"))
}

fn read_limited(path: &Path) -> io::Result<String> {
    let info = fs::metadata(path)?;
    if info.len() > MAX_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "the color names file is larger than 1 MB",
        ));
    }
    let mut text = String::new();
    File::open(path)?
        .take(MAX_BYTES)
        .read_to_string(&mut text)?;
    Ok(text)
}

/// Read the first file that exists. When none does, put a copy of the built-in
/// names in the first location so there is a file to add colors to.
fn load(candidates: &[PathBuf]) -> KnownColors {
    for path in candidates {
        if path.is_file() {
            return match read_limited(path) {
                Ok(text) => KnownColors {
                    path: path.display().to_string(),
                    text: Some(text),
                    error: None,
                },
                Err(error) => KnownColors {
                    path: path.display().to_string(),
                    text: None,
                    error: Some(error.to_string()),
                },
            };
        }
    }
    let Some(first) = candidates.first() else {
        return KnownColors {
            path: String::new(),
            text: None,
            error: None,
        };
    };
    let seeded = first
        .parent()
        .map_or(Ok(()), fs::create_dir_all)
        .and_then(|_| OpenOptions::new().write(true).create_new(true).open(first))
        .and_then(|mut file| file.write_all(BUILT_IN));
    KnownColors {
        path: first.display().to_string(),
        text: seeded
            .is_ok()
            .then(|| String::from_utf8_lossy(BUILT_IN).into_owned()),
        error: None,
    }
}

#[tauri::command]
pub async fn desktop_known_colors(window: WebviewWindow) -> KnownColors {
    let mut candidates: Vec<PathBuf> = executable_resources()
        .into_iter()
        .map(|dir| dir.join(FILE))
        .collect();
    // Packages that keep resources apart from the executable (macOS bundles, Linux packages).
    if let Ok(dir) = window.path().resource_dir() {
        let bundled = dir.join("resources").join(FILE);
        if !candidates.contains(&bundled) {
            candidates.push(bundled);
        }
    }
    tauri::async_runtime::spawn_blocking(move || load(&candidates))
        .await
        .unwrap_or_else(|error| KnownColors {
            path: String::new(),
            text: None,
            error: Some(error.to_string()),
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_first_existing_file_and_seeds_a_missing_one() {
        let root = tempfile::tempdir().unwrap();
        let beside = root.path().join("app").join("resources").join(FILE);
        let bundled = root.path().join("bundle").join(FILE);
        fs::create_dir_all(bundled.parent().unwrap()).unwrap();
        fs::write(&bundled, r##"{"#123456":"Mine"}"##).unwrap();
        // The bundled copy is used while nothing sits beside the executable.
        let found = load(&[beside.clone(), bundled.clone()]);
        assert_eq!(found.text.as_deref(), Some(r##"{"#123456":"Mine"}"##));
        assert_eq!(found.path, bundled.display().to_string());
        assert!(!beside.exists());
        // With no file anywhere, the built-in names are written beside the executable.
        fs::remove_file(&bundled).unwrap();
        let seeded = load(&[beside.clone(), bundled.clone()]);
        assert_eq!(seeded.path, beside.display().to_string());
        assert_eq!(fs::read(&beside).unwrap(), BUILT_IN);
        assert!(seeded.text.unwrap().contains("Cornflower Blue"));
        // User edits are read back, never overwritten.
        fs::write(&beside, r##"{"#abcdef":"Sky Paint"}"##).unwrap();
        assert_eq!(
            load(&[beside.clone()]).text.as_deref(),
            Some(r##"{"#abcdef":"Sky Paint"}"##)
        );
    }

    #[test]
    fn reports_oversized_files() {
        let root = tempfile::tempdir().unwrap();
        let path = root.path().join(FILE);
        fs::write(&path, vec![b' '; (MAX_BYTES + 1) as usize]).unwrap();
        let result = load(&[path]);
        assert!(result.text.is_none());
        assert!(result.error.unwrap().contains("1 MB"));
    }
}
