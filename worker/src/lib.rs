pub mod access;
pub mod api;
pub mod beats;
mod card;
mod cowsay;
mod preview;
pub mod scenes;
mod security;

#[cfg(target_arch = "wasm32")]
mod runtime {
    use std::cell::RefCell;
    use std::collections::HashMap;
    use std::rc::Rc;

    use serde_json::Value;
    use worker::js_sys::{Reflect, Uint8Array};
    use worker::wasm_bindgen::{JsCast, JsValue};
    use worker::wasm_bindgen_futures::JsFuture;
    use worker::{
        event, js_sys, web_sys, Bucket, Cache, Context, Env, Error, Fetch, Fetcher, HttpMetadata,
        Request, Response, ResponseBody, Result,
    };

    use crate::access::{self, wasm_verify};
    use crate::api::{self, Action, Manifest, OgImage, Reply};
    use crate::beats::{
        self, BeatSheetApiResponse, BeatSheetResult, GenerateBeatsRequest, PrefillApiResponse,
        PrefillRequest, ValidatedBeatsTarget, DEFAULT_BEATS_MODEL,
    };
    use crate::scenes::{
        self, CreateDraftRequest, DraftMeta, PublishDraftRequest, SceneIndex, SceneRoute,
    };
    use crate::{card, preview, security};

    const BEATS_CACHE_MAX_ENTRIES: usize = 64;
    const PAGE_SCRIPT_HASHES_MAX_ENTRIES: usize = 32;

    // Assets are immutable per deployment, so each isolate parses them once.
    thread_local! {
        static MANIFEST: RefCell<Option<Rc<Manifest>>> = const { RefCell::new(None) };
        static DATABASES: RefCell<HashMap<String, Rc<Vec<String>>>> = RefCell::new(HashMap::new());
        static BEATS_CACHE: RefCell<HashMap<String, BeatSheetResult>> = RefCell::new(HashMap::new());
        static PAGE_SCRIPT_HASHES: RefCell<HashMap<String, Rc<Vec<String>>>> = RefCell::new(HashMap::new());
    }

    async fn asset(assets: &Fetcher, path: &str) -> Option<String> {
        let mut response = assets
            .fetch(format!("https://assets.invalid/{path}"), None)
            .await
            .ok()?;
        if response.status_code() != 200 {
            return None;
        }
        response.text().await.ok()
    }

    async fn manifest(assets: &Fetcher) -> Option<Rc<Manifest>> {
        if let Some(manifest) = MANIFEST.with_borrow(Clone::clone) {
            return Some(manifest);
        }
        let manifest: Rc<Manifest> =
            Rc::new(serde_json::from_str(&asset(assets, "manifest.json").await?).ok()?);
        MANIFEST.set(Some(manifest.clone()));
        Some(manifest)
    }

    async fn database(assets: &Fetcher, locale: &str, name: &str) -> Option<Rc<Vec<String>>> {
        let key = format!("fortunes/{locale}/{name}.json");
        if let Some(fortunes) = DATABASES.with_borrow(|databases| databases.get(&key).cloned()) {
            return Some(fortunes);
        }
        let fortunes: Rc<Vec<String>> =
            Rc::new(serde_json::from_str(&asset(assets, &key).await?).ok()?);
        DATABASES.with_borrow_mut(|databases| databases.insert(key, fortunes.clone()));
        Some(fortunes)
    }

    async fn fortune_reply(
        assets: &Fetcher,
        locale: &str,
        name: &str,
        index: usize,
        json: bool,
    ) -> Reply {
        match database(assets, locale, name)
            .await
            .and_then(|fortunes| fortunes.get(index).cloned())
        {
            Some(fortune) if json => api::fortune_json(locale, name, index, &fortune),
            Some(fortune) => api::with_fortune_id(api::text(200, fortune), name, index),
            None => api::text(503, "Failed to load fortune.\n"),
        }
    }

    async fn resolve(assets: &Fetcher, action: Action) -> Reply {
        match action {
            Action::Reply(reply) => reply,
            Action::Cow { name, think } => match asset(assets, &format!("cows/{name}.txt")).await {
                // Assets keep the `$thoughts` slot. `/cows/{name}` draws `\`;
                // `?think=true` draws `o`.
                Some(art) => {
                    let thoughts = if think { "o" } else { "\\" };
                    api::text(200, crate::cowsay::with_thoughts(&art, thoughts))
                }
                None => api::text(503, "Failed to load cows.\n"),
            },
            Action::Fortune {
                locale,
                database: name,
                index,
            } => fortune_reply(assets, &locale, &name, index, false).await,
            Action::FortuneJson {
                locale,
                database: name,
                index,
            } => fortune_reply(assets, &locale, &name, index, true).await,
            Action::FortuneCowsay {
                locale,
                database: name,
                index,
                cow,
            } => fortune_cow_reply(assets, &locale, &name, index, &cow, false).await,
            Action::FortuneCowthink {
                locale,
                database: name,
                index,
                cow,
            } => fortune_cow_reply(assets, &locale, &name, index, &cow, true).await,
            // Preview images are rendered before resolve; this keeps the match
            // exhaustive if a caller forwards the action.
            Action::OgImage(_) => api::text(500, "Failed to render preview.\n"),
        }
    }

    // Fail closed: missing identity or limiter errors must not bypass the quota.
    async fn within_rate_limit(env: &Env, request: &Request, binding: &str) -> bool {
        let Ok(limiter) = env.rate_limiter(binding) else {
            return false;
        };
        let Some(client) = request
            .headers()
            .get("cf-connecting-ip")
            .ok()
            .flatten()
            .filter(|ip| !ip.is_empty())
        else {
            return false;
        };
        limiter
            .limit(client)
            .await
            .is_ok_and(|outcome| outcome.success)
    }

    /// UTC calendar day `YYYY-MM-DD`. `toISOString` is UTC, so the day changes
    /// at 00:00 UTC rather than in the visitor's local timezone.
    fn utc_calendar_date() -> String {
        let iso = js_sys::Date::new_0()
            .to_iso_string()
            .as_string()
            .unwrap_or_default();
        iso.get(..10).unwrap_or("").to_string()
    }

    fn utc_iso_timestamp() -> String {
        js_sys::Date::new_0()
            .to_iso_string()
            .as_string()
            .unwrap_or_default()
    }

    fn generate_job_id(today: &str) -> String {
        let date_compact: String = today.chars().filter(|c| c.is_ascii_digit()).collect();
        let rand_a = (js_sys::Math::random() * 4_294_967_296.0) as u32;
        let rand_b = (js_sys::Math::random() * 65_536.0) as u32;
        format!("draft-{date_compact}-{rand_a:08x}{rand_b:04x}")
    }

    fn url_origin(url: &worker::Url) -> Option<String> {
        let scheme = url.scheme();
        if scheme != "http" && scheme != "https" {
            return None;
        }
        let host = url.host_str()?;
        match url.port() {
            Some(port) => Some(format!("{scheme}://{host}:{port}")),
            None => Some(format!("{scheme}://{host}")),
        }
    }

    fn studio_allowed_origins(env: &Env) -> String {
        env.var("STUDIO_ALLOWED_ORIGINS")
            .map(|origins| origins.to_string())
            .unwrap_or_default()
    }

    fn apply_studio_proxy_headers(
        mut response: Response,
        via_studio_proxy: bool,
    ) -> Result<Response> {
        if via_studio_proxy {
            response.headers_mut().set("cache-control", "no-store")?;
            response
                .headers_mut()
                .set("x-robots-tag", "noindex, nofollow")?;
        }
        Ok(response)
    }

    #[event(fetch)]
    async fn fetch(mut request: Request, env: Env, _context: Context) -> Result<Response> {
        let url = request.url()?;
        // webfortune.app serves same-origin `/studio/api/*` directly through
        // the Worker API (behind Cloudflare Access) so the private studio never
        // needs cross-origin cookies or CORS preflights. Every other site path
        // goes through `proxy_site` to GitHub Pages.
        let (path, via_studio_proxy) = if preview::is_pages_host(url.host_str().unwrap_or("")) {
            if let Some(inner_path) = preview::strip_studio_api_prefix(url.path()) {
                (inner_path, true)
            } else {
                return proxy_site(request, url, &env).await;
            }
        } else {
            (url.path().to_string(), false)
        };

        let method = request.method().to_string();

        // Handle scene/studio OPTIONS preflight before auth and rate limits.
        if let Some(SceneRoute::Options { studio, allow }) = scenes::parse_route(&method, &path) {
            let reply = scenes::options_reply(allow);
            let response = if studio || via_studio_proxy {
                studio_text_response(reply, &request, &env, &method, allow)?
            } else {
                text_response(reply, &request, &env, &method)?
            };
            return apply_studio_proxy_headers(response, via_studio_proxy);
        }

        // Enforce per-IP rate limiting before Cloudflare Access JWT verification
        // so unauthenticated auth floods cannot trigger unbounded JWT parsing,
        // WebCrypto verification, or JWKS fetches.
        let is_studio = via_studio_proxy || path == "/studio" || path.starts_with("/studio/");
        if method != "OPTIONS" && !within_rate_limit(&env, &request, "RATE_LIMITER").await {
            let response = if is_studio {
                studio_text_response(
                    scenes::studio_error(429, "Too many requests."),
                    &request,
                    &env,
                    &method,
                    "GET, POST, PUT, DELETE, OPTIONS",
                )?
            } else {
                text_response(
                    api::text(429, "Too many requests.\n"),
                    &request,
                    &env,
                    &method,
                )?
            };
            return apply_studio_proxy_headers(response, via_studio_proxy);
        }

        // Enforce Cloudflare Access on /studio/* (always), on every
        // webfortune.app/studio/api/* request (always), and on corpus routes
        // when LOCK_CORPUS_TO_STUDIO=true. `/og.png` stays public so social
        // crawlers can fetch preview cards.
        let access_config = wasm_verify::config_from_env(&env);
        if method != "OPTIONS"
            && (via_studio_proxy
                || access::requires_access(&path, access_config.lock_corpus_to_studio))
        {
            if let Err(err) = wasm_verify::verify_request(&request, &access_config).await {
                let response = if is_studio {
                    studio_text_response(
                        scenes::studio_error(err.status(), err.message().trim()),
                        &request,
                        &env,
                        &method,
                        "GET, POST, PUT, DELETE, OPTIONS",
                    )?
                } else {
                    text_response(
                        api::text(err.status(), err.message()),
                        &request,
                        &env,
                        &method,
                    )?
                };
                return apply_studio_proxy_headers(response, via_studio_proxy);
            }
        }

        // Dispatch /scenes/* and /studio/* routes.
        if let Some(scene_route) = scenes::parse_route(&method, &path) {
            let request_origin = url_origin(&url);
            let response = handle_scene_route(
                scene_route,
                &mut request,
                &env,
                &method,
                request_origin.as_deref(),
            )
            .await?;
            return apply_studio_proxy_headers(response, via_studio_proxy);
        }

        let assets = env.assets("ASSETS")?;
        let reply = match manifest(&assets).await {
            Some(manifest) => {
                let today = utc_calendar_date();
                // A daily request draws from the UTC date inside `handle_at`.
                // `Math.random` would make two calls on the same day disagree.
                let random = if api::requests_daily_fortune(&path, url.query()) {
                    0.0
                } else {
                    js_sys::Math::random()
                };
                let action = api::handle_at(&method, &path, url.query(), &manifest, random, &today);
                match action {
                    Action::OgImage(image) => {
                        let response =
                            og_png_response(image, &assets, &request, &env, &method).await?;
                        return apply_studio_proxy_headers(response, via_studio_proxy);
                    }
                    other => resolve(&assets, other).await,
                }
            }
            None => api::text(503, "Fortune service unavailable.\n"),
        };

        let response = text_response(reply, &request, &env, &method)?;
        apply_studio_proxy_headers(response, via_studio_proxy)
    }

    async fn handle_scene_route(
        route: SceneRoute,
        request: &mut Request,
        env: &Env,
        method: &str,
        request_origin: Option<&str>,
    ) -> Result<Response> {
        let studio_origins = studio_allowed_origins(env);
        let sec_fetch_site = request.headers().get("sec-fetch-site")?;
        let origin = request.headers().get("origin")?;
        let content_type = request.headers().get("content-type")?;
        if let Err((reply, allow)) = scenes::validate_studio_write(
            &route,
            sec_fetch_site.as_deref(),
            origin.as_deref(),
            request_origin,
            &studio_origins,
            content_type.as_deref(),
        ) {
            return studio_text_response(reply, request, env, method, allow);
        }
        if let Some(policy) = scenes::studio_write_policy(&route) {
            if let Some(max_bytes) = policy.max_body_bytes {
                let content_length = request.headers().get("content-length")?;
                if let Err(err) =
                    scenes::validate_content_length(content_length.as_deref(), max_bytes)
                {
                    return studio_text_response(
                        err.into_reply(),
                        request,
                        env,
                        method,
                        policy.allow_methods,
                    );
                }
            }
        }

        let today = utc_calendar_date();
        match route {
            SceneRoute::PublicIndex => public_index_response(request, env, method, &today).await,
            SceneRoute::PublicManifest { locale, date } => {
                public_manifest_response(&locale, &date, &today, request, env, method).await
            }
            SceneRoute::PublicFrame {
                locale,
                date,
                frame,
            } => public_frame_response(&locale, &date, frame, &today, request, env, method).await,
            SceneRoute::StudioBeatsGenerate => studio_beats_generate(request, env, method).await,
            SceneRoute::StudioPrefill => studio_prefill(request, env, method, &today).await,
            SceneRoute::StudioScenesIndex => studio_scenes_index(request, env, method).await,
            SceneRoute::StudioDraftsList => studio_drafts_list(request, env, method).await,
            SceneRoute::StudioDraftCreate => {
                studio_draft_create(request, env, method, &today).await
            }
            SceneRoute::StudioDraftGet { job_id } => {
                studio_draft_get(&job_id, request, env, method).await
            }
            SceneRoute::StudioDraftDelete { job_id } => {
                studio_draft_delete(&job_id, request, env, method).await
            }
            SceneRoute::StudioDraftFrameGet { job_id, frame } => {
                studio_draft_frame_get(&job_id, frame, request, env, method).await
            }
            SceneRoute::StudioDraftFramePut { job_id, frame } => {
                studio_draft_frame_put(&job_id, frame, request, env, method).await
            }
            SceneRoute::StudioDraftPublish { job_id } => {
                studio_draft_publish(&job_id, request, env, method).await
            }
            SceneRoute::MethodNotAllowed { studio, allow } => {
                let mut reply = if studio {
                    scenes::studio_error(405, "Method not allowed.")
                } else {
                    api::text(405, "Method not allowed.\n")
                };
                reply.headers.push(("allow", allow.to_string()));
                if studio {
                    studio_text_response(reply, request, env, method, allow)
                } else {
                    text_response(reply, request, env, method)
                }
            }
            SceneRoute::NotFound { studio } => {
                if studio {
                    studio_text_response(
                        scenes::studio_error(404, "Not found."),
                        request,
                        env,
                        method,
                        "GET, POST, PUT, DELETE, OPTIONS",
                    )
                } else {
                    text_response(api::text(404, "Not found.\n"), request, env, method)
                }
            }
            SceneRoute::Options { studio, allow } => {
                let reply = scenes::options_reply(allow);
                if studio {
                    studio_text_response(reply, request, env, method, allow)
                } else {
                    text_response(reply, request, env, method)
                }
            }
        }
    }

    async fn read_r2_json<T: serde::de::DeserializeOwned>(bucket: &Bucket, key: &str) -> Option<T> {
        let obj = bucket.get(key).execute().await.ok()??;
        let text = obj.body()?.text().await.ok()?;
        serde_json::from_str(&text).ok()
    }

    async fn read_r2_bytes(bucket: &Bucket, key: &str) -> Option<Vec<u8>> {
        let obj = bucket.get(key).execute().await.ok()??;
        obj.body()?.bytes().await.ok()
    }

    async fn write_r2_json<T: serde::Serialize>(
        bucket: &Bucket,
        key: &str,
        value: &T,
        cache_control: &str,
    ) -> std::result::Result<(), &'static str> {
        let json = serde_json::to_string(value).map_err(|_| "Failed to serialize JSON.")?;
        let metadata = HttpMetadata {
            content_type: Some("application/json; charset=utf-8".to_string()),
            cache_control: Some(cache_control.to_string()),
            ..Default::default()
        };
        bucket
            .put(key, json)
            .http_metadata(metadata)
            .execute()
            .await
            .map_err(|_| "Failed to write R2 object.")?;
        Ok(())
    }

    async fn write_r2_jpeg(
        bucket: &Bucket,
        key: &str,
        bytes: Vec<u8>,
        cache_control: &str,
    ) -> std::result::Result<(), &'static str> {
        let metadata = HttpMetadata {
            content_type: Some("image/jpeg".to_string()),
            cache_control: Some(cache_control.to_string()),
            ..Default::default()
        };
        bucket
            .put(key, bytes)
            .http_metadata(metadata)
            .execute()
            .await
            .map_err(|_| "Failed to write R2 JPEG.")?;
        Ok(())
    }

    async fn cached_public_scene_response(
        cache: &Cache,
        cache_key: &str,
        request: &Request,
        env: &Env,
        method: &str,
    ) -> Result<Option<Response>> {
        let Some(mut cached) = cache.get(cache_key, true).await? else {
            return Ok(None);
        };
        let headers = cached.headers().clone();
        *cached.headers_mut() = headers;
        apply_api_security_headers(&mut cached)?;
        apply_cors_headers(&mut cached, request, env, method)?;
        Ok(Some(maybe_head(cached, method == "HEAD")?))
    }

    async fn finish_public_scene_response(
        cache: &Cache,
        cache_key: &str,
        mut response: Response,
        request: &Request,
        env: &Env,
        method: &str,
    ) -> Result<Response> {
        apply_api_security_headers(&mut response)?;
        let cached = response.cloned()?;
        let _ = cache.put(cache_key, cached).await;
        apply_cors_headers(&mut response, request, env, method)?;
        maybe_head(response, method == "HEAD")
    }

    async fn public_index_response(
        request: &Request,
        env: &Env,
        method: &str,
        today: &str,
    ) -> Result<Response> {
        let Ok(bucket) = env.bucket("SCENES") else {
            return text_response(
                scenes::json_reply(200, &SceneIndex::default(), "public, max-age=60"),
                request,
                env,
                method,
            );
        };

        let cache = Cache::default();
        let cache_key = scenes::index_cache_key();
        if let Some(response) =
            cached_public_scene_response(&cache, cache_key, request, env, method).await?
        {
            return Ok(response);
        }

        let stored: SceneIndex = read_r2_json(&bucket, scenes::INDEX_KEY)
            .await
            .unwrap_or_default();
        let reply = scenes::public_index_reply(&stored, today);
        let mut response = Response::ok(reply.body)?.with_status(reply.status);
        for (name, value) in reply.headers {
            response.headers_mut().set(name, &value)?;
        }
        finish_public_scene_response(&cache, cache_key, response, request, env, method).await
    }

    async fn public_manifest_response(
        locale: &str,
        date: &str,
        today: &str,
        request: &Request,
        env: &Env,
        method: &str,
    ) -> Result<Response> {
        if !scenes::is_date_public(date, today) {
            return text_response(api::text(404, "Scene not found.\n"), request, env, method);
        }
        let Ok(bucket) = env.bucket("SCENES") else {
            return text_response(api::text(404, "Scene not found.\n"), request, env, method);
        };
        let cache = Cache::default();
        let cache_key = scenes::manifest_cache_key(locale, date);
        if let Some(response) =
            cached_public_scene_response(&cache, cache_key.as_str(), request, env, method).await?
        {
            return Ok(response);
        }

        let key = scenes::published_manifest_key(locale, date);
        let Some(manifest_bytes) = read_r2_bytes(&bucket, &key).await else {
            return text_response(api::text(404, "Scene not found.\n"), request, env, method);
        };
        let mut response = Response::from_bytes(manifest_bytes)?.with_status(200);
        response
            .headers_mut()
            .set("content-type", "application/json; charset=utf-8")?;
        response
            .headers_mut()
            .set("cache-control", "public, max-age=31536000, immutable")?;
        finish_public_scene_response(&cache, cache_key.as_str(), response, request, env, method)
            .await
    }

    async fn public_frame_response(
        locale: &str,
        date: &str,
        frame: u8,
        today: &str,
        request: &Request,
        env: &Env,
        method: &str,
    ) -> Result<Response> {
        if !scenes::is_date_public(date, today) {
            return text_response(api::text(404, "Frame not found.\n"), request, env, method);
        }
        let Ok(bucket) = env.bucket("SCENES") else {
            return text_response(api::text(404, "Frame not found.\n"), request, env, method);
        };
        let cache = Cache::default();
        let cache_key = scenes::frame_cache_key(locale, date, frame);
        if let Some(response) =
            cached_public_scene_response(&cache, cache_key.as_str(), request, env, method).await?
        {
            return Ok(response);
        }

        let key = scenes::published_frame_key(locale, date, frame);
        let Some(jpeg) = read_r2_bytes(&bucket, &key).await else {
            return text_response(api::text(404, "Frame not found.\n"), request, env, method);
        };
        let mut response = Response::from_bytes(jpeg)?.with_status(200);
        response.headers_mut().set("content-type", "image/jpeg")?;
        response
            .headers_mut()
            .set("cache-control", "public, max-age=31536000, immutable")?;
        finish_public_scene_response(&cache, cache_key.as_str(), response, request, env, method)
            .await
    }

    fn require_bucket(env: &Env) -> std::result::Result<Bucket, Reply> {
        env.bucket("SCENES").map_err(|_| {
            scenes::studio_error(503, "Scenes storage (R2 binding SCENES) is not configured.")
        })
    }

    /// Read a request body up to `max_bytes`, pre-checking `Content-Length` and
    /// streaming the `ReadableStream` chunk by chunk so oversized payloads are
    /// rejected with `413` before buffering past the cap.
    async fn read_bounded_bytes(
        request: &mut Request,
        max_bytes: usize,
    ) -> std::result::Result<Vec<u8>, Reply> {
        let content_length_header = request
            .headers()
            .get("content-length")
            .map_err(|_| scenes::studio_error(400, "Invalid Content-Length header."))?;
        let content_length =
            scenes::validate_content_length(content_length_header.as_deref(), max_bytes)
                .map_err(scenes::BodyLimitError::into_reply)?;

        let Some(stream) = request.inner().body() else {
            return Ok(Vec::new());
        };
        if request.inner().body_used() {
            return Err(scenes::studio_error(
                400,
                "Request body was already consumed.",
            ));
        }

        let reader = web_sys::ReadableStreamDefaultReader::new(&stream)
            .map_err(|_| scenes::studio_error(400, "Unable to read request body."))?;
        let mut buffer = scenes::BoundedBodyBuffer::new(max_bytes, content_length);

        let done_key = JsValue::from_str("done");
        let value_key = JsValue::from_str("value");

        loop {
            let chunk_result = match JsFuture::from(reader.read()).await {
                Ok(res) => res,
                Err(_) => {
                    let _ = JsFuture::from(reader.cancel()).await;
                    reader.release_lock();
                    return Err(scenes::studio_error(400, "Failed to read request body."));
                }
            };

            let done = Reflect::get(&chunk_result, &done_key)
                .ok()
                .and_then(|v| v.as_bool())
                .unwrap_or(true);
            if done {
                break;
            }

            let value = Reflect::get(&chunk_result, &value_key).unwrap_or(JsValue::UNDEFINED);
            if value.is_undefined() || value.is_null() {
                continue;
            }
            let chunk = match value.dyn_into::<Uint8Array>() {
                Ok(bytes) => bytes,
                Err(_) => {
                    let _ = JsFuture::from(reader.cancel()).await;
                    reader.release_lock();
                    return Err(scenes::studio_error(400, "Malformed request body stream."));
                }
            };

            let chunk_len = chunk.length() as usize;
            if chunk_len == 0 {
                continue;
            }
            match buffer.allocate_chunk_mut(chunk_len) {
                Ok(dst) => chunk.copy_to(dst),
                Err(err) => {
                    let _ = JsFuture::from(reader.cancel()).await;
                    reader.release_lock();
                    return Err(err.into_reply());
                }
            }
        }

        reader.release_lock();
        Ok(buffer.into_bytes())
    }

    async fn read_bounded_text(
        request: &mut Request,
        max_bytes: usize,
    ) -> std::result::Result<String, Reply> {
        let bytes = read_bounded_bytes(request, max_bytes).await?;
        String::from_utf8(bytes)
            .map_err(|_| scenes::studio_error(400, "Request body must be valid UTF-8."))
    }

    async fn generate_beats_for_target(
        target: &ValidatedBeatsTarget,
        fortune_body: &str,
        request: &Request,
        env: &Env,
    ) -> std::result::Result<BeatSheetResult, Reply> {
        let cache_key = target.cache_key();
        if !target.regenerate {
            if let Some(cached) = BEATS_CACHE.with_borrow(|cache| cache.get(&cache_key).cloned()) {
                return Ok(cached);
            }
        }

        let Ok(ai) = env.ai("AI") else {
            return Err(scenes::studio_error(
                503,
                "Beat sheet generation is unavailable.",
            ));
        };

        if !within_rate_limit(env, request, "BEATS_RATE_LIMITER").await {
            return Err(scenes::studio_error(
                429,
                "Too many beat generation requests.",
            ));
        }

        let model = env
            .var("BEATS_MODEL")
            .ok()
            .map(|v| v.to_string().trim().to_string())
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| DEFAULT_BEATS_MODEL.to_string());

        let ai_request = beats::build_ai_request(target, fortune_body);
        let envelope: Value = ai
            .run(&model, &ai_request)
            .await
            .map_err(|_| scenes::studio_error(502, "Unable to generate a beat sheet right now."))?;

        let generated = beats::parse_workers_ai_envelope(&envelope)
            .map_err(|_| scenes::studio_error(502, "Unable to generate a beat sheet right now."))?;

        BEATS_CACHE.with_borrow_mut(|cache| {
            if cache.len() >= BEATS_CACHE_MAX_ENTRIES && !cache.contains_key(&cache_key) {
                cache.clear();
            }
            cache.insert(cache_key, generated.clone());
        });

        Ok(generated)
    }

    async fn studio_beats_generate(
        request: &mut Request,
        env: &Env,
        method: &str,
    ) -> Result<Response> {
        const ALLOW: &str = "POST, OPTIONS";
        let body = match read_bounded_text(request, scenes::MAX_STUDIO_JSON_BYTES).await {
            Ok(body) => body,
            Err(reply) => {
                return studio_text_response(reply, request, env, method, ALLOW);
            }
        };
        let req_payload: GenerateBeatsRequest = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(_) => {
                return studio_text_response(
                    scenes::studio_error(400, "Invalid JSON beat-sheet request body."),
                    request,
                    env,
                    method,
                    ALLOW,
                );
            }
        };
        let assets = env.assets("ASSETS")?;
        let Some(corpus_manifest) = manifest(&assets).await else {
            return studio_text_response(
                scenes::studio_error(503, "Fortune corpus unavailable."),
                request,
                env,
                method,
                ALLOW,
            );
        };
        let target = match beats::validate_generate_beats_request(&req_payload, &corpus_manifest) {
            Ok(t) => t,
            Err(msg) => {
                return studio_text_response(
                    scenes::studio_error(400, msg),
                    request,
                    env,
                    method,
                    ALLOW,
                );
            }
        };
        let Some(fortune_body) = database(&assets, &target.locale, &target.database)
            .await
            .and_then(|list| list.get(target.index).cloned())
        else {
            return studio_text_response(
                scenes::studio_error(503, "Failed to load fortune text."),
                request,
                env,
                method,
                ALLOW,
            );
        };
        if let Err(msg) = scenes::validate_fortune_eligibility(&fortune_body) {
            return studio_text_response(
                scenes::studio_error(422, msg),
                request,
                env,
                method,
                ALLOW,
            );
        }

        let generated = match generate_beats_for_target(&target, &fortune_body, request, env).await
        {
            Ok(res) => res,
            Err(err_reply) => {
                return studio_text_response(err_reply, request, env, method, ALLOW);
            }
        };

        let response_body = BeatSheetApiResponse::from_result(&target, &fortune_body, generated);
        studio_text_response(
            scenes::json_reply(200, &response_body, "no-store"),
            request,
            env,
            method,
            ALLOW,
        )
    }

    async fn studio_prefill(
        request: &mut Request,
        env: &Env,
        method: &str,
        today: &str,
    ) -> Result<Response> {
        const ALLOW: &str = "POST, OPTIONS";
        let body = match read_bounded_text(request, scenes::MAX_STUDIO_JSON_BYTES).await {
            Ok(body) => body,
            Err(reply) => {
                return studio_text_response(reply, request, env, method, ALLOW);
            }
        };
        let req_payload: PrefillRequest = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(_) => {
                return studio_text_response(
                    scenes::studio_error(400, "Invalid JSON prefill request body."),
                    request,
                    env,
                    method,
                    ALLOW,
                );
            }
        };
        let assets = env.assets("ASSETS")?;
        let Some(corpus_manifest) = manifest(&assets).await else {
            return studio_text_response(
                scenes::studio_error(503, "Fortune corpus unavailable."),
                request,
                env,
                method,
                ALLOW,
            );
        };
        let index: SceneIndex = match env.bucket("SCENES") {
            Ok(bucket) => read_r2_json(&bucket, scenes::INDEX_KEY)
                .await
                .unwrap_or_default(),
            Err(_) => SceneIndex::default(),
        };
        let selection =
            match beats::select_prefill_candidate(&req_payload, &corpus_manifest, &index, today) {
                Ok(sel) => sel,
                Err(err) => {
                    return studio_text_response(
                        scenes::studio_error(err.status, err.message),
                        request,
                        env,
                        method,
                        ALLOW,
                    );
                }
            };
        let Some(fortune_body) = database(
            &assets,
            &selection.target.locale,
            &selection.target.database,
        )
        .await
        .and_then(|list| list.get(selection.target.index).cloned()) else {
            return studio_text_response(
                scenes::studio_error(503, "Failed to load fortune text."),
                request,
                env,
                method,
                ALLOW,
            );
        };
        if let Err(msg) = scenes::validate_fortune_eligibility(&fortune_body) {
            return studio_text_response(
                scenes::studio_error(422, msg),
                request,
                env,
                method,
                ALLOW,
            );
        }

        let generated =
            match generate_beats_for_target(&selection.target, &fortune_body, request, env).await {
                Ok(res) => res,
                Err(err_reply) => {
                    return studio_text_response(err_reply, request, env, method, ALLOW);
                }
            };

        let response_body =
            PrefillApiResponse::from_selection(&selection, &fortune_body, generated);
        studio_text_response(
            scenes::json_reply(200, &response_body, "no-store"),
            request,
            env,
            method,
            ALLOW,
        )
    }

    async fn studio_scenes_index(request: &Request, env: &Env, method: &str) -> Result<Response> {
        const ALLOW: &str = "GET, HEAD, OPTIONS";
        let bucket = match require_bucket(env) {
            Ok(b) => b,
            Err(reply) => {
                return studio_text_response(reply, request, env, method, ALLOW);
            }
        };
        let raw: SceneIndex = read_r2_json(&bucket, scenes::INDEX_KEY)
            .await
            .unwrap_or_default();
        let unfiltered = scenes::unfiltered_studio_index(&raw);
        studio_text_response(
            scenes::json_reply(200, &unfiltered, "no-store"),
            request,
            env,
            method,
            ALLOW,
        )
    }

    async fn studio_drafts_list(request: &Request, env: &Env, method: &str) -> Result<Response> {
        let bucket = match require_bucket(env) {
            Ok(b) => b,
            Err(reply) => {
                return studio_text_response(reply, request, env, method, "GET, POST, OPTIONS");
            }
        };
        let listed = bucket
            .list()
            .prefix(scenes::DRAFTS_PREFIX)
            .limit(200)
            .execute()
            .await?;
        let mut drafts: Vec<DraftMeta> = Vec::new();
        for obj in listed.objects() {
            let key = obj.key();
            if key.ends_with("/meta.json") {
                if let Some(meta) = read_r2_json::<DraftMeta>(&bucket, &key).await {
                    drafts.push(meta);
                }
            }
        }
        drafts.sort_by(|a, b| b.created_at.cmp(&a.created_at));
        #[derive(serde::Serialize)]
        struct ListBody {
            drafts: Vec<DraftMeta>,
        }
        studio_text_response(
            scenes::json_reply(200, &ListBody { drafts }, "no-store"),
            request,
            env,
            method,
            "GET, POST, OPTIONS",
        )
    }

    async fn studio_draft_create(
        request: &mut Request,
        env: &Env,
        method: &str,
        today: &str,
    ) -> Result<Response> {
        let bucket = match require_bucket(env) {
            Ok(b) => b,
            Err(reply) => {
                return studio_text_response(reply, request, env, method, "GET, POST, OPTIONS");
            }
        };
        let body = match read_bounded_text(request, scenes::MAX_STUDIO_JSON_BYTES).await {
            Ok(body) => body,
            Err(reply) => {
                return studio_text_response(reply, request, env, method, "GET, POST, OPTIONS");
            }
        };
        let req_payload: CreateDraftRequest = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(_) => {
                return studio_text_response(
                    scenes::studio_error(400, "Invalid JSON payload."),
                    request,
                    env,
                    method,
                    "GET, POST, OPTIONS",
                );
            }
        };
        let assets = env.assets("ASSETS")?;
        let Some(corpus_manifest) = manifest(&assets).await else {
            return studio_text_response(
                scenes::studio_error(503, "Fortune corpus manifest unavailable."),
                request,
                env,
                method,
                "GET, POST, OPTIONS",
            );
        };
        let target = match scenes::validate_create_draft_request(&req_payload, &corpus_manifest) {
            Ok(t) => t,
            Err(msg) => {
                return studio_text_response(
                    scenes::studio_error(400, msg),
                    request,
                    env,
                    method,
                    "GET, POST, OPTIONS",
                );
            }
        };
        let Some(fortune_body) = database(&assets, &target.locale, &target.database)
            .await
            .and_then(|list| list.get(target.index).cloned())
        else {
            return studio_text_response(
                scenes::studio_error(503, "Failed to load fortune text."),
                request,
                env,
                method,
                "GET, POST, OPTIONS",
            );
        };
        if let Err(msg) = scenes::validate_fortune_eligibility(&fortune_body) {
            return studio_text_response(
                scenes::studio_error(422, msg),
                request,
                env,
                method,
                "GET, POST, OPTIONS",
            );
        }

        let job_id = generate_job_id(today);
        let draft = DraftMeta {
            job_id: job_id.clone(),
            status: "awaiting_frames".to_string(),
            created_at: utc_iso_timestamp(),
            locale: target.locale,
            fortune_id: target.fortune_id,
            category: target.database,
            cow: target.cow,
            think: target.think,
            fortune: fortune_body,
            style_version: scenes::STYLE_VERSION.to_string(),
            beats: target.beats,
            alt: target.alt,
            shake_beat: target.shake_beat,
            frames_uploaded: Vec::new(),
            published_date: None,
        };
        if let Err(msg) = write_r2_json(
            &bucket,
            &scenes::draft_meta_key(&job_id),
            &draft,
            "no-store",
        )
        .await
        {
            return studio_text_response(
                scenes::studio_error(500, msg),
                request,
                env,
                method,
                "GET, POST, OPTIONS",
            );
        }
        studio_text_response(
            scenes::json_reply(201, &draft, "no-store"),
            request,
            env,
            method,
            "GET, POST, OPTIONS",
        )
    }

    async fn studio_draft_get(
        job_id: &str,
        request: &Request,
        env: &Env,
        method: &str,
    ) -> Result<Response> {
        let bucket = match require_bucket(env) {
            Ok(b) => b,
            Err(reply) => {
                return studio_text_response(reply, request, env, method, "GET, DELETE, OPTIONS");
            }
        };
        let Some(draft) = read_r2_json::<DraftMeta>(&bucket, &scenes::draft_meta_key(job_id)).await
        else {
            return studio_text_response(
                scenes::studio_error(404, "Draft not found."),
                request,
                env,
                method,
                "GET, DELETE, OPTIONS",
            );
        };
        studio_text_response(
            scenes::json_reply(200, &draft, "no-store"),
            request,
            env,
            method,
            "GET, DELETE, OPTIONS",
        )
    }

    async fn studio_draft_delete(
        job_id: &str,
        request: &Request,
        env: &Env,
        method: &str,
    ) -> Result<Response> {
        let bucket = match require_bucket(env) {
            Ok(b) => b,
            Err(reply) => {
                return studio_text_response(reply, request, env, method, "GET, DELETE, OPTIONS");
            }
        };
        let _ = bucket.delete(scenes::draft_meta_key(job_id)).await;
        for frame in 1..=scenes::FRAME_COUNT {
            let _ = bucket.delete(scenes::draft_frame_key(job_id, frame)).await;
        }
        #[derive(serde::Serialize)]
        struct DeletedBody<'a> {
            deleted: bool,
            #[serde(rename = "jobId")]
            job_id: &'a str,
        }
        studio_text_response(
            scenes::json_reply(
                200,
                &DeletedBody {
                    deleted: true,
                    job_id,
                },
                "no-store",
            ),
            request,
            env,
            method,
            "GET, DELETE, OPTIONS",
        )
    }

    async fn studio_draft_frame_get(
        job_id: &str,
        frame: u8,
        request: &Request,
        env: &Env,
        method: &str,
    ) -> Result<Response> {
        let bucket = match require_bucket(env) {
            Ok(b) => b,
            Err(reply) => {
                return studio_text_response(reply, request, env, method, "GET, PUT, OPTIONS");
            }
        };
        let Some(bytes) = read_r2_bytes(&bucket, &scenes::draft_frame_key(job_id, frame)).await
        else {
            return studio_text_response(
                scenes::studio_error(404, "Draft frame not found."),
                request,
                env,
                method,
                "GET, PUT, OPTIONS",
            );
        };
        let mut response = Response::from_bytes(bytes)?.with_status(200);
        response.headers_mut().set("content-type", "image/jpeg")?;
        response.headers_mut().set("cache-control", "no-store")?;
        response
            .headers_mut()
            .set("x-robots-tag", "noindex, nofollow")?;
        apply_api_security_headers(&mut response)?;
        apply_studio_cors_headers(&mut response, request, env, method, "GET, PUT, OPTIONS")?;
        Ok(response)
    }

    async fn studio_draft_frame_put(
        job_id: &str,
        frame: u8,
        request: &mut Request,
        env: &Env,
        method: &str,
    ) -> Result<Response> {
        let bucket = match require_bucket(env) {
            Ok(b) => b,
            Err(reply) => {
                return studio_text_response(reply, request, env, method, "GET, PUT, OPTIONS");
            }
        };
        let Some(mut draft) =
            read_r2_json::<DraftMeta>(&bucket, &scenes::draft_meta_key(job_id)).await
        else {
            return studio_text_response(
                scenes::studio_error(404, "Draft not found."),
                request,
                env,
                method,
                "GET, PUT, OPTIONS",
            );
        };
        let bytes = match read_bounded_bytes(request, scenes::MAX_FRAME_BYTES).await {
            Ok(bytes) => bytes,
            Err(reply) => {
                return studio_text_response(reply, request, env, method, "GET, PUT, OPTIONS");
            }
        };
        if !scenes::is_valid_jpeg(&bytes) {
            return studio_text_response(
                scenes::studio_error(400, "Frame must be a valid 1080x1920 JPEG (max 4 MiB)."),
                request,
                env,
                method,
                "GET, PUT, OPTIONS",
            );
        }
        if let Err(msg) = write_r2_jpeg(
            &bucket,
            &scenes::draft_frame_key(job_id, frame),
            bytes,
            "no-store",
        )
        .await
        {
            return studio_text_response(
                scenes::studio_error(500, msg),
                request,
                env,
                method,
                "GET, PUT, OPTIONS",
            );
        }
        scenes::mark_frame_uploaded(&mut draft, frame);
        if let Err(msg) =
            write_r2_json(&bucket, &scenes::draft_meta_key(job_id), &draft, "no-store").await
        {
            return studio_text_response(
                scenes::studio_error(500, msg),
                request,
                env,
                method,
                "GET, PUT, OPTIONS",
            );
        }
        studio_text_response(
            scenes::json_reply(200, &draft, "no-store"),
            request,
            env,
            method,
            "GET, PUT, OPTIONS",
        )
    }

    async fn studio_draft_publish(
        job_id: &str,
        request: &mut Request,
        env: &Env,
        method: &str,
    ) -> Result<Response> {
        let bucket = match require_bucket(env) {
            Ok(b) => b,
            Err(reply) => {
                return studio_text_response(reply, request, env, method, "POST, OPTIONS");
            }
        };
        let body = match read_bounded_text(request, scenes::MAX_STUDIO_JSON_BYTES).await {
            Ok(body) => body,
            Err(reply) => {
                return studio_text_response(reply, request, env, method, "POST, OPTIONS");
            }
        };
        let payload: PublishDraftRequest = match serde_json::from_str(&body) {
            Ok(p) => p,
            Err(_) => {
                return studio_text_response(
                    scenes::studio_error(400, "Expected JSON body with YYYY-MM-DD date."),
                    request,
                    env,
                    method,
                    "POST, OPTIONS",
                );
            }
        };
        if !scenes::is_valid_iso_date(&payload.date) {
            return studio_text_response(
                scenes::studio_error(400, "Invalid publish date (expected YYYY-MM-DD)."),
                request,
                env,
                method,
                "POST, OPTIONS",
            );
        }
        let Some(mut draft) =
            read_r2_json::<DraftMeta>(&bucket, &scenes::draft_meta_key(job_id)).await
        else {
            return studio_text_response(
                scenes::studio_error(404, "Draft not found."),
                request,
                env,
                method,
                "POST, OPTIONS",
            );
        };
        if !scenes::draft_has_all_frames(&draft) {
            return studio_text_response(
                scenes::studio_error(409, "All 4 JPEG frames must be uploaded before publishing."),
                request,
                env,
                method,
                "POST, OPTIONS",
            );
        }

        let mut frames = Vec::with_capacity(usize::from(scenes::FRAME_COUNT));
        let mut frame_sizes = [0usize; 4];
        for frame in 1..=scenes::FRAME_COUNT {
            let Some(bytes) = read_r2_bytes(&bucket, &scenes::draft_frame_key(job_id, frame)).await
            else {
                return studio_text_response(
                    scenes::studio_error(409, "Missing draft frame in storage."),
                    request,
                    env,
                    method,
                    "POST, OPTIONS",
                );
            };
            if !scenes::is_valid_jpeg(&bytes) {
                return studio_text_response(
                    scenes::studio_error(
                        422,
                        "Draft frame must be a valid 1080x1920 JPEG (max 4 MiB).",
                    ),
                    request,
                    env,
                    method,
                    "POST, OPTIONS",
                );
            }
            frame_sizes[usize::from(frame - 1)] = bytes.len();
            frames.push(bytes);
        }

        let cache = Cache::default();
        for (frame, bytes) in (1..=scenes::FRAME_COUNT).zip(frames) {
            let pub_key = scenes::published_frame_key(&draft.locale, &payload.date, frame);
            if let Err(msg) = write_r2_jpeg(
                &bucket,
                &pub_key,
                bytes,
                "public, max-age=31536000, immutable",
            )
            .await
            {
                return studio_text_response(
                    scenes::studio_error(500, msg),
                    request,
                    env,
                    method,
                    "POST, OPTIONS",
                );
            }
            let _ = cache
                .delete(
                    scenes::frame_cache_key(&draft.locale, &payload.date, frame),
                    true,
                )
                .await;
        }

        let published_manifest =
            scenes::build_published_manifest(&draft, &payload.date, frame_sizes);
        let manifest_key = scenes::published_manifest_key(&draft.locale, &payload.date);
        if let Err(msg) = write_r2_json(
            &bucket,
            &manifest_key,
            &published_manifest,
            "public, max-age=31536000, immutable",
        )
        .await
        {
            return studio_text_response(
                scenes::studio_error(500, msg),
                request,
                env,
                method,
                "POST, OPTIONS",
            );
        }
        let _ = cache
            .delete(
                scenes::manifest_cache_key(&draft.locale, &payload.date),
                true,
            )
            .await;

        let mut index: SceneIndex = read_r2_json(&bucket, scenes::INDEX_KEY)
            .await
            .unwrap_or_default();
        let entry = scenes::build_index_entry(&draft, &payload.date);
        scenes::upsert_index_entry(&mut index, entry.clone());
        if let Err(msg) =
            write_r2_json(&bucket, scenes::INDEX_KEY, &index, "public, max-age=300").await
        {
            return studio_text_response(
                scenes::studio_error(500, msg),
                request,
                env,
                method,
                "POST, OPTIONS",
            );
        }
        let _ = cache.delete(scenes::index_cache_key(), true).await;

        draft.status = "published".to_string();
        draft.published_date = Some(payload.date.clone());
        let _ = write_r2_json(&bucket, &scenes::draft_meta_key(job_id), &draft, "no-store").await;

        #[derive(serde::Serialize)]
        struct PublishResponse {
            entry: scenes::SceneIndexEntry,
            manifest: scenes::SceneManifest,
        }
        studio_text_response(
            scenes::json_reply(
                200,
                &PublishResponse {
                    entry,
                    manifest: published_manifest,
                },
                "no-store",
            ),
            request,
            env,
            method,
            "POST, OPTIONS",
        )
    }

    async fn fortune_cow_reply(
        assets: &Fetcher,
        locale: &str,
        name: &str,
        index: usize,
        cow: &str,
        think: bool,
    ) -> Reply {
        // Same asset path as `/cows/{name}` and `render_og`. The `$thoughts`
        // slot stays in the file; `fortune_cowsay` / `fortune_cowthink` fill it.
        let Some(art) = asset(assets, &format!("cows/{cow}.txt")).await else {
            return api::text(503, "Failed to load cows.\n");
        };
        match database(assets, locale, name)
            .await
            .and_then(|fortunes| fortunes.get(index).cloned())
        {
            Some(fortune) if think => api::fortune_cowthink(name, index, &fortune, &art),
            Some(fortune) => api::fortune_cowsay(name, index, &fortune, &art),
            None => api::text(503, "Failed to load fortune.\n"),
        }
    }

    async fn render_og(assets: &Fetcher, image: &OgImage) -> std::result::Result<Vec<u8>, Reply> {
        let Some(cow) = asset(assets, &format!("cows/{}.txt", image.cow)).await else {
            return Err(api::text(503, "Failed to load cows.\n"));
        };
        let thoughts = if image.think { "o" } else { "\\" };
        let cow = crate::cowsay::with_thoughts(&cow, thoughts);
        let message = if let Some(fortune) = &image.fortune {
            match database(assets, &image.locale, &fortune.database)
                .await
                .and_then(|fortunes| fortunes.get(fortune.index).cloned())
            {
                Some(text) => text,
                None => return Err(api::text(503, "Failed to load fortune.\n")),
            }
        } else {
            card::BRAND_MESSAGE.to_string()
        };
        Ok(card::render_fortune_card(
            &message,
            &cow,
            &image.cow,
            image.think,
        ))
    }

    /// Serve `/og.png` from the Workers Cache API when possible. Cache misses
    /// rasterize once, store the PNG under a canonical key, and spend the
    /// tighter OG rate-limit budget. Hits skip rendering and that budget.
    async fn og_png_response(
        image: OgImage,
        assets: &Fetcher,
        request: &Request,
        env: &Env,
        method: &str,
    ) -> Result<Response> {
        let cache_key = api::og_cache_key(&image);
        let cache = Cache::default();
        // Key is a URL string (synthetic GET), so Range on the client request
        // cannot turn a hit into 206. HEAD shares the same entry.
        if let Some(mut cached) = cache.get(cache_key.as_str(), true).await? {
            // Cache API responses keep an immutable header guard. Copy into a
            // new list so security headers, hit/miss, and CORS can be set for
            // this request (including entries cached before a header update).
            let headers = cached.headers().clone();
            *cached.headers_mut() = headers;
            apply_api_security_headers(&mut cached)?;
            cached.headers_mut().set("x-og-cache", "hit")?;
            apply_cors_headers(&mut cached, request, env, method)?;
            return maybe_head(cached, method == "HEAD");
        }

        if !within_rate_limit(env, request, "OG_RATE_LIMITER").await {
            return text_response(api::text(429, "Too many requests.\n"), request, env, method);
        }

        let png = match render_og(assets, &image).await {
            Ok(png) => png,
            Err(reply) => return text_response(reply, request, env, method),
        };

        let mut response = png_body(png)?;
        // Cache the PNG without CORS or hit/miss markers so a later request
        // can attach the right Origin headers and report its own status.
        let cached = response.cloned()?;
        let _ = cache.put(cache_key.as_str(), cached).await;
        response.headers_mut().set("x-og-cache", "miss")?;
        apply_cors_headers(&mut response, request, env, method)?;
        // Generated images ignore Range and stay a full 200. A byte slice of
        // the PNG would be a different response than the one GET advertises.
        maybe_head(response, method == "HEAD")
    }

    fn apply_api_security_headers(response: &mut Response) -> Result<()> {
        for &(name, value) in security::API_SECURITY_HEADERS {
            response.headers_mut().set(name, value)?;
        }
        Ok(())
    }

    fn png_body(png: Vec<u8>) -> Result<Response> {
        let mut response = Response::from_bytes(png)?.with_status(200);
        for (name, value) in api::og_png_headers() {
            response.headers_mut().set(name, &value)?;
        }
        Ok(response)
    }

    fn text_response(
        mut reply: Reply,
        request: &Request,
        env: &Env,
        method: &str,
    ) -> Result<Response> {
        let allowed_origins = env
            .var("CORS_ALLOWED_ORIGINS")
            .map(|origins| origins.to_string())
            .unwrap_or_default();
        let origin = request.headers().get("origin")?;
        api::apply_cors(&mut reply, method, origin.as_deref(), &allowed_origins);

        let mut response = if reply.body.is_empty() {
            Response::empty()?
        } else {
            Response::ok(reply.body)?
        }
        .with_status(reply.status);
        for (name, value) in reply.headers {
            response.headers_mut().set(name, &value)?;
        }
        apply_api_security_headers(&mut response)?;
        maybe_head(response, method == "HEAD")
    }

    fn studio_text_response(
        mut reply: Reply,
        request: &Request,
        env: &Env,
        method: &str,
        allow_methods: &str,
    ) -> Result<Response> {
        let allowed_origins = studio_allowed_origins(env);
        let origin = request.headers().get("origin")?;
        scenes::apply_studio_headers(
            &mut reply,
            method,
            origin.as_deref(),
            &allowed_origins,
            allow_methods,
        );

        let mut response = if reply.body.is_empty() {
            Response::empty()?
        } else {
            Response::ok(reply.body)?
        }
        .with_status(reply.status);
        for (name, value) in reply.headers {
            response.headers_mut().set(name, &value)?;
        }
        apply_api_security_headers(&mut response)?;
        maybe_head(response, method == "HEAD")
    }

    fn apply_studio_cors_headers(
        response: &mut Response,
        request: &Request,
        env: &Env,
        method: &str,
        allow_methods: &str,
    ) -> Result<()> {
        let allowed_origins = studio_allowed_origins(env);
        let origin = request.headers().get("origin")?;
        let mut reply = api::text(200, "");
        scenes::apply_studio_headers(
            &mut reply,
            method,
            origin.as_deref(),
            &allowed_origins,
            allow_methods,
        );
        for (name, value) in reply.headers {
            if name.starts_with("access-control") || name == "vary" {
                response.headers_mut().set(name, &value)?;
            }
        }
        Ok(())
    }

    /// HEAD keeps the GET status and headers, including content-length when the
    /// body length is known, and sends no body.
    fn maybe_head(response: Response, omit_body: bool) -> Result<Response> {
        if !omit_body {
            return Ok(response);
        }
        let status = response.status_code();
        if !(200..=599).contains(&status) {
            return Ok(response);
        }
        let known_len = match response.body() {
            ResponseBody::Body(bytes) => Some(bytes.len()),
            ResponseBody::Empty => Some(0),
            ResponseBody::Stream(_) => None,
        };
        let (builder, _) = response.into_parts();
        let builder = if let Some(len) = known_len {
            builder.with_header("content-length", &len.to_string())?
        } else {
            builder
        };
        Ok(builder.empty())
    }

    fn apply_cors_headers(
        response: &mut Response,
        request: &Request,
        env: &Env,
        method: &str,
    ) -> Result<()> {
        let allowed_origins = env
            .var("CORS_ALLOWED_ORIGINS")
            .map(|origins| origins.to_string())
            .unwrap_or_default();
        let origin = request.headers().get("origin")?;
        let mut reply = api::text(200, "");
        api::apply_cors(&mut reply, method, origin.as_deref(), &allowed_origins);
        for (name, value) in reply.headers {
            if name.starts_with("access-control") || name == "vary" {
                response.headers_mut().set(name, &value)?;
            }
        }
        Ok(())
    }

    async fn proxy_site(request: Request, url: worker::Url, env: &Env) -> Result<Response> {
        let is_studio_path = url.path() == "/studio" || url.path().starts_with("/studio/");
        let query = url.query().map(str::to_owned);
        let Some(plan) = preview::permalink_plan(request.method().as_ref(), query.as_deref())
        else {
            // Non-permalink requests keep the origin body, status, and cache
            // headers, while stripping Cloudflare Access cookies and tokens
            // before forwarding to GitHub Pages. HTML also gets the security
            // headers; other assets do not.
            let upstream = origin_request(&request, None)?;
            let mut response = Fetch::Request(upstream).send().await?;
            apply_html_security_headers(&mut response, is_studio_path, None).await?;
            return Ok(response);
        };

        // Fetch the full document. The client may have sent HEAD or Range;
        // Pages would answer those with no body or a 206 of the static tags.
        let upstream = origin_request(&request, Some(&plan))?;
        let mut origin = Fetch::Request(upstream).send().await?;
        let content_type = origin.headers().get("content-type")?.unwrap_or_default();
        if origin.status_code() != 200 || !security::is_html_content_type(&content_type) {
            apply_html_security_headers(&mut origin, is_studio_path, None).await?;
            return maybe_head(origin, plan.omit_body);
        }
        let origin_etag = origin
            .headers()
            .get("etag")?
            .filter(|value| !value.is_empty());
        let html = origin.text().await?;
        let assets = env.assets("ASSETS")?;
        let Some(manifest) = manifest(&assets).await else {
            return html_response(html, plan.omit_body, is_studio_path, origin_etag.as_deref())
                .await;
        };
        let Some(target) = api::share_target(&manifest, query.as_deref()) else {
            return html_response(html, plan.omit_body, is_studio_path, origin_etag.as_deref())
                .await;
        };
        let Some(fortune) = database(&assets, &target.locale, &target.database)
            .await
            .and_then(|fortunes| fortunes.get(target.index).cloned())
        else {
            return html_response(html, plan.omit_body, is_studio_path, origin_etag.as_deref())
                .await;
        };
        let meta = preview::share_meta(
            &fortune,
            &target.page_query,
            &target.locale,
            &target.cow,
            &target.fortune_id,
            target.think,
        );
        let mut response = Response::from_html(preview::rewrite_share_html(&html, &meta))?;
        response
            .headers_mut()
            .set("cache-control", "private, no-store")?;
        response
            .headers_mut()
            .set("x-webfortune-preview", "fortune")?;
        apply_html_security_headers(&mut response, is_studio_path, origin_etag.as_deref()).await?;
        // Range is ignored: the rewritten document is the full 200 representation.
        maybe_head(response, plan.omit_body)
    }

    /// Builds the upstream origin request derived from the incoming request,
    /// stripping credential-bearing headers (and permalink range/validator
    /// headers when a [`preview::PermalinkPlan`] applies) so the subrequest
    /// still goes to the Pages origin without leaking Cloudflare Access tokens.
    fn origin_request(request: &Request, plan: Option<&preview::PermalinkPlan>) -> Result<Request> {
        let edge = match plan {
            Some(plan) => {
                let init = web_sys::RequestInit::new();
                init.set_method(plan.upstream_method);
                web_sys::Request::new_with_request_and_init(request.inner(), &init)
            }
            None => web_sys::Request::new_with_request(request.inner()),
        }
        .map_err(Error::from)?;
        for name in preview::proxy_headers_to_strip(plan) {
            edge.headers().delete(name).map_err(Error::from)?;
        }
        Ok(edge.into())
    }

    async fn html_response(
        html: String,
        omit_body: bool,
        noindex: bool,
        etag_override: Option<&str>,
    ) -> Result<Response> {
        let mut response = Response::from_html(html)?;
        response
            .headers_mut()
            .set("cache-control", "private, no-store")?;
        apply_html_security_headers(&mut response, noindex, etag_override).await?;
        maybe_head(response, omit_body)
    }

    /// Loads build-time inline script hashes from the Pages origin and caches
    /// them in isolate memory keyed by the HTML response's ETag. Fails closed
    /// with an empty list (never `'unsafe-inline'`) when the manifest is
    /// missing or invalid.
    async fn pages_script_hashes(etag: Option<&str>) -> Rc<Vec<String>> {
        if let Some(tag) = etag {
            if let Some(cached) = PAGE_SCRIPT_HASHES.with_borrow(|cache| cache.get(tag).cloned()) {
                return cached;
            }
        }
        let manifest_url = format!(
            "{}{}",
            preview::SITE_ORIGIN,
            security::CSP_SCRIPT_HASHES_PATH
        );
        let init = web_sys::RequestInit::new();
        init.set_method("GET");
        let Ok(edge) = web_sys::Request::new_with_str_and_init(&manifest_url, &init) else {
            return Rc::new(Vec::new());
        };
        if edge.headers().set("accept", "application/json").is_err() {
            return Rc::new(Vec::new());
        }
        let upstream: Request = edge.into();
        let Ok(mut manifest_response) = Fetch::Request(upstream).send().await else {
            return Rc::new(Vec::new());
        };
        if manifest_response.status_code() != 200 {
            return Rc::new(Vec::new());
        }
        let Ok(text) = manifest_response.text().await else {
            return Rc::new(Vec::new());
        };
        let Some(parsed) = security::parse_csp_script_hashes(&text) else {
            return Rc::new(Vec::new());
        };
        let hashes = Rc::new(parsed);
        if let Some(tag) = etag {
            PAGE_SCRIPT_HASHES.with_borrow_mut(|cache| {
                if cache.len() >= PAGE_SCRIPT_HASHES_MAX_ENTRIES {
                    cache.clear();
                }
                cache.insert(tag.to_string(), hashes.clone());
            });
        }
        hashes
    }

    /// Adds the Pages security headers when the response is HTML.
    ///
    /// A response from `fetch` keeps the edge `Headers` object, whose guard is
    /// immutable. Copying into a new header list makes the additions possible
    /// and leaves every origin header, including cache-control, in place.
    /// Non-HTML responses are returned untouched.
    async fn apply_html_security_headers(
        response: &mut Response,
        noindex: bool,
        etag_override: Option<&str>,
    ) -> Result<()> {
        let content_type = response.headers().get("content-type")?.unwrap_or_default();
        if !security::is_html_content_type(&content_type) {
            return Ok(());
        }
        let hashes = if (300..400).contains(&response.status_code()) {
            Rc::new(Vec::new())
        } else {
            let etag = match etag_override {
                Some(tag) if !tag.is_empty() => Some(tag.to_string()),
                _ => response
                    .headers()
                    .get("etag")?
                    .filter(|value| !value.is_empty()),
            };
            pages_script_hashes(etag.as_deref()).await
        };
        let headers = response.headers().clone();
        for (name, value) in security::html_security_headers_with_script_hashes(&hashes) {
            headers.set(&name, &value)?;
        }
        if noindex {
            headers.set("x-robots-tag", "noindex, nofollow")?;
            headers.set("cache-control", "private, no-store")?;
        }
        *response.headers_mut() = headers;
        Ok(())
    }
}
