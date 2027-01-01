"use client";

import { type ChangeEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  ClipboardCopy,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  Link as LinkIcon,
  Maximize,
  Minimize,
  Pause,
  Play,
  Repeat,
  RepeatOff,
  RotateCcw,
  Share,
  Shuffle,
  X,
} from "lucide-react";
import "../animated.css";
import {
  applyAnalyticsChoice,
  installGoogleAnalytics,
  measurementId,
  readConsent,
  track,
} from "../analytics.js";
import {
  PLAYBACK_RATES,
  SCENE_BEAT_COUNT,
  SCENE_DURATION_MS,
  SUPPORTED_LOCALES,
  beatStartMs,
  buildAnimatedQuery,
  clampPlaybackRate,
  commandForScene,
  filterPublishedScenes,
  formatPlaybackTime,
  readAnimatedParams,
  readStoredLoop,
  readStoredPlaybackRate,
  selectActiveScene,
  stepPlaybackRate,
  utcToday,
  writeStoredLoop,
  writeStoredPlaybackRate,
} from "../animated-data.js";
import type {
  PlayerState,
  PlayerTime,
  SceneIndexEntry,
  SceneManifest,
  SceneSelection,
} from "../types/scenes";
import {
  ScenePlayer,
  detectClientClipMimeType,
  loadFrameDrawables,
} from "../scene-player.js";

const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "/api").replace(/\/$/, "");
const GA_ID = measurementId(process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID || "");

const LOCALE_OPTIONS = [
  { id: "en", code: "EN", label: "English" },
  { id: "de", code: "DE", label: "Deutsch" },
  { id: "es", code: "ES", label: "Español" },
  { id: "pt", code: "PT", label: "Português" },
] as const;

interface LocaleCopy {
  title: string;
  description: string;
  ogLocale: string;
  surfacePill: string;
  eyebrow: string;
  headline: string;
  subtitle: string;
  source: string;
  language: string;
  date: string;
  character: string;
  topic: string;
  all: string;
  surprise: string;
  clearFilters: string;
  latest: string;
  play: string;
  pause: string;
  replay: string;
  timeline: string;
  speed: string;
  loop: string;
  fullscreen: string;
  exitFullscreen: string;
  fullscreenFailed: string;
  beatsLabel: string;
  beat: (n: number) => string;
  still: string;
  downloadStill: string;
  copyImage: string;
  copyImageFailed: string;
  downloadClip: string;
  buildingClip: string;
  share: string;
  shared: string;
  copy: string;
  copied: string;
  copyCommand: string;
  copyLink: string;
  archiveCount: (n: number) => string;
  empty: string;
  loadFailed: string;
  reduced: string;
  clipUnavailable: string;
  legacyNotice: string;
  credit: string;
  footer: string;
  consentText: string;
  consentAccept: string;
  consentReject: string;
  analytics: string;
}

const TRANSLATIONS: Record<string, LocaleCopy> = {
  en: {
    title: "webfortune — daily animated fortune",
    description:
      "One illustrated fortune a day, per language. Watch, share, and download daily animated cowsay stories.",
    ogLocale: "en_US",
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
    clearFilters: "Clear filters",
    latest: "Latest",
    play: "Play",
    pause: "Pause",
    replay: "Replay",
    timeline: "Scene timeline",
    speed: "Playback speed",
    loop: "Loop",
    fullscreen: "Fullscreen",
    exitFullscreen: "Exit fullscreen",
    fullscreenFailed: "Fullscreen isn't available here.",
    beatsLabel: "Beats",
    beat: (n) => `Beat ${n} of ${SCENE_BEAT_COUNT}`,
    still: "Still image",
    downloadStill: "Download image",
    copyImage: "Copy image",
    copyImageFailed: "Could not copy the image. Try downloading it instead.",
    downloadClip: "Download clip",
    buildingClip: "Encoding clip…",
    share: "Share scene",
    shared: "Shared",
    copy: "Copy text",
    copied: "Copied",
    copyCommand: "Copy command",
    copyLink: "Copy link",
    archiveCount: (n) => (n === 1 ? "1 animated fortune" : `${n} animated fortunes`),
    empty: "No animated fortunes published for this language yet.",
    loadFailed: "Could not load this animated fortune right now.",
    reduced: "Motion is off. Showing a still image.",
    clipUnavailable: "This browser can save the image. It cannot build a clip.",
    legacyNotice:
      "That fortune doesn't have an animated scene yet — showing the latest daily scene instead.",
    credit: "webfortune.app · A little wisdom. A lot of moo.",
    footer: "A small corner of the internet, just for you.",
    consentText:
      "Help improve webfortune with anonymous usage analytics? No fortune text is ever sent.",
    consentAccept: "Allow",
    consentReject: "No thanks",
    analytics: "Analytics",
  },
  de: {
    title: "webfortune — täglicher animierter Spruch",
    description:
      "Ein illustrierter Spruch pro Tag und Sprache. Tägliche animierte Cowsay-Szenen ansehen, teilen und herunterladen.",
    ogLocale: "de_DE",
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
    clearFilters: "Filter zurücksetzen",
    latest: "Neueste",
    play: "Abspielen",
    pause: "Pause",
    replay: "Neu starten",
    timeline: "Szenen-Zeitleiste",
    speed: "Wiedergabegeschwindigkeit",
    loop: "Schleife",
    fullscreen: "Vollbild",
    exitFullscreen: "Vollbild verlassen",
    fullscreenFailed: "Vollbild ist hier nicht verfügbar.",
    beatsLabel: "Szenen",
    beat: (n) => `Szene ${n} von ${SCENE_BEAT_COUNT}`,
    still: "Standbild",
    downloadStill: "Bild herunterladen",
    copyImage: "Bild kopieren",
    copyImageFailed: "Das Bild konnte nicht kopiert werden. Lade es stattdessen herunter.",
    downloadClip: "Clip herunterladen",
    buildingClip: "Clip wird erstellt…",
    share: "Szene teilen",
    shared: "Geteilt",
    copy: "Text kopieren",
    copied: "Kopiert",
    copyCommand: "Befehl kopieren",
    copyLink: "Link kopieren",
    archiveCount: (n) => (n === 1 ? "1 animierter Spruch" : `${n} animierte Sprüche`),
    empty: "Für diese Sprache gibt es noch keine animierten Sprüche.",
    loadFailed: "Dieser animierte Spruch konnte gerade nicht geladen werden.",
    reduced: "Bewegung ist aus. Ein Standbild wird gezeigt.",
    clipUnavailable: "Dieser Browser kann das Bild speichern, den Clip aber nicht erzeugen.",
    legacyNotice:
      "Für diesen Spruch gibt es noch keine animierte Szene — es wird die neueste Tagesszene gezeigt.",
    credit: "webfortune.app · Ein wenig Weisheit. Eine Menge Muh.",
    footer: "Eine kleine Ecke im Netz, nur für dich.",
    consentText: "Anonyme Nutzungsstatistiken zulassen? Es wird niemals ein Spruchtext gesendet.",
    consentAccept: "Erlauben",
    consentReject: "Nein danke",
    analytics: "Statistik",
  },
  es: {
    title: "webfortune — fortuna animada diaria",
    description:
      "Una fortuna ilustrada al día por idioma. Mira, comparte y descarga historias animadas de cowsay.",
    ogLocale: "es_ES",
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
    clearFilters: "Borrar filtros",
    latest: "Más reciente",
    play: "Reproducir",
    pause: "Pausa",
    replay: "Repetir",
    timeline: "Línea de tiempo",
    speed: "Velocidad de reproducción",
    loop: "Bucle",
    fullscreen: "Pantalla completa",
    exitFullscreen: "Salir de pantalla completa",
    fullscreenFailed: "Pantalla completa no está disponible aquí.",
    beatsLabel: "Escenas",
    beat: (n) => `Escena ${n} de ${SCENE_BEAT_COUNT}`,
    still: "Imagen fija",
    downloadStill: "Descargar imagen",
    copyImage: "Copiar imagen",
    copyImageFailed: "No se pudo copiar la imagen. Intenta descargarla en su lugar.",
    downloadClip: "Descargar clip",
    buildingClip: "Creando clip…",
    share: "Compartir escena",
    shared: "Compartido",
    copy: "Copiar texto",
    copied: "Copiado",
    copyCommand: "Copiar comando",
    copyLink: "Copiar enlace",
    archiveCount: (n) => (n === 1 ? "1 fortuna animada" : `${n} fortunas animadas`),
    empty: "Todavía no hay fortunas animadas publicadas para este idioma.",
    loadFailed: "No se pudo cargar esta fortuna animada ahora mismo.",
    reduced: "El movimiento está desactivado. Se muestra una imagen fija.",
    clipUnavailable: "Este navegador puede guardar la imagen, pero no crear el clip.",
    legacyNotice:
      "Esa fortuna aún no tiene escena animada — mostramos la última escena diaria.",
    credit: "webfortune.app · Un poco de sabiduría. Mucho muu.",
    footer: "Un pequeño rincón de internet, solo para ti.",
    consentText: "¿Permitir analítica anónima de uso? Nunca se envía el texto de la fortuna.",
    consentAccept: "Permitir",
    consentReject: "No, gracias",
    analytics: "Analítica",
  },
  pt: {
    title: "webfortune — fortuna animada diária",
    description:
      "Uma fortuna ilustrada por dia e por idioma. Assista, partilhe e baixe histórias animadas de cowsay.",
    ogLocale: "pt_BR",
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
    clearFilters: "Limpar filtros",
    latest: "Mais recente",
    play: "Reproduzir",
    pause: "Pausar",
    replay: "Repetir",
    timeline: "Linha do tempo",
    speed: "Velocidade de reprodução",
    loop: "Loop contínuo",
    fullscreen: "Tela cheia",
    exitFullscreen: "Sair da tela cheia",
    fullscreenFailed: "Tela cheia não está disponível aqui.",
    beatsLabel: "Cenas",
    beat: (n) => `Cena ${n} de ${SCENE_BEAT_COUNT}`,
    still: "Imagem estática",
    downloadStill: "Baixar imagem",
    copyImage: "Copiar imagem",
    copyImageFailed: "Não foi possível copiar a imagem. Tente baixá-la.",
    downloadClip: "Baixar clipe",
    buildingClip: "Montando clipe…",
    share: "Partilhar cena",
    shared: "Partilhado",
    copy: "Copiar texto",
    copied: "Copiado",
    copyCommand: "Copiar comando",
    copyLink: "Copiar link",
    archiveCount: (n) => (n === 1 ? "1 fortuna animada" : `${n} fortunas animadas`),
    empty: "Ainda não há fortunas animadas publicadas para este idioma.",
    loadFailed: "Não foi possível carregar esta fortuna animada agora.",
    reduced: "O movimento está desligado. Mostrando uma imagem estática.",
    clipUnavailable: "Este navegador pode salvar a imagem, mas não monta o clipe.",
    legacyNotice:
      "Essa fortuna ainda não tem cena animada — mostrando a cena diária mais recente.",
    credit: "webfortune.app · Um pouco de sabedoria. Muito muu.",
    footer: "Um cantinho da internet, só para você.",
    consentText: "Permitir estatísticas anônimas de uso? Nenhum texto de fortuna é enviado.",
    consentAccept: "Permitir",
    consentReject: "Não, obrigado",
    analytics: "Estatísticas",
  },
};

function detectBrowserLocale(): string {
  if (typeof window === "undefined") return "en";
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

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const BEAT_NUMBERS = [1, 2, 3, 4] as const;

export default function AnimatedApp() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stageFrameRef = useRef<HTMLDivElement | null>(null);
  const scrubberRef = useRef<HTMLInputElement | null>(null);
  const playerRef = useRef<ScenePlayer | null>(null);
  const loadSeqRef = useRef(0);
  const copyImageTimerRef = useRef<number | null>(null);

  const [allScenes, setAllScenes] = useState<SceneIndexEntry[]>([]);
  const [indexLoaded, setIndexLoaded] = useState(false);
  const [filterState, setFilterState] = useState({
    locale: "en",
    date: "",
    cow: "",
    category: "",
    fortune: "",
    reason: "daily",
  });

  const [activeManifest, setActiveManifest] = useState<SceneManifest | null>(null);
  const [playing, setPlaying] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [loop, setLoop] = useState(true);
  const [playbackSec, setPlaybackSec] = useState(0);
  const [activeBeat, setActiveBeat] = useState(1);
  const [clipSupported, setClipSupported] = useState(false);
  const [imageCopySupported, setImageCopySupported] = useState(false);
  const [buildingClip, setBuildingClip] = useState(false);
  const [fullscreenSupported, setFullscreenSupported] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [statusError, setStatusError] = useState(false);
  const [shareButtonText, setShareButtonText] = useState<string | null>(null);
  const [copyButtonText, setCopyButtonText] = useState<string | null>(null);
  const [copiedImage, setCopiedImage] = useState(false);
  const [commandButtonText, setCommandButtonText] = useState<string | null>(null);
  const [linkButtonText, setLinkButtonText] = useState<string | null>(null);

  const [showConsent, setShowConsent] = useState(false);
  const [showAnalyticsPrefs, setShowAnalyticsPrefs] = useState(false);
  const [localeMenuOpen, setLocaleMenuOpen] = useState(false);
  const localeDropdownRef = useRef<HTMLDivElement | null>(null);
  const localeTriggerRef = useRef<HTMLButtonElement | null>(null);

  const copy = TRANSLATIONS[filterState.locale] || TRANSLATIONS.en;
  const activeLocaleOption =
    LOCALE_OPTIONS.find((option) => option.id === filterState.locale) || LOCALE_OPTIONS[0];

  const selectLocale = useCallback((nextLocale: string) => {
    window.localStorage?.setItem("webfortune-locale", nextLocale);
    setFilterState({
      locale: nextLocale,
      date: "",
      cow: "",
      category: "",
      fortune: "",
      reason: "filter",
    });
    setLocaleMenuOpen(false);
    localeTriggerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!localeMenuOpen) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (
        localeDropdownRef.current &&
        !localeDropdownRef.current.contains(event.target as Node)
      ) {
        setLocaleMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setLocaleMenuOpen(false);
        localeTriggerRef.current?.focus();
        return;
      }
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const items = Array.from(
          localeDropdownRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') || [],
        );
        if (items.length === 0) return;
        event.preventDefault();
        const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
        const delta = event.key === "ArrowDown" ? 1 : -1;
        const nextIndex =
          currentIndex === -1
            ? event.key === "ArrowDown"
              ? 0
              : items.length - 1
            : (currentIndex + delta + items.length) % items.length;
        items[nextIndex]?.focus();
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [localeMenuOpen]);

  const selection: SceneSelection = selectActiveScene(allScenes, filterState, utcToday()) as SceneSelection;
  const activeEntry = selection.scene;

  const trackSceneEvent = useCallback(
    (name: string, params: Record<string, string> = {}) => {
      if (!activeEntry && name !== "scene_view") return;
      track(name, {
        locale: filterState.locale,
        category: activeEntry?.category || "",
        cow: activeEntry?.cow || "",
        ...params,
      });
    },
    [activeEntry, filterState.locale],
  );

  useEffect(() => {
    document.documentElement.lang = filterState.locale;
    document.title = copy.title;
    const setMeta = (id: string, value: string) => {
      document.getElementById(id)?.setAttribute("content", value);
    };
    setMeta("meta-description", copy.description);
    setMeta("og-locale", copy.ogLocale);
    setMeta("og-title", copy.title);
    setMeta("og-description", copy.description);
    setMeta("twitter-title", copy.title);
    setMeta("twitter-description", copy.description);
  }, [copy.description, copy.ogLocale, copy.title, filterState.locale]);

  useEffect(() => {
    setClipSupported(Boolean(detectClientClipMimeType()));
    setImageCopySupported(
      typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function",
    );

    if (GA_ID) {
      installGoogleAnalytics(GA_ID);
      const consent = readConsent();
      if (!consent) setShowConsent(true);
      else setShowAnalyticsPrefs(true);
    }

    const initial = readAnimatedParams(window.location.search);
    const resolvedLocale = initial.locale || detectBrowserLocale();
    setFilterState({
      locale: resolvedLocale,
      date: initial.date,
      cow: initial.cow,
      category: initial.category,
      fortune: initial.fortune,
      reason: initial.fortune ? "permalink" : "daily",
    });

    if (canvasRef.current) {
      const player = new ScenePlayer(canvasRef.current, {
        onStateChange: ({ playing: isPlaying, reducedMotion: isReduced, hasScene }: PlayerState) => {
          setPlaying(isPlaying);
          setReducedMotion(isReduced);
          if (isReduced && hasScene) {
            const locCopy = TRANSLATIONS[resolvedLocale] || TRANSLATIONS.en;
            setStatusMessage(locCopy.reduced);
            setStatusError(false);
          }
        },
        onTimeChange: ({ elapsedMs, beatIndex }: PlayerTime) => {
          if (scrubberRef.current) {
            scrubberRef.current.value = String(Math.round(elapsedMs));
          }
          const sec = Math.floor(Math.max(0, Math.min(SCENE_DURATION_MS, elapsedMs)) / 1000);
          setPlaybackSec((prev) => (prev === sec ? prev : sec));
          setActiveBeat((prev) => (prev === beatIndex ? prev : beatIndex));
        },
      });
      playerRef.current = player;
      const storedRate = readStoredPlaybackRate(window.localStorage);
      setPlaybackRate(storedRate);
      player.setPlaybackRate(storedRate);
      const storedLoop = readStoredLoop(window.localStorage);
      setLoop(storedLoop);
      player.setLoop(storedLoop);
      setReducedMotion(player.reducedMotion);
    }

    let cancelled = false;
    (async () => {
      try {
        const resp = await fetch(`${API_BASE}/scenes/index.json`);
        if (!resp.ok) throw new Error(`Index ${resp.status}`);
        const data = await resp.json();
        if (cancelled) return;
        setAllScenes(filterPublishedScenes(data.scenes, utcToday()));
      } catch {
        if (cancelled) return;
        setAllScenes([]);
        setStatusMessage(TRANSLATIONS[resolvedLocale]?.loadFailed || TRANSLATIONS.en.loadFailed);
        setStatusError(true);
      } finally {
        if (!cancelled) setIndexLoaded(true);
      }
    })();

    return () => {
      cancelled = true;
      if (copyImageTimerRef.current !== null) {
        window.clearTimeout(copyImageTimerRef.current);
        copyImageTimerRef.current = null;
      }
      playerRef.current?.destroy();
      playerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const frame = stageFrameRef.current;
    setFullscreenSupported(Boolean(document.fullscreenEnabled));
    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(frame) && document.fullscreenElement === frame);
    };
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    handleFullscreenChange();
    return () => document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  useEffect(() => {
    if (!indexLoaded) return;
    const seq = ++loadSeqRef.current;
    const player = playerRef.current;

    if (!activeEntry) {
      setActiveManifest(null);
      player?.pause();
      player?.disposeFrames();
      trackSceneEvent("scene_view", { reason: filterState.reason, result: "empty" });
      return;
    }

    const query = buildAnimatedQuery({
      locale: filterState.locale,
      date: activeEntry.date,
      cow: filterState.cow,
      category: filterState.category,
    });
    window.history.replaceState(null, "", `${window.location.pathname}${query}`);

    setStatusMessage("");
    setStatusError(false);

    (async () => {
      try {
        const manifestUrl = `${API_BASE}/scenes/v1/${encodeURIComponent(activeEntry.locale)}/${encodeURIComponent(activeEntry.date)}/manifest.json`;
        const resp = await fetch(manifestUrl);
        if (!resp.ok) throw new Error(`Manifest ${resp.status}`);
        const manifest: SceneManifest = await resp.json();
        if (seq !== loadSeqRef.current) return;

        const frameUrls = [1, 2, 3, 4].map(
          (n) =>
            `${API_BASE}/scenes/v1/${encodeURIComponent(activeEntry.locale)}/${encodeURIComponent(activeEntry.date)}/frame-${n}.jpg`,
        );
        const drawables = await loadFrameDrawables(frameUrls);
        if (seq !== loadSeqRef.current) {
          for (const d of drawables) d.dispose();
          return;
        }

        setActiveManifest(manifest);
        if (player) {
          await player.setScene(manifest, drawables, { credit: copy.credit });
          if (player.reducedMotion) {
            setStatusMessage(copy.reduced);
            setStatusError(false);
            trackSceneEvent("scene_view", { reason: filterState.reason, result: "reduced_motion" });
            trackSceneEvent("scene_play", { result: "still" });
          } else {
            if (!detectClientClipMimeType()) {
              setStatusMessage(copy.clipUnavailable);
              setStatusError(false);
            }
            player.play();
            trackSceneEvent("scene_view", { reason: filterState.reason, result: "ready" });
            trackSceneEvent("scene_play", { result: "played" });
          }
        }
      } catch {
        if (seq !== loadSeqRef.current) return;
        setActiveManifest(null);
        setStatusMessage(copy.loadFailed);
        setStatusError(true);
      }
    })();
  }, [
    activeEntry,
    copy.clipUnavailable,
    copy.credit,
    copy.loadFailed,
    copy.reduced,
    filterState.category,
    filterState.cow,
    filterState.locale,
    filterState.reason,
    indexLoaded,
    trackSceneEvent,
  ]);

  const currentPermalink = () => {
    const query = buildAnimatedQuery({
      locale: filterState.locale,
      date: activeEntry?.date || "",
      cow: selection.appliedFilters.cow,
      category: selection.appliedFilters.category,
    });
    return `${window.location.origin}/${query}`;
  };

  const handleDownloadStill = async () => {
    if (!activeManifest || !playerRef.current) return;
    try {
      const blob = await playerRef.current.exportPngBlob();
      triggerDownload(blob, `webfortune-${activeManifest.fortuneId}-${activeManifest.cow}.png`);
      trackSceneEvent("scene_download", { format: "png", result: "downloaded" });
    } catch {
      setStatusMessage(copy.loadFailed);
      setStatusError(true);
      trackSceneEvent("scene_download", { format: "png", result: "failed" });
    }
  };

  const handleCopyImage = async () => {
    if (!activeManifest || !playerRef.current) return;
    try {
      if (
        typeof ClipboardItem === "undefined" ||
        typeof navigator.clipboard?.write !== "function"
      ) {
        throw new Error("CLIPBOARD_IMAGE_UNSUPPORTED");
      }
      const item = new ClipboardItem({
        "image/png": playerRef.current.exportPngBlob(),
      });
      await navigator.clipboard.write([item]);
      if (statusError) {
        setStatusMessage("");
        setStatusError(false);
      }
      if (copyImageTimerRef.current !== null) {
        window.clearTimeout(copyImageTimerRef.current);
      }
      setCopiedImage(true);
      copyImageTimerRef.current = window.setTimeout(() => {
        setCopiedImage(false);
        copyImageTimerRef.current = null;
      }, 1800);
      trackSceneEvent("scene_share", { format: "png", result: "copied_image" });
    } catch {
      setStatusMessage(copy.copyImageFailed);
      setStatusError(true);
    }
  };

  const handleDownloadClip = async () => {
    if (!activeManifest || !playerRef.current) return;
    setBuildingClip(true);
    try {
      const { blob, extension, format } = await playerRef.current.exportClipBlob();
      triggerDownload(
        blob,
        `webfortune-${activeManifest.fortuneId}-${activeManifest.cow}.${extension}`,
      );
      trackSceneEvent("scene_download", { format, result: "downloaded" });
    } catch (err) {
      const unavailable = err instanceof Error && err.message === "CLIP_UNAVAILABLE";
      setStatusMessage(unavailable ? copy.clipUnavailable : copy.loadFailed);
      setStatusError(!unavailable);
      trackSceneEvent("scene_download", { format: "webm", result: "failed" });
    } finally {
      setBuildingClip(false);
    }
  };

  const handleShare = async () => {
    if (!activeManifest || !playerRef.current) return;
    const url = currentPermalink();
    const text = `${activeManifest.fortune}\n\n${url}`;
    try {
      if (typeof navigator.share === "function") {
        const pngBlob = await playerRef.current.exportPngBlob();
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
        setShareButtonText(copy.shared);
        window.setTimeout(() => setShareButtonText(null), 1800);
        return;
      }
      await navigator.clipboard.writeText(url);
      setShareButtonText(copy.copied);
      window.setTimeout(() => setShareButtonText(null), 1800);
      trackSceneEvent("scene_share", { format: "url", result: "files_unsupported" });
    } catch (err) {
      const cancelled = err instanceof Error && err.name === "AbortError";
      trackSceneEvent("scene_share", {
        format: "url",
        result: cancelled ? "cancelled" : "failed",
      });
    }
  };

  const handleCopy = async () => {
    if (!activeManifest) return;
    try {
      await navigator.clipboard.writeText(activeManifest.fortune);
      setCopyButtonText(copy.copied);
      window.setTimeout(() => setCopyButtonText(null), 1800);
    } catch {
      setStatusMessage(copy.loadFailed);
      setStatusError(true);
    }
  };

  const handleCopyCommand = async () => {
    if (!activeEntry) return;
    try {
      await navigator.clipboard.writeText(commandForScene(activeEntry));
      setCommandButtonText(copy.copied);
      window.setTimeout(() => setCommandButtonText(null), 1800);
    } catch {
      setStatusMessage(copy.loadFailed);
      setStatusError(true);
    }
  };

  const handleCopyLink = async () => {
    if (!activeEntry) return;
    try {
      await navigator.clipboard.writeText(currentPermalink());
      setLinkButtonText(copy.copied);
      window.setTimeout(() => setLinkButtonText(null), 1800);
      trackSceneEvent("scene_share", { format: "url", result: "copied_link" });
    } catch {
      setStatusMessage(copy.loadFailed);
      setStatusError(true);
    }
  };

  const handleTogglePlay = useCallback(() => {
    if (reducedMotion || !activeManifest) return;
    playerRef.current?.togglePlay();
    if (playerRef.current?.playing) {
      trackSceneEvent("scene_play", { result: "played" });
    }
  }, [activeManifest, reducedMotion, trackSceneEvent]);

  const handleToggleFullscreen = useCallback(async () => {
    const frame = stageFrameRef.current;
    if (!frame || !fullscreenSupported) return;
    try {
      if (document.fullscreenElement === frame) {
        await document.exitFullscreen();
      } else {
        await frame.requestFullscreen();
      }
    } catch {
      setStatusMessage(copy.fullscreenFailed);
      setStatusError(true);
    }
  }, [copy.fullscreenFailed, fullscreenSupported]);

  const handleReplay = useCallback(() => {
    if (reducedMotion || !activeManifest) return;
    playerRef.current?.restart();
    trackSceneEvent("scene_play", { result: "replayed" });
  }, [activeManifest, reducedMotion, trackSceneEvent]);

  const handleJumpBeat = useCallback(
    (beat: number) => {
      if (reducedMotion || !activeManifest) return;
      playerRef.current?.seek(beatStartMs(beat, SCENE_DURATION_MS, SCENE_BEAT_COUNT));
    },
    [activeManifest, reducedMotion],
  );

  const handleScrub = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      if (reducedMotion || !activeManifest) return;
      playerRef.current?.seek(Number(event.target.value));
    },
    [activeManifest, reducedMotion],
  );

  const jumpToLatest = useCallback(() => {
    setFilterState((prev) => {
      if (!prev.date && !prev.fortune) return prev;
      return { ...prev, date: "", fortune: "", reason: "latest" };
    });
  }, []);

  const surpriseAvailable =
    selection.filters.showSurprise && selection.matchingScenes.length >= 2;
  const activeDate = activeEntry?.date;
  const handleSurprise = useCallback(() => {
    if (!surpriseAvailable) return;
    const pool = selection.matchingScenes.filter((s) => s.date !== activeDate);
    const pick = pool[Math.floor(Math.random() * pool.length)] || selection.matchingScenes[0];
    setFilterState((prev) => ({
      ...prev,
      date: pick.date,
      fortune: "",
      reason: "archive",
    }));
  }, [activeDate, selection.matchingScenes, surpriseAvailable]);

  const handlePlaybackRate = useCallback((event: ChangeEvent<HTMLSelectElement>) => {
    const rate = clampPlaybackRate(event.target.value);
    setPlaybackRate(rate);
    playerRef.current?.setPlaybackRate(rate);
    writeStoredPlaybackRate(window.localStorage, rate);
  }, []);

  const handleStepPlaybackRate = useCallback(
    (direction: number) => {
      if (reducedMotion || !activeManifest) return;
      const rate = stepPlaybackRate(playbackRate, direction);
      if (rate === playbackRate) return;
      setPlaybackRate(rate);
      playerRef.current?.setPlaybackRate(rate);
      writeStoredPlaybackRate(window.localStorage, rate);
    },
    [activeManifest, playbackRate, reducedMotion],
  );

  const handleToggleLoop = useCallback(() => {
    if (reducedMotion || !activeManifest) return;
    const next = !loop;
    setLoop(next);
    playerRef.current?.setLoop(next);
    writeStoredLoop(window.localStorage, next);
  }, [activeManifest, loop, reducedMotion]);

  useEffect(() => {
    const handleShortcutKey = (event: KeyboardEvent) => {
      if (localeMenuOpen || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "SELECT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "BUTTON" ||
          target.tagName === "A" ||
          target.isContentEditable)
      ) {
        return;
      }

      if (event.key === " " || event.key === "k" || event.key === "K") {
        if (!activeManifest || reducedMotion) return;
        event.preventDefault();
        handleTogglePlay();
        return;
      }
      if (event.key === "r" || event.key === "R") {
        if (!activeManifest || reducedMotion) return;
        event.preventDefault();
        handleReplay();
        return;
      }
      if (event.key === "l" || event.key === "L") {
        if (!activeManifest || reducedMotion) return;
        event.preventDefault();
        handleToggleLoop();
        return;
      }
      if (event.key === "<" || event.key === ">") {
        if (!activeManifest || reducedMotion) return;
        event.preventDefault();
        handleStepPlaybackRate(event.key === ">" ? 1 : -1);
        return;
      }
      if (event.key >= "1" && event.key <= "4") {
        if (!activeManifest || reducedMotion) return;
        event.preventDefault();
        handleJumpBeat(Number(event.key));
        return;
      }
      if (event.key === "t" || event.key === "T") {
        if (!selection.scene) return;
        event.preventDefault();
        jumpToLatest();
        return;
      }
      if (event.key === "f" || event.key === "F") {
        if (!fullscreenSupported || !selection.scene) return;
        event.preventDefault();
        void handleToggleFullscreen();
        return;
      }
      if (event.key === "c" || event.key === "C") {
        if (!activeManifest) return;
        event.preventDefault();
        void handleCopyLink();
        return;
      }
      if (event.key === "s" || event.key === "S") {
        if (!surpriseAvailable) return;
        event.preventDefault();
        handleSurprise();
        return;
      }
      if (event.key === "ArrowLeft" && selection.prevScene) {
        event.preventDefault();
        const prevDate = selection.prevScene.date;
        setFilterState((prev) => ({
          ...prev,
          date: prevDate,
          fortune: "",
          reason: "archive",
        }));
        return;
      }
      if (event.key === "ArrowRight" && selection.nextScene) {
        event.preventDefault();
        const nextDate = selection.nextScene.date;
        setFilterState((prev) => ({
          ...prev,
          date: nextDate,
          fortune: "",
          reason: "archive",
        }));
      }
    };
    window.addEventListener("keydown", handleShortcutKey);
    return () => window.removeEventListener("keydown", handleShortcutKey);
  }, [
    activeManifest,
    fullscreenSupported,
    handleJumpBeat,
    handleCopyLink,
    handleReplay,
    handleSurprise,
    handleStepPlaybackRate,
    handleToggleFullscreen,
    handleToggleLoop,
    handleTogglePlay,
    jumpToLatest,
    localeMenuOpen,
    reducedMotion,
    selection.nextScene,
    selection.prevScene,
    selection.scene,
    surpriseAvailable,
  ]);

  const { filters } = selection;
  const playbackDisabled = reducedMotion || !activeManifest;
  const formattedTime = `${formatPlaybackTime(playbackSec * 1000)} / ${formatPlaybackTime(SCENE_DURATION_MS)}`;
  const hasArchiveFilters =
    filters.showDateFilter ||
    filters.showCowFilter ||
    filters.showCategoryFilter ||
    filters.showSurprise;
  const filtersActive =
    (filters.showCowFilter || filters.showCategoryFilter) &&
    Boolean(filterState.cow || filterState.category);
  const clearFilters = () => {
    setFilterState((prev) => ({
      ...prev,
      cow: "",
      category: "",
      date: "",
      fortune: "",
      reason: "filter",
    }));
    window.requestAnimationFrame(() => {
      document
        .getElementById(filters.showCowFilter ? "cow-filter" : "category-filter")
        ?.focus();
    });
  };

  return (
    <div id="page" className="page animated-page mx-auto flex min-h-svh w-full min-w-0 flex-col px-12">
      <header className="header flex h-[92px] items-center justify-between">
        <a className="brand" href="/" aria-label="webfortune home">
          <span className="brand-icon" aria-hidden="true">
            (oo)
          </span>
          webfortune<span className="brand-dot">.</span>
        </a>
        <div className="animated-header-right">
          <span className="surface-pill" id="surface-pill">
            {copy.surfacePill}
          </span>
          <div className="locale-dropdown" ref={localeDropdownRef}>
            <button
              ref={localeTriggerRef}
              id="locale"
              type="button"
              className="locale-trigger"
              aria-haspopup="listbox"
              aria-expanded={localeMenuOpen}
              aria-controls="locale-menu"
              aria-label={`${copy.language}: ${activeLocaleOption.label}`}
              onClick={() => setLocaleMenuOpen((open) => !open)}
            >
              <span className="locale-code">[{activeLocaleOption.code}]</span>
              <ChevronDown aria-hidden="true" className="locale-chevron" />
            </button>
            <ul
              id="locale-menu"
              className="locale-menu"
              role="listbox"
              aria-label={copy.language}
              hidden={!localeMenuOpen}
            >
              {LOCALE_OPTIONS.map((option) => {
                const isSelected = filterState.locale === option.id;
                return (
                  <li key={option.id} role="presentation">
                    <button
                      type="button"
                      role="option"
                      className="locale-option"
                      aria-selected={isSelected}
                      data-locale={option.id}
                      onClick={() => selectLocale(option.id)}
                    >
                      <span className="locale-option-code">[{option.code}]</span>
                      <span className="locale-option-name">{option.label}</span>
                      {isSelected && <Check aria-hidden="true" className="locale-option-check" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
          <a
            className="source-link"
            href="https://github.com/rodrinac/webfortune"
            target="_blank"
            rel="noreferrer"
          >
            <span id="source-label">{copy.source}</span>
            <ExternalLink aria-hidden="true" data-lucide="external-link" />
          </a>
        </div>
      </header>

      <div
        id="analytics-consent"
        className="analytics-consent"
        role="region"
        aria-labelledby="analytics-consent-text"
        hidden={!showConsent}
      >
        <p id="analytics-consent-text">{copy.consentText}</p>
        <div className="analytics-consent-actions">
          <button
            data-slot="button"
            data-variant="outline"
            type="button"
            id="analytics-reject"
            onClick={() => {
              applyAnalyticsChoice("denied", GA_ID);
              setShowConsent(false);
              setShowAnalyticsPrefs(true);
            }}
          >
            {copy.consentReject}
          </button>
          <button
            data-slot="button"
            data-variant="default"
            type="button"
            id="analytics-accept"
            onClick={() => {
              applyAnalyticsChoice("granted", GA_ID);
              setShowConsent(false);
              setShowAnalyticsPrefs(true);
            }}
          >
            {copy.consentAccept}
          </button>
        </div>
      </div>

      <main className="animated-main">
        <section className="animated-intro">
          <p className="eyebrow">
            <span aria-hidden="true">✦</span> <span id="eyebrow">{copy.eyebrow}</span>
          </p>
          <h1 id="headline">{copy.headline}</h1>
          <p className="animated-subtitle" id="subtitle">
            {copy.subtitle}
          </p>
        </section>

        <section
          className={`filter-bar${hasArchiveFilters ? "" : " is-compact"}`}
          aria-label="Archive filters"
        >
          <div className="filter-group" id="date-group" hidden={!filters.showDateFilter}>
            <label data-slot="label" htmlFor="date-select" id="date-label">
              {copy.date}
            </label>
            <div className="date-nav">
              <button
                data-slot="button"
                data-variant="outline"
                type="button"
                id="prev-date"
                aria-label="Older fortune"
                disabled={!selection.prevScene}
                onClick={() => {
                  if (!selection.prevScene) return;
                  setFilterState((prev) => ({
                    ...prev,
                    date: selection.prevScene!.date,
                    fortune: "",
                    reason: "archive",
                  }));
                }}
              >
                <ChevronLeft aria-hidden="true" />
              </button>
              <div className="select-wrap">
                <select
                  data-slot="select"
                  id="date-select"
                  aria-label={copy.date}
                  value={activeEntry?.date || ""}
                  onChange={(e) =>
                    setFilterState((prev) => ({
                      ...prev,
                      date: e.target.value,
                      fortune: "",
                      reason: "archive",
                    }))
                  }
                >
                  {filters.dates.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
                <span data-slot="select-icon" aria-hidden="true">
                  <ChevronDown />
                </span>
              </div>
              <button
                data-slot="button"
                data-variant="outline"
                type="button"
                id="next-date"
                aria-label="Newer fortune"
                disabled={!selection.nextScene}
                onClick={() => {
                  if (!selection.nextScene) return;
                  setFilterState((prev) => ({
                    ...prev,
                    date: selection.nextScene!.date,
                    fortune: "",
                    reason: "archive",
                  }));
                }}
              >
                <ChevronRight aria-hidden="true" />
              </button>
              <button
                data-slot="button"
                data-variant="outline"
                type="button"
                id="latest-btn"
                aria-label={copy.latest}
                title={copy.latest}
                disabled={
                  !activeEntry || selection.matchingScenes[0]?.date === activeEntry.date
                }
                onClick={jumpToLatest}
              >
                <span id="latest-label">{copy.latest}</span>
              </button>
            </div>
          </div>

          <div className="filter-group" id="cow-group" hidden={!filters.showCowFilter}>
            <label data-slot="label" htmlFor="cow-filter" id="cow-label">
              {copy.character}
            </label>
            <div className="select-wrap">
              <select
                data-slot="select"
                id="cow-filter"
                aria-label={copy.character}
                value={filterState.cow}
                onChange={(e) =>
                  setFilterState((prev) => ({
                    ...prev,
                    cow: e.target.value,
                    date: "",
                    fortune: "",
                    reason: "filter",
                  }))
                }
              >
                <option value="">{copy.all}</option>
                {filters.cows.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <span data-slot="select-icon" aria-hidden="true">
                <ChevronDown />
              </span>
            </div>
          </div>

          <div className="filter-group" id="category-group" hidden={!filters.showCategoryFilter}>
            <label data-slot="label" htmlFor="category-filter" id="category-label">
              {copy.topic}
            </label>
            <div className="select-wrap">
              <select
                data-slot="select"
                id="category-filter"
                aria-label={copy.topic}
                value={filterState.category}
                onChange={(e) =>
                  setFilterState((prev) => ({
                    ...prev,
                    category: e.target.value,
                    date: "",
                    fortune: "",
                    reason: "filter",
                  }))
                }
              >
                <option value="">{copy.all}</option>
                {filters.categories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
              <span data-slot="select-icon" aria-hidden="true">
                <ChevronDown />
              </span>
            </div>
          </div>

          <button
            data-slot="button"
            data-variant="outline"
            type="button"
            id="surprise-btn"
            hidden={!filters.showSurprise}
            onClick={handleSurprise}
          >
            <Shuffle aria-hidden="true" />
            <span id="surprise-label">{copy.surprise}</span>
          </button>

          <button
            data-slot="button"
            data-variant="outline"
            type="button"
            id="clear-filters-btn"
            hidden={!filtersActive}
            onClick={clearFilters}
          >
            <X aria-hidden="true" />
            <span id="clear-filters-label">{copy.clearFilters}</span>
          </button>

          <span className="archive-count" id="archive-count" aria-live="polite">
            {copy.archiveCount(filters.totalInLocale)}
          </span>
        </section>

        <p className="notice-banner" id="legacy-notice" role="status" hidden={!selection.legacyFallback}>
          {selection.legacyFallback ? copy.legacyNotice : ""}
        </p>

        <section className="scene-workspace" aria-label="Animated fortune player">
          <div className="stage-column">
            <div
              ref={stageFrameRef}
              className="stage-frame"
              id="stage-frame"
              aria-describedby="scene-caption"
            >
              <canvas
                ref={canvasRef}
                id="scene-canvas"
                className="stage-canvas"
                width={1080}
                height={1920}
                role="img"
                aria-label={activeManifest?.alt || copy.headline}
              />
              <button
                type="button"
                id="stage-toggle"
                className="stage-hit-area"
                aria-label={playing ? copy.pause : copy.play}
                disabled={playbackDisabled}
                hidden={!activeEntry}
                onClick={handleTogglePlay}
              />
              <button
                type="button"
                id="fullscreen-toggle"
                className="stage-fullscreen"
                aria-label={isFullscreen ? copy.exitFullscreen : copy.fullscreen}
                title={isFullscreen ? copy.exitFullscreen : copy.fullscreen}
                aria-pressed={isFullscreen}
                hidden={!fullscreenSupported || !activeEntry}
                disabled={!activeEntry}
                onClick={handleToggleFullscreen}
              >
                {isFullscreen ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}
              </button>
              <div className="stage-empty" id="stage-empty" hidden={Boolean(activeEntry)}>
                <span className="stage-empty-cow" aria-hidden="true">
                  (oo)
                </span>
                <p id="stage-empty-text">{copy.empty}</p>
              </div>
            </div>

            <div className="stage-controls" id="stage-controls" hidden={!activeEntry}>
              <div className="stage-scrubber-row">
                <button
                  type="button"
                  id="replay-scene"
                  className="stage-replay-btn"
                  aria-label={copy.replay}
                  title={copy.replay}
                  disabled={playbackDisabled}
                  onClick={handleReplay}
                >
                  <RotateCcw aria-hidden="true" />
                </button>
                <input
                  ref={scrubberRef}
                  id="scene-scrubber"
                  className="stage-scrubber"
                  type="range"
                  min={0}
                  max={SCENE_DURATION_MS}
                  step={100}
                  defaultValue={0}
                  disabled={playbackDisabled}
                  aria-label={copy.timeline}
                  aria-valuetext={`${formattedTime} · ${copy.beat(activeBeat)}`}
                  onChange={handleScrub}
                />
                <span id="scene-time" className="stage-time" aria-live="off">
                  {formattedTime}
                </span>
                <select
                  id="playback-speed"
                  className="stage-speed"
                  aria-label={copy.speed}
                  title={copy.speed}
                  value={String(playbackRate)}
                  disabled={playbackDisabled}
                  onChange={handlePlaybackRate}
                >
                  {PLAYBACK_RATES.map((rate) => (
                    <option key={rate} value={String(rate)}>
                      {rate}×
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  id="loop-toggle"
                  className="stage-loop-btn"
                  aria-label={copy.loop}
                  title={copy.loop}
                  aria-pressed={loop}
                  disabled={playbackDisabled}
                  onClick={handleToggleLoop}
                >
                  {loop ? <Repeat aria-hidden="true" /> : <RepeatOff aria-hidden="true" />}
                </button>
              </div>
              <div className="stage-beats-row">
                <span className="stage-beats-label" id="beats-label">
                  {copy.beatsLabel}
                </span>
                <div className="beat-pills" role="group" aria-labelledby="beats-label">
                  {BEAT_NUMBERS.map((beat) => (
                    <button
                      key={beat}
                      type="button"
                      id={`beat-btn-${beat}`}
                      className="beat-pill"
                      data-beat={beat}
                      aria-label={copy.beat(beat)}
                      aria-pressed={!playbackDisabled && activeBeat === beat}
                      disabled={playbackDisabled}
                      onClick={() => handleJumpBeat(beat)}
                    >
                      {beat}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="detail-column">
            <div className="scene-meta-row" id="scene-meta">
              <span className="meta-chip">
                <span id="meta-date-label">{copy.date}</span>:{" "}
                <strong id="meta-date">{activeEntry?.date || "—"}</strong>
              </span>
              <span className="meta-chip">
                <span id="meta-cow-label">{copy.character}</span>:{" "}
                <strong id="meta-cow">{activeEntry?.cow || "—"}</strong>
              </span>
              <span className="meta-chip">
                <span id="meta-category-label">{copy.topic}</span>:{" "}
                <strong id="meta-category">{activeEntry?.category || "—"}</strong>
              </span>
            </div>

            <div className="command-preview" id="command-preview" aria-label="Terminal command">
              <span className="prompt-sigil" aria-hidden="true">
                $
              </span>
              <span id="command-text">
                {activeEntry ? commandForScene(activeEntry) : "fortune | cowsay"}
              </span>
              <button
                type="button"
                id="copy-command"
                className="command-copy-btn"
                aria-label={commandButtonText || copy.copyCommand}
                title={commandButtonText || copy.copyCommand}
                disabled={!activeEntry}
                onClick={handleCopyCommand}
              >
                {commandButtonText ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
                <span id="copy-command-label">{commandButtonText || copy.copyCommand}</span>
              </button>
            </div>

            <blockquote id="scene-caption" className="caption-card" aria-live="polite">
              {activeManifest?.fortune || ""}
            </blockquote>
            <p id="scene-alt" className="scene-alt-note">
              {activeEntry?.alt || ""}
            </p>

            <div className="scene-actions">
              <button
                data-slot="button"
                data-variant="default"
                type="button"
                id="play-toggle"
                disabled={playbackDisabled}
                onClick={handleTogglePlay}
              >
                {playing ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
                <span id="play-label">
                  {reducedMotion ? copy.still : playing ? copy.pause : copy.play}
                </span>
              </button>
              <button
                data-slot="button"
                data-variant="outline"
                type="button"
                id="download-still"
                disabled={!activeManifest}
                onClick={handleDownloadStill}
              >
                <ImageIcon aria-hidden="true" />
                <span id="download-still-label">{copy.downloadStill}</span>
              </button>
              {imageCopySupported ? (
                <button
                  data-slot="button"
                  data-variant="outline"
                  type="button"
                  id="copy-image"
                  disabled={!activeManifest}
                  onClick={handleCopyImage}
                >
                  {copiedImage ? (
                    <Check aria-hidden="true" />
                  ) : (
                    <ClipboardCopy aria-hidden="true" />
                  )}
                  <span id="copy-image-label">
                    {copiedImage ? copy.copied : copy.copyImage}
                  </span>
                </button>
              ) : null}
              <button
                data-slot="button"
                data-variant="outline"
                type="button"
                id="download-clip"
                disabled={!activeManifest || !clipSupported || buildingClip}
                onClick={handleDownloadClip}
              >
                <Clapperboard aria-hidden="true" />
                <span id="download-clip-label">
                  {buildingClip ? copy.buildingClip : copy.downloadClip}
                </span>
              </button>
              <button
                data-slot="button"
                data-variant="outline"
                type="button"
                id="share-scene"
                disabled={!activeManifest}
                onClick={handleShare}
              >
                <Share aria-hidden="true" />
                <span id="share-label">{shareButtonText || copy.share}</span>
              </button>
              <button
                data-slot="button"
                data-variant="outline"
                type="button"
                id="copy-caption"
                disabled={!activeManifest}
                onClick={handleCopy}
              >
                <Copy aria-hidden="true" />
                <span id="copy-label">{copyButtonText || copy.copy}</span>
              </button>
              <button
                data-slot="button"
                data-variant="outline"
                type="button"
                id="copy-link"
                disabled={!activeManifest}
                onClick={handleCopyLink}
              >
                <LinkIcon aria-hidden="true" />
                <span id="copy-link-label">{linkButtonText || copy.copyLink}</span>
              </button>
            </div>

            <p
              id="scene-status"
              className={`scene-status${statusError ? " is-error" : ""}`}
              role="status"
              aria-live="polite"
            >
              {statusMessage}
            </p>
            <p className="animated-shortcuts" id="animated-shortcuts" hidden={playbackDisabled}>
              <kbd data-slot="kbd">Space</kbd> {copy.play}/{copy.pause}
              {" · "}
              <kbd data-slot="kbd">R</kbd> {copy.replay}
              {" · "}
              <kbd data-slot="kbd">L</kbd> {copy.loop}
              {" · "}
              <kbd data-slot="kbd">&lt;</kbd>
              <kbd data-slot="kbd">&gt;</kbd> {copy.speed}
              {" · "}
              <kbd data-slot="kbd">C</kbd> {copy.copyLink}
              {" · "}
              <kbd data-slot="kbd">1</kbd>–<kbd data-slot="kbd">4</kbd> {copy.beatsLabel}
              {filters.showDateFilter ? (
                <>
                  {" · "}
                  <kbd data-slot="kbd">←</kbd>
                  <kbd data-slot="kbd">→</kbd> {copy.date}
                  {" · "}
                  <kbd data-slot="kbd">T</kbd> {copy.latest}
                </>
              ) : null}
              {surpriseAvailable ? (
                <>
                  {" · "}
                  <kbd data-slot="kbd">S</kbd> {copy.surprise}
                </>
              ) : null}
              {fullscreenSupported ? (
                <>
                  {" · "}
                  <kbd data-slot="kbd">F</kbd> {copy.fullscreen}
                </>
              ) : null}
            </p>
          </div>
        </section>
      </main>

      <footer>
        <div className="footer-info">
          <span id="footer-label">{copy.footer}</span>
          <a
            className="support-link"
            href="https://buymeacoffee.com/rodrinac"
            target="_blank"
            rel="noopener noreferrer"
            id="support-link"
          >
            Buy me a coffee ☕
          </a>
          <button
            type="button"
            className="analytics-preferences"
            id="analytics-preferences"
            hidden={!showAnalyticsPrefs}
            onClick={() => setShowConsent(true)}
          >
            {copy.analytics}
          </button>
        </div>
        <span className="palette" aria-label="Catppuccin Mocha theme">
          <i />
          <i />
          <i />
          <i />
          <span>Catppuccin Mocha</span>
        </span>
      </footer>
    </div>
  );
}
