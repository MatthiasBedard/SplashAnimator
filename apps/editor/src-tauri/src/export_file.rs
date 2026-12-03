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
