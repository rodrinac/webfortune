# Cloudflare Worker + GitHub Pages deployment

## Architecture

`webfortune.app` on GitHub Pages → Cloudflare Worker at `api.webfortune.app`.

The static UI renders the returned text as cowsay-style ASCII art in the browser. The Worker serves pre-generated fortune and cow assets (built by `npm run generate:assets`) with CORS for `https://webfortune.app` and the legacy `https://rodrinac.github.io` origin, plus per-IP rate limiting. There is no database, container registry, or always-running server.

## GitHub settings

Enable GitHub Pages with **GitHub Actions** as the source. The `github-pages` environment should allow the `main` branch and tags matching `v*.*.*`. A policy that allows only `main` rejects the release tag before Pages is published. Workers Builds authenticates with the API token created when the Git repository is connected. GitHub Actions does not deploy the Worker.

Verify `webfortune.app` in the owner's GitHub Pages account settings and keep its `_github-pages-challenge-rodrinac` TXT record. Configure the repository Pages custom domain as `webfortune.app`. At the registrar, point the apex to GitHub Pages using its four documented A records and point `www` directly to `rodrinac.github.io` with a CNAME. Do not use wildcard records. Enable HTTPS after GitHub finishes provisioning the certificate.

`api.webfortune.app` is attached as a Worker custom domain via `worker/wrangler.jsonc` (`custom_domain: true`). DNS for that hostname is managed in Cloudflare.

HSTS is owned in the repo: `worker/html-security-headers.txt` for HTML (also read by Vite preview), and `security::STRICT_TRANSPORT_SECURITY` on Worker API text, JSON, and `/og.png` responses (`max-age=31536000; includeSubDomains`). Because Cloudflare's zone-level HSTS setting overrides origin `Strict-Transport-Security` headers (defaulting to `max-age=2592000` without `includeSubDomains`), configure the Cloudflare zone `webfortune.app` under **SSL/TLS → Edge Certificates → HTTP Strict Transport Security (HSTS)** with:

- Enable HSTS: **On**
- Max Age Header (`max-age`): **12 months (`31536000`)**
- Apply HSTS policy to subdomains (`includeSubDomains`): **On**
- Preload: **Off** (keep disabled until every current and future subdomain is HTTPS-only and hstspreload.org is a deliberate follow-up)

Script CSP is also owned in the repo without `'unsafe-inline'`: `npm run build` hashes every inline `<script>` block in the static export, writes `dist/csp-script-hashes.json`, and `npm run check:csp` verifies that no unhashed or stale inline scripts exist. Both the local preview server and the Worker read `worker/html-security-headers.txt` as the base policy and inject those validated `'sha256-...'` tokens into `script-src`; the Worker fetches `https://webfortune.app/csp-script-hashes.json` and caches it in isolate memory keyed by the HTML response's `ETag` (failing closed without `'unsafe-inline'` if unavailable).

Workers Builds deploys the Worker for the release commit on `main`. It cannot trigger on git tags. Set the production build include path to `package.json` and leave the exclude list empty. The version bump always edits that file, and the build checks out the whole commit, so that one path is enough. A push that does not change `package.json` does not deploy.

Leave the build command empty, set the deploy command to `npm run worker:deploy`, and leave the root directory as `/`. That script generates fortune assets, compiles the Wasm bundle, and runs `wrangler deploy`. Workers Builds does not run the custom build command in `worker/wrangler.jsonc`, and its image has no Rust or fortune data, so the script installs them when `nix develop` has not already put them on `PATH`. Cow figures are read from the Debian `.cow` files directly, so the build does not need Perl.

The release workflow tags that same commit as `vX.Y.Z`. The tag push checks the tag name against `package.json`, checks that `worker/Cargo.toml` matches that version, checks that the commit is on `main`, and publishes GitHub Pages with `VITE_API_URL=https://api.webfortune.app`. It does not deploy the Worker and does not smoke-test the live API. Workers Builds may still be running when that tag workflow starts; the Worker it replaces keeps answering `GET /health` with `{"status":"ok"}` until the new build finishes. The version bump writes the release version to `worker/Cargo.toml` and `package.json` together. `/health` stays `cache-control: no-store` and still reports `status` `ok` when fortune data is loaded. Manual Pages redeploys use **Deploy production (manual)**, which checks out the selected branch tip only and does not deploy the Worker. Retry a Worker build from Workers Builds, or run `npm run worker:deploy` locally, to publish the Worker without a new tag. CI smoke-tests the Worker locally against `wrangler dev`.

Pages builds also read the repository variable `VITE_GA_MEASUREMENT_ID` (Settings → Secrets and variables → Actions → Variables, not an environment variable). Set it to the measurement ID (`G-…`) shown in the GA4 data stream for `webfortune.app`, then rerun the Pages deployment. When the variable is empty, the site ships with no Google tag and no consent banner, and GA4 reports that the tag was not detected. When it is set, the tag is in the page head on first load, with analytics storage denied until the visitor chooses Allow. Decline keeps storage denied, and Analytics in the footer reopens the choice. Visits send a page view. Fortunes send `fortune_shown` with `reason` (`initial`, `button`, `keyboard`, `category`, or `language`), `locale`, `category`, and `cow`. Copy, share, screenshot, cow changes, and outbound clicks send `copy_fortune`, `share_fortune`, `copy_screenshot`, `change_cow`, and `click`. `share_fortune` uses `result` `shared`, `cancelled`, or `failed`. Fortune text and fortune ids stay off the events. In GA4 Admin, register `locale`, `category`, `cow`, `reason`, and `result` as event-scoped custom dimensions so those breakdowns appear in reports.

## Verification and recovery

After a successful deployment, open `https://webfortune.app/`. Choose a category, request another fortune, and copy the cow. Confirm `GET https://api.webfortune.app/health` reports `status` `ok` and the release `version` once Workers Builds has finished. Optionally run `API_URL=https://api.webfortune.app CORS_ORIGIN=https://webfortune.app npm run smoke` locally; against production `api.webfortune.app`, that check also verifies `https://webfortune.app/.well-known/security.txt` and enforces the one-year `includeSubDomains` HSTS policy (with `preload` disabled) on `https://webfortune.app/`, `https://www.webfortune.app/`, and `https://api.webfortune.app/health`.

To retry a failed Pages deployment, rerun the failed tag workflow. For an ad-hoc Pages redeploy of the current branch tip, run **Deploy production (manual)**. Retry a failed Worker build from Workers Builds. If Pages failed after the Worker was updated, the previous UI stays published and remains compatible with the API. Revert a bad application commit with a new commit on main. The version bump tags the release, Workers Builds publishes the Worker for that commit, and the tag publishes Pages.

For failures inspect the workflow logs and Cloudflare Workers observability for `webfortune`. Rate limiting can return 429 during bursts; local smoke tests intentionally do not expect a deterministic burst cutoff.

## Per-fortune link previews

Every page already advertises `https://webfortune.app/og.png`, a 1200×1200 branded card. That static preview works with no Cloudflare change. Crawlers do not run the page's JavaScript, and GitHub Pages serves one `index.html` for every query string, so a permalink such as `/?locale=pt&cow=daemon&fortune=brasil-1730` cannot describe that fortune until something in front of Pages rewrites the HTML.

The Worker can do that rewrite, and it can paint the fortune at `GET /og.png`. Neither requires a DNS or workflow change. The rewrite stays off because `worker/wrangler.jsonc` does not route `webfortune.app` at the Worker. `wrangler deploy` replaces routes from that file, so a route added only in the dashboard disappears on the next deploy.

To enable per-fortune previews:

1. Leave DNS and the GitHub Pages custom domain as they are. `webfortune.app` is already proxied by Cloudflare in front of Pages.
2. Uncomment both site routes in `worker/wrangler.jsonc` (`webfortune.app/*` and `www.webfortune.app/*`). The `/*` is required: Cloudflare only matches a query string when the pattern ends in a wildcard, and permalinks are `/?fortune=...`.
3. Deploy the Worker by merging to `main` and letting the release tag land (Workers Builds), or run `npm run worker:deploy`.
4. Open a permalink in the [Facebook Sharing Debugger](https://developers.facebook.com/tools/debug/) or [opengraph.xyz](https://www.opengraph.xyz/). The title and description should contain the fortune text, and the image should be the cow saying it. The image URL is `https://api.webfortune.app/og.png` with `locale`, `fortune`, `cow` when it is not `default`, and `think=true` when thought-bubble mode is on. It answers without an Access token even while the corpus API is locked, because crawlers cannot hold one. Rewritten HTML responses include `x-webfortune-preview: fortune`. The homepage, and any URL whose fortune id does not resolve, keeps the static card.

Enabling the routes sends every request for the site, including scripts and stylesheets, through the Worker and then to GitHub Pages. Ordinary responses are passed through. A GET or HEAD whose query names a real fortune is rewritten when the origin response is HTML. That origin fetch drops `Range`, `If-Range`, `If-None-Match`, and `If-Modified-Since`, then answers with the full rewritten document (status 200). HEAD keeps those headers, including `Content-Length`, and omits the body. That path does not use the API rate limiter. `/og.png` on `api.webfortune.app` uses the shared per-IP limiter, caches successful PNGs in the Workers Cache API under a canonical key, and applies a tighter per-IP limiter only on cache misses. It answers `Range` with the full image.

References: [Cloudflare Workers](https://developers.cloudflare.com/workers/), [Wrangler](https://developers.cloudflare.com/workers/wrangler/), [GitHub Pages workflows](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages).

## Animated fortunes, R2 storage, and private studio

The site ships three Next.js App Router static routes (exported into `dist/`):

- `/` — default public daily animated fortune player and growing archive.
- `/animated/` — backwards-compatible alias serving the same daily animated fortune player.
- `/studio/` — private terminal core (full corpus browser) plus beat-sheet, draft upload/review, and daily publish panel (`noindex, nofollow`, zero analytics).

Production setup and optional API lockdown:

1. **R2 storage (`SCENES`) and Workers AI (`AI`):** Bound in `worker/wrangler.jsonc` (`SCENES` → `webfortune-scenes`; `AI` → Cloudflare Workers AI for `/studio/beats` and one-shot `/studio/prefill` beat-sheet generation using `@cf/meta/llama-3.3-70b-instruct-fp8-fast`, overrideable via `BEATS_MODEL` and capped by `BEATS_RATE_LIMITER`). Public `/scenes/index.json` and `/scenes/v1/*` read published scenes (`date <= today UTC`); authenticated `/studio/scenes/index.json` returns the unfiltered `no-store` index for automation/idempotency, and `/studio/drafts*` read/write drafts and promote published scenes.
2. **Cloudflare Access secrets and studio write guards:** Set `CF_ACCESS_TEAM_DOMAIN` (e.g. `webfortune.cloudflareaccess.com`) and `CF_ACCESS_AUD` (the Access application AUD tag) as Worker **Secrets** so deploys never overwrite them, protecting `webfortune.app/studio*` and `api.webfortune.app/studio*`. The studio UI talks to the Worker over same-origin `webfortune.app/studio/api/*`, so the Access session cookie works without cross-origin CORS configuration. Credentialed studio CORS and mutation `Origin` checks use `STUDIO_ALLOWED_ORIGINS` (`https://webfortune.app`, separate from the public `CORS_ALLOWED_ORIGINS` list that includes `https://rodrinac.github.io`), reject `Sec-Fetch-Site: cross-site` with `403`, and require `application/json` (or `image/jpeg` for frame `PUT`s) with `415`.
3. **Corpus API lockdown:** `"LOCK_CORPUS_TO_STUDIO": "true"` is enabled in `worker/wrangler.jsonc`, so corpus API routes (`/`, `/locales`, `/categories`, `/cows`) require Cloudflare Access studio identities while `/health`, `/scenes/*`, and `/og.png` stay public. `/og.png` stays public because social crawlers fetch preview cards without cookies; the handler keeps its per-IP limits.
4. **Access application layout for `api.webfortune.app`:** keep one self-hosted Access application with a blank (or `/`) path and the studio/service-token policy, then add two small self-hosted applications with a **Bypass** policy for Everyone on paths `scenes` and `health`, and a third on `og.png` when per-fortune previews are enabled. Access applies the most specific path, so those paths stay public while `/`, `/cows`, `/categories`, and `/locales` stay gated. A blank path without the bypass applications gates the scene files too, and the public animated page then fails to load its scene. Do not delete the parent application to narrow coverage: corpus requests would arrive without an Access JWT and fail closed.
