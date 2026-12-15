import {
  EXPORT_HEIGHT,
  EXPORT_WIDTH,
  SAFE_BOTTOM_PX,
  SAFE_INSET_X,
  SCENE_BEAT_COUNT,
  SCENE_DURATION_MS,
  advancePlayback,
  beatIndexAt,
  clampPlaybackRate,
  commandForScene,
  pickCaptionLayout,
  pickHighlightIndices,
  splitFortuneAttribution,
} from "./animated-data.js";

const DURATION_MS = SCENE_DURATION_MS;
const COMMAND_END_MS = 1_300;
const QUOTE_START_MS = 550;
const ATTR_DELAY_MS = 100;
const ATTR_FADE_MS = 450;
const MIN_FULL_CAPTION_HOLD_MS = 2_800;
const CROSSFADE_MS = 400;
const FLOAT_AMPLITUDE_PX = 7;
const FLOAT_PERIOD_MS = 3_400;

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
  constructor(canvas, { onStateChange, onTimeChange } = {}) {
    this.canvas = canvas;
    this.canvas.width = EXPORT_WIDTH;
    this.canvas.height = EXPORT_HEIGHT;
    this.ctx = canvas.getContext("2d");
    this.onStateChange = onStateChange || (() => {});
    this.onTimeChange = onTimeChange || (() => {});

    this.frames = [];
    this.scene = null;
    this.credit = "webfortune.app · A little wisdom. A lot of moo.";
    this.layout = null;
    this.floatingLayout = null;
    this.command = "";

    this.playing = false;
    this.elapsedMs = 0;
    this.lastTick = 0;
    this.rafId = 0;
    this.playbackRate = 1;
    this.loop = true;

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
        this.emitTime();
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

  emitTime() {
    const beatCount = this.frames.length > 0 ? this.frames.length : SCENE_BEAT_COUNT;
    this.onTimeChange({
      elapsedMs: this.elapsedMs,
      durationMs: DURATION_MS,
      beatIndex: beatIndexAt(this.elapsedMs, DURATION_MS, beatCount),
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
    this.floatingLayout = this.buildFloatingLayout(manifest.fortune);

    if (this.reducedMotion) {
      this.elapsedMs = DURATION_MS;
      this.renderAt(DURATION_MS);
    } else {
      this.elapsedMs = 0;
      this.renderAt(0);
    }
    this.emitTime();
    this.emitState();
  }

  async ensureFontsLoaded() {
    if (typeof document === "undefined" || !document.fonts) return;
    try {
      await Promise.all([
        document.fonts.load('700 50px "DM Sans"'),
        document.fonts.load('700 44px "DM Sans"'),
        document.fonts.load('600 30px "JetBrains Mono"'),
        document.fonts.load('500 22px "JetBrains Mono"'),
        document.fonts.ready,
      ]);
    } catch {
      // Proceed with fallback font metrics if a test environment mocks fonts.
    }
  }

  buildFloatingLayout(fortuneText) {
    const ctx = this.ctx;
    const { quote, attribution } = splitFortuneAttribution(fortuneText);
    if (!ctx || !quote) {
      return null;
    }

    const barY = 88;
    const barH = 118;
    const creditY = EXPORT_HEIGHT - SAFE_BOTTOM_PX + 24;
    const quoteBaseY = barY + barH + 38;
    const maxBottomY = creditY - 110;
    const textMaxW = EXPORT_WIDTH - SAFE_INSET_X * 2 - 24;

    const wrapWords = (text, fontSpec, maxWidth) => {
      ctx.font = fontSpec;
      const spaceW = ctx.measureText(" ").width;
      const lines = [];
      let wordIndex = 0;
      for (const rawLine of text.split("\n")) {
        const trimmed = rawLine.trim();
        if (!trimmed) {
          continue;
        }
        const words = trimmed.split(/\s+/);
        let current = [];
        let currentWidth = 0;
        for (const word of words) {
          const wordWidth = ctx.measureText(word).width;
          const nextWidth = current.length === 0 ? wordWidth : currentWidth + spaceW + wordWidth;
          if (current.length === 0 || nextWidth <= maxWidth) {
            current.push({ index: wordIndex, text: word, width: wordWidth });
            currentWidth = nextWidth;
          } else {
            lines.push({ words: current, width: currentWidth });
            current = [{ index: wordIndex, text: word, width: wordWidth }];
            currentWidth = wordWidth;
          }
          wordIndex += 1;
        }
        if (current.length > 0) {
          lines.push({ words: current, width: currentWidth });
        }
      }
      return { lines, totalWords: wordIndex, spaceW };
    };

    const wrapPlain = (text, fontSpec, maxWidth) => {
      if (!text) return [];
      ctx.font = fontSpec;
      const words = text.split(/\s+/);
      const lines = [];
      let current = "";
      for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (!current || ctx.measureText(candidate).width <= maxWidth) {
          current = candidate;
        } else {
          lines.push(current);
          current = word;
        }
      }
      if (current) lines.push(current);
      return lines;
    };

    const isLong = quote.length > 95;
    const candidateSizes = isLong ? [44, 40, 36] : [50, 46, 42, 38];
    let chosen = null;

    for (const quoteSize of candidateSizes) {
      const attrSize = Math.max(24, Math.round(quoteSize * 0.62));
      const quoteFont = `700 ${quoteSize}px "DM Sans", sans-serif`;
      const attrFont = `600 ${attrSize}px "JetBrains Mono", monospace`;
      const lineHeight = Math.round(quoteSize * 1.28);
      const attrLineHeight = Math.round(attrSize * 1.35);
      const wrapped = wrapWords(quote, quoteFont, textMaxW);
      const attrLines = wrapPlain(attribution, attrFont, textMaxW);
      const attrGap = attrLines.length > 0 ? Math.round(quoteSize * 0.44) : 0;
      const blockHeight =
        wrapped.lines.length * lineHeight +
        (attrLines.length > 0 ? attrGap + attrLines.length * attrLineHeight : 0);

      chosen = {
        quoteSize,
        attrSize,
        quoteFont,
        attrFont,
        lineHeight,
        attrLineHeight,
        attrGap,
        quoteBaseY,
        textMaxW,
        lines: wrapped.lines,
        totalWords: wrapped.totalWords,
        spaceW: wrapped.spaceW,
        attrLines,
        blockHeight,
      };
      if (quoteBaseY + blockHeight + FLOAT_AMPLITUDE_PX <= maxBottomY) {
        break;
      }
    }

    if (!chosen || chosen.totalWords === 0) {
      return null;
    }

    const flatWords = chosen.lines.flatMap((line) => line.words.map((w) => w.text));
    chosen.highlightIndices = pickHighlightIndices(flatWords, this.scene?.highlights);
    return chosen;
  }

  play() {
    if (!this.scene || this.reducedMotion || this.playing) return;
    if (this.elapsedMs >= DURATION_MS) {
      this.elapsedMs = 0;
      this.renderAt(0);
      this.emitTime();
    }
    this.playing = true;
    this.lastTick = performance.now();
    const tick = (now) => {
      if (!this.playing) return;
      const dt = Math.max(0, Math.min(100, now - this.lastTick));
      this.lastTick = now;
      this.elapsedMs = advancePlayback(
        this.elapsedMs,
        dt,
        this.playbackRate,
        DURATION_MS,
        this.loop,
      );
      this.renderAt(this.elapsedMs);
      this.emitTime();
      if (!this.loop && this.elapsedMs >= DURATION_MS) {
        this.pause();
        return;
      }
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

  setPlaybackRate(rate) {
    this.playbackRate = clampPlaybackRate(rate);
  }

  setLoop(loop) {
    this.loop = loop !== false;
  }

  seek(timeMs) {
    if (!this.scene || this.reducedMotion) return;
    this.elapsedMs = clamp(Number(timeMs) || 0, 0, DURATION_MS);
    this.lastTick = performance.now();
    this.renderAt(this.elapsedMs);
    this.emitTime();
  }

  restart() {
    if (!this.scene || this.reducedMotion) return;
    this.elapsedMs = 0;
    this.lastTick = performance.now();
    this.renderAt(0);
    this.emitTime();
    if (!this.playing) {
      this.play();
    }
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

    // 2. Subtle feathered gradient scrims (boxless floating typography over full-bleed art)
    const floating = this.floatingLayout;
    const barX = SAFE_INSET_X;
    const barY = 88;
    const barW = EXPORT_WIDTH - SAFE_INSET_X * 2;
    const barH = 118;
    const creditY = EXPORT_HEIGHT - SAFE_BOTTOM_PX + 24;

    const quoteEndY = floating
      ? floating.quoteBaseY + floating.blockHeight + FLOAT_AMPLITUDE_PX
      : barY + barH;
    const scrimEndY = Math.min(EXPORT_HEIGHT, quoteEndY + 150);
    const scrimMidStop = clamp(quoteEndY / Math.max(1, scrimEndY), 0.35, 0.85);
    const topGrad = ctx.createLinearGradient(0, 0, 0, scrimEndY);
    topGrad.addColorStop(0, "rgba(14, 14, 24, 0.58)");
    topGrad.addColorStop(scrimMidStop, "rgba(14, 14, 24, 0.50)");
    topGrad.addColorStop(1, "rgba(14, 14, 24, 0)");
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, 0, EXPORT_WIDTH, scrimEndY);

    const bottomScrimStart = EXPORT_HEIGHT - SAFE_BOTTOM_PX - 140;
    const bottomGrad = ctx.createLinearGradient(0, bottomScrimStart, 0, EXPORT_HEIGHT);
    bottomGrad.addColorStop(0, "rgba(14, 14, 24, 0)");
    bottomGrad.addColorStop(0.65, "rgba(14, 14, 24, 0.42)");
    bottomGrad.addColorStop(1, "rgba(14, 14, 24, 0.68)");
    ctx.fillStyle = bottomGrad;
    ctx.fillRect(0, bottomScrimStart, EXPORT_WIDTH, EXPORT_HEIGHT - bottomScrimStart);

    // 3. Catppuccin Mocha floating terminal command bar at top safe area
    ctx.save();
    ctx.shadowColor = "rgba(8, 8, 16, 0.65)";
    ctx.shadowBlur = 20;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = "rgba(24, 24, 37, 0.90)";
    ctx.strokeStyle = "rgba(69, 71, 90, 0.86)";
    ctx.lineWidth = 2.5;
    drawRoundedRect(ctx, barX, barY, barW, barH, 20);
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.stroke();
    ctx.restore();

    // Traffic-light dots
    const dotY = barY + 30;
    const dots = ["#f38ba8", "#f9e2af", "#a6e3a1"];
    dots.forEach((color, idx) => {
      ctx.beginPath();
      ctx.arc(barX + 32 + idx * 26, dotY, 7, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    });

    // Terminal title on right of chrome bar
    ctx.font = '500 20px "JetBrains Mono", monospace';
    ctx.fillStyle = "rgba(166, 173, 200, 0.9)";
    ctx.textBaseline = "middle";
    ctx.textAlign = "right";
    ctx.fillText("~/pasture", barX + barW - 26, dotY);

    // Command typing with auto-fit font size
    const cmdChars = [...this.command];
    const shownCmdLen =
      staticFrame || this.reducedMotion || t >= COMMAND_END_MS
        ? cmdChars.length
        : Math.max(1, Math.floor((t / COMMAND_END_MS) * cmdChars.length));
    const visibleCmd = cmdChars.slice(0, shownCmdLen).join("");

    let cmdFontSize = 28;
    const cmdMaxW = barW - 96;
    while (cmdFontSize > 18) {
      ctx.font = `600 ${cmdFontSize}px "JetBrains Mono", monospace`;
      if (ctx.measureText(`$ ${this.command} `).width <= cmdMaxW) break;
      cmdFontSize -= 2;
    }

    ctx.textAlign = "left";
    ctx.font = `600 ${cmdFontSize}px "JetBrains Mono", monospace`;
    const promptY = barY + 80;
    const dollarW = ctx.measureText("$ ").width;
    ctx.fillStyle = "#a6e3a1";
    ctx.fillText("$ ", barX + 28, promptY);
    ctx.fillStyle = "#f9e2af";
    ctx.fillText(visibleCmd, barX + 28 + dollarW, promptY);
    const cmdWidth = ctx.measureText(visibleCmd).width;
    const showCmdCursor = staticFrame || this.reducedMotion || Math.floor(t / 450) % 2 === 0;
    if (showCmdCursor) {
      ctx.fillStyle = "rgba(203, 166, 247, 0.95)";
      const cursorH = Math.round(cmdFontSize * 1.15);
      ctx.fillRect(barX + 34 + dollarW + cmdWidth, promptY - cursorH / 2, 12, cursorH);
    }

    // 4. Modelo 3 boxless floating fortune text (word-by-word typing + warm gold highlights + gentle bobbing)
    if (floating && floating.totalWords > 0) {
      const totalWords = floating.totalWords;
      const maxQuoteEndMs = DURATION_MS - MIN_FULL_CAPTION_HOLD_MS;
      const desiredQuoteEndMs = QUOTE_START_MS + Math.max(2_400, totalWords * 260);
      const quoteEndMs = Math.min(maxQuoteEndMs, desiredQuoteEndMs);

      let revealedWords = totalWords;
      let attrAlpha = 1;
      if (!staticFrame && !this.reducedMotion) {
        if (t < QUOTE_START_MS) {
          revealedWords = 0;
        } else if (t >= quoteEndMs) {
          revealedWords = totalWords;
        } else {
          const frac = (t - QUOTE_START_MS) / Math.max(1, quoteEndMs - QUOTE_START_MS);
          revealedWords = clamp(Math.ceil(frac * totalWords), 1, totalWords);
        }

        const attrStartMs = quoteEndMs + ATTR_DELAY_MS;
        if (t < attrStartMs) {
          attrAlpha = 0;
        } else if (t >= attrStartMs + ATTR_FADE_MS) {
          attrAlpha = 1;
        } else {
          attrAlpha = clamp((t - attrStartMs) / ATTR_FADE_MS, 0, 1);
        }
      }

      const floatDy =
        staticFrame || this.reducedMotion
          ? 0
          : Math.sin((2 * Math.PI * t) / FLOAT_PERIOD_MS) * FLOAT_AMPLITUDE_PX;

      if (revealedWords > 0 || attrAlpha > 0.01) {
        ctx.save();
        ctx.translate(0, floatDy);
        ctx.textAlign = "left";
        ctx.textBaseline = "top";
        ctx.lineJoin = "round";
        ctx.miterLimit = 2;

        ctx.font = floating.quoteFont;
        let curY = floating.quoteBaseY;
        let lastWordEndX = EXPORT_WIDTH / 2;
        let lastWordY = curY;

        for (const line of floating.lines) {
          let curX = (EXPORT_WIDTH - line.width) / 2;
          for (const word of line.words) {
            if (word.index < revealedWords) {
              const isHighlight = floating.highlightIndices.has(word.index);
              ctx.shadowColor = "rgba(8, 8, 16, 0.92)";
              ctx.shadowBlur = 16;
              ctx.shadowOffsetX = 0;
              ctx.shadowOffsetY = 5;
              ctx.lineWidth = 7;
              ctx.strokeStyle = "rgba(15, 15, 26, 0.95)";
              ctx.strokeText(word.text, curX, curY);

              ctx.shadowColor = "transparent";
              ctx.fillStyle = isHighlight ? "#f9e2af" : "#f8faff";
              ctx.fillText(word.text, curX, curY);

              lastWordEndX = curX + word.width;
              lastWordY = curY;
            }
            curX += word.width + floating.spaceW;
          }
          curY += floating.lineHeight;
        }

        // Live typing cursor right after the latest revealed word (disappears once quote finishes)
        const showQuoteCursor =
          !staticFrame &&
          !this.reducedMotion &&
          revealedWords > 0 &&
          revealedWords < totalWords &&
          Math.floor(t / 250) % 2 === 0;
        if (showQuoteCursor) {
          const cursorX = Math.min(EXPORT_WIDTH - SAFE_INSET_X - 14, lastWordEndX + 8);
          ctx.fillStyle = "rgba(203, 166, 247, 0.92)";
          drawRoundedRect(ctx, cursorX, lastWordY + 6, 10, floating.quoteSize - 4, 4);
          ctx.fill();
        }

        // Monospace warm-gold attribution fading in cleanly below the quote
        if (floating.attrLines.length > 0 && attrAlpha > 0.01) {
          ctx.globalAlpha = attrAlpha;
          ctx.font = floating.attrFont;
          ctx.textAlign = "center";
          let attrY = curY + floating.attrGap - Math.round(floating.quoteSize * 0.24);
          for (const attrLine of floating.attrLines) {
            ctx.shadowColor = "rgba(8, 8, 16, 0.90)";
            ctx.shadowBlur = 14;
            ctx.shadowOffsetX = 0;
            ctx.shadowOffsetY = 4;
            ctx.lineWidth = 5;
            ctx.strokeStyle = "rgba(15, 15, 26, 0.94)";
            ctx.strokeText(attrLine, EXPORT_WIDTH / 2, attrY);

            ctx.shadowColor = "transparent";
            ctx.fillStyle = "#f9e2af";
            ctx.fillText(attrLine, EXPORT_WIDTH / 2, attrY);
            attrY += floating.attrLineHeight;
          }
        }
        ctx.restore();
      }
    }

    // 5. Crisp bottom credit pill cleanly separated above bottom safe zone
    ctx.save();
    const badge = "(oo)";
    let creditFontSize = 24;
    const maxPillW = EXPORT_WIDTH - SAFE_INSET_X * 2;
    let badgeW = 0;
    let gapW = 0;
    let creditW = 0;
    while (creditFontSize > 16) {
      ctx.font = `600 ${creditFontSize}px "JetBrains Mono", monospace`;
      badgeW = ctx.measureText(badge).width;
      gapW = ctx.measureText("  ").width;
      creditW = ctx.measureText(this.credit).width;
      if (badgeW + gapW + creditW + 56 <= maxPillW) break;
      creditFontSize -= 2;
    }
    const pillW = badgeW + gapW + creditW + 56;
    const pillH = Math.round(creditFontSize * 2.05);
    const pillX = (EXPORT_WIDTH - pillW) / 2;
    const pillY = creditY - pillH / 2;

    ctx.shadowColor = "rgba(8, 8, 16, 0.70)";
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 5;
    ctx.fillStyle = "rgba(24, 24, 37, 0.86)";
    ctx.strokeStyle = "rgba(203, 166, 247, 0.58)";
    ctx.lineWidth = 2;
    drawRoundedRect(ctx, pillX, pillY, pillW, pillH, pillH / 2);
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.stroke();

    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "#cba6f7";
    ctx.fillText(badge, pillX + 28, creditY);
    ctx.fillStyle = "#cdd6f4";
    ctx.fillText(this.credit, pillX + 28 + badgeW + gapW, creditY);
    ctx.restore();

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
    if (this.scene) {
      this.floatingLayout = this.buildFloatingLayout(this.scene.fortune);
    }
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
      this.emitTime();
      this.play();
    } else {
      this.renderAt(savedElapsed);
      this.emitTime();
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
    if (this.scene) {
      this.floatingLayout = this.buildFloatingLayout(this.scene.fortune);
    }
    const wasPlaying = this.playing;
    const savedElapsed = this.elapsedMs;
    this.pause();

    const prevReduced = this.reducedMotion;
    this.reducedMotion = false;
    this.renderAt(0);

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

    recorder.start(250);

    const start = performance.now();
    await new Promise((resolve) => {
      const step = (now) => {
        const elapsed = Math.max(0, now - start);
        this.renderAt(Math.min(elapsed, DURATION_MS));
        if (elapsed >= DURATION_MS) {
          requestAnimationFrame(() => resolve());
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
      this.emitTime();
      this.play();
    } else {
      this.renderAt(this.reducedMotion ? DURATION_MS : savedElapsed);
      this.emitTime();
    }
    return {
      blob,
      extension: mimeType.includes("mp4") ? "mp4" : "webm",
      format: mimeType.includes("mp4") ? "mp4" : "webm",
    };
  }
}
