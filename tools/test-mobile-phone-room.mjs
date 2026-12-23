// Mobile-first multiplayer acceptance against a real local D1 adapter or the isolated review deployment.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, existsSync, statSync, mkdirSync, mkdtempSync } from 'node:fs';
import { resolve, extname, join, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { onRequest } from '../functions/api/review-room.js';

const { chromium } = createRequire(import.meta.url)(process.env.FUNTECH_PLAYWRIGHT || 'playwright');
const target = process.argv[2] || 'public';
const live = /^https:\/\//.test(target);
const reviewOrigin = 'https://asel-review-zerek.pages.dev';
const origin = live ? new URL(target).origin : 'http://localhost:18788';
assert(!live || origin === reviewOrigin, 'This test may only reach the isolated Zerek review site');
const root = live ? null : resolve(target);
const output = process.env.FUNTECH_SCREENSHOTS;
if (output) mkdirSync(output, { recursive: true });
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2', '.json': 'application/json', '.png': 'image/png' };

let sqlite, env;
if (!live) {
  sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys=ON;');
  sqlite.exec(readFileSync(new URL('../review-room.sql', import.meta.url), 'utf8'));
  const wrap = (sql, args = []) => ({
    bind: (...values) => wrap(sql, values),
    all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
    first: async () => sqlite.prepare(sql).get(...args) || null,
    run: async () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } }),
    batch: () => ({ meta: { changes: Number(sqlite.prepare(sql).run(...args).changes) } }),
  });
  env = { LB_DB: {
    prepare: sql => wrap(sql),
    batch: async statements => {
      sqlite.exec('BEGIN');
      try { const result = statements.map(s => s.batch()); sqlite.exec('COMMIT'); return result; }
      catch (error) { sqlite.exec('ROLLBACK'); throw error; }
    },
  } };
}

const browser = await chromium.launch({ headless: true, ...(process.env.FUNTECH_CHROME ? { executablePath: process.env.FUNTECH_CHROME } : {}) });
const fixtures = [];
const errors = [];
const apiTraffic = [];
const updates = new EventEmitter();
let hostPacket, host, code, created = false, closed = false;
const names = ['Smoke Host', 'Smoke One', 'Smoke Two'];
const languages = ['ru', 'kk', 'en'];

async function open(width, height, lang) {
  const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', isMobile: true, hasTouch: true });
  const page = await context.newPage();
  fixtures.push({ context, page, lang });
  await context.tracing.start({ screenshots: true, snapshots: true });
  page.on('pageerror', error => errors.push(`${lang}: ${error.message}`));
  await page.addInitScript(language => {
    if (!localStorage.getItem('bilgir:v1')) localStorage.setItem('bilgir:v1', JSON.stringify({ lang: language, mute: true, help: { solo: 1 } }));
  }, lang);
  await page.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== origin) return route.abort();
    if (live) return route.continue();
    if (url.pathname === '/api/review-room') {
      const response = await onRequest({ request: new Request(url.href, { method: request.method(), headers: request.headers(), body: request.postData() || undefined }), env });
      return route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() });
    }
    if (url.pathname.startsWith('/api/')) return route.fulfill({ status: 404, body: '{}' });
    const file = resolve(root, url.pathname === '/' ? 'index.html' : url.pathname.slice(1));
    if (file.startsWith(root + sep) && existsSync(file) && statSync(file).isFile()) return route.fulfill({ path: file, contentType: mime[extname(file)] || 'application/octet-stream' });
    return route.fulfill({ status: 404, body: '' });
  });
  return page;
}

function observeHost(page) {
  page.on('response', async response => {
    if (!response.url().endsWith('/api/review-room')) return;
    try {
      const body = response.request().postDataJSON(), packet = await response.json();
      apiTraffic.push({ op: body.op, phase: packet.state?.ph, index: packet.state?.i, revision: packet.state?.k, status: response.status(), error: packet.error });
      if (body.op === 'create' && packet.ok && packet.host) { code = packet.code; created = true; }
      if (body.op === 'close' && packet.ok) closed = true;
      if (packet.ok && packet.host && (!hostPacket?.state || (packet.state?.k || 0) >= hostPacket.state.k)) {
        hostPacket = packet;
        updates.emit('packet');
      }
      if (body.op === 'close') updates.emit('packet');
    } catch (error) { errors.push(`host API parse: ${error.message}`); }
  });
}

function awaitHost(predicate, description, timeout = 22000) {
  return new Promise((done, fail) => {
    const cleanup = () => { clearTimeout(timer); updates.off('packet', check); };
    const check = () => {
      if (!predicate(hostPacket)) return;
      cleanup(); done(hostPacket);
    };
    const timer = setTimeout(() => { cleanup(); fail(new Error(`Missing host state: ${description}`)); }, timeout);
    updates.on('packet', check); check();
  });
}
const visible = (page, selector) => page.locator(selector).first().waitFor({ state: 'visible', timeout: 20000 });
const shot = (page, name) => output ? page.screenshot({ path: join(output, `phone-room-${name}.png`) }) : Promise.resolve();
async function noSharedDeviceCopy(page) {
  const body = await page.locator('body').innerText();
  assert(!/переда(?:вайте|йте|ют|ёте|ете).*телефон|телефон.*друг\s+другу|pass\s+(?:the|your)\s+phone|one\s+phone(?:\s+or|\s+for\s+all)|телефонды\s+бір-бір|бір\s+телефон(?:мен|\s+немесе)/i.test(body), 'Group entry still advertises sharing a phone');
}
async function checkQuestion(page, number, count) {
  await page.waitForFunction(({ number, count }) => document.querySelector('.qcard .num')?.textContent.trim() === `${number} / 5` && document.querySelectorAll('[data-ra]:not([disabled])').length === count, { number, count });
  const dimensions = await page.evaluate(() => ({ document: document.documentElement.scrollWidth, viewport: document.documentElement.clientWidth, answers: Array.from(document.querySelectorAll('[data-ra]:not([disabled])'), el => ({ width: el.getBoundingClientRect().width, height: el.getBoundingClientRect().height })) }));
  assert(dimensions.document <= dimensions.viewport + 1, 'Question has horizontal overflow on mobile');
  assert(dimensions.answers.every(answer => answer.width >= 44 && answer.height >= 44), 'Answer touch target is too small');
}

try {
  host = await open(320, 640, languages[0]);
  observeHost(host);
  await host.goto(`${origin}/?lang=${languages[0]}`);
  await visible(host, '[data-go="group"]');
  await host.locator('[data-go="group"]').click();
  await visible(host, '[data-go="reviewcreate"]');
  await noSharedDeviceCopy(host);
  await shot(host, 'group-ru');
  await host.locator('[data-go="reviewcreate"]').click();
  await visible(host, '#review-create-form');
  await host.locator('#review-create-name').fill(names[0]);
  await host.locator('#review-create').click();
  const first = await awaitHost(packet => packet?.host && packet.code && packet.players?.some(p => p.name === names[0]), 'phone host created');
  assert.equal(first.screen, false, 'A phone host should participate as a player');
  assert.equal(first.players.length, 1);
  assert.equal(first.players[0].id, first.me);
  assert.match(code, /^\d{6}$/);
  await visible(host, '#review-qr svg');
  await visible(host, '.review-room-code');
  assert.equal(await host.locator('#rgo').isEnabled(), false, 'A phone host needs at least one guest');
  assert.equal((await host.locator('.review-room-code').textContent()).trim(), code);
  const roomLink = `${origin}/?room=${code}`;
  assert(await host.evaluate(link => {
    const qr = window.qrcode(0, 'M'); qr.addData(link); qr.make();
    const expected = document.createElement('div'); expected.innerHTML = qr.createSvgTag(4, 4);
    return expected.querySelector('svg').isEqualNode(document.querySelector('#review-qr svg'));
  }, roomLink), 'The visible QR must encode the current room link');
  assert(!host.url().includes('token'));
  await noSharedDeviceCopy(host);
  console.log('Room created', code, 'phone host included');
  await shot(host, 'host-lobby');

  const guests = await Promise.all([open(390, 844, languages[1]), open(360, 740, languages[2])]);
  await guests[0].goto(`${origin}/?lang=${languages[1]}`);
  await visible(guests[0], '[data-go="group"]');
  await guests[0].locator('[data-go="group"]').click();
  await noSharedDeviceCopy(guests[0]);
  await shot(guests[0], 'group-kk');
  await guests[0].goto(`${roomLink}&lang=${languages[1]}`);
  await visible(guests[0], '#review-join-form');
  await guests[0].locator('#review-name').fill(names[1]);
  await guests[0].locator('#review-join').click();
  await visible(guests[0], '.rph .hand');
  await guests[1].goto(`${origin}/?lang=${languages[2]}`);
  await visible(guests[1], '[data-go="group"]');
  await guests[1].locator('[data-go="group"]').click();
  await visible(guests[1], '[data-go="reviewjoin"]');
  await noSharedDeviceCopy(guests[1]);
  await shot(guests[1], 'group-en');
  await guests[1].locator('[data-go="reviewjoin"]').click();
  await guests[1].locator('#review-code').fill(code);
  await guests[1].locator('#review-name').fill(names[2]);
  await guests[1].locator('#review-join').click();
  await visible(guests[1], '.rph .hand');
  const room = await awaitHost(packet => packet?.players?.length === 3 && packet.state?.ph === 'set', 'all players joined');
  const ids = names.map(name => room.players.find(p => p.name === name)?.id);
  assert(ids.every(Boolean)); assert.equal(new Set(ids).size, 3);
  assert.equal(ids[0], room.me);
  await host.waitForFunction(() => !document.querySelector('#rgo')?.disabled && !!document.querySelector('#rgo'));
  assert.deepEqual(room.players.map(player => player.name).sort(), [...names].sort());
  await shot(host, 'three-players');
  await shot(guests[0], 'guest-waiting-kk');
  for (const guest of guests) assert(!guest.url().includes('token'));

  // Select a multiple-choice topic before starting. The fixed entry ensures no math/year slider questions obscure answer checks.
  const settings = host.locator('#review-settings');
  if (!await host.locator('[data-rs="bil"]').isVisible() && await settings.count()) await settings.click();
  await host.locator('[data-rs="bil"]').click();
  if (room.state.n !== 5) await host.locator('[data-rn="5"]').click();
  await awaitHost(packet => packet?.state?.src === 'bil' && packet.state.n === 5, 'five-question topic');
  if (await settings.count() && await host.locator('[data-rs="bil"]').isVisible() && await settings.getAttribute('aria-expanded') === 'true') await settings.click();
  await host.locator('#rgo').click();

  const players = [host, ...guests];
  for (let i = 0; i < 5; i++) {
    const { state } = await awaitHost(packet => packet?.state?.ph === 'q' && packet.state.i === i, `question ${i + 1}`);
    assert(state.o && state.o.length >= 2);
    const correct = state.o.findIndex(o => o.ok), wrong = state.o.findIndex(o => !o.ok);
    assert(correct >= 0 && wrong >= 0);
    await Promise.all(players.map(page => checkQuestion(page, i + 1, state.o.length)));
    assert.deepEqual(await Promise.all(players.map(page => page.locator('html').getAttribute('lang'))), languages);
    if (!i) {
      await Promise.all(players.map((page, j) => shot(page, `question-${languages[j]}`)));
      // Reload a controller after its own answer was accepted, before the remaining players answer.
      await guests[0].locator(`[data-ra="${wrong}"]`).tap();
      await awaitHost(packet => packet?.state?.ph === 'q' && packet.state.i === i && packet.state.a[ids[1]], 'guest answer before reload');
      await guests[0].reload({ waitUntil: 'domcontentloaded' });
      await guests[0].waitForFunction(number => document.querySelector('.qcard .num')?.textContent.trim() === `${number} / 5` && document.querySelector('[data-ra]') && !document.querySelector('[data-ra]:not([disabled])'), i + 1);
      assert((await guests[0].locator('.rph .rme').textContent()).includes(names[1]));
      await Promise.all([host.locator(`[data-ra="${correct}"]`).tap(), guests[1].locator(`[data-ra="${wrong}"]`).tap()]);
    } else await Promise.all(players.map((page, j) => page.locator(`[data-ra="${j === 0 ? correct : wrong}"]`).tap()));
    const { state: reveal } = await awaitHost(packet => packet?.state?.ph === 'rev' && packet.state.i === i, `reveal ${i + 1}`);
    assert.deepEqual(Object.keys(reveal.a).sort(), [...ids].sort());
    assert.equal(reveal.g[ids[0]].ok, true, 'The phone host must be able to answer and get points');
    assert(reveal.g[ids[0]].p > 0);
    for (const id of ids.slice(1)) { assert.equal(reveal.g[id].ok, false); assert.equal(reveal.g[id].p, 0); }
    await Promise.all(players.map(page => visible(page, '.rres')));
    if (!i) await Promise.all(players.map((page, j) => shot(page, `reveal-${languages[j]}`)));
    console.log(`Question ${i + 1}/5: 3 phone answers, host scored, guests independently evaluated`);
  }
  const { state: final } = await awaitHost(packet => packet?.state?.ph === 'end', 'final scoreboard');
  await Promise.all(players.map(page => visible(page, '.podium')));
  assert.deepEqual(Object.keys(final.sc).sort(), [...ids].sort());
  assert(final.sc[ids[0]] > 0); assert.equal(final.sc[ids[1]], 0); assert.equal(final.sc[ids[2]], 0);
  for (const page of players) for (const name of names) assert((await page.locator('.podium').textContent()).includes(name));
  await shot(host, 'host-result');
  await host.locator('#review-leave').click();
  await visible(host, '#review-exit-now');
  const closeResponse = host.waitForResponse(response => response.url().endsWith('/api/review-room') && response.request().postDataJSON().op === 'close' && response.ok());
  await host.locator('#review-exit-now').click();
  await closeResponse; closed = true;
  await visible(host, '[data-go="group"]');
  await Promise.all(guests.map(page => visible(page, '[data-go="reviewjoin"]')));
  assert.deepEqual(errors, []);
  console.log('PASS mobile host + two guests, KK/RU/EN, QR and manual code, 5 synchronized questions with host scoring, guest reload, final scores, close.');
} catch (error) {
  const failureDir = output || mkdtempSync(join(tmpdir(), 'zerek-mobile-failure-'));
  console.error('Failure artifacts:', failureDir);
  console.error('Last phase:', hostPacket?.state?.ph, 'index:', hostPacket?.state?.i, 'recent API:', apiTraffic.slice(-12), 'JS errors:', errors);
  for (const { context, page, lang } of fixtures) {
    await page.screenshot({ path: join(failureDir, `phone-room-failure-${lang}.png`), fullPage: true }).catch(() => {});
    await context.tracing.stop({ path: join(failureDir, `phone-room-trace-${lang}.zip`) }).catch(() => {});
  }
  throw error;
} finally {
  // Close our own fixture if a live browser assertion fails before its normal close step.
  if (created && !closed && host && code && !host.isClosed()) {
    await host.evaluate(async code => {
      const saved = JSON.parse(sessionStorage.getItem(`zerek:review-room:${code}`) || 'null');
      if (saved?.token) await fetch('/api/review-room', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${saved.token}` }, body: JSON.stringify({ op: 'close', code }) });
    }, code).catch(() => {});
  }
  await browser.close();
  sqlite?.close();
}
