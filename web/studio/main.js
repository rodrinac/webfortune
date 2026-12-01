import "./studio.css";
import {
  ChevronDown,
  ExternalLink,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  createIcons,
} from "lucide";
import { cowsay, cowthink, DEFAULT_COW, DEFAULT_THINK_COW } from "../cowsay.js";
import {
  CHARACTER_CARDS,
  SHORT_FORTUNE_MAX_BYTES,
  STYLE_BIBLE,
  commandForScene,
  pickCaptionLayout,
  utcToday,
  utf8ByteLength,
} from "../animated-data.js";
import { ScenePlayer, loadFrameDrawables } from "../scene-player.js";

createIcons({
  icons: {
    ChevronDown,
    ExternalLink,
    RefreshCw,
    Sparkles,
    Trash2,
    Upload,
  },
});

const api = (import.meta.env.VITE_API_URL || "/api").replace(/\/$/, "");
const $ = (id) => document.getElementById(id);

const localeSelect = $("locale");
const categorySelect = $("category");
const cowSelect = $("cow-style");
const lengthSelect = $("length");
const thinkToggle = $("think-toggle");
const refreshBtn = $("refresh-fortune");
const commandEl = $("studio-command");
const fortuneIdEl = $("studio-fortune-id");
const cowPre = $("studio-cow");
const bytesEl = $("eligibility-bytes");
const pillEl = $("eligibility-pill");
const promptRefEl = $("prompt-ref");

const draftForm = $("draft-form");
const createDraftBtn = $("create-draft-btn");
const createStatus = $("create-status");
const reloadDraftsBtn = $("reload-drafts");
const draftsList = $("drafts-list");
const draftsEmpty = $("drafts-empty");

const inspector = $("draft-inspector");
const inspectorTitle = $("inspector-title");
const inspectorStatus = $("inspector-status");
const inspectorMsg = $("inspector-message");
const publishDateInput = $("publish-date");
const publishBtn = $("publish-draft-btn");
const deleteBtn = $("delete-draft-btn");
const previewCanvas = $("studio-preview-canvas");

const reviewChecks = [...document.querySelectorAll(".review-check")];
const frameInputs = [...document.querySelectorAll('#frames-upload-grid input[type="file"]')];

const previewPlayer = new ScenePlayer(previewCanvas);

let currentFortune = "";
let currentFortuneId = "";
let currentCowArt = DEFAULT_COW;
let thinkOn = false;
let drafts = [];
let selectedDraft = null;

function setMsg(el, message, { error = false } = {}) {
  el.textContent = message;
  el.classList.toggle("is-error", error);
}

function updatePromptRef() {
  const cow = cowSelect.value || "default";
  const card = CHARACTER_CARDS[cow];
  promptRefEl.textContent = "";
  const strong = document.createElement("strong");
  strong.textContent = card ? `Character card (${cow}): ` : `Hold cow (${cow}): `;
  promptRefEl.appendChild(strong);
  promptRefEl.appendChild(
    document.createTextNode(
      card
        ? `${card} — Style: ${STYLE_BIBLE}`
        : `No generic character card yet (verify rights before publishing). Style: ${STYLE_BIBLE}`,
    ),
  );
}

function renderTerminal() {
  const category = categorySelect.value;
  const cow = cowSelect.value || "default";
  commandEl.textContent = `$ ${commandForScene({ category, cow, think: thinkOn })}`;
  fortuneIdEl.textContent = currentFortuneId || "—";
  const renderer = thinkOn ? cowthink : cowsay;
  cowPre.textContent = renderer(currentFortune || "Loading fortune...", 44, currentCowArt);

  const bytes = utf8ByteLength(currentFortune);
  const layout = pickCaptionLayout(currentFortune);
  bytesEl.textContent = `${bytes} / ${SHORT_FORTUNE_MAX_BYTES} UTF-8 bytes${layout.eligible ? ` · caption ${layout.fontSize} px` : ""}`;
  pillEl.textContent = layout.eligible ? "Eligible" : "Too long";
  pillEl.classList.toggle("is-ok", layout.eligible);
  pillEl.classList.toggle("is-bad", !layout.eligible);
  createDraftBtn.disabled = !layout.eligible || !currentFortuneId;
}

async function studioFetch(path, options = {}) {
  return fetch(`${api}${path}`, {
    credentials: "include",
    ...options,
  });
}

async function loadCategories() {
  const resp = await studioFetch(`/categories?locale=${encodeURIComponent(localeSelect.value)}`);
  if (!resp.ok) return;
  const list = await resp.json();
  categorySelect.textContent = "";
  const all = document.createElement("option");
  all.value = "";
  all.textContent = "All categories";
  categorySelect.appendChild(all);
  for (const cat of list) {
    const opt = document.createElement("option");
    opt.value = cat;
    opt.textContent = cat;
    categorySelect.appendChild(opt);
  }
}

async function loadCows() {
  const resp = await studioFetch("/cows");
  if (!resp.ok) return;
  const list = await resp.json();
  cowSelect.textContent = "";
  for (const name of list) {
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = name;
    cowSelect.appendChild(opt);
  }
  updatePromptRef();
}

async function loadCowArt() {
  const cow = cowSelect.value || "default";
  if (cow === "default") {
    currentCowArt = thinkOn ? DEFAULT_THINK_COW : DEFAULT_COW;
    return;
  }
  const query = thinkOn ? "?think=true" : "";
  const resp = await studioFetch(`/cows/${encodeURIComponent(cow)}${query}`);
  if (resp.ok) {
    currentCowArt = await resp.text();
  }
}

async function loadFortune() {
  const params = new URLSearchParams();
  params.set("locale", localeSelect.value);
  if (categorySelect.value) params.set("category", categorySelect.value);
  if (lengthSelect.value) params.set("length", lengthSelect.value);
  const resp = await studioFetch(`/?${params.toString()}`);
  if (!resp.ok) {
    currentFortune = `Failed to load fortune (${resp.status}).`;
    currentFortuneId = "";
    renderTerminal();
    return;
  }
  currentFortune = (await resp.text()).trimEnd();
  currentFortuneId = resp.headers.get("x-fortune-id") || "";
  renderTerminal();
}

function updatePublishButtonState() {
  if (!selectedDraft) {
    publishBtn.disabled = true;
    return;
  }
  const uploaded = selectedDraft.framesUploaded || [];
  const allFrames = [1, 2, 3, 4].every((n) => uploaded.includes(n));
  const allChecked = reviewChecks.every((box) => box.checked);
  publishBtn.disabled = !(allFrames && allChecked && publishDateInput.value);
}

async function renderDraftPreview(draft) {
  const uploaded = draft.framesUploaded || [];
  if (uploaded.length === 0) {
    previewPlayer.pause();
    previewPlayer.disposeFrames();
    await previewPlayer.setScene(
      {
        fortune: draft.fortune,
        category: draft.category,
        cow: draft.cow,
        think: Boolean(draft.think),
        shakeBeat: draft.shakeBeat || null,
      },
      [],
    );
    return;
  }
  const urls = uploaded.map(
    (n) => `${api}/studio/drafts/${encodeURIComponent(draft.jobId)}/frame/${n}?t=${Date.now()}`,
  );
  try {
    const drawables = await loadFrameDrawables(urls, { credentials: "include" });
    await previewPlayer.setScene(
      {
        fortune: draft.fortune,
        category: draft.category,
        cow: draft.cow,
        think: Boolean(draft.think),
        shakeBeat: draft.shakeBeat || null,
      },
      drawables,
    );
    previewPlayer.renderStill();
  } catch {
    setMsg(inspectorMsg, "Could not preview uploaded draft frames.", { error: true });
  }
}

function selectDraft(draft, { keepMessage = false } = {}) {
  const sameDraft = Boolean(draft && selectedDraft && selectedDraft.jobId === draft.jobId);
  selectedDraft = draft;
  renderDraftList();
  if (!draft) {
    inspector.hidden = true;
    return;
  }
  inspector.hidden = false;
  inspectorTitle.textContent = `${draft.locale} · ${draft.fortuneId} · ${draft.cow}`;
  inspectorStatus.textContent = draft.status;
  if (!keepMessage && !sameDraft) {
    setMsg(inspectorMsg, "");
  }
  publishDateInput.value = draft.publishedDate || utcToday();
  for (const box of reviewChecks) box.checked = false;

  const uploaded = draft.framesUploaded || [];
  for (let n = 1; n <= 4; n += 1) {
    const badge = $(`frame-state-${n}`);
    badge.textContent = uploaded.includes(n) ? "Uploaded" : "Missing";
  }
  updatePublishButtonState();
  renderDraftPreview(draft);
}

function renderDraftList() {
  draftsList.textContent = "";
  draftsEmpty.hidden = drafts.length > 0;
  for (const draft of drafts) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "draft-item";
    if (selectedDraft && selectedDraft.jobId === draft.jobId) {
      btn.classList.add("is-selected");
    }

    const meta = document.createElement("div");
    meta.className = "draft-item-meta";
    const title = document.createElement("span");
    title.className = "draft-item-title";
    title.textContent = `${draft.locale}/${draft.fortuneId} (${draft.cow})`;
    const sub = document.createElement("span");
    sub.className = "draft-item-sub";
    const count = (draft.framesUploaded || []).length;
    sub.textContent = `${count}/4 frames${draft.publishedDate ? ` · ${draft.publishedDate}` : ""}`;
    meta.append(title, sub);

    const tag = document.createElement("span");
    tag.className = "draft-status-tag";
    tag.textContent = draft.status;

    btn.append(meta, tag);
    btn.addEventListener("click", () => selectDraft(draft));
    draftsList.appendChild(btn);
  }
}

async function loadDrafts(selectJobId = null, { keepMessage = false } = {}) {
  try {
    const resp = await studioFetch("/studio/drafts");
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({}));
      setMsg(createStatus, err.error || `Studio API unavailable (${resp.status}).`, { error: true });
      drafts = [];
      renderDraftList();
      return;
    }
    const data = await resp.json();
    drafts = Array.isArray(data.drafts) ? data.drafts : [];
    renderDraftList();
    if (selectJobId) {
      const target = drafts.find((d) => d.jobId === selectJobId) || null;
      selectDraft(target, { keepMessage });
    } else if (selectedDraft) {
      const updated = drafts.find((d) => d.jobId === selectedDraft.jobId) || null;
      selectDraft(updated, { keepMessage });
    }
  } catch {
    setMsg(createStatus, "Could not reach Studio API.", { error: true });
  }
}

draftForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  setMsg(createStatus, "");
  const beats = [1, 2, 3, 4].map((n) => $(`beat-${n}`).value.trim());
  const alt = $("alt-text").value.trim();
  const shakeRaw = $("shake-beat").value;
  const payload = {
    locale: localeSelect.value,
    fortuneId: currentFortuneId,
    cow: cowSelect.value || "default",
    think: thinkOn,
    beats,
    alt,
    shakeBeat: shakeRaw ? Number(shakeRaw) : null,
  };
  createDraftBtn.disabled = true;
  try {
    const resp = await studioFetch("/studio/drafts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      setMsg(createStatus, data.error || `Create draft failed (${resp.status}).`, { error: true });
      return;
    }
    setMsg(createStatus, `Draft ${data.jobId} created. Upload 4 JPEGs on the right to review and publish.`);
    await loadDrafts(data.jobId);
  } catch {
    setMsg(createStatus, "Network error creating draft.", { error: true });
  } finally {
    renderTerminal();
  }
});

for (const input of frameInputs) {
  input.addEventListener("change", async () => {
    if (!selectedDraft) return;
    const file = input.files?.[0];
    if (!file) return;
    const frame = input.dataset.frame;
    setMsg(inspectorMsg, `Uploading frame ${frame}…`);
    try {
      const bytes = await file.arrayBuffer();
      const resp = await studioFetch(
        `/studio/drafts/${encodeURIComponent(selectedDraft.jobId)}/frame/${frame}`,
        {
          method: "PUT",
          headers: { "content-type": "image/jpeg" },
          body: bytes,
        },
      );
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        setMsg(inspectorMsg, data.error || `Frame ${frame} upload failed.`, { error: true });
        return;
      }
      await loadDrafts(selectedDraft.jobId, { keepMessage: true });
      setMsg(inspectorMsg, `Frame ${frame} saved.`);
    } catch {
      setMsg(inspectorMsg, `Network error uploading frame ${frame}.`, { error: true });
    } finally {
      input.value = "";
    }
  });
}

for (const box of reviewChecks) {
  box.addEventListener("change", updatePublishButtonState);
}
publishDateInput.addEventListener("change", updatePublishButtonState);

publishBtn.addEventListener("click", async () => {
  if (!selectedDraft) return;
  publishBtn.disabled = true;
  setMsg(inspectorMsg, "Publishing scene to R2…");
  try {
    const resp = await studioFetch(
      `/studio/drafts/${encodeURIComponent(selectedDraft.jobId)}/publish`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ date: publishDateInput.value }),
      },
    );
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      setMsg(inspectorMsg, data.error || `Publish failed (${resp.status}).`, { error: true });
      updatePublishButtonState();
      return;
    }
    await loadDrafts(selectedDraft.jobId, { keepMessage: true });
    setMsg(
      inspectorMsg,
      `Published ${data.entry.locale}/${data.entry.date} (${data.entry.fortuneId}).`,
    );
  } catch {
    setMsg(inspectorMsg, "Network error publishing scene.", { error: true });
    updatePublishButtonState();
  }
});

deleteBtn.addEventListener("click", async () => {
  if (!selectedDraft) return;
  const jobId = selectedDraft.jobId;
  const resp = await studioFetch(`/studio/drafts/${encodeURIComponent(jobId)}`, {
    method: "DELETE",
  });
  if (resp.ok) {
    selectDraft(null);
    await loadDrafts();
  }
});

localeSelect.addEventListener("change", async () => {
  await loadCategories();
  await loadFortune();
});
categorySelect.addEventListener("change", loadFortune);
lengthSelect.addEventListener("change", loadFortune);
cowSelect.addEventListener("change", async () => {
  updatePromptRef();
  await loadCowArt();
  renderTerminal();
});
thinkToggle.addEventListener("click", async () => {
  thinkOn = !thinkOn;
  thinkToggle.setAttribute("aria-checked", String(thinkOn));
  await loadCowArt();
  renderTerminal();
});
refreshBtn.addEventListener("click", loadFortune);
reloadDraftsBtn.addEventListener("click", () => loadDrafts());

async function boot() {
  publishDateInput.value = utcToday();
  updatePromptRef();
  await Promise.all([loadCategories(), loadCows()]);
  await loadCowArt();
  await Promise.all([loadFortune(), loadDrafts()]);
}

boot();
