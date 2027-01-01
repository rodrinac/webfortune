// @ts-nocheck
import {
  cowsay,
  cowthink,
  DEFAULT_COW,
  DEFAULT_THINK_COW,
} from "../cowsay.js";
import {
  applyAnalyticsChoice,
  installGoogleAnalytics,
  measurementId,
  readConsent,
  track,
} from "../analytics.js";
import {
  isFortuneId,
  readPageSettings,
  settingsQuery,
} from "../settings-url.js";

export function mountTerminalApp(): () => void {
  const abortController = new AbortController();
  const { signal } = abortController;
  document.body.classList.add("app-loading");
  const api = (process.env.NEXT_PUBLIC_API_URL || "/api").replace(/\/$/, "");
  const $ = (id) => document.getElementById(id);
  const cow = $("cow");
  const stage = $("fortune-stage");
  const locale = $("locale");
  const category = $("category");
  const length = $("length");
  const daily = $("daily");
  const think = $("think");
  const cowStyle = $("cow-style");
  const refresh = $("refresh");
  const copy = $("copy");
  const share = $("share");
  const screenshot = $("screenshot");
  if (typeof navigator.share === "function") share.hidden = false;
  let fortune = "";
  let fortuneId = "";
  let dailyOn = false;
  let thinkOn = false;
  let displayed = "Give me a moment. I'm chewing on a thought.";
  let cowArtwork = DEFAULT_COW;
  let busy = false;
  let navigation = 0;
  let navWaiters = [];
  let categoryLoad = 0;
  let cowLoad = 0;
  let copyTimer;
  let shareTimer;
  let screenshotTimer;

  const translations = {
    en: {
      name: "English",
      title: "webfortune — wisdom, with a moo",
      metaDescription:
        "A little wisdom from a very wise cow. Fresh fortunes, wrapped in a cozy Catppuccin terminal.",
      ogLocale: "en_US",
      loading: "Loading webfortune",
      source: "View source",
      eyebrow: "SMALL WORDS. BIG PASTURE.",
      headlineFirst: "A little wisdom.",
      headlineSecond: "A lot of",
      moo: "moo.",
      descriptionFirst: "A pocket-sized pause in your day.",
      descriptionSecond: "Let the cow do the talking.",
      terminal: "Fortune terminal",
      pasture: "~ / pasture",
      statusWaking: "Waking up the cow…",
      statusChewing: "Chewing on a thought…",
      statusFresh: "Fresh from the pasture",
      statusLast: "Keeping your last fortune",
      statusAway: "The pasture is out of reach",
      language: "Language",
      length: "Length",
      lengthAny: "Any",
      lengthShort: "Short",
      lengthLong: "Long",
      category: "A little about",
      cow: "Cow",
      everything: "Everything",
      daily: "Fortune of the day",
      think: "Thought bubble",
      moreOptions: "More Options",
      copy: "Copy",
      copied: "Copied!",
      share: "Share",
      shareFailed: "Not shared",
      copyScreenshot: "Copy screenshot",
      downloaded: "Downloaded",
      refresh: "Another fortune",
      refreshDaily: "Today's fortune",
      hintFirst: "Good things come to those who",
      hintSecond: "Press",
      hintThird: "for another.",
      hintThirdDaily: "for today's.",
      statusDaily: "Fortune of the day",
      footer: "A small corner of the internet, just for you.",
      support: "Buy me a coffee ☕",
      encoding: "UTF-8 · 100% grass-fed",
      timeout: "The cow is taking its time. Please try again.",
      busy: "The pasture is busy. Give it a moment and try again.",
      unreachable: "The cow couldn't reach the pasture. Please try again.",
      quiet: "An unusually quiet cow. Try another fortune.",
      fallback: "Even a wise cow needs a second try.",
      unavailable: "Everything (categories unavailable)",
      clipboard:
        "Clipboard unavailable. You can select and copy the fortune directly.",
      analyticsConsent:
        "Google Analytics can count visits and what you try. No ads.",
      analyticsAllow: "Allow",
      analyticsDecline: "No thanks",
      analyticsPreferences: "Analytics",
    },
    de: {
      name: "Deutsch",
      title: "webfortune — Weisheit mit Muh",
      metaDescription:
        "Ein wenig Weisheit von einer sehr weisen Kuh – frische Sprüche in einem gemütlichen Catppuccin-Terminal.",
      ogLocale: "de_DE",
      loading: "Webfortune wird geladen",
      source: "Quellcode ansehen",
      eyebrow: "KLEINE WORTE. GROSSE WEIDE.",
      headlineFirst: "Ein wenig Weisheit.",
      headlineSecond: "Eine Menge",
      moo: "Muh.",
      descriptionFirst: "Eine kleine Pause für deinen Tag.",
      descriptionSecond: "Lass die Kuh reden.",
      terminal: "Weisheits-Terminal",
      pasture: "~ / weide",
      statusWaking: "Die Kuh wacht auf…",
      statusChewing: "Denkt nach…",
      statusFresh: "Frisch von der Weide",
      statusLast: "Die letzte Weisheit bleibt",
      statusAway: "Die Weide ist nicht erreichbar",
      language: "Sprache",
      length: "Länge",
      lengthAny: "Beliebig",
      lengthShort: "Kurz",
      lengthLong: "Lang",
      category: "Ein wenig über",
      cow: "Kuh",
      everything: "Alles",
      daily: "Spruch des Tages",
      think: "Gedankenblase",
      moreOptions: "Mehr Optionen",
      copy: "Kopieren",
      copied: "Kopiert!",
      share: "Teilen",
      shareFailed: "Nicht geteilt",
      copyScreenshot: "Screenshot kopieren",
      downloaded: "Heruntergeladen",
      refresh: "Neue Weisheit",
      refreshDaily: "Heutiger Spruch",
      hintFirst: "Gute Dinge kommen zu denen, die",
      hintSecond: "Drücke",
      hintThird: "für eine neue.",
      hintThirdDaily: "für den heutigen.",
      statusDaily: "Spruch des Tages",
      footer: "Eine kleine Ecke des Internets, nur für dich.",
      support: "Spendier mir einen Kaffee ☕",
      encoding: "UTF-8 · 100% grasgefüttert",
      timeout: "Die Kuh lässt sich Zeit. Bitte versuche es erneut.",
      busy: "Die Weide ist voll. Versuch es gleich noch einmal.",
      unreachable: "Die Kuh erreicht die Weide nicht. Bitte versuche es erneut.",
      quiet: "Eine ungewöhnlich stille Kuh. Versuch eine andere Weisheit.",
      fallback: "Auch eine weise Kuh braucht manchmal einen zweiten Versuch.",
      unavailable: "Alles (Kategorien nicht verfügbar)",
      clipboard: "Zwischenablage nicht verfügbar. Kopiere den Text direkt.",
      analyticsConsent:
        "Google Analytics kann Besuche und deine Auswahl zählen. Keine Werbung.",
      analyticsAllow: "Erlauben",
      analyticsDecline: "Nein danke",
      analyticsPreferences: "Analysen",
    },
    es: {
      name: "Español",
      title: "webfortune — sabiduría con muu",
      metaDescription:
        "Un poco de sabiduría de una vaca muy sabia: fortunas frescas en una acogedora terminal Catppuccin.",
      ogLocale: "es_ES",
      loading: "Cargando webfortune",
      source: "Ver código fuente",
      eyebrow: "PALABRAS PEQUEÑAS. PRADERA ENORME.",
      headlineFirst: "Un poco de sabiduría.",
      headlineSecond: "Mucho",
      moo: "muu.",
      descriptionFirst: "Una pequeña pausa para tu día.",
      descriptionSecond: "Deja que hable la vaca.",
      terminal: "Terminal de fortuna",
      pasture: "~ / pradera",
      statusWaking: "Despertando a la vaca…",
      statusChewing: "Pensando un poco…",
      statusFresh: "Recién salida de la pradera",
      statusLast: "Conservando tu fortuna anterior",
      statusAway: "La pradera no responde",
      language: "Idioma",
      length: "Longitud",
      lengthAny: "Cualquiera",
      lengthShort: "Corta",
      lengthLong: "Larga",
      category: "Un poco sobre",
      cow: "Vaca",
      everything: "Todo",
      daily: "Fortuna del día",
      think: "Bocadillo de pensamiento",
      moreOptions: "Más opciones",
      copy: "Copiar",
      copied: "¡Copiado!",
      share: "Compartir",
      shareFailed: "No compartido",
      copyScreenshot: "Copiar captura",
      downloaded: "Descargada",
      refresh: "Otra fortuna",
      refreshDaily: "Fortuna de hoy",
      hintFirst: "Las cosas buenas llegan a quienes",
      hintSecond: "Pulsa",
      hintThird: "para otra.",
      hintThirdDaily: "para la de hoy.",
      statusDaily: "Fortuna del día",
      footer: "Un pequeño rincón de internet, solo para ti.",
      support: "Invítame a un café ☕",
      encoding: "UTF-8 · 100% alimentada con pasto",
      timeout: "La vaca se está tomando su tiempo. Inténtalo de nuevo.",
      busy: "La pradera está ocupada. Inténtalo en un momento.",
      unreachable: "La vaca no pudo llegar a la pradera. Inténtalo de nuevo.",
      quiet: "Una vaca inusualmente silenciosa. Prueba otra fortuna.",
      fallback: "Hasta una vaca sabia necesita un segundo intento.",
      unavailable: "Todo (categorías no disponibles)",
      clipboard: "Portapapeles no disponible. Copia la fortuna directamente.",
      analyticsConsent:
        "Google Analytics puede contar las visitas y lo que pruebas. Sin anuncios.",
      analyticsAllow: "Permitir",
      analyticsDecline: "No, gracias",
      analyticsPreferences: "Analítica",
    },
    pt: {
      name: "Português",
      title: "webfortune — sabedoria com muu",
      metaDescription:
        "Um pouco de sabedoria de uma vaca muito sábia: mensagens frescas em um terminal Catppuccin aconchegante.",
      ogLocale: "pt_BR",
      loading: "Carregando webfortune",
      source: "Ver código-fonte",
      eyebrow: "PALAVRAS PEQUENAS. PASTO IMENSO.",
      headlineFirst: "Um pouco de sabedoria.",
      headlineSecond: "Muito",
      moo: "muu.",
      descriptionFirst: "Uma pequena pausa no seu dia.",
      descriptionSecond: "Deixe a vaca falar.",
      terminal: "Terminal da fortuna",
      pasture: "~ / pasto",
      statusWaking: "Acordando a vaca…",
      statusChewing: "Matutando uma ideia…",
      statusFresh: "Fresca do pasto",
      statusLast: "Mantendo sua fortuna anterior",
      statusAway: "O pasto está fora do alcance",
      language: "Idioma",
      length: "Tamanho",
      lengthAny: "Qualquer",
      lengthShort: "Curta",
      lengthLong: "Longa",
      category: "Um pouco sobre",
      cow: "Vaca",
      everything: "Tudo",
      daily: "Fortuna do dia",
      think: "Balão de pensamento",
      moreOptions: "Mais opções",
      copy: "Copiar",
      copied: "Copiado!",
      share: "Partilhar",
      shareFailed: "Não partilhado",
      copyScreenshot: "Copiar captura",
      downloaded: "Baixada",
      refresh: "Outra fortuna",
      refreshDaily: "Fortuna de hoje",
      hintFirst: "Coisas boas chegam para quem",
      hintSecond: "Pressione",
      hintThird: "para outra.",
      hintThirdDaily: "para a de hoje.",
      statusDaily: "Fortuna do dia",
      footer: "Um pequeno canto da internet, só para você.",
      support: "Pague-me um café ☕",
      encoding: "UTF-8 · 100% alimentada com capim",
      timeout: "A vaca está demorando. Tente novamente.",
      busy: "O pasto está ocupado. Tente novamente em instantes.",
      unreachable: "A vaca não conseguiu chegar ao pasto. Tente novamente.",
      quiet: "Uma vaca silenciosa demais. Tente outra fortuna.",
      fallback: "Até uma vaca sábia precisa de uma segunda tentativa.",
      unavailable: "Tudo (categorias indisponíveis)",
      clipboard:
        "Área de transferência indisponível. Copie a fortuna diretamente.",
      analyticsConsent:
        "O Google Analytics pode contar visitas e o que você experimenta. Sem anúncios.",
      analyticsAllow: "Permitir",
      analyticsDecline: "Não, obrigado",
      analyticsPreferences: "Analítica",
    },
  };

  const initialSearch = window.location.search;
  let defaultLocale = detectLocale();
  let currentLocale = defaultLocale;

  function detectLocale() {
    const language = (navigator.language || "en").slice(0, 2).toLowerCase();
    return translations[language] ? language : "en";
  }

  function optionValues(select) {
    return [...select.options].map((option) => option.value);
  }

  function fallbackLocale() {
    const detected = detectLocale();
    const values = optionValues(locale);
    if (values.includes(detected)) return detected;
    if (values.includes("en")) return "en";
    return values[0] || detected;
  }

  function currentSettings() {
    return {
      locale: currentLocale,
      cow: cowStyle.value,
      category: category.value,
      length: length.value,
      think: thinkOn,
      fortune: dailyOn ? "" : fortuneId,
      daily: dailyOn,
      defaultLocale,
    };
  }

  // Refresh and Space push a history entry after a new random fortune loads.
  // The first visit, settings changes, daily mode, invalid ids, failures, and
  // Back/Forward itself replace the current entry so they do not grow history.
  function syncSettingsUrl({ mode = "replace" } = {}) {
    const search = settingsQuery(currentSettings());
    const next = `${location.pathname}${search}${location.hash}`;
    if (next === `${location.pathname}${location.search}${location.hash}`) return;
    if (mode === "push") history.pushState(null, "", next);
    else history.replaceState(null, "", next);
  }

  function categoryNames() {
    return optionValues(category).filter((value) => value !== "");
  }

  function pageLists() {
    return {
      locales: optionValues(locale),
      cows: optionValues(cowStyle),
      categories: categoryNames(),
      defaultLocale,
    };
  }

  function setControlsDisabled(disabled) {
    refresh.disabled = disabled;
    locale.disabled = disabled;
    length.disabled = disabled;
    daily.disabled = disabled;
    think.disabled = disabled;
    category.disabled = disabled || category.options.length < 2;
    cowStyle.disabled = disabled || cowStyle.options.length < 2;
    copy.disabled = disabled || !fortune;
    share.disabled = disabled || !fortune;
    screenshot.disabled = disabled || !fortune;
  }

  function wakeNavigation() {
    const waiters = navWaiters;
    navWaiters = [];
    for (const resolve of waiters) resolve();
  }

  function recordsFortuneVisit(reason, abandonedPinned) {
    return (
      !dailyOn &&
      !abandonedPinned &&
      (reason === "button" || reason === "keyboard")
    );
  }

  function strings() {
    return translations[currentLocale];
  }

  function setText(id, text) {
    $(id).textContent = text;
  }

  function updateHudTelemetry() {
    const langTag = $("hud-lang-tag");
    if (langTag) {
      langTag.textContent = `LANG: ${currentLocale.toUpperCase()}`;
    }
    const modePill = $("hud-mode-pill");
    if (modePill) {
      modePill.textContent = thinkOn ? "NOW THINKING //" : "NOW SAYING //";
    }
    const meta = $("hud-fortune-meta");
    if (meta) {
      if (dailyOn) {
        meta.textContent = `DAILY · ${(category.value || "ALL").toUpperCase()}`;
      } else if (fortuneId) {
        const split = fortuneId.lastIndexOf("-");
        if (split > 0) {
          const db = fortuneId.slice(0, split).replace(/[._-]/g, " ").toUpperCase();
          const num = fortuneId.slice(split + 1);
          meta.textContent = `FORTUNE #${num} · ${db}`;
        } else {
          meta.textContent = fortuneId.toUpperCase();
        }
      } else {
        meta.textContent = "WEBFORTUNE · READY";
      }
    }
    const byteValue = $("hud-byte-value");
    const byteFill = $("hud-byte-fill");
    const bytes = fortune ? new TextEncoder().encode(fortune).length : 0;
    if (byteValue) {
      byteValue.textContent = bytes > 0 ? `${bytes} B` : "-- B";
    }
    if (byteFill) {
      const pct =
        bytes === 0
          ? 12
          : Math.min(100, Math.max(10, Math.round((bytes / 320) * 100)));
      byteFill.style.height = `${pct}%`;
    }
    const mobileLang = $("hud-mobile-lang");
    if (mobileLang) {
      mobileLang.textContent = currentLocale.toUpperCase();
    }
    const mobileMeta = $("hud-mobile-meta");
    if (mobileMeta) {
      if (dailyOn) {
        mobileMeta.textContent = "DAILY";
      } else if (fortuneId) {
        const split = fortuneId.lastIndexOf("-");
        mobileMeta.textContent =
          split > 0 ? `FORTUNE #${fortuneId.slice(split + 1)}` : fortuneId.toUpperCase();
      } else {
        mobileMeta.textContent = "READY";
      }
    }
    const mobileByteValue = $("hud-mobile-byte-value");
    const mobileByteFill = $("hud-mobile-byte-fill");
    if (mobileByteValue) {
      mobileByteValue.textContent = bytes > 0 ? `${bytes} B` : "-- B";
    }
    if (mobileByteFill) {
      const pct =
        bytes === 0
          ? 12
          : Math.min(100, Math.max(10, Math.round((bytes / 320) * 100)));
      mobileByteFill.style.width = `${pct}%`;
    }
    const chipLang = $("hud-chip-lang");
    if (chipLang) chipLang.textContent = `LANG: ${currentLocale.toUpperCase()}`;
    const chipTopic = $("hud-chip-topic");
    if (chipTopic) {
      chipTopic.textContent = `TOPIC: ${(category.value || "ALL").toUpperCase()}`;
    }
    const chipLen = $("hud-chip-len");
    if (chipLen) {
      chipLen.textContent = `LEN: ${(length.value || "ANY").toUpperCase()}`;
    }
    const chipThink = $("hud-chip-think");
    if (chipThink) chipThink.textContent = `THINK: ${thinkOn ? "ON" : "OFF"}`;
    const chipDaily = $("hud-chip-daily");
    if (chipDaily) chipDaily.textContent = `DAILY: ${dailyOn ? "ON" : "OFF"}`;
  }

  function setMeta(id, content) {
    $(id).setAttribute("content", content);
  }

  function setLoading(active) {
    document.body.classList.toggle("app-loading", active);
    $("app-loader").hidden = !active;
    $("page").inert = active;
    $("page").setAttribute("aria-hidden", String(active));
  }

  async function waitForFonts() {
    await Promise.allSettled([
      document.fonts.load('750 24px "DM Sans"'),
      document.fonts.load('400 20px "JetBrains Mono"'),
    ]);
    await document.fonts.ready;
  }

  function applyLocale() {
    const text = strings();
    document.documentElement.lang = currentLocale;
    document.title = text.title;
    setMeta("meta-description", text.metaDescription);
    setMeta("og-locale", text.ogLocale);
    setMeta("og-title", text.title);
    setMeta("og-description", text.metaDescription);
    setMeta("twitter-title", text.title);
    setMeta("twitter-description", text.metaDescription);
    setText("loader-label", text.loading);
    setText("source-label", text.source);
    setText("eyebrow", text.eyebrow);
    setText("headline-first", text.headlineFirst);
    setText("headline-second-prefix", text.headlineSecond);
    setText("headline-moo", text.moo);
    setText("description-first", text.descriptionFirst);
    setText("description-second", text.descriptionSecond);
    $("terminal").setAttribute("aria-label", text.terminal);
    setText("terminal-label", text.pasture);
    setText("locale-label", text.language);
    setText("more-options-label", text.moreOptions);
    setText("length-label", text.length);
    for (const option of length.options) {
      option.textContent =
        option.value === "short"
          ? text.lengthShort
          : option.value === "long"
            ? text.lengthLong
            : text.lengthAny;
    }
    setText("category-label", text.category);
    setText("cow-label", text.cow);
    setText("copy-label", text.copy);
    setText("share-label", text.share);
    setText("screenshot-label", text.copyScreenshot);
    copy.setAttribute("aria-label", text.copy);
    share.setAttribute("aria-label", text.share);
    screenshot.setAttribute("aria-label", text.copyScreenshot);
    copy.title = text.copy;
    share.title = text.share;
    screenshot.title = text.copyScreenshot;
    setText("hint-first", text.hintFirst);
    setText("hint-second", text.hintSecond);
    updateDailyText();
    updateThinkText();
    setText("footer-label", text.footer);
    setText("support-link", text.support);
    setText("analytics-preferences", text.analyticsPreferences);
    setText("analytics-consent-text", text.analyticsConsent);
    setText("analytics-accept", text.analyticsAllow);
    setText("analytics-reject", text.analyticsDecline);
    $("analytics-accept").setAttribute("aria-label", text.analyticsAllow);
    $("analytics-reject").setAttribute("aria-label", text.analyticsDecline);
    setText("encoding", text.encoding);
    updateHudTelemetry();
  }

  function renderBalloon(text, width) {
    return thinkOn
      ? cowthink(text, width, cowArtwork)
      : cowsay(text, width, cowArtwork);
  }

  function renderCow() {
    cow.style.fontSize = "";
    const baseFontSize = parseFloat(getComputedStyle(cow).fontSize);
    const artworkWidth = Math.max(
      ...cowArtwork.split("\n").map((line) => Array.from(line).length),
    );
    const fontSize = Math.max(
      7,
      Math.min(baseFontSize, stage.clientWidth / (artworkWidth * 0.61)),
    );
    cow.style.fontSize = `${fontSize}px`;
    const charWidth = fontSize * 0.61;
    const width = Math.max(
      20,
      Math.min(52, Math.floor(stage.clientWidth / charWidth) - 5),
    );
    cow.textContent = renderBalloon(displayed, width);
  }
  new ResizeObserver(renderCow).observe(stage);
  renderCow();

  async function fetchApi(path) {
    return fetch(`${api}${path}`, {
      signal: AbortSignal.timeout(15000),
      cache: "no-store",
    });
  }

  async function request(path) {
    const response = await fetchApi(path);
    if (!response.ok) {
      if (response.status === 429) throw new Error(strings().busy);
      throw new Error(strings().unreachable);
    }
    return response;
  }

  function updateDailyText() {
    const text = strings();
    const refreshText = dailyOn ? text.refreshDaily : text.refresh;
    setText("daily-label", text.daily);
    setText("refresh-label", refreshText);
    setText("hint-third", dailyOn ? text.hintThirdDaily : text.hintThird);
    daily.setAttribute("aria-checked", dailyOn ? "true" : "false");
    refresh.dataset.daily = dailyOn ? "true" : "false";
    refresh.setAttribute("aria-label", refreshText);
    refresh.title = refreshText;
    updateHudTelemetry();
  }

  function updateThinkText() {
    setText("think-label", strings().think);
    think.setAttribute("aria-checked", thinkOn ? "true" : "false");
    updateHudTelemetry();
  }

  function fortuneRequestPath(id) {
    const params = new URLSearchParams({ locale: currentLocale });
    if (category.value) params.set("category", category.value);
    // A pinned id is the exact fortune. The API rejects fortune together with
    // length, and together with daily. Daily keeps the length filter and omits
    // the id so the UTC-day fortune can still be chosen.
    if (dailyOn) {
      if (length.value === "short" || length.value === "long")
        params.set("length", length.value);
      params.set("daily", "true");
    } else if (id) params.set("fortune", id);
    else if (length.value === "short" || length.value === "long")
      params.set("length", length.value);
    return `/?${params}`;
  }

  async function loadFortune({
    random = false,
    reason = "initial",
    ticket = navigation,
    keepBusy = false,
  } = {}) {
    if (ticket !== navigation) return;
    if (busy && !keepBusy) return;
    busy = true;
    setControlsDisabled(true);
    clearTimeout(copyTimer);
    clearTimeout(shareTimer);
    clearTimeout(screenshotTimer);
    $("copy-label").textContent = strings().copy;
    $("share-label").textContent = strings().share;
    $("screenshot-label").textContent = strings().copyScreenshot;
    stage.setAttribute("aria-busy", "true");
    $("error").hidden = true;
    $("status").textContent = strings().statusChewing;
    $("command").textContent = commandText();
    const requestedId =
      dailyOn || random || !isFortuneId(fortuneId) ? "" : fortuneId;
    let abandonedPinned = false;
    try {
      let response = await fetchApi(fortuneRequestPath(requestedId));
      if (ticket !== navigation) return;
      let servedFromPinned = Boolean(requestedId);
      if (
        requestedId &&
        (response.status === 400 || response.status === 404)
      ) {
        abandonedPinned = true;
        servedFromPinned = false;
        fortuneId = "";
        response = await fetchApi(fortuneRequestPath(""));
        if (ticket !== navigation) return;
      }
      if (!response.ok) {
        if (response.status === 429) throw new Error(strings().busy);
        throw new Error(strings().unreachable);
      }
      const text = (await response.text()).trim();
      if (!text) throw new Error(strings().quiet);
      if (ticket !== navigation) return;
      fortune = displayed = text;
      const servedId = response.headers.get("x-fortune-id");
      if (dailyOn) fortuneId = "";
      else if (isFortuneId(servedId)) fortuneId = servedId;
      else if (!servedFromPinned) fortuneId = "";
      syncSettingsUrl({
        mode: recordsFortuneVisit(reason, abandonedPinned) ? "push" : "replace",
      });
      $("fortune-text").textContent = fortune;
      $("status").textContent = dailyOn
        ? strings().statusDaily
        : strings().statusFresh;
      updateHudTelemetry();
      renderCow();
      trackSiteEvent("fortune_shown", {
        reason: [
          "initial",
          "button",
          "keyboard",
          "category",
          "language",
          "length",
          "daily",
          "history",
        ].includes(reason)
          ? reason
          : "initial",
      });
    } catch (error) {
      if (ticket !== navigation) return;
      if (abandonedPinned) {
        fortuneId = "";
        syncSettingsUrl();
      }
      $("error").textContent =
        error.name === "TimeoutError" ? strings().timeout : error.message;
      $("error").hidden = false;
      $("status").textContent = fortune
        ? strings().statusLast
        : strings().statusAway;
      if (!fortune) {
        displayed = strings().fallback;
        renderCow();
      }
    } finally {
      busy = false;
      setControlsDisabled(false);
      stage.setAttribute("aria-busy", "false");
      wakeNavigation();
    }
  }

  function commandText() {
    const lengthFlag =
      length.value === "short" ? " -s" : length.value === "long" ? " -l" : "";
    const command = thinkOn ? "cowthink" : "cowsay";
    return `fortune${lengthFlag}${category.value ? ` ${category.value}` : ""} | ${command}${cowStyle.value !== "default" ? ` -f ${cowStyle.value}` : ""}`;
  }

  async function loadCows() {
    try {
      const available = await (await request("/cows")).json();
      if (
        !Array.isArray(available) ||
        !available.includes("default") ||
        !available.every(
          (value) => typeof value === "string" && /^[a-zA-Z0-9_.-]+$/.test(value),
        )
      )
        throw new Error("Invalid cows");
      const names = [...new Set(available)].sort((left, right) =>
        left === "default" ? -1 : right === "default" ? 1 : left.localeCompare(right),
      );
      cowStyle.replaceChildren(...names.map((name) => new Option(name, name)));
      cowStyle.disabled = names.length < 2;
    } catch {
      cowStyle.replaceChildren(new Option("default", "default"));
    }
  }

  async function loadCowArtwork(ticket = navigation) {
    const load = ++cowLoad;
    const selected = cowStyle.value;
    const thinkAtRequest = thinkOn;
    cowStyle.disabled = true;
    think.disabled = true;
    try {
      const path = `/cows/${encodeURIComponent(selected)}${thinkAtRequest ? "?think=true" : ""}`;
      const artwork = (await (await request(path)).text()).trimEnd();
      if (load !== cowLoad || ticket !== navigation) return false;
      if (!artwork || /[\u0000-\u0008\u000b-\u001f\u007f]/.test(artwork))
        throw new Error("Invalid cow");
      cowArtwork = artwork;
      return true;
    } catch {
      if (load !== cowLoad || ticket !== navigation) return false;
      cowStyle.value = "default";
      cowArtwork = thinkAtRequest ? DEFAULT_THINK_COW : DEFAULT_COW;
      return false;
    } finally {
      if (load === cowLoad && ticket === navigation) {
        cowStyle.disabled = busy || cowStyle.options.length < 2;
        think.disabled = busy;
        $("command").textContent = commandText();
        renderCow();
        syncSettingsUrl();
      }
    }
  }

  async function loadCategories() {
    const load = ++categoryLoad;
    category.replaceChildren();
    try {
      const categories = await (
        await request(`/categories?locale=${currentLocale}`)
      ).json();
      if (load !== categoryLoad) return;
      if (
        !Array.isArray(categories) ||
        !categories.every(
          (value) => typeof value === "string" && /^[a-zA-Z0-9_.-]+$/.test(value),
        )
      )
        throw new Error("Invalid categories");
      category.add(new Option(strings().everything, ""));
      for (const value of [...new Set(categories)].sort())
        category.add(new Option(value.replace(/[._-]/g, " "), value));
      category.disabled = busy || category.options.length < 2;
    } catch {
      if (load !== categoryLoad) return;
      // Random fortunes remain usable if only the category endpoint is unavailable.
      category.replaceChildren(new Option(strings().unavailable, ""));
    }
  }

  async function loadLocales(search) {
    try {
      const available = await (await request("/locales")).json();
      if (
        !Array.isArray(available) ||
        !available.every(
          (item) =>
            item &&
            typeof item.id === "string" &&
            typeof item.name === "string" &&
            translations[item.id],
        )
      )
        throw new Error("Invalid locales");
      locale.replaceChildren(
        ...available.map((item) => new Option(item.name, item.id)),
      );
    } catch {
      locale.replaceChildren(
        ...Object.entries(translations).map(
          ([id, text]) => new Option(text.name, id),
        ),
      );
    }
    defaultLocale = fallbackLocale();
    const { locale: nextLocale } = readPageSettings(search, pageLists());
    currentLocale = optionValues(locale).includes(nextLocale)
      ? nextLocale
      : defaultLocale;
    locale.value = currentLocale;
    applyLocale();
  }

  $("more-options").addEventListener("click", () => {
    const open = $("more-options").getAttribute("aria-expanded") !== "true";
    $("more-options").setAttribute("aria-expanded", String(open));
    $("fortune-options").hidden = !open;
  });
  refresh.addEventListener("click", () =>
    loadFortune({ random: !dailyOn, reason: "button" }),
  );
  daily.addEventListener("click", () => {
    if (busy) return;
    dailyOn = !dailyOn;
    fortuneId = "";
    updateDailyText();
    syncSettingsUrl();
    loadFortune({ random: true, reason: "daily" });
  });
  think.addEventListener("click", () => {
    if (busy) return;
    thinkOn = !thinkOn;
    updateThinkText();
    $("command").textContent = commandText();
    renderCow();
    syncSettingsUrl();
    void loadCowArtwork(navigation);
  });
  category.addEventListener("change", () => {
    if (busy) return;
    fortuneId = "";
    syncSettingsUrl();
    loadFortune({ random: true, reason: "category" });
  });
  length.addEventListener("change", () => {
    if (busy) return;
    fortuneId = "";
    syncSettingsUrl();
    loadFortune({ random: true, reason: "length" });
  });
  cowStyle.addEventListener("change", async () => {
    if (busy) return;
    const ticket = navigation;
    const selected = cowStyle.value;
    if (
      (await loadCowArtwork(ticket)) &&
      cowStyle.value === selected &&
      ticket === navigation
    )
      trackSiteEvent("change_cow");
  });
  locale.addEventListener("change", async () => {
    const ticket = navigation;
    if (busy) return;
    busy = true;
    setControlsDisabled(true);
    currentLocale = locale.value;
    fortuneId = "";
    applyLocale();
    let handedOff = false;
    try {
      await loadCategories();
      if (ticket !== navigation) return;
      syncSettingsUrl();
      handedOff = true;
      await loadFortune({
        random: true,
        reason: "language",
        ticket,
        keepBusy: true,
      });
      if (ticket !== navigation) return;
      renderCow();
    } finally {
      if (!handedOff) {
        busy = false;
        setControlsDisabled(false);
        wakeNavigation();
      }
    }
  });
  // The address bar stores the fortune id and any non-default settings, so
  // the shared link reopens this exact fortune, language, cow, category, and
  // length. Fortune of the day uses `daily=true` and the filters instead of a
  // pinned id. Copy and Share both use this URL.
  function permalink() {
    return `${location.origin}${location.pathname}${settingsQuery(currentSettings())}`;
  }

  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(`${fortune}\n\n${permalink()}`);
      trackSiteEvent("copy_fortune", { result: "copied" });
      $("copy-label").textContent = strings().copied;
      copyTimer = setTimeout(() => {
        $("copy-label").textContent = strings().copy;
      }, 2000);
    } catch {
      trackSiteEvent("copy_fortune", { result: "clipboard_unavailable" });
      $("error").textContent = strings().clipboard;
      $("error").hidden = false;
    }
  });
  share.addEventListener("click", async () => {
    try {
      await navigator.share({
        title: "webfortune",
        text: fortune,
        url: permalink(),
      });
      clearTimeout(shareTimer);
      $("share-label").textContent = strings().share;
      trackSiteEvent("share_fortune", { result: "shared" });
    } catch (error) {
      if (error?.name === "AbortError") {
        trackSiteEvent("share_fortune", { result: "cancelled" });
        return;
      }
      trackSiteEvent("share_fortune", { result: "failed" });
      $("share-label").textContent = strings().shareFailed;
      clearTimeout(shareTimer);
      shareTimer = setTimeout(() => {
        $("share-label").textContent = strings().share;
      }, 2000);
    }
  });
  screenshot.addEventListener("click", async () => {
    await document.fonts.ready;
    // A slightly narrower bubble leaves room to render the entire cow at a
    // comfortably readable size in the fixed square terminal print.
    const lines = renderBalloon(fortune || displayed, 42).split("\n");
    // Export at twice the display density so shared images stay crisp.
    const scale = Math.min(window.devicePixelRatio || 1, 2) * 2;
    const canvas = document.createElement("canvas");
    const canvasWidth = 1080;
    const inset = 24;
    const chromeScale = 2;
    const frameRadius = Math.round(inset * 0.42);
    const terminalBounds = $("terminal").getBoundingClientRect();
    const terminalAspectRatio = terminalBounds.width / terminalBounds.height;
    const frameWidth = canvasWidth - inset * 2;
    const frameHeight = Math.round(frameWidth / terminalAspectRatio);
    const canvasHeight = frameHeight + inset * 2;
    const frameRight = inset + frameWidth;
    const frameBottom = inset + frameHeight;
    const titleBarHeight = 48 * chromeScale;
    canvas.width = canvasWidth * scale;
    canvas.height = canvasHeight * scale;
    const context = canvas.getContext("2d");
    context.scale(scale, scale);
    context.fillStyle = "#050507";
    context.fillRect(0, 0, canvasWidth, canvasHeight);

    // Print the terminal itself in the OLED + acid-lime broadcast HUD palette.
    context.fillStyle = "#09090d";
    context.strokeStyle = "rgba(255, 255, 255, 0.78)";
    context.lineWidth = chromeScale;
    context.beginPath();
    context.roundRect(
      inset,
      inset,
      frameWidth,
      frameHeight,
      frameRadius,
    );
    context.fill();
    context.stroke();

    context.save();
    context.beginPath();
    context.roundRect(
      inset,
      inset,
      frameWidth,
      frameHeight,
      frameRadius,
    );
    context.clip();
    context.fillStyle = "#0c0c12";
    context.fillRect(inset, inset, frameWidth, titleBarHeight);
    context.strokeStyle = "rgba(255, 255, 255, 0.2)";
    context.lineWidth = chromeScale;
    context.beginPath();
    context.moveTo(inset, inset + titleBarHeight);
    context.lineTo(frameRight, inset + titleBarHeight);
    context.stroke();
    ["#f4f5f7", "#c6ff33", "#f4f5f7"].forEach((color, index) => {
      context.fillStyle = color;
      context.beginPath();
      context.arc(
        inset + (25 + index * 16) * chromeScale,
        inset + 24 * chromeScale,
        4.5 * chromeScale,
        0,
        Math.PI * 2,
      );
      context.fill();
    });
    context.restore();

    const promptX = inset + 32 * chromeScale;
    const promptY = inset + titleBarHeight + 31 * chromeScale;
    context.font = `400 ${14 * chromeScale}px 'JetBrains Mono', monospace`;
    context.fillStyle = "#c6ff33";
    context.fillText("❯", promptX, promptY);
    context.fillStyle = "#b5b9c4";
    const screenshotCommand = commandText();
    context.fillText(screenshotCommand, promptX + 27 * chromeScale, promptY);
    const commandWidth = context.measureText(screenshotCommand).width;
    context.fillStyle = "#c6ff33";
    context.fillText(
      "▍",
      promptX + 35 * chromeScale + commandWidth,
      promptY,
    );

    context.fillStyle = "#f4f5f7";
    const longestLine = Math.max(...lines.map((line) => Array.from(line).length));
    const contentWidth = frameWidth - 64 * chromeScale;
    const contentTop = promptY + 34 * chromeScale;
    const contentBottom = frameBottom - 70 * chromeScale;
    const contentHeight = contentBottom - contentTop;
    const cowFontSize = Math.max(
      18,
      Math.min(
        42,
        contentWidth / ((longestLine + 2) * 0.61),
        contentHeight / (lines.length * 1.15),
      ),
    );
    const lineHeight = Math.ceil(cowFontSize * 1.15);
    context.font = `400 ${cowFontSize}px 'JetBrains Mono', monospace`;
    const cowHeight = lines.length * lineHeight;
    const startY =
      contentTop + Math.max(0, (contentHeight - cowHeight) / 2);
    const cowWidth = Math.max(...lines.map((line) => context.measureText(line).width));
    const cowX = (canvasWidth - cowWidth) / 2;
    lines.forEach((line, index) =>
      context.fillText(line, cowX, startY + index * lineHeight),
    );
    context.fillStyle = "#7c808b";
    context.font = `400 ${13 * chromeScale}px 'JetBrains Mono', monospace`;
    context.fillText(
      dailyOn ? strings().statusDaily : strings().statusFresh,
      inset + 32 * chromeScale,
      frameBottom - 28 * chromeScale,
    );

    // Set the domain into the frame itself, leaving the title bar unlabelled.
    context.font = `500 ${14 * chromeScale}px 'JetBrains Mono', monospace`;
    const domain = "webfortune.app";
    const domainWidth = context.measureText(domain).width;
    const domainX = (canvasWidth - domainWidth) / 2;
    context.fillStyle = "#050507";
    context.fillRect(
      domainX - 9 * chromeScale,
      frameBottom - 8 * chromeScale,
      domainWidth + 18 * chromeScale,
      16 * chromeScale,
    );
    context.fillStyle = "#c6ff33";
    context.fillText(domain, domainX, frameBottom + 5 * chromeScale);
    canvas.toBlob(async (blob) => {
      if (!blob) {
        trackSiteEvent("copy_screenshot", { result: "failed" });
        return;
      }
      try {
        if (!navigator.clipboard || !window.ClipboardItem)
          throw new Error("Image clipboard is unavailable");
        await navigator.clipboard.write([
          new ClipboardItem({ "image/png": blob }),
        ]);
        trackSiteEvent("copy_screenshot", { result: "copied" });
        $("screenshot-label").textContent = strings().copied;
      } catch {
        const link = document.createElement("a");
        link.download = `webfortune-${new Date().toISOString().slice(0, 10)}.png`;
        link.href = URL.createObjectURL(blob);
        link.click();
        URL.revokeObjectURL(link.href);
        trackSiteEvent("copy_screenshot", { result: "downloaded" });
        $("screenshot-label").textContent = strings().downloaded;
      }
      screenshotTimer = setTimeout(() => {
        $("screenshot-label").textContent = strings().copyScreenshot;
      }, 2000);
    }, "image/png");
  });
  document.addEventListener("keydown", (event) => {
    if (
      event.code === "Space" &&
      event.target === document.body &&
      !event.repeat
    ) {
      event.preventDefault();
      loadFortune({ random: true, reason: "keyboard" });
    }
  });
  window.addEventListener("popstate", () => {
    const ticket = ++navigation;
    void restoreFromPopstate(ticket);
  });
  document.querySelector(".source-link").addEventListener("click", trackOutbound);
  $("support-link").addEventListener("click", trackOutbound);

  let analyticsReady = false;
  let analyticsId = "";

  function configuredMeasurementId() {
    if (analyticsReady) return analyticsId;
    analyticsReady = true;
    try {
      analyticsId = measurementId(process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID || "");
    } catch (error) {
      console.error(error);
      analyticsId = "";
    }
    return analyticsId;
  }

  function analyticsContext() {
    return {
      locale: currentLocale,
      category: category.value || "everything",
      cow: cowStyle.value || "default",
    };
  }

  function trackSiteEvent(name, params = {}) {
    if (readConsent(localStorage) !== "granted") return;
    track(name, { ...analyticsContext(), ...params });
  }

  function trackOutbound(event) {
    let url;
    try {
      url = new URL(event.currentTarget.href);
    } catch {
      return;
    }
    trackSiteEvent("click", {
      link_url: url.href,
      link_domain: url.hostname,
      outbound: "true",
    });
  }

  function showConsentBanner({ focus = false } = {}) {
    $("analytics-consent").hidden = false;
    if (focus) $("analytics-accept").focus();
  }

  function hideConsentBanner() {
    $("analytics-consent").hidden = true;
  }

  function chooseAnalytics(choice) {
    const id = configuredMeasurementId();
    if (!id) return;
    applyAnalyticsChoice(choice, id);
    hideConsentBanner();
  }

  function prepareAnalytics() {
    const id = configuredMeasurementId();
    if (!id) return;
    $("analytics-preferences").hidden = false;
    $("analytics-accept").addEventListener("click", () => chooseAnalytics("granted"));
    $("analytics-reject").addEventListener("click", () => chooseAnalytics("denied"));
    $("analytics-preferences").addEventListener("click", () =>
      showConsentBanner({ focus: true }),
    );
    installGoogleAnalytics(
      id,
      undefined,
      readConsent(localStorage) === "granted" ? "granted" : "denied",
    );
  }

  function revealAnalyticsConsent() {
    if (!configuredMeasurementId() || readConsent(localStorage)) return;
    showConsentBanner();
  }

  async function applyPageSettings(search, ticket = navigation) {
    if (ticket !== navigation) return;
    let settings = readPageSettings(search, pageLists());
    const nextLocale = optionValues(locale).includes(settings.locale)
      ? settings.locale
      : defaultLocale;
    if (nextLocale !== currentLocale) {
      currentLocale = nextLocale;
      locale.value = currentLocale;
      applyLocale();
      await loadCategories();
      if (ticket !== navigation) return;
      settings = readPageSettings(search, pageLists());
    } else {
      currentLocale = nextLocale;
      locale.value = currentLocale;
    }
    category.value = categoryNames().includes(settings.category)
      ? settings.category
      : "";
    const nextCow = optionValues(cowStyle).includes(settings.cow)
      ? settings.cow
      : "default";
    const cowChanged = cowStyle.value !== nextCow;
    cowStyle.value = nextCow;
    length.value =
      settings.length === "short" || settings.length === "long"
        ? settings.length
        : "";
    const thinkChanged = thinkOn !== settings.think;
    thinkOn = settings.think;
    updateThinkText();
    dailyOn = settings.daily;
    updateDailyText();
    fortuneId = settings.fortune;
    $("command").textContent = commandText();
    updateHudTelemetry();
    if (cowChanged || thinkChanged) {
      await loadCowArtwork(ticket);
      if (ticket !== navigation) return;
    }
  }

  async function restoreFromPopstate(ticket) {
    if (busy) {
      await new Promise((resolve) => navWaiters.push(resolve));
      if (ticket !== navigation) return;
    }
    if (busy || ticket !== navigation) return;
    busy = true;
    setControlsDisabled(true);
    let handedOff = false;
    try {
      await applyPageSettings(location.search, ticket);
      if (ticket !== navigation) return;
      handedOff = true;
      await loadFortune({ reason: "history", ticket, keepBusy: true });
    } finally {
      if (!handedOff) {
        busy = false;
        setControlsDisabled(false);
        stage.setAttribute("aria-busy", "false");
        wakeNavigation();
      }
    }
  }

  async function initialize() {
    if (signal.aborted) return;
    prepareAnalytics();
    try {
      await Promise.all([
        waitForFonts(),
        (async () => {
          await loadLocales(initialSearch);
          await Promise.all([loadCategories(), loadCows()]);
          await applyPageSettings(initialSearch);
          // Normalize before the fortune request so an invalid query does not
          // linger in the address bar while the page is still loading.
          syncSettingsUrl();
          await loadFortune();
        })(),
      ]);
      renderCow();
    } finally {
      setLoading(false);
      revealAnalyticsConsent();
    }
  }


  initialize();

  return () => {
    abortController.abort();
    clearTimeout(copyTimer);
    clearTimeout(shareTimer);
    clearTimeout(screenshotTimer);
    document.body.classList.remove("app-loading");
  };
}
