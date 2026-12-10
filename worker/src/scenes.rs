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
pub const MAX_BEAT_BYTES: usize = 400;
pub const MAX_ALT_BYTES: usize = 240;

pub const INDEX_KEY: &str = "scenes/v1/index.json";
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

/// Validates JPEG magic bytes (`FF D8 FF`) and size bounds (1 byte ..= 4 MiB).
pub fn is_valid_jpeg(bytes: &[u8]) -> bool {
    bytes.len() >= 4
        && bytes.len() <= MAX_FRAME_BYTES
        && bytes[0] == 0xFF
        && bytes[1] == 0xD8
        && bytes[2] == 0xFF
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
pub struct StudioWritePolicy {
    pub allow_methods: &'static str,
    pub expected_content_type: Option<&'static str>,
}

pub fn studio_write_policy(route: &SceneRoute) -> Option<StudioWritePolicy> {
    match route {
        SceneRoute::StudioBeatsGenerate | SceneRoute::StudioPrefill => Some(StudioWritePolicy {
            allow_methods: "POST, OPTIONS",
            expected_content_type: Some("application/json"),
        }),
        SceneRoute::StudioDraftCreate => Some(StudioWritePolicy {
            allow_methods: "GET, POST, OPTIONS",
            expected_content_type: Some("application/json"),
        }),
        SceneRoute::StudioDraftPublish { .. } => Some(StudioWritePolicy {
            allow_methods: "POST, OPTIONS",
            expected_content_type: Some("application/json"),
        }),
        SceneRoute::StudioDraftFramePut { .. } => Some(StudioWritePolicy {
            allow_methods: "GET, PUT, OPTIONS",
            expected_content_type: Some("image/jpeg"),
        }),
        SceneRoute::StudioDraftDelete { .. } => Some(StudioWritePolicy {
            allow_methods: "GET, DELETE, OPTIONS",
            expected_content_type: None,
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

    #[test]
    fn jpeg_validation_enforces_magic_bytes_and_size_limit() {
        assert!(is_valid_jpeg(&[0xFF, 0xD8, 0xFF, 0xE0, 0x00]));
        assert!(!is_valid_jpeg(&[0x89, 0x50, 0x4E, 0x47])); // PNG
        assert!(!is_valid_jpeg(&[0xFF, 0xD8]));
        assert!(!is_valid_jpeg(&vec![0xFF; MAX_FRAME_BYTES + 1]));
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
}
