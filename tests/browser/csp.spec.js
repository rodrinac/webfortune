import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startPreviewServer } from "../../scripts/preview-server.mjs";
import { test, expect } from "./fixtures.js";

const execFileAsync = promisify(execFile);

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

async function mockFortuneApi(page) {
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/locales")) {
      return route.fulfill({ json: [{ id: "en", name: "English" }] });
    }
    if (url.pathname.endsWith("/categories")) {
      return route.fulfill({ json: ["computers"] });
    }
    if (url.pathname.endsWith("/cows")) {
      return route.fulfill({ json: ["default"] });
    }
    return route.fulfill({
      contentType: "text/plain",
      headers: { "x-fortune-id": "csp-test-1" },
      body: "Self-hosted fonts keep the pasture quiet.",
    });
  });
}

async function mockClipboardImage(page) {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async () => {},
        write: async (items) => {
          const item = items[0];
          const type = item.types[0];
          window.__copiedScreenshotType = type;
          window.__copiedScreenshotBlob = item.data[type];
        },
      },
    });
    Object.defineProperty(window, "ClipboardItem", {
      configurable: true,
      value: class {
        constructor(data) {
          this.types = Object.keys(data);
          this.data = data;
        }
      },
    });
  });
}

const SHA256_HASH_RE = /'sha256-[A-Za-z0-9+/]{43}='/;

async function captureCspViolations(page) {
  await page.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener("securitypolicyviolation", (event) => {
      window.__cspViolations.push({
        directive: event.effectiveDirective,
        blockedURI: event.blockedURI,
        sourceFile: event.sourceFile,
        lineNumber: event.lineNumber,
      });
    });
  });
}

test("main page CSP is enforced, drops Google Fonts and unsafe-eval, and refuses framing", async ({
  page,
}) => {
  await mockFortuneApi(page);
  const response = await page.goto("/");
  expect(response).toBeTruthy();
  const headers = response.headers();
  const policy = headers["content-security-policy"] || "";
  expect(policy).toContain("frame-ancestors 'none'");
  expect(headers["content-security-policy-report-only"]).toBeUndefined();
  const scriptSrc = directive(policy, "script-src");
  expect(scriptSrc).toContain("'self'");
  expect(scriptSrc).toContain("https://www.googletagmanager.com");
  expect(scriptSrc).toMatch(SHA256_HASH_RE);
  expect(scriptSrc).not.toContain("'unsafe-inline'");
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

test("all exported routes hydrate with zero CSP violations without unsafe-inline", async ({
  page,
}) => {
  await captureCspViolations(page);
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  await mockFortuneApi(page);

  for (const route of [
    {
      path: "/",
      expectedStatus: 200,
      check: async () => {
        await expect(page.locator("#cow")).toContainText("(oo)");
        await expect(page.locator("#fortune-text")).toHaveText(
          "Self-hosted fonts keep the pasture quiet.",
        );
      },
    },
    {
      path: "/404.html",
      expectedStatus: 200,
      check: () =>
        expect(
          page.getByRole("heading", { name: "Page not found" }),
        ).toBeVisible(),
    },
  ]) {
    const response = await page.goto(route.path);
    expect(response, route.path).toBeTruthy();
    expect(response.status(), route.path).toBe(route.expectedStatus);
    const scriptSrc = directive(
      response.headers()["content-security-policy"] || "",
      "script-src",
    );
    expect(scriptSrc, route.path).not.toContain("'unsafe-inline'");
    expect(scriptSrc, route.path).not.toContain("'unsafe-eval'");
    expect(scriptSrc, route.path).toMatch(SHA256_HASH_RE);
    await route.check();
    const violations = await page.evaluate(() => window.__cspViolations);
    expect(violations, `CSP violations on ${route.path}`).toEqual([]);
  }

  expect(pageErrors).toEqual([]);
});

test("production build self-hosts fonts with no Google Fonts requests and passes copy-screenshot under strict CSP", async ({
  page,
}) => {
  await mockFortuneApi(page);
  await mockClipboardImage(page);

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

  await page.goto("/");
  await expect(page.locator("#cow")).toContainText("(oo)");
  await expect(page.locator("#fortune-text")).toHaveText(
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

  await page.getByRole("button", { name: "Copy screenshot" }).click();
  await expect
    .poll(() => page.evaluate(() => window.__copiedScreenshotType))
    .toBe("image/png");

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

test("consent banner and copy-screenshot run under production CSP without violations", async ({
  page,
}) => {
  const url = `${gaServer.url}/`;

  await captureCspViolations(page);
  await mockFortuneApi(page);
  await mockClipboardImage(page);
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
  const scriptSrc = directive(policy, "script-src");
  expect(scriptSrc).not.toContain("'unsafe-inline'");
  expect(scriptSrc).toMatch(SHA256_HASH_RE);
  expect(directive(policy, "style-src")).toBe("style-src 'self'");
  expect(directive(policy, "font-src")).toBe("font-src 'self'");

  await expect(page.locator("#cow")).toContainText("(oo)");
  await expect(page.locator("#analytics-consent")).toBeVisible();
  await page.locator("#analytics-accept").click();
  await expect(page.locator("#analytics-consent")).toBeHidden();
  await expect(page.locator("#analytics-preferences")).toBeVisible();

  await page.locator("#analytics-preferences").click();
  await expect(page.locator("#analytics-consent")).toBeVisible();
  await page.locator("#analytics-reject").click();
  await expect(page.locator("#analytics-consent")).toBeHidden();

  await page.getByRole("button", { name: "Copy screenshot" }).click();
  await expect
    .poll(() => page.evaluate(() => window.__copiedScreenshotType))
    .toBe("image/png");
  expect(await page.evaluate(() => window.__cspViolations)).toEqual([]);
});
