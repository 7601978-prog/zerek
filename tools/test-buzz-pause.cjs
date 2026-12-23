const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.FUNTECH_PLAYWRIGHT || 'playwright');
const root = path.resolve(process.argv[2] || 'public'), origin = 'http://localhost:18771';
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff', '.json': 'application/json', '.png': 'image/png' };

(async () => {
  const browser = await chromium.launch(process.env.FUNTECH_CHROME ? { executablePath: process.env.FUNTECH_CHROME } : {});
  try {
    async function open(tv = false) {
      const context = await browser.newContext({ viewport: tv ? { width: 1280, height: 720 } : { width: 390, height: 844 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
      const page = await context.newPage(), errors = [];
      page.setDefaultTimeout(5000);
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.abort();
        const file = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
        if (file.startsWith(root + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) return route.fulfill({ path: file, contentType: mime[path.extname(file)] || 'application/octet-stream' });
        return route.fulfill({ status: 404, body: '' });
      });
      await page.addInitScript(() => localStorage.setItem('bilgir:v1', JSON.stringify({ mute: true, lang: 'en', help: { pbuzz: 1 }, names: ['Player A', 'Player B'] })));
      const time = new Date('2026-12-22T00:00:00Z');
      await page.clock.install({ time });
      await page.clock.pauseAt(new Date(time.getTime() + 1000));
      await page.goto(origin + (tv ? '/?device=tv' : '/'));
      if (tv) assert.equal(await page.locator('html').getAttribute('data-ft-device'), 'tv');
      const click = selector => page.locator(selector).evaluate(button => button.click());
      await page.evaluate(()=>go('party')); // Legacy local mechanics remain regression-tested.

      await click('#pm [data-m="buzz"]');
      await click('#pgo');
      assert.equal(await page.locator('.cnt').textContent(), '3');
      return { context, page, errors, click };
    }
    const tick = (p, ms) => p.clock.runFor(ms);
    const background = (p, hidden) => p.evaluate(hidden => window.dispatchEvent(new Event(hidden ? 'blur' : 'focus')), hidden);
    async function active(p, label) {
      assert.equal(await p.locator('[data-bz="0"].on').count(), 1, label + ': answer must remain active');
      assert.match(await p.locator('[data-bz="0"] small').textContent(), /^0(?:\s|$)/, label + ': score must remain zero');
      assert((await p.locator('[data-b]:not([disabled])').count()) > 0, label + ': answer buttons must remain available');
    }
    async function lost(p, label) {
      assert.equal(await p.locator('[data-bz="0"].on').count(), 0, label + ': answer must expire');
      assert.match(await p.locator('[data-bz="0"] small').textContent(), /^-300(?:\s|$)/, label + ': exactly one timeout penalty');
      assert.equal(await p.locator('[data-bz="0"]').isDisabled(), true);
      assert.equal(await p.locator('[data-b]:not([disabled])').count(), 0);
    }
    async function startAnswer(fixture) {
      await tick(fixture.page, 2500);
      await fixture.click('[data-bz="0"]');
      await active(fixture.page, 'Buzz pressed');
      await tick(fixture.page, 3000);
    }
    async function finishRemaining(p) {
      await tick(p, 4900);
      await active(p, 'After 4.9 seconds of resumed foreground play');
      await tick(p, 200);
      await lost(p, 'After preserved five-second answer budget');
      await tick(p, 1000);
      await lost(p, 'Penalty cannot fire twice');
    }

    const phone = await open();
    await startAnswer(phone);
    await background(phone.page, true);
    await tick(phone.page, 4000);
    await active(phone.page, 'After 4 seconds in background');
    await background(phone.page, false);
    await finishRemaining(phone.page);
    assert.deepEqual(phone.errors, []);
    await phone.context.close();

    const tv = await open(true);
    await startAnswer(tv);
    await tv.page.keyboard.press('Escape');
    assert.equal(await tv.page.locator('.tvp').count(), 1);
    await tick(tv.page, 4000);
    await active(tv.page, 'After 4 seconds paused on TV');
    await tv.click('#tvgo');
    assert.equal(await tv.page.locator('.tvp').count(), 0);
    await finishRemaining(tv.page);
    assert.deepEqual(tv.errors, []);
    await tv.context.close();

    const overlap = await open(true);
    await startAnswer(overlap);
    await overlap.page.keyboard.press('Escape');
    await background(overlap.page, true);
    await tick(overlap.page, 4000);
    await overlap.click('#tvgo');
    await tick(overlap.page, 6000);
    await active(overlap.page, 'TV resumed while background suspension remains');
    await background(overlap.page, false);
    await finishRemaining(overlap.page);
    assert.deepEqual(overlap.errors, []);
    await overlap.context.close();

    const countdown = await open();
    await tick(countdown.page, 400);
    await background(countdown.page, true);
    await tick(countdown.page, 4000);
    assert.equal(await countdown.page.locator('.cnt').textContent(), '3', 'Buzz countdown must freeze while backgrounded');
    assert.equal(await countdown.page.locator('[data-bz]').count(), 0);
    await background(countdown.page, false);
    await tick(countdown.page, 3000);
    assert.equal(await countdown.page.locator('.cnt').count(), 0);
    assert.equal(await countdown.page.locator('[data-bz]').count(), 2);
    assert.deepEqual(countdown.errors, []);
    await countdown.context.close();
    console.log('PASS: foreground-only buzzer response budget, TV and background pause overlap, single penalty and frozen countdown.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
