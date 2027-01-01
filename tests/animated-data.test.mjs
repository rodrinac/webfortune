import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import {
  CAPTION_MIN_PX,
  LOOP_STORAGE_KEY,
  PLAYBACK_RATES,
  PLAYBACK_RATE_STORAGE_KEY,
  SCENE_DURATION_MS,
  advancePlayback,
  beatIndexAt,
  beatStartMs,
  clampPlaybackRate,
  buildAnimatedQuery,
  commandForScene,
  deriveGrowingFilters,
  filterPublishedScenes,
  formatPlaybackTime,
  isShortFortuneEligible,
  pickCaptionLayout,
  pickHighlightIndices,
  readAnimatedParams,
  readStoredLoop,
  readStoredPlaybackRate,
  resolveStudioApiBase,
  stepPlaybackRate,
  selectActiveScene,
  splitFortuneAttribution,
  utf8ByteLength,
  wrapCaptionLines,
  writeStoredLoop,
  writeStoredPlaybackRate,
} from "../web/animated-data.js";

const root = fileURLToPath(new URL("..", import.meta.url));

test("short-fortune byte gate preserves UTF-8 byte counts including ß and accents", () => {
  const murphy38 =
    "Allradantrieb bedeutet, daß man mit seinem Wagen erst dort\nsteckenbleibt, wo kein Abschleppwagen mehr hinkommt.";
  assert.equal(utf8ByteLength(murphy38), 112);
  assert.equal([...murphy38].length, 111);
  assert.equal(isShortFortuneEligible(murphy38), true);

  assert.equal(isShortFortuneEligible("a".repeat(160)), true);
  assert.equal(isShortFortuneEligible("a".repeat(161)), false);
  assert.equal(isShortFortuneEligible("   "), false);
});

test("caption wrap and layout enforce >= 64 px floor and verbatim text", () => {
  const sample =
    "Allradantrieb bedeutet, daß man mit seinem Wagen erst dort\nsteckenbleibt, wo kein Abschleppwagen mehr hinkommt.";
  const layout = pickCaptionLayout(sample);
  assert.equal(layout.eligible, true);
  assert.ok(layout.fontSize >= CAPTION_MIN_PX);
  assert.ok(layout.lines.join(" ").includes("daß"));

  const accents = "Sabedoria: ação, coração, mañana, über, ç!";
  const wrapped = wrapCaptionLines(accents, 20);
  assert.equal(wrapped.fits, true);
  assert.equal(wrapped.lines.join(" "), accents);

  const unspaced = "x".repeat(45);
  assert.equal(pickCaptionLayout(unspaced).eligible, false);
});

test("splitFortuneAttribution splits trailing fortune(6) attributions verbatim", () => {
  const standard =
    'Receiving a million dollars tax free will make you feel better than being\nflat broke and having a stomach ache.\n\t\t-- Dolph Sharp, "I\'m O.K., You\'re Not So Hot"';
  assert.deepEqual(splitFortuneAttribution(standard), {
    quote:
      "Receiving a million dollars tax free will make you feel better than being\nflat broke and having a stomach ache.",
    attribution: '-- Dolph Sharp, "I\'m O.K., You\'re Not So Hot"',
  });

  const emDash = "Allradantrieb bedeutet, daß man steckenbleibt.\n— Murphy's Gesetz";
  assert.deepEqual(splitFortuneAttribution(emDash), {
    quote: "Allradantrieb bedeutet, daß man steckenbleibt.",
    attribution: "— Murphy's Gesetz",
  });

  const twoLineAttr = "Wisdom comes slowly.\n\t\t-- Anonymous,\n\t\t   Collected Sayings";
  assert.deepEqual(splitFortuneAttribution(twoLineAttr), {
    quote: "Wisdom comes slowly.",
    attribution: "-- Anonymous, Collected Sayings",
  });

  const plain = "Ação, coração, mañana, über, daß — sem autor.";
  assert.deepEqual(splitFortuneAttribution(plain), {
    quote: plain,
    attribution: "",
  });

  const onlyAttribution = "-- Solo Author";
  assert.deepEqual(splitFortuneAttribution(onlyAttribution), {
    quote: "-- Solo Author",
    attribution: "",
  });
});

test("pickHighlightIndices picks up to 2 non-adjacent impactful words across languages", () => {
  const words = [
    "Receiving", "a", "million", "dollars", "tax", "free", "will", "make",
    "you", "feel", "better", "than", "being", "flat", "broke", "and",
    "having", "a", "stomach", "ache.",
  ];
  const picks = pickHighlightIndices(words);
  assert.equal(picks.size, 2);
  const sorted = [...picks].sort((a, b) => a - b);
  assert.ok(sorted[1] - sorted[0] > 1);
  // Second-half bonus favors "stomach" (idx 18) and "Receiving" (idx 0)
  assert.equal(picks.has(18), true);

  // Stopwords across EN/PT/ES/DE are skipped
  const ptWords = ["quando", "sempre", "porque", "coração", "sobre", "sabedoria!"];
  const ptPicks = pickHighlightIndices(ptWords);
  assert.deepEqual([...ptPicks].sort((a, b) => a - b), [3, 5]);

  // Explicit highlight overrides match case-insensitively and diacritic-insensitively
  const override = pickHighlightIndices(["Ação", "gera", "coração."], ["acao", "coracao"]);
  assert.deepEqual([...override].sort((a, b) => a - b), [0, 2]);

  // Short/stopword-only input yields empty set cleanly
  assert.equal(pickHighlightIndices(["the", "and", "to", "be"]).size, 0);
});

test("commandForScene formats cowsay and cowthink commands cleanly", () => {
  assert.equal(
    commandForScene({ category: "murphy", cow: "kangaroo", think: false }),
    "fortune murphy | cowsay -f kangaroo",
  );
  assert.equal(
    commandForScene({ category: "brasil", cow: "default", think: true }),
    "fortune brasil | cowthink",
  );
});

test("growing filters stay minimal on day 1 and expand as daily scenes accumulate", () => {
  const dayOne = [
    {
      date: "2026-12-01",
      locale: "de",
      fortuneId: "murphy-38",
      category: "murphy",
      cow: "kangaroo",
    },
    {
      date: "2026-12-05",
      locale: "de",
      fortuneId: "murphy-1",
      category: "murphy",
      cow: "fox",
    },
  ];
  const published = filterPublishedScenes(dayOne, "2026-12-01");
  assert.equal(published.length, 1);

  const dayOneFilters = deriveGrowingFilters(published, "de");
  assert.equal(dayOneFilters.totalInLocale, 1);
  assert.equal(dayOneFilters.showDateFilter, false);
  assert.equal(dayOneFilters.showCowFilter, false);
  assert.equal(dayOneFilters.showCategoryFilter, false);
  assert.equal(dayOneFilters.showSurprise, false);

  const grown = filterPublishedScenes(
    [
      ...dayOne,
      {
        date: "2026-12-02",
        locale: "de",
        fortuneId: "computer-1",
        category: "computer",
        cow: "duck",
      },
      {
        date: "2026-12-03",
        locale: "de",
        fortuneId: "murphy-2",
        category: "murphy",
        cow: "kangaroo",
      },
    ],
    "2026-12-05",
  );
  const grownFilters = deriveGrowingFilters(grown, "de");
  assert.equal(grownFilters.totalInLocale, 4);
  assert.equal(grownFilters.showDateFilter, true);
  assert.equal(grownFilters.showCowFilter, true);
  assert.equal(grownFilters.showCategoryFilter, true);
  assert.equal(grownFilters.showSurprise, true);
});

test("selectActiveScene handles daily selection, filters, and legacy ?fortune= fallback", () => {
  const scenes = [
    {
      date: "2026-12-01",
      locale: "de",
      fortuneId: "murphy-38",
      category: "murphy",
      cow: "kangaroo",
    },
    {
      date: "2026-11-30",
      locale: "de",
      fortuneId: "computer-4",
      category: "computer",
      cow: "duck",
    },
  ];

  const daily = selectActiveScene(scenes, { locale: "de" }, "2026-12-01");
  assert.equal(daily.scene.fortuneId, "murphy-38");
  assert.equal(daily.prevScene.date, "2026-11-30");
  assert.equal(daily.nextScene, null);
  assert.equal(daily.legacyFallback, false);

  const legacyHit = selectActiveScene(
    scenes,
    { locale: "de", fortune: "computer-4" },
    "2026-12-01",
  );
  assert.equal(legacyHit.scene.date, "2026-11-30");
  assert.equal(legacyHit.legacyFallback, false);

  const legacyMiss = selectActiveScene(
    scenes,
    { locale: "de", fortune: "unillustrated-99" },
    "2026-12-01",
  );
  assert.equal(legacyMiss.scene.fortuneId, "murphy-38");
  assert.equal(legacyMiss.legacyFallback, true);
});

test("selectActiveScene reports appliedFilters only when filters actually apply", () => {
  const scenes = [
    {
      date: "2026-12-01",
      locale: "de",
      fortuneId: "murphy-38",
      category: "murphy",
      cow: "kangaroo",
    },
    {
      date: "2026-11-30",
      locale: "de",
      fortuneId: "computer-4",
      category: "computer",
      cow: "duck",
    },
    {
      date: "2026-11-29",
      locale: "de",
      fortuneId: "murphy-4",
      category: "murphy",
      cow: "fox",
    },
  ];

  assert.deepEqual(
    selectActiveScene(scenes, { locale: "de" }, "2026-12-01").appliedFilters,
    { cow: "", category: "" },
  );
  assert.deepEqual(
    selectActiveScene(scenes, { locale: "de", cow: "duck" }, "2026-12-01").appliedFilters,
    { cow: "duck", category: "" },
  );
  assert.deepEqual(
    selectActiveScene(scenes, { locale: "de", category: "murphy" }, "2026-12-01").appliedFilters,
    { cow: "", category: "murphy" },
  );
  assert.deepEqual(
    selectActiveScene(
      scenes,
      { locale: "de", cow: "fox", category: "murphy" },
      "2026-12-01",
    ).appliedFilters,
    { cow: "fox", category: "murphy" },
  );
  assert.deepEqual(
    selectActiveScene(
      scenes,
      { locale: "de", cow: "dragon", category: "murphy" },
      "2026-12-01",
    ).appliedFilters,
    { cow: "", category: "murphy" },
  );
  assert.deepEqual(
    selectActiveScene(
      scenes,
      { locale: "de", cow: "duck", category: "murphy" },
      "2026-12-01",
    ).appliedFilters,
    { cow: "", category: "" },
  );
  assert.deepEqual(
    selectActiveScene(
      scenes,
      { locale: "de", fortune: "computer-4", cow: "kangaroo" },
      "2026-12-01",
    ).appliedFilters,
    { cow: "", category: "" },
  );
  assert.deepEqual(
    selectActiveScene([], { locale: "de", cow: "duck" }, "2026-12-01").appliedFilters,
    { cow: "", category: "" },
  );
});

test("animated query params round-trip cleanly and reject invalid values", () => {
  const parsed = readAnimatedParams(
    "?locale=de&date=2026-12-01&cow=kangaroo&category=murphy",
  );
  assert.deepEqual(parsed, {
    locale: "de",
    date: "2026-12-01",
    cow: "kangaroo",
    category: "murphy",
    fortune: "",
  });
  assert.equal(
    buildAnimatedQuery(parsed),
    "?locale=de&date=2026-12-01&cow=kangaroo&category=murphy",
  );

  const invalid = readAnimatedParams("?locale=xx&date=2026-02-30&cow=../bad");
  assert.deepEqual(invalid, {
    locale: "",
    date: "",
    cow: "",
    category: "",
    fortune: "",
  });
});

test("playback timeline helpers map timestamps to beats and formatted labels", () => {
  assert.equal(SCENE_DURATION_MS, 10_000);
  assert.equal(beatIndexAt(-500), 1);
  assert.equal(beatIndexAt(0), 1);
  assert.equal(beatIndexAt(2499), 1);
  assert.equal(beatIndexAt(2500), 2);
  assert.equal(beatIndexAt(5000), 3);
  assert.equal(beatIndexAt(7500), 4);
  assert.equal(beatIndexAt(10_000), 4);
  assert.equal(beatIndexAt(15_000), 4);

  assert.equal(beatStartMs(1), 0);
  assert.equal(beatStartMs(2), 2500);
  assert.equal(beatStartMs(3), 5000);
  assert.equal(beatStartMs(4), 7500);
  assert.equal(beatStartMs(0), 0);
  assert.equal(beatStartMs(9), 7500);

  assert.equal(formatPlaybackTime(-100), "0:00");
  assert.equal(formatPlaybackTime(0), "0:00");
  assert.equal(formatPlaybackTime(2500), "0:02");
  assert.equal(formatPlaybackTime(9999), "0:09");
  assert.equal(formatPlaybackTime(10_000), "0:10");
  assert.equal(formatPlaybackTime(15_000), "0:10");
});

test("playback speed scales elapsed time, wraps at the scene duration, and rejects unknown rates", () => {
  assert.deepEqual(PLAYBACK_RATES, [0.5, 1, 1.5, 2]);
  assert.equal(clampPlaybackRate("0.5"), 0.5);
  assert.equal(clampPlaybackRate(2), 2);
  assert.equal(clampPlaybackRate("1.5"), 1.5);
  assert.equal(clampPlaybackRate(0), 1);
  assert.equal(clampPlaybackRate(3), 1);
  assert.equal(clampPlaybackRate("fast"), 1);

  assert.equal(stepPlaybackRate(1, 1), 1.5);
  assert.equal(stepPlaybackRate(1.5, 1), 2);
  assert.equal(stepPlaybackRate(2, 1), 2);
  assert.equal(stepPlaybackRate(1, -1), 0.5);
  assert.equal(stepPlaybackRate(0.5, -1), 0.5);
  assert.equal(stepPlaybackRate("2", -1), 1.5);
  assert.equal(stepPlaybackRate("fast", 1), 1.5);
  assert.equal(stepPlaybackRate(1, 0), 1);

  assert.equal(advancePlayback(1000, 500, 1), 1500);
  assert.equal(advancePlayback(1000, 500, 2), 2000);
  assert.equal(advancePlayback(1000, 500, 0.5), 1250);
  assert.equal(advancePlayback(1000, 500, "bad"), 1500);
  assert.equal(advancePlayback(9500, 500, 1), 0);
  assert.equal(advancePlayback(9000, 1000, 2), 1000);
  assert.equal(advancePlayback(100, -50, 1), 100);
  assert.equal(advancePlayback(100, 50, 1, 0), 150);

  // With loop off, playback advances normally until the final frame and clamps at duration.
  assert.equal(advancePlayback(1000, 500, 1, SCENE_DURATION_MS, false), 1500);
  assert.equal(advancePlayback(9500, 500, 1, SCENE_DURATION_MS, false), SCENE_DURATION_MS);
  assert.equal(advancePlayback(9000, 1000, 2, SCENE_DURATION_MS, false), SCENE_DURATION_MS);
  assert.equal(advancePlayback(SCENE_DURATION_MS, 100, 1, SCENE_DURATION_MS, false), SCENE_DURATION_MS);
  assert.equal(advancePlayback(9500, 500, 1, SCENE_DURATION_MS, true), 0);
});

test("remembered playback speed round-trips and rejects unavailable or invalid storage", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, value),
  };

  assert.equal(readStoredPlaybackRate(storage), 1);
  writeStoredPlaybackRate(storage, "2");
  assert.equal(values.get(PLAYBACK_RATE_STORAGE_KEY), "2");
  assert.equal(readStoredPlaybackRate(storage), 2);

  writeStoredPlaybackRate(storage, "1.5");
  assert.equal(readStoredPlaybackRate(storage), 1.5);

  writeStoredPlaybackRate(storage, 9);
  assert.equal(readStoredPlaybackRate(storage), 1);
  values.set(PLAYBACK_RATE_STORAGE_KEY, "fast");
  assert.equal(readStoredPlaybackRate(storage), 1);
  assert.equal(readStoredPlaybackRate(undefined), 1);

  const broken = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  };
  assert.equal(readStoredPlaybackRate(broken), 1);
  assert.doesNotThrow(() => writeStoredPlaybackRate(broken, 2));
});

test("remembered loop preference round-trips and falls back to on for invalid or unavailable storage", () => {
  const values = new Map();
  const storage = {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, value),
  };

  assert.equal(readStoredLoop(storage), true);
  writeStoredLoop(storage, false);
  assert.equal(values.get(LOOP_STORAGE_KEY), "false");
  assert.equal(readStoredLoop(storage), false);

  writeStoredLoop(storage, true);
  assert.equal(values.get(LOOP_STORAGE_KEY), "true");
  assert.equal(readStoredLoop(storage), true);

  values.set(LOOP_STORAGE_KEY, "invalid");
  assert.equal(readStoredLoop(storage), true);
  values.set(LOOP_STORAGE_KEY, "0");
  assert.equal(readStoredLoop(storage), true);
  assert.equal(readStoredLoop(undefined), true);

  const broken = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  };
  assert.equal(readStoredLoop(broken), true);
  assert.doesNotThrow(() => writeStoredLoop(broken, false));
});

test("resolveStudioApiBase uses same-origin /studio/api on production hosts", () => {
  assert.equal(
    resolveStudioApiBase("https://api.webfortune.app", "webfortune.app"),
    "/studio/api",
  );
  assert.equal(
    resolveStudioApiBase("https://api.webfortune.app", "www.webfortune.app"),
    "/studio/api",
  );
  assert.equal(
    resolveStudioApiBase("/api", "127.0.0.1"),
    "/api",
  );
  assert.equal(
    resolveStudioApiBase("https://api.webfortune.app/", "localhost"),
    "https://api.webfortune.app",
  );
  assert.equal(resolveStudioApiBase("", ""), "/api");
});

test("production build serves animated page at / and /animated/ while keeping terminal core and no analytics in /studio/", () => {
  const outDir = mkdtempSync(join(tmpdir(), "webfortune-multipage-"));
  try {
    execFileSync(
      process.execPath,
      ["scripts/build-web.mjs", "--outDir", outDir],
      {
        cwd: root,
        env: {
          ...process.env,
          VITE_API_URL: "https://api.webfortune.app",
          VITE_GA_MEASUREMENT_ID: "G-TESTSTUDIO99",
        },
        stdio: "pipe",
      },
    );
    const homeHtml = readFileSync(join(outDir, "index.html"), "utf8");
    const animatedHtml = readFileSync(join(outDir, "animated", "index.html"), "utf8");
    const studioHtml = readFileSync(join(outDir, "studio", "index.html"), "utf8");

    assert.match(homeHtml, /id="scene-canvas"/);
    assert.doesNotMatch(homeHtml, /id="fortune-stage"|id="studio-cow"/);
    assert.match(homeHtml, /gtag-bootstrap\.js/);

    assert.match(animatedHtml, /id="scene-canvas"/);
    assert.match(animatedHtml, /gtag-bootstrap\.js/);

    assert.match(studioHtml, /id="studio-cow"/);
    assert.doesNotMatch(studioHtml, /googletagmanager|gtag-bootstrap/);
    assert.match(studioHtml, /name="robots"\s+content="noindex, nofollow"/);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
});
