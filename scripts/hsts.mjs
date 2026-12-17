import assert from "node:assert/strict";

export const MIN_HSTS_MAX_AGE = 31_536_000;

/**
 * Verify that `rawHeader` represents a single Strict-Transport-Security header
 * enforcing at least one year (31536000s), `includeSubDomains`, and no `preload`.
 */
export function assertStrictHstsHeader(
  rawHeader,
  label = "Strict-Transport-Security",
) {
  assert.equal(
    typeof rawHeader,
    "string",
    `${label}: missing strict-transport-security header`,
  );
  const trimmed = rawHeader.trim();
  assert.ok(
    trimmed.length > 0,
    `${label}: empty strict-transport-security header`,
  );
  assert.ok(
    !trimmed.includes(","),
    `${label}: expected a single strict-transport-security header, got "${rawHeader}"`,
  );

  let maxAge = null;
  let includeSubDomains = false;

  for (const rawPart of trimmed.split(";")) {
    const part = rawPart.trim();
    assert.ok(
      part.length > 0,
      `${label}: malformed strict-transport-security directive in "${rawHeader}"`,
    );
    const lower = part.toLowerCase();
    if (lower.startsWith("max-age=")) {
      assert.equal(maxAge, null, `${label}: duplicate max-age directive`);
      const rawSeconds = part.slice("max-age=".length).trim();
      assert.match(
        rawSeconds,
        /^\d+$/,
        `${label}: invalid HSTS max-age "${rawSeconds}"`,
      );
      maxAge = Number(rawSeconds);
    } else if (lower === "includesubdomains") {
      assert.equal(
        includeSubDomains,
        false,
        `${label}: duplicate includeSubDomains directive`,
      );
      includeSubDomains = true;
    } else if (lower === "preload") {
      assert.fail(`${label}: HSTS preload must stay disabled`);
    } else {
      assert.fail(`${label}: unexpected HSTS directive "${part}"`);
    }
  }

  assert.notEqual(maxAge, null, `${label}: missing max-age directive`);
  assert.ok(
    maxAge >= MIN_HSTS_MAX_AGE,
    `${label}: HSTS max-age ${maxAge} is below ${MIN_HSTS_MAX_AGE}`,
  );
  assert.ok(
    includeSubDomains,
    `${label}: HSTS header must include includeSubDomains`,
  );
}

/**
 * Send manual-redirect HEAD requests to each URL and verify its HSTS policy.
 */
export async function assertLiveHstsEndpoints(
  urls,
  { fetchImpl = fetch } = {},
) {
  for (const url of urls) {
    const response = await fetchImpl(url, {
      method: "HEAD",
      redirect: "manual",
      signal: AbortSignal.timeout(20000),
    });
    assert.ok(
      response.status >= 200 && response.status < 400,
      `HEAD ${url} expected 2xx/3xx, got ${response.status}`,
    );
    assertStrictHstsHeader(
      response.headers.get("strict-transport-security"),
      url,
    );
  }
}
