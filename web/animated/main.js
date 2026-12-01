import "./animated.css";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  Pause,
  Play,
  Share,
  Shuffle,
  createIcons,
} from "lucide";
import {
  applyAnalyticsChoice,
  installGoogleAnalytics,
  measurementId,
  readConsent,
  track,
} from "../analytics.js";
import {
  SUPPORTED_LOCALES,
  buildAnimatedQuery,
  commandForScene,
  filterPublishedScenes,
  readAnimatedParams,
  selectActiveScene,
  utcToday,
} from "../animated-data.js";
import {
  ScenePlayer,
  detectClientClipMimeType,
  loadFrameDrawables,
} from "../scene-player.js";

createIcons({
  icons: {
    ChevronDown,
    ChevronLeft,
    ChevronRight,
    Clapperboard,
    Copy,
    ExternalLink,
    Image: ImageIcon,
    Pause,
    Play,
    Share,
    Shuffle,
  },
});

const api = (import.meta.env.VITE_API_URL || "/api").replace(/\/$/, "");
const $ = (id) => document.getElementById(id);

const translations = {
  en: {
    title: "webfortune — daily animated fortune",
    surfacePill: "Daily Animated",
    eyebrow: "ONE ILLUSTRATED FORTUNE A DAY. PER LANGUAGE.",
    headline: "Today's animated fortune",
    subtitle: "Curated daily stories that grow the archive over time.",
    source: "View source",
    language: "Language",
    date: "Date",
    character: "Character",
    topic: "Topic",
    all: "All",
    surprise: "Surprise me",
    play: "Play",
    pause: "Pause",
    still: "Still image",
    downloadStill: "Download image",
    downloadClip: "Download clip",
    buildingClip: "Encoding clip…",
    share: "Share scene",
    shared: "Shared",
    copy: "Copy text",
    copied: "Copied",
    archiveCount: (n) => (n === 1 ? "1 animated fortune" : `${n} animated fortunes`),
    empty: "No animated fortunes published for this language yet.",
    loadFailed: "Could not load this animated fortune right now.",
    reduced: "Motion is off. Showing a still image.",
    clipUnavailable: "This browser can save the image. It cannot build a clip.",
    legacyNotice: "That fortune doesn't have an animated scene yet — showing the latest daily scene instead.",
    credit: "webfortune.app · A little wisdom. A lot of moo.",
    footer: "A small corner of the internet, just for you.",
    consentText: "Help improve webfortune with anonymous usage analytics? No fortune text is ever sent.",
    consentAccept: "Allow",
    consentReject: "No thanks",
    analytics: "Analytics",
  },
  de: {
    title: "webfortune — täglicher animierter Spruch",
    surfacePill: "Täglich Animiert",
    eyebrow: "EIN ILLUSTRIERTER SPRUCH PRO TAG. PRO SPRACHE.",
    headline: "Heutiger animierter Spruch",
    subtitle: "Kuratierte tägliche Szenen, mit denen das Archiv stetig wächst.",
    source: "Quelltext",
    language: "Sprache",
    date: "Datum",
    character: "Figur",
    topic: "Thema",
    all: "Alle",
    surprise: "Zufallsszene",
    play: "Abspielen",
    pause: "Pause",
    still: "Standbild",
    downloadStill: "Bild herunterladen",
    downloadClip: "Clip herunterladen",
    buildingClip: "Clip wird erstellt…",
    share: "Szene teilen",
    shared: "Geteilt",
    copy: "Text kopieren",
    copied: "Kopiert",
    archiveCount: (n) => (n === 1 ? "1 animierter Spruch" : `${n} animierte Sprüche`),
    empty: "Für diese Sprache gibt es noch keine animierten Sprüche.",
    loadFailed: "Dieser animierte Spruch konnte gerade nicht geladen werden.",
    reduced: "Bewegung ist aus. Ein Standbild wird gezeigt.",
    clipUnavailable: "Dieser Browser kann das Bild speichern, den Clip aber nicht erzeugen.",
    legacyNotice: "Für diesen Spruch gibt es noch keine animierte Szene — es wird die neueste Tagesszene gezeigt.",
    credit: "webfortune.app · Ein wenig Weisheit. Eine Menge Muh.",
    footer: "Eine kleine Ecke im Netz, nur für dich.",
    consentText: "Anonyme Nutzungsstatistiken zulassen? Es wird niemals ein Spruchtext gesendet.",
    consentAccept: "Erlauben",
    consentReject: "Nein danke",
    analytics: "Statistik",
  },
  es: {
    title: "webfortune — fortuna animada diaria",
    surfacePill: "Animada Diaria",
    eyebrow: "UNA FORTUNA ILUSTRADA AL DÍA. POR IDIOMA.",
    headline: "Fortuna animada de hoy",
    subtitle: "Historias diarias que amplían el archivo con el tiempo.",
    source: "Ver código",
    language: "Idioma",
    date: "Fecha",
    character: "Personaje",
    topic: "Tema",
    all: "Todos",
    surprise: "Sorpréndeme",
    play: "Reproducir",
    pause: "Pausa",
    still: "Imagen fija",
    downloadStill: "Descargar imagen",
    downloadClip: "Descargar clip",
    buildingClip: "Creando clip…",
    share: "Compartir escena",
    shared: "Compartido",
    copy: "Copiar texto",
    copied: "Copiado",
    archiveCount: (n) => (n === 1 ? "1 fortuna animada" : `${n} fortunas animadas`),
    empty: "Todavía no hay fortunas animadas publicadas para este idioma.",
    loadFailed: "No se pudo cargar esta fortuna animada ahora mismo.",
    reduced: "El movimiento está desactivado. Se muestra una imagen fija.",
    clipUnavailable: "Este navegador puede guardar la imagen, pero no crear el clip.",
    legacyNotice: "Esa fortuna aún no tiene escena animada — mostramos la última escena diaria.",
    credit: "webfortune.app · Un poco de sabiduría. Mucho muu.",
    footer: "Un pequeño rincón de internet, solo para ti.",
    consentText: "¿Permitir analítica anónima de uso? Nunca se envía el texto de la fortuna.",
    consentAccept: "Permitir",
    consentReject: "No, gracias",
    analytics: "Analítica",
  },
  pt: {
    title: "webfortune — fortuna animada diária",
    surfacePill: "Animada Diária",
    eyebrow: "UMA FORTUNA ILUSTRADA POR DIA. POR IDIOMA.",
    headline: "Fortuna animada de hoje",
    subtitle: "Histórias diárias que fazem o arquivo crescer com o tempo.",
    source: "Ver código",
    language: "Idioma",
    date: "Data",
    character: "Personagem",
    topic: "Tema",
    all: "Todos",
    surprise: "Surpreenda-me",
    play: "Reproduzir",
    pause: "Pausar",
    still: "Imagem estática",
    downloadStill: "Baixar imagem",
    downloadClip: "Baixar clipe",
    buildingClip: "Montando clipe…",
    share: "Partilhar cena",
    shared: "Partilhado",
    copy: "Copiar texto",
    copied: "Copiado",
    archiveCount: (n) => (n === 1 ? "1 fortuna animada" : `${n} fortunas animadas`),
    empty: "Ainda não há fortunas animadas publicadas para este idioma.",
    loadFailed: "Não foi possível carregar esta fortuna animada agora.",
    reduced: "O movimento está desligado. Mostrando uma imagem estática.",
    clipUnavailable: "Este navegador pode salvar a imagem, mas não monta o clipe.",
    legacyNotice: "Essa fortuna ainda não tem cena animada — mostrando a cena diária mais recente.",
    credit: "webfortune.app · Um pouco de sabedoria. Muito muu.",
    footer: "Um cantinho da internet, só para você.",
    consentText: "Permitir estatísticas anônimas de uso? Nenhum texto de fortuna é enviado.",
    consentAccept: "Permitir",
    consentReject: "Não, obrigado",
    analytics: "Estatísticas",
  },
};

const localeSelect = $("locale");
const dateGroup = $("date-group");
const dateSelect = $("date-select");
const prevDateBtn = $("prev-date");
const nextDateBtn = $("next-date");
const cowGroup = $("cow-group");
const cowFilter = $("cow-filter");
const categoryGroup = $("category-group");
const categoryFilter = $("category-filter");
const surpriseBtn = $("surprise-btn");
const archiveCount = $("archive-count");
const legacyNotice = $("legacy-notice");

const canvas = $("scene-canvas");
const stageEmpty = $("stage-empty");
const stageEmptyText = $("stage-empty-text");
const metaDate = $("meta-date");
const metaCow = $("meta-cow");
const metaCategory = $("meta-category");
const commandTextEl = $("command-text");
const captionEl = $("scene-caption");
const altEl = $("scene-alt");
const statusEl = $("scene-status");

const playToggleBtn = $("play-toggle");
const playLabel = $("play-label");
const downloadStillBtn = $("download-still");
const downloadClipBtn = $("download-clip");
const downloadClipLabel = $("download-clip-label");
const shareBtn = $("share-scene");
const shareLabel = $("share-label");
const copyBtn = $("copy-caption");
const copyLabel = $("copy-label");

const clipSupported = Boolean(detectClientClipMimeType());
let allScenes = [];
let activeManifest = null;
let activeEntry = null;
let prevEntry = null;
let nextEntry = null;
let matchingScenes = [];
let loadSeq = 0;

let state = {
  locale: detectInitialLocale(),
  date: "",
  cow: "",
  category: "",
  fortune: "",
};

function detectInitialLocale() {
  const fromUrl = readAnimatedParams(window.location.search).locale;
  if (fromUrl) return fromUrl;
  const saved = window.localStorage?.getItem("webfortune-locale") || "";
  if (SUPPORTED_LOCALES.includes(saved)) return saved;
  for (const lang of navigator.languages || [navigator.language || "en"]) {
    const base = String(lang).toLowerCase().split("-")[0];
    if (SUPPORTED_LOCALES.includes(base)) return base;
  }
  return "en";
}

function t() {
  return translations[state.locale] || translations.en;
}

function trackSceneEvent(name, params = {}) {
  if (!activeEntry && name !== "scene_view") return;
  track(name, {
    locale: state.locale,
    category: activeEntry?.category || "",
    cow: activeEntry?.cow || "",
    ...params,
  });
}

function initAnalytics() {
  const gaId = measurementId(import.meta.env.VITE_GA_MEASUREMENT_ID);
  if (!gaId) return;
  installGoogleAnalytics(gaId);
  const banner = $("analytics-consent");
  const prefs = $("analytics-preferences");
  const consent = readConsent();
  if (!consent) {
    banner.hidden = false;
  } else {
    prefs.hidden = false;
  }
  $("analytics-accept").addEventListener("click", () => {
    applyAnalyticsChoice("granted");
    banner.hidden = true;
    prefs.hidden = false;
  });
  $("analytics-reject").addEventListener("click", () => {
    applyAnalyticsChoice("denied");
    banner.hidden = true;
    prefs.hidden = false;
  });
  prefs.addEventListener("click", () => {
    banner.hidden = false;
  });
}

function applyTranslations() {
  const copy = t();
  document.documentElement.lang = state.locale;
  document.title = copy.title;
  $("surface-pill").textContent = copy.surfacePill;
  $("eyebrow").textContent = copy.eyebrow;
  $("headline").textContent = copy.headline;
  $("subtitle").textContent = copy.subtitle;
  $("source-label").textContent = copy.source;
  $("locale-label").textContent = copy.language;
  $("date-label").textContent = copy.date;
  $("cow-label").textContent = copy.character;
  $("category-label").textContent = copy.topic;
  $("surprise-label").textContent = copy.surprise;
  $("meta-date-label").textContent = copy.date;
  $("meta-cow-label").textContent = copy.character;
  $("meta-category-label").textContent = copy.topic;
  $("download-still-label").textContent = copy.downloadStill;
  downloadClipLabel.textContent = copy.downloadClip;
  shareLabel.textContent = copy.share;
  copyLabel.textContent = copy.copy;
  $("footer-label").textContent = copy.footer;
  $("analytics-consent-text").textContent = copy.consentText;
  $("analytics-accept").textContent = copy.consentAccept;
  $("analytics-reject").textContent = copy.consentReject;
  $("analytics-preferences").textContent = copy.analytics;
  stageEmptyText.textContent = copy.empty;
  updatePlayButton(player.playing, player.reducedMotion);
}

function setStatus(message, { error = false } = {}) {
  statusEl.textContent = message;
  statusEl.classList.toggle("is-error", error);
}

function updatePlayButton(playing, reducedMotion) {
  const copy = t();
  if (reducedMotion) {
    playLabel.textContent = copy.still;
    playToggleBtn.disabled = true;
    return;
  }
  playLabel.textContent = playing ? copy.pause : copy.play;
  playToggleBtn.disabled = !activeManifest;
}

const player = new ScenePlayer(canvas, {
  onStateChange: ({ playing, reducedMotion, hasScene }) => {
    updatePlayButton(playing, reducedMotion);
    if (reducedMotion && hasScene) {
      setStatus(t().reduced);
    }
  },
});

function populateSelect(selectEl, values, selectedValue, allLabel = null) {
  selectEl.textContent = "";
  if (allLabel !== null) {
    const allOpt = document.createElement("option");
    allOpt.value = "";
    allOpt.textContent = allLabel;
    selectEl.appendChild(allOpt);
  }
  for (const val of values) {
    const opt = document.createElement("option");
    opt.value = val;
    opt.textContent = val;
    selectEl.appendChild(opt);
  }
  selectEl.value = values.includes(selectedValue) ? selectedValue : "";
}

function syncUrl(replace = true) {
  const query = buildAnimatedQuery({
    locale: state.locale,
    date: activeEntry?.date || state.date,
    cow: state.cow,
    category: state.category,
  });
  const target = `${window.location.pathname}${query}`;
  if (replace) {
    window.history.replaceState(null, "", target);
  } else {
    window.history.pushState(null, "", target);
  }
}

function currentPermalink() {
  const query = buildAnimatedQuery({
    locale: state.locale,
    date: activeEntry?.date || "",
  });
  return `${window.location.origin}${window.location.pathname}${query}`;
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderFilterBar(selection) {
  const { filters, scene } = selection;
  const copy = t();

  // Keep all 4 locale options available so visitors can check any language,
  // while highlighting the active locale.
  localeSelect.value = state.locale;
  archiveCount.textContent = copy.archiveCount(filters.totalInLocale);

  dateGroup.hidden = !filters.showDateFilter;
  if (filters.showDateFilter) {
    populateSelect(dateSelect, filters.dates, scene?.date || "");
  }
  prevDateBtn.disabled = !selection.prevScene;
  nextDateBtn.disabled = !selection.nextScene;

  cowGroup.hidden = !filters.showCowFilter;
  if (filters.showCowFilter) {
    populateSelect(cowFilter, filters.cows, state.cow, copy.all);
  }

  categoryGroup.hidden = !filters.showCategoryFilter;
  if (filters.showCategoryFilter) {
    populateSelect(categoryFilter, filters.categories, state.category, copy.all);
  }

  surpriseBtn.hidden = !filters.showSurprise;
}

async function renderSelection(reason = "daily") {
  const seq = ++loadSeq;
  const selection = selectActiveScene(allScenes, state, utcToday());
  activeEntry = selection.scene;
  prevEntry = selection.prevScene;
  nextEntry = selection.nextScene;
  matchingScenes = selection.matchingScenes;

  if (selection.filters.locales.includes(selection.filters.effectiveLocale) && !state.locale) {
    state.locale = selection.filters.effectiveLocale;
  }

  applyTranslations();
  renderFilterBar(selection);

  legacyNotice.hidden = !selection.legacyFallback;
  if (selection.legacyFallback) {
    legacyNotice.textContent = t().legacyNotice;
  }

  if (!activeEntry) {
    activeManifest = null;
    player.pause();
    player.disposeFrames();
    stageEmpty.hidden = false;
    metaDate.textContent = "—";
    metaCow.textContent = "—";
    metaCategory.textContent = "—";
    commandTextEl.textContent = "fortune | cowsay";
    captionEl.textContent = "";
    altEl.textContent = "";
    playToggleBtn.disabled = true;
    downloadStillBtn.disabled = true;
    downloadClipBtn.disabled = true;
    shareBtn.disabled = true;
    copyBtn.disabled = true;
    setStatus("");
    trackSceneEvent("scene_view", { reason, result: "empty" });
    return;
  }

  stageEmpty.hidden = true;
  metaDate.textContent = activeEntry.date;
  metaCow.textContent = activeEntry.cow;
  metaCategory.textContent = activeEntry.category;
  commandTextEl.textContent = commandForScene(activeEntry);
  altEl.textContent = activeEntry.alt || "";
  setStatus("");
  syncUrl(true);

  try {
    const manifestUrl = `${api}/scenes/v1/${encodeURIComponent(activeEntry.locale)}/${encodeURIComponent(activeEntry.date)}/manifest.json`;
    const resp = await fetch(manifestUrl);
    if (!resp.ok) throw new Error(`Manifest ${resp.status}`);
    const manifest = await resp.json();
    if (seq !== loadSeq) return;

    const frameUrls = [1, 2, 3, 4].map(
      (n) =>
        `${api}/scenes/v1/${encodeURIComponent(activeEntry.locale)}/${encodeURIComponent(activeEntry.date)}/frame-${n}.jpg`,
    );
    const drawables = await loadFrameDrawables(frameUrls);
    if (seq !== loadSeq) {
      for (const d of drawables) d.dispose();
      return;
    }

    activeManifest = manifest;
    captionEl.textContent = manifest.fortune;
    canvas.setAttribute("aria-label", manifest.alt || t().headline);
    await player.setScene(manifest, drawables, { credit: t().credit });

    downloadStillBtn.disabled = false;
    downloadClipBtn.disabled = !clipSupported;
    shareBtn.disabled = false;
    copyBtn.disabled = false;

    if (!clipSupported) {
      setStatus(t().clipUnavailable);
    }

    if (player.reducedMotion) {
      setStatus(t().reduced);
      trackSceneEvent("scene_view", { reason, result: "reduced_motion" });
      trackSceneEvent("scene_play", { result: "still" });
    } else {
      player.play();
      trackSceneEvent("scene_view", { reason, result: "ready" });
      trackSceneEvent("scene_play", { result: "played" });
    }
  } catch {
    if (seq !== loadSeq) return;
    activeManifest = null;
    playToggleBtn.disabled = true;
    downloadStillBtn.disabled = true;
    downloadClipBtn.disabled = true;
    shareBtn.disabled = true;
    copyBtn.disabled = true;
    setStatus(t().loadFailed, { error: true });
  }
}

async function boot() {
  initAnalytics();
  const initialParams = readAnimatedParams(window.location.search);
  state = {
    locale: initialParams.locale || detectInitialLocale(),
    date: initialParams.date,
    cow: initialParams.cow,
    category: initialParams.category,
    fortune: initialParams.fortune,
  };
  applyTranslations();

  try {
    const resp = await fetch(`${api}/scenes/index.json`);
    if (!resp.ok) throw new Error(`Index ${resp.status}`);
    const data = await resp.json();
    allScenes = filterPublishedScenes(data.scenes, utcToday());
    await renderSelection(initialParams.fortune ? "permalink" : "daily");
  } catch {
    allScenes = [];
    await renderSelection("daily");
    setStatus(t().loadFailed, { error: true });
  }
}

localeSelect.addEventListener("change", () => {
  state.locale = localeSelect.value;
  state.date = "";
  state.cow = "";
  state.category = "";
  state.fortune = "";
  window.localStorage?.setItem("webfortune-locale", state.locale);
  renderSelection("filter");
});

dateSelect.addEventListener("change", () => {
  state.date = dateSelect.value;
  state.fortune = "";
  renderSelection("archive");
});

prevDateBtn.addEventListener("click", () => {
  if (!prevEntry) return;
  state.date = prevEntry.date;
  state.fortune = "";
  renderSelection("archive");
});

nextDateBtn.addEventListener("click", () => {
  if (!nextEntry) return;
  state.date = nextEntry.date;
  state.fortune = "";
  renderSelection("archive");
});

cowFilter.addEventListener("change", () => {
  state.cow = cowFilter.value;
  state.date = "";
  state.fortune = "";
  renderSelection("filter");
});

categoryFilter.addEventListener("change", () => {
  state.category = categoryFilter.value;
  state.date = "";
  state.fortune = "";
  renderSelection("filter");
});

surpriseBtn.addEventListener("click", () => {
  if (matchingScenes.length < 2) return;
  const pool = matchingScenes.filter((s) => s.date !== activeEntry?.date);
  const pick = pool[Math.floor(Math.random() * pool.length)] || matchingScenes[0];
  state.date = pick.date;
  state.fortune = "";
  renderSelection("archive");
});

playToggleBtn.addEventListener("click", () => {
  player.togglePlay();
  if (player.playing) {
    trackSceneEvent("scene_play", { result: "played" });
  }
});

downloadStillBtn.addEventListener("click", async () => {
  if (!activeManifest) return;
  try {
    const blob = await player.exportPngBlob();
    triggerDownload(blob, `webfortune-${activeManifest.fortuneId}-${activeManifest.cow}.png`);
    trackSceneEvent("scene_download", { format: "png", result: "downloaded" });
  } catch {
    setStatus(t().loadFailed, { error: true });
    trackSceneEvent("scene_download", { format: "png", result: "failed" });
  }
});

downloadClipBtn.addEventListener("click", async () => {
  if (!activeManifest) return;
  downloadClipBtn.disabled = true;
  downloadClipLabel.textContent = t().buildingClip;
  try {
    const { blob, extension, format } = await player.exportClipBlob();
    triggerDownload(
      blob,
      `webfortune-${activeManifest.fortuneId}-${activeManifest.cow}.${extension}`,
    );
    trackSceneEvent("scene_download", { format, result: "downloaded" });
  } catch (err) {
    const unavailable = err?.message === "CLIP_UNAVAILABLE";
    setStatus(unavailable ? t().clipUnavailable : t().loadFailed, { error: !unavailable });
    trackSceneEvent("scene_download", { format: "webm", result: "failed" });
  } finally {
    downloadClipLabel.textContent = t().downloadClip;
    downloadClipBtn.disabled = !clipSupported || !activeManifest;
  }
});

shareBtn.addEventListener("click", async () => {
  if (!activeManifest) return;
  const url = currentPermalink();
  const text = `${activeManifest.fortune}\n\n${url}`;
  try {
    if (typeof navigator.share === "function") {
      const pngBlob = await player.exportPngBlob();
      const file = new File(
        [pngBlob],
        `webfortune-${activeManifest.fortuneId}-${activeManifest.cow}.png`,
        { type: "image/png" },
      );
      if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
        await navigator.share({ title: "webfortune", text, url, files: [file] });
        trackSceneEvent("scene_share", { format: "png", result: "shared" });
      } else {
        await navigator.share({ title: "webfortune", text: activeManifest.fortune, url });
        trackSceneEvent("scene_share", { format: "url", result: "shared" });
      }
      shareLabel.textContent = t().shared;
      setTimeout(() => {
        shareLabel.textContent = t().share;
      }, 1800);
      return;
    }
    await navigator.clipboard.writeText(url);
    shareLabel.textContent = t().copied;
    setTimeout(() => {
      shareLabel.textContent = t().share;
    }, 1800);
    trackSceneEvent("scene_share", { format: "url", result: "files_unsupported" });
  } catch (err) {
    const cancelled = err?.name === "AbortError";
    trackSceneEvent("scene_share", {
      format: "url",
      result: cancelled ? "cancelled" : "failed",
    });
  }
});

copyBtn.addEventListener("click", async () => {
  if (!activeManifest) return;
  try {
    await navigator.clipboard.writeText(activeManifest.fortune);
    copyLabel.textContent = t().copied;
    setTimeout(() => {
      copyLabel.textContent = t().copy;
    }, 1800);
  } catch {
    setStatus(t().loadFailed, { error: true });
  }
});

boot();
