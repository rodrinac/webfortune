export function HudCornerBrackets() {
  return (
    <div className="hud-brackets" aria-hidden="true">
      <svg className="hud-bracket hud-bracket-tl" viewBox="0 0 24 24" fill="none">
        <path d="M1 16V1H16" stroke="currentColor" strokeWidth="1" />
      </svg>
      <svg className="hud-bracket hud-bracket-tr" viewBox="0 0 24 24" fill="none">
        <path d="M8 1H23V16" stroke="currentColor" strokeWidth="1" />
      </svg>
      <svg className="hud-bracket hud-bracket-bl" viewBox="0 0 24 24" fill="none">
        <path d="M1 8V23H16" stroke="currentColor" strokeWidth="1" />
      </svg>
      <svg className="hud-bracket hud-bracket-br" viewBox="0 0 24 24" fill="none">
        <path d="M8 23H23V8" stroke="currentColor" strokeWidth="1" />
      </svg>
    </div>
  );
}

export function HudOrbitalRadar() {
  return (
    <svg
      className="hud-orbital-svg"
      viewBox="0 0 220 200"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="110" cy="100" r="76" stroke="currentColor" strokeWidth="1.2" />
      <circle cx="110" cy="100" r="54" stroke="currentColor" strokeWidth="1.1" />
      <circle cx="110" cy="100" r="32" stroke="currentColor" strokeWidth="1" />
      <circle cx="110" cy="36" r="2.6" fill="currentColor" />
      <circle cx="176" cy="96" r="2.6" fill="currentColor" />
      <circle cx="62" cy="124" r="2.6" fill="currentColor" />
      {/* Center hollow crosshair */}
      <path
        d="M107 88H113V97H122V103H113V112H107V103H98V97H107Z"
        stroke="currentColor"
        strokeWidth="1.2"
      />
      {/* Corner hollow crosshairs */}
      <path
        d="M27 20H33V29H42V35H33V44H27V35H18V29H27Z"
        stroke="currentColor"
        strokeWidth="1.2"
      />
      <path
        d="M187 20H193V29H202V35H193V44H187V35H178V29H187Z"
        stroke="currentColor"
        strokeWidth="1.2"
      />
      <path
        d="M27 156H33V165H42V171H33V180H27V171H18V165H27Z"
        stroke="currentColor"
        strokeWidth="1.2"
      />
      <path
        d="M187 156H193V165H202V171H193V180H187V171H178V165H187Z"
        stroke="currentColor"
        strokeWidth="1.2"
      />
    </svg>
  );
}

export function HudRulerGauge() {
  return (
    <div className="hud-ruler-row" aria-hidden="true">
      <svg className="hud-axis-symbol" viewBox="0 0 24 62" fill="none">
        <line x1="12" y1="2" x2="12" y2="20" stroke="currentColor" strokeWidth="1.4" />
        <circle cx="12" cy="31" r="6" stroke="currentColor" strokeWidth="1.4" />
        <line x1="12" y1="42" x2="12" y2="60" stroke="currentColor" strokeWidth="1.4" />
        <line x1="4" y1="20" x2="20" y2="20" stroke="currentColor" strokeWidth="1" />
        <line x1="4" y1="42" x2="20" y2="42" stroke="currentColor" strokeWidth="1" />
      </svg>
      <svg className="hud-ruler-svg" viewBox="0 0 156 36" fill="none">
        <rect
          x="1"
          y="4"
          width="154"
          height="28"
          rx="14"
          stroke="currentColor"
          strokeWidth="1"
          strokeOpacity="0.8"
        />
        <line x1="8" y1="18" x2="148" y2="18" stroke="currentColor" strokeWidth="1" />
        <path
          d="M18 11V25M26 14V22M34 11V25M42 14V22M50 11V25M58 14V22M66 11V25M74 14V22M82 11V25M90 14V22M98 11V25M106 14V22M114 11V25M122 14V22M130 11V25M138 14V22"
          stroke="currentColor"
          strokeWidth="1"
        />
        <path
          d="M22 18V22M30 18V21M38 18V22M46 18V21M54 18V22M62 18V21M70 18V22M78 18V21M86 18V22M94 18V21M102 18V22M110 18V21M118 18V22M126 18V21M134 18V22"
          stroke="currentColor"
          strokeWidth="0.7"
          strokeOpacity="0.65"
        />
      </svg>
    </div>
  );
}

export function HudWireframeGlobe() {
  return (
    <svg
      className="hud-globe-svg"
      viewBox="0 0 110 110"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="55" cy="55" r="46" stroke="currentColor" strokeWidth="1.2" />
      <ellipse cx="55" cy="55" rx="46" ry="18" stroke="currentColor" strokeWidth="0.9" />
      <ellipse cx="55" cy="55" rx="46" ry="34" stroke="currentColor" strokeWidth="0.8" />
      <ellipse cx="55" cy="55" rx="18" ry="46" stroke="currentColor" strokeWidth="0.9" />
      <ellipse cx="55" cy="55" rx="34" ry="46" stroke="currentColor" strokeWidth="0.8" />
      <line x1="9" y1="55" x2="101" y2="55" stroke="currentColor" strokeWidth="0.9" />
      <line x1="55" y1="9" x2="55" y2="101" stroke="currentColor" strokeWidth="0.9" />
    </svg>
  );
}

export function HudTelemetryVectors() {
  return (
    <svg
      className="hud-vectors-svg"
      viewBox="0 0 110 250"
      fill="none"
      aria-hidden="true"
    >
      {/* Dotted diagonal trajectories */}
      <line
        x1="14"
        y1="26"
        x2="14"
        y2="160"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeDasharray="2 5"
      />
      <path d="M14 14L19 24H9L14 14Z" fill="currentColor" />
      <line
        x1="44"
        y1="14"
        x2="44"
        y2="210"
        stroke="currentColor"
        strokeWidth="1"
        strokeDasharray="2 4"
        strokeOpacity="0.85"
      />
      <line
        x1="78"
        y1="42"
        x2="78"
        y2="178"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeDasharray="2 4"
      />
      <line
        x1="96"
        y1="88"
        x2="96"
        y2="206"
        stroke="currentColor"
        strokeWidth="1"
        strokeDasharray="2 5"
        strokeOpacity="0.7"
      />
      <path
        d="M14 96L54 56L106 8"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeDasharray="2 4"
      />
      <path
        d="M28 190L88 128"
        stroke="currentColor"
        strokeWidth="0.9"
        strokeDasharray="2 4"
        strokeOpacity="0.7"
      />
      <path
        d="M8 164L62 222H106"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeDasharray="2 4"
      />
      {/* Square, diamond, and circle telemetry nodes */}
      <rect x="40" y="66" width="8" height="8" transform="rotate(45 44 70)" stroke="currentColor" strokeWidth="1.1" fill="#050507" />
      <rect x="92" y="136" width="7" height="7" stroke="currentColor" strokeWidth="1.1" fill="#050507" />
      <rect x="24" y="128" width="5" height="5" fill="currentColor" />
      <circle cx="78" cy="178" r="2.5" fill="currentColor" />
      <circle cx="44" cy="212" r="2.5" fill="currentColor" />
      <path d="M84 188L92 180V196L84 188Z" fill="currentColor" />
    </svg>
  );
}

export function HudWaveContour() {
  return (
    <svg
      className="hud-wave-svg"
      viewBox="0 0 130 34"
      fill="none"
      aria-hidden="true"
    >
      <path d="M2 24C18 24 28 8 44 14C60 20 68 4 86 14C104 24 114 22 128 24" stroke="currentColor" strokeWidth="0.9" strokeOpacity="0.9" />
      <path d="M2 26C20 24 32 12 48 16C64 20 72 8 90 16C106 24 116 24 128 26" stroke="currentColor" strokeWidth="0.8" strokeOpacity="0.7" />
      <path d="M2 28C22 26 36 16 52 19C68 22 76 13 94 19C110 25 118 26 128 28" stroke="currentColor" strokeWidth="0.75" strokeOpacity="0.55" />
      <path d="M2 30C24 28 40 20 56 22C72 24 80 18 98 22C112 26 120 28 128 30" stroke="currentColor" strokeWidth="0.7" strokeOpacity="0.4" />
    </svg>
  );
}

export function HudTrapezoidBar() {
  return (
    <div className="hud-trapezoids" aria-hidden="true">
      <svg className="hud-trapezoid-svg" viewBox="0 0 800 22" fill="none" preserveAspectRatio="none">
        <line x1="0" y1="6" x2="260" y2="6" stroke="currentColor" strokeWidth="1" strokeOpacity="0.65" />
        <polygon points="180,6 376,6 360,18 196,18" fill="currentColor" />
        <line x1="376" y1="12" x2="462" y2="12" stroke="currentColor" strokeWidth="1" strokeOpacity="0.75" />
        <rect x="462" y="8" width="8" height="8" stroke="currentColor" strokeWidth="1.2" fill="#050507" />
        <polygon points="502,6 704,6 688,18 518,18" fill="currentColor" />
        <line x1="704" y1="6" x2="800" y2="6" stroke="currentColor" strokeWidth="1" strokeOpacity="0.65" />
        <circle cx="426" cy="12" r="2.2" fill="currentColor" />
      </svg>
      <span className="hud-double-chevron">»</span>
    </div>
  );
}

export function HudMatrixGlyph() {
  return (
    <svg
      className="hud-matrix-svg"
      viewBox="0 0 112 46"
      fill="none"
      aria-hidden="true"
    >
      {/* Stylized dot-matrix glyph */}
      <g fill="currentColor">
        <circle cx="6" cy="12" r="2" />
        <circle cx="14" cy="12" r="2" />
        <circle cx="22" cy="12" r="2" />
        <circle cx="38" cy="12" r="2" />
        <circle cx="46" cy="12" r="2" />
        <circle cx="6" cy="20" r="2" />
        <circle cx="14" cy="20" r="2" />
        <circle cx="30" cy="20" r="2" />
        <circle cx="46" cy="20" r="2" />
        <circle cx="14" cy="28" r="2" />
        <circle cx="22" cy="28" r="2" />
        <circle cx="38" cy="28" r="2" />
        <circle cx="14" cy="36" r="2" />
        <circle cx="22" cy="36" r="2" />
        <circle cx="30" cy="36" r="2" />
        <circle cx="38" cy="36" r="2" />
        <circle cx="46" cy="36" r="2" />
      </g>
      {/* Rounded viewfinder bracket icon */}
      <path d="M78 6H72C68.7 6 66 8.7 66 12V34C66 37.3 68.7 40 72 40H78" stroke="currentColor" strokeWidth="1.6" />
      <path d="M94 6H100C103.3 6 106 8.7 106 12V34C106 37.3 103.3 40 100 40H94" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}
