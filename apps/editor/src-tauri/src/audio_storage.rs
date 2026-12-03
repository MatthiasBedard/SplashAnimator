use crate::{authorized, err, relative, AuthorizedFolder, Projects, Result};
use std::{
    fs::{self, File},
    io::{self, Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant, UNIX_EPOCH},
};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    Manager, State, WebviewWindow,
};

// Keep the desktop storage limit in sync with MAX_AUDIO_FILE_BYTES in the document package.
const MAX_WAV_BYTES: usize = 256 * 1024 * 1024;
const MAX_OWNER_BYTES: usize = 128 * 1024;
const INLINE_WAV_BYTES: usize = 32 * 1024 * 1024;
const CHUNK_BYTES: usize = 8 * 1024 * 1024;
static AUDIO_FILE_TRANSFER: Mutex<()> = Mutex::new(());
static AUDIO_UPLOAD: Mutex<Option<AudioUpload>> = Mutex::new(None);

struct AudioUpload {
    id: uuid::Uuid,
    folder: AuthorizedFolder,
    path: String,
    file: File,
    size: usize,
    written: usize,
    activity: Instant,
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AudioOwner {
    project: String,
    path: String,
}

pub(crate) fn main_editor(window: &WebviewWindow) -> Result<()> {
    let url = window.url().map_err(err)?;
    let origin = url.origin();
    if window.label() == "main"
        && (matches!(
            origin.ascii_serialization().as_str(),
            "http://tauri.localhost" | "https://tauri.localhost"
        ) || (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
            || (tauri::is_dev()
                && window
                    .app_handle()
                    .config()
                    .build
                    .dev_url
                    .as_ref()
                    .is_some_and(|url| url.origin() == origin)))
    {
        Ok(())
    } else {
        Err("Project audio storage belongs to the main editor.".into())
    }
}

fn asset_path(root: &Path, name: &str, staging_first_save: bool) -> Result<PathBuf> {
    let stem = name
        .strip_prefix("assets/audio/")
        .and_then(|name| name.strip_suffix(".wav"))
        .filter(|name| {
            !name.is_empty()
                && name.len() <= 200
                && name
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"_-".contains(&byte))
        })
        .ok_or("Invalid project WAV asset path.")?;
    let device = stem.to_ascii_uppercase();
    if matches!(device.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (device.len() == 4
            && (device.starts_with("COM") || device.starts_with("LPT"))
            && matches!(device.as_bytes()[3], b'0'..=b'9'))
    {
        return Err("Invalid project WAV asset path.".into());
    }
    if !staging_first_save && !relative(root, "project.json")?.is_file() {
        return Err("Save the project before storing audio.".into());
    }
    let path = relative(root, name)?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        for candidate in [root.join("assets"), root.join("assets/audio"), path.clone()] {
            match fs::symlink_metadata(candidate) {
                Ok(metadata) if metadata.file_attributes() & 0x400 != 0 => {
                    return Err("Linked audio paths are not allowed.".into());
                }
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                    return Err(err(error));
                }
                _ => {}
            }
        }
    }
    Ok(path)
}

pub(crate) fn validate_wav(bytes: &[u8]) -> Result<()> {
    validate_wav_header(bytes, bytes.len())
}

fn validate_wav_header(header: &[u8], size: usize) -> Result<()> {
    if !(12..=MAX_WAV_BYTES).contains(&size)
        || header.len() < 12
        || &header[..4] != b"RIFF"
        || &header[8..12] != b"WAVE"
        || header[4..8] != ((size - 8) as u32).to_le_bytes()
    {
        return Err("Audio asset is missing or has an invalid WAV length or header.".into());
    }
    Ok(())
}

fn write_audio(root: &Path, name: &str, bytes: &[u8], staging_first_save: bool, check_folder: impl FnOnce() -> Result<()>) -> Result<()> {
    validate_wav(bytes)?;
    let path = asset_path(root, name, staging_first_save)?;
    crate::save_publication::write_component(root, &path, |staged| staged.write_all(bytes), || {
        check_folder()?;
        asset_path(root, name, staging_first_save)?;
        Ok(())
    })
}

fn open_audio(root: &Path, name: &str, staging_first_save: bool) -> Result<(File, fs::Metadata)> {
    let mut file = File::open(asset_path(root, name, staging_first_save)?).map_err(err)?;
    let metadata = file.metadata().map_err(err)?;
    let size = metadata.len();
    if !metadata.is_file() || !(12..=MAX_WAV_BYTES as u64).contains(&size) {
        return Err("Audio asset is missing or exceeds the WAV byte limit.".into());
    }
    let mut header = [0; 12];
    file.read_exact(&mut header).map_err(err)?;
    validate_wav_header(&header, size as usize)?;
    file.rewind().map_err(err)?;
    Ok((file, metadata))
}

fn read_audio(root: &Path, name: &str, staging_first_save: bool) -> Result<Vec<u8>> {
    let (file, metadata) = open_audio(root, name, staging_first_save)?;
    let size = metadata.len();
    if size > INLINE_WAV_BYTES as u64 {
        return Err("Project WAV requires chunked transfer.".into());
    }
    let mut data = Vec::with_capacity(size as usize);
    file.take(size + 1).read_to_end(&mut data).map_err(err)?;
    if data.len() as u64 != size {
        return Err("Audio asset changed during reading.".into());
    }
    validate_wav(&data)?;
    Ok(data)
}

fn split_upload(body: &[u8]) -> Result<(AudioOwner, &[u8])> {
    let header: [u8; 4] = body
        .get(..4)
        .and_then(|bytes| bytes.try_into().ok())
        .ok_or("Missing audio upload owner.")?;
    let size = u32::from_le_bytes(header) as usize;
    if size == 0
        || size > MAX_OWNER_BYTES
        || body.len() < 4 + size
        || body.len() - 4 - size > INLINE_WAV_BYTES
    {
        return Err("Invalid audio upload owner.".into());
    }
    let owner = serde_json::from_slice(&body[4..4 + size]).map_err(err)?;
    Ok((owner, &body[4 + size..]))
}

#[tauri::command]
pub async fn project_audio_read(
    window: WebviewWindow,
    state: State<'_, Projects>,
    owner: AudioOwner,
) -> Result<Response> {
    main_editor(&window)?;
    let folder = authorized(&state, &owner.project)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let _transfer = AUDIO_FILE_TRANSFER
            .try_lock()
            .map_err(|_| "Another audio transfer is in progress.")?;
        folder.verify()?;
        let staging = folder.identity.staging_first_save.load(std::sync::atomic::Ordering::Acquire);
        let bytes = read_audio(&folder.root, &owner.path, staging)?;
        folder.verify()?;
        Ok::<_, String>(bytes)
    })
    .await
    .map_err(err)??;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub async fn project_audio_write(
    window: WebviewWindow,
    state: State<'_, Projects>,
    request: Request<'_>,
) -> Result<()> {
    main_editor(&window)?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected a binary audio upload.".into());
    };
    let (owner, wav) = split_upload(bytes)?;
    let folder = authorized(&state, &owner.project)?;
    let _transfer = AUDIO_FILE_TRANSFER
        .try_lock()
        .map_err(|_| "Another audio transfer is in progress.")?;
    let staging = folder.identity.staging_first_save.load(std::sync::atomic::Ordering::Acquire);
    write_audio(&folder.root, &owner.path, wav, staging, || folder.verify())
}

#[tauri::command]
pub async fn project_audio_read_chunk(
    window: WebviewWindow,
    state: State<'_, Projects>,
    owner: AudioOwner,
    offset: usize,
) -> Result<Response> {
    main_editor(&window)?;
    let folder = authorized(&state, &owner.project)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || {
        let _transfer = AUDIO_FILE_TRANSFER.try_lock().map_err(err)?;
        folder.verify()?;
        let staging = folder.identity.staging_first_save.load(std::sync::atomic::Ordering::Acquire);
        let (mut file, metadata) = open_audio(&folder.root, &owner.path, staging)?;
        let size = metadata.len() as usize;
        if size <= INLINE_WAV_BYTES || offset >= size || offset % CHUNK_BYTES != 0 {
            return Err("Invalid project WAV chunk offset.".into());
        }
        let modified = metadata.modified().map_err(err)?;
        let timestamp = match modified.duration_since(UNIX_EPOCH) {
            Ok(duration) => duration.as_nanos() as i128,
            Err(error) => -(error.duration().as_nanos() as i128),
        };
        let mut buffer = vec![0; 20 + CHUNK_BYTES.min(size - offset)];
        buffer[..4].copy_from_slice(&(size as u32).to_le_bytes());
        buffer[4..20].copy_from_slice(&timestamp.to_le_bytes());
        file.seek(SeekFrom::Start(offset as u64)).map_err(err)?;
        file.read_exact(&mut buffer[20..]).map_err(err)?;
        let current = file.metadata().map_err(err)?;
        if current.len() != metadata.len() || current.modified().map_err(err)? != modified {
            return Err("Audio asset changed during reading.".into());
        }
        folder.verify()?;
        Ok::<_, String>(buffer)
    }).await.map_err(err)??;
    Ok(Response::new(bytes))
}

#[tauri::command]
pub fn project_audio_begin_upload(
    window: WebviewWindow,
    state: State<'_, Projects>,
    owner: AudioOwner,
    upload: uuid::Uuid,
    size: usize,
) -> Result<()> {
    main_editor(&window)?;
    if size <= INLINE_WAV_BYTES || size > MAX_WAV_BYTES {
        return Err("Invalid large WAV upload size.".into());
    }
    let folder = authorized(&state, &owner.project)?;
    folder.verify()?;
    let staging = folder.identity.staging_first_save.load(std::sync::atomic::Ordering::Acquire);
    asset_path(&folder.root, &owner.path, staging)?;
    let mut pending = AUDIO_UPLOAD.lock().map_err(err)?;
    if pending.as_ref().is_some_and(|pending| pending.activity.elapsed() > Duration::from_secs(60)) {
        pending.take();
    }
    if pending.is_some() {
        return Err("Another audio upload is in progress.".into());
    }
    *pending = Some(AudioUpload { id: upload, folder, path: owner.path,
        file: tempfile::tempfile().map_err(err)?, size, written: 0, activity: Instant::now() });
    Ok(())
}

#[tauri::command]
pub fn project_audio_write_chunk(window: WebviewWindow, request: Request<'_>) -> Result<()> {
    main_editor(&window)?;
    let InvokeBody::Raw(body) = request.body() else {
        return Err("Expected a binary WAV chunk.".into());
    };
    let id = uuid::Uuid::from_slice(body.get(..16).ok_or("Missing audio upload ID.")?).map_err(err)?;
    let offset = u32::from_le_bytes(body.get(16..20).ok_or("Missing WAV chunk offset.")?.try_into().map_err(err)?) as usize;
    let chunk = &body[20..];
    let mut pending = AUDIO_UPLOAD.lock().map_err(err)?;
    let upload = pending.as_mut().filter(|upload| upload.id == id).ok_or("Unknown audio upload.")?;
    if offset != upload.written || chunk.is_empty() || chunk.len() != CHUNK_BYTES.min(upload.size - offset) {
        return Err("Invalid WAV upload chunk or order.".into());
    }
    upload.folder.verify()?;
    if offset == 0 {
        validate_wav_header(chunk, upload.size)?;
    }
    upload.file.write_all(chunk).map_err(err)?;
    upload.written += chunk.len();
    upload.activity = Instant::now();
    Ok(())
}

#[tauri::command]
pub async fn project_audio_finish_upload(window: WebviewWindow, upload: uuid::Uuid) -> Result<()> {
    main_editor(&window)?;
    let mut staged = {
        let mut pending = AUDIO_UPLOAD.lock().map_err(err)?;
        if !pending.as_ref().is_some_and(|pending| pending.id == upload) {
            return Err("Unknown audio upload.".into());
        }
        pending.take().unwrap()
    };
    if staged.written != staged.size {
        return Err("WAV upload is incomplete.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let _transfer = AUDIO_FILE_TRANSFER.try_lock().map_err(err)?;
        staged.folder.verify()?;
        let staging = staged.folder.identity.staging_first_save.load(std::sync::atomic::Ordering::Acquire);
        let root = &staged.folder.root;
        let destination = asset_path(root, &staged.path, staging)?;
        staged.file.rewind().map_err(err)?;
        crate::save_publication::write_component(root, &destination, |destination| {
            let copied = io::copy(&mut staged.file, destination)?;
            if copied != staged.size as u64 {
                return Err(io::Error::other("WAV upload changed before publication."));
            }
            Ok(())
        }, || {
            staged.folder.verify()?;
            asset_path(root, &staged.path, staging)?;
            Ok(())
        })
    }).await.map_err(err)?
}

#[tauri::command]
pub fn project_audio_abort_upload(window: WebviewWindow, upload: uuid::Uuid) -> Result<()> {
    main_editor(&window)?;
    let mut pending = AUDIO_UPLOAD.lock().map_err(err)?;
    if pending.as_ref().is_some_and(|pending| pending.id == upload) {
        pending.take();
    }
    Ok(())
}

pub(crate) fn close_upload() {
    if let Ok(mut pending) = AUDIO_UPLOAD.lock() {
        pending.take();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const WAV_HEADER: &[u8] = b"RIFF\x04\0\0\0WAVE";

    #[test]
    fn round_trips_owned_bytes_and_preserves_existing_assets() {
        let root = crate::test_tempdir().unwrap();
        let name = "assets/audio/track_1.wav";
        assert!(write_audio(root.path(), name, WAV_HEADER, false, || Ok(())).is_err());
        write_audio(root.path(), name, WAV_HEADER, true, || Ok(())).unwrap();
        assert!(read_audio(root.path(), name, false).is_err());
        assert_eq!(read_audio(root.path(), name, true).unwrap(), WAV_HEADER);
        fs::write(root.path().join("project.json"), "{}").unwrap();
        let replacement = b"RIFF\x05\0\0\0WAVE\x01";
        assert!(write_audio(root.path(), name, replacement, false, || Ok(())).is_err());
        assert_eq!(read_audio(root.path(), name, false).unwrap(), WAV_HEADER);
        assert_eq!(
            fs::read_dir(root.path().join("assets/audio"))
                .unwrap()
                .count(),
            1
        );
        for name in [
            "assets/audio/../else.wav",
            "assets/audio/NUL.wav",
            "assets/audio/other.mp3",
        ] {
            assert!(write_audio(root.path(), name, WAV_HEADER, false, || Ok(())).is_err());
        }
        assert!(write_audio(
            root.path(),
            "assets/audio/truncated.wav",
            &replacement[..12],
            false,
            || Ok(())
        )
        .is_err());
    }

    #[test]
    fn accepts_unicode_project_owners_and_rejects_incomplete_envelopes() {
        let owner = r#"{"project":"Cours d'été.spl","path":"assets/audio/track.wav"}"#;
        let mut bytes = (owner.len() as u32).to_le_bytes().to_vec();
        bytes.extend_from_slice(owner.as_bytes());
        bytes.extend_from_slice(WAV_HEADER);
        let (actual, payload) = split_upload(&bytes).unwrap();
        assert_eq!(actual.project, "Cours d'été.spl");
        assert_eq!(actual.path, "assets/audio/track.wav");
        assert_eq!(payload, WAV_HEADER);
        assert!(split_upload(&bytes[..8]).is_err());
        bytes[..4].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(split_upload(&bytes).is_err());
    }
}
