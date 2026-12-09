use percent_encoding::percent_decode_str;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{self, Read, Write},
    path::{Component, Path, PathBuf},
    sync::Mutex,
};
use tauri::{http, Manager, WebviewWindow};
use uuid::Uuid;

use crate::desktop_plugins::is_link;

const ENTRY: &str = "theme.css";
const MAX_ASSET_BYTES: u64 = 16 * 1024 * 1024;
const MAX_FOLDERS: usize = 512;
const LIGHT_CSS: &[u8] = include_bytes!("../resources/themes/Light/theme.css");
/// Earlier stock Light themes, from before the installed stock version was recorded.
const PREVIOUS_LIGHT_SHA256: [[u8; 32]; 8] = [
    [
        0xf3, 0xff, 0x21, 0xe1, 0xd2, 0x53, 0xb4, 0x60, 0x41, 0x7d, 0xa7, 0xa6, 0x97, 0xe6, 0x53,
        0x26, 0xb8, 0x43, 0x8e, 0x07, 0xec, 0x0e, 0x91, 0xbd, 0xaf, 0xb0, 0x04, 0x07, 0x4c, 0x19,
        0xdf, 0xb8,
    ],
    [
        0xf9, 0x13, 0x9c, 0x08, 0xeb, 0x63, 0xa4, 0xf1, 0x58, 0x9c, 0xa4, 0xc2, 0xd3, 0x59, 0x6d,
        0xef, 0xb0, 0x4a, 0x8b, 0x67, 0x7d, 0x1d, 0xb5, 0x4e, 0xc2, 0x8f, 0x15, 0x06, 0x15, 0x4a,
        0xcf, 0x68,
    ],
    [
        0x5f, 0xbf, 0x50, 0xd1, 0x40, 0x22, 0x57, 0x41, 0x02, 0xfc, 0x36, 0x4f, 0x38, 0xb0, 0x85,
        0x21, 0xca, 0x8d, 0xda, 0xf9, 0x28, 0x50, 0xd9, 0xd6, 0xd4, 0xdb, 0x3e, 0x15, 0xdc, 0x1e,
        0x41, 0xc7,
    ],
    [
        0x08, 0x86, 0xe1, 0xab, 0x3d, 0x56, 0x47, 0xc8, 0x06, 0xc4, 0x7a, 0xde, 0x98, 0xc9, 0x36,
        0x46, 0x21, 0x7c, 0xc0, 0x24, 0x41, 0x4e, 0xa5, 0x0d, 0x17, 0xf2, 0x52, 0x88, 0xbe, 0xab,
        0x95, 0x0c,
    ],
    [
        0x19, 0x4b, 0x5b, 0x86, 0xb0, 0xd1, 0x1b, 0x7e, 0xbb, 0x8f, 0xf1, 0x2a, 0x2c, 0x38, 0x78,
        0xba, 0xff, 0xd8, 0x8d, 0x7e, 0x25, 0x7b, 0x01, 0x67, 0x95, 0x45, 0xcf, 0x64, 0x15, 0xe5,
        0x14, 0x8d,
    ],
    [
        0xe5, 0x2d, 0x27, 0xeb, 0x0b, 0x58, 0x91, 0x7a, 0x5a, 0x6a, 0x5a, 0x03, 0x9a, 0x5f, 0xfd,
        0x33, 0x2f, 0x1f, 0x11, 0xed, 0x13, 0xcc, 0x76, 0x4c, 0x09, 0xea, 0x8f, 0x06, 0x63, 0xea,
        0x2d, 0xe3,
    ],
    [
        0x61, 0xed, 0x25, 0xa9, 0x3a, 0x19, 0x8d, 0xbe, 0x05, 0x97, 0x3d, 0x77, 0xa7, 0x61, 0x1b,
        0x40, 0x8b, 0x3b, 0xbe, 0x77, 0x39, 0x05, 0x2b, 0x3a, 0xa5, 0x1f, 0xe5, 0x5a, 0xf9, 0xa3,
        0xce, 0x25,
    ],
    [
        0x8f, 0xbc, 0xd0, 0xfc, 0x36, 0xa6, 0x9d, 0x34, 0x27, 0xab, 0x47, 0x4b, 0x81, 0x6e, 0xd4,
        0x45, 0xbc, 0x69, 0xa9, 0xeb, 0x70, 0xd8, 0xb0, 0x0a, 0x48, 0xce, 0x47, 0x6b, 0x4e, 0x3f,
        0xae, 0xd0,
    ],
];

#[derive(Default)]
pub struct DesktopTheme(Mutex<Option<(Uuid, PathBuf)>>);

#[derive(Serialize)]
pub struct ThemeCatalog {
    folder: String,
    themes: Vec<String>,
}

fn regular_directory(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|info| info.is_dir() && !is_link(&info))
}

fn default_folder(window: &WebviewWindow) -> Result<PathBuf, String> {
    let root = window
        .path()
        .app_data_dir()
        .map_err(crate::err)?
        .join("themes");
    let light = root.join("Light");
    fs::create_dir_all(&root).map_err(crate::err)?;
    if !regular_directory(&root) {
        return Err("Choose a regular directory for themes.".into());
    }
    fs::create_dir_all(&light).map_err(crate::err)?;
    prepare_light_theme(&light).map_err(crate::err)?;
    Ok(root)
}

/// Records the digest of the stock Light theme last written, so a later update can tell an
/// untouched copy from one the user edited.
const STOCK_MARKER: &str = ".splash-stock-sha256";

fn css_digest(css: &[u8]) -> [u8; 32] {
    Sha256::digest(String::from_utf8_lossy(css).replace("\r\n", "\n")).into()
}

/// Keeps the Light theme in the default themes folder the same as the one this version ships.
/// A copy the user edited is moved aside to "Light (edited)" first, which stays selectable.
fn prepare_light_theme(directory: &Path) -> io::Result<()> {
    if !regular_directory(directory) {
        return Ok(());
    }
    let path = directory.join(ENTRY);
    let marker = directory.join(STOCK_MARKER);
    let bundled = css_digest(LIGHT_CSS);
    if fs::symlink_metadata(&path).is_ok() {
        if !regular_file(&path) {
            return Ok(());
        }
        let mut current = Vec::new();
        File::open(&path)?
            .take(MAX_ASSET_BYTES)
            .read_to_end(&mut current)?;
        let digest = css_digest(&current);
        if digest != bundled {
            let recorded = regular_file(&marker)
                .then(|| fs::read(&marker).ok())
                .flatten();
            let stock =
                PREVIOUS_LIGHT_SHA256.contains(&digest) || recorded.as_deref() == Some(&digest[..]);
            if !stock {
                keep_light_edits(directory, &current)?;
            }
            let mut staged = tempfile::NamedTempFile::new_in(directory)?;
            staged.write_all(LIGHT_CSS)?;
            staged.persist(&path)?;
        }
    } else {
        OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)?
            .write_all(LIGHT_CSS)?;
    }
    let mut staged = tempfile::NamedTempFile::new_in(directory)?;
    staged.write_all(&bundled)?;
    staged.persist(&marker)?;
    Ok(())
}

/// Copies an edited Light theme into a new sibling folder before the stock theme replaces it.
fn keep_light_edits(directory: &Path, css: &[u8]) -> io::Result<()> {
    let root = directory
        .parent()
        .ok_or_else(|| io::Error::other("The Light theme has no themes folder."))?;
    for n in 1..=MAX_FOLDERS {
        let name = if n == 1 {
            "Light (edited)".to_string()
        } else {
            format!("Light (edited {n})")
        };
        let target = root.join(name);
        match fs::create_dir(&target) {
            Ok(()) => return fs::write(target.join(ENTRY), css),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error),
        }
    }
    Err(io::Error::other(
        "No free folder name to keep the edited Light theme.",
    ))
}

fn theme_root(window: &WebviewWindow, folder: Option<String>) -> Result<PathBuf, String> {
    let root = match folder {
        Some(path) => PathBuf::from(path),
        None => default_folder(window)?,
    };
    if !root.is_absolute() || !regular_directory(&root) {
        return Err("Choose a regular, absolute themes folder.".into());
    }
    Ok(root)
}

fn safe_component(name: &str) -> bool {
    !name.contains(['/', '\\', ':'])
        && !name.chars().any(char::is_control)
        && matches!(
            Path::new(name).components().next(),
            Some(Component::Normal(_))
        )
}

fn regular_file(path: &Path) -> bool {
    fs::symlink_metadata(path)
        .is_ok_and(|info| info.is_file() && !is_link(&info) && info.len() <= MAX_ASSET_BYTES)
}

fn theme_directory(root: &Path, name: &str) -> Option<PathBuf> {
    if !safe_component(name) {
        return None;
    }
    let directory = root.join(name);
    (regular_directory(&directory) && regular_file(&directory.join(ENTRY))).then_some(directory)
}

fn main_editor(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" && crate::editor_window_origin(window)? {
        Ok(())
    } else {
        Err("Themes can only be configured from the local main editor.".into())
    }
}

#[tauri::command]
pub async fn desktop_theme_catalog(
    window: WebviewWindow,
    folder: Option<String>,
) -> Result<ThemeCatalog, String> {
    main_editor(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let root = theme_root(&window, folder)?;
        let mut themes = Vec::new();
        for (index, entry) in fs::read_dir(&root).map_err(crate::err)?.enumerate() {
            if index == MAX_FOLDERS {
                return Err("Choose a themes folder with at most 512 entries.".into());
            }
            let entry = entry.map_err(crate::err)?;
            if let Ok(name) = entry.file_name().into_string() {
                if theme_directory(&root, &name).is_some() {
                    themes.push(name);
                }
            }
        }
        themes.sort_by_key(|name| name.to_lowercase());
        Ok(ThemeCatalog {
            folder: root.to_string_lossy().into_owned(),
            themes,
        })
    })
    .await
    .map_err(crate::err)?
}

#[tauri::command]
pub async fn desktop_theme_choose_folder(window: WebviewWindow) -> Result<Option<String>, String> {
    main_editor(&window)?;
    rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .set_title("Choose the themes folder")
        .pick_folder()
        .await
        .map(|folder| {
            folder
                .path()
                .to_str()
                .map(str::to_owned)
                .ok_or_else(|| "The folder path cannot be represented as text.".into())
        })
        .transpose()
}

fn stylesheet_url(id: Uuid) -> String {
    #[cfg(windows)]
    let origin = "http://splash-theme.localhost";
    #[cfg(not(windows))]
    let origin = "splash-theme://localhost";
    format!("{origin}/{id}/{ENTRY}")
}

#[tauri::command]
pub async fn desktop_theme_select(
    window: WebviewWindow,
    folder: Option<String>,
    name: Option<String>,
) -> Result<Option<String>, String> {
    main_editor(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let selected = name
            .map(|name| {
                let root = theme_root(&window, folder)?;
                let path = theme_directory(&root, &name).ok_or_else(|| {
                    "This theme folder needs a readable theme.css file.".to_owned()
                })?;
                Ok::<_, String>((Uuid::new_v4(), path.canonicalize().map_err(crate::err)?))
            })
            .transpose()?;
        let url = selected.as_ref().map(|(id, _)| stylesheet_url(*id));
        *window
            .state::<DesktopTheme>()
            .0
            .lock()
            .map_err(crate::err)? = selected;
        Ok(url)
    })
    .await
    .map_err(crate::err)?
}

fn asset_type(path: &Path) -> Option<&'static str> {
    Some(
        match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
            "css" => "text/css; charset=utf-8",
            "png" => "image/png",
            "apng" => "image/apng",
            "bmp" => "image/bmp",
            "jpeg" | "jpg" => "image/jpeg",
            "gif" => "image/gif",
            "webp" => "image/webp",
            "avif" => "image/avif",
            "svg" => "image/svg+xml",
            "ico" | "cur" => "image/x-icon",
            "woff" => "font/woff",
            "woff2" => "font/woff2",
            "ttf" => "font/ttf",
            "otf" => "font/otf",
            _ => return None,
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundled_light_replaces_older_stock_and_keeps_user_edits_beside_it() {
        let root = crate::test_tempdir().unwrap();
        let light = root.path().join("Light");
        fs::create_dir(&light).unwrap();
        prepare_light_theme(&light).unwrap();
        let css = light.join(ENTRY);
        assert_eq!(fs::read(&css).unwrap(), LIGHT_CSS);

        // A stock copy written by an earlier version is replaced without a backup, also one
        // larger than any earlier stock theme.
        let older = b":root { --accent: teal; }\n".repeat(400);
        fs::write(&css, &older).unwrap();
        fs::write(light.join(STOCK_MARKER), css_digest(&older)).unwrap();
        prepare_light_theme(&light).unwrap();
        assert_eq!(fs::read(&css).unwrap(), LIGHT_CSS);
        assert!(!root.path().join("Light (edited)").exists());

        // An edited copy is replaced too, and kept in a new theme folder.
        fs::write(&css, b":root { --accent: purple; }").unwrap();
        prepare_light_theme(&light).unwrap();
        assert_eq!(fs::read(&css).unwrap(), LIGHT_CSS);
        assert_eq!(
            fs::read(root.path().join("Light (edited)").join(ENTRY)).unwrap(),
            b":root { --accent: purple; }"
        );
        fs::write(&css, b":root { --accent: green; }").unwrap();
        prepare_light_theme(&light).unwrap();
        assert_eq!(
            fs::read(root.path().join("Light (edited 2)").join(ENTRY)).unwrap(),
            b":root { --accent: green; }"
        );
        assert_eq!(
            fs::read(root.path().join("Light (edited)").join(ENTRY)).unwrap(),
            b":root { --accent: purple; }"
        );
    }

    #[test]
    fn themes_serve_relative_assets_and_reject_paths_outside_the_package() {
        let temp = crate::test_tempdir().unwrap();
        let root = temp.path().join("Example");
        fs::create_dir_all(root.join("assets")).unwrap();
        fs::write(root.join(ENTRY), b"body { color: red; }").unwrap();
        fs::write(root.join("assets/accent icon.svg"), b"<svg/>").unwrap();
        fs::write(root.join("assets/theme.woff2"), b"font").unwrap();
        fs::write(root.join("assets/script.js"), b"// script").unwrap();
        fs::write(temp.path().join("outside.css"), b"body {}").unwrap();
        assert_eq!(theme_directory(temp.path(), "Example"), Some(root.clone()));
        assert!(theme_directory(temp.path(), "..").is_none());

        let root = root.canonicalize().unwrap();
        assert_eq!(
            read_asset(&root, ENTRY).unwrap().0,
            "text/css; charset=utf-8"
        );
        assert_eq!(
            read_asset(&root, "assets/accent%20icon.svg").unwrap().0,
            "image/svg+xml"
        );
        assert_eq!(
            read_asset(&root, "assets/theme.woff2").unwrap().0,
            "font/woff2"
        );
        for path in [
            "../outside.css",
            "%2e%2e/outside.css",
            "assets%5cscript.js",
            "assets/script.js",
        ] {
            assert!(read_asset(&root, path).is_none(), "{path}");
        }
    }
}

fn read_asset(root: &Path, relative: &str) -> Option<(&'static str, Vec<u8>)> {
    if !regular_directory(root) || root.canonicalize().ok()? != root {
        return None;
    }
    let mut path = root.to_owned();
    let mut segments = relative.split('/').peekable();
    while let Some(segment) = segments.next() {
        let name = percent_decode_str(segment).decode_utf8().ok()?;
        if !safe_component(&name) {
            return None;
        }
        path.push(name.as_ref());
        if segments.peek().is_some() && !regular_directory(&path) {
            return None;
        }
    }
    let mime = asset_type(&path)?;
    if !regular_file(&path) || !path.canonicalize().ok()?.starts_with(root) {
        return None;
    }
    let mut bytes = Vec::new();
    File::open(path)
        .ok()?
        .take(MAX_ASSET_BYTES + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    (bytes.len() as u64 <= MAX_ASSET_BYTES).then_some((mime, bytes))
}

pub fn serve(
    context: tauri::UriSchemeContext<'_, tauri::Wry>,
    request: http::Request<Vec<u8>>,
    responder: tauri::UriSchemeResponder,
) {
    let path = request.uri().path().trim_start_matches('/').to_owned();
    let label = context.webview_label();
    let editor = label == "main" || label.starts_with("script-panel-");
    let root = if editor && request.method() == http::Method::GET {
        context
            .app_handle()
            .state::<DesktopTheme>()
            .0
            .lock()
            .ok()
            .and_then(|selection| selection.clone())
    } else {
        None
    };
    tauri::async_runtime::spawn_blocking(move || {
        let asset = root.and_then(|(id, root)| {
            let (requested, relative) = path.split_once('/')?;
            (Uuid::parse_str(requested).ok()? == id).then_some(())?;
            read_asset(&root, relative)
        });
        let (status, mime, bytes) = match asset {
            Some((mime, bytes)) => (http::StatusCode::OK, mime, bytes),
            None => (http::StatusCode::NOT_FOUND, "text/plain", Vec::new()),
        };
        responder.respond(
            http::Response::builder()
                .status(status)
                .header(http::header::CONTENT_TYPE, mime)
                .header(http::header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .header(http::header::X_CONTENT_TYPE_OPTIONS, "nosniff")
                .header(http::header::CONTENT_SECURITY_POLICY, "default-src 'none'")
                .body(bytes)
                .expect("valid theme response"),
        );
    });
}
