use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs::{self, File, Metadata},
    io::{self, Read},
    path::{Path, PathBuf},
};

const MAX_MANIFEST_BYTES: u64 = 16 * 1024;
const MAX_DIRECTORY_ENTRIES: usize = 512;
const MAX_FILE_BYTES: u64 = 4 * 1024 * 1024;
const MAX_PACKAGE_BYTES: u64 = 16 * 1024 * 1024;
const MAX_PACKAGE_FILES: usize = 1024;
const PERMISSIONS: [&str; 2] = ["document.write", "scripts.write"];

/// A plugin.json. The editor checks the rest of it, what the plugin adds included
/// (apps/editor/src/plugins/manifest.ts); this checks what the desktop app relies on.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PluginManifest {
    id: String,
    name: String,
    version: String,
    api_version: u32,
    #[serde(default)]
    description: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    main: Option<String>,
    #[serde(default)]
    permissions: Vec<String>,
    #[serde(default)]
    network: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    author: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    homepage: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    contributes: Option<serde_json::Value>,
}

/// A plugin with the files the editor asked for, as text.
#[derive(Debug, Serialize)]
pub struct LoadedPlugin {
    manifest: PluginManifest,
    files: BTreeMap<String, String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginCatalog {
    folder: String,
    plugins: Vec<PluginManifest>,
    issues: Vec<String>,
}

pub(crate) fn is_link(metadata: &Metadata) -> bool {
    // Windows junctions and other reparse points can redirect paths too.
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        metadata.file_type().is_symlink()
    }
}

fn valid_text(value: &str, max: usize) -> bool {
    value.len() <= max && !value.chars().any(char::is_control)
}

fn manifest(path: &Path) -> Result<PluginManifest, String> {
    let metadata = fs::symlink_metadata(path).map_err(|error| error.to_string())?;
    if !metadata.is_file() || is_link(&metadata) {
        return Err("plugin.json must be a regular file.".into());
    }
    if metadata.len() > MAX_MANIFEST_BYTES {
        return Err("plugin.json exceeds 16 KiB.".into());
    }
    let mut data = Vec::new();
    File::open(path)
        .and_then(|file| file.take(MAX_MANIFEST_BYTES + 1).read_to_end(&mut data))
        .map_err(|error| error.to_string())?;
    if data.len() as u64 > MAX_MANIFEST_BYTES {
        return Err("plugin.json exceeds 16 KiB.".into());
    }
    let manifest: PluginManifest =
        serde_json::from_slice(&data).map_err(|error| format!("Invalid plugin.json: {error}"))?;
    if manifest.api_version != 1 {
        return Err(format!(
            "Unsupported plugin API version {}.",
            manifest.api_version
        ));
    }
    if manifest.id.len() > 128
        || !manifest.id.split('.').all(|part| {
            part.starts_with(|ch: char| ch.is_ascii_lowercase())
                && part
                    .bytes()
                    .all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == b'-')
        })
        || !manifest.id.contains('.')
    {
        return Err(
            "Use a lowercase namespaced plugin ID (for example, example.my-plugin).".into(),
        );
    }
    if manifest.name.trim().is_empty()
        || manifest.version.trim().is_empty()
        || !valid_text(&manifest.name, 128)
        || !valid_text(&manifest.version, 64)
        || !valid_text(&manifest.description, 1024)
    {
        return Err("Invalid plugin name, version, or description.".into());
    }
    if manifest.main.as_deref().is_some_and(|main| !is_package_path(main) || !main.ends_with(".js")) {
        return Err("main must be a .js file inside the plugin's folder.".into());
    }
    if manifest.permissions.len() > PERMISSIONS.len()
        || !manifest.permissions.iter().all(|permission| PERMISSIONS.contains(&permission.as_str()))
    {
        return Err(format!("Known permissions: {}.", PERMISSIONS.join(", ")));
    }
    if manifest.network.len() > 8
        || !manifest.network.iter().all(|place| crate::plugin_sandbox::is_network_origin(place))
    {
        return Err("network lists up to 8 origins such as https://api.example.com.".into());
    }
    if [&manifest.author, &manifest.homepage].into_iter().flatten().any(|value| !valid_text(value, 300)) {
        return Err("Invalid plugin author or homepage.".into());
    }
    Ok(manifest)
}

/// A file of a package: a relative path of plain names that cannot leave the package's folder.
/// The same rules as isPackagePath in apps/editor/src/plugins/manifest.ts.
fn is_package_path(path: &str) -> bool {
    let parts: Vec<&str> = path.split('/').collect();
    !path.is_empty()
        && path.len() <= 200
        && parts.len() <= 8
        && parts.iter().all(|part| {
            let mut bytes = part.bytes();
            let stem = part.split('.').next().unwrap_or_default().to_ascii_lowercase();
            let reserved = matches!(stem.as_str(), "con" | "prn" | "aux" | "nul")
                || ((stem.starts_with("com") || stem.starts_with("lpt"))
                    && stem.len() == 4
                    && matches!(stem.as_bytes()[3], b'1'..=b'9'));
            bytes.next().is_some_and(|first| first.is_ascii_alphanumeric() || first == b'_')
                && bytes.all(|byte| byte.is_ascii_alphanumeric() || b" _.-".contains(&byte))
                && !part.ends_with('.')
                && !part.ends_with(' ')
                && !reserved
        })
}

/// Reads one file of a package as text. No part of its path may be a link.
fn read_package_file(folder: &Path, relative: &str, total: &mut u64) -> Result<String, String> {
    let mut path = folder.to_path_buf();
    for part in relative.split('/') {
        path.push(part);
        let metadata = fs::symlink_metadata(&path).map_err(|error| format!("{relative}: {error}"))?;
        if is_link(&metadata) {
            return Err(format!("{relative} must not be a link."));
        }
    }
    let metadata = fs::symlink_metadata(&path).map_err(|error| format!("{relative}: {error}"))?;
    if !metadata.is_file() {
        return Err(format!("{relative} must be a regular file."));
    }
    if metadata.len() > MAX_FILE_BYTES {
        return Err(format!("{relative} exceeds 4 MiB."));
    }
    let mut data = Vec::new();
    File::open(&path)
        .and_then(|file| file.take(MAX_FILE_BYTES + 1).read_to_end(&mut data))
        .map_err(|error| format!("{relative}: {error}"))?;
    *total += data.len() as u64;
    if data.len() as u64 > MAX_FILE_BYTES || *total > MAX_PACKAGE_BYTES {
        return Err("A plugin package is limited to 4 MiB a file and 16 MiB in all.".into());
    }
    String::from_utf8(data).map_err(|_| format!("{relative} is not UTF-8 text."))
}

/// Finds the plugin again and reads the files the editor needs to run it.
fn load(root: &Path, id: &str, paths: &[String]) -> Result<LoadedPlugin, String> {
    if paths.len() > MAX_PACKAGE_FILES {
        return Err("Too many plugin files.".into());
    }
    let mut found = None;
    for folder in packages(root).map_err(|error| error.to_string())? {
        let manifest_path = folder.join("plugin.json");
        if fs::symlink_metadata(&manifest_path).is_err() {
            continue;
        }
        if let Ok(manifest) = manifest(&manifest_path) {
            if manifest.id == id {
                if found.is_some() {
                    return Err(format!("Duplicate plugin ID: {id}."));
                }
                found = Some((folder, manifest));
            }
        }
    }
    let (folder, manifest) = found.ok_or_else(|| format!("{id} is no longer in the plugin folder."))?;
    let mut files = BTreeMap::new();
    let mut total = 0;
    for relative in paths {
        if !is_package_path(relative) {
            return Err(format!("Invalid plugin file path: {relative}"));
        }
        if !files.contains_key(relative) {
            let text = read_package_file(&folder, relative, &mut total)?;
            files.insert(relative.clone(), text);
        }
    }
    Ok(LoadedPlugin { manifest, files })
}

fn packages(root: &Path) -> io::Result<Vec<PathBuf>> {
    let metadata = match fs::symlink_metadata(root) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error),
    };
    if !metadata.is_dir() || is_link(&metadata) {
        return Err(io::Error::other(
            "Plugin folder must be a regular directory.",
        ));
    }
    let mut paths = Vec::new();
    for (index, entry) in fs::read_dir(root)?.enumerate() {
        if index == MAX_DIRECTORY_ENTRIES {
            return Err(io::Error::other("Plugin folder exceeds 512 entries."));
        }
        let path = entry?.path();
        let metadata = fs::symlink_metadata(&path)?;
        if metadata.is_dir() && !is_link(&metadata) {
            paths.push(path);
        }
    }
    paths.sort();
    Ok(paths)
}

fn scan(root: &Path) -> PluginCatalog {
    let mut catalog = PluginCatalog {
        folder: root.display().to_string(),
        plugins: Vec::new(),
        issues: Vec::new(),
    };
    let paths = match packages(root) {
        Ok(paths) => paths,
        Err(error) => {
            catalog.issues.push(format!("{}: {error}", root.display()));
            return catalog;
        }
    };
    let mut candidates = BTreeMap::<String, Option<PluginManifest>>::new();
    for path in paths {
        let manifest_path = path.join("plugin.json");
        match fs::symlink_metadata(&manifest_path) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => continue,
            _ => {}
        }
        match manifest(&manifest_path) {
            Ok(plugin) => {
                use std::collections::btree_map::Entry;
                match candidates.entry(plugin.id.clone()) {
                    Entry::Vacant(entry) => {
                        entry.insert(Some(plugin));
                    }
                    Entry::Occupied(mut entry) => {
                        if entry.insert(None).is_some() {
                            catalog
                                .issues
                                .push(format!("Duplicate plugin ID: {}.", plugin.id));
                        }
                    }
                }
            }
            Err(error) => catalog.issues.push(format!("{}: {error}", path.display())),
        }
    }
    catalog.plugins = candidates.into_values().flatten().collect();
    catalog
}

fn default_folder() -> Result<PathBuf, String> {
    let executable = std::env::current_exe().map_err(|error| error.to_string())?;
    #[cfg(target_os = "linux")]
    let executable = std::env::var_os("APPIMAGE")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute())
        .unwrap_or(executable);
    executable
        .parent()
        .map(|parent| parent.join("plugins"))
        .ok_or_else(|| "Could not locate the executable's plugin folder.".into())
}

pub(crate) fn prepare_default_folder() {
    if let Ok(folder) = default_folder() {
        let _ = fs::create_dir_all(folder);
    }
}

fn main_editor(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("Plugins can only be configured from the main editor.".into())
    }
}

#[tauri::command]
pub async fn desktop_plugins_discover(
    window: tauri::WebviewWindow,
    folder: Option<String>,
) -> Result<PluginCatalog, String> {
    main_editor(&window)?;
    let root = plugin_root(folder)?;
    tauri::async_runtime::spawn_blocking(move || scan(&root))
        .await
        .map_err(|error| error.to_string())
}

fn plugin_root(folder: Option<String>) -> Result<PathBuf, String> {
    match folder {
        Some(path) => {
            let path = PathBuf::from(path);
            if !path.is_absolute() {
                return Err("Choose an absolute plugin folder.".into());
            }
            Ok(path)
        }
        None => default_folder(),
    }
}

/// The plugin, read again from its folder, with the files the editor names.
#[tauri::command]
pub async fn desktop_plugins_load(
    window: tauri::WebviewWindow,
    folder: Option<String>,
    id: String,
    paths: Vec<String>,
) -> Result<LoadedPlugin, String> {
    main_editor(&window)?;
    let root = plugin_root(folder)?;
    tauri::async_runtime::spawn_blocking(move || load(&root, &id, &paths))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn desktop_plugins_choose_folder(
    window: tauri::WebviewWindow,
) -> Result<Option<String>, String> {
    main_editor(&window)?;
    rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title("Choose the plugin folder")
        .pick_folder()
        .await
        .map(|folder| {
            let path = folder.path();
            let metadata = fs::symlink_metadata(path).map_err(|error| error.to_string())?;
            if !metadata.is_dir() || is_link(&metadata) {
                return Err("Choose a regular directory for the plugin folder.".into());
            }
            path.to_str()
                .map(str::to_owned)
                .ok_or_else(|| "The folder path cannot be represented as text.".into())
        })
        .transpose()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn package(root: &Path, folder: &str, contents: &str) {
        let directory = root.join(folder);
        fs::create_dir(&directory).unwrap();
        fs::write(directory.join("plugin.json"), contents).unwrap();
    }

    const VALID: &str =
        r#"{"id":"example.tools","name":"Example Tools","version":"1.0.0","apiVersion":1}"#;

    #[test]
    fn discovers_supported_manifests_without_loading_payloads() {
        let root = crate::test_tempdir().unwrap();
        package(root.path(), "valid", VALID);
        fs::write(root.path().join("valid").join("plugin.js"), "throw Error()").unwrap();
        package(
            root.path(),
            "future",
            &VALID.replace("apiVersion\":1", "apiVersion\":2"),
        );
        package(root.path(), "invalid", "{");
        package(
            root.path(),
            "large",
            &" ".repeat(MAX_MANIFEST_BYTES as usize + 1),
        );
        fs::create_dir(root.path().join("unrelated")).unwrap();
        let catalog = scan(root.path());
        assert_eq!(catalog.plugins.len(), 1);
        assert_eq!(catalog.plugins[0].id, "example.tools");
        assert_eq!(catalog.issues.len(), 3);
        assert!(catalog
            .issues
            .iter()
            .any(|issue| issue.contains("Unsupported plugin API version")));
        assert!(catalog
            .issues
            .iter()
            .any(|issue| issue.contains("exceeds 16 KiB")));
    }

    #[test]
    fn reports_duplicate_ids_without_picking_a_winner() {
        let root = crate::test_tempdir().unwrap();
        package(root.path(), "first", VALID);
        package(root.path(), "second", VALID);
        let catalog = scan(root.path());
        assert!(catalog.plugins.is_empty());
        assert_eq!(catalog.issues, ["Duplicate plugin ID: example.tools."]);
    }

    #[test]
    fn checks_what_a_plugin_asks_for() {
        let root = crate::test_tempdir().unwrap();
        let full = r#"{"id":"example.full","name":"Full","version":"2.0.0","apiVersion":1,"main":"lib/main.js","permissions":["document.write","scripts.write"],"network":["https://api.example.com"],"author":"Someone","homepage":"https://example.com","contributes":{"commands":[{"id":"go","title":"Go"}]}}"#;
        package(root.path(), "full", full);
        package(root.path(), "unknown-permission", &VALID.replace("\"apiVersion\":1", "\"apiVersion\":1,\"permissions\":[\"files.write\"]"));
        package(root.path(), "ipc", &VALID.replace("\"apiVersion\":1", "\"apiVersion\":1,\"network\":[\"http://ipc.localhost\"]"));
        package(root.path(), "escape", &VALID.replace("\"apiVersion\":1", "\"apiVersion\":1,\"main\":\"../main.js\""));
        package(root.path(), "extra", &VALID.replace("\"apiVersion\":1", "\"apiVersion\":1,\"run\":true"));
        let catalog = scan(root.path());
        assert_eq!(catalog.plugins.len(), 1, "{:?}", catalog.issues);
        assert_eq!(catalog.plugins[0].main.as_deref(), Some("lib/main.js"));
        assert_eq!(catalog.issues.len(), 4);
        let sent = serde_json::to_value(&catalog.plugins[0]).unwrap();
        assert_eq!(sent["apiVersion"], 1);
        assert_eq!(sent["contributes"]["commands"][0]["id"], "go");
    }

    #[test]
    fn package_paths_stay_inside_the_package() {
        for good in ["main.js", "lib/Input.ts", "panels/stats panel.html", "_x/y-z.js"] {
            assert!(is_package_path(good), "{good}");
        }
        for bad in ["", "../main.js", "./main.js", "lib/../../x.js", "/main.js", "lib\\main.js", "C:/main.js", "main.js.", "lib//main.js", "con.js", "lpt1", ".hidden.js", "a/b/c/d/e/f/g/h/i.js"] {
            assert!(!is_package_path(bad), "{bad}");
        }
    }

    #[test]
    fn loads_only_the_named_regular_files_of_the_plugin() {
        let root = crate::test_tempdir().unwrap();
        package(root.path(), "tools", &VALID.replace("\"apiVersion\":1", "\"apiVersion\":1,\"main\":\"main.js\""));
        let folder = root.path().join("tools");
        fs::write(folder.join("main.js"), "splash.commands.register('go', () => {});").unwrap();
        fs::create_dir(folder.join("lib")).unwrap();
        fs::write(folder.join("lib").join("Input.ts"), "export class Input {}").unwrap();
        fs::write(folder.join("binary.js"), [0xff, 0xfe, 0x00]).unwrap();
        let loaded = load(root.path(), "example.tools", &["main.js".into(), "lib/Input.ts".into()]).unwrap();
        assert_eq!(loaded.manifest.main.as_deref(), Some("main.js"));
        assert_eq!(loaded.files["lib/Input.ts"], "export class Input {}");
        assert!(load(root.path(), "example.tools", &["binary.js".into()]).unwrap_err().contains("UTF-8"));
        assert!(load(root.path(), "example.tools", &["../tools/main.js".into()]).unwrap_err().contains("Invalid"));
        assert!(load(root.path(), "example.tools", &["missing.js".into()]).is_err());
        assert!(load(root.path(), "example.other", &[]).unwrap_err().contains("no longer"));
        fs::write(folder.join("large.js"), vec![b' '; MAX_FILE_BYTES as usize + 1]).unwrap();
        assert!(load(root.path(), "example.tools", &["large.js".into()]).unwrap_err().contains("4 MiB"));
    }

    #[test]
    fn a_missing_folder_is_empty_and_default_is_absolute() {
        let root = crate::test_tempdir().unwrap();
        assert!(scan(&root.path().join("absent")).issues.is_empty());
        let default = default_folder().unwrap();
        assert!(default.is_absolute());
        assert!(default.ends_with("plugins"));
    }

    #[test]
    fn rejects_a_non_directory_root_and_enforces_scan_bounds() {
        let root = crate::test_tempdir().unwrap();
        for index in 0..MAX_DIRECTORY_ENTRIES {
            fs::write(root.path().join(index.to_string()), "").unwrap();
        }
        assert!(packages(root.path()).unwrap().is_empty());
        assert!(packages(&root.path().join("0")).is_err());
        fs::write(root.path().join("extra"), "").unwrap();
        assert!(packages(root.path())
            .unwrap_err()
            .to_string()
            .contains("512"));
    }
}
