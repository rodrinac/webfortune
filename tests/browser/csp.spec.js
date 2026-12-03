import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";

const execFileAsync = promisify(execFile);
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startPreviewServer } from "../../scripts/preview-server.mjs";
import { test, expect } from "./fixtures.js";

function directive(policy, name) {
  return (
    policy
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.split(/\s+/)[0] === name) || ""
  );
}

async function listCssFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listCssFiles(full)));
    } else if (entry.name.endsWith(".css")) {
      files.push(full);
    }
  }
  return files;
}

// Valid tiny 1x1 JPEG bytes (SOI + APP0 + DQT + SOF0 + DHT + SOS + EOI).
const TINY_JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=",
  "base64",
);

async function mockAnimatedApi(page) {
  const scene = {
    date: "2026-12-01",
    locale: "en",
    fortuneId: "csp-test-1",
    category: "computers",
    cow: "default",
    think: false,
    styleVersion: "v1",
    assetPrefix: "scenes/v1/en/2026-12-01",
    alt: "Illustrated cow standing in a quiet pasture.",
  };
  await page.route("**/api/scenes/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/scenes/index.json")) {
      return route.fulfill({ json: { version: 1, scenes: [scene] } });
    }
    if (url.pathname.endsWith("/manifest.json")) {
      return route.fulfill({
        json: {
          ...scene,
          version: 1,
          fortune: "Self-hosted fonts keep the pasture quiet.",
          frames: [1, 2, 3, 4].map((index) => ({
            index,
            file: `frame-${index}.jpg`,
            bytes: TINY_JPEG.length,
          })),
        },
      });
    }
    if (/\/frame-[1-4]\.jpg$/.test(url.pathname)) {
      return route.fulfill({
        status: 200,
        contentType: "image/jpeg",
        body: TINY_JPEG,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });
}

test("main page CSP is enforced, drops Google Fonts and unsafe-eval, and refuses framing", async ({
  page,
}) => {
  await mockAnimatedApi(page);
  const response = await page.goto("/");
  expect(response).toBeTruthy();
  const headers = response.headers();
  const policy = headers["content-security-policy"] || "";
  expect(policy).toContain("frame-ancestors 'none'");
  expect(headers["content-security-policy-report-only"]).toBeUndefined();
  const scriptSrc = directive(policy, "script-src");
  expect(scriptSrc).toContain("'self'");
  expect(scriptSrc).toContain("'unsafe-inline'");
  expect(scriptSrc).not.toContain("'unsafe-eval'");
  const styleSrc = directive(policy, "style-src");
  expect(styleSrc).toBe("style-src 'self'");
  expect(styleSrc).not.toContain("'unsafe-inline'");
  expect(styleSrc).not.toContain("fonts.googleapis.com");
  const fontSrc = directive(policy, "font-src");
  expect(fontSrc).toBe("font-src 'self'");
  expect(fontSrc).not.toContain("fonts.gstatic.com");
  const hsts = headers["strict-transport-security"] || "";
  expect(hsts).toMatch(/max-age=(\d+)/);
  expect(Number(hsts.match(/max-age=(\d+)/)[1])).toBeGreaterThanOrEqual(
    31536000,
  );
  expect(hsts.toLowerCase()).toContain("includesubdomains");
  expect(headers["cross-origin-opener-policy"]).toBe("same-origin");
  expect(headers["cross-origin-resource-policy"]).toBe("same-origin");
});

test("production build self-hosts fonts with no Google Fonts requests and passes image download under strict CSP", async ({
  page,
}) => {
  await mockAnimatedApi(page);

  const externalFontRequests = [];
  const fontResponses = [];
  page.on("request", (request) => {
    const url = request.url();
    if (/fonts\.(googleapis|gstatic)\.com/i.test(url)) {
      externalFontRequests.push(url);
    }
  });
  page.on("response", (response) => {
    if (response.url().endsWith(".woff2")) {
      fontResponses.push({
        url: response.url(),
        status: response.status(),
      });
    }
  });

  await page.goto("/?locale=en");
  await expect(page.locator("#scene-caption")).toHaveText(
    "Self-hosted fonts keep the pasture quiet.",
  );

  expect(externalFontRequests).toEqual([]);
  expect(fontResponses.length).toBeGreaterThanOrEqual(2);
  for (const entry of fontResponses) {
    expect(entry.url).toMatch(/^http:\/\/127\.0\.0\.1:5173\//);
    expect(entry.status).toBe(200);
  }

  const loadedFamilies = await page.evaluate(async () => {
    await document.fonts.ready;
    return [
      ...new Set(
        [...document.fonts]
          .filter((face) => face.status === "loaded")
          .map((face) => face.family.replace(/^["']|["']$/g, "")),
      ),
    ];
  });
  expect(loadedFamilies).toContain("DM Sans");
  expect(loadedFamilies).toContain("JetBrains Mono");

  const downloadPromise = page.waitForEvent("download");
  await page.locator("#download-still").click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("webfortune-csp-test-1-default.png");

  // Built CSS in dist/_next/static must contain no Google Fonts URLs.
  const cssFiles = await listCssFiles(join(process.cwd(), "dist", "_next", "static"));
  expect(cssFiles.length).toBeGreaterThan(0);
  for (const file of cssFiles) {
    const css = await readFile(file, "utf8");
    expect(css).not.toContain("fonts.googleapis.com");
    expect(css).not.toContain("fonts.gstatic.com");
  }
});

let gaBuildDir = "";
let gaServer = null;

test.beforeAll(async () => {
  test.setTimeout(90_000);
  gaBuildDir = await mkdtemp(join(tmpdir(), "webfortune-csp-ga-"));
  await execFileAsync(
    process.execPath,
    ["scripts/build-web.mjs", "--skip-config-check", "--outDir", gaBuildDir],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        VITE_GA_MEASUREMENT_ID: "G-TESTCSP123",
        NEXT_PUBLIC_GA_MEASUREMENT_ID: "G-TESTCSP123",
        VITE_API_URL: "",
        NEXT_PUBLIC_API_URL: "",
      },
    },
  );
  gaServer = await startPreviewServer({ outDir: gaBuildDir, host: "127.0.0.1", port: 0 });
});

test.afterAll(async () => {
  if (gaServer) {
    await gaServer.close();
    gaServer = null;
  }
  if (gaBuildDir) {
    await rm(gaBuildDir, { recursive: true, force: true });
    gaBuildDir = "";
  }
});

test("consent banner and image download run under production CSP without violations", async ({
  page,
}) => {
  const url = `${gaServer.url}/?locale=en`;

    await mockAnimatedApi(page);
    await page.route("https://www.googletagmanager.com/**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/javascript; charset=utf-8",
        body: "/* stubbed gtag */",
      }),
    );

    const response = await page.goto(url);
    expect(response).toBeTruthy();
    const policy = response.headers()["content-security-policy"] || "";
    expect(directive(policy, "style-src")).toBe("style-src 'self'");
    expect(directive(policy, "font-src")).toBe("font-src 'self'");

    await expect(page.locator("#scene-caption")).toHaveText(
      "Self-hosted fonts keep the pasture quiet.",
    );
    await expect(page.locator("#analytics-consent")).toBeVisible();
    await page.locator("#analytics-accept").click();
    await expect(page.locator("#analytics-consent")).toBeHidden();
    await expect(page.locator("#analytics-preferences")).toBeVisible();

    await page.locator("#analytics-preferences").click();
    await expect(page.locator("#analytics-consent")).toBeVisible();
    await page.locator("#analytics-reject").click();
    await expect(page.locator("#analytics-consent")).toBeHidden();

    const downloadPromise = page.waitForEvent("download");
    await page.locator("#download-still").click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe("webfortune-csp-test-1-default.png");
});
