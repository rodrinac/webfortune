import { showFortuneOptions, test, expect } from "./fixtures.js";

const DEFAULT_SPEECH_COW = [
  "        \\   ^__^",
  "         \\  (oo)\\_______",
  "            (__)\\       )\\/\\",
  "                ||----w |",
  "                ||     ||",
].join("\n");

const DEFAULT_THINK_COW = [
  "        o   ^__^",
  "         o  (oo)\\_______",
  "            (__)\\       )\\/\\",
  "                ||----w |",
  "                ||     ||",
].join("\n");

const TUX_SPEECH = ["   \\", "    \\   \\", "     tux /\\"].join("\n");

const TUX_THINK = ["   o", "    o   \\", "     tux /\\"].join("\n");

const FORTUNES = {
  "general-0": "A quiet cow.",
  "general-1": "Another quiet cow.",
  "markup-0": "<img src=x onerror=alert(1)>",
};

async function mockApi(
  page,
  {
    failThinkCow = false,
    initialFortune = "general-0",
    holdAfterFirst = false,
    randomFortunes,
  } = {},
) {
  const fortuneRequests = [];
  const cowRequests = [];
  const pending = [];
  const randomOrder = randomFortunes ?? [initialFortune, "general-1"];
  let randomCursor = 0;

  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path.endsWith("locales"))
      return route.fulfill({
        json: [
          { id: "en", name: "English" },
          { id: "de", name: "Deutsch" },
          { id: "es", name: "Español" },
          { id: "pt", name: "Português" },
        ],
      });
    if (path.endsWith("categories"))
      return route.fulfill({ json: ["love", "wisdom"] });
    if (path.endsWith("/cows"))
      return route.fulfill({ json: ["default", "tux"] });
    if (path.endsWith("/cows/default") || path.endsWith("/cows/tux")) {
      cowRequests.push(`${path}${url.search}`);
      const think = url.searchParams.get("think") === "true";
      if (think && failThinkCow)
        return route.fulfill({ status: 503, body: "Failed to load cows.\n" });
      const body = path.endsWith("/cows/tux")
        ? think
          ? TUX_THINK
          : TUX_SPEECH
        : think
          ? DEFAULT_THINK_COW
          : DEFAULT_SPEECH_COW;
      return route.fulfill({ contentType: "text/plain; charset=utf-8", body });
    }
    if (/\/cows\/[^/]+$/.test(path))
      return route.fulfill({ status: 404, body: "Cow not found.\n" });

    fortuneRequests.push(url.search);
    if (holdAfterFirst && fortuneRequests.length > 1)
      await new Promise((resolve) => pending.push(resolve));

    const requested = url.searchParams.get("fortune");
    const id =
      requested && FORTUNES[requested]
        ? requested
        : randomOrder[randomCursor++ % randomOrder.length];
    return route.fulfill({
      contentType: "text/plain; charset=utf-8",
      headers: {
        "x-fortune-id": id,
        "access-control-expose-headers": "x-fortune-id",
      },
      body: FORTUNES[id],
    });
  });

  return {
    fortuneRequests,
    cowRequests,
    pending,
    release() {
      while (pending.length) pending.shift()();
    },
  };
}

async function installClipboardAndShare(page) {
  await page.addInitScript(() => {
    window.__copiedText = "";
    window.__shares = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text) => {
          window.__copiedText = text;
        },
      },
    });
    Object.defineProperty(navigator, "share", {
      configurable: true,
      writable: true,
      value: async (data) => {
        window.__shares.push({
          title: data?.title,
          text: data?.text,
          url: data?.url,
        });
      },
    });
  });
}

test("thought bubble switch redraws, syncs URL without fetching a new fortune, and shares", async ({
  page,
}) => {
  const { fortuneRequests, cowRequests } = await mockApi(page);
  await installClipboardAndShare(page);
  await page.goto("/");

  await expect(page.locator("#fortune-text")).toHaveText("A quiet cow.");
  await expect(page.locator("#more-options")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await expect(page.locator("#fortune-options")).toHaveAttribute("hidden", "");
  await expect(page.getByRole("switch", { name: "Thought bubble" })).toHaveCount(
    0,
  );
  await expect(page.locator("#command")).toHaveText("fortune | cowsay");
  await expect(page.locator("#cow")).toContainText("< A quiet cow. >");
  await expect(page.locator("#cow")).toContainText("        \\   ^__^");
  expect(new URL(page.url()).search).toBe("?fortune=general-0");

  await showFortuneOptions(page);
  const thinkSwitch = page.getByRole("switch", { name: "Thought bubble" });
  await expect(thinkSwitch).toBeVisible();
  await expect(thinkSwitch).toHaveAttribute("aria-checked", "false");

  const isMobile = test.info().project.name.startsWith("mobile-");
  const dailyBox = await page.locator(".daily-field").boundingBox();
  const thinkBox = await page.locator(".think-field").boundingBox();
  const actionsBox = await page.locator(".actions").boundingBox();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  if (isMobile) {
    expect(thinkBox.y).toBeGreaterThanOrEqual(dailyBox.y + dailyBox.height - 1);
    expect(actionsBox.y).toBeGreaterThanOrEqual(
      thinkBox.y + thinkBox.height - 1,
    );
  } else {
    expect(Math.abs(thinkBox.y - dailyBox.y)).toBeLessThan(2);
    expect(thinkBox.x).toBeGreaterThanOrEqual(dailyBox.x + dailyBox.width);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollHeight <= window.innerHeight,
      ),
    ).toBe(true);
  }

  const historyLength = await page.evaluate(() => history.length);
  const fortunesBeforeToggle = fortuneRequests.length;
  await thinkSwitch.click();

  await expect(thinkSwitch).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("#command")).toHaveText("fortune | cowthink");
  await expect(page.locator("#cow")).toContainText("( A quiet cow. )");
  await expect(page.locator("#cow")).toContainText("        o   ^__^");
  await expect(page.locator("#cow")).toContainText("         o  (oo)\\_______");
  await expect(page.locator("#cow")).not.toContainText("< A quiet cow. >");
  await expect
    .poll(() => page.evaluate(() => location.search))
    .toBe("?think=true&fortune=general-0");
  expect(fortuneRequests).toHaveLength(fortunesBeforeToggle);
  expect(cowRequests.at(-1)).toMatch(/\/cows\/default\?think=true$/);
  expect(await page.evaluate(() => history.length)).toBe(historyLength);

  await page.locator("#copy").click();
  await expect
    .poll(() => page.evaluate(() => window.__copiedText))
    .toBe("A quiet cow.\n\nhttp://127.0.0.1:5173/?think=true&fortune=general-0");

  await page.locator("#share").click();
  await expect.poll(() => page.evaluate(() => window.__shares.length)).toBe(1);
  expect(await page.evaluate(() => window.__shares[0])).toEqual({
    title: "webfortune",
    text: "A quiet cow.",
    url: "http://127.0.0.1:5173/?think=true&fortune=general-0",
  });

  await page.selectOption("#cow-style", "tux");
  await expect(page.locator("#command")).toHaveText("fortune | cowthink -f tux");
  await expect(page.locator("#cow")).toContainText("   o\n    o   \\\n     tux /\\");
  expect(cowRequests.at(-1)).toMatch(/\/cows\/tux\?think=true$/);
  await expect
    .poll(() => page.evaluate(() => location.search))
    .toBe("?cow=tux&think=true&fortune=general-0");

  await thinkSwitch.click();
  await expect(thinkSwitch).toHaveAttribute("aria-checked", "false");
  await expect(page.locator("#command")).toHaveText("fortune | cowsay -f tux");
  await expect(page.locator("#cow")).toContainText("< A quiet cow. >");
  await expect(page.locator("#cow")).toContainText("   \\\n    \\   \\\n     tux /\\");
  expect(cowRequests.at(-1)).toMatch(/\/cows\/tux$/);
  await expect
    .poll(() => page.evaluate(() => location.search))
    .toBe("?cow=tux&fortune=general-0");
  expect(fortuneRequests).toHaveLength(fortunesBeforeToggle);
  expect(await page.evaluate(() => history.length)).toBe(historyLength);
});

test("restores think=true from URL while collapsed, ignores invalid values, and localizes label", async ({
  page,
}) => {
  const { fortuneRequests, cowRequests } = await mockApi(page);
  await page.goto("/?think=true&fortune=general-0");

  await expect(page.locator("#more-options")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await expect(page.locator("#fortune-options")).toHaveAttribute("hidden", "");
  await expect(page.locator("#think")).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("#command")).toHaveText("fortune | cowthink");
  await expect(page.locator("#cow")).toContainText("( A quiet cow. )");
  await expect(page.locator("#cow")).toContainText("        o   ^__^");
  expect(cowRequests.at(-1)).toMatch(/\/cows\/default\?think=true$/);
  expect(fortuneRequests.at(-1)).not.toContain("think=");
  expect(new URL(page.url()).search).toBe("?think=true&fortune=general-0");

  const labels = {
    de: "Gedankenblase",
    es: "Bocadillo de pensamiento",
    pt: "Balão de pensamento",
    en: "Thought bubble",
  };
  for (const [locale, label] of Object.entries(labels)) {
    await page.goto(`/?locale=${locale}&think=true`);
    await expect(page.locator("#think-label")).toHaveText(label);
    await expect(page.locator("#think")).toHaveAttribute("aria-checked", "true");
  }

  for (const search of [
    "?think=false&fortune=general-0",
    "?think=TRUE&fortune=general-0",
    "?think=1&fortune=general-0",
    "?think=&fortune=general-0",
    "?think=true&think=true&fortune=general-0",
    "?think=yes&fortune=general-0",
  ]) {
    await page.goto(search);
    await expect(page.locator("#more-options")).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await expect(page.locator("#think")).toHaveAttribute("aria-checked", "false");
    await expect(page.locator("#command")).toHaveText("fortune | cowsay");
    await expect(page.locator("#cow")).toContainText("< A quiet cow. >");
    expect(new URL(page.url()).search).not.toContain("think=");
  }
  expect(new URL(page.url()).search).toBe("?fortune=general-0");
});

test("popstate restores thought bubble mode even when the cow does not change", async ({
  page,
}) => {
  await mockApi(page, { randomFortunes: ["general-1"] });
  await page.goto("/?think=true&fortune=general-0");
  await expect(page.locator("#cow")).toContainText("( A quiet cow. )");
  await expect(page.locator("#cow")).toContainText("        o   ^__^");

  await page.getByRole("button", { name: "Another fortune" }).click();
  await expect(page.locator("#fortune-text")).toHaveText("Another quiet cow.");
  await expect
    .poll(() => page.evaluate(() => location.search))
    .toBe("?think=true&fortune=general-1");

  await showFortuneOptions(page);
  await page.getByRole("switch", { name: "Thought bubble" }).click();
  await expect(page.locator("#command")).toHaveText("fortune | cowsay");
  await expect(page.locator("#cow")).toContainText("< Another quiet cow. >");
  await expect
    .poll(() => page.evaluate(() => location.search))
    .toBe("?fortune=general-1");

  await page.goBack();
  await expect(page.locator("#fortune-text")).toHaveText("A quiet cow.");
  await expect(page.locator("#think")).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("#command")).toHaveText("fortune | cowthink");
  await expect(page.locator("#cow")).toContainText("( A quiet cow. )");
  await expect(page.locator("#cow")).toContainText("        o   ^__^");

  await page.goForward();
  await expect(page.locator("#fortune-text")).toHaveText("Another quiet cow.");
  await expect(page.locator("#think")).toHaveAttribute("aria-checked", "false");
  await expect(page.locator("#command")).toHaveText("fortune | cowsay");
  await expect(page.locator("#cow")).toContainText("< Another quiet cow. >");
  await expect(page.locator("#cow")).toContainText("        \\   ^__^");
});

test("renders HTML-like fortunes as text in think mode, falls back on cow error, and disables while busy", async ({
  page,
}) => {
  const api = await mockApi(page, {
    failThinkCow: true,
    initialFortune: "markup-0",
    holdAfterFirst: true,
    randomFortunes: ["general-1"],
  });
  await page.goto("/?think=true&fortune=markup-0");

  await expect(page.locator("#fortune-text")).toHaveText(FORTUNES["markup-0"]);
  await expect(page.locator("#cow")).toContainText(
    "( <img src=x onerror=alert(1)> )",
  );
  await expect(page.locator("#cow")).toContainText("        o   ^__^");
  await expect(page.locator("#cow")).toContainText("         o  (oo)\\_______");
  await expect(page.locator("#cow img, #cow script, #cow svg")).toHaveCount(0);

  await showFortuneOptions(page);
  const thinkSwitch = page.getByRole("switch", { name: "Thought bubble" });
  await expect(thinkSwitch).toBeEnabled();

  await page.getByRole("button", { name: "Another fortune" }).click();
  await expect(thinkSwitch).toBeDisabled();
  await expect.poll(() => api.pending.length).toBe(1);
  api.release();
  await expect(page.locator("#fortune-text")).toHaveText("Another quiet cow.");
  await expect(thinkSwitch).toBeEnabled();
});
