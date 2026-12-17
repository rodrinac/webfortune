import assert from "node:assert/strict";

export const ADVISORY_URL =
  "https://github.com/rodrinac/webfortune/security/advisories/new";
export const POLICY_URL =
  "https://github.com/rodrinac/webfortune/blob/main/SECURITY.md";
export const CANONICAL_URL = "https://webfortune.app/.well-known/security.txt";

const ONE_YEAR_MS = 365 * 24 * 60 * 60 * 1000;
const RFC3339_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * Parse and validate an RFC 9116 security.txt document, including an
 * unexpired Expires timestamp within one year of `now`.
 */
export function parseAndValidateSecurityTxt(text, { now = Date.now() } = {}) {
  assert.equal(typeof text, "string", "security.txt must be a string");
  assert.ok(text.endsWith("\n"), "security.txt must end with a newline");

  const fields = new Map();
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (line === "" || line.startsWith("#")) continue;
    const match = line.match(/^([A-Za-z][A-Za-z0-9-]*):[ \t]+(\S.*)$/);
    assert.ok(match, `Invalid RFC 9116 line ${index + 1}: ${line}`);
    const [, rawName, rawValue] = match;
    const name = rawName.toLowerCase();
    const value = rawValue.trim();
    const list = fields.get(name) ?? [];
    list.push(value);
    fields.set(name, list);
  }

  const contacts = fields.get("contact") ?? [];
  assert.ok(contacts.length > 0, "security.txt is missing required Contact");
  for (const contact of contacts) {
    assert.match(
      contact,
      /^(https:\/\/|mailto:|tel:)/,
      `Contact must use https://, mailto:, or tel: (${contact})`,
    );
  }

  const expiresList = fields.get("expires") ?? [];
  assert.equal(
    expiresList.length,
    1,
    "security.txt must contain exactly one Expires field",
  );
  const expiresRaw = expiresList[0];
  assert.match(
    expiresRaw,
    RFC3339_RE,
    `Expires must be an RFC 3339 timestamp (${expiresRaw})`,
  );
  const expiresMs = Date.parse(expiresRaw);
  assert.ok(!Number.isNaN(expiresMs), `Unparseable Expires date: ${expiresRaw}`);
  assert.ok(
    expiresMs > now,
    `security.txt Expires date (${expiresRaw}) is in the past`,
  );
  assert.ok(
    expiresMs - now <= ONE_YEAR_MS,
    `security.txt Expires date (${expiresRaw}) is more than one year ahead`,
  );

  for (const uriField of [
    "policy",
    "canonical",
    "acknowledgments",
    "encryption",
    "hiring",
    "csaf",
  ]) {
    for (const value of fields.get(uriField) ?? []) {
      const parsed = new URL(value);
      assert.equal(
        parsed.protocol,
        "https:",
        `${uriField} must use https:// (${value})`,
      );
    }
  }

  const languages = fields.get("preferred-languages") ?? [];
  assert.ok(
    languages.length <= 1,
    "Preferred-Languages must not appear more than once",
  );
  if (languages.length === 1) {
    for (const tag of languages[0].split(",").map((part) => part.trim())) {
      assert.match(
        tag,
        /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/,
        `Invalid language tag in Preferred-Languages: ${tag}`,
      );
    }
  }

  return fields;
}

/**
 * Verify that every `actions/upload-pages-artifact` step in a workflow sets
 * `include-hidden-files: true` so `dist/.well-known/security.txt` is uploaded.
 */
export function assertWorkflowIncludesHiddenFiles(
  workflowSource,
  fileLabel = "<workflow>",
) {
  const lines = workflowSource.split(/\r?\n/);
  let foundStep = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const usesMatch = line.match(
      /^(\s*)-\s+uses:\s*['"]?actions\/upload-pages-artifact@/,
    );
    if (!usesMatch) continue;

    foundStep = true;
    const stepIndent = usesMatch[1].length;
    let inWith = false;
    let withIndent = -1;
    let includesHiddenFiles = false;

    for (let j = i + 1; j < lines.length; j += 1) {
      const next = lines[j];
      if (!next.trim() || next.trim().startsWith("#")) continue;

      const indent = next.match(/^(\s*)/)[1].length;
      if (indent <= stepIndent) break;

      if (/^\s*with:\s*(?:#.*)?$/.test(next)) {
        inWith = true;
        withIndent = indent;
        continue;
      }

      if (inWith && indent <= withIndent) {
        inWith = false;
      }

      if (inWith) {
        const setting = next.match(
          /^\s*include-hidden-files:\s*(.+?)\s*(?:#.*)?$/,
        );
        if (setting) {
          const val = setting[1].replace(/^['"]|['"]$/g, "").toLowerCase();
          assert.equal(
            val,
            "true",
            `${fileLabel}:${j + 1}: actions/upload-pages-artifact must set include-hidden-files: true`,
          );
          includesHiddenFiles = true;
        }
      }
    }

    assert.ok(
      includesHiddenFiles,
      `${fileLabel}:${i + 1}: actions/upload-pages-artifact is missing include-hidden-files: true`,
    );
  }

  assert.ok(
    foundStep,
    `${fileLabel}: expected an actions/upload-pages-artifact step`,
  );
}

/**
 * Fetch and validate `/.well-known/security.txt` on a live Pages host.
 */
export async function assertLiveSecurityTxt(
  siteUrl,
  { fetchImpl = fetch, now = Date.now(), expectedBody } = {},
) {
  const url = `${siteUrl.replace(/\/$/, "")}/.well-known/security.txt`;
  const response = await fetchImpl(url, {
    signal: AbortSignal.timeout(20000),
  });
  assert.equal(response.status, 200, `GET ${url}`);
  assert.match(
    response.headers.get("content-type") || "",
    /^text\/plain\b/i,
    `${url} content-type`,
  );
  const body = await response.text();
  if (expectedBody !== undefined) {
    assert.equal(body, expectedBody, `${url} body`);
  }
  const fields = parseAndValidateSecurityTxt(body, { now });
  assert.deepEqual(fields.get("contact"), [ADVISORY_URL], `${url} Contact`);
  assert.deepEqual(fields.get("policy"), [POLICY_URL], `${url} Policy`);
  assert.deepEqual(fields.get("canonical"), [CANONICAL_URL], `${url} Canonical`);
  assert.deepEqual(
    fields.get("preferred-languages"),
    ["en"],
    `${url} Preferred-Languages`,
  );
  return fields;
}
