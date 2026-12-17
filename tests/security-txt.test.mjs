import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { startPreviewServer } from "../scripts/preview-server.mjs";
import {
  ADVISORY_URL,
  assertLiveSecurityTxt,
  assertWorkflowIncludesHiddenFiles,
  CANONICAL_URL,
  parseAndValidateSecurityTxt,
  POLICY_URL,
} from "../scripts/security-txt.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

function validateBuiltSecurityTxt(outDir, options) {
  const builtPath = join(outDir, ".well-known/security.txt");
  assert.ok(
    existsSync(builtPath),
    `Missing ${builtPath} from production build output`,
  );
  const content = readFileSync(builtPath, "utf8");
  return {
    content,
    fields: parseAndValidateSecurityTxt(content, options),
  };
}

test("RFC 9116 validator fails when security.txt is missing or Expires is in the past", () => {
  const emptyDir = mkdtempSync(join(tmpdir(), "webfortune-security-empty-"));
  try {
    assert.throws(
      () => validateBuiltSecurityTxt(emptyDir),
      /Missing .*\.well-known\/security\.txt/,
    );

    const wellKnownDir = join(emptyDir, ".well-known");
    mkdirSync(wellKnownDir, { recursive: true });
    writeFileSync(
      join(wellKnownDir, "security.txt"),
      [
        `Contact: ${ADVISORY_URL}`,
        "Expires: 2020-01-01T00:00:00.000Z",
        "",
      ].join("\n"),
    );

    assert.throws(
      () =>
        validateBuiltSecurityTxt(emptyDir, {
          now: Date.parse("2026-11-27T00:00:00.000Z"),
        }),
      /Expires date .* is in the past/,
    );

    assert.throws(
      () =>
        parseAndValidateSecurityTxt(
          [
            `Contact: ${ADVISORY_URL}`,
            "Expires: 2029-01-01T00:00:00.000Z",
            "",
          ].join("\n"),
          { now: Date.parse("2026-11-27T00:00:00.000Z") },
        ),
      /more than one year ahead/,
    );
  } finally {
    rmSync(emptyDir, { recursive: true, force: true });
  }
});

test("SECURITY.md documents scope, supported version, private reporting, and expectations", () => {
  const securityMd = readFileSync(join(root, "SECURITY.md"), "utf8");
  assert.match(securityMd, /api\.webfortune\.app/);
  assert.match(securityMd, /webfortune\.app/);
  assert.match(securityMd, /\.github\/workflows\//);
  assert.match(securityMd, /vX\.Y\.Z/);
  assert.ok(
    securityMd.includes(ADVISORY_URL),
    "SECURITY.md must link to GitHub private vulnerability reporting",
  );
  assert.match(securityMd, /Report a vulnerability/);
  assert.match(securityMd, /72 hours/i);
  assert.match(securityMd, /do \*\*not\*\* open a public GitHub issue/i);
});

function listDotEntries(dir, prefix = "") {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.name.startsWith(".")) {
      found.push(rel);
    }
    if (entry.isDirectory()) {
      found.push(...listDotEntries(join(dir, entry.name), rel));
    }
  }
  return found.sort();
}

test("deploy workflows enable include-hidden-files for Pages uploads", () => {
  for (const relPath of [
    ".github/workflows/deploy.yml",
    ".github/workflows/deploy-manual.yml",
  ]) {
    const source = readFileSync(join(root, relPath), "utf8");
    assertWorkflowIncludesHiddenFiles(source, relPath);
  }

  assert.throws(
    () =>
      assertWorkflowIncludesHiddenFiles(
        `steps:\n  - uses: actions/upload-pages-artifact@fc324d3547104276b827a68afc52ff2a11cc49c9 # v5.0.0\n    with:\n      path: dist\n`,
        "missing.yml",
      ),
    /missing include-hidden-files: true/,
  );

  assert.throws(
    () =>
      assertWorkflowIncludesHiddenFiles(
        `steps:\n  - uses: actions/upload-pages-artifact@fc324d3547104276b827a68afc52ff2a11cc49c9 # v5.0.0\n    with:\n      path: dist\n      include-hidden-files: false\n`,
        "false.yml",
      ),
    /must set include-hidden-files: true/,
  );
});

test("assertLiveSecurityTxt validates status, content-type, body, and expiry", async () => {
  const source = readFileSync(
    join(root, "web/public/.well-known/security.txt"),
    "utf8",
  );
  await assertLiveSecurityTxt("https://webfortune.app", {
    fetchImpl: async () =>
      new Response(source, {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" },
      }),
    expectedBody: source,
  });

  await assert.rejects(
    () =>
      assertLiveSecurityTxt("https://webfortune.app", {
        fetchImpl: async () =>
          new Response("Not found", {
            status: 404,
            headers: { "content-type": "text/html; charset=utf-8" },
          }),
      }),
    /200/,
  );

  await assert.rejects(
    () =>
      assertLiveSecurityTxt("https://webfortune.app", {
        fetchImpl: async () =>
          new Response(source, {
            status: 200,
            headers: { "content-type": "text/html; charset=utf-8" },
          }),
      }),
    /content-type/,
  );

  const expired = source.replace(
    /^Expires: .*$/m,
    "Expires: 2020-01-01T00:00:00.000Z",
  );
  await assert.rejects(
    () =>
      assertLiveSecurityTxt("https://webfortune.app", {
        fetchImpl: async () =>
          new Response(expired, {
            status: 200,
            headers: { "content-type": "text/plain" },
          }),
      }),
    /in the past/,
  );
});

test("the production build ships /.well-known/security.txt and serves it as 200 text/plain", async () => {
  const outDir = join(root, "build/security-txt-dist");
  execFileSync(
    process.execPath,
    [
      "scripts/build-web.mjs",
      "--outDir",
      "build/security-txt-dist",
    ],
    {
      cwd: root,
      env: {
        ...process.env,
        VITE_API_URL: "https://api.webfortune.app",
      },
      stdio: "pipe",
    },
  );

  assert.deepEqual(
    listDotEntries(outDir),
    [".well-known"],
    "only .well-known should be published as a dot-entry in dist",
  );

  const source = readFileSync(
    join(root, "web/public/.well-known/security.txt"),
    "utf8",
  );
  const { content, fields } = validateBuiltSecurityTxt(outDir);
  assert.equal(content, source);
  assert.deepEqual(fields.get("contact"), [ADVISORY_URL]);
  assert.deepEqual(fields.get("policy"), [POLICY_URL]);
  assert.deepEqual(fields.get("canonical"), [CANONICAL_URL]);
  assert.deepEqual(fields.get("preferred-languages"), ["en"]);

  const server = await startPreviewServer({ outDir, host: "127.0.0.1", port: 0 });
  try {
    await assertLiveSecurityTxt(server.url, { expectedBody: source });
  } finally {
    await server.close();
  }
});
