import { test, expect, FRAME_JPEG } from "./fixtures.js";

const MURPHY_38_TEXT =
  "Allradantrieb bedeutet, daß man mit seinem Wagen erst dort\nsteckenbleibt, wo kein Abschleppwagen mehr hinkommt.";

async function mockAnimatedScenes(page, scenes, manifests) {
  await page.route("**/api/scenes/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/scenes/index.json")) {
      return route.fulfill({ json: { version: 1, scenes } });
    }
    const manifestMatch = url.pathname.match(
      /\/scenes\/v1\/([a-z]+)\/(\d{4}-\d{2}-\d{2})\/manifest\.json$/,
    );
    if (manifestMatch) {
      const key = `${manifestMatch[1]}/${manifestMatch[2]}`;
      const body = manifests[key];
      if (!body) return route.fulfill({ status: 404, body: "Not found" });
      return route.fulfill({ json: body });
    }
    if (/\/scenes\/v1\/[a-z]+\/\d{4}-\d{2}-\d{2}\/frame-[1-4]\.jpg$/.test(url.pathname)) {
      return route.fulfill({
        status: 200,
        contentType: "image/jpeg",
        body: FRAME_JPEG,
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });
}

test("default home / serves animated page with minimal day-1 filters, verbatim ß caption, and no public terminal", async ({
  page,
}) => {
  const scenes = [
    {
      date: "2026-12-01",
      locale: "de",
      fortuneId: "murphy-38",
      category: "murphy",
      cow: "kangaroo",
      think: false,
      styleVersion: "v1",
      assetPrefix: "scenes/v1/de/2026-12-01",
      alt: "Cartoon kangaroo in a yellow 4x4 stuck in mud.",
    },
  ];
  const manifests = {
    "de/2026-12-01": {
      version: 1,
      styleVersion: "v1",
      date: "2026-12-01",
      locale: "de",
      fortuneId: "murphy-38",
      category: "murphy",
      cow: "kangaroo",
      think: false,
      fortune: MURPHY_38_TEXT,
      alt: "Cartoon kangaroo in a yellow 4x4 stuck in mud.",
      shakeBeat: 3,
      frames: [1, 2, 3, 4].map((index) => ({
        index,
        file: `frame-${index}.jpg`,
        bytes: FRAME_JPEG.length,
      })),
    },
  };

  await mockAnimatedScenes(page, scenes, manifests);
  const response = await page.goto("/?locale=de");
  expect(response?.status()).toBe(200);
  const csp = response?.headers()["content-security-policy"] || "";
  expect(csp).toContain("style-src 'self'");
  expect(csp).not.toContain("'unsafe-eval'");

  await expect(page.locator("#scene-caption")).toHaveText(MURPHY_38_TEXT);
  await expect(page.locator("#command-text")).toHaveText(
    "fortune murphy | cowsay -f kangaroo",
  );
  await expect(page.locator("#cow")).toHaveCount(0);
  await expect(page.locator("#studio-cow")).toHaveCount(0);
  await expect(page.locator("header #locale")).toHaveText("[DE]");
  await expect(page.locator("#locale-group")).toHaveCount(0);
  await expect(page.locator(".filter-bar")).toHaveClass(/\bis-compact\b/);
  await expect(page.locator("#archive-count")).toBeVisible();
  await expect(page.locator("#date-group")).toBeHidden();
  await expect(page.locator("#cow-group")).toBeHidden();
  await expect(page.locator("#category-group")).toBeHidden();
  await expect(page.locator("#surprise-btn")).toBeHidden();
  await expect(page.locator("#download-still")).toBeEnabled();
  await expect(page.locator("#copy-command")).toBeEnabled();
  await expect(page.locator("#loop-toggle")).toHaveAttribute("aria-label", "Schleife");
  await expect(page.locator("#command-preview")).toContainText("fortune murphy | cowsay -f kangaroo");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);
});

test("default home / header language dropdown switches locales and localizes metadata", async ({
  page,
}) => {
  const scenes = [
    {
      date: "2026-12-02",
      locale: "en",
      fortuneId: "work-1",
      category: "work",
      cow: "bunny",
      think: false,
      styleVersion: "v1",
      assetPrefix: "scenes/v1/en/2026-12-02",
      alt: "Bunny holding a certificate.",
    },
    {
      date: "2026-12-02",
      locale: "pt",
      fortuneId: "brasil-1",
      category: "brasil",
      cow: "fox",
      think: false,
      styleVersion: "v1",
      assetPrefix: "scenes/v1/pt/2026-12-02",
      alt: "Raposa sorrindo sob um ipê.",
    },
  ];
  const manifests = {
    "en/2026-12-02": {
      ...scenes[0],
      version: 1,
      fortune: "Always keep a backup carrot.",
      frames: [],
    },
    "pt/2026-12-02": {
      ...scenes[1],
      version: 1,
      fortune: "Água mole em pedra dura tanto bate até que fura.",
      frames: [],
    },
  };

  await mockAnimatedScenes(page, scenes, manifests);
  await page.goto("/?locale=en");

  const trigger = page.locator("header #locale");
  const menu = page.locator("#locale-menu");
  await expect(trigger).toBeVisible();
  await expect(trigger).toHaveText("[EN]");
  await expect(menu).toBeHidden();

  // Escape closes the dropdown and keeps focus on the trigger.
  await trigger.click();
  await expect(menu).toBeVisible();
  await expect(menu.locator('[data-locale="pt"]')).toContainText("[PT]");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();

  // Selecting [PT] switches language, updates URL, localizes metadata, and loads the Portuguese scene.
  await trigger.click();
  await menu.locator('[data-locale="pt"]').click();
  await expect(menu).toBeHidden();
  await expect(trigger).toHaveText("[PT]");
  await expect(page.locator("#scene-caption")).toHaveText(
    "Água mole em pedra dura tanto bate até que fura.",
  );
  await expect(page).toHaveURL(/\/\?locale=pt/);
  await expect(page.locator("html")).toHaveAttribute("lang", "pt");
  await expect(page).toHaveTitle("webfortune — fortuna animada diária");
  await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute("content", "pt_BR");
  await expect(page.locator("#loop-toggle")).toHaveAttribute("aria-label", "Loop contínuo");
});

test("/animated/ alias remains compatible and links back to canonical /", async ({ page }) => {
  await page.addInitScript(() => {
    window.__copiedShareUrl = "";
    Object.defineProperty(navigator, "share", { configurable: true, value: undefined });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text) => {
          window.__copiedShareUrl = text;
        },
      },
    });
  });

  const scenes = [
    {
      date: "2026-12-02",
      locale: "en",
      fortuneId: "work-1",
      category: "work",
      cow: "bunny",
      think: false,
      styleVersion: "v1",
      assetPrefix: "scenes/v1/en/2026-12-02",
      alt: "Bunny holding a certificate.",
    },
  ];
  const manifests = {
    "en/2026-12-02": {
      ...scenes[0],
      version: 1,
      fortune: "Always keep a backup carrot.",
      frames: [],
    },
  };

  await mockAnimatedScenes(page, scenes, manifests);
  await page.goto("/animated/?locale=en");
  await expect(page.locator("#scene-caption")).toHaveText("Always keep a backup carrot.");
  await expect(page.locator("header .brand")).toHaveAttribute("href", "/");

  await page.locator("#share-scene").click();
  await expect
    .poll(() => page.evaluate(() => window.__copiedShareUrl))
    .toMatch(/\/(?:\?locale=en&date=2026-12-02)$/);
  expect(await page.evaluate(() => window.__copiedShareUrl)).not.toContain("/animated/");
});

test("default home / expands growing filters as more daily scenes exist and handles legacy ?fortune= fallback", async ({
  page,
}) => {
  const scenes = [
    {
      date: "2026-12-01",
      locale: "de",
      fortuneId: "murphy-38",
      category: "murphy",
      cow: "kangaroo",
      think: false,
      styleVersion: "v1",
      assetPrefix: "scenes/v1/de/2026-12-01",
      alt: "Kangaroo in a yellow 4x4.",
    },
    {
      date: "2026-11-30",
      locale: "de",
      fortuneId: "computer-1",
      category: "computer",
      cow: "duck",
      think: false,
      styleVersion: "v1",
      assetPrefix: "scenes/v1/de/2026-11-30",
      alt: "Duck debugging a server rack.",
    },
    {
      date: "2026-11-29",
      locale: "de",
      fortuneId: "murphy-4",
      category: "murphy",
      cow: "fox",
      think: true,
      styleVersion: "v1",
      assetPrefix: "scenes/v1/de/2026-11-29",
      alt: "Fox ponders a falling toast.",
    },
  ];
  const manifests = {
    "de/2026-12-01": {
      ...scenes[0],
      version: 1,
      fortune: MURPHY_38_TEXT,
      frames: [],
    },
    "de/2026-11-30": {
      ...scenes[1],
      version: 1,
      fortune: "Kein Backup, kein Mitleid.",
      frames: [],
    },
    "de/2026-11-29": {
      ...scenes[2],
      version: 1,
      fortune: "Das Brot fällt immer auf die Butterseite.",
      frames: [],
    },
  };

  await mockAnimatedScenes(page, scenes, manifests);
  await page.goto("/?locale=de&fortune=unillustrated-99");

  await expect(page.locator("#legacy-notice")).toBeVisible();
  await expect(page.locator("#date-group")).toBeVisible();
  await expect(page.locator("#cow-group")).toBeVisible();
  await expect(page.locator("#category-group")).toBeVisible();
  await expect(page.locator("#surprise-btn")).toBeVisible();

  await page.locator("#cow-filter").selectOption("duck");
  await expect(page.locator("#scene-caption")).toHaveText(
    "Kein Backup, kein Mitleid.",
  );
  await expect(page.locator("#meta-cow")).toHaveText("duck");
});

test("default home / clear filters resets character and topic filters", async ({ page }) => {
  const scene = (date, fortuneId, category, cow, alt) => ({
    date,
    locale: "en",
    fortuneId,
    category,
    cow,
    think: false,
    styleVersion: "v1",
    assetPrefix: `scenes/v1/en/${date}`,
    alt,
  });
  const scenes = [
    scene("2026-12-01", "murphy-1", "murphy", "kangaroo", "Kangaroo with a map."),
    scene("2026-11-30", "computer-1", "computer", "duck", "Duck debugging a server rack."),
    scene("2026-11-29", "murphy-4", "murphy", "fox", "Fox ponders a falling toast."),
  ];
  const fortunes = ["Latest fortune.", "No backup, no pity.", "Toast lands butter side down."];
  const manifests = Object.fromEntries(
    scenes.map((s, i) => [
      `en/${s.date}`,
      { ...s, version: 1, fortune: fortunes[i], frames: [] },
    ]),
  );

  await mockAnimatedScenes(page, scenes, manifests);
  await page.goto("/?locale=en");

  const clear = page.locator("#clear-filters-btn");
  await expect(page.locator("#scene-caption")).toHaveText("Latest fortune.");
  await expect(clear).toBeHidden();

  await page.locator("#cow-filter").selectOption("duck");
  await expect(page.locator("#scene-caption")).toHaveText("No backup, no pity.");
  await expect(clear).toBeVisible();
  await expect(clear).toHaveText("Clear filters");

  await page.locator("#category-filter").selectOption("computer");
  await expect(clear).toBeVisible();

  await clear.click();
  await expect(page.locator("#cow-filter")).toHaveValue("");
  await expect(page.locator("#category-filter")).toHaveValue("");
  await expect(page.locator("#scene-caption")).toHaveText("Latest fortune.");
  await expect(clear).toBeHidden();
  await expect(page.locator("#cow-filter")).toBeFocused();

  await page.locator("#category-filter").selectOption("murphy");
  await expect(clear).toBeVisible();
  await clear.click();
  await expect(page.locator("#category-filter")).toHaveValue("");
  await expect(clear).toBeHidden();
});

test("default home / S shortcut jumps to a random other scene like Surprise me", async ({ page }) => {
  const scene = (date, fortuneId, category, cow) => ({
    date,
    locale: "en",
    fortuneId,
    category,
    cow,
    think: false,
    styleVersion: "v1",
    assetPrefix: `scenes/v1/en/${date}`,
    alt: `${cow} scene.`,
  });
  const scenes = [
    scene("2026-12-01", "murphy-1", "murphy", "kangaroo"),
    scene("2026-11-30", "computer-1", "computer", "duck"),
    scene("2026-11-29", "murphy-4", "murphy", "fox"),
  ];
  const manifests = Object.fromEntries(
    scenes.map((s) => [
      `en/${s.date}`,
      { ...s, version: 1, fortune: `Fortune for ${s.date}.`, frames: [] },
    ]),
  );

  await mockAnimatedScenes(page, scenes, manifests);
  await page.goto("/?locale=en");

  await expect(page.locator("#meta-date")).toHaveText("2026-12-01");
  await expect(page.locator("#surprise-btn")).toBeVisible();
  await expect(page.locator("#animated-shortcuts")).toContainText("S Surprise me");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);

  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });

  // Modified key presses are ignored.
  await page.keyboard.press("Control+s").catch(() => {});
  await expect(page.locator("#meta-date")).toHaveText("2026-12-01");

  // Typing into a form control does not trigger the shortcut.
  await page.locator("#cow-filter").focus();
  await page.keyboard.press("s");
  await expect(page.locator("#meta-date")).toHaveText("2026-12-01");

  // Open locale menu ignores the shortcut.
  await page.locator("header #locale").click();
  await expect(page.locator("#locale-menu")).toBeVisible();
  await page.keyboard.press("s");
  await expect(page.locator("#meta-date")).toHaveText("2026-12-01");
  await page.keyboard.press("Escape");
  await expect(page.locator("#locale-menu")).toBeHidden();
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });

  // S (lowercase and uppercase) always lands on a different scene, and keeps doing so.
  for (let i = 0; i < 3; i += 1) {
    const before = await page.locator("#meta-date").textContent();
    const key = i === 1 ? "S" : "s";
    await page.keyboard.press(key);
    await expect(page.locator("#meta-date")).not.toHaveText(before || "");
    const after = await page.locator("#meta-date").textContent();
    expect(["2026-12-01", "2026-11-30", "2026-11-29"]).toContain(after);
    expect(new URL(page.url()).searchParams.get("date")).toBe(after);
  }

  // With only one matching scene, there is nothing to surprise with.
  await page.locator("#cow-filter").selectOption("duck");
  await expect(page.locator("#meta-date")).toHaveText("2026-11-30");
  await expect(page.locator("#animated-shortcuts")).not.toContainText("Surprise me");
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.keyboard.press("s");
  await expect(page.locator("#meta-date")).toHaveText("2026-11-30");
});

test("default home / respects prefers-reduced-motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const scenes = [
    {
      date: "2026-12-01",
      locale: "en",
      fortuneId: "art-1",
      category: "art",
      cow: "default",
      think: false,
      styleVersion: "v1",
      assetPrefix: "scenes/v1/en/2026-12-01",
      alt: "A calm cow painting a sunset.",
    },
  ];
  const manifests = {
    "en/2026-12-01": {
      ...scenes[0],
      version: 1,
      fortune: "Good things come to those who moo.",
      frames: [],
    },
  };
  await mockAnimatedScenes(page, scenes, manifests);
  await page.goto("/?locale=en");
  await expect(page.locator("#scene-caption")).toHaveText(
    "Good things come to those who moo.",
  );
  await expect(page.locator("#play-toggle")).toBeDisabled();
  await expect(page.locator("#stage-toggle")).toBeDisabled();
  await expect(page.locator("#replay-scene")).toBeDisabled();
  await expect(page.locator("#scene-scrubber")).toBeDisabled();
  await expect(page.locator("#loop-toggle")).toBeDisabled();
  await expect(page.locator("#beat-btn-1")).toBeDisabled();
  await expect(page.locator("#fullscreen-toggle")).toBeEnabled();
  await expect(page.locator("#scene-status")).toContainText("Motion is off");
});

test("default home / copies the scene permalink link", async ({ page }) => {
  const scenes = [
    {
      date: "2026-12-03",
      locale: "en",
      fortuneId: "work-9",
      category: "work",
      cow: "bunny",
      think: false,
      styleVersion: "v1",
      assetPrefix: "scenes/v1/en/2026-12-03",
      alt: "Bunny sharing a link.",
    },
  ];
  const manifests = {
    "en/2026-12-03": {
      ...scenes[0],
      version: 1,
      fortune: "Links are small bridges.",
      frames: [],
    },
  };
  await mockAnimatedScenes(page, scenes, manifests);
  await page.addInitScript(() => {
    window.__copied = [];
    const clipboard = { writeText: (text) => { window.__copied.push(text); return Promise.resolve(); } };
    try {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: clipboard });
    } catch {
      // ignore
    }
  });
  await page.goto("/?locale=en&date=2026-12-03");

  const copyLink = page.locator("#copy-link");
  await expect(copyLink).toBeEnabled();
  await expect(copyLink).toContainText("Copy link");
  await copyLink.click();
  await expect(copyLink).toContainText("Copied");
  await expect.poll(() => page.evaluate(() => window.__copied)).toEqual([
    `${new URL(page.url()).origin}/?locale=en&date=2026-12-03`,
  ]);

  // C keyboard shortcut copies the same permalink and is guarded like other shortcuts.
  await page.keyboard.press("Control+c");
  expect(await page.evaluate(() => window.__copied.length)).toBe(1);

  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.keyboard.press("c");
  await expect(copyLink).toContainText("Copied");
  await expect.poll(() => page.evaluate(() => window.__copied.length)).toBe(2);
  expect(await page.evaluate(() => window.__copied[1])).toBe(
    `${new URL(page.url()).origin}/?locale=en&date=2026-12-03`,
  );
});

test("default home / preserves active character and topic filters in copied and shared links", async ({
  page,
}) => {
  const scene = (date, fortuneId, category, cow, alt) => ({
    date,
    locale: "en",
    fortuneId,
    category,
    cow,
    think: false,
    styleVersion: "v1",
    assetPrefix: `scenes/v1/en/${date}`,
    alt,
  });
  const scenes = [
    scene("2026-12-01", "murphy-1", "murphy", "kangaroo", "Kangaroo with a map."),
    scene("2026-11-30", "computer-1", "computer", "duck", "Duck debugging a server rack."),
    scene("2026-11-29", "murphy-4", "murphy", "fox", "Fox ponders a falling toast."),
  ];
  const fortunes = ["Latest fortune.", "No backup, no pity.", "Toast lands butter side down."];
  const manifests = Object.fromEntries(
    scenes.map((s, i) => [
      `en/${s.date}`,
      { ...s, version: 1, fortune: fortunes[i], frames: [] },
    ]),
  );

  await mockAnimatedScenes(page, scenes, manifests);
  await page.addInitScript(() => {
    window.__copied = [];
    Object.defineProperty(navigator, "share", { configurable: true, value: undefined });
    const clipboard = {
      writeText: (text) => {
        window.__copied.push(text);
        return Promise.resolve();
      },
    };
    try {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: clipboard });
    } catch {
      // ignore
    }
  });

  await page.goto("/?locale=en");
  await expect(page.locator("#scene-caption")).toHaveText("Latest fortune.");
  const origin = new URL(page.url()).origin;
  const copyLink = page.locator("#copy-link");
  await expect(copyLink).toBeEnabled();

  // Without active filters, the copied link contains locale and date only.
  await copyLink.click();
  await expect.poll(() => page.evaluate(() => window.__copied.length)).toBe(1);
  expect(await page.evaluate(() => window.__copied.at(-1))).toBe(
    `${origin}/?locale=en&date=2026-12-01`,
  );
  const unfilteredUrl = new URL(await page.evaluate(() => window.__copied.at(-1)));
  expect(unfilteredUrl.searchParams.has("cow")).toBe(false);
  expect(unfilteredUrl.searchParams.has("category")).toBe(false);

  // With a character filter active, Copy link and the C shortcut include cow.
  await page.locator("#cow-filter").selectOption("duck");
  await expect(page.locator("#scene-caption")).toHaveText("No backup, no pity.");
  await expect(page).toHaveURL(/\/\?locale=en&date=2026-11-30&cow=duck$/);
  await copyLink.click();
  await expect.poll(() => page.evaluate(() => window.__copied.length)).toBe(2);
  expect(await page.evaluate(() => window.__copied.at(-1))).toBe(
    `${origin}/?locale=en&date=2026-11-30&cow=duck`,
  );

  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.keyboard.press("c");
  await expect.poll(() => page.evaluate(() => window.__copied.length)).toBe(3);
  expect(await page.evaluate(() => window.__copied.at(-1))).toBe(
    `${origin}/?locale=en&date=2026-11-30&cow=duck`,
  );

  // With both character and topic filters active, Copy link, C, and Share scene include both.
  await page.locator("#category-filter").selectOption("computer");
  await expect(page).toHaveURL(/\/\?locale=en&date=2026-11-30&cow=duck&category=computer$/);
  await copyLink.click();
  await expect.poll(() => page.evaluate(() => window.__copied.length)).toBe(4);
  expect(await page.evaluate(() => window.__copied.at(-1))).toBe(
    `${origin}/?locale=en&date=2026-11-30&cow=duck&category=computer`,
  );

  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.keyboard.press("c");
  await expect.poll(() => page.evaluate(() => window.__copied.length)).toBe(5);
  expect(await page.evaluate(() => window.__copied.at(-1))).toBe(
    `${origin}/?locale=en&date=2026-11-30&cow=duck&category=computer`,
  );

  await page.locator("#share-scene").click();
  await expect.poll(() => page.evaluate(() => window.__copied.length)).toBe(6);
  expect(await page.evaluate(() => window.__copied.at(-1))).toBe(
    `${origin}/?locale=en&date=2026-11-30&cow=duck&category=computer`,
  );

  // With only a topic filter active, only category is included.
  await page.locator("#cow-filter").selectOption("");
  await page.locator("#category-filter").selectOption("murphy");
  await expect(page.locator("#scene-caption")).toHaveText("Latest fortune.");
  await expect(page).toHaveURL(/\/\?locale=en&date=2026-12-01&category=murphy$/);
  await copyLink.click();
  await expect.poll(() => page.evaluate(() => window.__copied.length)).toBe(7);
  expect(await page.evaluate(() => window.__copied.at(-1))).toBe(
    `${origin}/?locale=en&date=2026-12-01&category=murphy`,
  );

  // Clearing filters returns to locale and date only.
  await page.locator("#clear-filters-btn").click();
  await expect(page.locator("#clear-filters-btn")).toBeHidden();
  await expect(page).toHaveURL(/\/\?locale=en&date=2026-12-01$/);
  await copyLink.click();
  await expect.poll(() => page.evaluate(() => window.__copied.length)).toBe(8);
  expect(await page.evaluate(() => window.__copied.at(-1))).toBe(
    `${origin}/?locale=en&date=2026-12-01`,
  );

  // An unknown filter value ignored by scene selection is omitted from the copied link.
  await page.goto("/?locale=en&cow=unknown&category=murphy");
  await expect(page.locator("#scene-caption")).toHaveText("Latest fortune.");
  await expect(copyLink).toBeEnabled();
  await copyLink.click();
  await expect.poll(() => page.evaluate(() => window.__copied.length)).toBe(1);
  expect(await page.evaluate(() => window.__copied[0])).toBe(
    `${origin}/?locale=en&date=2026-12-01&category=murphy`,
  );

  // Incompatible filter combinations that fall back to all scenes omit both filters.
  await page.goto("/?locale=en&cow=duck&category=murphy");
  await expect(page.locator("#scene-caption")).toHaveText("Latest fortune.");
  await expect(copyLink).toBeEnabled();
  await copyLink.click();
  await expect.poll(() => page.evaluate(() => window.__copied.length)).toBe(1);
  expect(await page.evaluate(() => window.__copied[0])).toBe(
    `${origin}/?locale=en&date=2026-12-01`,
  );
});

test("default home / copies the still image to the clipboard, reports errors, and localizes the label", async ({
  page,
}) => {
  const scenes = [
    {
      date: "2026-12-03",
      locale: "en",
      fortuneId: "work-9",
      category: "work",
      cow: "bunny",
      think: false,
      styleVersion: "v1",
      assetPrefix: "scenes/v1/en/2026-12-03",
      alt: "Bunny holding a freshly painted card.",
    },
    {
      date: "2026-12-03",
      locale: "de",
      fortuneId: "murphy-38",
      category: "murphy",
      cow: "kangaroo",
      think: false,
      styleVersion: "v1",
      assetPrefix: "scenes/v1/de/2026-12-03",
      alt: "Cartoon kangaroo in a yellow 4x4 stuck in mud.",
    },
  ];
  const manifests = {
    "en/2026-12-03": {
      ...scenes[0],
      version: 1,
      fortune: "A still frame worth pasting.",
      frames: [1, 2, 3, 4].map((index) => ({
        index,
        file: `frame-${index}.jpg`,
        bytes: FRAME_JPEG.length,
      })),
    },
    "de/2026-12-03": {
      ...scenes[1],
      version: 1,
      fortune: MURPHY_38_TEXT,
      frames: [1, 2, 3, 4].map((index) => ({
        index,
        file: `frame-${index}.jpg`,
        bytes: FRAME_JPEG.length,
      })),
    },
  };

  await mockAnimatedScenes(page, scenes, manifests);
  await page.addInitScript(() => {
    window.__clipboardWrites = [];
    window.__failClipboardWrite = false;
    class MockClipboardItem {
      constructor(items) {
        this._items = items;
        this.types = Object.keys(items);
      }
      async getType(type) {
        return await this._items[type];
      }
    }
    Object.defineProperty(window, "ClipboardItem", {
      configurable: true,
      writable: true,
      value: MockClipboardItem,
    });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        write: async (items) => {
          if (window.__failClipboardWrite) {
            throw new Error("Clipboard write blocked");
          }
          const resolved = [];
          for (const item of items) {
            const entry = {};
            for (const type of item.types) {
              const blob = await item.getType(type);
              entry[type] = { type: blob?.type || "", size: blob?.size || 0 };
            }
            resolved.push(entry);
          }
          window.__clipboardWrites.push(resolved);
        },
        writeText: async () => {},
      },
    });
  });

  await page.goto("/?locale=en&date=2026-12-03");
  await expect(page.locator("#scene-caption")).toHaveText("A still frame worth pasting.");

  const copyImage = page.locator("#copy-image");
  await expect(copyImage).toBeVisible();
  await expect(copyImage).toBeEnabled();
  await expect(copyImage).toContainText("Copy image");

  await copyImage.click();
  await expect(copyImage).toContainText("Copied");
  await expect.poll(() => page.evaluate(() => window.__clipboardWrites.length)).toBe(1);
  const written = await page.evaluate(() => window.__clipboardWrites[0]);
  expect(written).toHaveLength(1);
  expect(written[0]["image/png"]?.type).toBe("image/png");
  expect(written[0]["image/png"]?.size).toBeGreaterThan(0);

  // Temporary confirmation restores back to the localized action label.
  await expect(copyImage).toContainText("Copy image");

  // Clipboard write errors surface in the #scene-status banner.
  await page.evaluate(() => {
    window.__failClipboardWrite = true;
  });
  await copyImage.click();
  await expect(page.locator("#scene-status")).toContainText(
    "Could not copy the image. Try downloading it instead.",
  );
  await expect(page.locator("#scene-status")).toHaveClass(/\bis-error\b/);

  // Switching locale localizes the button label.
  await page.locator("header #locale").click();
  await page.locator('#locale-menu [data-locale="de"]').click();
  await expect(page.locator("#scene-caption")).toHaveText(MURPHY_38_TEXT);
  await expect(copyImage).toContainText("Bild kopieren");
});

test("default home / disables copy-image when no scene is loaded", async ({
  page,
}) => {
  await mockAnimatedScenes(page, [], {});
  await page.addInitScript(() => {
    class MockClipboardItem {
      constructor(items) {
        this._items = items;
        this.types = Object.keys(items);
      }
    }
    Object.defineProperty(window, "ClipboardItem", {
      configurable: true,
      writable: true,
      value: MockClipboardItem,
    });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { write: async () => {}, writeText: async () => {} },
    });
  });

  await page.goto("/?locale=en");
  await expect(page.locator("#stage-empty")).toBeVisible();
  const copyImage = page.locator("#copy-image");
  await expect(copyImage).toBeVisible();
  await expect(copyImage).toBeDisabled();
});

test("default home / hides copy-image when image clipboard writes are unsupported", async ({
  page,
}) => {
  const scenes = [
    {
      date: "2026-12-03",
      locale: "en",
      fortuneId: "work-9",
      category: "work",
      cow: "bunny",
      think: false,
      styleVersion: "v1",
      assetPrefix: "scenes/v1/en/2026-12-03",
      alt: "Bunny holding a freshly painted card.",
    },
  ];
  const manifests = {
    "en/2026-12-03": {
      ...scenes[0],
      version: 1,
      fortune: "A still frame worth pasting.",
      frames: [],
    },
  };
  await mockAnimatedScenes(page, scenes, manifests);
  await page.addInitScript(() => {
    Object.defineProperty(window, "ClipboardItem", {
      configurable: true,
      writable: true,
      value: undefined,
    });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async () => {} },
    });
  });

  await page.goto("/?locale=en&date=2026-12-03");
  await expect(page.locator("#scene-caption")).toHaveText("A still frame worth pasting.");
  await expect(page.locator("#download-still")).toBeEnabled();
  await expect(page.locator("#copy-image")).toHaveCount(0);
});

test("default home / supports timeline scrubber, beat jumps, replay, stage click, and keyboard shortcuts", async ({
  page,
}) => {
  const scenes = [
    {
      date: "2026-12-02",
      locale: "en",
      fortuneId: "work-1",
      category: "work",
      cow: "bunny",
      think: false,
      styleVersion: "v1",
      assetPrefix: "scenes/v1/en/2026-12-02",
      alt: "Bunny holding a certificate.",
    },
    {
      date: "2026-12-01",
      locale: "en",
      fortuneId: "art-1",
      category: "art",
      cow: "default",
      think: false,
      styleVersion: "v1",
      assetPrefix: "scenes/v1/en/2026-12-01",
      alt: "Cow painting a sunset.",
    },
  ];
  const manifests = {
    "en/2026-12-02": {
      ...scenes[0],
      version: 1,
      fortune: "Always keep a backup carrot.",
      frames: [],
    },
    "en/2026-12-01": {
      ...scenes[1],
      version: 1,
      fortune: "Good things come to those who moo.",
      frames: [],
    },
  };

  await mockAnimatedScenes(page, scenes, manifests);
  await page.goto("/?locale=en");
  await expect(page.locator("#scene-caption")).toHaveText("Always keep a backup carrot.");
  await expect(page.locator("#stage-controls")).toBeVisible();
  await expect(page.locator("#play-label")).toHaveText("Pause");

  // Clicking the stage pauses playback; clicking again resumes.
  await page.locator("#stage-toggle").click();
  await expect(page.locator("#play-label")).toHaveText("Play");

  // Jumping to Beat 3 seeks to 5000 ms (0:05 / 0:10) and marks beat 3 pressed.
  await page.locator("#beat-btn-3").click();
  await expect(page.locator("#beat-btn-3")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#beat-btn-1")).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#scene-time")).toHaveText("0:05 / 0:10");
  await expect(page.locator("#scene-scrubber")).toHaveValue("5000");

  // Scrubbing the range input seeks directly to beat 4 (0:08 / 0:10).
  await page.locator("#scene-scrubber").fill("8000");
  await expect(page.locator("#beat-btn-4")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#scene-time")).toHaveText("0:08 / 0:10");

  // The speed selector defaults to 1x, offers four rates, and keeps the pause state.
  const speed = page.locator("#playback-speed");
  await expect(speed).toHaveValue("1");
  await expect(speed).toHaveAttribute("aria-label", "Playback speed");
  await expect(speed.locator("option")).toHaveCount(4);
  await speed.selectOption("2");
  await expect(speed).toHaveValue("2");
  await expect(page.locator("#play-label")).toHaveText("Play");

  // The chosen speed is remembered for the next visit.
  await page.reload();
  await expect(page.locator("#scene-caption")).toHaveText("Always keep a backup carrot.");
  await expect(page.locator("#playback-speed")).toHaveValue("2");

  // Replay restarts from 0:00 and resumes playback.
  await page.locator("#replay-scene").click();
  await expect(page.locator("#play-label")).toHaveText("Pause");
  await expect(page.locator("#beat-btn-1")).toHaveAttribute("aria-pressed", "true");

  // Blur focused button so global keyboard shortcuts handle Space, 2, R, and ArrowLeft/ArrowRight.
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });

  await page.keyboard.press("Space");
  await expect(page.locator("#play-label")).toHaveText("Play");

  await page.keyboard.press("2");
  await expect(page.locator("#beat-btn-2")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#scene-time")).toHaveText("0:02 / 0:10");

  await page.keyboard.press("r");
  await expect(page.locator("#play-label")).toHaveText("Pause");
  await expect(page.locator("#beat-btn-1")).toHaveAttribute("aria-pressed", "true");

  // ArrowLeft / ArrowRight step between archive dates.
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("#scene-caption")).toHaveText("Good things come to those who moo.");
  await expect(page.locator("#meta-date")).toHaveText("2026-12-01");

  await page.keyboard.press("ArrowRight");
  await expect(page.locator("#scene-caption")).toHaveText("Always keep a backup carrot.");
  await expect(page.locator("#meta-date")).toHaveText("2026-12-02");

  // "Latest" is disabled on the newest scene and returns from an archived date.
  await expect(page.locator("#latest-btn")).toBeDisabled();
  await page.locator("#prev-date").click();
  await expect(page.locator("#meta-date")).toHaveText("2026-12-01");
  await expect(page.locator("#latest-btn")).toBeEnabled();
  await expect(page.locator("#latest-btn")).toHaveText("Latest");
  await page.locator("#latest-btn").click();
  await expect(page.locator("#meta-date")).toHaveText("2026-12-02");
  await expect(page.locator("#latest-btn")).toBeDisabled();
  expect(new URL(page.url()).searchParams.get("date")).toBe("2026-12-02");

  // The T shortcut also returns to the newest scene from an archived date.
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("#meta-date")).toHaveText("2026-12-01");
  await page.keyboard.press("t");
  await expect(page.locator("#meta-date")).toHaveText("2026-12-02");

  // Fullscreen targets the stage frame, stays in sync with the browser, and F toggles it.
  const fullscreen = page.locator("#fullscreen-toggle");
  await expect(fullscreen).toBeVisible();
  await expect(fullscreen).toHaveAttribute("aria-label", "Fullscreen");
  await expect(fullscreen).toHaveAttribute("aria-pressed", "false");
  await fullscreen.click();
  await expect(fullscreen).toHaveAttribute("aria-pressed", "true");
  await expect(fullscreen).toHaveAttribute("aria-label", "Exit fullscreen");
  await expect
    .poll(() => page.evaluate(() => document.fullscreenElement?.id || ""))
    .toBe("stage-frame");
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.keyboard.press("f");
  await expect(fullscreen).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
});

test("default home / < and > shortcuts step playback speed and remember it", async ({ page }) => {
  const scene = {
    date: "2026-12-02",
    locale: "en",
    fortuneId: "work-1",
    category: "work",
    cow: "bunny",
    think: false,
    styleVersion: "v1",
    assetPrefix: "scenes/v1/en/2026-12-02",
    alt: "Bunny holding a certificate.",
  };
  await mockAnimatedScenes(page, [scene], {
    "en/2026-12-02": { ...scene, version: 1, fortune: "Always keep a backup carrot.", frames: [] },
  });
  await page.goto("/?locale=en");
  await expect(page.locator("#scene-caption")).toHaveText("Always keep a backup carrot.");

  const speed = page.locator("#playback-speed");
  const shortcuts = page.locator("#animated-shortcuts");
  await expect(speed).toHaveValue("1");
  await expect(shortcuts).toContainText("<> Playback speed");

  const blur = () =>
    page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
  await blur();

  // > speeds up one step at a time and holds at the fastest rate.
  await page.keyboard.press(">");
  await expect(speed).toHaveValue("1.5");
  await page.keyboard.press(">");
  await expect(speed).toHaveValue("2");
  await page.keyboard.press(">");
  await expect(speed).toHaveValue("2");

  // < slows down and holds at the slowest rate.
  await page.keyboard.press("<");
  await page.keyboard.press("<");
  await page.keyboard.press("<");
  await expect(speed).toHaveValue("0.5");
  await page.keyboard.press("<");
  await expect(speed).toHaveValue("0.5");

  // Modifier combinations are left to the browser.
  await page.keyboard.press("Control+>");
  await page.keyboard.press("Alt+>");
  await page.keyboard.press("Meta+>");
  await expect(speed).toHaveValue("0.5");

  // Form controls keep their own keys.
  await page.locator("#playback-speed").focus();
  await page.keyboard.press(">");
  await expect(speed).toHaveValue("0.5");

  // Open locale menu ignores the shortcut.
  await page.locator("header #locale").click();
  await expect(page.locator("#locale-menu")).toBeVisible();
  await page.keyboard.press(">");
  await expect(speed).toHaveValue("0.5");
  await page.keyboard.press("Escape");
  await expect(page.locator("#locale-menu")).toBeHidden();

  // The shortcut speed is remembered for the next visit.
  await blur();
  await page.keyboard.press(">");
  await expect(speed).toHaveValue("1");
  await page.keyboard.press(">");
  await expect(speed).toHaveValue("1.5");
  await page.reload();
  await expect(page.locator("#scene-caption")).toHaveText("Always keep a backup carrot.");
  await expect(page.locator("#playback-speed")).toHaveValue("1.5");
});

test("default home / supports loop toggle, end-of-scene stop, L shortcut, and persistence", async ({
  page,
}) => {
  const scenes = [
    {
      date: "2026-12-02",
      locale: "en",
      fortuneId: "work-1",
      category: "work",
      cow: "bunny",
      think: false,
      styleVersion: "v1",
      assetPrefix: "scenes/v1/en/2026-12-02",
      alt: "Bunny holding a certificate.",
    },
    {
      date: "2026-12-01",
      locale: "en",
      fortuneId: "art-1",
      category: "art",
      cow: "default",
      think: false,
      styleVersion: "v1",
      assetPrefix: "scenes/v1/en/2026-12-01",
      alt: "Cow painting a sunset.",
    },
  ];
  const manifests = {
    "en/2026-12-02": {
      ...scenes[0],
      version: 1,
      fortune: "Always keep a backup carrot.",
      frames: [],
    },
    "en/2026-12-01": {
      ...scenes[1],
      version: 1,
      fortune: "Good things come to those who moo.",
      frames: [],
    },
  };

  await mockAnimatedScenes(page, scenes, manifests);
  await page.goto("/?locale=en");
  await expect(page.locator("#scene-caption")).toHaveText("Always keep a backup carrot.");

  const loopBtn = page.locator("#loop-toggle");
  await expect(loopBtn).toBeVisible();
  await expect(loopBtn).toHaveAttribute("aria-pressed", "true");
  await expect(loopBtn).toHaveAttribute("aria-label", "Loop");
  await expect(loopBtn).toHaveAttribute("title", "Loop");
  await expect(page.locator("#animated-shortcuts")).toContainText("L Loop");
  await expect(page.locator("#animated-shortcuts")).toContainText("C Copy link");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  ).toBe(true);

  // With loop on, playback wraps back to beat 1 and stays playing.
  await page.locator("#playback-speed").selectOption("2");
  await expect(page.locator("#play-label")).toHaveText("Pause");
  await page.locator("#scene-scrubber").fill("9200");
  await expect(page.locator("#beat-btn-4")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#beat-btn-1")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#play-label")).toHaveText("Pause");

  // Toggling loop off persists across reloads.
  await loopBtn.click();
  await expect(loopBtn).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#play-label")).toHaveText("Pause");
  await page.reload();
  await expect(page.locator("#scene-caption")).toHaveText("Always keep a backup carrot.");
  await expect(loopBtn).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#play-label")).toHaveText("Pause");

  // With loop off, reaching the end stops on the final frame and pauses.
  await page.locator("#scene-scrubber").fill("9600");
  await expect(page.locator("#play-label")).toHaveText("Play");
  await expect(page.locator("#scene-time")).toHaveText("0:10 / 0:10");
  await expect(page.locator("#scene-scrubber")).toHaveValue("10000");
  await expect(page.locator("#beat-btn-4")).toHaveAttribute("aria-pressed", "true");

  // Scrubbing or jumping to a beat while stopped at the end works, and Play continues from there.
  await page.locator("#beat-btn-2").click();
  await expect(page.locator("#play-label")).toHaveText("Play");
  await expect(page.locator("#beat-btn-2")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#scene-time")).toHaveText("0:02 / 0:10");
  await page.locator("#play-toggle").click();
  await expect(page.locator("#play-label")).toHaveText("Pause");
  await expect(page.locator("#beat-btn-2")).toHaveAttribute("aria-pressed", "true");

  // Reaching the end again and pressing Space restarts from 0:00.
  await page.locator("#scene-scrubber").fill("9600");
  await expect(page.locator("#play-label")).toHaveText("Play");
  await expect(page.locator("#scene-time")).toHaveText("0:10 / 0:10");
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.keyboard.press("Space");
  await expect(page.locator("#play-label")).toHaveText("Pause");
  await expect(page.locator("#beat-btn-1")).toHaveAttribute("aria-pressed", "true");

  // L toggles loop, honoring modifier, locale-menu, and interactive-focus guards.
  await page.keyboard.press("Control+l");
  await expect(loopBtn).toHaveAttribute("aria-pressed", "false");

  await page.locator("header #locale").click();
  await expect(page.locator("#locale-menu")).toBeVisible();
  await page.keyboard.press("l");
  await expect(loopBtn).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Escape");
  await expect(page.locator("#locale-menu")).toBeHidden();

  // Focus remains on the locale trigger button, so L stays ignored until blurred.
  await page.keyboard.press("l");
  await expect(loopBtn).toHaveAttribute("aria-pressed", "false");

  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  await page.keyboard.press("l");
  await expect(loopBtn).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("L");
  await expect(loopBtn).toHaveAttribute("aria-pressed", "false");

  // Navigating to another archive scene keeps the loop setting.
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("#scene-caption")).toHaveText("Good things come to those who moo.");
  await expect(loopBtn).toHaveAttribute("aria-pressed", "false");

  // Invalid stored values fall back to loop on.
  await page.evaluate(() => window.localStorage.setItem("webfortune-loop", "invalid"));
  await page.reload();
  await expect(page.locator("#scene-caption")).toHaveText("Good things come to those who moo.");
  await expect(loopBtn).toHaveAttribute("aria-pressed", "true");
});

test("private /studio/ hosts the full-corpus terminal core safely and links to public home", async ({
  page,
}) => {
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api/, "");

    if (path === "/categories") {
      return route.fulfill({ json: ["computers", "wisdom"] });
    }
    if (path === "/cows") {
      return route.fulfill({ json: ["default", "dragon"] });
    }
    if (path === "/cows/dragon") {
      const think = url.searchParams.get("think") === "true";
      return route.fulfill({
        contentType: "text/plain",
        body: think ? "  o\n   o dragon" : "  \\\n   \\ dragon",
      });
    }
    if (path === "/" || path === "") {
      const cat = url.searchParams.get("category") || "";
      if (cat === "computers") {
        return route.fulfill({
          contentType: "text/plain",
          headers: { "x-fortune-id": "computers-7" },
          body: "<img src=x onerror=alert(1)>",
        });
      }
      return route.fulfill({
        contentType: "text/plain",
        headers: { "x-fortune-id": "wisdom-1" },
        body: "A quiet cow thinks twice.",
      });
    }
    if (path === "/studio/drafts" && req.method() === "GET") {
      return route.fulfill({ json: { drafts: [] } });
    }
    if (path === "/studio/beats" && req.method() === "POST") {
      return route.fulfill({ status: 404, json: { error: "disabled in test" } });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  await page.goto("/studio/");
  await expect(page.locator("header .source-link")).toHaveAttribute("href", "../");
  await expect(page.locator("#studio-cow")).toContainText("A quiet cow thinks twice.");
  await expect(page.locator("#studio-command")).toHaveText("$ fortune | cowsay");

  await page.locator("#cow-style").selectOption("dragon");
  await expect(page.locator("#studio-cow")).toContainText("dragon");
  await expect(page.locator("#studio-command")).toHaveText("$ fortune | cowsay -f dragon");

  await page.locator("#think-toggle").click();
  await expect(page.locator("#think-toggle")).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("#studio-command")).toHaveText("$ fortune | cowthink -f dragon");

  await page.locator("#category").selectOption("computers");
  await expect(page.locator("#studio-fortune-id")).toHaveText("computers-7");
  await expect(page.locator("#studio-cow")).toContainText("<img src=x onerror=alert(1)>");
  await expect(page.locator("#studio-cow img")).toHaveCount(0);
});

test("private /studio/ creates a draft, uploads 4 JPEGs, reviews, and publishes", async ({
  page,
}) => {
  const drafts = new Map();
  let publishedPayload = null;

  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api/, "");

    if (path === "/categories") return route.fulfill({ json: ["murphy"] });
    if (path === "/cows") return route.fulfill({ json: ["default", "kangaroo"] });
    if (path.startsWith("/cows/")) {
      return route.fulfill({ contentType: "text/plain", body: "  (oo)\n" });
    }
    if (path === "/" || path === "") {
      return route.fulfill({
        contentType: "text/plain",
        headers: { "x-fortune-id": "murphy-38" },
        body: MURPHY_38_TEXT,
      });
    }
    if (path === "/studio/drafts" && req.method() === "GET") {
      return route.fulfill({ json: { drafts: [...drafts.values()] } });
    }
    if (path === "/studio/drafts" && req.method() === "POST") {
      if (!(req.headers()["content-type"] || "").startsWith("application/json")) {
        return route.fulfill({ status: 415, json: { error: "Content-Type must be application/json." } });
      }
      const body = req.postDataJSON();
      const draft = {
        jobId: "draft-20261201-abcd1234",
        status: "awaiting_frames",
        createdAt: "2026-12-01T12:00:00Z",
        locale: body.locale,
        fortuneId: body.fortuneId,
        category: "murphy",
        cow: body.cow,
        think: Boolean(body.think),
        fortune: MURPHY_38_TEXT,
        styleVersion: "v1",
        beats: body.beats,
        alt: body.alt,
        shakeBeat: body.shakeBeat,
        framesUploaded: [],
      };
      drafts.set(draft.jobId, draft);
      return route.fulfill({ status: 201, json: draft });
    }
    const frameMatch = path.match(/^\/studio\/drafts\/([^/]+)\/frame\/([1-4])$/);
    if (frameMatch && req.method() === "PUT") {
      if (!(req.headers()["content-type"] || "").startsWith("image/jpeg")) {
        return route.fulfill({ status: 415, json: { error: "Content-Type must be image/jpeg." } });
      }
      const draft = drafts.get(frameMatch[1]);
      const n = Number(frameMatch[2]);
      if (!draft.framesUploaded.includes(n)) {
        draft.framesUploaded.push(n);
        draft.framesUploaded.sort();
      }
      if (draft.framesUploaded.length === 4) draft.status = "draft_ready";
      return route.fulfill({ json: draft });
    }
    if (frameMatch && req.method() === "GET") {
      return route.fulfill({ contentType: "image/jpeg", body: FRAME_JPEG });
    }
    const publishMatch = path.match(/^\/studio\/drafts\/([^/]+)\/publish$/);
    if (publishMatch && req.method() === "POST") {
      if (!(req.headers()["content-type"] || "").startsWith("application/json")) {
        return route.fulfill({ status: 415, json: { error: "Content-Type must be application/json." } });
      }
      const draft = drafts.get(publishMatch[1]);
      const body = req.postDataJSON();
      publishedPayload = { jobId: draft.jobId, date: body.date };
      draft.status = "published";
      draft.publishedDate = body.date;
      return route.fulfill({
        json: {
          entry: {
            date: body.date,
            locale: draft.locale,
            fortuneId: draft.fortuneId,
            category: draft.category,
            cow: draft.cow,
          },
          manifest: { ...draft, date: body.date },
        },
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  await page.goto("/studio/");
  await expect(page.locator("#studio-fortune-id")).toHaveText("murphy-38");
  await expect(page.locator("#eligibility-pill")).toHaveText("Eligible");

  await page.locator("#locale").selectOption("de");
  await page.locator("#cow-style").selectOption("kangaroo");
  await page.locator("#beat-1").fill("Kangaroo drives mustard 4x4 onto trail.");
  await page.locator("#beat-2").fill("Wheels splash into deep mud.");
  await page.locator("#beat-3").fill("Jeep sinks to the axles.");
  await page.locator("#beat-4").fill("Tiny tow truck stranded across ravine.");
  await page.locator("#alt-text").fill("Kangaroo in a yellow 4x4 stuck in mud.");
  await page.locator("#create-draft-btn").click();

  await expect(page.locator("#draft-inspector")).toBeVisible();
  await expect(page.locator("#publish-draft-btn")).toBeDisabled();

  for (let n = 1; n <= 4; n += 1) {
    await page.locator(`input[data-frame="${n}"]`).setInputFiles({
      name: `frame-${n}.jpg`,
      mimeType: "image/jpeg",
      buffer: FRAME_JPEG,
    });
    await expect(page.locator(`#frame-state-${n}`)).toHaveText("Uploaded");
  }

  for (const box of await page.locator(".review-check").all()) {
    await box.check();
  }
  await page.locator("#publish-date").fill("2026-12-01");
  await expect(page.locator("#publish-draft-btn")).toBeEnabled();
  await page.locator("#publish-draft-btn").click();

  await expect(page.locator("#inspector-message")).toContainText(
    "Published de/2026-12-01 (murphy-38).",
  );
  expect(publishedPayload).toEqual({
    jobId: "draft-20261201-abcd1234",
    date: "2026-12-01",
  });
});

test("private /studio/ auto-prefills beat sheet via Workers AI and regenerates on demand", async ({
  page,
}) => {
  const beatRequests = [];

  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^\/api/, "");

    if (path === "/categories") return route.fulfill({ json: ["murphy"] });
    if (path === "/cows") return route.fulfill({ json: ["default", "kangaroo"] });
    if (path.startsWith("/cows/")) {
      return route.fulfill({ contentType: "text/plain", body: "  (oo)\n" });
    }
    if (path === "/" || path === "") {
      return route.fulfill({
        contentType: "text/plain",
        headers: { "x-fortune-id": "murphy-38" },
        body: MURPHY_38_TEXT,
      });
    }
    if (path === "/studio/drafts" && req.method() === "GET") {
      return route.fulfill({ json: { drafts: [] } });
    }
    if (path === "/studio/beats" && req.method() === "POST") {
      if (!(req.headers()["content-type"] || "").startsWith("application/json")) {
        return route.fulfill({ status: 415, json: { error: "Content-Type must be application/json." } });
      }
      const body = req.postDataJSON();
      beatRequests.push(body);
      if (body.regenerate) {
        return route.fulfill({
          json: {
            beats: [
              "Cream cow revs a bright red off-road jeep at the pine trailhead.",
              "Tires spray golden leaves and puddles along the ridge.",
              "The jeep lurches nose-first into a wide muddy bog.",
              "Cow holds a tiny toy shovel while a tow truck shrugs from afar.",
            ],
            alt: "Storybook cow stuck in a deep mud bog in an off-road jeep.",
            shakeBeat: 4,
          },
        });
      }
      return route.fulfill({
        json: {
          beats: [
            "Cream cow adjusts goggles inside a mustard 4x4 on a sunny trail.",
            "Mud splashes across the fenders as the trail narrows.",
            "The 4x4 sinks to its axles in slick mud.",
            "Cow stares across a ravine at a stranded tow truck.",
          ],
          alt: "Cartoon cow in a yellow 4x4 stuck far from any tow truck.",
          shakeBeat: 3,
        },
      });
    }
    return route.fulfill({ status: 404, body: "Not found" });
  });

  await page.goto("/studio/");
  await expect(page.locator("#studio-fortune-id")).toHaveText("murphy-38");
  await expect(page.locator("#beat-1")).toHaveValue(
    "Cream cow adjusts goggles inside a mustard 4x4 on a sunny trail.",
  );
  await expect(page.locator("#beat-4")).toHaveValue(
    "Cow stares across a ravine at a stranded tow truck.",
  );
  await expect(page.locator("#alt-text")).toHaveValue(
    "Cartoon cow in a yellow 4x4 stuck far from any tow truck.",
  );
  await expect(page.locator("#shake-beat")).toHaveValue("3");
  expect(beatRequests[0]).toEqual({
    locale: "en",
    fortuneId: "murphy-38",
    cow: "default",
    think: false,
    regenerate: false,
  });

  await page.locator("#prefill-beats-btn").click();
  await expect(page.locator("#beat-1")).toHaveValue(
    "Cream cow revs a bright red off-road jeep at the pine trailhead.",
  );
  await expect(page.locator("#alt-text")).toHaveValue(
    "Storybook cow stuck in a deep mud bog in an off-road jeep.",
  );
  await expect(page.locator("#shake-beat")).toHaveValue("4");
  expect(beatRequests.at(-1)?.regenerate).toBe(true);
});
