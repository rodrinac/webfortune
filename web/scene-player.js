import {
  CAPTION_MIN_PX,
  EXPORT_HEIGHT,
  EXPORT_WIDTH,
  SAFE_BOTTOM_PX,
  SAFE_INSET_X,
  commandForScene,
  pickCaptionLayout,
} from "./animated-data.js";

const DURATION_MS = 10_000;
const COMMAND_END_MS = 1_600;
const CROSSFADE_MS = 400;
const MAX_CAPTION_CPS = 30;
const MIN_FULL_CAPTION_HOLD_MS = 2_500;

const KEN_BURNS = [
  { s0: 1.02, s1: 1.09, x0: 0.0, x1: -0.02, y0: 0.01, y1: -0.01 },
  { s0: 1.08, s1: 1.02, x0: -0.02, x1: 0.02, y0: -0.01, y1: 0.01 },
  { s0: 1.02, s1: 1.1, x0: 0.015, x1: -0.015, y0: 0.0, y1: -0.015 },
  { s0: 1.09, s1: 1.03, x0: -0.015, x1: 0.015, y0: -0.01, y1: 0.01 },
];

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

async function decodeImageBlob(blob) {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob);
      return {
        drawable: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        dispose: () => bitmap.close(),
      };
    } catch {
      // Fall back to HTMLImageElement via blob: URL.
    }
  }
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Failed to decode image."));
      el.src = objectUrl;
    });
    return {
      drawable: img,
      width: img.naturalWidth || EXPORT_WIDTH,
      height: img.naturalHeight || EXPORT_HEIGHT,
      dispose: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

export async function loadFrameDrawables(frameUrls, { credentials = "omit" } = {}) {
  const loaded = [];
  try {
    for (const url of frameUrls) {
      const response = await fetch(url, { credentials });
      if (!response.ok) {
        throw new Error(`Failed to fetch frame (${response.status})`);
      }
      const blob = await response.blob();
      loaded.push(await decodeImageBlob(blob));
    }
    return loaded;
  } catch (err) {
    for (const item of loaded) item.dispose();
    throw err;
  }
}

export function detectClientClipMimeType() {
  if (typeof MediaRecorder === "undefined" || typeof HTMLCanvasElement === "undefined") {
    return "";
  }
  if (typeof HTMLCanvasElement.prototype.captureStream !== "function") {
    return "";
  }
  const candidates = [
    "video/mp4;codecs=avc1.42E01E",
    "video/mp4",
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/webm",
  ];
  for (const mime of candidates) {
    if (typeof MediaRecorder.isTypeSupported === "function" && MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return "";
}

export class ScenePlayer {
  constructor(canvas, { onStateChange } = {}) {
    this.canvas = canvas;
    this.canvas.width = EXPORT_WIDTH;
    this.canvas.height = EXPORT_HEIGHT;
    this.ctx = canvas.getContext("2d");
    this.onStateChange = onStateChange || (() => {});

    this.frames = [];
    this.scene = null;
    this.credit = "webfortune.app · A little wisdom. A lot of moo.";
    this.layout = null;
    this.command = "";

    this.playing = false;
    this.elapsedMs = 0;
    this.lastTick = 0;
    this.rafId = 0;

    this.motionQuery =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    this.reducedMotion = Boolean(this.motionQuery?.matches);
    this._onMotionChange = (event) => {
      this.reducedMotion = Boolean(event.matches);
      if (this.reducedMotion) {
        this.pause();
        this.elapsedMs = DURATION_MS;
        this.renderAt(DURATION_MS);
      }
      this.emitState();
    };
    this.motionQuery?.addEventListener?.("change", this._onMotionChange);
  }

  emitState() {
    this.onStateChange({
      playing: this.playing,
      reducedMotion: this.reducedMotion,
      hasScene: Boolean(this.scene),
      eligible: Boolean(this.layout?.eligible),
    });
  }

  disposeFrames() {
    for (const frame of this.frames) {
      frame.dispose();
    }
    this.frames = [];
  }

  destroy() {
    this.pause();
    this.disposeFrames();
    this.motionQuery?.removeEventListener?.("change", this._onMotionChange);
  }

  async setScene(manifest, frameDrawables, { credit } = {}) {
    this.pause();
    this.disposeFrames();
    this.scene = manifest;
    this.frames = frameDrawables;
    if (credit) this.credit = credit;
    this.command = commandForScene(manifest);
    this.layout = pickCaptionLayout(manifest.fortune);

    await this.ensureFontsLoaded();

    if (this.reducedMotion) {
      this.elapsedMs = DURATION_MS;
      this.renderAt(DURATION_MS);
    } else {
      this.elapsedMs = 0;
      this.renderAt(0);
    }
    this.emitState();
  }

  async ensureFontsLoaded() {
    if (typeof document === "undefined" || !document.fonts) return;
    const size = this.layout?.fontSize || CAPTION_MIN_PX;
    try {
      await Promise.all([
        document.fonts.load(`600 ${size}px "JetBrains Mono"`),
        document.fonts.load('600 32px "JetBrains Mono"'),
        document.fonts.ready,
      ]);
    } catch {
      // Proceed with fallback font metrics if a test environment mocks fonts.
    }
  }

  play() {
    if (!this.scene || this.reducedMotion || this.playing) return;
    if (this.elapsedMs >= DURATION_MS) {
      this.elapsedMs = 0;
    }
    this.playing = true;
    this.lastTick = performance.now();
    const tick = (now) => {
      if (!this.playing) return;
      const dt = Math.max(0, Math.min(100, now - this.lastTick));
      this.lastTick = now;
      this.elapsedMs += dt;
      if (this.elapsedMs >= DURATION_MS) {
        this.elapsedMs = this.elapsedMs % DURATION_MS;
      }
      this.renderAt(this.elapsedMs);
      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
    this.emitState();
  }

  pause() {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.playing) {
      this.playing = false;
      this.emitState();
    }
  }

  togglePlay() {
    if (this.playing) this.pause();
    else this.play();
  }

  renderStill() {
    this.renderAt(DURATION_MS, { staticFrame: true });
  }

  renderAt(timeMs, { staticFrame = false } = {}) {
    const ctx = this.ctx;
    if (!ctx) return;

    ctx.save();
    ctx.fillStyle = "#11111b";
    ctx.fillRect(0, 0, EXPORT_WIDTH, EXPORT_HEIGHT);

    const t = clamp(timeMs, 0, DURATION_MS);
    const frameCount = this.frames.length;

    // Optional manifest-driven shake on one specific beat (never under reduced motion)
    let shakeX = 0;
    let shakeY = 0;
    const shakeBeat = this.scene?.shakeBeat;
    if (!staticFrame && !this.reducedMotion && shakeBeat && frameCount > 0) {
      const seg = DURATION_MS / frameCount;
      const shakeStart = (shakeBeat - 1) * seg + 300;
      const shakeEnd = shakeStart + 500;
      if (t >= shakeStart && t <= shakeEnd) {
        const decay = 1 - (t - shakeStart) / 500;
        const phase = (t - shakeStart) * 0.085;
        shakeX = Math.sin(phase) * 14 * decay;
        shakeY = Math.cos(phase * 1.3) * 9 * decay;
      }
    }

    // 1. Painted keyframes layer (full-bleed 9:16 with Ken Burns + crossfades)
    if (frameCount > 0) {
      if (staticFrame || this.reducedMotion) {
        this.drawCoverFrame(this.frames[0], 0, 0, 1, shakeX, shakeY);
      } else {
        const seg = DURATION_MS / frameCount;
        const index = Math.min(frameCount - 1, Math.floor(t / seg));
        const localT = t - index * seg;
        const progress = clamp(localT / seg, 0, 1);
        this.drawCoverFrame(this.frames[index], index, progress, 1, shakeX, shakeY);

        if (index + 1 < frameCount && localT > seg - CROSSFADE_MS) {
          const alpha = clamp((localT - (seg - CROSSFADE_MS)) / CROSSFADE_MS, 0, 1);
          this.drawCoverFrame(this.frames[index + 1], index + 1, 0, alpha, shakeX, shakeY);
        }
      }
    }

    // Subtle top & bottom gradient scrims for crisp legibility
    const topGrad = ctx.createLinearGradient(0, 0, 0, 320);
    topGrad.addColorStop(0, "rgba(17, 17, 27, 0.72)");
    topGrad.addColorStop(1, "rgba(17, 17, 27, 0)");
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, 0, EXPORT_WIDTH, 320);

    const bottomGrad = ctx.createLinearGradient(0, EXPORT_HEIGHT - 960, 0, EXPORT_HEIGHT);
    bottomGrad.addColorStop(0, "rgba(17, 17, 27, 0)");
    bottomGrad.addColorStop(0.55, "rgba(17, 17, 27, 0.72)");
    bottomGrad.addColorStop(1, "rgba(17, 17, 27, 0.92)");
    ctx.fillStyle = bottomGrad;
    ctx.fillRect(0, EXPORT_HEIGHT - 960, EXPORT_WIDTH, 960);

    // 2. Catppuccin Mocha terminal command bar at top safe area
    const barX = SAFE_INSET_X;
    const barY = 88;
    const barW = EXPORT_WIDTH - SAFE_INSET_X * 2;
    const barH = 128;
    ctx.fillStyle = "rgba(24, 24, 37, 0.92)";
    ctx.strokeStyle = "#313244";
    ctx.lineWidth = 3;
    drawRoundedRect(ctx, barX, barY, barW, barH, 22);
    ctx.fill();
    ctx.stroke();

    // Traffic-light dots
    const dotY = barY + 34;
    const dots = ["#f38ba8", "#f9e2af", "#a6e3a1"];
    dots.forEach((color, idx) => {
      ctx.beginPath();
      ctx.arc(barX + 34 + idx * 28, dotY, 8, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    });

    // Terminal title on right of chrome bar
    ctx.font = '500 22px "JetBrains Mono", monospace';
    ctx.fillStyle = "#a6adc8";
    ctx.textBaseline = "middle";
    ctx.textAlign = "right";
    ctx.fillText("~/pasture", barX + barW - 28, dotY);

    // Command typing
    const cmdChars = [...this.command];
    const shownCmdLen =
      staticFrame || this.reducedMotion || t >= COMMAND_END_MS
        ? cmdChars.length
        : Math.floor((t / COMMAND_END_MS) * cmdChars.length);
    const visibleCmd = cmdChars.slice(0, shownCmdLen).join("");

    ctx.textAlign = "left";
    ctx.font = '600 30px "JetBrains Mono", monospace';
    ctx.fillStyle = "#a6e3a1";
    ctx.fillText("$", barX + 28, barY + 88);
    ctx.fillStyle = "#f9e2af";
    ctx.fillText(visibleCmd, barX + 62, barY + 88);
    const cmdWidth = ctx.measureText(visibleCmd).width;
    const showCursor = staticFrame || this.reducedMotion || Math.floor(t / 450) % 2 === 0;
    if (showCursor) {
      ctx.fillStyle = "#cba6f7";
      ctx.fillRect(barX + 68 + cmdWidth, barY + 70, 14, 34);
    }

    // 3. Large phone-readable caption bubble (strictly >= 64 px, above bottom 240px safe area)
    const creditY = EXPORT_HEIGHT - SAFE_BOTTOM_PX + 24;
    const layout = this.layout;
    if (layout && layout.eligible && layout.lines.length > 0) {
      const fullLines = layout.lines;
      const totalChars = fullLines.reduce((sum, line) => sum + [...line].length, 0);
      const typingDurationMs = (totalChars / MAX_CAPTION_CPS) * 1000;
      const canTypeCaption =
        !staticFrame &&
        !this.reducedMotion &&
        COMMAND_END_MS + typingDurationMs + MIN_FULL_CAPTION_HOLD_MS <= DURATION_MS;

      let charsToReveal = totalChars;
      if (canTypeCaption) {
        if (t <= COMMAND_END_MS) {
          charsToReveal = 0;
        } else {
          const elapsedCap = t - COMMAND_END_MS;
          charsToReveal = Math.min(totalChars, Math.floor((elapsedCap / 1000) * MAX_CAPTION_CPS));
        }
      }

      const padX = 36;
      const padY = 34;
      const boxW = EXPORT_WIDTH - SAFE_INSET_X * 2;
      const boxH = fullLines.length * layout.lineHeight + padY * 2;
      const boxX = SAFE_INSET_X;
      const boxY = creditY - 56 - boxH;

      ctx.fillStyle = "rgba(30, 30, 46, 0.92)";
      ctx.strokeStyle = "rgba(203, 166, 247, 0.45)";
      ctx.lineWidth = 3;
      drawRoundedRect(ctx, boxX, boxY, boxW, boxH, 28);
      ctx.fill();
      ctx.stroke();

      ctx.font = `600 ${layout.fontSize}px "JetBrains Mono", monospace`;
      ctx.fillStyle = "#cdd6f4";
      ctx.textAlign = "left";
      ctx.textBaseline = "top";

      let remaining = charsToReveal;
      fullLines.forEach((line, idx) => {
        if (remaining <= 0) return;
        const glyphs = [...line];
        const slice = glyphs.slice(0, remaining).join("");
        remaining -= glyphs.length;
        ctx.fillText(slice, boxX + padX, boxY + padY + idx * layout.lineHeight);
      });
    }

    // 4. Credit line above bottom 240px safe zone
    ctx.font = '600 28px "DM Sans", sans-serif';
    ctx.fillStyle = "#f9e2af";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(this.credit, EXPORT_WIDTH / 2, creditY);

    ctx.restore();
  }

  drawCoverFrame(frame, index, progress, alpha, shakeX, shakeY) {
    const ctx = this.ctx;
    const motion = KEN_BURNS[index % KEN_BURNS.length];
    const scale = this.reducedMotion ? 1.0 : lerp(motion.s0, motion.s1, progress);
    const offsetX = this.reducedMotion ? 0 : lerp(motion.x0, motion.x1, progress) * EXPORT_WIDTH;
    const offsetY = this.reducedMotion ? 0 : lerp(motion.y0, motion.y1, progress) * EXPORT_HEIGHT;

    const srcRatio = frame.width / frame.height;
    const dstRatio = EXPORT_WIDTH / EXPORT_HEIGHT;
    let drawW = EXPORT_WIDTH;
    let drawH = EXPORT_HEIGHT;
    if (srcRatio > dstRatio) {
      drawW = EXPORT_HEIGHT * srcRatio;
    } else {
      drawH = EXPORT_WIDTH / srcRatio;
    }
    drawW *= scale;
    drawH *= scale;

    const dx = (EXPORT_WIDTH - drawW) / 2 + offsetX + shakeX;
    const dy = (EXPORT_HEIGHT - drawH) / 2 + offsetY + shakeY;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.drawImage(frame.drawable, dx, dy, drawW, drawH);
    ctx.restore();
  }

  async exportPngBlob() {
    await this.ensureFontsLoaded();
    const wasPlaying = this.playing;
    const savedElapsed = this.elapsedMs;
    this.pause();
    this.renderStill();
    const blob = await new Promise((resolve, reject) => {
      this.canvas.toBlob(
        (result) => (result ? resolve(result) : reject(new Error("PNG export failed."))),
        "image/png",
      );
    });
    if (wasPlaying) {
      this.elapsedMs = savedElapsed;
      this.play();
    } else {
      this.renderAt(savedElapsed);
    }
    return blob;
  }

  /**
   * Best-effort client-side silent video export (no server/pipeline video pre-rendering).
   */
  async exportClipBlob() {
    const mimeType = detectClientClipMimeType();
    if (!mimeType) {
      throw new Error("CLIP_UNAVAILABLE");
    }
    await this.ensureFontsLoaded();
    const wasPlaying = this.playing;
    const savedElapsed = this.elapsedMs;
    this.pause();

    const stream = this.canvas.captureStream(30);
    const chunks = [];
    const recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: 4_500_000,
    });

    const recorded = new Promise((resolve, reject) => {
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onerror = () => reject(new Error("MediaRecorder failed."));
      recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType.split(";")[0] }));
    });

    const prevReduced = this.reducedMotion;
    this.reducedMotion = false;
    recorder.start(250);

    const start = performance.now();
    await new Promise((resolve) => {
      const step = (now) => {
        const elapsed = now - start;
        this.renderAt(Math.min(elapsed, DURATION_MS));
        if (elapsed >= DURATION_MS) {
          resolve();
          return;
        }
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });

    recorder.stop();
    const blob = await recorded;
    for (const track of stream.getTracks()) track.stop();

    this.reducedMotion = prevReduced;
    this.elapsedMs = savedElapsed;
    if (wasPlaying && !this.reducedMotion) {
      this.play();
    } else {
      this.renderAt(this.reducedMotion ? DURATION_MS : savedElapsed);
    }
    return {
      blob,
      extension: mimeType.includes("mp4") ? "mp4" : "webm",
      format: mimeType.includes("mp4") ? "mp4" : "webm",
    };
  }
}
