import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import {
  assertLiveHstsEndpoints,
  assertStrictHstsHeader,
} from "../scripts/hsts.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

test("assertStrictHstsHeader accepts one-year includeSubDomains policy without preload", () => {
  assertStrictHstsHeader("max-age=31536000; includeSubDomains");
  assertStrictHstsHeader("max-age=63072000; includesubdomains");
});

test("assertStrictHstsHeader rejects short, missing-subdomain, preloaded, duplicate, or missing HSTS", () => {
  for (const bad of [
    null,
    undefined,
    "",
    "   ",
    "max-age=2592000",
    "max-age=2592000; includeSubDomains",
    "max-age=31536000",
    "includeSubDomains",
    "max-age=31536000; includeSubDomains; preload",
    "max-age=31536000; includeSubDomains, max-age=2592000",
    "max-age=31536000; max-age=31536000; includeSubDomains",
    "max-age=abc; includeSubDomains",
  ]) {
    assert.throws(
      () => assertStrictHstsHeader(bad, "test"),
      `expected failure for ${String(bad)}`,
    );
  }
});

test("worker/html-security-headers.txt matches strict one-year HSTS policy", () => {
  const file = readFileSync(
    join(root, "worker/html-security-headers.txt"),
    "utf8",
  );
  const line = file
    .split(/\r?\n/)
    .find((entry) => entry.startsWith("strict-transport-security:"));
  assert.ok(line, "missing strict-transport-security line");
  const value = line.slice("strict-transport-security:".length).trim();
  assertStrictHstsHeader(value, "worker/html-security-headers.txt");
});

test("assertLiveHstsEndpoints uses manual HEAD checks and rejects weakened production headers", async () => {
  const seen = [];
  const urls = [
    "https://webfortune.app/",
    "https://www.webfortune.app/",
    "https://api.webfortune.app/health",
  ];

  await assertLiveHstsEndpoints(urls, {
    fetchImpl: async (url, init) => {
      seen.push({ url, method: init.method, redirect: init.redirect });
      return new Response(null, {
        status: url.includes("www.") ? 301 : 200,
        headers: {
          "strict-transport-security": "max-age=31536000; includeSubDomains",
        },
      });
    },
  });

  assert.deepEqual(seen, [
    { url: "https://webfortune.app/", method: "HEAD", redirect: "manual" },
    { url: "https://www.webfortune.app/", method: "HEAD", redirect: "manual" },
    {
      url: "https://api.webfortune.app/health",
      method: "HEAD",
      redirect: "manual",
    },
  ]);

  await assert.rejects(
    () =>
      assertLiveHstsEndpoints(urls, {
        fetchImpl: async (url) =>
          new Response(null, {
            status: 200,
            headers: {
              "strict-transport-security": url.includes("www.")
                ? "max-age=2592000"
                : "max-age=31536000; includeSubDomains",
            },
          }),
      }),
    /below 31536000/,
  );
});
