import { createHash } from "node:crypto";
import {
  existsSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { join, relative, sep } from "node:path";

export const CSP_HASH_MANIFEST_FILENAME = "csp-script-hashes.json";
export const SHA256_TOKEN_RE = /^'sha256-[A-Za-z0-9+/]{43}='$/;
export const MAX_SCRIPT_HASHES = 64;

const EXECUTABLE_SCRIPT_TYPES = new Set([
  "",
  "text/javascript",
  "application/javascript",
  "module",
  "text/ecmascript",
  "application/ecmascript",
]);

function walkHtmlFiles(dir, baseDir = dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkHtmlFiles(full, baseDir));
    } else if (entry.name.endsWith(".html")) {
      const rel = relative(baseDir, full).split(sep).join("/");
      results.push({ full, rel });
    }
  }
  return results.sort((a, b) => a.rel.localeCompare(b.rel));
}

export function extractInlineScripts(html) {
  const bodies = [];
  const pattern = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match;
  while ((match = pattern.exec(html)) !== null) {
    const attrs = match[1] || "";
    const body = match[2] || "";
    if (/\bsrc\s*=/i.test(attrs)) continue;
    const typeMatch = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(
      attrs,
    );
    const rawType = typeMatch
      ? typeMatch[1] ?? typeMatch[2] ?? typeMatch[3] ?? ""
      : "";
    const scriptType = rawType.split(";")[0].trim().toLowerCase();
    if (!EXECUTABLE_SCRIPT_TYPES.has(scriptType)) continue;
    if (body.length === 0) continue;
    bodies.push(body);
  }
  return bodies;
}

export function hashScriptBody(body) {
  const digest = createHash("sha256").update(body, "utf8").digest("base64");
  return `'sha256-${digest}'`;
}

export function collectHtmlScriptHashes(outDir) {
  const entries = walkHtmlFiles(outDir);
  const files = {};
  const unique = new Set();
  for (const { full, rel } of entries) {
    const html = readFileSync(full, "utf8");
    const fileHashes = extractInlineScripts(html).map(hashScriptBody);
    files[rel] = fileHashes;
    for (const hash of fileHashes) {
      unique.add(hash);
    }
  }
  return {
    hashes: [...unique].sort(),
    files,
  };
}

export function validateScriptHashes(hashes) {
  if (!Array.isArray(hashes)) {
    throw new Error("CSP script hashes must be an array.");
  }
  if (hashes.length < 1 || hashes.length > MAX_SCRIPT_HASHES) {
    throw new Error(
      `CSP script hashes count must be between 1 and ${MAX_SCRIPT_HASHES}, got ${hashes.length}.`,
    );
  }
  const seen = new Set();
  const normalized = [];
  for (const token of hashes) {
    if (typeof token !== "string" || !SHA256_TOKEN_RE.test(token)) {
      throw new Error(`Invalid CSP script hash token: ${String(token)}`);
    }
    if (seen.has(token)) {
      throw new Error(`Duplicate CSP script hash token: ${token}`);
    }
    seen.add(token);
    normalized.push(token);
  }
  return normalized;
}

export function writeCspHashManifest(outDir) {
  const { hashes, files } = collectHtmlScriptHashes(outDir);
  const validated = validateScriptHashes(hashes);
  const manifestPath = join(outDir, CSP_HASH_MANIFEST_FILENAME);
  writeFileSync(
    manifestPath,
    `${JSON.stringify({ version: 1, hashes: validated }, null, 2)}\n`,
    "utf8",
  );
  return { manifestPath, hashes: validated, files };
}

export function readCspHashManifest(outDir) {
  const manifestPath = join(outDir, CSP_HASH_MANIFEST_FILENAME);
  const raw = readFileSync(manifestPath, "utf8");
  const data = JSON.parse(raw);
  if (!data || data.version !== 1) {
    throw new Error(
      `Unsupported CSP hash manifest version in ${manifestPath}: ${String(data?.version)}`,
    );
  }
  return validateScriptHashes(data.hashes);
}

export function withScriptHashes(basePolicy, hashes = []) {
  if (typeof basePolicy !== "string" || basePolicy.trim().length === 0) {
    throw new Error("Base content-security-policy is required.");
  }
  const directives = basePolicy
    .split(";")
    .map((part) => part.trim())
    .filter(Boolean);
  const scriptIndex = directives.findIndex(
    (part) => part.split(/\s+/)[0] === "script-src",
  );
  if (scriptIndex === -1) {
    throw new Error("Base content-security-policy is missing script-src.");
  }
  const tokens = directives[scriptIndex].split(/\s+/);
  if (tokens.includes("'unsafe-inline'")) {
    throw new Error("script-src must not contain 'unsafe-inline'.");
  }
  if (tokens.includes("'unsafe-eval'")) {
    throw new Error("script-src must not contain 'unsafe-eval'.");
  }

  if (hashes.length > 0) {
    const validated = validateScriptHashes(hashes);
    const existing = new Set(tokens);
    const toInsert = validated.filter((token) => !existing.has(token));
    const selfIndex = tokens.indexOf("'self'");
    const insertAt = selfIndex === -1 ? 1 : selfIndex + 1;
    tokens.splice(insertAt, 0, ...toInsert);
    directives[scriptIndex] = tokens.join(" ");
  }

  return directives.join("; ");
}

export function verifyHtmlScriptHashes({
  outDir,
  basePolicy,
  hashes,
  requiredFiles = [],
}) {
  const policy = withScriptHashes(basePolicy, hashes);
  const scriptDirective = policy
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.split(/\s+/)[0] === "script-src");
  const allowed = new Set(
    (scriptDirective || "")
      .split(/\s+/)
      .filter((token) => SHA256_TOKEN_RE.test(token)),
  );

  const { files } = collectHtmlScriptHashes(outDir);
  const fileNames = Object.keys(files);
  if (fileNames.length === 0) {
    throw new Error(`No HTML files found in ${outDir}.`);
  }
  for (const required of requiredFiles) {
    if (!existsSync(join(outDir, required))) {
      throw new Error(`Required HTML file missing from ${outDir}: ${required}`);
    }
  }

  const used = new Set();
  for (const rel of fileNames) {
    for (const hash of files[rel]) {
      used.add(hash);
      if (!allowed.has(hash)) {
        throw new Error(
          `Inline script in ${rel} is not allowed by CSP script-src: ${hash}`,
        );
      }
    }
  }

  for (const hash of allowed) {
    if (!used.has(hash)) {
      throw new Error(
        `Stale CSP script hash not present in any HTML file in ${outDir}: ${hash}`,
      );
    }
  }

  return {
    fileCount: fileNames.length,
    hashCount: allowed.size,
    policy,
  };
}
