use crate::{err, export_file, Result};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use std::path::{Path, PathBuf};

pub fn extension(format: &str) -> Result<&str> {
    match format {
        "gif" | "png" | "jpg" | "bmp" | "tiff" | "svg" | "eps" => Ok(format),
        _ => Err("Unsupported single-frame export format.".into()),
    }
}

pub fn save(selection: &Path, format: &str, encoded: &str) -> Result<PathBuf> {
    let extension = extension(format)?;
    if encoded.len() > 384 * 1024 * 1024 {
        return Err("Single-frame export exceeds the desktop output limit.".into());
    }
    let bytes = STANDARD.decode(encoded).map_err(err)?;
    if bytes.is_empty() {
        return Err("The exported frame is empty.".into());
    }
    export_file::publish(selection, extension, &bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn writes_binary_bytes_and_preserves_an_unconfirmed_destination() {
        let root = crate::test_tempdir().unwrap();
        let selection = root.path().join("art");
        let file = save(&selection, "tiff", "AAEC/w==").unwrap();
        assert_eq!(file, selection.with_extension("tiff"));
        assert_eq!(fs::read(&file).unwrap(), [0, 1, 2, 255]);
        assert!(save(&selection, "tiff", "AA==").is_err());
        assert!(save(&file, "bmp", "AA==").is_err());
        assert_eq!(fs::read(&file).unwrap(), [0, 1, 2, 255]);
    }
}
