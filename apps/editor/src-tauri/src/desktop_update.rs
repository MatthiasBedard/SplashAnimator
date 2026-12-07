use semver::Version;
use serde::{Deserialize, Serialize};
use std::{
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::{
    async_runtime::Mutex as AsyncMutex,
    ipc::Channel,
    utils::{config::BundleType, platform::bundle_type},
    AppHandle, State, Url, WebviewWindow,
};
use tauri_plugin_updater::{Error as UpdaterError, Update, UpdaterExt};
use uuid::Uuid;

#[derive(Default)]
pub struct DesktopUpdates(AsyncMutex<Option<Candidate>>);

struct Candidate {
    ticket: String,
    update: Update,
    bytes: Option<Vec<u8>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseCheck {
    installed: String,
    latest: Option<String>,
    ticket: Option<String>,
    unavailable: Option<&'static str>,
}

#[derive(Clone, Serialize)]
pub struct DownloadProgress {
    received: u64,
    total: Option<u64>,
}

pub(crate) fn authorize(window: &WebviewWindow) -> crate::Result<()> {
    if window.label() == "main" && crate::editor_window_origin(window)? {
        Ok(())
    } else {
        Err("Updates belong to the local editor.".into())
    }
}

pub(crate) fn https_endpoint(value: &str) -> Option<Url> {
    let url = Url::parse(value).ok()?;
    (url.scheme() == "https"
        && url.host().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none())
    .then_some(url)
}

fn github_repository(feed: &Url) -> Option<(&str, &str)> {
    if feed.host_str() != Some("github.com") || feed.port().is_some() || feed.query().is_some() {
        return None;
    }
    let segments: Vec<_> = feed.path_segments()?.collect();
    match segments.as_slice() {
        [owner, repo, "releases", "latest", "download", "latest.json"]
            if [owner, repo].iter().all(|part| {
                !part.is_empty()
                    && part
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || b"-_.".contains(&c))
            }) =>
        {
            Some((owner, repo))
        }
        _ => None,
    }
}

#[derive(Deserialize)]
struct GitHubRelease {
    tag_name: String,
    prerelease: bool,
    draft: bool,
    assets: Vec<ReleaseAsset>,
}

#[derive(Deserialize)]
struct ReleaseAsset {
    name: String,
    state: String,
}

fn latest_prerelease(releases: Vec<GitHubRelease>) -> Option<(Version, String)> {
    releases
        .into_iter()
        .filter(|release| {
            release.prerelease
                && !release.draft
                && release
                    .assets
                    .iter()
                    .any(|asset| asset.name == "latest.json" && asset.state == "uploaded")
        })
        .filter_map(|release| {
            let tag = &release.tag_name;
            let version = Version::parse(tag.strip_prefix('v').unwrap_or(tag)).ok()?;
            Some((version, release.tag_name))
        })
        .max_by(|(left, _), (right, _)| left.cmp_precedence(right))
}

fn newer_than(version: &Version, previous: Option<&Version>) -> bool {
    previous.is_none_or(|previous| version.cmp_precedence(previous).is_gt())
}

async fn discover_prerelease(owner: &str, repo: &str) -> crate::Result<Option<(Version, Url)>> {
    let client = reqwest::Client::builder()
        .https_only(true)
        .user_agent("Splash-Animator-Updater")
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|_| "Could not check GitHub prereleases.")?;
    let api = format!("https://api.github.com/repos/{owner}/{repo}/releases");
    let mut newest: Option<(Version, String)> = None;
    for page in 1.. {
        let response = client
            .get(format!("{api}?per_page=100&page={page}"))
            .send()
            .await
            .and_then(reqwest::Response::error_for_status)
            .map_err(|_| "Could not check GitHub prereleases. Try again in a moment.")?;
        let releases: Vec<GitHubRelease> = response
            .json()
            .await
            .map_err(|_| "GitHub returned invalid prerelease information.")?;
        let last_page = releases.len() < 100;
        if let Some(candidate) = latest_prerelease(releases) {
            if newer_than(&candidate.0, newest.as_ref().map(|(version, _)| version)) {
                newest = Some(candidate);
            }
        }
        if last_page {
            break;
        }
    }
    Ok(newest.map(|(version, tag)| {
        let mut endpoint = Url::parse("https://github.com").expect("valid GitHub origin");
        endpoint
            .path_segments_mut()
            .expect("GitHub URL has a path")
            .extend([owner, repo, "releases", "download", &tag, "latest.json"]);
        (version, endpoint)
    }))
}

async fn check_feed(
    app: &AppHandle,
    key: &str,
    endpoint: Url,
) -> Result<(Option<Version>, Option<Update>), UpdaterError> {
    let latest = Arc::new(Mutex::new(None));
    let observed = Arc::clone(&latest);
    let updater = app
        .updater_builder()
        .pubkey(key)
        .endpoints(vec![endpoint])?
        .timeout(Duration::from_secs(12))
        .configure_client(|client| client.https_only(true))
        .version_comparator(move |installed, release| {
            *observed.lock().unwrap() = Some(release.version.clone());
            release.version.cmp_precedence(&installed).is_gt()
        })
        .build()?;
    let update = updater.check().await?;
    let version = latest.lock().unwrap().take();
    Ok((version, update))
}

#[tauri::command]
pub async fn desktop_update_check(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, DesktopUpdates>,
    include_prereleases: bool,
) -> crate::Result<ReleaseCheck> {
    authorize(&window)?;
    let mut slot = state
        .0
        .try_lock()
        .map_err(|_| "An update operation is already running.")?;
    *slot = None;
    let mut result = ReleaseCheck {
        installed: app.package_info().version.to_string(),
        latest: None,
        ticket: None,
        unavailable: None,
    };
    let (Some(feed), Some(key)) = (
        option_env!("SPLASH_UPDATE_FEED"),
        option_env!("SPLASH_UPDATE_PUBLIC_KEY"),
    ) else {
        result.unavailable = Some("This build has no update feed configured.");
        return Ok(result);
    };
    if !matches!(
        bundle_type(),
        Some(BundleType::Nsis | BundleType::Msi | BundleType::AppImage | BundleType::App)
    ) {
        result.unavailable =
            Some("Install a packaged Splash Animator release to use automatic updates.");
        return Ok(result);
    }
    let endpoint = https_endpoint(feed.trim())
        .filter(|_| !key.trim().is_empty())
        .ok_or("This build has invalid update settings.")?;
    let github = if include_prereleases {
        github_repository(&endpoint)
    } else {
        None
    };
    let key = key.trim();
    let (mut latest, mut update) = match check_feed(&app, key, endpoint.clone()).await {
        Ok(stable) => stable,
        // The public stable feed can be missing until the first stable release.
        Err(UpdaterError::ReleaseNotFound) if github.is_some() => (None, None),
        Err(_) => return Err("Could not check the release feed. Try again in a moment.".into()),
    };
    if let Some((owner, repo)) = github {
        if let Some((version, feed)) = discover_prerelease(owner, repo).await? {
            if newer_than(&version, latest.as_ref()) {
                let (announced, preview) = check_feed(&app, key, feed)
                    .await
                    .map_err(|_| "Could not check the prerelease feed. Try again in a moment.")?;
                if announced.as_ref() != Some(&version) {
                    return Err("The prerelease manifest does not match its GitHub tag.".into());
                }
                latest = announced;
                update = preview;
            }
        }
    }
    result.latest = latest.map(|version| version.to_string());
    if let Some(mut update) = update {
        if https_endpoint(update.download_url.as_str()).is_none() {
            return Err("The release feed returned an invalid download URL.".into());
        }
        update.timeout = Some(Duration::from_secs(300));
        let ticket = Uuid::new_v4().to_string();
        result.ticket = Some(ticket.clone());
        *slot = Some(Candidate {
            ticket,
            update,
            bytes: None,
        });
    }
    Ok(result)
}

#[tauri::command]
pub async fn desktop_update_download(
    window: WebviewWindow,
    state: State<'_, DesktopUpdates>,
    ticket: String,
    progress: Channel<DownloadProgress>,
) -> crate::Result<()> {
    authorize(&window)?;
    let mut slot = state
        .0
        .try_lock()
        .map_err(|_| "An update operation is already running.")?;
    let candidate = slot
        .as_mut()
        .filter(|candidate| candidate.ticket == ticket)
        .ok_or("Check for updates again before downloading.")?;
    if candidate.bytes.is_none() {
        let mut received = 0;
        let mut reported = 0;
        let bytes = candidate
            .update
            .download(
                |length, total| {
                    received += length as u64;
                    if reported == 0 || received - reported >= 512 * 1024 || total == Some(received)
                    {
                        let _ = progress.send(DownloadProgress { received, total });
                        reported = received;
                    }
                },
                || {},
            )
            .await
            .map_err(|_| "Could not download or verify the update. Try again.")?;
        candidate.bytes = Some(bytes);
    }
    Ok(())
}

#[tauri::command]
pub async fn desktop_update_install(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, DesktopUpdates>,
    ticket: String,
) -> crate::Result<()> {
    authorize(&window)?;
    let mut slot = state
        .0
        .try_lock()
        .map_err(|_| "An update operation is already running.")?;
    let candidate = slot
        .as_ref()
        .filter(|candidate| candidate.ticket == ticket)
        .ok_or("Check for updates again before installing.")?;
    let bytes = candidate
        .bytes
        .as_ref()
        .ok_or("Download the update before installing.")?;
    candidate
        .update
        .install(bytes)
        .map_err(|_| "Could not install the update. Try again.")?;
    *slot = None;
    drop(slot);
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::{github_repository, https_endpoint, latest_prerelease, newer_than};
    use semver::Version;

    #[test]
    fn base_config_requires_version_bound_signatures() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let updater: tauri_plugin_updater::Config =
            serde_json::from_value(config["plugins"]["updater"].clone()).unwrap();
        assert!(updater.require_signed_version);
        assert!(updater.endpoints.is_empty());
        assert!(updater.pubkey.is_empty());
    }

    #[test]
    fn accepts_public_https_update_urls_only() {
        assert!(https_endpoint(
            "https://github.com/example/editor/releases/latest/download/latest.json"
        )
        .is_some());
        for invalid in [
            "http://example.com",
            "https://user@example.com",
            "https://user:pass@example.com",
            "https://example.com/#update",
            "file:///latest.json",
            "/latest.json",
        ] {
            assert!(https_endpoint(invalid).is_none(), "{invalid}");
        }
    }

    #[test]
    fn prerelease_discovery_requires_a_canonical_github_feed() {
        let feed =
            https_endpoint("https://github.com/Owner/Editor/releases/latest/download/latest.json")
                .unwrap();
        assert_eq!(github_repository(&feed), Some(("Owner", "Editor")));
        let unrelated =
            https_endpoint("https://example.com/Owner/Editor/releases/latest/download/latest.json")
                .unwrap();
        assert_eq!(github_repository(&unrelated), None);
    }

    #[test]
    fn preview_selection_uses_semver_and_keeps_stable_on_a_tie() {
        let release = |tag, draft, prerelease, asset, state| {
            serde_json::json!({
                "tag_name": tag, "draft": draft, "prerelease": prerelease,
                "assets": [{"name": asset, "state": state}]
            })
        };
        let releases = serde_json::from_value(serde_json::json!([
            release("v2.0.0-beta.9", false, true, "latest.json", "uploaded"),
            release("v2.0.0-beta.10", false, true, "latest.json", "uploaded"),
            release("v2.0.0-beta.11", false, true, "latest.json", "new"),
            release("v2.0.0-beta.12", true, true, "latest.json", "uploaded"),
            release("v2.0.0-beta.13", false, true, "setup.exe", "uploaded"),
            release("v5.0.0", false, false, "latest.json", "uploaded"),
            release("preview", false, true, "latest.json", "uploaded")
        ]))
        .unwrap();
        let (preview, tag) = latest_prerelease(releases).unwrap();
        assert_eq!(tag, "v2.0.0-beta.10");
        assert!(newer_than(&preview, None));
        assert!(newer_than(
            &preview,
            Some(&Version::parse("1.9.9").unwrap())
        ));
        assert!(!newer_than(
            &preview,
            Some(&Version::parse("2.0.0").unwrap())
        ));
        assert!(!newer_than(&preview, Some(&preview)));
    }
}
