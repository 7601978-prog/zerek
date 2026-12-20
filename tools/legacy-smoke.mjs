import assert from "node:assert/strict";
import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}) });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 },
    userAgent: "Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.41 Safari/537.41", locale: "ru-RU" });
  await page.addInitScript(() => {
    // Representative missing ES2015/DOM APIs on older TVs. Syntax itself is separately validated as ES5.
    for (const [object, key] of [[window, "Promise"], [window, "fetch"], [window, "URLSearchParams"], [Array.prototype, "includes"], [Object, "assign"], [Object, "entries"], [window, "CSS"], [Element.prototype, "closest"]]) {
      Object.defineProperty(object, key, { value: undefined, configurable: true, writable: true });
    }
  });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto(process.argv[2] + "/?lang=ru&device=tv", { waitUntil: "load" });
  await page.getByRole("button", { name: /играть одному/i }).waitFor();
  await page.getByRole("button", { name: /задание дня/i }).click();
  const intro = page.getByRole("button", { name: /понятно, начинаем/i });
  if (await intro.isVisible()) await intro.click();
  await page.locator(".ans button").first().waitFor({ state: "visible" });
  await page.locator(".ans button").first().click();
  assert.deepEqual(errors, [], "legacy browser runtime");
  console.log("Legacy TV: menu, daily quiz and answer executed.");
} finally { await browser.close(); }
