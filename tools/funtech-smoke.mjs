#!/usr/bin/env node
import { chromium } from "playwright";
const [base, api] = process.argv.slice(2);
const expected = process.env.RELEASE_COMMIT || process.env.GITHUB_SHA;
let lastError;
for (let i = 0; i < 6; i++) {
  try {
    const r = await fetch(base + "/funtech-release.json", { headers: { "user-agent": "funtech-ci", "cache-control": "no-cache" }, signal: AbortSignal.timeout(15000) });
    const data = await r.json();
    if (!r.ok || data.commit !== expected) throw Error("Release has not propagated");
    const entry = await fetch(base + "/", { headers: { "user-agent": "funtech-ci", "cache-control": "no-cache" }, signal: AbortSignal.timeout(15000) });
    if (!entry.ok || !entry.headers.get("content-type")?.includes("text/html")) throw Error("Entry is not ready: " + entry.status);
    if (api) {
      const ar = await fetch(base + api, { signal: AbortSignal.timeout(15000) });
      if (!ar.ok || !ar.headers.get("content-type")?.includes("json")) throw Error(api + " HTTP " + ar.status);
      await ar.json();
    }
    lastError = null; break;
  } catch (e) { lastError = e; await new Promise(r => setTimeout(r, 5000)); }
}
if (lastError) throw lastError;
const browser = await chromium.launch({ headless: true });
try {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    const page = await browser.newPage({ viewport, locale: "ru-RU", isMobile: viewport.width < 500, hasTouch: viewport.width < 500 });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("response", r => {
      if (r.status() >= 400 && r.url().startsWith(base) && ["script", "stylesheet", "document"].includes(r.request().resourceType())) errors.push(r.status() + " " + r.url());
    });
    const r = await page.goto(base, { waitUntil: "domcontentloaded", timeout: 30000 });
    if (!r?.ok()) throw Error("Entry HTTP " + r?.status());
    await page.waitForFunction(() => document.body && (document.body.innerText.trim().length > 10 || document.querySelector("canvas")), null, { timeout: 20000 });
    await page.waitForTimeout(1000);
    if (errors.length) throw Error(errors.join("; "));
    await page.close();
  }
} finally { await browser.close(); }
console.log("Verified", expected.slice(0, 12), base);
