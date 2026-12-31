//! Only Splash-generated revision files are candidates. The UI selects categories,
//! never paths. Rebuild the plan under both save locks before removing anything.
use crate::{err, read, relative, save_lock::NativeSaveLock, AuthorizedFolder, Projects, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    time::{SystemTime, UNIX_EPOCH},
};

const MAIN: &str = "project.json";
const RECOVERY: &str = ".splash/autosaves";
const LATEST: &str = ".splash/autosaves/latest.json";
const MOBILE: &str = "splash-autosaves/latest.json";
const CHANGED: &str = "The project changed. Scan again before cleaning up.";
const INVALID: &str = "Could not verify every project revision. No files were removed.";

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    format: String,
    revision: String,
    saved_at: String,
    scene: String,
    scene_catalog: Option<String>,
    timeline: String,
    vectors: String,
}

impl Manifest {
    fn parts(&self) -> impl Iterator<Item = &str> {
        [
            Some(self.scene.as_str()),
            self.scene_catalog.as_deref(),
            Some(&self.timeline),
            Some(&self.vectors),
        ]
        .into_iter()
        .flatten()
    }
}

#[derive(Deserialize, Serialize)]
pub(crate) struct Entry {
    size: u64,
    modified: u64,
    #[cfg(target_os = "android")]
    identity: Option<String>,
    manifest: Option<Manifest>,
    digest: Option<String>,
}

pub(crate) type Inventory = BTreeMap<String, Entry>;

#[derive(Deserialize)]
pub(crate) struct Choice {
    stamp: String,
    keep: usize,
    unused: bool,
}

#[derive(Serialize, Default)]
struct Group {
    files: usize,
    bytes: u64,
    #[serde(rename = "savedAt", skip_serializing_if = "Option::is_none")]
    date: Option<String>,
    #[serde(skip)]
    names: Vec<String>,
}

impl Group {
    fn add(&mut self, name: &str, entry: &Entry) {
        self.bytes += entry.size;
        self.files += 1;
        self.names.push(name.to_owned());
    }
}

#[derive(Serialize)]
struct Plan {
    stamp: String,
    history: Vec<Group>,
    unused: Group,
    deferred: usize,
}

fn generated(name: &str) -> bool {
    let Some(stem) = name.strip_suffix(".json") else {
        return false;
    };
    [
        "vectors/",
        "timelines/main-",
        "scenes/main-",
        "scenes/catalog-",
        ".splash/autosaves/previous-",
    ]
    .iter()
    .any(|prefix| {
        stem.strip_prefix(prefix)
            .is_some_and(|id| uuid::Uuid::parse_str(id).is_ok_and(|v| v.to_string() == id))
    })
}

fn millis(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn plan(inventory: &Inventory, revision: &str) -> Result<Plan> {
    let mut seen = HashSet::new();
    let mut history = Vec::new();
    let mut unused = Group::default();
    let mut deferred: usize = 0;
    let mut previous = Vec::new();
    let mut hash = Sha256::new();
    for (name, entry) in inventory {
        hash.update(serde_json::to_vec(&(name, entry)).map_err(err)?);
        if matches!(name.as_str(), MAIN | LATEST | MOBILE)
            || name.starts_with(".splash/autosaves/previous-")
        {
            let manifest = entry.manifest.as_ref().ok_or(INVALID)?;
            if manifest.format != "splash-directory"
                || manifest.saved_at.is_empty()
                || manifest.parts().any(|part| {
                    !generated(part)
                        || part.starts_with(".splash/")
                        || !inventory.contains_key(part)
                })
            {
                return Err(INVALID.into());
            }
            if name.starts_with(".splash/autosaves/previous-") {
                if !generated(name) {
                    return Err(INVALID.into());
                }
                previous.push((name, entry, manifest));
            } else {
                seen.extend(manifest.parts());
            }
        }
    }
    if inventory
        .get(MAIN)
        .and_then(|e| e.manifest.as_ref())
        .map(|m| m.revision.as_str())
        != Some(revision)
    {
        return Err("The saved project changed. Reopen it before cleanup.".into());
    }
    // A shared part belongs to the newest revision needing it. Keeping a prefix
    // of this list therefore also keeps every file those revisions reference.
    previous.sort_by(|a, b| b.2.saved_at.cmp(&a.2.saved_at));
    for (name, entry, manifest) in previous {
        let mut group = Group {
            date: Some(manifest.saved_at.clone()),
            ..Group::default()
        };
        group.add(name, entry);
        for part in manifest.parts() {
            if seen.insert(part) {
                group.add(part, &inventory[part]);
            }
        }
        history.push(group);
    }
    // A different writer may still be preparing a new revision before taking
    // its manifest lock. Leave fresh or undated unreferenced files alone.
    let cutoff = millis(SystemTime::now()).saturating_sub(3_600_000);
    for (name, entry) in inventory {
        if generated(name) && !name.starts_with(".splash/") && !seen.contains(name.as_str()) {
            if entry.modified > 0 && entry.modified < cutoff {
                unused.add(name, entry);
            } else {
                deferred += 1;
            }
        }
    }
    hash.update(deferred.to_le_bytes());
    Ok(Plan {
        stamp: hex(&hash.finalize()),
        history,
        unused,
        deferred,
    })
}

impl Plan {
    fn selected(&self, choice: &Choice) -> Result<Vec<String>> {
        if choice.stamp != self.stamp || choice.keep > self.history.len() {
            return Err(CHANGED.into());
        }
        let mut files: Vec<_> = self
            .history
            .iter()
            .skip(choice.keep)
            .chain(choice.unused.then_some(&self.unused))
            .flat_map(|g| g.names.iter().cloned())
            .collect();
        // If interrupted, leave unreferenced components, never a retained
        // manifest pointing at a file we just deleted.
        files.sort_by_key(|p| !p.starts_with(".splash/"));
        Ok(files)
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn scan(folder: &AuthorizedFolder) -> Result<Inventory> {
    folder.verify()?;
    let mut result = Inventory::new();
    for dir in [
        "",
        RECOVERY,
        "splash-autosaves",
        "scenes",
        "timelines",
        "vectors",
    ] {
        let path = if dir.is_empty() {
            folder.root.clone()
        } else {
            relative(&folder.root, dir)?
        };
        if !path.try_exists().map_err(err)? {
            continue;
        }
        for item in fs::read_dir(path).map_err(err)? {
            let item = item.map_err(err)?;
            let Some(leaf) = item.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            if matches!(dir, "" | RECOVERY | "splash-autosaves")
                && leaf.starts_with("splash-")
                && leaf.ends_with(".bak")
            {
                return Err("An interrupted save left a backup. Check it before cleanup.".into());
            }
            let name = if dir.is_empty() {
                leaf
            } else {
                format!("{dir}/{leaf}")
            };
            let manifest = matches!(name.as_str(), MAIN | LATEST | MOBILE)
                || (dir == RECOVERY
                    && name.starts_with(".splash/autosaves/previous-")
                    && name.ends_with(".json"));
            if !manifest && !generated(&name) {
                continue;
            }
            let file = relative(&folder.root, &name)?;
            let meta = fs::symlink_metadata(&file).map_err(err)?;
            if !meta.is_file() {
                return Err(INVALID.into());
            }
            let mut entry = Entry {
                size: meta.len(),
                modified: millis(meta.modified().map_err(err)?),
                #[cfg(target_os = "android")]
                identity: None,
                manifest: None,
                digest: None,
            };
            if manifest {
                let text = read(&file)?;
                entry.manifest = Some(serde_json::from_str(&text).map_err(|_| INVALID)?);
                entry.digest = Some(hex(&Sha256::digest(text.as_bytes())));
            }
            result.insert(name, entry);
        }
    }
    Ok(result)
}

fn local(
    folder: &AuthorizedFolder,
    revision: &str,
    choice: Option<Choice>,
) -> Result<serde_json::Value> {
    let Some(choice) = choice else {
        return serde_json::to_value(plan(&scan(folder)?, revision)?).map_err(err);
    };
    folder.verify()?;
    let main = NativeSaveLock::acquire(&relative(&folder.root, "project.json.lock")?)?;
    let recovery = relative(&folder.root, RECOVERY)?;
    fs::create_dir_all(&recovery).map_err(err)?;
    let auto = NativeSaveLock::acquire(&relative(
        &folder.root,
        ".splash/autosaves/latest.json.lock",
    )?)?;
    let inventory = scan(folder)?;
    let files = plan(&inventory, revision)?.selected(&choice)?;
    for name in files {
        folder.verify()?;
        if !main.is_current() || !auto.is_current() {
            return Err(CHANGED.into());
        }
        let path = relative(&folder.root, &name)?;
        let meta = fs::symlink_metadata(&path).map_err(err)?;
        let entry = &inventory[&name];
        if !meta.is_file()
            || meta.len() != entry.size
            || millis(meta.modified().map_err(err)?) != entry.modified
        {
            return Err(CHANGED.into());
        }
        fs::remove_file(path).map_err(err)?;
    }
    Ok(serde_json::Value::Null)
}

#[tauri::command(async)]
pub(crate) fn project_cleanup(
    window: tauri::WebviewWindow,
    state: tauri::State<Projects>,
    project: String,
    revision: String,
    cleanup: Option<Choice>,
) -> Result<serde_json::Value> {
    crate::audio_storage::main_editor(&window)?;
    let folder = crate::authorized(&state, &project)?;
    #[cfg(target_os = "android")]
    if crate::android_tree::external(&folder.root) {
        let scan = crate::android_tree::cleanup_scan(&window, &folder.root)?;
        let plan = plan(&scan.entries, &revision)?;
        if let Some(choice) = cleanup {
            folder.verify()?;
            crate::android_tree::cleanup_apply(
                &window,
                &folder.root,
                &scan.token,
                plan.selected(&choice)?,
            )?;
            return Ok(serde_json::Value::Null);
        }
        return serde_json::to_value(plan).map_err(err);
    }
    local(&folder, &revision, cleanup)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{authorized, register, test_tempdir, write_new};
    use std::path::Path;

    fn revision(root: &Path, name: &str, date: &str) -> String {
        let id = uuid::Uuid::new_v4().to_string();
        let scene = format!("scenes/main-{id}.json");
        let timeline = format!("timelines/main-{id}.json");
        let vectors = format!("vectors/{id}.json");
        for part in [&scene, &timeline, &vectors] {
            write_new(&root.join(part), "{}").unwrap();
        }
        write_new(
            &root.join(name),
            &serde_json::json!({
                "format":"splash-directory", "revision":id, "savedAt":date,
                "scene":scene,"timeline":timeline,"vectors":vectors
            })
            .to_string(),
        )
        .unwrap();
        id
    }
    fn previous() -> String {
        format!("{RECOVERY}/previous-{}.json", uuid::Uuid::new_v4())
    }
    fn fixture() -> (tempfile::TempDir, AuthorizedFolder, String) {
        let dir = test_tempdir().unwrap();
        let path = dir.path().join("Example.spl");
        let id = revision(&path, MAIN, "2026-12-11");
        let state = Projects::default();
        let key = register(&state, path).unwrap();
        (dir, authorized(&state, &key).unwrap(), id)
    }
    #[test]
    fn cleanup_keeps_latest_shared_and_custom_files_and_checks_preview() {
        let (_dir, folder, id) = fixture();
        let root = &folder.root;
        let auto = revision(root, LATEST, "2026-12-15");
        let old_path = previous();
        let old = revision(root, &old_path, "2026-12-12");
        let recent_path = previous();
        let recent = revision(root, &recent_path, "2026-12-14");
        let shared = previous();
        fs::copy(root.join(MAIN), root.join(&shared)).unwrap();
        let unused = format!("vectors/{}.json", uuid::Uuid::new_v4());
        write_new(&root.join(&unused), "{}").unwrap();
        let custom = "vectors/handmade.json";
        write_new(&root.join(custom), "art").unwrap();
        let first = plan(&scan(&folder).unwrap(), &id).unwrap();
        assert_eq!(first.deferred, 1);
        assert_eq!(first.history.len(), 3);
        assert_eq!(first.history[2].files, 1);
        let file = fs::OpenOptions::new()
            .write(true)
            .open(root.join(&unused))
            .unwrap();
        file.set_modified(SystemTime::now() - std::time::Duration::from_secs(7200))
            .unwrap();
        drop(file);
        assert!(local(
            &folder,
            &id,
            Some(Choice {
                stamp: first.stamp,
                keep: 0,
                unused: true
            })
        )
        .is_err());
        assert!(root.join(&old_path).exists());
        let ready = plan(&scan(&folder).unwrap(), &id).unwrap();
        assert_eq!(ready.unused.files, 1);
        local(
            &folder,
            &id,
            Some(Choice {
                stamp: ready.stamp,
                keep: 1,
                unused: true,
            }),
        )
        .unwrap();
        for name in [MAIN, LATEST, &recent_path, custom] {
            assert!(root.join(name).is_file());
        }
        for keep in [id, auto, recent] {
            assert!(root.join(format!("vectors/{keep}.json")).exists());
        }
        for remove in [old_path, shared, unused, format!("vectors/{old}.json")] {
            assert!(!root.join(remove).exists());
        }
    }
    #[test]
    fn interrupted_provider_save_blocks_cleanup() {
        let (_dir, folder, id) = fixture();
        let backup = format!("splash-{}.bak", uuid::Uuid::new_v4());
        fs::copy(folder.root.join(MAIN), folder.root.join(backup)).unwrap();
        assert!(local(&folder, &id, None).unwrap_err().contains("backup"));
    }
    #[test]
    fn broken_manifest_and_active_writer_block_removal() {
        let (_dir, folder, id) = fixture();
        let path = previous();
        revision(&folder.root, &path, "2026-12-12");
        let choice = plan(&scan(&folder).unwrap(), &id).unwrap();
        let lock = NativeSaveLock::acquire(&folder.root.join("project.json.lock")).unwrap();
        assert!(local(
            &folder,
            &id,
            Some(Choice {
                stamp: choice.stamp,
                keep: 0,
                unused: false
            })
        )
        .is_err());
        drop(lock);
        assert!(folder.root.join(path).is_file());
        write_new(&folder.root.join(LATEST), "{").unwrap();
        assert!(local(&folder, &id, None).is_err());
    }
}
