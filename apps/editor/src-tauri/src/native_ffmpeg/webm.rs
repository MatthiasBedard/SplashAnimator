use super::{active, err, Job, Result};
use std::{
    fs::File,
    io::{BufReader, Read, Seek, SeekFrom},
    time::Instant,
};

const VIDEO_TRACK: u8 = 1;
const AUDIO_TRACK: u8 = 2;
const OPUS_PACKET_SAMPLES: u64 = 960;
const OPUS_PRE_SKIP: u64 = 312;

#[derive(Clone, Copy)]
struct Element {
    id: u32,
    start: u64,
    end: u64,
}

fn invalid() -> String {
    "FFmpeg returned incomplete or mistimed WebM output.".into()
}

fn vint(reader: &mut impl Read, id: bool) -> Result<(u64, u64)> {
    let mut first = [0; 1];
    reader.read_exact(&mut first).map_err(err)?;
    let count = first[0].leading_zeros() + 1;
    if count > if id { 4 } else { 8 } {
        return Err(invalid());
    }
    let marker = 1u8 << (8 - count);
    let first = if id {
        first[0]
    } else {
        first[0] & (marker - 1)
    };
    let mut tail = [0; 7];
    reader
        .read_exact(&mut tail[..count as usize - 1])
        .map_err(err)?;
    let value = tail[..count as usize - 1]
        .iter()
        .fold(u64::from(first), |n, byte| n << 8 | u64::from(*byte));
    if !id && value == (1u64 << (count * 7)) - 1 {
        return Err(invalid());
    }
    Ok((value, u64::from(count)))
}

fn element(reader: &mut (impl Read + Seek), cursor: u64, limit: u64) -> Result<Element> {
    reader.seek(SeekFrom::Start(cursor)).map_err(err)?;
    let (id, id_size) = vint(reader, true)?;
    let (size, size_width) = vint(reader, false)?;
    let start = cursor + id_size + size_width;
    if start > limit || size > limit - start {
        return Err(invalid());
    }
    Ok(Element {
        id: id as u32,
        start,
        end: start + size,
    })
}

fn find(reader: &mut (impl Read + Seek), parent: Element, id: u32) -> Result<Element> {
    let mut cursor = parent.start;
    while cursor < parent.end {
        let item = element(reader, cursor, parent.end)?;
        if item.id == id {
            return Ok(item);
        }
        cursor = item.end;
    }
    Err(invalid())
}

fn read_field<const N: usize>(reader: &mut (impl Read + Seek), field: Element) -> Result<[u8; N]> {
    if field.end - field.start != N as u64 {
        return Err(invalid());
    }
    let mut result = [0; N];
    reader.seek(SeekFrom::Start(field.start)).map_err(err)?;
    reader.read_exact(&mut result).map_err(err)?;
    Ok(result)
}

fn number(reader: &mut (impl Read + Seek), field: Element) -> Result<u64> {
    let size = (field.end - field.start) as usize;
    if size == 0 || size > 8 {
        return Err(invalid());
    }
    let mut bytes = [0; 8];
    reader.seek(SeekFrom::Start(field.start)).map_err(err)?;
    reader.read_exact(&mut bytes[8 - size..]).map_err(err)?;
    Ok(u64::from_be_bytes(bytes))
}

fn check_tracks(
    job: &Job,
    reader: &mut (impl Read + Seek),
    tracks: Element,
    deadline: Instant,
) -> Result<()> {
    let mut cursor = tracks.start;
    let mut seen = [false; 2];
    while cursor < tracks.end {
        active(&job.cancel, deadline)?;
        let item = element(reader, cursor, tracks.end)?;
        cursor = item.end;
        if item.id != 0xae {
            continue;
        }
        let track = find(reader, item, 0xd7)?;
        let kind = find(reader, item, 0x83)?;
        let codec = find(reader, item, 0x86)?;
        match (number(reader, track)?, number(reader, kind)?) {
            (1, 1) if !seen[0] => {
                if read_field::<5>(reader, codec)? != *b"V_VP8" {
                    return Err(invalid());
                }
                let video = find(reader, item, 0xe0)?;
                let width = find(reader, video, 0xb0)?;
                let height = find(reader, video, 0xba)?;
                if number(reader, width)? != u64::from(job.video.width)
                    || number(reader, height)? != u64::from(job.video.height)
                {
                    return Err(invalid());
                }
                seen[0] = true;
            }
            (2, 2) if !seen[1] => {
                let audio = job.audio.as_ref().ok_or_else(invalid)?;
                let private = find(reader, item, 0x63a2)?;
                let metadata = read_field::<19>(reader, private)?;
                let delay = find(reader, item, 0x56aa)?;
                if read_field::<6>(reader, codec)? != *b"A_OPUS"
                    || &metadata[..8] != b"OpusHead"
                    || metadata[9] != audio.channels as u8
                    || u64::from(u16::from_le_bytes([metadata[10], metadata[11]])) != OPUS_PRE_SKIP
                    || number(reader, delay)? != 6_500_000
                {
                    return Err(invalid());
                }
                seen[1] = true;
            }
            _ => return Err(invalid()),
        }
    }
    if seen != [true, job.audio.is_some()] {
        return Err(invalid());
    }
    Ok(())
}

#[derive(Default)]
struct SampleCount {
    video: u64,
    audio: u64,
    padding: Option<u64>,
}

impl SampleCount {
    fn add_cluster(
        &mut self,
        job: &Job,
        reader: &mut (impl Read + Seek),
        cluster: Element,
        deadline: Instant,
    ) -> Result<()> {
        let clock = find(reader, cluster, 0xe7)?;
        let time = i64::try_from(number(reader, clock)?).map_err(|_| invalid())?;
        let mut cursor = cluster.start;
        while cursor < cluster.end {
            active(&job.cancel, deadline)?;
            let item = element(reader, cursor, cluster.end)?;
            cursor = item.end;
            let (block, padding) = match item.id {
                0xa3 => (item, None),
                0xa0 => {
                    let block = find(reader, item, 0xa1)?;
                    let padding = find(reader, item, 0x75a2)?;
                    (block, Some(number(reader, padding)?))
                }
                _ => continue,
            };
            if block.end - block.start < 5 {
                return Err(invalid());
            }
            let mut header = [0; 5];
            reader.seek(SeekFrom::Start(block.start)).map_err(err)?;
            reader.read_exact(&mut header).map_err(err)?;
            if header[3] & 6 != 0 {
                // Splash requests unlaced blocks.
                return Err(invalid());
            }
            match header[0] & 0x7f {
                VIDEO_TRACK if header[0] == 0x81 && padding.is_none() => {
                    let expected =
                        (self.video as f64 * 1000.0 * f64::from(job.video.frame_rate.denominator)
                            / f64::from(job.video.frame_rate.numerator))
                        .round() as i64;
                    let position = time
                        .checked_add(i64::from(i16::from_be_bytes([header[1], header[2]])))
                        .ok_or_else(invalid)?;
                    if position.abs_diff(expected) > 1
                        || self.video >= u64::from(job.video.frame_count)
                    {
                        return Err(invalid());
                    }
                    self.video += 1;
                }
                AUDIO_TRACK
                    if header[0] == 0x82 && job.audio.is_some() && self.padding.is_none() =>
                {
                    if header[4] & 3 != 0 {
                        return Err(invalid());
                    }
                    let config = header[4] >> 3;
                    let packet = match config {
                        0..=11 => [480, 960, 1920, 2880][usize::from(config & 3)],
                        12..=15 => 480 << (config & 1),
                        _ => 120 << (config & 3),
                    };
                    if packet != OPUS_PACKET_SAMPLES {
                        return Err(invalid());
                    }
                    self.audio += packet;
                    if let Some(nanos) = padding {
                        if nanos == 0 || nanos >= 20_000_000 {
                            return Err(invalid());
                        }
                        self.padding = Some((nanos * 48_000 + 500_000_000) / 1_000_000_000);
                    }
                }
                _ => return Err(invalid()),
            }
        }
        Ok(())
    }
}

pub(super) fn check(job: &Job, input: &mut File, size: u64, deadline: Instant) -> Result<()> {
    let mut reader = BufReader::new(input);
    let header = element(&mut reader, 0, size)?;
    if header.id != 0x1a45dfa3 || header.end > 256 {
        return Err(invalid());
    }
    let doc_type = find(&mut reader, header, 0x4282)?;
    if read_field::<4>(&mut reader, doc_type)? != *b"webm" {
        return Err(invalid());
    }
    let segment = element(&mut reader, header.end, size)?;
    if segment.id != 0x18538067 || segment.end != size {
        return Err(invalid());
    }
    let mut cursor = segment.start;
    let mut info_seen = false;
    let mut tracks_seen = false;
    let mut counts = SampleCount::default();
    while cursor < segment.end {
        active(&job.cancel, deadline)?;
        let item = element(&mut reader, cursor, segment.end)?;
        cursor = item.end;
        match item.id {
            0x1549a966 if !info_seen => {
                let scale = find(&mut reader, item, 0x2ad7b1)?;
                if number(&mut reader, scale)? != 1_000_000 {
                    return Err(invalid());
                }
                info_seen = true;
            }
            0x1654ae6b if !tracks_seen => {
                check_tracks(job, &mut reader, item, deadline)?;
                tracks_seen = true;
            }
            0x1f43b675 if info_seen && tracks_seen => counts.add_cluster(job, &mut reader, item, deadline)?,
            0x1549a966 | 0x1654ae6b | 0x1f43b675 => return Err(invalid()),
            _ => {}
        }
    }
    let audio_complete = match &job.audio {
        Some(expected) => {
            counts
                .audio
                .checked_sub(OPUS_PRE_SKIP + counts.padding.unwrap_or(0))
                == Some(expected.frames)
        }
        None => counts.audio == 0,
    };
    if !tracks_seen || counts.video != u64::from(job.video.frame_count) || !audio_complete {
        return Err(invalid());
    }
    Ok(())
}
