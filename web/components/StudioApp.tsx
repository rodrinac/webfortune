"use client";

import { type ChangeEvent, type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  ExternalLink,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { cowsay, cowthink, DEFAULT_COW, DEFAULT_THINK_COW } from "../cowsay.js";
import {
  CHARACTER_CARDS,
  SHORT_FORTUNE_MAX_BYTES,
  STYLE_BIBLE,
  commandForScene,
  pickCaptionLayout,
  resolveStudioApiBase,
  utcToday,
  utf8ByteLength,
} from "../animated-data.js";
import { ScenePlayer, loadFrameDrawables } from "../scene-player.js";

const CONFIGURED_API_BASE = (process.env.NEXT_PUBLIC_API_URL || "/api").replace(/\/$/, "");

function getStudioApiBase() {
  const hostname = typeof window !== "undefined" ? window.location.hostname : "";
  return resolveStudioApiBase(CONFIGURED_API_BASE, hostname);
}

interface DraftMeta {
  jobId: string;
  status: string;
  createdAt: string;
  locale: string;
  fortuneId: string;
  category: string;
  cow: string;
  think?: boolean;
  fortune: string;
  styleVersion: string;
  beats: string[];
  alt: string;
  shakeBeat?: number | null;
  framesUploaded: number[];
  publishedDate?: string | null;
}

async function studioFetch(path: string, options: RequestInit = {}) {
  const base = getStudioApiBase();
  return fetch(`${base}${path}`, {
    credentials: base.startsWith("/") ? "same-origin" : "include",
    ...options,
  });
}

export default function StudioApp() {
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewPlayerRef = useRef<ScenePlayer | null>(null);

  const [locale, setLocale] = useState("en");
  const [categories, setCategories] = useState<string[]>([]);
  const [category, setCategory] = useState("");
  const [cows, setCows] = useState<string[]>(["default"]);
  const [cow, setCow] = useState("default");
  const [lengthFilter, setLengthFilter] = useState("short");
  const [thinkOn, setThinkOn] = useState(false);

  const [fortune, setFortune] = useState("");
  const [fortuneId, setFortuneId] = useState("");
  const [fortuneLocale, setFortuneLocale] = useState("en");
  const [cowArt, setCowArt] = useState(DEFAULT_COW);

  const [beats, setBeats] = useState(["", "", "", ""]);
  const [altText, setAltText] = useState("");
  const [shakeBeat, setShakeBeat] = useState("");
  const [generatingBeats, setGeneratingBeats] = useState(false);
  const [beatsStatus, setBeatsStatus] = useState({ text: "", error: false });
  const [creatingDraft, setCreatingDraft] = useState(false);
  const [createStatus, setCreateStatus] = useState({ text: "", error: false });

  const beatsDirtyRef = useRef(false);
  const lastPrefillFortuneRef = useRef("");
  const prefillAbortRef = useRef<AbortController | null>(null);

  const [drafts, setDrafts] = useState<DraftMeta[]>([]);
  const [selectedDraftId, setSelectedDraftId] = useState<string | null>(null);
  const [checks, setChecks] = useState([false, false, false]);
  const [publishDate, setPublishDate] = useState(() => utcToday());
  const [publishing, setPublishing] = useState(false);
  const [inspectorStatus, setInspectorStatus] = useState({ text: "", error: false });

  const selectedDraft = drafts.find((d) => d.jobId === selectedDraftId) || null;

  const loadCategories = useCallback(async (loc: string) => {
    try {
      const resp = await studioFetch(`/categories?locale=${encodeURIComponent(loc)}`);
      if (!resp.ok) return;
      const list: string[] = await resp.json();
      setCategories(list);
    } catch {
      setCategories([]);
    }
  }, []);

  const loadCowArt = useCallback(async (cowName: string, think: boolean) => {
    if (cowName === "default") {
      setCowArt(think ? DEFAULT_THINK_COW : DEFAULT_COW);
      return;
    }
    const query = think ? "?think=true" : "";
    try {
      const resp = await studioFetch(`/cows/${encodeURIComponent(cowName)}${query}`);
      if (resp.ok) {
        setCowArt(await resp.text());
      }
    } catch {
      // Keep the previous cow artwork if the fetch fails transiently.
    }
  }, []);

  const loadFortune = useCallback(async (loc: string, cat: string, len: string) => {
    const params = new URLSearchParams();
    params.set("locale", loc);
    if (cat) params.set("category", cat);
    if (len) params.set("length", len);
    try {
      const resp = await studioFetch(`/?${params.toString()}`);
      if (!resp.ok) {
        setFortune(`Failed to load fortune (${resp.status}).`);
        setFortuneId("");
        return;
      }
      setFortune((await resp.text()).trimEnd());
      setFortuneId(resp.headers.get("x-fortune-id") || "");
      setFortuneLocale(loc);
    } catch {
      setFortune("Could not reach fortune API.");
      setFortuneId("");
    }
  }, []);

  const loadDrafts = useCallback(async (selectJobId?: string | null) => {
    try {
      const resp = await studioFetch("/studio/drafts");
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        setCreateStatus({
          text: err.error || `Studio API unavailable (${resp.status}).`,
          error: true,
        });
        setDrafts([]);
        return;
      }
      const data = await resp.json();
      const list: DraftMeta[] = Array.isArray(data.drafts) ? data.drafts : [];
      setDrafts(list);
      if (selectJobId !== undefined) {
        setSelectedDraftId(selectJobId);
        const found = list.find((d) => d.jobId === selectJobId);
        if (found) {
          setPublishDate(found.publishedDate || utcToday());
        }
      }
    } catch {
      setCreateStatus({ text: "Could not reach Studio API.", error: true });
    }
  }, []);

  useEffect(() => {
    if (previewCanvasRef.current) {
      previewPlayerRef.current = new ScenePlayer(previewCanvasRef.current);
    }
    (async () => {
      await Promise.all([
        loadCategories("en"),
        (async () => {
          try {
            const resp = await studioFetch("/cows");
            if (resp.ok) {
              const list: string[] = await resp.json();
              setCows(list);
            }
          } catch {
            // Keep the default cow list if the fetch fails transiently.
          }
        })(),
      ]);
      await Promise.all([loadFortune("en", "", "short"), loadDrafts()]);
    })();
    return () => {
      previewPlayerRef.current?.destroy();
      previewPlayerRef.current = null;
    };
  }, [loadCategories, loadDrafts, loadFortune]);

  const uploadedKey = selectedDraft?.framesUploaded?.join(",") || "";

  useEffect(() => {
    const player = previewPlayerRef.current;
    if (!player || !selectedDraft) return;
    const uploaded = selectedDraft.framesUploaded || [];
    let cancelled = false;

    (async () => {
      if (uploaded.length === 0) {
        player.pause();
        player.disposeFrames();
        await player.setScene(
          {
            fortune: selectedDraft.fortune,
            category: selectedDraft.category,
            cow: selectedDraft.cow,
            think: Boolean(selectedDraft.think),
            shakeBeat: selectedDraft.shakeBeat ?? null,
          },
          [],
        );
        return;
      }
      const base = getStudioApiBase();
      const urls = uploaded.map(
        (n) =>
          `${base}/studio/drafts/${encodeURIComponent(selectedDraft.jobId)}/frame/${n}?t=${Date.now()}`,
      );
      try {
        const drawables = await loadFrameDrawables(urls, {
          credentials: base.startsWith("/") ? "same-origin" : "include",
        });
        if (cancelled) {
          for (const d of drawables) d.dispose();
          return;
        }
        await player.setScene(
          {
            fortune: selectedDraft.fortune,
            category: selectedDraft.category,
            cow: selectedDraft.cow,
            think: Boolean(selectedDraft.think),
            shakeBeat: selectedDraft.shakeBeat ?? null,
          },
          drawables,
        );
        player.renderStill();
      } catch {
        if (!cancelled) {
          setInspectorStatus({ text: "Could not preview uploaded draft frames.", error: true });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selectedDraft, uploadedKey]);

  const bytes = utf8ByteLength(fortune);
  const layout = pickCaptionLayout(fortune);
  const renderedCow = (thinkOn ? cowthink : cowsay)(fortune || "Loading fortune...", 44, cowArt);
  const card = (CHARACTER_CARDS as Record<string, string>)[cow];

  const requestBeatPrefill = useCallback(
    async ({
      loc,
      id,
      selectedCow,
      think,
      regenerate,
    }: {
      loc: string;
      id: string;
      selectedCow: string;
      think: boolean;
      regenerate: boolean;
    }) => {
      prefillAbortRef.current?.abort();
      const controller = new AbortController();
      prefillAbortRef.current = controller;

      setGeneratingBeats(true);
      setBeatsStatus({ text: "Drafting beat sheet with Workers AI…", error: false });
      try {
        const resp = await studioFetch("/studio/beats", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            locale: loc,
            fortuneId: id,
            cow: selectedCow || "default",
            think,
            regenerate,
          }),
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        const data = await resp.json().catch(() => ({}));
        if (controller.signal.aborted) return;
        if (!resp.ok) {
          if (regenerate) {
            setBeatsStatus({
              text: data.error || `Unable to prefill beats (${resp.status}).`,
              error: true,
            });
          } else {
            setBeatsStatus({ text: "", error: false });
          }
          return;
        }
        const nextBeats = Array.isArray(data.beats)
          ? data.beats.slice(0, 4).map((b: unknown) => String(b ?? ""))
          : [];
        const nextAlt = typeof data.alt === "string" ? data.alt : "";
        const nextShake =
          typeof data.shakeBeat === "number" && data.shakeBeat >= 1 && data.shakeBeat <= 4
            ? String(data.shakeBeat)
            : "";
        if (nextBeats.length === 4 && (regenerate || !beatsDirtyRef.current)) {
          setBeats(nextBeats);
          setAltText(nextAlt);
          setShakeBeat(nextShake);
          beatsDirtyRef.current = false;
          setBeatsStatus({
            text: "Beat sheet prefilled by Workers AI. Edit freely before creating the draft.",
            error: false,
          });
        }
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError" || controller.signal.aborted) {
          return;
        }
        if (regenerate) {
          setBeatsStatus({ text: "Could not reach Workers AI to prefill beats.", error: true });
        } else {
          setBeatsStatus({ text: "", error: false });
        }
      } finally {
        if (prefillAbortRef.current === controller) {
          setGeneratingBeats(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    const fortuneKey = fortuneId ? `${fortuneLocale}:${fortuneId}` : "";
    if (fortuneKey !== lastPrefillFortuneRef.current) {
      lastPrefillFortuneRef.current = fortuneKey;
      beatsDirtyRef.current = false;
    }
    if (!fortuneId || !layout.eligible) {
      prefillAbortRef.current?.abort();
      setGeneratingBeats(false);
      setBeatsStatus({ text: "", error: false });
      return;
    }
    if (beatsDirtyRef.current) {
      return;
    }
    void requestBeatPrefill({
      loc: fortuneLocale,
      id: fortuneId,
      selectedCow: cow,
      think: thinkOn,
      regenerate: false,
    });
    return () => {
      prefillAbortRef.current?.abort();
    };
  }, [fortuneLocale, fortuneId, cow, thinkOn, layout.eligible, requestBeatPrefill]);

  const handleCreateDraft = async (event: FormEvent) => {
    event.preventDefault();
    setCreateStatus({ text: "", error: false });
    setCreatingDraft(true);
    try {
      const resp = await studioFetch("/studio/drafts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          locale,
          fortuneId,
          cow: cow || "default",
          think: thinkOn,
          beats: beats.map((b) => b.trim()),
          alt: altText.trim(),
          shakeBeat: shakeBeat ? Number(shakeBeat) : null,
        }),
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setCreateStatus({
          text: data.error || `Create draft failed (${resp.status}).`,
          error: true,
        });
        return;
      }
      setCreateStatus({
        text: `Draft ${data.jobId} created. Upload 4 JPEGs on the right to review and publish.`,
        error: false,
      });
      setChecks([false, false, false]);
      setInspectorStatus({ text: "", error: false });
      await loadDrafts(data.jobId);
    } catch {
      setCreateStatus({ text: "Network error creating draft.", error: true });
    } finally {
      setCreatingDraft(false);
    }
  };

  const handleUploadFrame = async (frameNum: number, event: ChangeEvent<HTMLInputElement>) => {
    if (!selectedDraft) return;
    const file = event.target.files?.[0];
    if (!file) return;
    setInspectorStatus({ text: `Uploading frame ${frameNum}…`, error: false });
    try {
      const buffer = await file.arrayBuffer();
      const resp = await studioFetch(
        `/studio/drafts/${encodeURIComponent(selectedDraft.jobId)}/frame/${frameNum}`,
        {
          method: "PUT",
          headers: { "content-type": "image/jpeg" },
          body: buffer,
        },
      );
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setInspectorStatus({
          text: data.error || `Frame ${frameNum} upload failed.`,
          error: true,
        });
        return;
      }
      await loadDrafts(selectedDraft.jobId);
      setInspectorStatus({ text: `Frame ${frameNum} saved.`, error: false });
    } catch {
      setInspectorStatus({ text: `Network error uploading frame ${frameNum}.`, error: true });
    } finally {
      event.target.value = "";
    }
  };

  const handlePublish = async () => {
    if (!selectedDraft) return;
    setPublishing(true);
    setInspectorStatus({ text: "Publishing scene to R2…", error: false });
    try {
      const resp = await studioFetch(
        `/studio/drafts/${encodeURIComponent(selectedDraft.jobId)}/publish`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ date: publishDate }),
        },
      );
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setInspectorStatus({
          text: data.error || `Publish failed (${resp.status}).`,
          error: true,
        });
        return;
      }
      await loadDrafts(selectedDraft.jobId);
      setInspectorStatus({
        text: `Published ${data.entry.locale}/${data.entry.date} (${data.entry.fortuneId}).`,
        error: false,
      });
    } catch {
      setInspectorStatus({ text: "Network error publishing scene.", error: true });
    } finally {
      setPublishing(false);
    }
  };

  const handleDeleteDraft = async () => {
    if (!selectedDraft) return;
    const resp = await studioFetch(`/studio/drafts/${encodeURIComponent(selectedDraft.jobId)}`, {
      method: "DELETE",
    });
    if (resp.ok) {
      setSelectedDraftId(null);
      setInspectorStatus({ text: "", error: false });
      await loadDrafts(null);
    }
  };

  const allFramesUploaded = Boolean(
    selectedDraft && [1, 2, 3, 4].every((n) => (selectedDraft.framesUploaded || []).includes(n)),
  );
  const allReviewed = checks.every(Boolean);
  const canPublish = allFramesUploaded && allReviewed && Boolean(publishDate) && !publishing;

  return (
    <div id="page" className="page studio-page mx-auto flex min-h-svh w-full min-w-0 flex-col px-12">
      <header className="header flex h-[84px] items-center justify-between">
        <a className="brand" href="./" aria-label="webfortune studio home">
          <span className="brand-icon" aria-hidden="true">
            (oo)
          </span>
          webfortune<span className="brand-dot">.</span>
        </a>
        <div className="studio-header-right">
          <span className="studio-badge">Private Studio · Cloudflare Access</span>
          <a className="source-link" href="../animated/">
            <span>Animated preview</span>
            <ExternalLink aria-hidden="true" data-lucide="external-link" />
          </a>
        </div>
      </header>

      <main className="studio-grid">
        <section className="studio-card" aria-label="Private terminal fortune browser">
          <h2>
            <span>1. Terminal core (full corpus)</span>
            <button
              data-slot="button"
              data-variant="default"
              type="button"
              id="refresh-fortune"
              onClick={() => loadFortune(locale, category, lengthFilter)}
            >
              <RefreshCw aria-hidden="true" />
              <span>Another fortune</span>
            </button>
          </h2>

          <div className="studio-controls-row">
            <div className="studio-field">
              <label data-slot="label" htmlFor="locale">
                Language
              </label>
              <div className="select-wrap">
                <select
                  data-slot="select"
                  id="locale"
                  value={locale}
                  onChange={async (e) => {
                    const next = e.target.value;
                    setLocale(next);
                    setCategory("");
                    await loadCategories(next);
                    await loadFortune(next, "", lengthFilter);
                  }}
                >
                  <option value="en">English</option>
                  <option value="de">Deutsch</option>
                  <option value="es">Español</option>
                  <option value="pt">Português</option>
                </select>
                <span data-slot="select-icon" aria-hidden="true">
                  <ChevronDown />
                </span>
              </div>
            </div>

            <div className="studio-field">
              <label data-slot="label" htmlFor="category">
                Category
              </label>
              <div className="select-wrap">
                <select
                  data-slot="select"
                  id="category"
                  value={category}
                  onChange={(e) => {
                    const next = e.target.value;
                    setCategory(next);
                    loadFortune(locale, next, lengthFilter);
                  }}
                >
                  <option value="">All categories</option>
                  {categories.map((cat) => (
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

            <div className="studio-field">
              <label data-slot="label" htmlFor="cow-style">
                Cow
              </label>
              <div className="select-wrap">
                <select
                  data-slot="select"
                  id="cow-style"
                  value={cow}
                  onChange={(e) => {
                    const next = e.target.value;
                    setCow(next);
                    loadCowArt(next, thinkOn);
                  }}
                >
                  {cows.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
                <span data-slot="select-icon" aria-hidden="true">
                  <ChevronDown />
                </span>
              </div>
            </div>

            <div className="studio-field">
              <label data-slot="label" htmlFor="length">
                Length
              </label>
              <div className="select-wrap">
                <select
                  data-slot="select"
                  id="length"
                  value={lengthFilter}
                  onChange={(e) => {
                    const next = e.target.value;
                    setLengthFilter(next);
                    loadFortune(locale, category, next);
                  }}
                >
                  <option value="short">Short (&lt;= 160 B)</option>
                  <option value="">Any length</option>
                  <option value="long">Long (&gt; 160 B)</option>
                </select>
                <span data-slot="select-icon" aria-hidden="true">
                  <ChevronDown />
                </span>
              </div>
            </div>
          </div>

          <div className="studio-switch-row">
            <button
              data-slot="switch"
              type="button"
              role="switch"
              aria-checked={thinkOn}
              id="think-toggle"
              aria-label="Thought bubble (cowthink)"
              onClick={() => {
                const next = !thinkOn;
                setThinkOn(next);
                loadCowArt(cow, next);
              }}
            >
              <span data-slot="switch-thumb" />
            </button>
            <span>
              Thought bubble (<code>cowthink</code>)
            </span>
          </div>

          <div className="studio-terminal">
            <div className="studio-terminal-bar">
              <span id="studio-command">$ {commandForScene({ category, cow, think: thinkOn })}</span>
              <span id="studio-fortune-id">{fortuneId || "—"}</span>
            </div>
            <pre id="studio-cow" className="studio-terminal-pre" aria-live="polite">
              {renderedCow}
            </pre>
          </div>

          <div className="eligibility-row" id="eligibility-row">
            <span id="eligibility-bytes">
              {bytes} / {SHORT_FORTUNE_MAX_BYTES} UTF-8 bytes
              {layout.eligible ? ` · caption ${layout.fontSize} px` : ""}
            </span>
            <span
              id="eligibility-pill"
              className={`eligibility-pill ${layout.eligible ? "is-ok" : "is-bad"}`}
            >
              {layout.eligible ? "Eligible" : "Too long"}
            </span>
          </div>

          <form id="draft-form" className="flex flex-col gap-3" onSubmit={handleCreateDraft}>
            <h2>
              <span>2. Beat sheet &amp; draft trigger</span>
              <button
                data-slot="button"
                data-variant="outline"
                type="button"
                id="prefill-beats-btn"
                disabled={!fortuneId || !layout.eligible || generatingBeats}
                onClick={() => {
                  beatsDirtyRef.current = false;
                  void requestBeatPrefill({
                    loc: fortuneLocale,
                    id: fortuneId,
                    selectedCow: cow,
                    think: thinkOn,
                    regenerate: true,
                  });
                }}
              >
                <Sparkles aria-hidden="true" />
                <span>{generatingBeats ? "Drafting…" : "Prefill with AI"}</span>
              </button>
            </h2>
            {beatsStatus.text && (
              <div
                id="beats-status"
                className={`studio-status${beatsStatus.error ? " is-error" : ""}`}
                role="status"
                aria-live="polite"
              >
                {beatsStatus.text}
              </div>
            )}
            <div className="prompt-ref" id="prompt-ref">
              <strong>
                {card ? `Character card (${cow}): ` : `Hold cow (${cow}): `}
              </strong>
              {card
                ? `${card} — Style: ${STYLE_BIBLE}`
                : `No generic character card yet (verify rights before publishing). Style: ${STYLE_BIBLE}`}
            </div>

            <div className="beats-grid">
              {[
                "Beat 1 (opening)",
                "Beat 2 (setup)",
                "Beat 3 (twist)",
                "Beat 4 (punchline)",
              ].map((label, idx) => (
                <div className="studio-field" key={label}>
                  <label data-slot="label" htmlFor={`beat-${idx + 1}`}>
                    {label}
                  </label>
                  <textarea
                    id={`beat-${idx + 1}`}
                    className="studio-textarea"
                    required
                    maxLength={400}
                    value={beats[idx]}
                    onChange={(e) => {
                      beatsDirtyRef.current = true;
                      const next = beats.slice();
                      next[idx] = e.target.value;
                      setBeats(next);
                    }}
                    placeholder="Visual beat description..."
                  />
                </div>
              ))}
            </div>

            <div className="studio-controls-row">
              <div className="studio-field">
                <label data-slot="label" htmlFor="alt-text">
                  Alt description (public accessibility)
                </label>
                <input
                  id="alt-text"
                  className="studio-input"
                  type="text"
                  required
                  maxLength={240}
                  value={altText}
                  onChange={(e) => {
                    beatsDirtyRef.current = true;
                    setAltText(e.target.value);
                  }}
                  placeholder="Short description of the illustrated scene (without repeating the fortune)"
                />
              </div>
              <div className="studio-field">
                <label data-slot="label" htmlFor="shake-beat">
                  Optional shake beat
                </label>
                <div className="select-wrap">
                  <select
                    data-slot="select"
                    id="shake-beat"
                    value={shakeBeat}
                    onChange={(e) => {
                      beatsDirtyRef.current = true;
                      setShakeBeat(e.target.value);
                    }}
                  >
                    <option value="">None</option>
                    <option value="1">Beat 1</option>
                    <option value="2">Beat 2</option>
                    <option value="3">Beat 3</option>
                    <option value="4">Beat 4</option>
                  </select>
                  <span data-slot="select-icon" aria-hidden="true">
                    <ChevronDown />
                  </span>
                </div>
              </div>
            </div>

            <p className="studio-note">
              Creates a persistent R2 draft ready for M3 async image generation (or immediate manual
              JPEG upload &amp; publishing on the right). Fortune text is never sent as an image
              prompt.
            </p>

            <div className="studio-controls-row">
              <button
                data-slot="button"
                data-variant="default"
                type="submit"
                id="create-draft-btn"
                disabled={!layout.eligible || !fortuneId || creatingDraft}
              >
                <Sparkles aria-hidden="true" />
                <span>Create draft</span>
              </button>
            </div>
            <p
              id="create-status"
              className={`studio-status${createStatus.error ? " is-error" : ""}`}
              role="status"
              aria-live="polite"
            >
              {createStatus.text}
            </p>
          </form>
        </section>

        <section className="studio-card" aria-label="Draft review and daily publisher">
          <h2>
            <span>3. Draft queue, frame upload &amp; publish</span>
            <button
              data-slot="button"
              data-variant="outline"
              type="button"
              id="reload-drafts"
              onClick={() => loadDrafts()}
            >
              <RefreshCw aria-hidden="true" />
              <span>Refresh</span>
            </button>
          </h2>

          <div id="drafts-list" className="drafts-list" aria-live="polite">
            {drafts.map((draft) => (
              <button
                key={draft.jobId}
                type="button"
                className={`draft-item${selectedDraft?.jobId === draft.jobId ? " is-selected" : ""}`}
                onClick={() => {
                  const isDifferent = selectedDraft?.jobId !== draft.jobId;
                  setSelectedDraftId(draft.jobId);
                  setPublishDate(draft.publishedDate || utcToday());
                  if (isDifferent) {
                    setChecks([false, false, false]);
                    setInspectorStatus({ text: "", error: false });
                  }
                }}
              >
                <div className="draft-item-meta">
                  <span className="draft-item-title">
                    {draft.locale}/{draft.fortuneId} ({draft.cow})
                  </span>
                  <span className="draft-item-sub">
                    {(draft.framesUploaded || []).length}/4 frames
                    {draft.publishedDate ? ` · ${draft.publishedDate}` : ""}
                  </span>
                </div>
                <span className="draft-status-tag">{draft.status}</span>
              </button>
            ))}
          </div>
          <p id="drafts-empty" className="studio-note" hidden={drafts.length > 0}>
            No drafts in R2 yet. Create one from the terminal panel.
          </p>

          <div id="draft-inspector" className="draft-inspector" hidden={!selectedDraft}>
            <div className="eligibility-row">
              <span id="inspector-title">
                {selectedDraft
                  ? `${selectedDraft.locale} · ${selectedDraft.fortuneId} · ${selectedDraft.cow}`
                  : "—"}
              </span>
              <span id="inspector-status" className="draft-status-tag">
                {selectedDraft?.status || "awaiting_frames"}
              </span>
            </div>

            <div className="frames-upload-grid" id="frames-upload-grid">
              {[1, 2, 3, 4].map((n) => {
                const uploaded = Boolean(selectedDraft?.framesUploaded?.includes(n));
                return (
                  <div className="frame-slot" key={n}>
                    <div className="frame-slot-head">
                      <span>Frame {n}</span>
                      <span id={`frame-state-${n}`}>{uploaded ? "Uploaded" : "Missing"}</span>
                    </div>
                    <input
                      type="file"
                      accept="image/jpeg"
                      data-frame={String(n)}
                      aria-label={`Upload frame ${n} JPEG`}
                      onChange={(e) => handleUploadFrame(n, e)}
                    />
                  </div>
                );
              })}
            </div>

            <div className="studio-preview-wrap">
              <div className="studio-preview-stage">
                <canvas ref={previewCanvasRef} id="studio-preview-canvas" width={1080} height={1920} />
              </div>
            </div>

            <div className="checklist" id="review-checklist">
              {[
                "No stray text, letters, logos, or speech bubbles in any frame",
                "Character and recurring props stay consistent across all 4 frames",
                "Visual beats match the fortune cleanly and are safe to publish",
              ].map((text, idx) => (
                <label key={text}>
                  <input
                    type="checkbox"
                    className="review-check"
                    checked={checks[idx]}
                    onChange={(e) => {
                      const next = checks.slice();
                      next[idx] = e.target.checked;
                      setChecks(next);
                    }}
                  />{" "}
                  {text}
                </label>
              ))}
            </div>

            <div className="publish-row">
              <div className="studio-field">
                <label data-slot="label" htmlFor="publish-date">
                  Daily publish date (UTC)
                </label>
                <input
                  id="publish-date"
                  className="studio-input"
                  type="date"
                  value={publishDate}
                  onChange={(e) => setPublishDate(e.target.value)}
                />
              </div>
              <button
                data-slot="button"
                data-variant="default"
                type="button"
                id="publish-draft-btn"
                disabled={!canPublish}
                onClick={handlePublish}
              >
                <Upload aria-hidden="true" />
                <span>Publish / Schedule</span>
              </button>
              <button
                data-slot="button"
                data-variant="outline"
                type="button"
                id="delete-draft-btn"
                onClick={handleDeleteDraft}
              >
                <Trash2 aria-hidden="true" />
                <span>Delete</span>
              </button>
            </div>
            <p
              id="inspector-message"
              className={`studio-status${inspectorStatus.error ? " is-error" : ""}`}
              role="status"
              aria-live="polite"
            >
              {inspectorStatus.text}
            </p>
          </div>
        </section>
      </main>
    </div>
  );
}
