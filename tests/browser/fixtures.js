import { test as base, expect } from "@playwright/test";

const cspViolation = /content security policy/i;

// Fails the test when Chromium reports a CSP violation during the existing
// flows. Playwright runs against `vite preview` of the production build, which
// sends the exact policy file the Worker uses.
export const test = base.extend({
  page: async ({ page }, use) => {
    const violations = [];
    const record = (message) => {
      const text = message.text();
      if (cspViolation.test(text)) violations.push(text);
    };
    await page.addInitScript(() => {
      window.__cspViolations = [];
      document.addEventListener("securitypolicyviolation", (event) => {
        window.__cspViolations.push(
          `${event.effectiveDirective}: ${event.blockedURI || event.disposition}`,
        );
      });
    });
    page.on("console", record);
    await use(page);
    const domViolations = await page
      .evaluate(() => window.__cspViolations || [])
      .catch(() => []);
    const allViolations = [...domViolations, ...violations];
    expect(
      allViolations,
      `CSP violations:\n${allViolations.join("\n")}`,
    ).toEqual([]);
  },
});

function jpegSegment(marker, payload) {
  const len = payload.length + 2;
  return Buffer.concat([
    Buffer.from([0xff, marker, (len >> 8) & 0xff, len & 0xff]),
    payload,
  ]);
}

// Valid, browser-decodable 1080x1920 baseline JPEG
// (SOI + APP0 + DQT + SOF0 + DHT + SOS + 32,400 solid blocks + EOI).
export const FRAME_JPEG = Buffer.concat([
  Buffer.from([0xff, 0xd8]),
  jpegSegment(
    0xe0,
    Buffer.from([
      0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01,
      0x00, 0x00,
    ]),
  ),
  jpegSegment(0xdb, Buffer.concat([Buffer.from([0x00]), Buffer.alloc(64, 16)])),
  jpegSegment(
    0xc0,
    Buffer.from([0x08, 0x07, 0x80, 0x04, 0x38, 0x01, 0x01, 0x11, 0x00]),
  ),
  jpegSegment(0xc4, Buffer.from([0x00, 0x01, ...new Array(15).fill(0), 0x00])),
  jpegSegment(0xc4, Buffer.from([0x10, 0x01, ...new Array(15).fill(0), 0x00])),
  jpegSegment(0xda, Buffer.from([0x01, 0x01, 0x00, 0x00, 0x3f, 0x00])),
  Buffer.alloc(((1080 / 8) * (1920 / 8) * 2) / 8, 0),
  Buffer.from([0xff, 0xd9]),
]);

export { expect };
