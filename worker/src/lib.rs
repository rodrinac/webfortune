pub mod api;
mod card;
mod cowsay;
mod preview;
mod security;

#[cfg(target_arch = "wasm32")]
mod runtime {
    use std::cell::RefCell;
    use std::collections::HashMap;
    use std::rc::Rc;

    use worker::{
        event, js_sys, web_sys, Cache, Context, Env, Error, Fetch, Fetcher, Request, Response,
        ResponseBody, Result,
    };

    use crate::api::{self, Action, Manifest, OgImage, Reply};
    use crate::{card, preview, security};

    const PAGE_SCRIPT_HASHES_MAX_ENTRIES: usize = 32;

    // Assets are immutable per deployment, so each isolate parses them once.
    thread_local! {
        static MANIFEST: RefCell<Option<Rc<Manifest>>> = const { RefCell::new(None) };
        static DATABASES: RefCell<HashMap<String, Rc<Vec<String>>>> = RefCell::new(HashMap::new());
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

    #[event(fetch)]
    async fn fetch(request: Request, env: Env, _context: Context) -> Result<Response> {
        let url = request.url()?;
        // webfortune.app rewrites permalink HTML. Every other site request is
        // fetched from the origin unchanged (with credential headers stripped).
        if preview::is_pages_host(url.host_str().unwrap_or("")) {
            return proxy_site(request, url, &env).await;
        }

        let method = request.method().to_string();
        let assets = env.assets("ASSETS")?;

        let reply = if method != "OPTIONS"
            && !within_rate_limit(&env, &request, "RATE_LIMITER").await
        {
            api::text(429, "Too many requests.\n")
        } else {
            match manifest(&assets).await {
                Some(manifest) => {
                    let today = utc_calendar_date();
                    // A daily request draws from the UTC date inside `handle_at`.
                    // `Math.random` would make two calls on the same day disagree.
                    let random = if api::requests_daily_fortune(url.path(), url.query()) {
                        0.0
                    } else {
                        js_sys::Math::random()
                    };
                    let action =
                        api::handle_at(&method, url.path(), url.query(), &manifest, random, &today);
                    match action {
                        Action::OgImage(image) => {
                            return og_png_response(image, &assets, &request, &env, &method).await;
                        }
                        other => resolve(&assets, other).await,
                    }
                }
                None => api::text(503, "Fortune service unavailable.\n"),
            }
        };

        text_response(reply, &request, &env, &method)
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
        let query = url.query().map(str::to_owned);
        let Some(plan) = preview::permalink_plan(request.method().as_ref(), query.as_deref())
        else {
            // Non-permalink requests keep the origin body, status, and cache
            // headers, while stripping credential-bearing headers before
            // forwarding to GitHub Pages. HTML also gets the security headers;
            // other assets do not.
            let upstream = origin_request(&request, None)?;
            let mut response = Fetch::Request(upstream).send().await?;
            apply_html_security_headers(&mut response, None).await?;
            return Ok(response);
        };

        // Fetch the full document. The client may have sent HEAD or Range;
        // Pages would answer those with no body or a 206 of the static tags.
        let upstream = origin_request(&request, Some(&plan))?;
        let mut origin = Fetch::Request(upstream).send().await?;
        let content_type = origin.headers().get("content-type")?.unwrap_or_default();
        if origin.status_code() != 200 || !security::is_html_content_type(&content_type) {
            apply_html_security_headers(&mut origin, None).await?;
            return maybe_head(origin, plan.omit_body);
        }
        let origin_etag = origin
            .headers()
            .get("etag")?
            .filter(|value| !value.is_empty());
        let html = origin.text().await?;
        let assets = env.assets("ASSETS")?;
        let Some(manifest) = manifest(&assets).await else {
            return html_response(html, plan.omit_body, origin_etag.as_deref()).await;
        };
        let Some(target) = api::share_target(&manifest, query.as_deref()) else {
            return html_response(html, plan.omit_body, origin_etag.as_deref()).await;
        };
        let Some(fortune) = database(&assets, &target.locale, &target.database)
            .await
            .and_then(|fortunes| fortunes.get(target.index).cloned())
        else {
            return html_response(html, plan.omit_body, origin_etag.as_deref()).await;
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
        apply_html_security_headers(&mut response, origin_etag.as_deref()).await?;
        // Range is ignored: the rewritten document is the full 200 representation.
        maybe_head(response, plan.omit_body)
    }

    /// Builds the upstream origin request derived from the incoming request,
    /// stripping credential-bearing headers (and permalink range/validator
    /// headers when a [`preview::PermalinkPlan`] applies) so the subrequest
    /// still goes to the Pages origin without leaking credentials.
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
        etag_override: Option<&str>,
    ) -> Result<Response> {
        let mut response = Response::from_html(html)?;
        response
            .headers_mut()
            .set("cache-control", "private, no-store")?;
        apply_html_security_headers(&mut response, etag_override).await?;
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
        *response.headers_mut() = headers;
        Ok(())
    }
}
