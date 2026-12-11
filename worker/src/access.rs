//! Cloudflare Access policy and JWT verification for studio and corpus lockdown.
//!
//! Pure parsing, claim validation, and route-policy logic compile on the host
//! target so `cargo test` exercises them directly. Cryptographic RS256
//! signature verification runs on `wasm32` using the Worker runtime's WebCrypto
//! (`crypto.subtle`) against `https://{team_domain}/cdn-cgi/access/certs`.
#![cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]

use serde::Deserialize;

/// Maximum allowed clock skew (seconds) for `nbf` validation.
const CLOCK_SKEW_SECS: u64 = 60;

/// How long a cached JWKS snapshot remains valid for matching `kid` hits.
pub const JWKS_TTL_SECS: u64 = 300;

/// Minimum interval between JWKS refetches on unknown `kid` misses for the
/// same URL, bounding outbound `/cdn-cgi/access/certs` fetches under forged
/// `kid` traffic while allowing timely recovery after legitimate rotation.
pub const JWKS_MIN_REFRESH_SECS: u64 = 30;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccessConfig {
    pub team_domain: Option<String>,
    pub audience: Option<String>,
    pub lock_corpus_to_studio: bool,
    pub dev_bypass_access: bool,
}

impl AccessConfig {
    /// Whether Cloudflare Access is configured with both team domain and AUD.
    pub fn is_configured(&self) -> bool {
        self.team_domain
            .as_deref()
            .is_some_and(is_valid_team_domain)
            && self
                .audience
                .as_deref()
                .is_some_and(|aud| !aud.trim().is_empty())
    }

    /// Local dev bypass is only permitted when Access is NOT configured, so a
    /// production config with `CF_ACCESS_TEAM_DOMAIN` / `CF_ACCESS_AUD` can
    /// never accidentally bypass authentication.
    pub fn allows_dev_bypass(&self) -> bool {
        self.dev_bypass_access && self.team_domain.is_none() && self.audience.is_none()
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerifiedIdentity {
    pub email: Option<String>,
    pub sub: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AccessError {
    NotConfigured,
    MissingToken,
    MalformedToken,
    UnsupportedAlgorithm,
    InvalidClaims(&'static str),
    KeyNotFound,
    SignatureInvalid,
    CertsUnavailable,
}

impl AccessError {
    pub fn status(&self) -> u16 {
        match self {
            Self::NotConfigured | Self::CertsUnavailable => 503,
            Self::MissingToken
            | Self::MalformedToken
            | Self::UnsupportedAlgorithm
            | Self::InvalidClaims(_)
            | Self::KeyNotFound
            | Self::SignatureInvalid => 401,
        }
    }

    pub fn message(&self) -> &'static str {
        match self {
            Self::NotConfigured => "Cloudflare Access is not configured.\n",
            Self::CertsUnavailable => "Failed to verify Access keys.\n",
            Self::MissingToken => "Cloudflare Access authentication required.\n",
            Self::MalformedToken
            | Self::UnsupportedAlgorithm
            | Self::InvalidClaims(_)
            | Self::KeyNotFound
            | Self::SignatureInvalid => "Invalid Cloudflare Access token.\n",
        }
    }
}

/// Returns true when the given API path must be gated by Cloudflare Access.
///
/// - `/studio` and `/studio/*` always require Access (fail-closed).
/// - `/health`, `/scenes`, `/scenes/*`, and `/og.png` stay public.
/// - Corpus endpoints (`/`, `/categories`, `/cows`, `/locales`) require Access
///   when `lock_corpus_to_studio` is enabled.
///
/// `/og.png` stays public because social crawlers fetch preview cards without
/// cookies or service tokens. The handler still applies the shared per-IP
/// limiter and the tighter cache-miss limiter, and `?fortune=` only paints
/// content the permalink being shared already shows.
pub fn requires_access(path: &str, lock_corpus_to_studio: bool) -> bool {
    if path == "/studio" || path.starts_with("/studio/") {
        return true;
    }
    if path == "/health" || path == "/scenes" || path.starts_with("/scenes/") || path == "/og.png" {
        return false;
    }
    lock_corpus_to_studio
}

/// Validate a Cloudflare Access team domain (e.g. `team.cloudflareaccess.com`).
/// Rejects schemes, paths, ports, userinfo, and invalid hostname labels.
pub fn is_valid_team_domain(domain: &str) -> bool {
    let domain = domain.trim();
    if domain.is_empty() || domain.len() > 253 || !domain.contains('.') {
        return false;
    }
    domain.split('.').all(|label| {
        !label.is_empty()
            && label.len() <= 63
            && !label.starts_with('-')
            && !label.ends_with('-')
            && label
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
    })
}

pub fn certs_url(team_domain: &str) -> Option<String> {
    let domain = team_domain.trim();
    if !is_valid_team_domain(domain) {
        return None;
    }
    Some(format!("https://{domain}/cdn-cgi/access/certs"))
}

/// Extract the Cloudflare Access JWT from `Cf-Access-Jwt-Assertion` or the
/// `CF_Authorization` cookie.
pub fn extract_jwt<'a>(
    header_token: Option<&'a str>,
    cookie_header: Option<&'a str>,
) -> Option<&'a str> {
    if let Some(token) = header_token.map(str::trim).filter(|t| !t.is_empty()) {
        return Some(token);
    }
    let cookies = cookie_header?;
    for part in cookies.split(';') {
        let Some((name, value)) = part.trim().split_once('=') else {
            continue;
        };
        if name.trim() == "CF_Authorization" {
            let token = value.trim();
            if !token.is_empty() {
                return Some(token);
            }
        }
    }
    None
}

#[derive(Debug, Deserialize)]
pub struct JwtHeader {
    pub alg: String,
    pub kid: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
pub enum AudClaim {
    Single(String),
    Multiple(Vec<String>),
}

impl AudClaim {
    pub fn contains(&self, expected: &str) -> bool {
        match self {
            Self::Single(s) => s == expected,
            Self::Multiple(list) => list.iter().any(|item| item == expected),
        }
    }
}

#[derive(Debug, Deserialize)]
pub struct JwtClaims {
    pub aud: AudClaim,
    pub iss: String,
    pub exp: u64,
    #[serde(default)]
    pub nbf: Option<u64>,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default)]
    pub sub: Option<String>,
}

#[derive(Debug)]
pub struct ParsedJwt {
    pub kid: String,
    pub signing_input: Vec<u8>,
    pub signature: Vec<u8>,
    pub claims: JwtClaims,
}

/// Parse a JWT and validate its header (`alg == "RS256"`, non-empty `kid`) and
/// claims (`aud`, `iss`, `exp`, `nbf`). Signature verification happens next.
pub fn parse_and_validate_jwt(
    token: &str,
    team_domain: &str,
    expected_aud: &str,
    now_secs: u64,
) -> std::result::Result<ParsedJwt, AccessError> {
    let mut parts = token.split('.');
    let Some(header_b64) = parts.next() else {
        return Err(AccessError::MalformedToken);
    };
    let Some(payload_b64) = parts.next() else {
        return Err(AccessError::MalformedToken);
    };
    let Some(sig_b64) = parts.next() else {
        return Err(AccessError::MalformedToken);
    };
    if parts.next().is_some()
        || header_b64.is_empty()
        || payload_b64.is_empty()
        || sig_b64.is_empty()
    {
        return Err(AccessError::MalformedToken);
    }

    let header_bytes = base64url_decode(header_b64).ok_or(AccessError::MalformedToken)?;
    let payload_bytes = base64url_decode(payload_b64).ok_or(AccessError::MalformedToken)?;
    let signature = base64url_decode(sig_b64).ok_or(AccessError::MalformedToken)?;

    let header: JwtHeader =
        serde_json::from_slice(&header_bytes).map_err(|_| AccessError::MalformedToken)?;
    if header.alg != "RS256" {
        return Err(AccessError::UnsupportedAlgorithm);
    }
    let Some(kid) = header.kid.filter(|k| !k.trim().is_empty()) else {
        return Err(AccessError::MalformedToken);
    };

    let claims: JwtClaims =
        serde_json::from_slice(&payload_bytes).map_err(|_| AccessError::MalformedToken)?;

    let expected_iss = format!("https://{}", team_domain.trim().trim_end_matches('/'));
    if claims.iss.trim_end_matches('/') != expected_iss {
        return Err(AccessError::InvalidClaims("issuer mismatch"));
    }
    if !claims.aud.contains(expected_aud.trim()) {
        return Err(AccessError::InvalidClaims("audience mismatch"));
    }
    if claims.exp <= now_secs {
        return Err(AccessError::InvalidClaims("token expired"));
    }
    if let Some(nbf) = claims.nbf {
        if nbf > now_secs.saturating_add(CLOCK_SKEW_SECS) {
            return Err(AccessError::InvalidClaims("token not yet valid"));
        }
    }

    let signing_input = format!("{header_b64}.{payload_b64}").into_bytes();
    Ok(ParsedJwt {
        kid,
        signing_input,
        signature,
        claims,
    })
}

/// Strict RFC 4648 base64url decoder (with or without optional `=` padding).
pub fn base64url_decode(input: &str) -> Option<Vec<u8>> {
    let trimmed = input.trim_end_matches('=');
    let pad = input.len() - trimmed.len();
    if pad > 2 || (pad > 0 && !input.len().is_multiple_of(4)) || trimmed.len() % 4 == 1 {
        return None;
    }

    let mut out = Vec::with_capacity((trimmed.len() * 3) / 4);
    let bytes = trimmed.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let remain = bytes.len() - i;
        let a = b64_val(bytes[i])?;
        let b = b64_val(bytes[i + 1])?;
        if remain == 2 {
            if (b & 0x0f) != 0 {
                return None;
            }
            out.push((a << 2) | (b >> 4));
            break;
        }
        let c = b64_val(bytes[i + 2])?;
        if remain == 3 {
            if (c & 0x03) != 0 {
                return None;
            }
            out.push((a << 2) | (b >> 4));
            out.push((b << 4) | (c >> 2));
            break;
        }
        let d = b64_val(bytes[i + 3])?;
        out.push((a << 2) | (b >> 4));
        out.push((b << 4) | (c >> 2));
        out.push((c << 6) | d);
        i += 4;
    }
    Some(out)
}

fn b64_val(byte: u8) -> Option<u8> {
    match byte {
        b'A'..=b'Z' => Some(byte - b'A'),
        b'a'..=b'z' => Some(byte - b'a' + 26),
        b'0'..=b'9' => Some(byte - b'0' + 52),
        b'-' => Some(62),
        b'_' => Some(63),
        _ => None,
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct JwkSet {
    pub keys: Vec<RsaJwk>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, serde::Serialize)]
pub struct RsaJwk {
    pub kty: String,
    pub kid: String,
    #[serde(default)]
    pub alg: Option<String>,
    #[serde(default)]
    pub n: String,
    #[serde(default)]
    pub e: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CachedJwks {
    pub url: String,
    pub fetched_at: u64,
    pub keys: Vec<RsaJwk>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum JwksLookup {
    /// Fresh cache entry for the requested URL contained the matching RSA key.
    Hit(RsaJwk),
    /// Cache is empty, expired, belongs to a different URL, or the minimum
    /// refresh cooldown has elapsed since `fetched_at` so a live fetch is allowed.
    Refetch,
    /// Fresh cache entry for the same URL did not contain `kid` and was fetched
    /// within the minimum refresh cooldown; fail fast with `AccessError::KeyNotFound`.
    CooldownMiss,
}

/// Decide whether a JWKS lookup can be served from cache, may trigger a live
/// refresh, or should fail fast because an unknown `kid` missed within the
/// minimum refresh cooldown.
pub fn lookup_cached_jwk(
    cached: Option<&CachedJwks>,
    url: &str,
    kid: &str,
    now_secs: u64,
    ttl_secs: u64,
    min_refresh_secs: u64,
) -> JwksLookup {
    let Some(entry) = cached else {
        return JwksLookup::Refetch;
    };
    if entry.url != url {
        return JwksLookup::Refetch;
    }
    let age = now_secs.saturating_sub(entry.fetched_at);
    if age >= ttl_secs {
        return JwksLookup::Refetch;
    }
    if let Some(key) = entry
        .keys
        .iter()
        .find(|key| key.kty == "RSA" && key.kid == kid)
    {
        return JwksLookup::Hit(key.clone());
    }
    if age < min_refresh_secs {
        JwksLookup::CooldownMiss
    } else {
        JwksLookup::Refetch
    }
}

#[cfg(target_arch = "wasm32")]
pub mod wasm_verify {
    use std::cell::RefCell;

    use worker::js_sys::{self, Array, Function, Object, Promise, Reflect, Uint8Array};
    use worker::wasm_bindgen::{JsCast, JsValue};
    use worker::wasm_bindgen_futures::JsFuture;
    use worker::{Env, Fetch, Request};

    use super::{
        certs_url, extract_jwt, lookup_cached_jwk, parse_and_validate_jwt, AccessConfig,
        AccessError, CachedJwks, JwkSet, JwksLookup, RsaJwk, VerifiedIdentity,
        JWKS_MIN_REFRESH_SECS, JWKS_TTL_SECS,
    };

    thread_local! {
        static JWKS_CACHE: RefCell<Option<CachedJwks>> = const { RefCell::new(None) };
    }

    pub fn config_from_env(env: &Env) -> AccessConfig {
        let read_opt = |name: &str| {
            env.var(name)
                .ok()
                .map(|v| v.to_string().trim().to_string())
                .filter(|v| !v.is_empty())
        };
        let read_bool = |name: &str| {
            read_opt(name)
                .map(|v| v.eq_ignore_ascii_case("true"))
                .unwrap_or(false)
        };
        AccessConfig {
            team_domain: read_opt("CF_ACCESS_TEAM_DOMAIN"),
            audience: read_opt("CF_ACCESS_AUD"),
            lock_corpus_to_studio: read_bool("LOCK_CORPUS_TO_STUDIO"),
            dev_bypass_access: read_bool("DEV_BYPASS_ACCESS"),
        }
    }

    pub async fn verify_request(
        request: &Request,
        config: &AccessConfig,
    ) -> std::result::Result<VerifiedIdentity, AccessError> {
        if config.allows_dev_bypass() {
            return Ok(VerifiedIdentity {
                email: Some("dev-local@webfortune.invalid".to_string()),
                sub: Some("dev-bypass".to_string()),
            });
        }
        if !config.is_configured() {
            return Err(AccessError::NotConfigured);
        }

        let team_domain = config.team_domain.as_deref().unwrap_or("");
        let audience = config.audience.as_deref().unwrap_or("");
        let header_token = request
            .headers()
            .get("cf-access-jwt-assertion")
            .ok()
            .flatten();
        let cookie_header = request.headers().get("cookie").ok().flatten();
        let token = extract_jwt(header_token.as_deref(), cookie_header.as_deref())
            .ok_or(AccessError::MissingToken)?;

        let now_secs = (js_sys::Date::now() / 1000.0) as u64;
        let parsed = parse_and_validate_jwt(token, team_domain, audience, now_secs)?;

        let url = certs_url(team_domain).ok_or(AccessError::NotConfigured)?;
        let jwk = find_jwk(&url, &parsed.kid, now_secs).await?;

        let valid = verify_rs256_signature(&jwk, &parsed.signing_input, &parsed.signature)
            .await
            .map_err(|_| AccessError::SignatureInvalid)?;
        if !valid {
            return Err(AccessError::SignatureInvalid);
        }

        Ok(VerifiedIdentity {
            email: parsed.claims.email,
            sub: parsed.claims.sub,
        })
    }

    async fn find_jwk(
        url: &str,
        kid: &str,
        now_secs: u64,
    ) -> std::result::Result<RsaJwk, AccessError> {
        let decision = JWKS_CACHE.with_borrow(|slot| {
            lookup_cached_jwk(
                slot.as_ref(),
                url,
                kid,
                now_secs,
                JWKS_TTL_SECS,
                JWKS_MIN_REFRESH_SECS,
            )
        });
        match decision {
            JwksLookup::Hit(key) => return Ok(key),
            JwksLookup::CooldownMiss => return Err(AccessError::KeyNotFound),
            JwksLookup::Refetch => {}
        }

        let keys = fetch_jwks(url).await?;
        let found = keys
            .iter()
            .find(|key| key.kty == "RSA" && key.kid == kid)
            .cloned();
        JWKS_CACHE.set(Some(CachedJwks {
            url: url.to_string(),
            fetched_at: now_secs,
            keys,
        }));
        found.ok_or(AccessError::KeyNotFound)
    }

    async fn fetch_jwks(url: &str) -> std::result::Result<Vec<RsaJwk>, AccessError> {
        let mut response = Fetch::Url(url.parse().map_err(|_| AccessError::NotConfigured)?)
            .send()
            .await
            .map_err(|_| AccessError::CertsUnavailable)?;
        if response.status_code() != 200 {
            return Err(AccessError::CertsUnavailable);
        }
        let body = response
            .text()
            .await
            .map_err(|_| AccessError::CertsUnavailable)?;
        let set: JwkSet = serde_json::from_str(&body).map_err(|_| AccessError::CertsUnavailable)?;
        Ok(set.keys)
    }

    async fn verify_rs256_signature(
        jwk: &RsaJwk,
        signing_input: &[u8],
        signature: &[u8],
    ) -> std::result::Result<bool, JsValue> {
        let global = js_sys::global();
        let crypto = Reflect::get(&global, &JsValue::from_str("crypto"))?;
        let subtle = Reflect::get(&crypto, &JsValue::from_str("subtle"))?;

        let jwk_obj = Object::new();
        Reflect::set(
            &jwk_obj,
            &JsValue::from_str("kty"),
            &JsValue::from_str("RSA"),
        )?;
        Reflect::set(
            &jwk_obj,
            &JsValue::from_str("n"),
            &JsValue::from_str(&jwk.n),
        )?;
        Reflect::set(
            &jwk_obj,
            &JsValue::from_str("e"),
            &JsValue::from_str(&jwk.e),
        )?;
        Reflect::set(
            &jwk_obj,
            &JsValue::from_str("alg"),
            &JsValue::from_str("RS256"),
        )?;
        Reflect::set(
            &jwk_obj,
            &JsValue::from_str("ext"),
            &JsValue::from_bool(false),
        )?;

        let algo = Object::new();
        Reflect::set(
            &algo,
            &JsValue::from_str("name"),
            &JsValue::from_str("RSASSA-PKCS1-v1_5"),
        )?;
        let hash = Object::new();
        Reflect::set(
            &hash,
            &JsValue::from_str("name"),
            &JsValue::from_str("SHA-256"),
        )?;
        Reflect::set(&algo, &JsValue::from_str("hash"), &hash)?;

        let usages = Array::new();
        usages.push(&JsValue::from_str("verify"));

        let import_key_fn: Function =
            Reflect::get(&subtle, &JsValue::from_str("importKey"))?.dyn_into()?;
        let import_args = Array::new();
        import_args.push(&JsValue::from_str("jwk"));
        import_args.push(&jwk_obj);
        import_args.push(&algo);
        import_args.push(&JsValue::from_bool(false));
        import_args.push(&usages);
        let import_promise: Promise = import_key_fn.apply(&subtle, &import_args)?.dyn_into()?;
        let crypto_key = JsFuture::from(import_promise).await?;

        let verify_fn: Function =
            Reflect::get(&subtle, &JsValue::from_str("verify"))?.dyn_into()?;
        let sig_arr = Uint8Array::from(signature);
        let data_arr = Uint8Array::from(signing_input);
        let verify_args = Array::new();
        verify_args.push(&JsValue::from_str("RSASSA-PKCS1-v1_5"));
        verify_args.push(&crypto_key);
        verify_args.push(&sig_arr);
        verify_args.push(&data_arr);
        let verify_promise: Promise = verify_fn.apply(&subtle, &verify_args)?.dyn_into()?;
        let verified = JsFuture::from(verify_promise).await?;
        Ok(verified.as_bool().unwrap_or(false))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn b64url_encode(input: &[u8]) -> String {
        const TABLE: &[u8; 64] =
            b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
        let mut out = String::new();
        let mut i = 0;
        while i < input.len() {
            let b0 = input[i];
            let b1 = if i + 1 < input.len() { input[i + 1] } else { 0 };
            let b2 = if i + 2 < input.len() { input[i + 2] } else { 0 };
            out.push(TABLE[(b0 >> 2) as usize] as char);
            out.push(TABLE[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
            if i + 1 < input.len() {
                out.push(TABLE[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char);
            }
            if i + 2 < input.len() {
                out.push(TABLE[(b2 & 0x3f) as usize] as char);
            }
            i += 3;
        }
        out
    }

    fn make_jwt(header: &str, payload: &str) -> String {
        format!(
            "{}.{}.{}",
            b64url_encode(header.as_bytes()),
            b64url_encode(payload.as_bytes()),
            b64url_encode(b"fakesig")
        )
    }

    #[test]
    fn requires_access_enforces_studio_and_optional_corpus_lockdown() {
        assert!(requires_access("/studio", false));
        assert!(requires_access("/studio/drafts", false));
        assert!(!requires_access("/health", true));
        assert!(!requires_access("/scenes/index.json", true));
        assert!(!requires_access(
            "/scenes/v1/de/2026-12-01/manifest.json",
            true
        ));

        assert!(!requires_access("/", false));
        assert!(!requires_access("/categories", false));
        assert!(!requires_access("/og.png", false));

        assert!(requires_access("/", true));
        assert!(requires_access("/categories", true));
        assert!(requires_access("/cows", true));
        assert!(requires_access("/locales", true));
        // Preview cards are fetched by crawlers that cannot present an Access
        // token, so the corpus lock must not cover them.
        assert!(!requires_access("/og.png", true));
    }

    #[test]
    fn dev_bypass_never_overrides_configured_access() {
        let bypass_only = AccessConfig {
            team_domain: None,
            audience: None,
            lock_corpus_to_studio: false,
            dev_bypass_access: true,
        };
        assert!(bypass_only.allows_dev_bypass());

        let configured = AccessConfig {
            team_domain: Some("team.cloudflareaccess.com".into()),
            audience: Some("aud-123".into()),
            lock_corpus_to_studio: true,
            dev_bypass_access: true,
        };
        assert!(configured.is_configured());
        assert!(!configured.allows_dev_bypass());
    }

    #[test]
    fn team_domain_validation_rejects_urls_and_traversal() {
        assert!(is_valid_team_domain("myteam.cloudflareaccess.com"));
        assert!(!is_valid_team_domain("https://myteam.cloudflareaccess.com"));
        assert!(!is_valid_team_domain("myteam.cloudflareaccess.com/path"));
        assert!(!is_valid_team_domain("myteam.cloudflareaccess.com:443"));
        assert!(!is_valid_team_domain("localhost"));
        assert!(!is_valid_team_domain(""));
        assert_eq!(
            certs_url("myteam.cloudflareaccess.com").as_deref(),
            Some("https://myteam.cloudflareaccess.com/cdn-cgi/access/certs")
        );
    }

    #[test]
    fn extract_jwt_prefers_header_and_falls_back_to_cookie() {
        assert_eq!(
            extract_jwt(Some("hdr.tok.sig"), Some("CF_Authorization=ck.tok.sig")),
            Some("hdr.tok.sig")
        );
        assert_eq!(
            extract_jwt(None, Some("other=1; CF_Authorization=ck.tok.sig; foo=bar")),
            Some("ck.tok.sig")
        );
        assert_eq!(extract_jwt(Some("   "), Some("other=1")), None);
    }

    #[test]
    fn jwt_validation_accepts_valid_rs256_and_rejects_bad_claims_or_alg() {
        let valid = make_jwt(
            r#"{"alg":"RS256","kid":"key-1"}"#,
            r#"{"aud":["aud-abc"],"iss":"https://team.cloudflareaccess.com","exp":2000,"nbf":1000,"email":"owner@example.com"}"#,
        );
        let parsed =
            parse_and_validate_jwt(&valid, "team.cloudflareaccess.com", "aud-abc", 1500).unwrap();
        assert_eq!(parsed.kid, "key-1");
        assert_eq!(parsed.claims.email.as_deref(), Some("owner@example.com"));

        // Algorithm confusion rejected
        let alg_none = make_jwt(
            r#"{"alg":"none","kid":"key-1"}"#,
            r#"{"aud":["aud-abc"],"iss":"https://team.cloudflareaccess.com","exp":2000}"#,
        );
        assert_eq!(
            parse_and_validate_jwt(&alg_none, "team.cloudflareaccess.com", "aud-abc", 1500)
                .unwrap_err(),
            AccessError::UnsupportedAlgorithm
        );

        // Wrong audience rejected
        assert_eq!(
            parse_and_validate_jwt(&valid, "team.cloudflareaccess.com", "wrong-aud", 1500)
                .unwrap_err(),
            AccessError::InvalidClaims("audience mismatch")
        );

        // Wrong issuer rejected
        assert_eq!(
            parse_and_validate_jwt(&valid, "other.cloudflareaccess.com", "aud-abc", 1500)
                .unwrap_err(),
            AccessError::InvalidClaims("issuer mismatch")
        );

        // Expired token rejected
        assert_eq!(
            parse_and_validate_jwt(&valid, "team.cloudflareaccess.com", "aud-abc", 2000)
                .unwrap_err(),
            AccessError::InvalidClaims("token expired")
        );

        // Future nbf beyond skew rejected
        assert_eq!(
            parse_and_validate_jwt(&valid, "team.cloudflareaccess.com", "aud-abc", 900)
                .unwrap_err(),
            AccessError::InvalidClaims("token not yet valid")
        );
    }

    fn sample_rsa_jwk(kid: &str) -> RsaJwk {
        RsaJwk {
            kty: "RSA".to_string(),
            kid: kid.to_string(),
            alg: Some("RS256".to_string()),
            n: "modulus".to_string(),
            e: "AQAB".to_string(),
        }
    }

    #[test]
    fn jwks_cache_policy_hits_and_throttles_unknown_kid_misses() {
        let url = "https://team.cloudflareaccess.com/cdn-cgi/access/certs";
        let rsa_key = sample_rsa_jwk("key-1");
        let ec_key = RsaJwk {
            kty: "EC".to_string(),
            kid: "ec-only".to_string(),
            alg: None,
            n: String::new(),
            e: String::new(),
        };
        let cached = CachedJwks {
            url: url.to_string(),
            fetched_at: 1_000,
            keys: vec![rsa_key.clone(), ec_key],
        };

        // Empty cache allows fetch.
        assert_eq!(
            lookup_cached_jwk(
                None,
                url,
                "key-1",
                1_000,
                JWKS_TTL_SECS,
                JWKS_MIN_REFRESH_SECS
            ),
            JwksLookup::Refetch
        );

        // Matching RSA kid within TTL hits both inside and after cooldown.
        assert_eq!(
            lookup_cached_jwk(
                Some(&cached),
                url,
                "key-1",
                1_005,
                JWKS_TTL_SECS,
                JWKS_MIN_REFRESH_SECS
            ),
            JwksLookup::Hit(rsa_key.clone())
        );
        assert_eq!(
            lookup_cached_jwk(
                Some(&cached),
                url,
                "key-1",
                1_000 + JWKS_TTL_SECS - 1,
                JWKS_TTL_SECS,
                JWKS_MIN_REFRESH_SECS
            ),
            JwksLookup::Hit(rsa_key)
        );

        // Non-RSA key does not hit.
        assert_eq!(
            lookup_cached_jwk(
                Some(&cached),
                url,
                "ec-only",
                1_005,
                JWKS_TTL_SECS,
                JWKS_MIN_REFRESH_SECS
            ),
            JwksLookup::CooldownMiss
        );
        assert_eq!(
            lookup_cached_jwk(
                Some(&cached),
                url,
                "ec-only",
                1_000 + JWKS_MIN_REFRESH_SECS,
                JWKS_TTL_SECS,
                JWKS_MIN_REFRESH_SECS
            ),
            JwksLookup::Refetch
        );

        // Unknown kid within cooldown (including backward clock) fails fast.
        for now_secs in [995, 1_000, 1_000 + JWKS_MIN_REFRESH_SECS - 1] {
            assert_eq!(
                lookup_cached_jwk(
                    Some(&cached),
                    url,
                    "unknown-kid",
                    now_secs,
                    JWKS_TTL_SECS,
                    JWKS_MIN_REFRESH_SECS
                ),
                JwksLookup::CooldownMiss
            );
        }

        // Unknown kid once cooldown has elapsed allows refetch.
        for now_secs in [1_000 + JWKS_MIN_REFRESH_SECS, 1_000 + JWKS_TTL_SECS - 1] {
            assert_eq!(
                lookup_cached_jwk(
                    Some(&cached),
                    url,
                    "unknown-kid",
                    now_secs,
                    JWKS_TTL_SECS,
                    JWKS_MIN_REFRESH_SECS
                ),
                JwksLookup::Refetch
            );
        }

        // TTL expiration triggers refetch even for a matching RSA kid.
        assert_eq!(
            lookup_cached_jwk(
                Some(&cached),
                url,
                "key-1",
                1_000 + JWKS_TTL_SECS,
                JWKS_TTL_SECS,
                JWKS_MIN_REFRESH_SECS
            ),
            JwksLookup::Refetch
        );

        // Different URL always triggers refetch even within cooldown.
        assert_eq!(
            lookup_cached_jwk(
                Some(&cached),
                "https://other.cloudflareaccess.com/cdn-cgi/access/certs",
                "key-1",
                1_005,
                JWKS_TTL_SECS,
                JWKS_MIN_REFRESH_SECS
            ),
            JwksLookup::Refetch
        );
    }
}
