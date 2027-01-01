export const SHORT_FORTUNE_MAX_BYTES = 160;
export const SCENE_DURATION_MS = 10_000;
export const SCENE_BEAT_COUNT = 4;
export const EXPORT_WIDTH = 1080;
export const EXPORT_HEIGHT = 1920;
export const CAPTION_MIN_PX = 64;
export const CAPTION_CANDIDATE_SIZES = [80, 76, 72, 68, 64];
export const SAFE_INSET_X = 72;
export const SAFE_BOTTOM_PX = 240;
export const SUPPORTED_LOCALES = ["en", "de", "es", "pt"];
export const PLAYBACK_RATES = [0.5, 1, 1.5, 2];

export const STYLE_BIBLE =
  "Warm painterly cartoon storybook illustration, rich saturated colors, soft cinematic light, slight film grain, portrait 9:16 composition. Absolutely no text, letters, numerals, watermarks, logos, signatures, or speech bubbles.";

export const CHARACTER_CARDS = {
  default:
    "A charming expressive cream-and-brown cartoon cow with big warm eyes, small horns, and a tiny brass bell.",
  "bud-frogs":
    "Three lively green cartoon tree frogs with bright golden eyes sitting together on mossy stones.",
  bunny:
    "A fluffy warm-gray cartoon rabbit with tall expressive ears and a bright neckerchief.",
  dragon:
    "A friendly emerald-green storybook cartoon dragon with small golden wings and soft smoke puffs.",
  duck:
    "A cheerful round mallard cartoon duck with a bright orange beak and expressive eyebrows.",
  elephant:
    "A gentle slate-blue cartoon elephant with big floppy ears and a curious upturned trunk.",
  fox:
    "A clever rust-orange cartoon fox with a bushy white-tipped tail and bright amber eyes.",
  gnu:
    "A sturdy shaggy-maned cartoon wildebeest with curved horns and a dry, deadpan expression.",
  kangaroo:
    "A warm chestnut-brown cartoon kangaroo with tall ears, expressive eyes, and a mischievous grin.",
  koala:
    "A sleepy silver-gray cartoon koala with fluffy round ears clinging near eucalyptus branches.",
  moose:
    "A tall mahogany-brown cartoon moose with broad antlers and a calm, deadpan expression.",
  pony:
    "A compact golden-chestnut storybook pony with a flowing mane and bright expressive eyes.",
  sheep:
    "A cloud-fluffy cream cartoon sheep with a charcoal face and curious bright eyes.",
  stegosaurus:
    "A friendly sage-green cartoon stegosaurus with warm ochre back plates and a gentle smile.",
  turkey:
    "A plump chestnut cartoon turkey with fanned autumn-colored tail feathers and bright eyes.",
  turtle:
    "A calm olive-green cartoon turtle with a warm patterned shell and an unhurried smile.",
};

const encoder = new TextEncoder();

export function utf8ByteLength(text) {
  return encoder.encode(String(text ?? "")).length;
}

export function isShortFortuneEligible(text) {
  const value = String(text ?? "");
  return value.trim().length > 0 && utf8ByteLength(value) <= SHORT_FORTUNE_MAX_BYTES;
}

export function isValidIsoDate(date) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return false;
  }
  const [y, m, d] = date.split("-").map(Number);
  if (y < 2020 || y > 2100 || m < 1 || m > 12 || d < 1) return false;
  const check = new Date(Date.UTC(y, m - 1, d));
  return (
    check.getUTCFullYear() === y &&
    check.getUTCMonth() === m - 1 &&
    check.getUTCDate() === d
  );
}

export function utcToday(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

/**
 * Wrap verbatim fortune text on Unicode whitespace without hyphenating,
 * splitting words, or normalizing characters (e.g. `ß` and accents remain exact).
 */
export function wrapCaptionLines(text, maxCharsPerLine) {
  const limit = Math.max(1, Math.floor(maxCharsPerLine));
  const raw = String(text ?? "").replace(/\r\n?/g, "\n").replace(/\t/g, "    ");
  const paragraphs = raw.split("\n");
  const lines = [];
  let fits = true;

  for (const paragraph of paragraphs) {
    const trimmed = paragraph.trim();
    if (!trimmed) {
      if (lines.length > 0) lines.push("");
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = "";
    for (const word of words) {
      const wordLen = [...word].length;
      if (wordLen > limit) {
        fits = false;
      }
      if (!current) {
        current = word;
      } else if ([...current].length + 1 + wordLen <= limit) {
        current = `${current} ${word}`;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
  }

  return { fits, lines };
}

/**
 * Choose the largest JetBrains Mono caption size >= 64 px (at 1080x1920 export)
 * that fits cleanly inside the caption safe region without clipping.
 */
export function pickCaptionLayout(text) {
  if (!isShortFortuneEligible(text)) {
    return { eligible: false, fontSize: CAPTION_MIN_PX, lines: [], lineHeight: 0 };
  }
  const innerWidth = EXPORT_WIDTH - SAFE_INSET_X * 2 - 72; // 36px bubble padding each side
  const maxCaptionHeight = 760; // leaves generous room for art, terminal bar, and bottom 240px safe area

  for (const fontSize of CAPTION_CANDIDATE_SIZES) {
    const charWidth = fontSize * 0.6;
    const maxChars = Math.floor(innerWidth / charWidth);
    const { fits, lines } = wrapCaptionLines(text, maxChars);
    const lineHeight = Math.round(fontSize * 1.32);
    const totalHeight = lines.length * lineHeight;
    if (fits && lines.length > 0 && totalHeight <= maxCaptionHeight) {
      return { eligible: true, fontSize, lines, lineHeight };
    }
  }

  return { eligible: false, fontSize: CAPTION_MIN_PX, lines: [], lineHeight: 0 };
}

const HIGHLIGHT_STOPWORDS = new Set([
  "the", "and", "that", "this", "with", "from", "have", "your", "will", "make", "than",
  "into", "about", "there", "their", "would", "could", "should", "when", "what", "which",
  "para", "como", "mais", "muito", "pode", "pelo", "pela", "isso", "essa", "esse",
  "este", "esta", "sobre", "entre", "ainda", "sempre", "nunca", "porque", "quando", "quem",
  "pero", "todo", "toda", "todos", "esos", "esas", "donde", "cuando", "quien", "tiene",
  "hacer", "puede", "solo", "mucho",
  "nicht", "eine", "einen", "einem", "einer", "dass", "aber", "oder", "auch", "noch", "nach",
  "wird", "sind", "sein", "haben", "kann", "wenn", "weil", "mehr", "sehr", "uber", "durch",
]);

function normalizeHighlightToken(word) {
  return String(word ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]/gu, "")
    .toLowerCase();
}

/**
 * Split a verbatim fortune into `{ quote, attribution }` when it ends with a
 * standard fortune(6) attribution line (`-- Author` or `— Author`), without
 * normalizing characters in either part.
 */
export function splitFortuneAttribution(text) {
  const normalized = String(text ?? "").replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  while (lines.length > 0 && lines[lines.length - 1].trim() === "") {
    lines.pop();
  }
  while (lines.length > 0 && lines[0].trim() === "") {
    lines.shift();
  }
  if (lines.length < 2) {
    return { quote: lines.join("\n").trim(), attribution: "" };
  }

  const isAttributionStart = (line) => /^(?:--|—)\s+\S/.test(line.trim());

  let attrStart = -1;
  if (isAttributionStart(lines[lines.length - 1])) {
    attrStart = lines.length - 1;
  } else if (
    lines.length >= 3 &&
    /^\s+/.test(lines[lines.length - 1]) &&
    isAttributionStart(lines[lines.length - 2])
  ) {
    attrStart = lines.length - 2;
  }

  if (attrStart <= 0) {
    return { quote: lines.join("\n").trim(), attribution: "" };
  }

  const quoteLines = lines.slice(0, attrStart);
  while (quoteLines.length > 0 && quoteLines[quoteLines.length - 1].trim() === "") {
    quoteLines.pop();
  }
  if (quoteLines.length === 0) {
    return { quote: lines.join("\n").trim(), attribution: "" };
  }

  const attribution = lines
    .slice(attrStart)
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ");

  return {
    quote: quoteLines.join("\n"),
    attribution,
  };
}

/**
 * Select up to 2 non-adjacent impactful word indices for warm-gold emphasis,
 * matching the heuristic used by the vertical clip renderer.
 */
export function pickHighlightIndices(words, explicitHighlights = null) {
  if (!Array.isArray(words) || words.length === 0) {
    return new Set();
  }
  if (explicitHighlights && explicitHighlights.length > 0) {
    const normExplicit = new Set(
      Array.from(explicitHighlights, (w) => normalizeHighlightToken(w)).filter(Boolean),
    );
    const hits = new Set();
    words.forEach((word, idx) => {
      const clean = normalizeHighlightToken(word);
      if (clean && normExplicit.has(clean)) {
        hits.add(idx);
      }
    });
    if (hits.size > 0) return hits;
  }

  const scored = [];
  const midpoint = Math.floor(words.length / 2);
  words.forEach((word, idx) => {
    const clean = normalizeHighlightToken(word);
    if (clean.length < 5 || HIGHLIGHT_STOPWORDS.has(clean)) {
      return;
    }
    const posBonus = idx >= midpoint ? 1.5 : 0;
    scored.push({ score: clean.length + posBonus, idx });
  });

  scored.sort((a, b) => b.score - a.score || b.idx - a.idx);

  const chosen = new Set();
  for (const item of scored) {
    let adjacent = false;
    for (const c of chosen) {
      if (Math.abs(item.idx - c) <= 1) {
        adjacent = true;
        break;
      }
    }
    if (adjacent) continue;
    chosen.add(item.idx);
    if (chosen.size >= 2) break;
  }
  return chosen;
}

export function commandForScene({ category = "", cow = "default", think = false } = {}) {
  const fortunePart = category ? `fortune ${category}` : "fortune";
  const tool = think ? "cowthink" : "cowsay";
  const cowPart = cow && cow !== "default" ? `${tool} -f ${cow}` : tool;
  return `${fortunePart} | ${cowPart}`;
}

export function filterPublishedScenes(scenes, todayUtc = utcToday()) {
  if (!Array.isArray(scenes)) return [];
  return scenes
    .filter(
      (item) =>
        item &&
        typeof item === "object" &&
        SUPPORTED_LOCALES.includes(item.locale) &&
        isValidIsoDate(item.date) &&
        item.date <= todayUtc &&
        typeof item.fortuneId === "string" &&
        item.fortuneId.length > 0,
    )
    .slice()
    .sort((a, b) => b.date.localeCompare(a.date) || a.locale.localeCompare(b.locale));
}

/**
 * Derive progressive filters strictly from published scenes so early days stay
 * clean and new options appear automatically as daily scenes accumulate.
 */
export function deriveGrowingFilters(publishedScenes, activeLocale) {
  const localeSet = new Set(publishedScenes.map((s) => s.locale));
  const locales = SUPPORTED_LOCALES.filter((id) => localeSet.has(id));
  const effectiveLocale = locales.includes(activeLocale)
    ? activeLocale
    : locales[0] || activeLocale || "en";

  const localeScenes = publishedScenes.filter((s) => s.locale === effectiveLocale);
  const dates = [...new Set(localeScenes.map((s) => s.date))].sort((a, b) =>
    b.localeCompare(a),
  );
  const cows = [...new Set(localeScenes.map((s) => s.cow).filter(Boolean))].sort();
  const categories = [
    ...new Set(localeScenes.map((s) => s.category).filter(Boolean)),
  ].sort();

  return {
    effectiveLocale,
    locales,
    dates,
    cows,
    categories,
    totalInLocale: localeScenes.length,
    showDateFilter: dates.length >= 2,
    showCowFilter: cows.length >= 2,
    showCategoryFilter: categories.length >= 2,
    showSurprise: localeScenes.length >= 3,
  };
}

/**
 * Select the active published scene, honoring optional date/cow/category filters
 * and legacy `?fortune=` permalinks with clean fallback metadata.
 */
export function selectActiveScene(
  publishedScenes,
  { locale = "en", date = "", cow = "", category = "", fortune = "" } = {},
  todayUtc = utcToday(),
) {
  const published = filterPublishedScenes(publishedScenes, todayUtc);
  const filters = deriveGrowingFilters(published, locale);
  const activeLocale = filters.effectiveLocale;
  const localeScenes = published.filter((s) => s.locale === activeLocale);

  if (localeScenes.length === 0) {
    return {
      scene: null,
      filters,
      matchingScenes: [],
      prevScene: null,
      nextScene: null,
      legacyFallback: Boolean(fortune),
      appliedFilters: { cow: "", category: "" },
    };
  }

  let legacyFallback = false;
  if (fortune) {
    const exact =
      localeScenes.find((s) => s.fortuneId === fortune) ||
      published.find((s) => s.fortuneId === fortune);
    if (exact) {
      const exactFilters = deriveGrowingFilters(published, exact.locale);
      const exactLocaleScenes = published.filter((s) => s.locale === exact.locale);
      const idx = exactLocaleScenes.findIndex((s) => s.date === exact.date);
      return {
        scene: exact,
        filters: exactFilters,
        matchingScenes: exactLocaleScenes,
        prevScene: idx >= 0 && idx + 1 < exactLocaleScenes.length ? exactLocaleScenes[idx + 1] : null,
        nextScene: idx > 0 ? exactLocaleScenes[idx - 1] : null,
        legacyFallback: false,
        appliedFilters: { cow: "", category: "" },
      };
    }
    legacyFallback = true;
  }

  const validCow = cow && filters.cows.includes(cow) ? cow : "";
  const validCategory = category && filters.categories.includes(category) ? category : "";
  let matching = localeScenes.filter(
    (s) =>
      (!validCow || s.cow === validCow) &&
      (!validCategory || s.category === validCategory),
  );
  let appliedCow = validCow;
  let appliedCategory = validCategory;
  if (matching.length === 0) {
    matching = localeScenes;
    appliedCow = "";
    appliedCategory = "";
  }

  let scene = null;
  if (date && isValidIsoDate(date)) {
    scene = matching.find((s) => s.date === date) || null;
  }
  if (!scene) {
    scene = matching.find((s) => s.date === todayUtc) || matching[0];
  }

  const idx = matching.findIndex((s) => s.date === scene.date && s.locale === scene.locale);
  return {
    scene,
    filters,
    matchingScenes: matching,
    prevScene: idx >= 0 && idx + 1 < matching.length ? matching[idx + 1] : null,
    nextScene: idx > 0 ? matching[idx - 1] : null,
    legacyFallback,
    appliedFilters: { cow: appliedCow, category: appliedCategory },
  };
}

export function readAnimatedParams(search) {
  const params = new URLSearchParams(search || "");
  const single = (key) => {
    const all = params.getAll(key);
    return all.length === 1 ? all[0].trim() : "";
  };
  const locale = single("locale");
  const date = single("date");
  const cow = single("cow");
  const category = single("category");
  const fortune = single("fortune");
  return {
    locale: SUPPORTED_LOCALES.includes(locale) ? locale : "",
    date: isValidIsoDate(date) ? date : "",
    cow: /^[a-z0-9._-]+$/i.test(cow) ? cow : "",
    category: /^[a-z0-9._-]+$/i.test(category) ? category : "",
    fortune: /^[a-z0-9._-]+-\d+$/i.test(fortune) ? fortune : "",
  };
}

export function buildAnimatedQuery({ locale = "", date = "", cow = "", category = "" } = {}) {
  const params = new URLSearchParams();
  if (locale && SUPPORTED_LOCALES.includes(locale)) params.set("locale", locale);
  if (date && isValidIsoDate(date)) params.set("date", date);
  if (cow) params.set("cow", cow);
  if (category) params.set("category", category);
  const text = params.toString();
  return text ? `?${text}` : "";
}

/**
 * On the Cloudflare-proxied production hosts (`webfortune.app` /
 * `www.webfortune.app`), the private studio talks to the Worker API over the
 * same-origin `/studio/api` prefix so Cloudflare Access session cookies work
 * without cross-origin CORS preflights or separate-host cookies. Local dev and
 * Playwright preview keep the configured relative `/api` (or explicit override).
 */
export function resolveStudioApiBase(configuredBase, hostname = "") {
  const host = String(hostname || "").toLowerCase();
  if (host === "webfortune.app" || host === "www.webfortune.app") {
    return "/studio/api";
  }
  return String(configuredBase || "/api").replace(/\/$/, "");
}

/**
 * Return the 1-based beat index (1..beatCount) active at `elapsedMs`.
 */
export function beatIndexAt(
  elapsedMs,
  durationMs = SCENE_DURATION_MS,
  beatCount = SCENE_BEAT_COUNT,
) {
  const count = Math.max(1, Math.floor(Number(beatCount) || SCENE_BEAT_COUNT));
  const duration = Math.max(1, Number(durationMs) || SCENE_DURATION_MS);
  const clamped = Math.max(0, Math.min(duration, Number(elapsedMs) || 0));
  const raw = Math.floor((clamped / duration) * count) + 1;
  return Math.max(1, Math.min(count, raw));
}

/**
 * Return the starting timestamp (ms) for a 1-based beat number.
 */
export function beatStartMs(
  beatNumber,
  durationMs = SCENE_DURATION_MS,
  beatCount = SCENE_BEAT_COUNT,
) {
  const count = Math.max(1, Math.floor(Number(beatCount) || SCENE_BEAT_COUNT));
  const duration = Math.max(1, Number(durationMs) || SCENE_DURATION_MS);
  const clampedBeat = Math.max(1, Math.min(count, Math.floor(Number(beatNumber) || 1)));
  return Math.round(((clampedBeat - 1) * duration) / count);
}

/**
 * Keep a requested preview speed within the rates the selector offers.
 * Unknown values fall back to normal speed instead of pausing the player.
 */
export function clampPlaybackRate(rate) {
  const value = Number(rate);
  return PLAYBACK_RATES.includes(value) ? value : 1;
}

/**
 * Move one step through the offered preview speeds. A negative direction
 * slows down, a positive one speeds up, and the ends of the list hold.
 * Unknown current values are treated as normal speed first.
 */
export function stepPlaybackRate(rate, direction) {
  const index = PLAYBACK_RATES.indexOf(clampPlaybackRate(rate));
  const step = Math.sign(Number(direction) || 0);
  const next = Math.min(PLAYBACK_RATES.length - 1, Math.max(0, index + step));
  return PLAYBACK_RATES[next];
}

export const PLAYBACK_RATE_STORAGE_KEY = "webfortune-playback-rate";

/**
 * Read the visitor's remembered preview speed. Storage can be unavailable
 * (private mode, disabled cookies), and a stale or tampered value falls back
 * to normal speed.
 */
export function readStoredPlaybackRate(storage) {
  try {
    return clampPlaybackRate(storage?.getItem(PLAYBACK_RATE_STORAGE_KEY));
  } catch {
    return 1;
  }
}

/**
 * Remember the visitor's preview speed for later visits. Storage failures are
 * ignored so playback keeps working in private mode.
 */
export function writeStoredPlaybackRate(storage, rate) {
  try {
    storage?.setItem(PLAYBACK_RATE_STORAGE_KEY, String(clampPlaybackRate(rate)));
  } catch {
    // Private mode or a full quota: keep the in-memory speed.
  }
}

export const LOOP_STORAGE_KEY = "webfortune-loop";

/**
 * Read the visitor's remembered loop preference. Storage can be unavailable
 * (private mode, disabled cookies), and a missing or invalid value falls back
 * to looping on.
 */
export function readStoredLoop(storage) {
  try {
    return storage?.getItem(LOOP_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

/**
 * Remember the visitor's loop preference for later visits. Storage failures are
 * ignored so playback keeps working in private mode.
 */
export function writeStoredLoop(storage, loop) {
  try {
    storage?.setItem(LOOP_STORAGE_KEY, loop === false ? "false" : "true");
  } catch {
    // Private mode or a full quota: keep the in-memory loop state.
  }
}

/**
 * Advance the preview clock by `deltaMs` at `playbackRate`, wrapping at the
 * scene duration when `loop` is on or stopping on the final frame when off.
 * The exported clip does not use this, so downloads stay 1x.
 */
export function advancePlayback(
  elapsedMs,
  deltaMs,
  playbackRate = 1,
  durationMs = SCENE_DURATION_MS,
  loop = true,
) {
  const duration = Math.max(1, Number(durationMs) || SCENE_DURATION_MS);
  const elapsed = Number.isFinite(Number(elapsedMs)) ? Number(elapsedMs) : 0;
  const delta = Math.max(0, Number(deltaMs) || 0);
  const next = elapsed + delta * clampPlaybackRate(playbackRate);
  if (next < duration) return next;
  return loop ? next % duration : duration;
}

/**
 * Format milliseconds as `M:SS` clamped to `[0, durationMs]`.
 */
export function formatPlaybackTime(elapsedMs, durationMs = SCENE_DURATION_MS) {
  const duration = Math.max(0, Number(durationMs) || 0);
  const clamped = Math.max(0, Math.min(duration, Number(elapsedMs) || 0));
  const totalSeconds = Math.floor(clamped / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}
