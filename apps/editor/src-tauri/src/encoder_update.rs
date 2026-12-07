use crate::{
    desktop_update::{authorize, https_endpoint},
    err, no_links, Result,
};
use semver::Version;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::{Manager, WebviewWindow};
use tempfile::{tempdir_in, NamedTempFile};

const PROGRAM: &str = if cfg!(windows) {
    "ffmpeg.exe"
} else {
    "ffmpeg"
};
const PACKAGE_LIMIT: usize = 192 * 1024 * 1024;

#[derive(Deserialize)]
struct Metadata {
    info: Info,
    urls: Vec<Wheel>,
}
#[derive(Deserialize)]
struct Info {
    version: String,
}
#[derive(Deserialize)]
struct Wheel {
    filename: String,
    url: String,
    digests: Digests,
    #[serde(default)]
    yanked: bool,
}
#[derive(Deserialize)]
struct Digests {
    sha256: String,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Release {
    version: String,
    digest: String,
}

fn valid_digest(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit())
}
fn root(window: &WebviewWindow) -> Result<PathBuf> {
    Ok(window
        .path()
        .app_local_data_dir()
        .map_err(err)?
        .join("video-encoder"))
}
fn installed(root: &Path) -> Result<Option<Release>> {
    let marker = root.join("installed.json");
    no_links(&marker)?;
    if !marker.is_file() {
        return Ok(None);
    }
    let release: Release = serde_json::from_slice(&fs::read(marker).map_err(err)?).map_err(err)?;
    if !valid_digest(&release.digest) || Version::parse(&release.version).is_err() {
        return Err("Invalid encoder installation record.".into());
    }
    Ok(root
        .join(&release.digest)
        .join(PROGRAM)
        .is_file()
        .then_some(release))
}
fn bundled(window: &WebviewWindow) -> Result<PathBuf> {
    Ok(window
        .path()
        .resource_dir()
        .map_err(err)?
        .join("video-encoder")
        .join(PROGRAM))
}
pub fn executable(window: &WebviewWindow) -> Result<PathBuf> {
    let dir = root(window)?;
    if let Some(release) = installed(&dir)? {
        return Ok(dir.join(release.digest).join(PROGRAM));
    }
    let old = bundled(window)?;
    if old.is_file() {
        return Ok(old);
    }
    Err("Install the video encoder in Help > Update, then export again.".into())
}

#[tauri::command]
pub fn encoder_installed(window: WebviewWindow) -> Result<Option<Release>> {
    authorize(&window)?;
    if let Some(release) = installed(&root(&window)?)? {
        return Ok(Some(release));
    }
    let program = bundled(&window)?;
    if !program.is_file() {
        return Ok(None);
    }
    // The bundled encoder shipped from the pinned imageio-ffmpeg 0.6.0 wheel.
    let stamp = fs::read_to_string(program.with_file_name("version.txt")).unwrap_or_default();
    let digest = stamp
        .lines()
        .next()
        .filter(|s| valid_digest(s))
        .unwrap_or_default();
    Ok(Some(Release {
        version: if digest.is_empty() {
            "Bundled".into()
        } else {
            "0.6.0".into()
        },
        digest: digest.into(),
    }))
}

fn compatible(filename: &str, version: &str) -> bool {
    let Some(tags) = filename
        .strip_prefix(&format!("imageio_ffmpeg-{version}-py3-none-"))
        .and_then(|s| s.strip_suffix(".whl"))
    else {
        return false;
    };
    tags.split('.')
        .any(|tag| match (std::env::consts::OS, std::env::consts::ARCH) {
            ("windows", "x86_64") => tag == "win_amd64",
            ("windows", "x86") => tag == "win32",
            ("windows", "aarch64") => tag == "win_arm64",
            ("linux", arch) => tag.starts_with("manylinux") && tag.ends_with(&format!("_{arch}")),
            ("macos", arch) => {
                tag.starts_with("macosx_")
                    && (tag.ends_with("_universal2")
                        || if arch == "aarch64" {
                            tag.ends_with("_arm64")
                        } else {
                            tag.ends_with("_x86_64")
                        })
            }
            _ => false,
        })
}
async fn fetch(client: &reqwest::Client, url: &str, limit: usize) -> Result<Vec<u8>> {
    let url = https_endpoint(url).ok_or("Use an HTTPS encoder source URL.")?;
    let mut response = client
        .get(url)
        .send()
        .await
        .map_err(err)?
        .error_for_status()
        .map_err(err)?;
    let mut data = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(err)? {
        if chunk.len() > limit - data.len() {
            return Err("Encoder download exceeds the size limit.".into());
        }
        data.extend_from_slice(&chunk);
    }
    Ok(data)
}
fn client() -> Result<reqwest::Client> {
    let _ = rustls::crypto::ring::default_provider().install_default();
    reqwest::Client::builder()
        .user_agent("Splash-Animator-Encoder")
        .https_only(true)
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(err)
}
async fn latest(client: &reqwest::Client, source: &str) -> Result<(Release, String)> {
    let metadata: Metadata = serde_json::from_slice(&fetch(client, source, 2 * 1024 * 1024).await?)
        .map_err(|_| "Expected imageio-ffmpeg release metadata in PyPI JSON format.")?;
    let version = metadata.info.version;
    Version::parse(&version).map_err(|_| "Invalid encoder package version.")?;
    let wheel = metadata
        .urls
        .into_iter()
        .find(|w| !w.yanked && compatible(&w.filename, &version))
        .ok_or("The source has no encoder for this operating system and architecture.")?;
    if !valid_digest(&wheel.digests.sha256) || https_endpoint(&wheel.url).is_none() {
        return Err("Encoder source has an invalid download URL or checksum.".into());
    }
    Ok((
        Release {
            version,
            digest: wheel.digests.sha256.to_ascii_lowercase(),
        },
        wheel.url,
    ))
}

#[derive(Serialize)]
pub struct EncoderCheck {
    #[serde(flatten)]
    release: Release,
    older: bool,
}
fn older_than_installed(window: &WebviewWindow, release: &Release) -> Result<bool> {
    let current = encoder_installed(window.clone())?.and_then(|r| Version::parse(&r.version).ok());
    let next = Version::parse(&release.version).map_err(err)?;
    Ok(current.is_some_and(|v| next < v))
}

#[tauri::command]
pub async fn encoder_check(window: WebviewWindow, source: String) -> Result<EncoderCheck> {
    authorize(&window)?;
    let (release, _) = latest(&client()?, &source).await?;
    Ok(EncoderCheck {
        older: older_than_installed(&window, &release)?,
        release,
    })
}

fn install(dir: &Path, release: &Release, bytes: Vec<u8>) -> Result<()> {
    if Sha256::digest(&bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>()
        != release.digest
    {
        return Err("Encoder package checksum mismatch.".into());
    }
    no_links(dir)?;
    fs::create_dir_all(dir).map_err(err)?;
    let stage = tempdir_in(dir).map_err(err)?;
    let mut archive = zip::ZipArchive::new(io::Cursor::new(bytes)).map_err(err)?;
    if archive.len() > 4096 {
        return Err("Unexpected encoder package layout.".into());
    }
    let mut license_bytes = 0;
    let mut found = false;
    for i in 0..archive.len() {
        let entry = archive.by_index(i).map_err(err)?;
        let name = entry.name().map_err(err)?;
        let limit;
        let out = if name
            .strip_prefix("imageio_ffmpeg/binaries/ffmpeg-")
            .is_some_and(|s| !s.is_empty() && !s.contains('/') && !s.contains('\\'))
        {
            if found {
                return Err("Encoder package contains multiple executables.".into());
            }
            found = true;
            limit = 512 * 1024 * 1024;
            stage.path().join(PROGRAM)
        } else if !entry.is_dir()
            && name.rsplit('/').next().is_some_and(|n| {
                n.to_ascii_lowercase().contains("license")
                    || n.to_ascii_lowercase().contains("copying")
                    || n.starts_with("GPL")
            })
        {
            license_bytes += entry.size().min(1024 * 1024 + 1);
            if license_bytes > 8 * 1024 * 1024 {
                return Err("Encoder notices exceed their size limit.".into());
            }
            limit = 1024 * 1024;
            stage.path().join(format!("license-{i}.txt"))
        } else {
            continue;
        };
        let mut file = fs::File::create(&out).map_err(err)?;
        if io::copy(&mut entry.take(limit + 1), &mut file).map_err(err)? > limit {
            return Err("Oversized encoder package entry.".into());
        }
    }
    let program = stage.path().join(PROGRAM);
    if !found || program.metadata().map_err(err)?.len() == 0 {
        return Err("Encoder executable missing from package.".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&program, fs::Permissions::from_mode(0o755)).map_err(err)?;
    }
    let target = dir.join(&release.digest);
    no_links(&target)?;
    if let Err(e) = fs::rename(stage.path(), &target) {
        if !target.is_dir() {
            return Err(err(e));
        }
        let existing = target.join(PROGRAM);
        no_links(&existing)?;
        if !existing.is_file() {
            fs::rename(&program, existing).map_err(err)?;
        }
    }
    let mut marker = NamedTempFile::new_in(dir).map_err(err)?;
    marker
        .write_all(&serde_json::to_vec(release).map_err(err)?)
        .map_err(err)?;
    marker.persist(dir.join("installed.json")).map_err(err)?;
    Ok(())
}

#[tauri::command]
pub async fn encoder_install(
    window: WebviewWindow,
    source: String,
    digest: String,
) -> Result<Release> {
    authorize(&window)?;
    let client = client()?;
    let (release, url) = latest(&client, &source).await?;
    if digest != release.digest {
        return Err("The encoder release changed. Check again before installing.".into());
    }
    if older_than_installed(&window, &release)? {
        return Err(
            "The configured source offers an older encoder than the installed package.".into(),
        );
    }
    let bytes = fetch(&client, &url, PACKAGE_LIMIT).await?;
    let dir = root(&window)?;
    let selected = release.clone();
    tauri::async_runtime::spawn_blocking(move || install(&dir, &selected, bytes))
        .await
        .map_err(err)??;
    Ok(release)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verified_package_activates_and_failed_update_preserves_it() {
        let dir = crate::test_tempdir().unwrap();
        let mut archive = zip::ZipWriter::new(io::Cursor::new(Vec::new()));
        archive
            .start_file(
                "imageio_ffmpeg/binaries/ffmpeg-test",
                zip::write::SimpleFileOptions::default(),
            )
            .unwrap();
        archive.write_all(b"test program").unwrap();
        let bytes = archive.finish().unwrap().into_inner();
        let release = Release {
            version: "1.0.0".into(),
            digest: Sha256::digest(&bytes)
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect(),
        };
        install(dir.path(), &release, bytes.clone()).unwrap();
        install(dir.path(), &release, bytes).unwrap();
        assert!(install(dir.path(), &release, vec![0]).is_err());
        assert_eq!(
            installed(dir.path()).unwrap().unwrap().digest,
            release.digest
        );
        assert_eq!(
            fs::read(dir.path().join(release.digest).join(PROGRAM)).unwrap(),
            b"test program"
        );
    }

    #[test]
    #[ignore = "downloads the current release and runs the published encoder"]
    fn upstream_package_encodes_video() {
        let dir = crate::test_tempdir().unwrap();
        let (release, bytes) = tauri::async_runtime::block_on(async {
            let client = client().unwrap();
            let (release, url) = latest(&client, "https://pypi.org/pypi/imageio-ffmpeg/json")
                .await
                .unwrap();
            (release, fetch(&client, &url, PACKAGE_LIMIT).await.unwrap())
        });
        install(dir.path(), &release, bytes).unwrap();
        let status = std::process::Command::new(dir.path().join(&release.digest).join(PROGRAM))
            .args([
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "color=s=64x64:r=12:d=1",
                "-c:v",
                "libx264",
            ])
            .arg(dir.path().join("test.mp4"))
            .status()
            .unwrap();
        assert!(status.success());
    }
}
