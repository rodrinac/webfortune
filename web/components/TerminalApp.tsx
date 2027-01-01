"use client";

import { useEffect } from "react";
import {
  Calendar,
  ChevronDown,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  RefreshCw,
  Share,
} from "lucide-react";
import { mountTerminalApp } from "../lib/terminal-controller";
import {
  HudCornerBrackets,
  HudMatrixGlyph,
  HudOrbitalRadar,
  HudRulerGauge,
  HudTelemetryVectors,
  HudTrapezoidBar,
  HudWaveContour,
  HudWireframeGlobe,
} from "./HudDecor";

export default function TerminalApp() {
  useEffect(() => {
    return mountTerminalApp();
  }, []);

  return (
    <>
      <div
        id="app-loader"
        className="app-loader fixed inset-0 z-100 grid place-items-center"
        role="status"
        aria-live="polite"
      >
        <div className="loader-brand flex items-center" aria-hidden="true">
          <span className="loader-cow">(oo)</span>
          <span>
            webfortune<span className="brand-dot">.</span>
          </span>
        </div>
        <span id="loader-label" className="sr-only">
          Loading webfortune
        </span>
      </div>

      <div id="page" className="page" aria-hidden="true">
        <div
          id="analytics-consent"
          className="analytics-consent"
          role="region"
          aria-labelledby="analytics-consent-text"
          hidden
        >
          <p id="analytics-consent-text"></p>
          <div className="analytics-consent-actions">
            <button data-slot="button" data-variant="outline" type="button" id="analytics-reject">
              No thanks
            </button>
            <button data-slot="button" data-variant="default" type="button" id="analytics-accept">
              Allow
            </button>
          </div>
        </div>

        <div className="hud-shell">
          <HudCornerBrackets />
          <div className="hud-frame">
            <header className="hud-brand-block">
              <div className="hud-capsule" aria-hidden="true">
                <span className="hud-capsule-fill" />
              </div>
              <a className="brand" href="./" aria-label="webfortune home">
                <span className="brand-icon" aria-hidden="true">
                  (oo)
                </span>
                <span className="brand-stack">
                  <span className="brand-title">
                    webfortune<span className="brand-dot">.</span>
                  </span>
                  <span className="brand-sub">TERMINAL</span>
                </span>
              </a>
              <p id="hud-fortune-meta" className="hud-fortune-meta">
                WEBFORTUNE · READY
              </p>
              <div className="hud-mobile-telemetry" aria-hidden="true">
                <div className="hud-mobile-globe-pill">
                  <HudWireframeGlobe />
                  <span id="hud-mobile-lang">EN</span>
                </div>
                <span id="hud-mobile-meta" className="hud-mobile-meta">
                  READY
                </span>
                <div className="hud-mobile-meter-row">
                  <span className="hud-mobile-byte-track">
                    <span id="hud-mobile-byte-fill" className="hud-mobile-byte-fill" />
                  </span>
                  <span id="hud-mobile-byte-value" className="hud-mobile-byte-value">
                    -- B
                  </span>
                </div>
              </div>
            </header>

            <div className="hud-orbital" aria-hidden="true">
              <HudOrbitalRadar />
            </div>

            <div className="intro">
              <div className="hud-mode-row">
                <span id="hud-mode-pill" className="hud-mode-pill">
                  NOW SAYING //
                </span>
                <HudWaveContour />
              </div>
              <p className="eyebrow">
                <span aria-hidden="true">✦</span>
                <span id="eyebrow">SMALL WORDS. BIG PASTURE.</span>
              </p>
              <h1>
                <span id="headline-first">A little wisdom.</span>
                <br />
                <span id="headline-second">
                  <span id="headline-second-prefix">A lot of</span>{" "}
                  <span id="headline-moo">moo.</span>
                </span>
              </h1>
              <p className="description">
                <span id="description-first">A pocket-sized pause in your day.</span>
                <br className="mobile-break" />{" "}
                <span id="description-second">Let the cow do the talking.</span>
              </p>
            </div>

            <aside className="hud-telemetry" aria-hidden="true">
              <HudRulerGauge />
              <div className="hud-telemetry-body">
                <div className="hud-telemetry-left">
                  <div className="hud-globe-wrap">
                    <HudWireframeGlobe />
                    <span id="hud-lang-tag" className="hud-lang-tag">
                      LANG: EN
                    </span>
                  </div>
                  <HudTelemetryVectors />
                </div>
                <div className="hud-byte-meter">
                  <span className="hud-byte-label">BYTE LEN</span>
                  <span id="hud-byte-value" className="hud-byte-value">
                    -- B
                  </span>
                  <div className="hud-byte-track">
                    <span className="hud-byte-threshold" />
                    <span id="hud-byte-fill" className="hud-byte-fill" />
                  </div>
                </div>
              </div>
            </aside>

            <main className="hud-main">
              <div className="hud-calibration" aria-hidden="true">
                <div className="hud-calib-ticks">
                  <span>01</span>
                  <span className="hud-calib-sub">01A</span>
                  <span>02</span>
                  <span className="hud-calib-sub">02A</span>
                  <span>03</span>
                  <span className="hud-calib-sub hud-calib-wide">03A</span>
                  <span className="hud-calib-wide">04</span>
                  <span className="hud-calib-sub hud-calib-wide">04A</span>
                  <span className="hud-calib-wide">05</span>
                </div>
                <div className="hud-calib-meta">
                  <span>HTTPS://WEBFORTUNE.APP</span>
                  <span className="hud-calib-wide">CONTROL SYSTEM ONLY</span>
                  <span className="hud-calib-wide">BROADCAST TERMINAL</span>
                </div>
                <div className="hud-calib-dots">
                  <i />
                  <i />
                  <i />
                </div>
              </div>

              <section id="terminal" className="terminal min-w-0 max-w-full" aria-label="Fortune terminal">
                <div className="terminal-bar">
                  <div className="window-dots" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                  </div>
                  <span className="terminal-title" title="https://webfortune.app">
                    <span className="faded">https://</span>webfortune
                    <span className="faded">.app</span>
                  </span>
                  <div className="cow-field">
                    <label data-slot="label" htmlFor="cow-style" id="cow-label">
                      Cow
                    </label>
                    <div className="select-wrap">
                      <select data-slot="select" id="cow-style" disabled defaultValue="default">
                        <option value="default">default</option>
                      </select>
                      <span data-slot="select-icon" aria-hidden="true">
                        <ChevronDown />
                      </span>
                    </div>
                  </div>
                  <span id="terminal-label" className="terminal-label">
                    ~ / pasture
                  </span>
                </div>
                <div className="terminal-body">
                  <p className="command" aria-hidden="true">
                    <span>❯</span> <span id="command">fortune | cowsay</span>
                    <span className="cursor">▍</span>
                  </p>
                  <div
                    id="fortune-stage"
                    className="fortune-stage min-w-0 overflow-hidden"
                    aria-busy="true"
                  >
                    <pre id="cow" className="max-w-full" aria-hidden="true"></pre>
                    <p id="fortune-text" className="sr-only" aria-live="polite"></p>
                  </div>
                  <div className="terminal-bottom">
                    <span>
                      <span className="status-dot" aria-hidden="true" />
                      <span id="status" role="status">
                        Waking up the cow…
                      </span>
                    </span>
                    <span id="encoding" className="encoding">
                      UTF-8 · 100% grass-fed
                    </span>
                  </div>
                </div>
              </section>

              <HudTrapezoidBar />

              <div className="hud-controls-row">
                <div className="hud-mobile-chips" aria-hidden="true">
                  <span id="hud-chip-lang">LANG: EN</span>
                  <span id="hud-chip-topic">TOPIC: ALL</span>
                  <span id="hud-chip-len">LEN: ANY</span>
                  <span id="hud-chip-think">THINK: OFF</span>
                  <span id="hud-chip-daily">DAILY: OFF</span>
                </div>
                <div className="controls">
                  <button
                    type="button"
                    id="more-options"
                    className="more-options"
                    aria-expanded="false"
                    aria-controls="fortune-options"
                  >
                    <span className="more-options-rule" aria-hidden="true" />
                    <span className="more-options-label">
                      <span className="more-options-chevron" aria-hidden="true">
                        <ChevronDown />
                      </span>
                      <span id="more-options-label">More Options</span>
                      <span className="more-options-chevron" aria-hidden="true">
                        <ChevronDown />
                      </span>
                    </span>
                    <span className="more-options-rule" aria-hidden="true" />
                  </button>
                  <div id="fortune-options" className="fortune-options" hidden>
                    <div className="locale-field">
                      <label data-slot="label" htmlFor="locale" id="locale-label">
                        Language
                      </label>
                      <div className="select-wrap">
                        <select data-slot="select" id="locale" disabled />
                        <span data-slot="select-icon" aria-hidden="true">
                          <ChevronDown />
                        </span>
                      </div>
                    </div>
                    <div className="length-field">
                      <label data-slot="label" htmlFor="length" id="length-label">
                        Length
                      </label>
                      <div className="select-wrap">
                        <select data-slot="select" id="length" disabled defaultValue="">
                          <option value="">Any</option>
                          <option value="short">Short</option>
                          <option value="long">Long</option>
                        </select>
                        <span data-slot="select-icon" aria-hidden="true">
                          <ChevronDown />
                        </span>
                      </div>
                    </div>
                    <div className="category-field">
                      <label data-slot="label" htmlFor="category" id="category-label">
                        A little about
                      </label>
                      <div className="select-wrap">
                        <select data-slot="select" id="category" disabled />
                        <span data-slot="select-icon" aria-hidden="true">
                          <ChevronDown />
                        </span>
                      </div>
                    </div>
                    <div className="switch-fields">
                      <div className="daily-field">
                        <label data-slot="label" id="daily-label" htmlFor="daily">
                          Fortune of the day
                        </label>
                        <button
                          data-slot="switch"
                          id="daily"
                          type="button"
                          role="switch"
                          aria-checked="false"
                          aria-labelledby="daily-label"
                        >
                          <span data-slot="switch-thumb" />
                        </button>
                      </div>
                      <div className="think-field">
                        <label data-slot="label" id="think-label" htmlFor="think">
                          Thought bubble
                        </label>
                        <button
                          data-slot="switch"
                          id="think"
                          type="button"
                          role="switch"
                          aria-checked="false"
                          aria-labelledby="think-label"
                        >
                          <span data-slot="switch-thumb" />
                        </button>
                      </div>
                    </div>
                  </div>
                  <div className="actions flex">
                    <button
                      data-slot="button"
                      data-variant="outline"
                      id="copy"
                      className="copy-button"
                      type="button"
                      aria-label="Copy"
                      title="Copy"
                      disabled
                    >
                      <span data-slot="icon" aria-hidden="true">
                        <Copy />
                      </span>
                      <span id="copy-label">Copy</span>
                    </button>
                    <button
                      data-slot="button"
                      data-variant="outline"
                      id="share"
                      className="share-button"
                      type="button"
                      aria-label="Share"
                      title="Share"
                      hidden
                      disabled
                    >
                      <span data-slot="icon" aria-hidden="true">
                        <Share />
                      </span>
                      <span id="share-label">Share</span>
                    </button>
                    <button
                      data-slot="button"
                      data-variant="outline"
                      id="screenshot"
                      className="screenshot-button"
                      type="button"
                      aria-label="Copy screenshot"
                      title="Copy screenshot"
                      disabled
                    >
                      <span data-slot="icon" aria-hidden="true">
                        <ImageIcon />
                      </span>
                      <span id="screenshot-label">Copy screenshot</span>
                    </button>
                    <button
                      data-slot="button"
                      data-variant="default"
                      id="refresh"
                      className="refresh-button"
                      type="button"
                      aria-label="Another fortune"
                      title="Another fortune"
                    >
                      <span data-slot="icon" aria-hidden="true">
                        <RefreshCw className="refresh-icon-random" />
                        <Calendar className="refresh-icon-daily" />
                      </span>
                      <span id="refresh-label">Another fortune</span>
                    </button>
                  </div>
                </div>
                <div className="hud-matrix-glyph" aria-hidden="true">
                  <HudMatrixGlyph />
                </div>
              </div>

              <p data-slot="alert" id="error" className="error" role="alert" hidden></p>
              <p className="hint">
                <span id="hint-first">Good things come to those who</span>{" "}
                <kbd data-slot="kbd">moo</kbd>.
                <span className="keyboard-hint">
                  {" "}
                  <span id="hint-second">Press</span> <kbd data-slot="kbd">Space</kbd>{" "}
                  <span id="hint-third">for another.</span>
                </span>
              </p>
            </main>

            <div className="hud-vertical-rail" aria-hidden="true">
              <span>SMALL WORDS // BIG PASTURE // PRESS SPACE FOR ANOTHER</span>
            </div>

            <footer className="hud-footer">
              <div className="footer-info">
                <a
                  className="source-link"
                  href="https://github.com/rodrinac/webfortune"
                  target="_blank"
                  rel="noreferrer"
                >
                  <span id="source-label">View source</span>
                  <ExternalLink aria-hidden="true" data-lucide="external-link" />
                </a>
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
                  hidden
                >
                  Analytics
                </button>
                <span id="footer-label" className="footer-label">
                  A small corner of the internet, just for you.
                </span>
              </div>
              <span className="palette" aria-label="OLED Acid Lime theme">
                <i />
                <i />
                <i />
                <span>OLED // ACID LIME</span>
              </span>
              <div className="hud-footer-glyph" aria-hidden="true">
                <HudMatrixGlyph />
              </div>
            </footer>
          </div>
        </div>
      </div>
    </>
  );
}
