use crate::{err, matches_native_file, no_links, Result};
use std::{
    io::Write,
    path::{Path, PathBuf},
};
use tauri::{
    ipc::{InvokeBody, Request},
    WebviewWindow,
};

#[tauri::command]
pub fn save_script_preview(window: WebviewWindow, request: Request<'_>) -> Result<bool> {
    crate::audio_storage::main_editor(&window)?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected an interactive HTML preview.".into());
    };
    if !bytes.starts_with(b"<!doctype html>") || bytes.len() > 64 * 1024 * 1024 {
        return Err("Expected an interactive HTML document of at most 64 MiB.".into());
    }
    let Some(file) = crate::project_dialog(&window, "Save script preview", "SPLASH_NATIVE_PROJECT_SAVE_FOLDER")
        .set_file_name("splash-script-preview.html")
        .add_filter("Interactive HTML", &["html"])
        .save_file()
    else {
        return Ok(false);
    };
    publish(&file, "html", bytes)?;
    Ok(true)
}

#[tauri::command]
pub fn save_image_export(window: WebviewWindow, request: Request<'_>) -> Result<bool> {
    crate::audio_storage::main_editor(&window)?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected export data.".into());
    };
    let name = request.headers().get("x-splash-filename").and_then(|value| value.to_str().ok())
        .ok_or("Missing export filename.")?;
    if name.len() > 240 || !name.bytes().all(|byte| byte.is_ascii_alphanumeric() || b" _-.".contains(&byte)) {
        return Err("Invalid export filename.".into());
    }
    let (extension, description) = match name.rsplit_once('.') {
        Some((_, "png")) if bytes.starts_with(b"\x89PNG\r\n\x1a\n") => ("png", "PNG image"),
        Some((_, "gif")) if bytes.starts_with(b"GIF89a") => ("gif", "GIF animation"),
        Some((_, "zip")) if bytes.starts_with(b"PK\x03\x04") => ("zip", "PNG archive"),
        // A movie published as one page.
        Some((_, "html")) if bytes.starts_with(b"<!doctype html>") => ("html", "HTML movie"),
        _ => return Err("Invalid export format.".into()),
    };
    if bytes.len() > 512 * 1024 * 1024 {
        return Err("Export exceeds the 512 MiB output limit.".into());
    }
    let title = if extension == "html" { "Save HTML movie" } else { "Save image export" };
    let Some(file) = crate::project_dialog(&window, title, "SPLASH_NATIVE_PROJECT_SAVE_FOLDER")
        .set_file_name(name).add_filter(description, &[extension]).save_file()
    else { return Ok(false); };
    publish(&file, extension, bytes)?;
    Ok(true)
}

pub fn publish(selection: &Path, extension: &str, bytes: &[u8]) -> Result<PathBuf> {
    let appended = selection.extension().is_none();
    let file = if appended {
        selection.with_extension(extension)
    } else {
        selection.to_path_buf()
    };
    if !file
        .extension()
        .and_then(|value| value.to_str())
        .is_some_and(|value| value.eq_ignore_ascii_case(extension))
    {
        return Err(format!("Choose a .{extension} filename."));
    }
    no_links(&file)?;
    if file.ancestors().skip(1).any(|path| {
        path.extension()
            .and_then(|value| value.to_str())
            .is_some_and(|value| value.eq_ignore_ascii_case("spl"))
    }) {
        return Err("Choose an export location outside any .spl folder.".into());
    }
    let parent = file.parent().ok_or("Invalid export location.")?;
    let identity = same_file::Handle::from_path(parent).map_err(err)?;
    let mut staged = tempfile::NamedTempFile::new_in(parent).map_err(err)?;
    staged.write_all(bytes).map_err(err)?;
    staged.as_file().sync_all().map_err(err)?;
    no_links(&file)?;
    if !matches_native_file(parent, &identity) {
        return Err("The destination folder moved during export.".into());
    }
    if appended {
        // The chooser confirmed the extensionless path, so never replace an
        // existing file at the new path that we derived from it.
        staged.persist_noclobber(&file).map_err(err)?;
    } else {
        staged.persist(&file).map_err(err)?;
    }
    Ok(file)
}
