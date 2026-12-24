import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CSP_HASH_MANIFEST_FILENAME,
  collectHtmlScriptHashes,
  extractInlineScripts,
  hashScriptBody,
  readCspHashManifest,
  verifyHtmlScriptHashes,
  withScriptHashes,
  writeCspHashManifest,
} from "../scripts/csp-hashes.mjs";
import { readHtmlSecurityHeaders } from "../scripts/preview-server.mjs";

const SAMPLE_BASE_POLICY = readHtmlSecurityHeaders()["content-security-policy"];

test("extractInlineScripts captures executable inline scripts and ignores external/data scripts", () => {
  const html = [
    '<script src="/_next/static/chunk.js"></script>',
    '<script type="application/json">{"ignored":true}</script>',
    '<script type="application/ld+json">{"ignored":true}</script>',
    '<script id="_R_">globalThis.a=1;</script>',
    "<script>self.__next_f.push([0])</script>",
    '<script type="module">export const x = 2;</script>',
    "<script></script>",
  ].join("\n");

  assert.deepEqual(extractInlineScripts(html), [
    "globalThis.a=1;",
    "self.__next_f.push([0])",
    "export const x = 2;",
  ]);
});

test("hashScriptBody returns a quoted SHA-256 CSP token", () => {
  const body = "(self.__next_f=self.__next_f||[]).push([0])";
  const expected = `'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`;
  assert.equal(hashScriptBody(body), expected);
});

test("withScriptHashes injects hashes after 'self' and rejects unsafe directives", () => {
  const h1 = hashScriptBody("a()");
  const h2 = hashScriptBody("b()");
  const merged = withScriptHashes(SAMPLE_BASE_POLICY, [h1, h2]);
  const scriptSrc = merged
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("script-src "));

  assert.equal(
    scriptSrc,
    `script-src 'self' ${h1} ${h2} https://www.googletagmanager.com`,
  );
  assert.doesNotMatch(scriptSrc, /'unsafe-inline'/);
  assert.doesNotMatch(scriptSrc, /'unsafe-eval'/);

  assert.throws(
    () =>
      withScriptHashes(
        "default-src 'self'; script-src 'self' 'unsafe-inline'",
        [h1],
      ),
    /unsafe-inline/,
  );
  assert.throws(
    () =>
      withScriptHashes(
        "default-src 'self'; script-src 'self' 'unsafe-eval'",
        [h1],
      ),
    /unsafe-eval/,
  );
});

test("writeCspHashManifest and verifyHtmlScriptHashes catch injected and stale hashes", () => {
  const dir = mkdtempSync(join(tmpdir(), "webfortune-csp-hashes-"));
  try {
    mkdirSync(join(dir, "animated"), { recursive: true });
    writeFileSync(
      join(dir, "index.html"),
      "<!doctype html><script>self.__next_f.push([0])</script>",
    );
    writeFileSync(
      join(dir, "animated", "index.html"),
      "<!doctype html><script>self.__next_f.push([1])</script>",
    );

    const { hashes } = writeCspHashManifest(dir);
    assert.equal(hashes.length, 2);

    const verified = verifyHtmlScriptHashes({
      outDir: dir,
      basePolicy: SAMPLE_BASE_POLICY,
      hashes: readCspHashManifest(dir),
      requiredFiles: ["index.html", "animated/index.html"],
    });
    assert.equal(verified.fileCount, 2);
    assert.equal(verified.hashCount, 2);

    // Injecting an unhashed inline script must fail verification.
    writeFileSync(
      join(dir, "index.html"),
      "<!doctype html><script>self.__next_f.push([0])</script><script>alert(1)</script>",
    );
    assert.throws(
      () =>
        verifyHtmlScriptHashes({
          outDir: dir,
          basePolicy: SAMPLE_BASE_POLICY,
          hashes,
        }),
      /not allowed by CSP script-src/,
    );

    // Removing a script leaves a stale hash, which must also fail verification.
    writeFileSync(
      join(dir, "index.html"),
      "<!doctype html><script>self.__next_f.push([0])</script>",
    );
    const extraHash = hashScriptBody("unused()");
    assert.throws(
      () =>
        verifyHtmlScriptHashes({
          outDir: dir,
          basePolicy: SAMPLE_BASE_POLICY,
          hashes: [...hashes, extraHash],
        }),
      /Stale CSP script hash/,
    );

    // Non-hash token in the manifest must be rejected.
    writeFileSync(
      join(dir, CSP_HASH_MANIFEST_FILENAME),
      JSON.stringify({ version: 1, hashes: ["'unsafe-inline'"] }),
    );
    assert.throws(() => readCspHashManifest(dir), /Invalid CSP script hash/);

    // Sanity check collectHtmlScriptHashes output shape.
    const collected = collectHtmlScriptHashes(dir);
    assert.equal(collected.hashes.length, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("readHtmlSecurityHeaders merges csp-script-hashes.json when present and fails closed when absent", () => {
  const dir = mkdtempSync(join(tmpdir(), "webfortune-preview-csp-"));
  try {
    const withoutManifest = readHtmlSecurityHeaders(dir)["content-security-policy"];
    assert.doesNotMatch(withoutManifest, /'unsafe-inline'/);
    assert.doesNotMatch(withoutManifest, /'sha256-/);

    writeFileSync(
      join(dir, "index.html"),
      "<!doctype html><script>self.__next_f.push([0])</script>",
    );
    const { hashes } = writeCspHashManifest(dir);
    const withManifest = readHtmlSecurityHeaders(dir)["content-security-policy"];
    assert.doesNotMatch(withManifest, /'unsafe-inline'/);
    assert.ok(withManifest.includes(hashes[0]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
