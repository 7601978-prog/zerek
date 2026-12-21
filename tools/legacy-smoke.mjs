import assert from "node:assert/strict";
import postcss from "postcss";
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
  // Exercise the CSS and font capabilities that early TV browsers lack.
  await page.route("**/*", async route => {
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
  await page.getByRole("button", { name: /играть одному/i }).waitFor();
  await page.evaluate(() => document.fonts.ready);
  assert.ok(await page.evaluate(() => [...document.fonts].some(font =>
    font.status === "loaded" && font.family.replace(/['"]/g, "") === "Rubik TV")), "static WOFF font loaded");
  assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight + 1 &&
    document.documentElement.scrollWidth <= innerWidth + 1), "legacy main menu fits the display");
  await page.getByRole("button", { name: /задание дня/i }).click();
  const intro = page.getByRole("button", { name: /понятно, начинаем/i });
  if (await intro.isVisible()) await intro.click();
  await page.locator(".ans button").first().waitFor({ state: "visible" });
  await page.locator(".ans button").first().click();
  assert.deepEqual(errors, [], "legacy browser runtime");
  console.log("Legacy TV: menu, daily quiz and answer executed.");
} finally { await browser.close(); }
