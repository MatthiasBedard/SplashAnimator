use crate::{audio_storage, export_file, project_dialog, Result};
use tauri::{
    ipc::{InvokeBody, Request},
    WebviewWindow,
};

const MAX_EXPORT_BYTES: usize = 64 * 1024 * 1024;

fn audio_payload(body: &[u8]) -> Result<(&'static str, &[u8])> {
    let (tag, bytes) = body.split_first().ok_or("Missing audio export payload.")?;
    if bytes.len() > MAX_EXPORT_BYTES {
        return Err("Audio output exceeds the desktop export limit.".into());
    }
    match tag {
        0 if bytes.len() >= 44 => {
            audio_storage::validate_wav(bytes)?;
            Ok(("wav", bytes))
        }
        1 if bytes.len() >= 47
            && bytes.starts_with(b"OggS\x00\x02")
            && bytes[26..28] == [1, 19]
            && &bytes[28..36] == b"OpusHead" =>
        {
            Ok(("opus", bytes))
        }
        _ => Err("Expected prepared WAV or Ogg Opus audio.".into()),
    }
}

#[tauri::command]
pub fn export_audio_file(window: WebviewWindow, request: Request<'_>) -> Result<Option<String>> {
    audio_storage::main_editor(&window)?;
    let InvokeBody::Raw(body) = request.body() else {
        return Err("Expected binary audio export data.".into());
    };
    let (extension, bytes) = audio_payload(body)?;
    let (title, description) = match extension {
        "wav" => ("Save WAV audio", "WAV audio"),
        _ => ("Save Opus audio", "Ogg Opus audio"),
    };
    let Some(selection) = project_dialog(&window, title, "SPLASH_NATIVE_PROJECT_SAVE_FOLDER")
        .set_file_name(format!("splash-audio.{extension}"))
        .add_filter(description, &[extension])
        .save_file()
    else {
        return Ok(None);
    };
    let output = export_file::publish(&selection, extension, bytes)?;
    Ok(Some(output.to_string_lossy().into_owned()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_unknown_formats_and_inconsistent_payloads_before_the_picker() {
        assert!(audio_payload(&[]).is_err());
        assert!(audio_payload(&[3; 48]).is_err());
        let mut wav = [0; 45];
        wav[1..5].copy_from_slice(b"RIFF");
        wav[5..9].copy_from_slice(&36u32.to_le_bytes());
        wav[9..13].copy_from_slice(b"WAVE");
        assert_eq!(audio_payload(&wav).unwrap(), ("wav", &wav[1..]));
        wav[5] = 255;
        assert!(audio_payload(&wav).is_err());
        let mut opus = [0; 48];
        opus[0] = 1;
        opus[1..7].copy_from_slice(b"OggS\x00\x02");
        opus[27..29].copy_from_slice(&[1, 19]);
        opus[29..37].copy_from_slice(b"OpusHead");
        assert_eq!(audio_payload(&opus).unwrap(), ("opus", &opus[1..]));
        opus[28] = 18;
        assert!(audio_payload(&opus).is_err());
    }
}
