use crate::{err, Result};
use serde_json::json;
use std::path::{Path, PathBuf};
use tauri::{
    plugin::{Builder, PluginHandle, TauriPlugin},
    Manager, WebviewWindow, Wry,
};

struct Trees(PluginHandle<Wry>);

#[derive(serde::Deserialize)]
pub struct CleanupScan {
    pub entries: crate::project_cleanup::Inventory,
    pub token: String,
}

pub fn cleanup_scan(window: &WebviewWindow, root: &Path) -> Result<CleanupScan> {
    window
        .state::<Trees>()
        .0
        .run_mobile_plugin("cleanupScan", json!({"folder":root}))
        .map_err(err)
}

pub fn cleanup_apply(
    window: &WebviewWindow,
    root: &Path,
    token: &str,
    files: Vec<String>,
) -> Result<()> {
    window
        .state::<Trees>()
        .0
        .run_mobile_plugin(
            "cleanupApply",
            json!({"folder":root, "token": token, "files": files}),
        )
        .map_err(err)
}

pub fn init() -> TauriPlugin<Wry> {
    Builder::new("project-tree")
        .setup(|app, api| {
            let handle =
                api.register_android_plugin("studio.splash.animator", "ProjectTreePlugin")?;
            app.manage(Trees(handle));
            Ok(())
        })
        .build()
}

// Only registered, picker-created working directories can reach publish. The
// plugin also requires a live grant for this exact path and never accepts a URI.
pub fn external(root: &Path) -> bool {
    root.parent()
        .and_then(Path::parent)
        .is_some_and(|p| p.ends_with("project-trees"))
}

pub fn recent(window: &WebviewWindow, folders: Vec<String>) -> Result<()> {
    window
        .state::<Trees>()
        .0
        .run_mobile_plugin("recent", json!({ "folders": folders }))
        .map_err(err)
}

pub fn pick(
    window: &WebviewWindow,
    name: Option<&str>,
    recent: Option<&str>,
) -> Result<Option<PathBuf>> {
    #[derive(serde::Deserialize)]
    struct Selection {
        folder: PathBuf,
    }
    let picked: Option<Selection> = window
        .state::<Trees>()
        .0
        .run_mobile_plugin("pick", json!({ "name": name, "recent": recent }))
        .map_err(err)?;
    Ok(picked.map(|p| p.folder))
}

pub fn release(window: &WebviewWindow, root: &Path) -> Result<()> {
    if !external(root) {
        return Ok(());
    }
    window
        .state::<Trees>()
        .0
        .run_mobile_plugin("release", json!({ "folder": root }))
        .map_err(err)
}

pub fn publish(window: &WebviewWindow, root: &Path, target: &str, staged: &Path) -> Result<()> {
    window.state::<Trees>().0.run_mobile_plugin("publish", json!({
        "folder": root, "target": target, "stage": staged.file_name().and_then(|v| v.to_str())
    })).map_err(err)
}
