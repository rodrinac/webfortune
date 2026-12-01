# Illustrated / animated fortune

Status: proposal for discussion (revision 2). This document specifies a feature and target architecture. It does not implement it.

The owner records TikTok clips from webfortune. On 25 November 2026 a test clip animated the permalink for `de` / `kangaroo` / `murphy-38`:

<https://webfortune.app/?locale=de&cow=kangaroo&category=murphy&fortune=murphy-38>

The fortune text, verbatim from the installed Deutsch database, is:

```
Allradantrieb bedeutet, daß man mit seinem Wagen erst dort
steckenbleibt, wo kein Abschleppwagen mehr hinkommt.
```

That body is 113 UTF-8 bytes and 112 Unicode scalar values. The single extra byte is `ß` (U+00DF, UTF-8 `C3 9F`). The line break is in the database. `113 ≤ 160`, so the API classifies it as `length=short`.

The clip was made offline, outside the site:

- An image model (`gemini-3.1-flash-image`, personal quota) drew 4 portrait keyframes. The run was about 13 calls: 6 returned HTTP 503 (capacity), none returned HTTP 429, and 4 keyframes were kept.
- Each kept file was a 768×1376 JPEG with no text drawn in the picture. Together they tell the fortune as a short story starring the cow's animal: a cartoon kangaroo in a mustard-yellow 4×4 drives into mud and sinks, while a tiny tow truck is stranded on the far side of a ravine.
- The same style bible and the same character and vehicle description were repeated in every prompt.
- A Python/PIL + ffmpeg script then rendered a silent 1080×1920, 30 fps, 10 s H.264 clip: Ken Burns pans and zooms, crossfades, a short shake when the jeep gets stuck, a Catppuccin Mocha terminal bar typing `fortune murphy | cowsay -f kangaroo`, the fortune typed into a caption bubble in IBM Plex Mono, and a credit line `webfortune.app / A little wisdom. A lot of moo.`
- Feedback on that clip: the caption was too small on a phone. Make it bigger.

### Direction adopted in this revision

Rather than trying to illustrate all 45,766 fortunes up front or falling back to generic reused backgrounds on the public terminal page, the site splits into two surfaces:

1. **Public site (`webfortune.app`) — Animated Daily Fortune & Growing Archive:**
   - Displays **one curated, bespoke daily animated fortune per language** (`en`, `de`, `es`, `pt`), persisted in **Cloudflare R2** alongside a lightweight published metadata index.
   - Starts with a **small, focused set of filters and browsing options** (only surfacing languages, dates, cows, and categories that actually have published animated scenes) and **expands automatically over time** as more daily scenes accumulate.
2. **Private panel (`studio.webfortune.app`, behind Cloudflare Access) — Existing Terminal Core + Manual Generator:**
   - Moves the **current terminal-simulated page** (full corpus browser across all locales, categories, cows, length, and speech/thought bubbles) into an owner-only panel.
   - Adds manual controls to turn the fortune on screen into a **draft animated scene** (edit the 4-beat visual prompt, trigger async image generation, review frames, re-roll individual frames, and publish or schedule as a daily scene for that language).

---

## 1. Summary, goals, and non-goals

### Goals

- Make `webfortune.app` an animated-first daily fortune experience with **one bespoke story per day per language** (`en`, `de`, `es`, `pt`), persisted in Cloudflare storage.
- Grow the public archive's filters (language, date, cow, category) organically from published metadata so visitors never hit empty filter combinations or unillustrated stubs.
- Move the existing terminal-simulated fortune UI into a **private owner studio** gated by Cloudflare Access, where the owner can browse the full corpus and manually trigger scene generation, frame review, and daily publishing.
- Keep fortune text and attribution rendered by our own code (never burned into generated images), with a phone-readable caption floor (≥ 64 px at 1080×1920).
- Support downloading a 1080×1920 PNG still and a silent ~10 s, 30 fps vertical video clip, plus sharing via the system share sheet and permalinks.
- Respect `prefers-reduced-motion`, keep the fortune accessible as real DOM text, and keep analytics strictly behind the existing consent gate without fortune text or IDs.
- Keep all image generation off the public request path; only authenticated owner actions in the private studio can trigger generation.

### Non-goals

- Calling an image model from a public page view or a public Worker endpoint.
- Pre-generating the entire 45,766-fortune × 47-cow corpus.
- Encoding video synchronously inside a Cloudflare Worker request.
- Putting the fortune text, letters, logos, or speech bubbles inside generated paintings.
- Adding sound, music, or voice narration.
- Changing the Debian fortune corpus, release versioning, or automated deploy triggers in this spec PR.

---

## 2. Proposed architecture

### Architecture flowchart

```mermaid
flowchart TD
    subgraph Public["Public Animated Site (webfortune.app)"]
        V["Visitor Browser"]
        UI["Animated Fortune UI: Daily View + Growing Archive Filters"]
        PL["9:16 Stage and Exporter: Canvas Player, 64 px+ Caption, PNG / MP4"]
    end

    subgraph Edge["Cloudflare Edge and Persistent Storage"]
        W["Cloudflare Worker: api.webfortune.app + Studio API"]
        IDX["Published Scene Index: R2 index.json or D1 Table"]
        R2PUB["Cloudflare R2 Published: scenes/v1/locale/date/..."]
        R2DRF["Cloudflare R2 Drafts: drafts/jobId/..."]
        CACHE["Workers Cache API: Edge Cache for Index and Media"]
        CORPUS["Bundled Fortune and Cow Assets: 45,766 fortunes, 47 cows"]
    end

    subgraph Private["Private Owner Panel (studio.webfortune.app)"]
        OWN["Owner Browser"]
        ACC["Cloudflare Access: Zero Trust Auth Gate"]
        TERM["Private Terminal Core: Current Simulated Terminal UI"]
        GENUI["Studio Controls: Beat Sheet, Trigger, Re-roll, Schedule"]
    end

    subgraph Pipeline["Async Generation Pipeline (Off Request Path)"]
        JOB["Async Runner: Cloudflare Workflows or GitHub Actions / Local Runner"]
        IMG["Image Model API: 4 Keyframes, Retries on 503"]
    end

    %% Public read path
    V --> UI
    UI -->|"GET published index"| W
    W --> CACHE
    CACHE --> IDX
    UI -->|"GET manifest + keyframes"| CACHE
    CACHE --> R2PUB
    UI --> PL

    %% Private studio path
    OWN --> ACC
    ACC -->|"Authenticated + Cf-Access JWT"| TERM
    ACC --> GENUI
    TERM -->|"Browse full corpus"| W
    W --> CORPUS

    %% Manual generation and review loop
    GENUI -->|"1. Manual trigger: fortune + cow + beats"| W
    W -->|"2. Dispatch async job"| JOB
    JOB -->|"3. Generate 4 portrait frames"| IMG
    IMG -->|"4. Return keyframes without text"| JOB
    JOB -->|"5. Write draft frames + manifest"| R2DRF
    R2DRF -->|"6. Preview and re-roll single frame"| GENUI
    GENUI -->|"7. Approve and publish or schedule daily"| W
    W -->|"8. Promote assets"| R2PUB
    W -->|"9. Update index so public filters grow"| IDX
```

### How the pieces fit together

| Component | Role | Auth / Exposure |
| --- | --- | --- |
| **Public Animated UI (`webfortune.app`)** | Shows today's animated fortune for the chosen language plus an archive whose filters grow with published scenes. | Public (GitHub Pages / Cloudflare edge) |
| **Cloudflare R2 (Published prefix)** | Persistent object storage for published 4-frame JPEGs, `manifest.json`, and optional pre-rendered MP4s. Zero egress fees. | Public read via first-party host (`scenes.webfortune.app`) or Worker with Cache API |
| **Published Scene Index (R2 `index.json` or D1)** | Lightweight catalog of published scenes (`date`, `locale`, `fortuneId`, `category`, `cow`, `title/alt`, `assetPrefix`). Drives the public page's growing filters. | Public read (edge-cached); write-only from authenticated studio publish action |
| **Private Terminal Studio (`studio.webfortune.app`)** | Hosts the current terminal-simulated UI (random/category/cow/length/think controls) plus manual generation, frame review, re-roll, and daily scheduling controls. | Private — gated by **Cloudflare Access** (Zero Trust login at the edge) + Worker JWT verification on mutating routes |
| **Cloudflare R2 (Drafts prefix)** | Holds unreviewed generated frames and beat sheets before owner approval. Never exposed on the public asset host. | Private — accessible only through authenticated studio routes |
| **Async Generation Runner** | Executes multi-call image generation with 503 retry/backoff outside synchronous Worker request limits. | Triggered only by authenticated studio requests |
| **Fortune Corpus Worker (`api.webfortune.app`)** | Continues serving the bundled Debian fortune databases and 47 cow figures to power the private studio (and any retained public API / OG endpoints; see section 15). | Existing Worker deployment + rate limiters |

---

## 3. Public animated page: user flow and growing filters

### Default landing experience

1. Visitor opens `https://webfortune.app/`.
2. The page detects or restores the visitor's locale (`en`, `de`, `es`, `pt`, same detection order as today) and fetches the published scene index.
3. It loads **today's daily animated fortune** for that locale (UTC date `YYYY-MM-DD`, falling back to the most recent published date for that locale if today's scene is not yet published).
4. The centerpiece is the **9:16 animated stage** (letterboxed cleanly on desktop, full-focus on mobile):
   - Painted keyframes animating with Ken Burns pan/zoom, crossfades, and optional manifest-defined shake.
   - Catppuccin Mocha terminal bar typing the matching command (e.g., `fortune murphy | cowsay -f kangaroo`, or `cowthink` when the scene uses a thought bubble).
   - Large, high-contrast caption bubble rendered as real DOM text (≥ 64 px floor at 1080×1920 export scale).
   - Credit line (`webfortune.app` + localized tagline).
5. Primary actions below the stage: **Play / Pause** (or **Show still** under reduced motion), **Download clip**, **Download image**, **Share scene**, and **Copy text**.

### Progressive, growing filters

Instead of showing all 102 Debian categories and 47 cows (almost all of which would have no animated scene early on), the public filter bar is **data-driven from the published scene index**:

- **Language switcher (`en`, `de`, `es`, `pt`):** Always visible once a locale has at least 1 published scene.
- **Date / Daily navigation (Previous / Next / Date picker):** Appears once a locale has ≥ 2 published days, letting visitors flip back through past daily animated fortunes.
- **Cow filter:** Lists only cows that appear in at least 1 published scene for the active locale (hidden or disabled when only 1 cow exists so far).
- **Category filter:** Lists only categories that appear in at least 1 published scene for the active locale (hidden when only 1 category exists so far, such as early days or single-category `pt` / `brasil`).
- **Random published scene ("Surprise me"):** Appears once the archive has enough entries (e.g., ≥ 3 scenes in the active locale) to make shuffling meaningful.

As the owner publishes 1 daily scene per language:

- **Day 1:** 4 scenes total (1 per locale). Clean single-scene daily view with language switching and zero clutter.
- **Week 2:** ~56 scenes (~14 per locale). Date navigation, cow filter, and category filter naturally populate with real, playable entries.
- **Month 6+:** ~720+ scenes. A browsable, filterable vertical gallery where every single filter selection yields bespoke illustrated scenes.

### Empty and error states

- **No scene published yet for a locale:** Show a clear localized message (`sceneArchiveEmpty`) and link to available locales that do have scenes.
- **Index or manifest fetch failure:** Show a retryable error (`sceneLoadFailed`) without crashing the layout.
- **Browser cannot encode video:** Still image download and live canvas playback remain available; the clip button shows `sceneClipUnavailable` (unless a pre-rendered MP4 is stored in R2 and served directly; see section 6).
- **Legacy `/?fortune=...` links:** If a visitor opens an older permalink, check whether that `(locale, fortuneId, cow)` exists in the published animated index. If yes, open that animated scene directly; if not, show a clean fallback notice pointing to today's animated fortune (or optionally show the text card — see open question 4).

---

## 4. Private owner panel (terminal core + manual generation)

### Moving the current terminal page to private

The current `webfortune` web app (the simulated terminal with `#cow`, `#command`, locale/category/cow/length/`cowthink` selectors, daily toggle, Copy, and Copy screenshot) moves behind **Cloudflare Access** at a private origin such as `https://studio.webfortune.app` (or a protected route prefix).

Why this works cleanly:

- The owner keeps the exact browsing, filtering, and discovery workflow already built in `web/` to hunt for funny, visual short fortunes across all 4 locales.
- Public visitors see a cohesive animated-first product instead of two competing UIs.
- Moving the terminal UI into a separate entry point (e.g., Vite multi-page build or dedicated private deploy artifact) keeps studio JavaScript out of the public bundle.

### Studio workflow: browse → draft → review → publish

Inside the private panel, a **Studio drawer / action bar** sits beside the existing terminal controls:

1. **Select candidate:** Use the existing terminal controls (locale, category, cow, `length=short`, speech/thought bubble, "Another fortune") to pick a fortune that fits the 160-byte short eligibility rule and has strong visual storytelling potential.
2. **Author beat sheet:**
   - Pre-fills the fixed **style bible** and the selected cow's **character card** (if one exists) automatically.
   - Displays the fortune text for reference **only to the human author** — never automatically injected into image prompts.
   - Provides 4 short beat fields (Beat 1–4) plus optional shake beat / timing toggle and localized `alt` summary.
3. **Manual trigger ("Generate draft"):**
   - Sends `POST /studio/jobs` (authenticated via Cloudflare Access) with `{ locale, fortuneId, category, cow, think, styleVersion, beats }`.
   - The Worker validates the payload, checks eligibility (`≤ 160` UTF-8 bytes), records a `pending` job, and dispatches the async runner.
   - The panel polls or refreshes job status (`pending` → `generating` → `draft_ready` / `failed`).
4. **Review & re-roll:**
   - When `draft_ready`, the panel loads the 4 draft keyframes from `R2 drafts/` into the exact same 9:16 preview player with the live ≥ 64 px caption overlay.
   - Owner inspects against the review checklist (section 5): no stray text, consistent character/props, safe for public/TikTok.
   - If 1 of the 4 frames has text or drifts off-model, the owner can click **Re-roll frame N** (regenerating only that frame instead of all 4).
5. **Publish or schedule daily:**
   - Owner picks a target **publish date** (`YYYY-MM-DD`, defaulting to the next unscheduled day for that locale) and clicks **Publish / Schedule**.
   - Worker promotes the 4 frames + `manifest.json` from `drafts/{jobId}/` to `scenes/v1/{locale}/{YYYY-MM-DD}/`, updates the published index (only exposing dates `≤ today UTC` publicly, or filtering by date at read time), and marks the job `published`.
   - This allows batch-creating a week of daily scenes in one session while still releasing 1 fresh scene per language each day at `00:00 UTC`.

### Async execution options for the manual trigger

Because a 4-frame generation run makes ~10–15 upstream model calls and frequently hits transient HTTP 503 capacity errors, **generation must not run inside a single synchronous Worker HTTP handler**. Two clean runner options exist:

| Option | How it works | Pros | Tradeoffs |
| --- | --- | --- | --- |
| **Option 1: Cloudflare Workflows** | Worker triggers a Cloudflare Workflow instance with durable per-frame steps (`step.do` with exponential backoff on 503) calling a paid image API (e.g., Gemini API key in Worker secret) and writing frames directly to R2. | All-in-Cloudflare; native R2 binding; built-in retries and state; fast feedback in the studio UI. | Requires a server-side API key/billing; no `ffmpeg` for server-side MP4 (relies on client-side export or separate encode step). |
| **Option 2: GitHub Actions (`workflow_dispatch`) / Local Runner** | Studio Worker dispatches a GitHub Actions workflow (or pushes a job picked up by a local runner) that calls the image model, optionally runs `ffmpeg` to render a 1080×1920 MP4, and uploads draft artifacts to R2 via S3 API. | Can run `ffmpeg` for ready-to-download TikTok MP4s; can reuse existing Python/PIL pipeline; keeps heavy compute off Workers. | Slightly higher latency (runner startup); needs a scoped dispatch token or R2 write credentials in CI/runner secrets. |

**Recommendation:** Start with whichever runner matches the owner's preferred image quota (Option 1 if moving to a Gemini API key in Cloudflare; Option 2 if keeping the Python/PIL + `ffmpeg` pipeline or offline quota). Both write the exact same `drafts/{jobId}/` format into R2, so the studio UI and public site are decoupled from the runner choice.

---

## 5. Art sourcing, prompt rules, and review

### Corpus reference (from pinned Debian packages)

Counts from `scripts/generate-worker-assets.mjs` against `scripts/debian-fortune-packages.json`:

| Locale | Databases | Fortunes | `short` (≤ 160 UTF-8 bytes) | `long` |
| --- | ---: | ---: | ---: | ---: |
| `en` | 43 | 15,217 | 11,065 | 4,152 |
| `de` | 33 | 17,252 | 12,544 | 4,708 |
| `es` | 25 | 10,787 | 9,827 | 960 |
| `pt` | 1 (`brasil`) | 2,510 | 2,278 | 232 |
| **All** | **102** | **45,766** | **35,714** | **10,052** |

There are **47** cow files (appendix). At 1 daily fortune per language, the short corpus alone covers over **6 years of `pt`**, **26 years of `es`**, **30 years of `en`**, and **34 years of `de`** without ever repeating a fortune.

### Style bible & character consistency

Every prompt starts with the same fixed style block:

- Warm painterly cartoon, storybook illustration.
- Rich saturated colours, soft cinematic light, slight film grain.
- Portrait 9:16 (accept aspect ratio within 2% of `9/16`, e.g., 768×1376 or 1080×1920; reject mismatches so characters are never cropped).
- **Zero text:** no letters, numerals, watermarks, logos, signatures, or speech bubbles.
- Each allowed cow has one fixed **character card** stored in the repo (shared for size variants like `pony` / `pony-smaller`). Named third-party characters (`hellokitty`, `vader`, `calvin`, etc.) remain excluded until explicitly approved.

### Fortune text stays out of the prompt

The image prompt describes the **visual beats** authored in the studio, never the raw fortune string. The fortune text is rendered later as DOM and canvas text (section 7).

### Safety and corpus exclusions

Even without Debian's offensive fortune sets, some databases (`ethnic`, `drugs`, `men-women`, `ascii-art`, `asciiart`, large quotation sets like `zitate`/`literature`, and the `cock` cow file) are poor fits for cartoon illustration. Because every scene is manually picked and reviewed by the owner in the private studio, selection is strictly opt-in—nothing outside the owner's explicit choice is ever sent to an image model or published.

### Human review checklist (enforced in the studio before Publish)

- No text, letters, logos, or speech bubbles in any frame.
- Creature and recurring props match the character card across all 4 frames.
- Visual beats match the fortune without adding unintended targets.
- Suitable for both `webfortune.app` and TikTok.

---

## 6. Storage, cost, and caching math

Prices are not stated here; multiply counts by current provider rate cards before committing spend.

### Planning assumptions (not measurements or prices)

| Symbol | Value | Notes |
| --- | --- | --- |
| `L` | 4 | Active locales (`en`, `de`, `es`, `pt`) |
| `K` | 4 | Keyframes per scene |
| `calls_per_kept` | `3.25` | Observed on the 25 Nov run (`13 / 4`, including 6 HTTP 503s) |
| `J` | 200 KiB | Planning assumption for one 768×1376 painterly JPEG |
| `V` | 3 MiB | Optional planning assumption if a pre-rendered silent 1080×1920 MP4 is also stored in R2 |

### Daily curated model vs. corpus-scale model

| Scope | Scenes (`N`) | Images (`N × 4`) | Keyframe storage (`J = 200 KiB`) | Optional MP4 storage (`V = 3 MiB`) | Est. image calls (`× 3.25`) |
| --- | ---: | ---: | ---: | ---: | ---: |
| **1 day (4 locales)** | 4 | 16 | 3.1 MiB | 12 MiB | ~52 |
| **1 month (30 days × 4)** | 120 | 480 | 93.8 MiB | 360 MiB | ~1,560 |
| **1 year (365 days × 4)** | 1,460 | 5,840 | **1.11 GiB** | **4.28 GiB** | ~18,980 |
| *5 years (1,825 days × 4)* | *7,300* | *29,200* | *5.57 GiB* | *21.39 GiB* | *~94,900* |
| *Old full-corpus (short × 47 cows)* | *1,678,558* | *6,714,232* | *1,280.6 GiB* | *—* | *~21,821,254* |

Key takeaway: **1 year of daily bespoke animated fortunes across all 4 languages is ~1.11 GiB of keyframes (or ~5.4 GiB including pre-rendered MP4s)** — comfortably inside Cloudflare R2's 10 GB/month free storage tier, with zero egress bandwidth charges.

### Cloudflare persistent storage layout

#### R2 bucket (`webfortune-scenes`)

Published assets (immutable per revision, long-lived cache):

```text
scenes/v1/{locale}/{YYYY-MM-DD}/manifest.json
scenes/v1/{locale}/{YYYY-MM-DD}/frame-1.jpg
scenes/v1/{locale}/{YYYY-MM-DD}/frame-2.jpg
scenes/v1/{locale}/{YYYY-MM-DD}/frame-3.jpg
scenes/v1/{locale}/{YYYY-MM-DD}/frame-4.jpg
scenes/v1/{locale}/{YYYY-MM-DD}/clip.mp4        # optional, if pipeline pre-renders MP4
scenes/v1/index.json                            # published archive index (if not using D1)
```

Private drafts (never exposed on public routes, cleaned up on publish or TTL lifecycle rule):

```text
drafts/{jobId}/meta.json
drafts/{jobId}/frame-1.jpg
drafts/{jobId}/frame-2.jpg
drafts/{jobId}/frame-3.jpg
drafts/{jobId}/frame-4.jpg
```

#### Metadata index (`index.json` in R2 vs. D1)

Each published scene entry needs only lightweight metadata:

```json
{
  "date": "2026-12-01",
  "locale": "de",
  "fortuneId": "murphy-38",
  "category": "murphy",
  "cow": "kangaroo",
  "think": false,
  "styleVersion": "v1",
  "assetPrefix": "scenes/v1/de/2026-12-01",
  "hasClip": false
}
```

- **Start with `scenes/v1/index.json` in R2** (edge-cached for e.g. 5 minutes, purged/updated on publish). At ~200 bytes per entry, an entire year (1,460 entries) is ~290 KB (~40 KB gzipped) — one fast request gives the client the complete list of available dates, cows, and categories for instant filtering with zero extra database operations.
- **Move to Cloudflare D1** (SQLite) only if the archive grows past several thousand entries, needs server-side search/pagination, or needs multi-writer studio job tracking beyond simple R2 draft metadata.
- **Scheduled future dates:** Keep scheduled scenes either in a private `scheduled/` prefix promoted daily by a **Cloudflare Cron Trigger** at `00:00 UTC`, or filtered out of public `index.json` until `date <= today_utc`. Promoting via a tiny daily Cron Trigger is cleanest because the public `index.json` never leaks upcoming dates.

### Caching and rate limiting

- Published keyframes and manifests are immutable under their versioned prefix and can be served with `cache-control: public, max-age=31536000, immutable` via a first-party custom domain (e.g., `https://scenes.webfortune.app`) or through the Worker using the Workers Cache API (`https://scene.cache.webfortune.invalid/scene/v{style}/...`).
- `index.json` uses a short edge TTL (e.g., `cache-control: public, max-age=300`) and is purged on publish or daily Cron rollover.
- Public read routes reuse `RATE_LIMITER` (50 req / 10 s / IP) when proxied through the Worker; studio write/trigger routes are behind Cloudflare Access and carry their own conservative daily/per-hour generation guardrails so an accidental double-click cannot run away with image quota.

---

## 7. Clip rendering and text integrity

### Export geometry and timing

- **Dimensions:** 1080×1920 (exact 9:16), 30 fps, 10.0 s (300 frames), silent.
- **Safe area:** 72 px left/right inset; caption and credit sit above the bottom 240 px so phone chrome and TikTok overlays never cover the fortune.
- **Caption floor:** **64 px minimum** at 1080×1920 (~23 CSS px on a 390-wide phone); prefer 72–80 px when line count allows. Never shrink below 64 px.
- **Timing:**
  - `0.0–1.6 s`: Catppuccin Mocha terminal bar types `commandText()` (`fortune {category} | cowsay -f {cow}` or `cowthink`).
  - `0.0–10.0 s`: 4 keyframes with Ken Burns pan/zoom, ~0.4 s crossfades, and an optional shake only when `manifest.json` specifies a beat and timestamp.
  - After command: caption types at ≤ 30 chars/s only if full text stays visible for ≥ 2.5 s; otherwise appears in full immediately.

### Client-side rendering vs. optional pre-rendered MP4

- **Default playback & PNG export:** Rendered in the browser from the 4 keyframes + `manifest.json` + fortune text from the manifest/API, using the vendored JetBrains Mono font (`document.fonts.load` before drawing).
- **Video download encode order (client-side):**
  1. If `hasClip: true` (pipeline pre-rendered a verified `clip.mp4` in R2 using the same safe-area & ≥ 64 px rules), download/share that `video/mp4` directly — guarantees iOS/TikTok compatibility everywhere without client-side WebCodecs quirks.
  2. Otherwise, encode client-side via `VideoEncoder` (WebCodecs H.264 + vendored MP4 muxer) → `MediaRecorder` `video/mp4` (Safari) → `MediaRecorder` `video/webm` (download-only) → PNG still only.
- Draw one frame at a time when encoding in the browser (avoid buffering 300 uncompressed 8 MiB frames).

### Verbatim text rules

- Render the fortune string verbatim with `textContent` in DOM and `fillText` on canvas. Never interpolate into HTML, never Unicode-normalize (`ß`, `äöü`, `á`, `ã`, `ç`, `ñ` stay exact), never translate.
- Wrap on Unicode whitespace; preserve explicit newlines in the fortune as hard breaks; expand tabs to 4 spaces; never hyphenate or ellipsize.
- Enforce the **≤ 160 UTF-8 bytes** (`length=short`) and **≥ 64 px fit** checks inside the private studio *before* allowing generation, so an uncaptionable fortune is never sent to the image model.

---

## 8. Permalinks, sharing, and Open Graph

### Public URL parameters

Keep query parameters compact and canonical:

- Daily archive permalink: `/?locale=de&date=2026-12-01`
- Fortune-pinned permalink (also resolves published scenes): `/?locale=de&cow=kangaroo&category=murphy&fortune=murphy-38`
- Filter state (optional, non-breaking): `/?locale=de&cow=kangaroo`

Sharing a daily scene pins the specific `date` (and/or `fortune` ID) so the shared link always reopens that exact animated fortune even after midnight UTC rollover.

### Share payload

- **Share scene:** Calls `navigator.share` with `{ title: "webfortune", text: "{fortune}\n\n{permalink}", url: "{permalink}", files: [mp4OrPngFile] }` when `navigator.canShare({ files })` accepts it; falls back to text + permalink otherwise.
- **Open Graph (`og:image`, `og:url`):**
  - Keep `og:image` as the 1200×1200 card from `GET /og.png` (or a dedicated composed preview image that includes the fortune text — never a raw text-free keyframe).
  - Update `worker/src/preview.rs` only after confirming production routes (`webfortune.app/*` in `worker/wrangler.jsonc` vs `docs/deployment.md`).

---

## 9. i18n

All four locales (`en`, `de`, `es`, `pt`) stay first-class in both the public animated UI and daily publishing cadence. New UI strings live in the locale map alongside existing keys (reusing `headlineFirst` / `headlineSecond` + `moo` for the credit line):

| Key | en | de | es | pt |
| --- | --- | --- | --- | --- |
| `dailySceneTitle` | Today's animated fortune | Heutiger animierter Spruch | Fortuna animada de hoy | Fortuna animada de hoje |
| `archiveFilterCow` | Character | Figur | Personaje | Personagem |
| `archiveFilterCategory` | Topic | Thema | Tema | Tema |
| `archiveFilterDate` | Date | Datum | Fecha | Data |
| `archiveAll` | All | Alle | Todos | Todos |
| `scenePlay` | Play | Abspielen | Reproducir | Reproduzir |
| `scenePause` | Pause | Pause | Pausa | Pausar |
| `sceneStill` | Still image | Standbild | Imagen fija | Imagem estática |
| `sceneDownloadClip` | Download clip | Clip herunterladen | Descargar clip | Baixar clipe |
| `sceneDownloadStill` | Download image | Bild herunterladen | Descargar imagen | Baixar imagem |
| `sceneShare` | Share scene | Szene teilen | Compartir escena | Partilhar cena |
| `sceneClipUnavailable` | This browser can save the image. It cannot build the clip. | Dieser Browser kann das Bild speichern, den Clip aber nicht erzeugen. | Este navegador puede guardar la imagen, pero no crear el clip. | Este navegador pode salvar a imagem, mas não monta o clipe. |
| `sceneReduced` | Motion is off. Showing a still image. | Bewegung ist aus. Ein Standbild wird gezeigt. | El movimiento está desactivado. Se muestra una imagen fija. | O movimento está desligado. Mostrando uma imagem estática. |
| `sceneArchiveEmpty` | No animated fortunes published for this language yet. | Für diese Sprache gibt es noch keine animierten Sprüche. | Todavía no hay fortunas animadas para este idioma. | Ainda não há fortunas animadas para este idioma. |

The terminal command bar is never translated. Private studio controls can stay English-only since they are owner-only.

---

## 10. Accessibility and reduced motion

- Keep the fortune text in a real DOM caption element (`aria-live="polite"` on scene change) and connect the 9:16 stage via `aria-describedby`.
- Use the studio-authored `alt` description from `manifest.json` to describe the illustrated picture; keep the fortune text in the caption, not duplicated inside `alt`.
- Check `window.matchMedia("(prefers-reduced-motion: reduce)")` in script (CSS rules alone do not stop `requestAnimationFrame` or `<video>`):
  - Disable Ken Burns, shake, typing animation, and autoplay.
  - Display the composed still with the full caption and full command immediately, announcing `sceneReduced`.
  - Keep Download image and explicit Download clip buttons available.
- Maintain Catppuccin Mocha `#1e1e2e` high-opacity caption backing with `#cdd6f4` text so contrast never depends on painting brightness.

---

## 11. Security, privacy, and CSP

### Public site CSP

Starting from `worker/html-security-headers.txt`:

- Add the single first-party R2 asset origin (e.g., `https://scenes.webfortune.app`) to `img-src` (and `connect-src` for `manifest.json` / `index.json` if not served from `api.webfortune.app`).
- Add `media-src 'self' blob: https://scenes.webfortune.app` only when `<video>` playback or pre-rendered MP4s are enabled.
- Add `worker-src 'self'` if a same-origin module worker is used for client-side video encoding (never `worker-src blob:`).
- **Never** add third-party image-model origins, CDNs, or public `r2.dev` buckets to CSP.

### Private studio isolation & access control

- **Edge authentication:** Gate `studio.webfortune.app` (and `/studio/*` Worker API routes) with **Cloudflare Access** restricted exclusively to the owner's identity.
- **Defense in depth:** Every mutating Worker endpoint (`/studio/jobs`, `/studio/reroll`, `/studio/publish`) must independently verify the `Cf-Access-Jwt-Assertion` JWT signature and audience (`AUD`) against the Cloudflare Access certs endpoint — never trust hostname or path alone.
- **No search indexing or public leakage:** Send `X-Robots-Tag: noindex, nofollow` and `cache-control: no-store` on all studio HTML, API, and draft asset responses. Keep `drafts/` completely unreachable from the public `scenes.webfortune.app` host.
- **Secret isolation:** Image provider API keys and dispatch tokens live only in Worker encrypted secrets or runner secrets — never in `VITE_*` variables, `wrangler.jsonc` `vars`, or client bundles.
- **No SSRF / path traversal:** Scene fetches resolve strictly from validated `(locale, YYYY-MM-DD)` or `index.json` entries against the fixed first-party origin; query parameters never become arbitrary fetch URLs.

### Privacy and analytics

- Keep GA4 strictly behind `webfortune-analytics=granted` (`web/analytics.js`).
- Never attach fortune text, fortune IDs, permalinks, or studio prompt text to analytics events.
- Do not load analytics on the private studio at all.

---

## 12. Analytics events (public animated site)

Consent rules stay unchanged. New public events (all sanitized by `web/analytics.js`, attaching `locale`, `category`, `cow` context only):

| Event | When | Params |
| --- | --- | --- |
| `scene_view` | Daily or archive scene loads | `reason`: `daily`, `archive`, `filter`, `permalink`; `result`: `ready`, `reduced_motion`, `empty` |
| `scene_play` | Visitor starts playback or views reduced-motion still | `result`: `played`, `still` |
| `scene_download` | Download finishes or fails | `format`: `png`, `mp4`, `webm`; `result`: `downloaded`, `failed` |
| `scene_share` | Share settles | `format`: `mp4`, `webm`, `png`, `url`; `result`: `shared`, `cancelled`, `failed`, `files_unsupported` |

Register `format` as an event-scoped custom dimension in GA4 alongside existing dimensions (`locale`, `category`, `cow`, `reason`, `result`).

---

## 13. Testing

- **Unit tests (`npm test`):**
  - Growing-filter derivation from `index.json`: empty index, single scene per locale (filters stay minimal), multi-day multi-cow archive (filters expand accurately without dead options).
  - Daily date selection + fallback to latest published date for a locale.
  - Short-fortune byte-length gate (`≤ 160` UTF-8 bytes, including `murphy-38` at 113 bytes with `ß`) and verbatim whitespace-only caption wrapping.
  - Studio beat-sheet validation (rejects missing beats or > 160-byte fortunes before dispatch).
- **Worker Rust tests (`cargo test`):**
  - Cloudflare Access JWT verification rejects missing, malformed, or wrong-audience tokens on `/studio/*` routes.
  - Path/date/locale validation rejects traversal and unknown locales when reading/promoting R2 keys.
  - Daily rollover / index filtering never exposes future-scheduled dates or `drafts/` keys publicly.
- **Playwright tests (`npm run test:e2e`):**
  - Public animated page renders today's mocked scene on desktop (`1280×800`) and mobile (`390×844`), updates growing filters cleanly, respects `prefers-reduced-motion`, downloads PNG/stubbed clip, and keeps strict CSP (no `unsafe-inline`, no third-party image hosts).
  - Private studio bundle renders the terminal core + generation controls against mocked `/studio/*` endpoints.

---

## 14. Phased rollout

Each milestone is shippable without breaking the existing Worker API or leaving visitors on an empty page.

### M0 — Spec (this PR)

Agree on the public/private split, storage layout, runner choice, and open questions. No code or infra changes.

### M1 — Cloudflare R2 storage + Public Animated Player (seeded)

- Provision R2 bucket (`webfortune-scenes`) and first-party read hostname (`scenes.webfortune.app`), plus Worker read/index endpoints.
- Seed initial manually reviewed scenes (at least 1 per locale: `en`, `de`, `es`, `pt`, starting with `de` / `kangaroo` / `murphy-38`).
- Build the animated 9:16 player, ≥ 64 px caption renderer, PNG/MP4 download, share sheet, reduced motion, and progressive data-driven filters.
- Verify on staging before swapping `webfortune.app` from the terminal page to the animated page.

### M2 — Private Terminal Studio (behind Cloudflare Access)

- Move the current terminal-simulated web app to `studio.webfortune.app`, protected by Cloudflare Access + Worker JWT verification.
- Add studio review UI: inspect `drafts/` in R2, check caption fit at ≥ 64 px, and promote/schedule a draft to `scenes/v1/{locale}/{YYYY-MM-DD}/` (updating `index.json` + daily `00:00 UTC` Cron promotion).
- Cut over `webfortune.app` to the public animated page once M1 and M2 are verified.

### M3 — Manual Generation Trigger & Frame Re-roll

- Wire the studio's "Generate draft" and "Re-roll frame N" buttons to the chosen async runner (Cloudflare Workflows or GitHub Actions / local runner).
- Store character cards + style bible in the repo so studio prompts stay consistent across days.

### M4 — Optional Pre-rendered MP4s & Richer Archive Browsing

- Optionally render and store 1080×1920 `clip.mp4` during the studio pipeline for instant iOS/TikTok sharing on all browsers.
- Move `index.json` to Cloudflare D1 if the archive outgrows a single JSON index or needs richer search/pagination.

---

## 15. Open questions

1. **Async generation runner:** Prefer **Cloudflare Workflows** calling a paid Gemini API key directly from Cloudflare, or **GitHub Actions / local runner** (which can also run `ffmpeg` for pre-rendered MP4s and reuse the Python/PIL pipeline)?
2. **Pre-rendered MP4s in R2 vs. client-side encoding only:** Storing a ~3 MiB `clip.mp4` per scene (~4.3 GiB/year across 4 locales) makes iOS/TikTok sharing 100% reliable without WebCodecs limits, while keyframes-only keeps storage at ~1.1 GiB/year. Which should M1/M3 target?
3. **Metadata index store:** Start with a single edge-cached `scenes/v1/index.json` in R2 (~290 KB/year) and migrate to D1 later, or start directly on Cloudflare D1?
4. **Public API (`api.webfortune.app`) and legacy permalinks:** When the public web UI switches to the animated page and the terminal moves to `studio.webfortune.app`, should `api.webfortune.app` remain publicly callable for CLI/API users and `/og.png` previews, and how should an old `/?fortune=...` link behave if that fortune has no animated scene yet (show a fallback message pointing to today's daily scene, or render a read-only ASCII card)?
5. **Studio URL & deployment:** Prefer a dedicated subdomain (`studio.webfortune.app` behind Cloudflare Access, hosted via Cloudflare Pages/Workers Assets) or a path under `webfortune.app/studio`? (A dedicated subdomain keeps GitHub Pages purely public and makes Access policies and CSP cleaner.)
6. **Cow allow-list:** Confirm which cows from the appendix may be illustrated in daily scenes (generic creatures first vs. named characters like `vader`, `hellokitty`, `tux`).
7. **Typeface & caption floor:** Confirm JetBrains Mono (already vendored) at ≥ 64 px floor (72–80 px preferred), silent clips, and shake only when specified in `manifest.json`.
8. **Production routes (`worker/wrangler.jsonc` vs `docs/deployment.md`):** Confirm whether `webfortune.app/*` is currently routed through the Worker in production, as that determines whether Worker-side HTML rewriting (`og:url` / `og:image`) is active today.

---

### Appendix: cow files shipped today

47 names from cowsay `3.03+dfsg2-8`, as `generate` emits them. The split below is a proposal for question 6, not a legal opinion.

| Proposal | Cow files |
| --- | --- |
| Generic creature (1 character card each) | `default` (cow; `cower` reuses it), `bud-frogs`, `bunny`, `dragon`, `duck`, `elephant` (`elephant-in-snake` only if kept generic), `fox`, `gnu`, `kangaroo`, `koala`, `moose`, `pony` (`pony-smaller` reuses it), `sheep`, `stegosaurus`, `turkey`, `turtle` |
| Hold until the owner decides | `apt`, `calvin`, `cheese`, `cock`, `daemon`, `dragon-and-cow`, `eyes`, `flaming-sheep`, `ghostbusters`, `hellokitty`, `kiss`, `kosh`, `luke-koala`, `mech-and-cow`, `milk`, `moofasa`, `ren`, `skeleton`, `snowman`, `stimpy`, `suse`, `three-eyes`, `tux`, `unipony`, `unipony-smaller`, `vader`, `vader-koala`, `www` |
