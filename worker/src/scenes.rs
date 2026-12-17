//! Animated fortune scenes & private studio domain logic.
//!
//! Pure routing, validation, R2 key layout, index filtering, and manifest
//! assembly live here so host `cargo test` verifies every security and data
//! invariant without needing the Cloudflare Workers runtime.
#![cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]

use serde::{Deserialize, Serialize};

use crate::api::{self, Manifest, Reply};
use crate::security;

pub const STYLE_VERSION: &str = "v1";
pub const INDEX_VERSION: u8 = 1;
pub const MAX_FORTUNE_BYTES: usize = 160;
pub const FRAME_COUNT: u8 = 4;
pub const MAX_FRAME_BYTES: usize = 4 * 1024 * 1024;
/// Expected scene frame dimensions (matches `EXPORT_WIDTH` / `EXPORT_HEIGHT` in `web/animated-data.js`).
pub const FRAME_WIDTH: u16 = 1080;
pub const FRAME_HEIGHT: u16 = 1920;
/// Explicit decoded pixel-count budget (defense in depth against decompression bombs).
pub const MAX_FRAME_PIXELS: u64 = (FRAME_WIDTH as u64) * (FRAME_HEIGHT as u64);
/// Upper bound on JSON request bodies accepted by authenticated studio write
/// endpoints (`/studio/beats`, `/studio/prefill`, `/studio/drafts`,
/// `/studio/drafts/:jobId/publish`).
pub const MAX_STUDIO_JSON_BYTES: usize = 32 * 1024;
pub const MAX_BEAT_BYTES: usize = 400;
pub const MAX_ALT_BYTES: usize = 240;

const INITIAL_BODY_RESERVE_BYTES: usize = 8 * 1024;

pub const INDEX_KEY: &str = "scenes/v1/index.json";
pub const PUBLIC_INDEX_CACHE_CONTROL: &str = "public, max-age=300";
pub const DRAFTS_PREFIX: &str = "drafts/";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SceneRoute {
    PublicIndex,
    PublicManifest {
        locale: String,
        date: String,
    },
    PublicFrame {
        locale: String,
        date: String,
        frame: u8,
    },
    StudioBeatsGenerate,
    StudioPrefill,
    StudioScenesIndex,
    StudioDraftsList,
    StudioDraftCreate,
    StudioDraftGet {
        job_id: String,
    },
    StudioDraftDelete {
        job_id: String,
    },
    StudioDraftFrameGet {
        job_id: String,
        frame: u8,
    },
    StudioDraftFramePut {
        job_id: String,
        frame: u8,
    },
    StudioDraftPublish {
        job_id: String,
    },
    Options {
        studio: bool,
        allow: &'static str,
    },
    MethodNotAllowed {
        studio: bool,
        allow: &'static str,
    },
    NotFound {
        studio: bool,
    },
}

/// Parse `/scenes/*` and `/studio/*` routes. Returns `None` for non-scene paths
/// so existing fortune API routing handles them untouched.
pub fn parse_route(method: &str, path: &str) -> Option<SceneRoute> {
    if path == "/scenes" || path.starts_with("/scenes/") {
        return Some(parse_public_route(method, path));
    }
    if path == "/studio" || path.starts_with("/studio/") {
        return Some(parse_studio_route(method, path));
    }
    None
}

fn parse_public_route(method: &str, path: &str) -> SceneRoute {
    const ALLOW: &str = "GET, HEAD, OPTIONS";
    if path == "/scenes/index.json" {
        return match method {
            "GET" | "HEAD" => SceneRoute::PublicIndex,
            "OPTIONS" => SceneRoute::Options {
                studio: false,
                allow: ALLOW,
            },
            _ => SceneRoute::MethodNotAllowed {
                studio: false,
                allow: ALLOW,
            },
        };
    }

    let Some(rest) = path.strip_prefix("/scenes/v1/") else {
        return SceneRoute::NotFound { studio: false };
    };
    let parts: Vec<&str> = rest.split('/').collect();
    if parts.len() != 3 {
        return SceneRoute::NotFound { studio: false };
    }
    let (locale, date, file) = (parts[0], parts[1], parts[2]);
    if !is_valid_locale_segment(locale) || !is_valid_iso_date(date) {
        return SceneRoute::NotFound { studio: false };
    }

    if file == "manifest.json" {
        return match method {
            "GET" | "HEAD" => SceneRoute::PublicManifest {
                locale: locale.to_string(),
                date: date.to_string(),
            },
            "OPTIONS" => SceneRoute::Options {
                studio: false,
                allow: ALLOW,
            },
            _ => SceneRoute::MethodNotAllowed {
                studio: false,
                allow: ALLOW,
            },
        };
    }

    if let Some(frame) = parse_frame_filename(file) {
        return match method {
            "GET" | "HEAD" => SceneRoute::PublicFrame {
                locale: locale.to_string(),
                date: date.to_string(),
                frame,
            },
            "OPTIONS" => SceneRoute::Options {
                studio: false,
                allow: ALLOW,
            },
            _ => SceneRoute::MethodNotAllowed {
                studio: false,
                allow: ALLOW,
            },
        };
    }

    SceneRoute::NotFound { studio: false }
}

fn parse_studio_route(method: &str, path: &str) -> SceneRoute {
    if path == "/studio/beats" {
        const ALLOW: &str = "POST, OPTIONS";
        return match method {
            "POST" => SceneRoute::StudioBeatsGenerate,
            "OPTIONS" => SceneRoute::Options {
                studio: true,
                allow: ALLOW,
            },
            _ => SceneRoute::MethodNotAllowed {
                studio: true,
                allow: ALLOW,
            },
        };
    }

    if path == "/studio/prefill" {
        const ALLOW: &str = "POST, OPTIONS";
        return match method {
            "POST" => SceneRoute::StudioPrefill,
            "OPTIONS" => SceneRoute::Options {
                studio: true,
                allow: ALLOW,
            },
            _ => SceneRoute::MethodNotAllowed {
                studio: true,
                allow: ALLOW,
            },
        };
    }

    if path == "/studio/scenes/index.json" {
        const ALLOW: &str = "GET, HEAD, OPTIONS";
        return match method {
            "GET" | "HEAD" => SceneRoute::StudioScenesIndex,
            "OPTIONS" => SceneRoute::Options {
                studio: true,
                allow: ALLOW,
            },
            _ => SceneRoute::MethodNotAllowed {
                studio: true,
                allow: ALLOW,
            },
        };
    }

    if path == "/studio/drafts" {
        const ALLOW: &str = "GET, POST, OPTIONS";
        return match method {
            "GET" => SceneRoute::StudioDraftsList,
            "POST" => SceneRoute::StudioDraftCreate,
            "OPTIONS" => SceneRoute::Options {
                studio: true,
                allow: ALLOW,
            },
            _ => SceneRoute::MethodNotAllowed {
                studio: true,
                allow: ALLOW,
            },
        };
    }

    let Some(rest) = path.strip_prefix("/studio/drafts/") else {
        return SceneRoute::NotFound { studio: true };
    };
    let parts: Vec<&str> = rest.split('/').collect();
    let Some(&job_id) = parts.first() else {
        return SceneRoute::NotFound { studio: true };
    };
    if !is_valid_job_id(job_id) {
        return SceneRoute::NotFound { studio: true };
    }

    match parts.as_slice() {
        [_] => {
            const ALLOW: &str = "GET, DELETE, OPTIONS";
            match method {
                "GET" => SceneRoute::StudioDraftGet {
                    job_id: job_id.to_string(),
                },
                "DELETE" => SceneRoute::StudioDraftDelete {
                    job_id: job_id.to_string(),
                },
                "OPTIONS" => SceneRoute::Options {
                    studio: true,
                    allow: ALLOW,
                },
                _ => SceneRoute::MethodNotAllowed {
                    studio: true,
                    allow: ALLOW,
                },
            }
        }
        [_, "publish"] => {
            const ALLOW: &str = "POST, OPTIONS";
            match method {
                "POST" => SceneRoute::StudioDraftPublish {
                    job_id: job_id.to_string(),
                },
                "OPTIONS" => SceneRoute::Options {
                    studio: true,
                    allow: ALLOW,
                },
                _ => SceneRoute::MethodNotAllowed {
                    studio: true,
                    allow: ALLOW,
                },
            }
        }
        [_, "frame", frame_str] => {
            const ALLOW: &str = "GET, PUT, OPTIONS";
            let Some(frame) = parse_frame_number(frame_str) else {
                return SceneRoute::NotFound { studio: true };
            };
            match method {
                "GET" => SceneRoute::StudioDraftFrameGet {
                    job_id: job_id.to_string(),
                    frame,
                },
                "PUT" => SceneRoute::StudioDraftFramePut {
                    job_id: job_id.to_string(),
                    frame,
                },
                "OPTIONS" => SceneRoute::Options {
                    studio: true,
                    allow: ALLOW,
                },
                _ => SceneRoute::MethodNotAllowed {
                    studio: true,
                    allow: ALLOW,
                },
            }
        }
        _ => SceneRoute::NotFound { studio: true },
    }
}

pub fn is_valid_locale_segment(locale: &str) -> bool {
    (2..=8).contains(&locale.len()) && locale.bytes().all(|b| b.is_ascii_lowercase())
}

pub fn is_valid_iso_date(date: &str) -> bool {
    let bytes = date.as_bytes();
    if bytes.len() != 10 || bytes[4] != b'-' || bytes[7] != b'-' {
        return false;
    }
    let Ok(year) = date[0..4].parse::<u32>() else {
        return false;
    };
    let Ok(month) = date[5..7].parse::<u32>() else {
        return false;
    };
    let Ok(day) = date[8..10].parse::<u32>() else {
        return false;
    };
    if !(2020..=2100).contains(&year) || !(1..=12).contains(&month) || day == 0 {
        return false;
    }
    let max_day = match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 => {
            if (year.is_multiple_of(4) && !year.is_multiple_of(100)) || year.is_multiple_of(400) {
                29
            } else {
                28
            }
        }
        _ => return false,
    };
    day <= max_day
}

pub fn is_valid_job_id(id: &str) -> bool {
    let bytes = id.as_bytes();
    if !(8..=64).contains(&bytes.len()) {
        return false;
    }
    let is_alnum = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit();
    is_alnum(bytes[0])
        && is_alnum(bytes[bytes.len() - 1])
        && bytes.iter().all(|&b| is_alnum(b) || b == b'-')
}

pub fn parse_frame_number(raw: &str) -> Option<u8> {
    match raw {
        "1" => Some(1),
        "2" => Some(2),
        "3" => Some(3),
        "4" => Some(4),
        _ => None,
    }
}

pub fn parse_frame_filename(file: &str) -> Option<u8> {
    let rest = file.strip_prefix("frame-")?.strip_suffix(".jpg")?;
    parse_frame_number(rest)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct JpegDimensions {
    pub width: u16,
    pub height: u16,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JpegValidationError {
    InvalidLength,
    MissingSoi,
    InvalidMarker,
    UnsupportedSof,
    DuplicateSof,
    MissingSof,
    TruncatedSegment,
    InvalidSegmentLength,
    InvalidSof,
    InvalidSos,
    PixelBudgetExceeded,
    WrongDimensions,
    TruncatedScan,
    MissingScan,
    MissingEoi,
    TrailingData,
}

/// Validates that `bytes` is a structurally sound baseline, extended-sequential,
/// or progressive JPEG (`SOF0`/`SOF1`/`SOF2`) of exact dimensions `1080x1920`,
/// within `MAX_FRAME_BYTES` and `MAX_FRAME_PIXELS`, terminated cleanly by `EOI`
/// with no trailing polyglot payload.
pub fn validate_jpeg(bytes: &[u8]) -> std::result::Result<JpegDimensions, JpegValidationError> {
    if bytes.len() < 4 || bytes.len() > MAX_FRAME_BYTES {
        return Err(JpegValidationError::InvalidLength);
    }
    if bytes[0] != 0xFF || bytes[1] != 0xD8 {
        return Err(JpegValidationError::MissingSoi);
    }

    let mut pos = 2usize;
    let mut sof_dimensions: Option<JpegDimensions> = None;
    let mut sof_components: u8 = 0;
    let mut scan_count: usize = 0;

    while pos < bytes.len() {
        if bytes[pos] != 0xFF {
            return Err(JpegValidationError::InvalidMarker);
        }
        // ITU-T T.81 B.1.1.2: any marker may be preceded by fill 0xFF bytes.
        while pos < bytes.len() && bytes[pos] == 0xFF {
            pos += 1;
        }
        if pos >= bytes.len() {
            return Err(JpegValidationError::MissingEoi);
        }
        let marker = bytes[pos];
        pos += 1;

        match marker {
            // 0x00 is byte-stuffing inside scans only; SOI (0xD8) is only valid at offset 0.
            0x00 | 0xD8 => return Err(JpegValidationError::InvalidMarker),

            // EOI: image must contain a valid SOF, at least one scan, and no trailing bytes.
            0xD9 => {
                let Some(dims) = sof_dimensions else {
                    return Err(JpegValidationError::MissingSof);
                };
                if scan_count == 0 {
                    return Err(JpegValidationError::MissingScan);
                }
                if pos != bytes.len() {
                    return Err(JpegValidationError::TrailingData);
                }
                return Ok(dims);
            }

            // Standalone (length-less) markers per ITU-T T.81 Table B.1: TEM and RST0..RST7.
            0x01 | 0xD0..=0xD7 => continue,

            // Start of Frame: baseline (SOF0), extended sequential (SOF1), progressive (SOF2).
            0xC0..=0xC2 => {
                if sof_dimensions.is_some() {
                    return Err(JpegValidationError::DuplicateSof);
                }
                let payload = read_jpeg_segment_payload(bytes, &mut pos)?;
                let (dims, components) = parse_sof_payload(marker, payload)?;
                sof_dimensions = Some(dims);
                sof_components = components;
            }

            // Lossless, differential, arithmetic, and hierarchical SOF markers.
            0xC3 | 0xC5..=0xC7 | 0xC9..=0xCB | 0xCD..=0xCF | 0xDE => {
                return Err(JpegValidationError::UnsupportedSof);
            }

            // Start of Scan (SOS): requires a preceding SOF, followed by entropy-coded data.
            0xDA => {
                if sof_dimensions.is_none() {
                    return Err(JpegValidationError::MissingSof);
                }
                let payload = read_jpeg_segment_payload(bytes, &mut pos)?;
                validate_sos_payload(payload, sof_components)?;
                scan_count += 1;
                skip_entropy_scan(bytes, &mut pos)?;
            }

            // Standard length-prefixed marker segments:
            // DHT (0xC4), DQT (0xDB), DRI (0xDD), APP0..APP15 (0xE0..=0xEF), COM (0xFE).
            0xC4 | 0xDB | 0xDD | 0xE0..=0xEF | 0xFE => {
                let payload = read_jpeg_segment_payload(bytes, &mut pos)?;
                if marker == 0xDD && payload.len() != 2 {
                    return Err(JpegValidationError::InvalidSegmentLength);
                }
            }

            _ => return Err(JpegValidationError::InvalidMarker),
        }
    }

    Err(JpegValidationError::MissingEoi)
}

fn read_jpeg_segment_payload<'a>(
    bytes: &'a [u8],
    pos: &mut usize,
) -> std::result::Result<&'a [u8], JpegValidationError> {
    if bytes.len().saturating_sub(*pos) < 2 {
        return Err(JpegValidationError::TruncatedSegment);
    }
    let seg_len = usize::from(u16::from_be_bytes([bytes[*pos], bytes[*pos + 1]]));
    if seg_len < 2 {
        return Err(JpegValidationError::InvalidSegmentLength);
    }
    let payload_start = *pos + 2;
    let payload_len = seg_len - 2;
    let Some(segment_end) = payload_start.checked_add(payload_len) else {
        return Err(JpegValidationError::TruncatedSegment);
    };
    if segment_end > bytes.len() {
        return Err(JpegValidationError::TruncatedSegment);
    }
    *pos = segment_end;
    Ok(&bytes[payload_start..segment_end])
}

fn parse_sof_payload(
    marker: u8,
    payload: &[u8],
) -> std::result::Result<(JpegDimensions, u8), JpegValidationError> {
    if payload.len() < 6 {
        return Err(JpegValidationError::InvalidSof);
    }
    let precision = payload[0];
    let valid_precision = match marker {
        0xC0 => precision == 8,
        0xC1 | 0xC2 => matches!(precision, 8 | 12),
        _ => false,
    };
    if !valid_precision {
        return Err(JpegValidationError::InvalidSof);
    }

    let height = u16::from_be_bytes([payload[1], payload[2]]);
    let width = u16::from_be_bytes([payload[3], payload[4]]);
    let components = payload[5];
    if components == 0 || payload.len() != 6 + 3 * usize::from(components) {
        return Err(JpegValidationError::InvalidSof);
    }
    for comp in payload[6..].as_chunks::<3>().0 {
        let h_samp = comp[1] >> 4;
        let v_samp = comp[1] & 0x0F;
        let q_table = comp[2];
        if !(1..=4).contains(&h_samp) || !(1..=4).contains(&v_samp) || q_table > 3 {
            return Err(JpegValidationError::InvalidSof);
        }
    }

    if width == 0 || height == 0 {
        return Err(JpegValidationError::WrongDimensions);
    }
    let pixels = u64::from(width) * u64::from(height);
    if pixels > MAX_FRAME_PIXELS {
        return Err(JpegValidationError::PixelBudgetExceeded);
    }
    if width != FRAME_WIDTH || height != FRAME_HEIGHT {
        return Err(JpegValidationError::WrongDimensions);
    }

    Ok((JpegDimensions { width, height }, components))
}

fn validate_sos_payload(
    payload: &[u8],
    sof_components: u8,
) -> std::result::Result<(), JpegValidationError> {
    if payload.len() < 4 {
        return Err(JpegValidationError::InvalidSos);
    }
    let ns = payload[0];
    if ns == 0 || ns > 4 || ns > sof_components {
        return Err(JpegValidationError::InvalidSos);
    }
    if payload.len() != 4 + 2 * usize::from(ns) {
        return Err(JpegValidationError::InvalidSos);
    }
    for comp in payload[1..1 + 2 * usize::from(ns)].as_chunks::<2>().0 {
        let dc_table = comp[1] >> 4;
        let ac_table = comp[1] & 0x0F;
        if dc_table > 3 || ac_table > 3 {
            return Err(JpegValidationError::InvalidSos);
        }
    }
    let ss = payload[1 + 2 * usize::from(ns)];
    let se = payload[2 + 2 * usize::from(ns)];
    if ss > 63 || se > 63 || ss > se {
        return Err(JpegValidationError::InvalidSos);
    }
    Ok(())
}

fn skip_entropy_scan(
    bytes: &[u8],
    pos: &mut usize,
) -> std::result::Result<(), JpegValidationError> {
    let mut saw_data_or_rst = false;
    while *pos < bytes.len() {
        if bytes[*pos] != 0xFF {
            saw_data_or_rst = true;
            *pos += 1;
            continue;
        }
        if *pos + 1 >= bytes.len() {
            return Err(JpegValidationError::TruncatedScan);
        }
        if bytes[*pos + 1] == 0x00 {
            // Byte-stuffed literal 0xFF within entropy-coded scan data.
            saw_data_or_rst = true;
            *pos += 2;
            continue;
        }
        while *pos < bytes.len() && bytes[*pos] == 0xFF {
            *pos += 1;
        }
        if *pos >= bytes.len() {
            return Err(JpegValidationError::TruncatedScan);
        }
        let marker = bytes[*pos];
        if marker == 0x00 {
            return Err(JpegValidationError::InvalidMarker);
        }
        if (0xD0..=0xD7).contains(&marker) {
            // Restart markers RST0..RST7 stay within the current entropy-coded scan.
            saw_data_or_rst = true;
            *pos += 1;
            continue;
        }
        if !saw_data_or_rst {
            return Err(JpegValidationError::TruncatedScan);
        }
        // Rewind to the single 0xFF right before `marker` so the outer loop parses it in O(1).
        *pos -= 1;
        return Ok(());
    }
    Err(JpegValidationError::TruncatedScan)
}

/// Validates JPEG structure, exact `1080x1920` dimensions, size bounds (<= 4 MiB),
/// and absence of trailing polyglot bytes after EOI.
pub fn is_valid_jpeg(bytes: &[u8]) -> bool {
    validate_jpeg(bytes).is_ok()
}

/// Returns true if `date` (`YYYY-MM-DD`) is on or before `today_utc`.
pub fn is_date_public(date: &str, today_utc: &str) -> bool {
    is_valid_iso_date(date) && is_valid_iso_date(today_utc) && date <= today_utc
}

pub fn published_manifest_key(locale: &str, date: &str) -> String {
    format!("scenes/{STYLE_VERSION}/{locale}/{date}/manifest.json")
}

pub fn published_frame_key(locale: &str, date: &str, frame: u8) -> String {
    format!("scenes/{STYLE_VERSION}/{locale}/{date}/frame-{frame}.jpg")
}

pub fn published_asset_prefix(locale: &str, date: &str) -> String {
    format!("scenes/{STYLE_VERSION}/{locale}/{date}")
}

pub fn draft_meta_key(job_id: &str) -> String {
    format!("{DRAFTS_PREFIX}{job_id}/meta.json")
}

pub fn draft_frame_key(job_id: &str, frame: u8) -> String {
    format!("{DRAFTS_PREFIX}{job_id}/frame-{frame}.jpg")
}

pub fn index_cache_key() -> &'static str {
    "https://scene.cache.webfortune.invalid/scenes/v1/index.json"
}

pub fn manifest_cache_key(locale: &str, date: &str) -> String {
    format!("https://scene.cache.webfortune.invalid/scenes/{STYLE_VERSION}/{locale}/{date}/manifest.json")
}

pub fn frame_cache_key(locale: &str, date: &str, frame: u8) -> String {
    format!("https://scene.cache.webfortune.invalid/scenes/{STYLE_VERSION}/{locale}/{date}/frame-{frame}.jpg")
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SceneIndex {
    pub version: u8,
    pub scenes: Vec<SceneIndexEntry>,
}

impl Default for SceneIndex {
    fn default() -> Self {
        Self {
            version: INDEX_VERSION,
            scenes: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SceneIndexEntry {
    pub date: String,
    pub locale: String,
    pub fortune_id: String,
    pub category: String,
    pub cow: String,
    #[serde(default)]
    pub think: bool,
    pub style_version: String,
    pub asset_prefix: String,
    pub alt: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SceneManifest {
    pub version: u8,
    pub style_version: String,
    pub date: String,
    pub locale: String,
    pub fortune_id: String,
    pub category: String,
    pub cow: String,
    #[serde(default)]
    pub think: bool,
    pub fortune: String,
    pub alt: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shake_beat: Option<u8>,
    pub frames: Vec<SceneFrameMeta>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SceneFrameMeta {
    pub index: u8,
    pub file: String,
    pub bytes: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CreateDraftRequest {
    pub locale: String,
    pub fortune_id: String,
    pub cow: String,
    #[serde(default)]
    pub think: bool,
    pub beats: Vec<String>,
    pub alt: String,
    #[serde(default)]
    pub shake_beat: Option<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DraftMeta {
    pub job_id: String,
    pub status: String,
    pub created_at: String,
    pub locale: String,
    pub fortune_id: String,
    pub category: String,
    pub cow: String,
    #[serde(default)]
    pub think: bool,
    pub fortune: String,
    pub style_version: String,
    pub beats: Vec<String>,
    pub alt: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shake_beat: Option<u8>,
    #[serde(default)]
    pub frames_uploaded: Vec<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub published_date: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PublishDraftRequest {
    pub date: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidatedDraftTarget {
    pub locale: String,
    pub database: String,
    pub index: usize,
    pub fortune_id: String,
    pub cow: String,
    pub think: bool,
    pub beats: Vec<String>,
    pub alt: String,
    pub shake_beat: Option<u8>,
}

/// Validate a studio draft creation request against the loaded fortune corpus
/// manifest before fetching the fortune body.
pub fn validate_create_draft_request(
    req: &CreateDraftRequest,
    manifest: &Manifest,
) -> std::result::Result<ValidatedDraftTarget, &'static str> {
    let Some(locale) = manifest.locales.iter().find(|l| l.id == req.locale) else {
        return Err("Unknown locale.");
    };
    if !manifest.cows.iter().any(|c| c == &req.cow) {
        return Err("Unknown cow.");
    }
    let Some((database, index)) = api::parse_fortune_id(&req.fortune_id) else {
        return Err("Invalid fortuneId.");
    };
    let Some(&count) = locale.databases.get(database) else {
        return Err("Fortune database does not exist in this locale.");
    };
    if index >= count {
        return Err("Fortune index out of range.");
    }
    if req.beats.len() != usize::from(FRAME_COUNT) {
        return Err("Exactly 4 visual beats are required.");
    }
    let mut cleaned_beats = Vec::with_capacity(usize::from(FRAME_COUNT));
    for beat in &req.beats {
        let trimmed = beat.trim();
        if trimmed.is_empty() || trimmed.len() > MAX_BEAT_BYTES {
            return Err("Each visual beat must be 1..=400 UTF-8 bytes.");
        }
        cleaned_beats.push(trimmed.to_string());
    }
    let alt = req.alt.trim();
    if alt.is_empty() || alt.len() > MAX_ALT_BYTES {
        return Err("Alt description must be 1..=240 UTF-8 bytes.");
    }
    if let Some(beat) = req.shake_beat {
        if !(1..=FRAME_COUNT).contains(&beat) {
            return Err("shakeBeat must be between 1 and 4.");
        }
    }

    Ok(ValidatedDraftTarget {
        locale: locale.id.clone(),
        database: database.to_string(),
        index,
        fortune_id: format!("{database}-{index}"),
        cow: req.cow.clone(),
        think: req.think,
        beats: cleaned_beats,
        alt: alt.to_string(),
        shake_beat: req.shake_beat,
    })
}

pub fn validate_fortune_eligibility(fortune_body: &str) -> std::result::Result<(), &'static str> {
    if fortune_body.trim().is_empty() {
        return Err("Fortune body is empty.");
    }
    if fortune_body.len() > MAX_FORTUNE_BYTES {
        return Err("Fortune exceeds the 160 UTF-8 byte short-scene limit.");
    }
    Ok(())
}

/// Filter a scene index for public consumption and build the cacheable `200`
/// JSON reply with `API_SECURITY_HEADERS` and `PUBLIC_INDEX_CACHE_CONTROL`.
pub fn public_index_reply(stored: &SceneIndex, today_utc: &str) -> Reply {
    let filtered = filter_public_index(stored, today_utc);
    json_reply(200, &filtered, PUBLIC_INDEX_CACHE_CONTROL)
}

/// Filter a scene index for public consumption: drops future-scheduled dates
/// (`date > today_utc`) and sorts newest date first, then locale ascending.
pub fn filter_public_index(index: &SceneIndex, today_utc: &str) -> SceneIndex {
    let mut scenes: Vec<SceneIndexEntry> = index
        .scenes
        .iter()
        .filter(|entry| is_date_public(&entry.date, today_utc))
        .cloned()
        .collect();
    sort_entries(&mut scenes);
    SceneIndex {
        version: INDEX_VERSION,
        scenes,
    }
}

/// Return the complete, unfiltered scene index (including future-scheduled
/// dates) sorted newest date first, then locale ascending for private studio
/// automation and idempotency checks.
pub fn unfiltered_studio_index(index: &SceneIndex) -> SceneIndex {
    let mut scenes = index.scenes.clone();
    sort_entries(&mut scenes);
    SceneIndex {
        version: INDEX_VERSION,
        scenes,
    }
}

/// Insert or replace an entry for `(locale, date)` in the canonical index.
pub fn upsert_index_entry(index: &mut SceneIndex, entry: SceneIndexEntry) {
    index.version = INDEX_VERSION;
    if let Some(existing) = index
        .scenes
        .iter_mut()
        .find(|item| item.locale == entry.locale && item.date == entry.date)
    {
        *existing = entry;
    } else {
        index.scenes.push(entry);
    }
    sort_entries(&mut index.scenes);
}

fn sort_entries(scenes: &mut [SceneIndexEntry]) {
    scenes.sort_by(|a, b| b.date.cmp(&a.date).then_with(|| a.locale.cmp(&b.locale)));
}

pub fn build_published_manifest(
    draft: &DraftMeta,
    date: &str,
    frame_sizes: [usize; 4],
) -> SceneManifest {
    let frames = (1..=FRAME_COUNT)
        .map(|idx| SceneFrameMeta {
            index: idx,
            file: format!("frame-{idx}.jpg"),
            bytes: frame_sizes[usize::from(idx - 1)],
        })
        .collect();
    SceneManifest {
        version: INDEX_VERSION,
        style_version: draft.style_version.clone(),
        date: date.to_string(),
        locale: draft.locale.clone(),
        fortune_id: draft.fortune_id.clone(),
        category: draft.category.clone(),
        cow: draft.cow.clone(),
        think: draft.think,
        fortune: draft.fortune.clone(),
        alt: draft.alt.clone(),
        shake_beat: draft.shake_beat,
        frames,
    }
}

pub fn build_index_entry(draft: &DraftMeta, date: &str) -> SceneIndexEntry {
    SceneIndexEntry {
        date: date.to_string(),
        locale: draft.locale.clone(),
        fortune_id: draft.fortune_id.clone(),
        category: draft.category.clone(),
        cow: draft.cow.clone(),
        think: draft.think,
        style_version: draft.style_version.clone(),
        asset_prefix: published_asset_prefix(&draft.locale, date),
        alt: draft.alt.clone(),
    }
}

pub fn draft_has_all_frames(draft: &DraftMeta) -> bool {
    (1..=FRAME_COUNT).all(|n| draft.frames_uploaded.contains(&n))
}

pub fn mark_frame_uploaded(draft: &mut DraftMeta, frame: u8) {
    if !draft.frames_uploaded.contains(&frame) {
        draft.frames_uploaded.push(frame);
        draft.frames_uploaded.sort_unstable();
    }
    if draft_has_all_frames(draft) && draft.status == "awaiting_frames" {
        draft.status = "draft_ready".to_string();
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BodyLimitError {
    InvalidContentLength,
    PayloadTooLarge { max_bytes: usize },
}

impl BodyLimitError {
    pub fn status(self) -> u16 {
        match self {
            Self::InvalidContentLength => 400,
            Self::PayloadTooLarge { .. } => 413,
        }
    }

    pub fn into_reply(self) -> Reply {
        match self {
            Self::InvalidContentLength => studio_error(400, "Invalid Content-Length header."),
            Self::PayloadTooLarge { max_bytes } => {
                let message = format!("Request body exceeds the {max_bytes}-byte limit.");
                studio_error(413, &message)
            }
        }
    }
}

/// Pre-check an optional `Content-Length` header value against `max_bytes`.
///
/// Missing `Content-Length` (`None`) is permitted (for chunked uploads) and
/// enforced incrementally while streaming chunks through `BoundedBodyBuffer`.
pub fn validate_content_length(
    header: Option<&str>,
    max_bytes: usize,
) -> std::result::Result<Option<usize>, BodyLimitError> {
    let Some(raw) = header else {
        return Ok(None);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() || !trimmed.bytes().all(|b| b.is_ascii_digit()) {
        return Err(BodyLimitError::InvalidContentLength);
    }
    match trimmed.parse::<usize>() {
        Ok(len) if len <= max_bytes => Ok(Some(len)),
        Ok(_) | Err(_) => Err(BodyLimitError::PayloadTooLarge { max_bytes }),
    }
}

/// Incrementally accumulates request body chunks up to `max_bytes`, rejecting
/// any chunk that would exceed the cap before allocating or copying past the
/// bound.
#[derive(Debug)]
pub struct BoundedBodyBuffer {
    buf: Vec<u8>,
    max_bytes: usize,
}

impl BoundedBodyBuffer {
    pub fn new(max_bytes: usize, content_length_hint: Option<usize>) -> Self {
        let initial_cap = content_length_hint
            .unwrap_or(0)
            .min(max_bytes)
            .min(INITIAL_BODY_RESERVE_BYTES);
        Self {
            buf: Vec::with_capacity(initial_cap),
            max_bytes,
        }
    }

    pub fn len(&self) -> usize {
        self.buf.len()
    }

    pub fn is_empty(&self) -> bool {
        self.buf.is_empty()
    }

    pub fn capacity(&self) -> usize {
        self.buf.capacity()
    }

    pub fn max_bytes(&self) -> usize {
        self.max_bytes
    }

    pub fn check_additional(
        &self,
        additional_bytes: usize,
    ) -> std::result::Result<(), BodyLimitError> {
        let remaining = self.max_bytes.saturating_sub(self.buf.len());
        if additional_bytes > remaining {
            return Err(BodyLimitError::PayloadTooLarge {
                max_bytes: self.max_bytes,
            });
        }
        Ok(())
    }

    /// Reserve and zero-initialize `len` bytes at the tail of the buffer if the
    /// total stays within `max_bytes`, capping `Vec` growth at `max_bytes`.
    pub fn allocate_chunk_mut(
        &mut self,
        len: usize,
    ) -> std::result::Result<&mut [u8], BodyLimitError> {
        self.check_additional(len)?;
        let old_len = self.buf.len();
        let new_len = old_len + len;
        if new_len > self.buf.capacity() {
            let target = self
                .buf
                .capacity()
                .saturating_mul(2)
                .max(new_len)
                .min(self.max_bytes);
            self.buf.reserve_exact(target - old_len);
        }
        self.buf.resize(new_len, 0);
        Ok(&mut self.buf[old_len..new_len])
    }

    pub fn push_chunk(&mut self, chunk: &[u8]) -> std::result::Result<(), BodyLimitError> {
        let dst = self.allocate_chunk_mut(chunk.len())?;
        dst.copy_from_slice(chunk);
        Ok(())
    }

    pub fn into_bytes(self) -> Vec<u8> {
        self.buf
    }
}

/// Pure host-testable helper combining `Content-Length` pre-validation and
/// bounded streaming chunk accumulation. Stops pulling chunks as soon as
/// `Content-Length` or an incoming chunk exceeds `max_bytes`.
pub fn collect_bounded_chunks<'a, I>(
    chunks: I,
    content_length: Option<&str>,
    max_bytes: usize,
) -> std::result::Result<Vec<u8>, BodyLimitError>
where
    I: IntoIterator<Item = &'a [u8]>,
{
    let hint = validate_content_length(content_length, max_bytes)?;
    let mut buffer = BoundedBodyBuffer::new(max_bytes, hint);
    for chunk in chunks {
        buffer.push_chunk(chunk)?;
    }
    Ok(buffer.into_bytes())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct StudioWritePolicy {
    pub allow_methods: &'static str,
    pub expected_content_type: Option<&'static str>,
    pub max_body_bytes: Option<usize>,
}

pub fn studio_write_policy(route: &SceneRoute) -> Option<StudioWritePolicy> {
    match route {
        SceneRoute::StudioBeatsGenerate | SceneRoute::StudioPrefill => Some(StudioWritePolicy {
            allow_methods: "POST, OPTIONS",
            expected_content_type: Some("application/json"),
            max_body_bytes: Some(MAX_STUDIO_JSON_BYTES),
        }),
        SceneRoute::StudioDraftCreate => Some(StudioWritePolicy {
            allow_methods: "GET, POST, OPTIONS",
            expected_content_type: Some("application/json"),
            max_body_bytes: Some(MAX_STUDIO_JSON_BYTES),
        }),
        SceneRoute::StudioDraftPublish { .. } => Some(StudioWritePolicy {
            allow_methods: "POST, OPTIONS",
            expected_content_type: Some("application/json"),
            max_body_bytes: Some(MAX_STUDIO_JSON_BYTES),
        }),
        SceneRoute::StudioDraftFramePut { .. } => Some(StudioWritePolicy {
            allow_methods: "GET, PUT, OPTIONS",
            expected_content_type: Some("image/jpeg"),
            max_body_bytes: Some(MAX_FRAME_BYTES),
        }),
        SceneRoute::StudioDraftDelete { .. } => Some(StudioWritePolicy {
            allow_methods: "GET, DELETE, OPTIONS",
            expected_content_type: None,
            max_body_bytes: None,
        }),
        _ => None,
    }
}

pub fn is_allowed_origin(origin: &str, allowed_origins: &str) -> bool {
    let candidate = origin.trim();
    if candidate.is_empty() || candidate.eq_ignore_ascii_case("null") {
        return false;
    }
    allowed_origins
        .split(',')
        .map(str::trim)
        .any(|allowed| !allowed.is_empty() && allowed == candidate)
}

pub fn is_allowed_sec_fetch_site(sec_fetch_site: Option<&str>) -> bool {
    let Some(raw) = sec_fetch_site else {
        return true;
    };
    let value = raw.trim();
    value.eq_ignore_ascii_case("same-origin") || value.eq_ignore_ascii_case("same-site")
}

pub fn is_allowed_studio_write_origin(
    origin: Option<&str>,
    request_origin: Option<&str>,
    allowed_origins: &str,
) -> bool {
    let Some(raw) = origin else {
        return true;
    };
    let candidate = raw.trim();
    if candidate.is_empty() || candidate.eq_ignore_ascii_case("null") {
        return false;
    }
    if request_origin
        .map(str::trim)
        .is_some_and(|req_origin| !req_origin.is_empty() && req_origin == candidate)
    {
        return true;
    }
    is_allowed_origin(candidate, allowed_origins)
}

pub fn has_media_type(content_type: Option<&str>, expected: &str) -> bool {
    let Some(raw) = content_type else {
        return false;
    };
    let media_type = raw.split(';').next().unwrap_or("").trim();
    media_type.eq_ignore_ascii_case(expected)
}

/// Enforce same-site/origin CSRF guards (403) and expected `Content-Type` (415)
/// on every state-changing studio route after Cloudflare Access verification.
pub fn validate_studio_write(
    route: &SceneRoute,
    sec_fetch_site: Option<&str>,
    origin: Option<&str>,
    request_origin: Option<&str>,
    allowed_origins: &str,
    content_type: Option<&str>,
) -> std::result::Result<(), (Reply, &'static str)> {
    let Some(policy) = studio_write_policy(route) else {
        return Ok(());
    };
    if !is_allowed_sec_fetch_site(sec_fetch_site) {
        return Err((
            studio_error(403, "Cross-site studio write requests are forbidden."),
            policy.allow_methods,
        ));
    }
    if !is_allowed_studio_write_origin(origin, request_origin, allowed_origins) {
        return Err((
            studio_error(403, "Studio write origin is not allowed."),
            policy.allow_methods,
        ));
    }
    if let Some(expected) = policy.expected_content_type {
        if !has_media_type(content_type, expected) {
            let message = if expected == "image/jpeg" {
                "Content-Type must be image/jpeg."
            } else {
                "Content-Type must be application/json."
            };
            return Err((studio_error(415, message), policy.allow_methods));
        }
    }
    Ok(())
}

/// Apply CORS + studio noindex/no-store headers on a `Reply` for studio routes.
pub fn apply_studio_headers(
    reply: &mut Reply,
    method: &str,
    origin: Option<&str>,
    allowed_origins: &str,
    allow_methods: &str,
) {
    reply
        .headers
        .push(("x-robots-tag", "noindex, nofollow".to_string()));
    let Some(origin) = origin
        .map(str::trim)
        .filter(|origin| is_allowed_origin(origin, allowed_origins))
    else {
        return;
    };
    reply
        .headers
        .push(("access-control-allow-origin", origin.to_string()));
    reply.headers.push(("vary", "Origin".to_string()));
    reply
        .headers
        .push(("access-control-allow-credentials", "true".to_string()));
    if method == "OPTIONS" {
        reply
            .headers
            .push(("access-control-allow-methods", allow_methods.to_string()));
        reply.headers.push((
            "access-control-allow-headers",
            "content-type, cf-access-jwt-assertion".to_string(),
        ));
        reply
            .headers
            .push(("access-control-max-age", "3600".to_string()));
    }
}

/// Build a `204 No Content` preflight reply for `/scenes/*` or `/studio/*`
/// routes with `Allow` and `API_SECURITY_HEADERS`.
pub fn options_reply(allow: &str) -> Reply {
    let mut headers = Vec::with_capacity(1 + security::API_SECURITY_HEADERS.len());
    headers.push(("allow", allow.to_string()));
    for &(name, val) in security::API_SECURITY_HEADERS {
        headers.push((name, val.to_string()));
    }
    Reply {
        status: 204,
        headers,
        body: String::new(),
    }
}

pub fn json_reply<T: Serialize>(status: u16, value: &T, cache_control: &str) -> Reply {
    let body = serde_json::to_string(value).unwrap_or_else(|_| "{}".to_string());
    let mut headers = vec![
        (
            "content-type",
            "application/json; charset=utf-8".to_string(),
        ),
        ("cache-control", cache_control.to_string()),
    ];
    for &(name, val) in security::API_SECURITY_HEADERS {
        headers.push((name, val.to_string()));
    }
    Reply {
        status,
        headers,
        body,
    }
}

pub fn studio_error(status: u16, message: &str) -> Reply {
    #[derive(Serialize)]
    struct ErrBody<'a> {
        error: &'a str,
    }
    json_reply(status, &ErrBody { error: message }, "no-store")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_manifest() -> Manifest {
        serde_json::from_str(
            r#"{
              "locales": [
                {
                  "id": "de",
                  "name": "Deutsch",
                  "categories": ["murphy"],
                  "databases": { "murphy": 54 }
                },
                {
                  "id": "pt",
                  "name": "Português",
                  "categories": ["brasil"],
                  "databases": { "brasil": 10 }
                }
              ],
              "cows": ["default", "kangaroo"]
            }"#,
        )
        .unwrap()
    }

    #[test]
    fn route_parsing_validates_paths_and_rejects_traversal() {
        assert_eq!(
            parse_route("GET", "/scenes/index.json"),
            Some(SceneRoute::PublicIndex)
        );
        assert_eq!(
            parse_route("GET", "/scenes/v1/de/2026-12-01/manifest.json"),
            Some(SceneRoute::PublicManifest {
                locale: "de".into(),
                date: "2026-12-01".into()
            })
        );
        assert_eq!(
            parse_route("GET", "/scenes/v1/de/2026-12-01/frame-3.jpg"),
            Some(SceneRoute::PublicFrame {
                locale: "de".into(),
                date: "2026-12-01".into(),
                frame: 3
            })
        );
        assert_eq!(
            parse_route("GET", "/scenes/v1/de/2026-12-01/frame-5.jpg"),
            Some(SceneRoute::NotFound { studio: false })
        );
        assert_eq!(
            parse_route("GET", "/scenes/v1/../drafts/manifest.json"),
            Some(SceneRoute::NotFound { studio: false })
        );
        assert_eq!(
            parse_route("GET", "/scenes/v1/de/2026-02-30/manifest.json"),
            Some(SceneRoute::NotFound { studio: false })
        );
        assert_eq!(
            parse_route("POST", "/scenes/index.json"),
            Some(SceneRoute::MethodNotAllowed {
                studio: false,
                allow: "GET, HEAD, OPTIONS"
            })
        );
        assert_eq!(
            parse_route("POST", "/studio/beats"),
            Some(SceneRoute::StudioBeatsGenerate)
        );
        assert_eq!(
            parse_route("GET", "/studio/beats"),
            Some(SceneRoute::MethodNotAllowed {
                studio: true,
                allow: "POST, OPTIONS"
            })
        );
        assert_eq!(
            parse_route("POST", "/studio/prefill"),
            Some(SceneRoute::StudioPrefill)
        );
        assert_eq!(
            parse_route("GET", "/studio/prefill"),
            Some(SceneRoute::MethodNotAllowed {
                studio: true,
                allow: "POST, OPTIONS"
            })
        );
        assert_eq!(
            parse_route("GET", "/studio/scenes/index.json"),
            Some(SceneRoute::StudioScenesIndex)
        );
        assert_eq!(
            parse_route("HEAD", "/studio/scenes/index.json"),
            Some(SceneRoute::StudioScenesIndex)
        );
        assert_eq!(
            parse_route("POST", "/studio/scenes/index.json"),
            Some(SceneRoute::MethodNotAllowed {
                studio: true,
                allow: "GET, HEAD, OPTIONS"
            })
        );

        assert_eq!(
            parse_route("POST", "/studio/drafts"),
            Some(SceneRoute::StudioDraftCreate)
        );
        assert_eq!(
            parse_route("PUT", "/studio/drafts/job-20261201-abcd/frame/2"),
            Some(SceneRoute::StudioDraftFramePut {
                job_id: "job-20261201-abcd".into(),
                frame: 2
            })
        );
        assert_eq!(
            parse_route("POST", "/studio/drafts/job-20261201-abcd/publish"),
            Some(SceneRoute::StudioDraftPublish {
                job_id: "job-20261201-abcd".into()
            })
        );
        assert_eq!(
            parse_route("GET", "/studio/drafts/../../etc/passwd"),
            Some(SceneRoute::NotFound { studio: true })
        );
        assert_eq!(parse_route("GET", "/"), None);
        assert_eq!(parse_route("GET", "/health"), None);
    }

    #[test]
    fn iso_date_validation_checks_calendar_and_leap_years() {
        assert!(is_valid_iso_date("2024-02-29"));
        assert!(!is_valid_iso_date("2026-02-29"));
        assert!(!is_valid_iso_date("2026-04-31"));
        assert!(!is_valid_iso_date("2026-13-01"));
        assert!(!is_valid_iso_date("2026-1-01"));
    }

    fn push_jpeg_segment(out: &mut Vec<u8>, marker: u8, payload: &[u8]) {
        out.push(0xFF);
        out.push(marker);
        let len = u16::try_from(payload.len() + 2).expect("test segment fits in u16");
        out.extend_from_slice(&len.to_be_bytes());
        out.extend_from_slice(payload);
    }

    fn sof_payload(width: u16, height: u16, components: u8) -> Vec<u8> {
        let mut payload = Vec::with_capacity(6 + 3 * usize::from(components));
        payload.push(8); // 8-bit precision
        payload.extend_from_slice(&height.to_be_bytes());
        payload.extend_from_slice(&width.to_be_bytes());
        payload.push(components);
        for id in 1..=components {
            payload.extend_from_slice(&[id, 0x11, 0x00]);
        }
        payload
    }

    fn sos_payload(components: u8, ss: u8, se: u8) -> Vec<u8> {
        let mut payload = Vec::with_capacity(4 + 2 * usize::from(components));
        payload.push(components);
        for id in 1..=components {
            payload.extend_from_slice(&[id, 0x00]);
        }
        payload.extend_from_slice(&[ss, se, 0x00]);
        payload
    }

    fn build_test_jpeg(sof_marker: u8, width: u16, height: u16) -> Vec<u8> {
        let mut jpeg = vec![0xFF, 0xD8];
        push_jpeg_segment(
            &mut jpeg,
            0xE0,
            b"JFIF\0\x01\x01\x00\x00\x01\x00\x01\x00\x00",
        );
        let mut dqt = vec![0x00];
        dqt.extend_from_slice(&[16u8; 64]);
        push_jpeg_segment(&mut jpeg, 0xDB, &dqt);
        push_jpeg_segment(&mut jpeg, sof_marker, &sof_payload(width, height, 3));
        push_jpeg_segment(
            &mut jpeg,
            0xC4,
            &[0x00, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x00],
        );
        push_jpeg_segment(&mut jpeg, 0xDA, &sos_payload(3, 0, 63));
        // Entropy-coded scan data with byte-stuffed 0xFF 0x00 and restart marker RST0.
        jpeg.extend_from_slice(&[0x12, 0x34, 0xFF, 0x00, 0x56, 0xFF, 0xD0, 0x78]);
        jpeg.extend_from_slice(&[0xFF, 0xD9]);
        jpeg
    }

    #[test]
    fn jpeg_validation_accepts_valid_baseline_extended_and_progressive_1080x1920() {
        let baseline = build_test_jpeg(0xC0, FRAME_WIDTH, FRAME_HEIGHT);
        assert_eq!(
            validate_jpeg(&baseline),
            Ok(JpegDimensions {
                width: FRAME_WIDTH,
                height: FRAME_HEIGHT
            })
        );
        assert!(is_valid_jpeg(&baseline));

        // Extended sequential (SOF1) with fill 0xFF bytes and standalone TEM (0x01) marker.
        let mut extended = vec![0xFF, 0xD8, 0xFF, 0xFF, 0x01, 0xFF, 0xFF];
        push_jpeg_segment(
            &mut extended,
            0xC1,
            &sof_payload(FRAME_WIDTH, FRAME_HEIGHT, 1),
        );
        push_jpeg_segment(&mut extended, 0xDA, &sos_payload(1, 0, 63));
        extended.extend_from_slice(&[0xAA, 0xFF, 0x00, 0xBB, 0xFF, 0xFF, 0xD9]);
        assert!(is_valid_jpeg(&extended));

        // Progressive (SOF2) multi-scan JPEG with EXIF APP1 containing an embedded 160x120 thumbnail,
        // DRI, multiple DHT/SOS scans, restart markers, and EOI.
        let mut embedded_thumb = vec![0xFF, 0xD8];
        push_jpeg_segment(&mut embedded_thumb, 0xC0, &sof_payload(160, 120, 3));
        embedded_thumb.extend_from_slice(&[0xFF, 0xD9]);
        let mut exif_payload = b"Exif\0\0".to_vec();
        exif_payload.extend_from_slice(&embedded_thumb);

        let mut progressive = vec![0xFF, 0xD8];
        push_jpeg_segment(&mut progressive, 0xE1, &exif_payload);
        push_jpeg_segment(&mut progressive, 0xDB, &[0x00; 65]);
        push_jpeg_segment(&mut progressive, 0xDD, &16u16.to_be_bytes());
        push_jpeg_segment(
            &mut progressive,
            0xC2,
            &sof_payload(FRAME_WIDTH, FRAME_HEIGHT, 3),
        );
        push_jpeg_segment(&mut progressive, 0xC4, &[0x00; 18]);
        push_jpeg_segment(&mut progressive, 0xDA, &sos_payload(3, 0, 0));
        progressive.extend_from_slice(&[0x11, 0xFF, 0x00, 0x22]);
        push_jpeg_segment(&mut progressive, 0xC4, &[0x10; 18]);
        push_jpeg_segment(&mut progressive, 0xDA, &sos_payload(1, 1, 63));
        progressive.extend_from_slice(&[0x33, 0xFF, 0xD1, 0x44, 0xFF, 0xD7, 0x55]);
        progressive.extend_from_slice(&[0xFF, 0xD9]);
        assert_eq!(
            validate_jpeg(&progressive),
            Ok(JpegDimensions {
                width: FRAME_WIDTH,
                height: FRAME_HEIGHT
            })
        );
    }

    #[test]
    fn jpeg_validation_rejects_wrong_dimensions_and_oversized_pixel_budget() {
        // Swapped orientation (landscape 1920x1080) has the exact same pixel count but wrong aspect.
        assert_eq!(
            validate_jpeg(&build_test_jpeg(0xC0, 1920, 1080)),
            Err(JpegValidationError::WrongDimensions)
        );
        assert_eq!(
            validate_jpeg(&build_test_jpeg(0xC0, 1, 1)),
            Err(JpegValidationError::WrongDimensions)
        );
        assert_eq!(
            validate_jpeg(&build_test_jpeg(0xC0, 0, 0)),
            Err(JpegValidationError::WrongDimensions)
        );
        assert_eq!(
            validate_jpeg(&build_test_jpeg(0xC0, FRAME_WIDTH, 0)),
            Err(JpegValidationError::WrongDimensions)
        );

        // Decompression bomb dimensions exceed MAX_FRAME_PIXELS.
        assert_eq!(
            validate_jpeg(&build_test_jpeg(0xC0, 16384, 16384)),
            Err(JpegValidationError::PixelBudgetExceeded)
        );
        assert_eq!(
            validate_jpeg(&build_test_jpeg(0xC2, FRAME_WIDTH + 1, FRAME_HEIGHT)),
            Err(JpegValidationError::PixelBudgetExceeded)
        );
    }

    #[test]
    fn jpeg_validation_rejects_missing_duplicate_and_unsupported_sof() {
        // Missing SOF before SOS.
        let mut missing_sof = vec![0xFF, 0xD8];
        push_jpeg_segment(&mut missing_sof, 0xDA, &sos_payload(1, 0, 63));
        missing_sof.extend_from_slice(&[0x12, 0x34, 0xFF, 0xD9]);
        assert_eq!(
            validate_jpeg(&missing_sof),
            Err(JpegValidationError::MissingSof)
        );

        // Missing SOF before EOI.
        let mut soi_app_eoi = vec![0xFF, 0xD8];
        push_jpeg_segment(&mut soi_app_eoi, 0xE0, b"JFIF\0");
        soi_app_eoi.extend_from_slice(&[0xFF, 0xD9]);
        assert_eq!(
            validate_jpeg(&soi_app_eoi),
            Err(JpegValidationError::MissingSof)
        );

        // Duplicate conflicting SOF before SOS.
        let mut duplicate_sof = vec![0xFF, 0xD8];
        push_jpeg_segment(
            &mut duplicate_sof,
            0xC0,
            &sof_payload(FRAME_WIDTH, FRAME_HEIGHT, 3),
        );
        push_jpeg_segment(&mut duplicate_sof, 0xC0, &sof_payload(16384, 16384, 3));
        push_jpeg_segment(&mut duplicate_sof, 0xDA, &sos_payload(3, 0, 63));
        duplicate_sof.extend_from_slice(&[0x12, 0xFF, 0xD9]);
        assert_eq!(
            validate_jpeg(&duplicate_sof),
            Err(JpegValidationError::DuplicateSof)
        );

        // Duplicate SOF after SOS (multi-frame smuggling attempt).
        let mut sof_after_sos = vec![0xFF, 0xD8];
        push_jpeg_segment(
            &mut sof_after_sos,
            0xC0,
            &sof_payload(FRAME_WIDTH, FRAME_HEIGHT, 1),
        );
        push_jpeg_segment(&mut sof_after_sos, 0xDA, &sos_payload(1, 0, 63));
        sof_after_sos.extend_from_slice(&[0x12, 0x34]);
        push_jpeg_segment(
            &mut sof_after_sos,
            0xC0,
            &sof_payload(FRAME_WIDTH, FRAME_HEIGHT, 1),
        );
        sof_after_sos.extend_from_slice(&[0xFF, 0xD9]);
        assert_eq!(
            validate_jpeg(&sof_after_sos),
            Err(JpegValidationError::DuplicateSof)
        );

        // Unsupported SOF markers (lossless SOF3, arithmetic SOF9, hierarchical DHP).
        for unsupported in [0xC3u8, 0xC9, 0xDE] {
            let mut jpeg = vec![0xFF, 0xD8];
            push_jpeg_segment(
                &mut jpeg,
                unsupported,
                &sof_payload(FRAME_WIDTH, FRAME_HEIGHT, 3),
            );
            jpeg.extend_from_slice(&[0xFF, 0xD9]);
            assert_eq!(
                validate_jpeg(&jpeg),
                Err(JpegValidationError::UnsupportedSof)
            );
        }
    }

    #[test]
    fn jpeg_validation_rejects_truncation_missing_scan_and_invalid_segments() {
        // Legacy magic-byte-only payload and non-JPEG formats are rejected.
        assert!(!is_valid_jpeg(&[0xFF, 0xD8, 0xFF, 0xE0, 0x00]));
        assert_eq!(
            validate_jpeg(&[0x89, 0x50, 0x4E, 0x47]),
            Err(JpegValidationError::MissingSoi)
        );
        assert_eq!(
            validate_jpeg(&[0xFF, 0xD8]),
            Err(JpegValidationError::InvalidLength)
        );
        assert_eq!(validate_jpeg(&[]), Err(JpegValidationError::InvalidLength));

        // Segment declaring length past end of buffer.
        assert_eq!(
            validate_jpeg(&[0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x20, 0x01, 0x02]),
            Err(JpegValidationError::TruncatedSegment)
        );

        // Segment declaring invalid length < 2.
        assert_eq!(
            validate_jpeg(&[0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x01]),
            Err(JpegValidationError::InvalidSegmentLength)
        );

        // DRI with wrong length (must be 4 bytes total -> 2-byte payload).
        let mut bad_dri = vec![0xFF, 0xD8];
        push_jpeg_segment(&mut bad_dri, 0xDD, &[0x00, 0x01, 0x02]);
        assert_eq!(
            validate_jpeg(&bad_dri),
            Err(JpegValidationError::InvalidSegmentLength)
        );

        // SOF followed directly by EOI without any SOS scan.
        let mut no_scan = vec![0xFF, 0xD8];
        push_jpeg_segment(
            &mut no_scan,
            0xC0,
            &sof_payload(FRAME_WIDTH, FRAME_HEIGHT, 3),
        );
        no_scan.extend_from_slice(&[0xFF, 0xD9]);
        assert_eq!(
            validate_jpeg(&no_scan),
            Err(JpegValidationError::MissingScan)
        );

        // Empty scan (SOS immediately followed by EOI).
        let mut empty_scan = vec![0xFF, 0xD8];
        push_jpeg_segment(
            &mut empty_scan,
            0xC0,
            &sof_payload(FRAME_WIDTH, FRAME_HEIGHT, 3),
        );
        push_jpeg_segment(&mut empty_scan, 0xDA, &sos_payload(3, 0, 63));
        empty_scan.extend_from_slice(&[0xFF, 0xD9]);
        assert_eq!(
            validate_jpeg(&empty_scan),
            Err(JpegValidationError::TruncatedScan)
        );

        // Truncated scan / missing EOI.
        let valid = build_test_jpeg(0xC0, FRAME_WIDTH, FRAME_HEIGHT);
        assert_eq!(
            validate_jpeg(&valid[..valid.len() - 2]),
            Err(JpegValidationError::TruncatedScan)
        );
        assert_eq!(
            validate_jpeg(&valid[..valid.len() - 1]),
            Err(JpegValidationError::TruncatedScan)
        );

        // Invalid fill-byte + 0x00 inside scan (FF FF 00 is not valid byte stuffing).
        let mut bad_stuffing = vec![0xFF, 0xD8];
        push_jpeg_segment(
            &mut bad_stuffing,
            0xC0,
            &sof_payload(FRAME_WIDTH, FRAME_HEIGHT, 1),
        );
        push_jpeg_segment(&mut bad_stuffing, 0xDA, &sos_payload(1, 0, 63));
        bad_stuffing.extend_from_slice(&[0x12, 0xFF, 0xFF, 0x00, 0x34, 0xFF, 0xD9]);
        assert_eq!(
            validate_jpeg(&bad_stuffing),
            Err(JpegValidationError::InvalidMarker)
        );

        // Invalid SOS referencing more components than declared in SOF.
        let mut bad_sos = vec![0xFF, 0xD8];
        push_jpeg_segment(
            &mut bad_sos,
            0xC0,
            &sof_payload(FRAME_WIDTH, FRAME_HEIGHT, 1),
        );
        push_jpeg_segment(&mut bad_sos, 0xDA, &sos_payload(3, 0, 63));
        bad_sos.extend_from_slice(&[0x12, 0xFF, 0xD9]);
        assert_eq!(
            validate_jpeg(&bad_sos),
            Err(JpegValidationError::InvalidSos)
        );
    }

    #[test]
    fn jpeg_validation_rejects_polyglot_trailing_bytes_and_oversize_payloads() {
        let valid = build_test_jpeg(0xC0, FRAME_WIDTH, FRAME_HEIGHT);

        // Appended HTML/JS polyglot after EOI.
        let mut html_polyglot = valid.clone();
        html_polyglot.extend_from_slice(b"<html><script>alert(1)</script></html>");
        assert_eq!(
            validate_jpeg(&html_polyglot),
            Err(JpegValidationError::TrailingData)
        );

        // Even a single trailing byte or duplicate EOI after EOI is rejected.
        let mut single_trailing = valid.clone();
        single_trailing.push(0x00);
        assert_eq!(
            validate_jpeg(&single_trailing),
            Err(JpegValidationError::TrailingData)
        );
        let mut double_eoi = valid.clone();
        double_eoi.extend_from_slice(&[0xFF, 0xD9]);
        assert_eq!(
            validate_jpeg(&double_eoi),
            Err(JpegValidationError::TrailingData)
        );

        // Exact MAX_FRAME_BYTES valid JPEG is accepted; MAX_FRAME_BYTES + 1 is rejected.
        let mut at_limit = vec![0xFF, 0xD8];
        push_jpeg_segment(
            &mut at_limit,
            0xC0,
            &sof_payload(FRAME_WIDTH, FRAME_HEIGHT, 1),
        );
        push_jpeg_segment(&mut at_limit, 0xDA, &sos_payload(1, 0, 63));
        let scan_bytes = MAX_FRAME_BYTES - at_limit.len() - 2;
        at_limit.resize(at_limit.len() + scan_bytes, 0x42);
        at_limit.extend_from_slice(&[0xFF, 0xD9]);
        assert_eq!(at_limit.len(), MAX_FRAME_BYTES);
        assert!(is_valid_jpeg(&at_limit));

        let mut over_limit = vec![0xFF, 0xD8];
        push_jpeg_segment(
            &mut over_limit,
            0xC0,
            &sof_payload(FRAME_WIDTH, FRAME_HEIGHT, 1),
        );
        push_jpeg_segment(&mut over_limit, 0xDA, &sos_payload(1, 0, 63));
        let over_scan_bytes = (MAX_FRAME_BYTES + 1) - over_limit.len() - 2;
        over_limit.resize(over_limit.len() + over_scan_bytes, 0x42);
        over_limit.extend_from_slice(&[0xFF, 0xD9]);
        assert_eq!(over_limit.len(), MAX_FRAME_BYTES + 1);
        assert_eq!(
            validate_jpeg(&over_limit),
            Err(JpegValidationError::InvalidLength)
        );
    }

    #[test]
    fn public_index_filtering_hides_future_scheduled_scenes() {
        let mut index = SceneIndex::default();
        upsert_index_entry(
            &mut index,
            SceneIndexEntry {
                date: "2026-12-01".into(),
                locale: "de".into(),
                fortune_id: "murphy-38".into(),
                category: "murphy".into(),
                cow: "kangaroo".into(),
                think: false,
                style_version: "v1".into(),
                asset_prefix: "scenes/v1/de/2026-12-01".into(),
                alt: "Kangaroo in a yellow 4x4 stuck in mud.".into(),
            },
        );
        upsert_index_entry(
            &mut index,
            SceneIndexEntry {
                date: "2026-12-05".into(),
                locale: "pt".into(),
                fortune_id: "brasil-1".into(),
                category: "brasil".into(),
                cow: "default".into(),
                think: true,
                style_version: "v1".into(),
                asset_prefix: "scenes/v1/pt/2026-12-05".into(),
                alt: "Future scheduled scene.".into(),
            },
        );

        let public = filter_public_index(&index, "2026-12-01");
        assert_eq!(public.scenes.len(), 1);
        assert_eq!(public.scenes[0].fortune_id, "murphy-38");

        let studio = unfiltered_studio_index(&index);
        assert_eq!(studio.scenes.len(), 2);
        assert_eq!(studio.scenes[0].date, "2026-12-05");
        assert_eq!(studio.scenes[1].date, "2026-12-01");
    }

    #[test]
    fn create_draft_validation_checks_corpus_and_short_byte_limit() {
        let manifest = sample_manifest();
        let req = CreateDraftRequest {
            locale: "de".into(),
            fortune_id: "murphy-38".into(),
            cow: "kangaroo".into(),
            think: false,
            beats: vec![
                "Beat 1".into(),
                "Beat 2".into(),
                "Beat 3".into(),
                "Beat 4".into(),
            ],
            alt: "Kangaroo drives a yellow 4x4 into deep mud.".into(),
            shake_beat: Some(3),
        };
        let target = validate_create_draft_request(&req, &manifest).unwrap();
        assert_eq!(target.database, "murphy");
        assert_eq!(target.index, 38);

        let murphy_38 = "Allradantrieb bedeutet, daß man mit seinem Wagen erst dort\nsteckenbleibt, wo kein Abschleppwagen mehr hinkommt.";
        assert_eq!(murphy_38.len(), 112);
        assert_eq!(murphy_38.chars().count(), 111);
        assert!(validate_fortune_eligibility(murphy_38).is_ok());
        assert!(validate_fortune_eligibility(&"a".repeat(161)).is_err());
    }

    fn header_value<'a>(reply: &'a Reply, name: &str) -> Option<&'a str> {
        reply
            .headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }

    #[test]
    fn studio_cors_headers_exclude_shared_github_pages_origin() {
        let studio_allowlist = "https://webfortune.app";

        // OPTIONS preflight from shared GitHub Pages origin gets no credentialed CORS headers.
        let mut preflight_untrusted = Reply {
            status: 204,
            headers: vec![("allow", "GET, POST, OPTIONS".to_string())],
            body: String::new(),
        };
        apply_studio_headers(
            &mut preflight_untrusted,
            "OPTIONS",
            Some("https://rodrinac.github.io"),
            studio_allowlist,
            "GET, POST, OPTIONS",
        );
        assert_eq!(
            header_value(&preflight_untrusted, "x-robots-tag"),
            Some("noindex, nofollow")
        );
        assert_eq!(
            header_value(&preflight_untrusted, "access-control-allow-origin"),
            None
        );
        assert_eq!(
            header_value(&preflight_untrusted, "access-control-allow-credentials"),
            None
        );
        assert_eq!(
            header_value(&preflight_untrusted, "access-control-allow-methods"),
            None
        );

        // GET /studio/drafts or frame reads from rodrinac.github.io also emit no CORS headers.
        let mut get_untrusted = json_reply(200, &serde_json::json!({ "drafts": [] }), "no-store");
        apply_studio_headers(
            &mut get_untrusted,
            "GET",
            Some("https://rodrinac.github.io"),
            studio_allowlist,
            "GET, POST, OPTIONS",
        );
        assert_eq!(
            header_value(&get_untrusted, "access-control-allow-origin"),
            None
        );
        assert_eq!(
            header_value(&get_untrusted, "access-control-allow-credentials"),
            None
        );

        // Empty STUDIO_ALLOWED_ORIGINS never matches empty or "null" Origin headers.
        for bad_origin in ["", "null", "NULL", "https://rodrinac.github.io"] {
            let mut reply = json_reply(200, &serde_json::json!({}), "no-store");
            apply_studio_headers(&mut reply, "GET", Some(bad_origin), "", "GET, OPTIONS");
            assert_eq!(header_value(&reply, "access-control-allow-origin"), None);
        }

        // Explicitly configured studio origin still receives credentialed preflight headers.
        let mut preflight_trusted = Reply {
            status: 204,
            headers: vec![("allow", "GET, POST, OPTIONS".to_string())],
            body: String::new(),
        };
        apply_studio_headers(
            &mut preflight_trusted,
            "OPTIONS",
            Some("https://webfortune.app"),
            studio_allowlist,
            "GET, POST, OPTIONS",
        );
        assert_eq!(
            header_value(&preflight_trusted, "access-control-allow-origin"),
            Some("https://webfortune.app")
        );
        assert_eq!(
            header_value(&preflight_trusted, "access-control-allow-credentials"),
            Some("true")
        );
        assert_eq!(
            header_value(&preflight_trusted, "access-control-allow-methods"),
            Some("GET, POST, OPTIONS")
        );
    }

    #[test]
    fn studio_write_guards_enforce_content_type_on_json_and_jpeg_routes() {
        let json_routes = [
            SceneRoute::StudioDraftCreate,
            SceneRoute::StudioBeatsGenerate,
            SceneRoute::StudioPrefill,
            SceneRoute::StudioDraftPublish {
                job_id: "draft-20261201-abcd1234".into(),
            },
        ];

        for route in &json_routes {
            for bad_ct in [
                None,
                Some(""),
                Some("text/plain"),
                Some("text/plain;charset=UTF-8"),
                Some("application/x-www-form-urlencoded"),
                Some("multipart/form-data; boundary=abc"),
                Some("application/jsonl"),
                Some("image/jpeg"),
            ] {
                let err = validate_studio_write(
                    route,
                    Some("same-origin"),
                    Some("https://webfortune.app"),
                    Some("https://webfortune.app"),
                    "https://webfortune.app",
                    bad_ct,
                )
                .expect_err("non-JSON Content-Type must be rejected with 415");
                assert_eq!(err.0.status, 415);
            }

            for good_ct in [
                Some("application/json"),
                Some("application/json; charset=utf-8"),
                Some("Application/JSON;Charset=UTF-8"),
            ] {
                assert!(validate_studio_write(
                    route,
                    Some("same-origin"),
                    Some("https://webfortune.app"),
                    Some("https://webfortune.app"),
                    "https://webfortune.app",
                    good_ct,
                )
                .is_ok());
            }
        }

        // Frame PUT requires image/jpeg and rejects text/plain or image/png with 415.
        let frame_put = SceneRoute::StudioDraftFramePut {
            job_id: "draft-20261201-abcd1234".into(),
            frame: 1,
        };
        for bad_ct in [
            None,
            Some("text/plain"),
            Some("application/json"),
            Some("image/png"),
        ] {
            let err = validate_studio_write(
                &frame_put,
                Some("same-origin"),
                Some("https://webfortune.app"),
                Some("https://webfortune.app"),
                "https://webfortune.app",
                bad_ct,
            )
            .expect_err("non-JPEG Content-Type on frame upload must return 415");
            assert_eq!(err.0.status, 415);
        }
        assert!(validate_studio_write(
            &frame_put,
            Some("same-origin"),
            Some("https://webfortune.app"),
            Some("https://webfortune.app"),
            "https://webfortune.app",
            Some("image/jpeg"),
        )
        .is_ok());

        // DELETE has no body and succeeds without Content-Type when same-origin.
        let delete_route = SceneRoute::StudioDraftDelete {
            job_id: "draft-20261201-abcd1234".into(),
        };
        assert!(validate_studio_write(
            &delete_route,
            Some("same-origin"),
            Some("https://webfortune.app"),
            Some("https://webfortune.app"),
            "https://webfortune.app",
            None,
        )
        .is_ok());
    }

    #[test]
    fn studio_write_guards_reject_cross_site_and_untrusted_origins_on_every_mutation() {
        let all_write_routes: [(SceneRoute, Option<&str>); 6] = [
            (SceneRoute::StudioDraftCreate, Some("application/json")),
            (SceneRoute::StudioPrefill, Some("application/json")),
            (SceneRoute::StudioBeatsGenerate, Some("application/json")),
            (
                SceneRoute::StudioDraftFramePut {
                    job_id: "draft-20261201-abcd1234".into(),
                    frame: 2,
                },
                Some("image/jpeg"),
            ),
            (
                SceneRoute::StudioDraftPublish {
                    job_id: "draft-20261201-abcd1234".into(),
                },
                Some("application/json"),
            ),
            (
                SceneRoute::StudioDraftDelete {
                    job_id: "draft-20261201-abcd1234".into(),
                },
                None,
            ),
        ];

        for (route, valid_ct) in &all_write_routes {
            // Sec-Fetch-Site: cross-site returns 403 even with valid Content-Type or simple text/plain.
            for ct in [*valid_ct, Some("text/plain")] {
                let err = validate_studio_write(
                    route,
                    Some("cross-site"),
                    Some("https://webfortune.app"),
                    Some("https://webfortune.app"),
                    "https://webfortune.app",
                    ct,
                )
                .expect_err("Sec-Fetch-Site: cross-site must return 403");
                assert_eq!(err.0.status, 403);
            }

            for bad_fetch_site in ["none", "", "invalid"] {
                let err = validate_studio_write(
                    route,
                    Some(bad_fetch_site),
                    None,
                    Some("https://webfortune.app"),
                    "https://webfortune.app",
                    *valid_ct,
                )
                .expect_err("disallowed Sec-Fetch-Site must return 403");
                assert_eq!(err.0.status, 403);
            }

            // Untrusted Origin values (including shared rodrinac.github.io) return 403.
            for untrusted_origin in [
                "https://rodrinac.github.io",
                "https://evil.example",
                "http://webfortune.app",
                "null",
                "",
            ] {
                let err = validate_studio_write(
                    route,
                    None,
                    Some(untrusted_origin),
                    Some("https://api.webfortune.app"),
                    "https://webfortune.app",
                    *valid_ct,
                )
                .expect_err("untrusted Origin must return 403");
                assert_eq!(err.0.status, 403);
            }

            // Same-origin `/studio/api/*` on webfortune.app works even with empty allowlist.
            assert!(validate_studio_write(
                route,
                Some("same-origin"),
                Some("https://webfortune.app"),
                Some("https://webfortune.app"),
                "",
                *valid_ct,
            )
            .is_ok());

            // Allowlisted cross-subdomain studio calls (`webfortune.app` -> `api.webfortune.app`) work.
            assert!(validate_studio_write(
                route,
                Some("same-site"),
                Some("https://webfortune.app"),
                Some("https://api.webfortune.app"),
                "https://webfortune.app",
                *valid_ct,
            )
            .is_ok());

            // Service-token / CLI requests without Origin or Sec-Fetch-Site keep working.
            assert!(validate_studio_write(
                route,
                None,
                None,
                Some("https://api.webfortune.app"),
                "",
                *valid_ct,
            )
            .is_ok());
        }

        // Read-only routes are unaffected by studio write guards.
        for read_route in [
            SceneRoute::PublicIndex,
            SceneRoute::StudioScenesIndex,
            SceneRoute::StudioDraftsList,
            SceneRoute::StudioDraftGet {
                job_id: "draft-20261201-abcd1234".into(),
            },
            SceneRoute::StudioDraftFrameGet {
                job_id: "draft-20261201-abcd1234".into(),
                frame: 1,
            },
        ] {
            assert!(validate_studio_write(
                &read_route,
                Some("cross-site"),
                Some("https://rodrinac.github.io"),
                Some("https://api.webfortune.app"),
                "",
                None,
            )
            .is_ok());
        }
    }

    #[test]
    fn content_length_validation_checks_bounds_missing_overflow_and_malformed() {
        for max_bytes in [MAX_STUDIO_JSON_BYTES, MAX_FRAME_BYTES] {
            // Missing Content-Length is allowed for chunked requests.
            assert_eq!(validate_content_length(None, max_bytes), Ok(None));

            // Within limit and exact limit succeed.
            assert_eq!(validate_content_length(Some("0"), max_bytes), Ok(Some(0)));
            assert_eq!(
                validate_content_length(Some(" 128 "), max_bytes),
                Ok(Some(128))
            );
            assert_eq!(
                validate_content_length(Some(&max_bytes.to_string()), max_bytes),
                Ok(Some(max_bytes))
            );

            // Above limit (exact + 1, > u32::MAX, and > u128::MAX) return 413 PayloadTooLarge.
            for oversized in [
                (max_bytes + 1).to_string(),
                "5000000000".to_string(),
                "999999999999999999999999999999999999999".to_string(),
            ] {
                let err = validate_content_length(Some(&oversized), max_bytes)
                    .expect_err("oversized Content-Length must be rejected");
                assert_eq!(err, BodyLimitError::PayloadTooLarge { max_bytes });
                assert_eq!(err.status(), 413);
                let reply = err.into_reply();
                assert_eq!(reply.status, 413);
                assert_eq!(header_value(&reply, "cache-control"), Some("no-store"));
            }

            // Malformed/non-numeric values return 400 InvalidContentLength.
            for invalid in ["", "   ", "abc", "-1", "+10", "10, 10", "12.5", "10px"] {
                let err = validate_content_length(Some(invalid), max_bytes)
                    .expect_err("malformed Content-Length must be rejected");
                assert_eq!(err, BodyLimitError::InvalidContentLength);
                assert_eq!(err.status(), 400);
                assert_eq!(err.into_reply().status, 400);
            }
        }
    }

    #[test]
    fn bounded_chunk_accumulation_enforces_exact_json_and_frame_limits_without_overshoot() {
        for max_bytes in [MAX_STUDIO_JSON_BYTES, MAX_FRAME_BYTES] {
            let chunk_size = 4096;
            assert_eq!(max_bytes % chunk_size, 0);
            let chunk_count = max_bytes / chunk_size;
            let full_chunk = vec![b'a'; chunk_size];

            // Exact limit succeeds across multiple chunks with missing Content-Length.
            let exact = collect_bounded_chunks(
                std::iter::repeat_n(full_chunk.as_slice(), chunk_count),
                None,
                max_bytes,
            )
            .expect("body at exact limit must succeed");
            assert_eq!(exact.len(), max_bytes);

            // Exact limit + 1 byte rejects with 413 and stops pulling further chunks.
            let mut pulled = 0usize;
            let extra_one: &[u8] = b"x";
            let unreached: &[u8] = b"never-read";
            let chunks = std::iter::repeat_n(full_chunk.as_slice(), chunk_count)
                .chain(std::iter::once(extra_one))
                .chain(std::iter::once(unreached))
                .inspect(|_| pulled += 1);
            let err = collect_bounded_chunks(chunks, None, max_bytes)
                .expect_err("body at limit + 1 must be rejected");
            assert_eq!(err, BodyLimitError::PayloadTooLarge { max_bytes });
            assert_eq!(
                pulled,
                chunk_count + 1,
                "must stop immediately on offending chunk without reading remaining stream"
            );

            // Spoofed small Content-Length still enforces the streaming cap.
            let spoofed_err = collect_bounded_chunks(
                std::iter::repeat_n(full_chunk.as_slice(), chunk_count)
                    .chain(std::iter::once(extra_one)),
                Some("16"),
                max_bytes,
            )
            .expect_err("spoofed small Content-Length must not bypass streaming cap");
            assert_eq!(spoofed_err, BodyLimitError::PayloadTooLarge { max_bytes });

            // Oversized Content-Length rejects before reading any chunks.
            let mut read_on_preflight = 0usize;
            let preflight_chunks =
                std::iter::once(full_chunk.as_slice()).inspect(|_| read_on_preflight += 1);
            let preflight_err = collect_bounded_chunks(
                preflight_chunks,
                Some(&(max_bytes + 1).to_string()),
                max_bytes,
            )
            .expect_err("oversized Content-Length must fail before reading body");
            assert_eq!(preflight_err, BodyLimitError::PayloadTooLarge { max_bytes });
            assert_eq!(read_on_preflight, 0);
        }
    }

    #[test]
    fn bounded_body_buffer_caps_capacity_and_prevents_overflow() {
        // Large Content-Length hint does not pre-allocate the full 4 MiB up front.
        let buf = BoundedBodyBuffer::new(MAX_FRAME_BYTES, Some(MAX_FRAME_BYTES));
        assert!(buf.is_empty());
        assert_eq!(buf.max_bytes(), MAX_FRAME_BYTES);
        assert!(buf.capacity() <= INITIAL_BODY_RESERVE_BYTES);

        // Single chunk exceeding limit is rejected without mutating buffer length.
        let mut small = BoundedBodyBuffer::new(16, None);
        small.push_chunk(b"1234567890").unwrap();
        assert_eq!(small.len(), 10);
        assert_eq!(
            small.push_chunk(b"1234567"),
            Err(BodyLimitError::PayloadTooLarge { max_bytes: 16 })
        );
        assert_eq!(small.len(), 10);
        assert!(small.capacity() <= 16);

        // Arithmetic overflow on usize::MAX chunk size is rejected cleanly.
        assert_eq!(
            small.check_additional(usize::MAX),
            Err(BodyLimitError::PayloadTooLarge { max_bytes: 16 })
        );

        // Exact remaining bytes still fit cleanly.
        small.push_chunk(b"abcdef").unwrap();
        assert_eq!(small.into_bytes(), b"1234567890abcdef");
    }

    #[test]
    fn studio_write_policy_assigns_body_limits_and_fits_max_draft_payload() {
        let json_routes = [
            SceneRoute::StudioBeatsGenerate,
            SceneRoute::StudioPrefill,
            SceneRoute::StudioDraftCreate,
            SceneRoute::StudioDraftPublish {
                job_id: "draft-20261201-abcd1234".into(),
            },
        ];
        for route in &json_routes {
            let policy = studio_write_policy(route).expect("write route must have policy");
            assert_eq!(policy.max_body_bytes, Some(MAX_STUDIO_JSON_BYTES));
        }

        let frame_policy = studio_write_policy(&SceneRoute::StudioDraftFramePut {
            job_id: "draft-20261201-abcd1234".into(),
            frame: 1,
        })
        .expect("frame upload route must have policy");
        assert_eq!(frame_policy.max_body_bytes, Some(MAX_FRAME_BYTES));

        let delete_policy = studio_write_policy(&SceneRoute::StudioDraftDelete {
            job_id: "draft-20261201-abcd1234".into(),
        })
        .expect("delete route must have policy");
        assert_eq!(delete_policy.max_body_bytes, None);

        // Largest valid draft payload fits comfortably inside MAX_STUDIO_JSON_BYTES.
        let max_draft = CreateDraftRequest {
            locale: "de".into(),
            fortune_id: "computer-science-9999".into(),
            cow: "stegosaurus".into(),
            think: true,
            beats: vec!["x".repeat(MAX_BEAT_BYTES); usize::from(FRAME_COUNT)],
            alt: "y".repeat(MAX_ALT_BYTES),
            shake_beat: Some(4),
        };
        let serialized = serde_json::to_vec(&max_draft).unwrap();
        assert!(serialized.len() < MAX_STUDIO_JSON_BYTES / 4);
    }

    #[test]
    fn public_index_reply_includes_api_security_headers_and_cache_control() {
        let mut index = SceneIndex::default();
        upsert_index_entry(
            &mut index,
            SceneIndexEntry {
                date: "2026-12-01".into(),
                locale: "de".into(),
                fortune_id: "murphy-38".into(),
                category: "murphy".into(),
                cow: "kangaroo".into(),
                think: false,
                style_version: "v1".into(),
                asset_prefix: "scenes/v1/de/2026-12-01".into(),
                alt: "Published scene.".into(),
            },
        );
        upsert_index_entry(
            &mut index,
            SceneIndexEntry {
                date: "2026-12-05".into(),
                locale: "pt".into(),
                fortune_id: "brasil-1".into(),
                category: "brasil".into(),
                cow: "default".into(),
                think: false,
                style_version: "v1".into(),
                asset_prefix: "scenes/v1/pt/2026-12-05".into(),
                alt: "Future scene.".into(),
            },
        );

        let mut reply = public_index_reply(&index, "2026-12-01");
        assert_eq!(reply.status, 200);
        assert_eq!(
            header_value(&reply, "content-type"),
            Some("application/json; charset=utf-8")
        );
        assert_eq!(
            header_value(&reply, "cache-control"),
            Some(PUBLIC_INDEX_CACHE_CONTROL)
        );
        for &(name, expected) in security::API_SECURITY_HEADERS {
            assert_eq!(header_value(&reply, name), Some(expected), "{name}");
        }

        let parsed: SceneIndex = serde_json::from_str(&reply.body).unwrap();
        assert_eq!(parsed.scenes.len(), 1);
        assert_eq!(parsed.scenes[0].fortune_id, "murphy-38");

        api::apply_cors(
            &mut reply,
            "GET",
            Some("https://webfortune.app"),
            "https://webfortune.app,https://rodrinac.github.io",
        );
        assert_eq!(
            header_value(&reply, "access-control-allow-origin"),
            Some("https://webfortune.app")
        );
        assert_eq!(
            header_value(&reply, "cache-control"),
            Some(PUBLIC_INDEX_CACHE_CONTROL)
        );
        for &(name, expected) in security::API_SECURITY_HEADERS {
            assert_eq!(
                header_value(&reply, name),
                Some(expected),
                "after CORS: {name}"
            );
        }
    }

    #[test]
    fn public_scene_options_reply_includes_api_security_headers_and_cors() {
        let Some(SceneRoute::Options { studio, allow }) =
            parse_route("OPTIONS", "/scenes/index.json")
        else {
            panic!("expected SceneRoute::Options for /scenes/index.json");
        };
        assert!(!studio);
        assert_eq!(allow, "GET, HEAD, OPTIONS");

        let mut reply = options_reply(allow);
        api::apply_cors(
            &mut reply,
            "OPTIONS",
            Some("https://webfortune.app"),
            "https://webfortune.app,https://rodrinac.github.io",
        );

        assert_eq!(reply.status, 204);
        assert!(reply.body.is_empty());
        assert_eq!(header_value(&reply, "allow"), Some("GET, HEAD, OPTIONS"));
        assert_eq!(
            header_value(&reply, "access-control-allow-origin"),
            Some("https://webfortune.app")
        );
        assert_eq!(
            header_value(&reply, "access-control-allow-methods"),
            Some("GET,OPTIONS")
        );
        for &(name, expected) in security::API_SECURITY_HEADERS {
            assert_eq!(header_value(&reply, name), Some(expected), "{name}");
        }

        let mut untrusted = options_reply(allow);
        api::apply_cors(
            &mut untrusted,
            "OPTIONS",
            Some("https://evil.example"),
            "https://webfortune.app,https://rodrinac.github.io",
        );
        assert_eq!(
            header_value(&untrusted, "access-control-allow-origin"),
            None
        );
        for &(name, expected) in security::API_SECURITY_HEADERS {
            assert_eq!(
                header_value(&untrusted, name),
                Some(expected),
                "untrusted origin {name}"
            );
        }
    }

    #[test]
    fn studio_options_reply_includes_api_security_headers_and_cors() {
        let Some(SceneRoute::Options { studio, allow }) = parse_route("OPTIONS", "/studio/drafts")
        else {
            panic!("expected SceneRoute::Options for /studio/drafts");
        };
        assert!(studio);
        assert_eq!(allow, "GET, POST, OPTIONS");

        let mut trusted = options_reply(allow);
        apply_studio_headers(
            &mut trusted,
            "OPTIONS",
            Some("https://webfortune.app"),
            "https://webfortune.app",
            allow,
        );
        assert_eq!(trusted.status, 204);
        assert!(trusted.body.is_empty());
        assert_eq!(header_value(&trusted, "allow"), Some("GET, POST, OPTIONS"));
        assert_eq!(
            header_value(&trusted, "x-robots-tag"),
            Some("noindex, nofollow")
        );
        assert_eq!(
            header_value(&trusted, "access-control-allow-origin"),
            Some("https://webfortune.app")
        );
        assert_eq!(
            header_value(&trusted, "access-control-allow-credentials"),
            Some("true")
        );
        assert_eq!(
            header_value(&trusted, "access-control-allow-methods"),
            Some("GET, POST, OPTIONS")
        );
        for &(name, expected) in security::API_SECURITY_HEADERS {
            assert_eq!(header_value(&trusted, name), Some(expected), "{name}");
        }

        let mut untrusted = options_reply(allow);
        apply_studio_headers(
            &mut untrusted,
            "OPTIONS",
            Some("https://rodrinac.github.io"),
            "https://webfortune.app",
            allow,
        );
        assert_eq!(untrusted.status, 204);
        assert_eq!(
            header_value(&untrusted, "x-robots-tag"),
            Some("noindex, nofollow")
        );
        assert_eq!(
            header_value(&untrusted, "access-control-allow-origin"),
            None
        );
        for &(name, expected) in security::API_SECURITY_HEADERS {
            assert_eq!(
                header_value(&untrusted, name),
                Some(expected),
                "untrusted origin {name}"
            );
        }
    }
}
