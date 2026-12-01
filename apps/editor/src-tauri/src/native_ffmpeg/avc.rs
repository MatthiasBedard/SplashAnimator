use super::{active, err, Job, Result, AUDIO_RATE};
use std::{
    fs::File,
    io::{Read, Seek, SeekFrom},
    time::Instant,
};

const MAX_METADATA_BYTES: u64 = 16 * 1024 * 1024;
const AAC_PRIMING_SAMPLES: u32 = 1024;

fn invalid() -> String {
    "FFmpeg returned incomplete or mistimed H.264 MP4 output.".into()
}

fn word(bytes: &[u8], offset: usize) -> Result<u32> {
    let end = offset.checked_add(4).ok_or_else(invalid)?;
    Ok(u32::from_be_bytes(
        bytes
            .get(offset..end)
            .ok_or_else(invalid)?
            .try_into()
            .unwrap(),
    ))
}

fn children(mut bytes: &[u8]) -> impl Iterator<Item = Result<([u8; 4], &[u8])>> {
    std::iter::from_fn(move || {
        if bytes.is_empty() {
            return None;
        }
        let child = (|| {
            let size = word(bytes, 0)? as usize;
            if size < 8 || size > bytes.len() {
                return Err(invalid());
            }
            Ok((bytes[4..8].try_into().unwrap(), &bytes[8..size], size))
        })();
        Some(match child {
            Ok((name, body, size)) => {
                bytes = &bytes[size..];
                Ok((name, body))
            }
            Err(error) => {
                bytes = &[];
                Err(error)
            }
        })
    })
}

fn child<'a>(bytes: &'a [u8], name: &[u8; 4]) -> Result<&'a [u8]> {
    let mut found = None;
    for field in children(bytes) {
        let (kind, payload) = field?;
        if &kind == name && found.replace(payload).is_some() {
            return Err(invalid());
        }
    }
    found.ok_or_else(invalid)
}

fn edit_window(track: &[u8]) -> Result<(u64, u32)> {
    let edit = child(child(track, b"edts")?, b"elst")?;
    if word(edit, 4)? != 1 {
        return Err(invalid());
    }
    let (duration, offset, pace) = match edit.first() {
        Some(0) => (u64::from(word(edit, 8)?), word(edit, 12)?, word(edit, 16)?),
        Some(1) => (
            u64::from(word(edit, 8)?) << 32 | u64::from(word(edit, 12)?),
            u32::try_from(u64::from(word(edit, 16)?) << 32 | u64::from(word(edit, 20)?))
                .map_err(|_| invalid())?,
            word(edit, 24)?,
        ),
        _ => return Err(invalid()),
    };
    if pace != 1 << 16 {
        return Err(invalid());
    }
    Ok((duration, offset))
}

fn check_tracks(job: &Job, movie: &[u8], deadline: Instant) -> Result<()> {
    let header = child(movie, b"mvhd")?;
    let timescale = match header.first() {
        Some(0) => word(header, 12)?,
        Some(1) => word(header, 20)?,
        _ => return Err(invalid()),
    };
    if timescale != AUDIO_RATE {
        return Err(invalid());
    }
    let numerator = u128::from(job.video.frame_rate.numerator);
    let duration = u128::from(job.video.frame_count)
        * u128::from(job.video.frame_rate.denominator)
        * u128::from(AUDIO_RATE);
    let video_duration =
        u64::try_from((duration + numerator / 2) / numerator).map_err(|_| invalid())?;
    let mut video = false;
    let mut audio = false;
    for field in children(movie) {
        active(&job.cancel, deadline)?;
        let (kind, track) = field?;
        if &kind != b"trak" {
            continue;
        }
        let media = child(track, b"mdia")?;
        let handler = child(media, b"hdlr")?.get(8..12).ok_or_else(invalid)?;
        let table = child(child(media, b"minf")?, b"stbl")?;
        let description = child(table, b"stsd")?;
        let codec = description.get(12..16).ok_or_else(invalid)?;
        let samples = word(child(table, b"stsz")?, 8)?;
        if word(description, 4)? != 1 || samples == 0 {
            return Err(invalid());
        }
        let window = edit_window(track)?;
        match (handler, codec) {
            (b"vide", b"avc1")
                if !video && samples == job.video.frame_count && window == (video_duration, 0) =>
            {
                video = true;
            }
            (b"soun", b"mp4a") if !audio => {
                let expected = job.audio.as_ref().ok_or_else(invalid)?;
                let header = child(media, b"mdhd")?;
                if header.first() != Some(&0)
                    || word(header, 12)? != AUDIO_RATE
                    || window != (expected.frames, AAC_PRIMING_SAMPLES)
                    || u64::from(samples)
                        != expected.frames.div_ceil(u64::from(AAC_PRIMING_SAMPLES)) + 1
                {
                    return Err(invalid());
                }
                audio = true;
            }
            _ => return Err(invalid()),
        }
    }
    if video && audio == job.audio.is_some() {
        Ok(())
    } else {
        Err(invalid())
    }
}

// AAC needs a seekable mux to describe its priming and exact presentation length.
// A valid header alone cannot establish that the size-bounded encoder consumed both inputs.
pub(super) fn check(job: &Job, file: &mut File, size: u64, deadline: Instant) -> Result<()> {
    let mut next = 0;
    let mut movie_seen = false;
    let mut media_seen = false;
    while next < size {
        active(&job.cancel, deadline)?;
        file.seek(SeekFrom::Start(next)).map_err(err)?;
        let mut header = [0; 8];
        file.read_exact(&mut header).map_err(err)?;
        let length = u64::from(word(&header, 0)?);
        if length < 8 || length > size - next {
            return Err(invalid());
        }
        match &header[4..] {
            b"ftyp" if next == 0 && length >= 16 => {
                let mut brand = [0; 4];
                file.read_exact(&mut brand).map_err(err)?;
                if &brand != b"isom" {
                    return Err(invalid());
                }
            }
            b"moov" if next > 0 && !movie_seen && !media_seen && length <= MAX_METADATA_BYTES => {
                let mut movie = vec![0; (length - 8) as usize];
                file.read_exact(&mut movie).map_err(err)?;
                check_tracks(job, &movie, deadline)?;
                movie_seen = true;
            }
            b"free" if movie_seen && !media_seen => {}
            b"mdat" if movie_seen && !media_seen && length > 8 => media_seen = true,
            _ => return Err(invalid()),
        }
        next += length;
    }
    if media_seen {
        Ok(())
    } else {
        Err(invalid())
    }
}
