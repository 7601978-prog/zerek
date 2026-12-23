import assert from "node:assert/strict";
import postcss from "postcss";
import { chromium } from "playwright";
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME ? { executablePath: process.env.CHROME } : {}) });
const profiles = [
  { name: "LG legacy", width: 1280, height: 720, legacy: true, userAgent: "Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.41 Safari/537.41" },
  { name: "Sony BRAVIA legacy", width: 1280, height: 720, legacy: true, userAgent: "Mozilla/5.0 (Linux; U; BRAVIA; en-US) AppleWebKit/537.36 Opera TV/2.0 Vewd Safari/537.36" },
  { name: "Sony Vewd with browser bar", width: 1280, height: 620, legacy: true, userAgent: "Mozilla/5.0 (Linux; Android 7.0; BRAVIA 4K) AppleWebKit/537.36 Chrome/58.0 Safari/537.36 Vewd" },
  { name: "Sony Google TV", width: 1920, height: 1080, legacy: false, userAgent: "Mozilla/5.0 (Linux; Android 12; BRAVIA 4K Google TV) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36" },
];
try {
  for (const {name, width, height, legacy, userAgent} of profiles) {
    const page = await browser.newPage({ viewport: { width, height }, userAgent, locale: "ru-RU" });
    if (legacy) await page.addInitScript(() => {
      // Representative missing ES2015/DOM APIs on older TVs. Syntax itself is separately validated as ES5.
      for (const [object, key] of [[window, "Promise"], [window, "fetch"], [window, "URLSearchParams"], [Array.prototype, "includes"], [Object, "assign"], [Object, "entries"], [window, "CSS"], [Element.prototype, "closest"]]) {
        Object.defineProperty(object, key, { value: undefined, configurable: true, writable: true });
      }
    });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    // Exercise the CSS and font capabilities that early TV browsers lack.
    if (legacy) await page.route("**/*", async route => {
      const request = route.request();
      const url = request.url();
      if (/\.woff2(?:\?|$)/i.test(url)) return route.abort();
      const type = request.resourceType();
      if (type !== "document" && type !== "stylesheet") return route.continue();
      const response = await route.fetch();
      const strip = source => {
        const css = postcss.parse(source);
        css.walkDecls(decl => {
          if (decl.prop.startsWith("--") || /\b(var|min|max|clamp)\(/.test(decl.value) ||
              /\d(?:dvh|dvw|svh|svw|lvh|lvw|cqw|cqh)\b/.test(decl.value) ||
              /^(?:inset(?:-|$)|gap$|grid-)/.test(decl.prop) || decl.prop.endsWith("-gap") ||
              decl.prop === "aspect-ratio" || (decl.prop === "display" && /^(?:grid|inline-grid|contents)$/.test(decl.value))) decl.remove();
        });
        css.walkRules(rule => { if (/:has\(|:is\(|:where\(|:focus-visible/.test(rule.selector)) rule.remove(); });
        return css.toString();
      };
      let body = await response.text();
      body = type === "stylesheet" ? strip(body) : body.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi,
        (match, css) => match.replace(css, strip(css)));
      return route.fulfill({ response, body });
    });
    await page.goto(process.argv[2] + "/?lang=ru&device=tv", { waitUntil: "load" });
    await page.getByRole("button", { name: /быстрая игра/i }).waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await page.evaluate(() => [...document.fonts].some(font =>
      font.status === "loaded" && font.family.replace(/['"]/g, "") === "Rubik TV")), "static WOFF font loaded");
    const fits = async locator => {
      const rect = await locator.boundingBox();
      assert.ok(rect && rect.x >= 0 && rect.y >= 0 && rect.x + rect.width <= width + 1 && rect.y + rect.height <= height + 1,
        `${name}: control ${await locator.textContent()} is fully on screen: ${JSON.stringify(rect)}`);
    };
    assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1 &&
      document.documentElement.scrollWidth <= innerWidth + 1), `${name}: main menu fits the display`);
    const menu = page.locator(".tv-main .tile, .tv-secondary .tile");
    assert.equal(await menu.count(), 6);
    for (const tile of await menu.all()) await fits(tile);
    await page.getByRole("button", { name: /задание дня/i }).click();
    const intro = page.getByRole("button", { name: /понятно, начинаем/i });
    if (await intro.isVisible()) await intro.click();
    await page.locator(".ans button").first().waitFor({ state: "visible" });
    // The game ignores answers during the first 0.7 s of a question.
    await page.waitForTimeout(800);
    await page.locator(".ans button").first().click();
    const next = page.locator("#next");
    await next.waitFor({ state: "visible" });
    // The remote must be able to see and focus Next immediately after the answer.
    await fits(next);
    await next.click();
    await page.locator(".qcard .num").filter({ hasText: /^2\s*\// }).waitFor();
    assert.deepEqual(errors, [], `${name}: browser runtime`);
    console.log(`${name}: menu, daily quiz, answer and next question fit the display.`);
    await page.close();
  }
} finally { await browser.close(); }
