// Verify mobile group entry and independent phones through the official FUNTECH portal.
// With FUNTECH_LOCAL_GAME_DIR, serve the candidate assets while leaving the real SDK and WebSocket service in place.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, statSync, mkdtempSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)(process.env.FUNTECH_PLAYWRIGHT || 'playwright');
const stage = 'https://funtech-staging.7601978.workers.dev';
const production = 'https://funtech.kz';
const portal = new URL(process.argv[2] || stage).origin;
const expected = process.env.RELEASE_COMMIT || process.env.GITHUB_SHA;
assert([stage, production].includes(portal), 'Use an official FUNTECH environment');
if (portal === production) assert(process.argv.includes('--production') && /^[a-f0-9]{40}$/.test(expected || ''), 'Production requires --production and the exact authorized release');
const local = process.env.FUNTECH_LOCAL_GAME_DIR ? resolve(process.env.FUNTECH_LOCAL_GAME_DIR) : null;
assert(!local || portal === stage && existsSync(join(local, 'index.html')), 'Candidate override is staging-only');
const cardURL = new URL('/api/v1/games/zerek', portal);
if (expected) cardURL.searchParams.set('release', expected);
let game, origin, identityError;
for (let attempt = 0; attempt < 12; attempt++) {
  try {
    const card = await fetch(cardURL, { headers: { 'user-agent': 'funtech-ci', 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(15000) });
    assert(card.ok);
    ({ game } = await card.json());
    assert.equal(game.id, 'zerek'); assert.equal(game.portalRooms, true); assert.equal(game.maxPlayers, 8);
    if (expected) assert.equal(game.sourceCommit, expected);
    origin = new URL(game.playUrl).origin;
    assert.equal(origin, portal === stage ? 'https://stage-zerek.funtech.kz' : 'https://zerek.funtech.kz');
    const marker = await fetch(origin + '/funtech-release.json', { headers: { 'user-agent': 'funtech-ci', 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(15000) });
    assert(marker.ok); assert.equal((await marker.json()).commit, game.sourceCommit);
    identityError = null; break;
  } catch (error) { identityError = error; if (attempt < 11) await new Promise(resolve => setTimeout(resolve, 5000)); }
}
if (identityError) throw identityError;
const out = process.env.FUNTECH_SCREENSHOTS;
if (out) mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ headless: true, ...(process.env.FUNTECH_CHROME ? { executablePath: process.env.FUNTECH_CHROME } : {}) });
const contexts = [], errors = [], updates = new EventEmitter();
const names = ['Native Host', 'Native One', 'Native Two'], languages = ['ru', 'kk', 'en'];
let host, guests = [], roomCode, state, roster;
const screenshot = (page, name) => out ? page.screenshot({ path: join(out, `native-mobile-${name}.png`) }) : Promise.resolve();
function waitState(predicate, message, timeout = 25000) {
  return new Promise((done, fail) => {
    const clean = () => { clearTimeout(timer); updates.off('message', check); };
    const check = () => { if (predicate()) { clean(); done(); } };
    const timer = setTimeout(() => { clean(); fail(Error(message)); }, timeout);
    updates.on('message', check); check();
  });
}
const frame = page => page.frameLocator(`iframe[src^="${origin}/"]`);
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2', '.json': 'application/json', '.png': 'image/png' };

async function open(width, height, lang) {
  const ctx = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', locale: lang === 'kk' ? 'kk-KZ' : lang === 'ru' ? 'ru-RU' : 'en-US', isMobile: true, hasTouch: true });
  contexts.push(ctx);
  await ctx.tracing.start({ screenshots: true, snapshots: true });
  ctx.on('page', page => { page.setDefaultTimeout(25000); page.on('pageerror', error => errors.push(`${lang}: ${error.message}`)); });
  // Suppress nonessential telemetry and any accidental requests to production origins.
  await ctx.route(portal + '/api/v1/events', route => route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
  if (portal === stage) {
    await ctx.route('https://funtech.kz/**', route => route.abort());
    await ctx.route('https://zerek.funtech.kz/**', route => route.abort());
  }
  if (local) await ctx.route(origin + '/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/__funtech/') || url.pathname.startsWith('/api/')) return route.continue();
    if (url.pathname === '/' || url.pathname === '/index.html') {
      const live = await route.fetch(); assert(live.ok());
      const parts = [...(await live.text()).matchAll(/<script data-funtech="(legacy|audio|device|native-home)"[^>]*>[\s\S]*?<\/script>/g)];
      assert.equal(parts.length, 4, 'Publisher framing scripts changed');
      const head = parts.filter(m => ['legacy', 'audio'].includes(m[1])).map(m => m[0]).join('');
      const body = parts.filter(m => ['device', 'native-home'].includes(m[1])).map(m => m[0]).join('');
      const html = readFileSync(join(local, 'index.html'), 'utf8').replace(/<head[^>]*>/i, tag => tag + head).replace(/<\/body>/i, () => body + '</body>');
      return route.fulfill({ response: live, body: html });
    }
    const file = resolve(local, '.' + decodeURIComponent(url.pathname));
    if (file.startsWith(local + sep) && existsSync(file) && statSync(file).isFile()) return route.fulfill({ path: file, contentType: mime[file.slice(file.lastIndexOf('.'))] || 'application/octet-stream' });
    return route.continue();
  });
  await ctx.addInitScript(({ lang, portal, origin }) => {
    if (location.origin === origin && !localStorage.getItem('bilgir:v1')) localStorage.setItem('bilgir:v1', JSON.stringify({ lang, mute: true, help: { solo: 1 } }));
    if (location.origin !== portal) return;
    localStorage.setItem('ft:lang', lang);
    const sockets = [], Native = window.WebSocket;
    window.WebSocket = class extends Native {
      constructor(url, protocols) { super(url, protocols); if (new URL(this.url).pathname.startsWith('/api/v1/rooms/')) sockets.push(this); }
    };
    window.__zerekSmokeSockets = sockets;
  }, { lang, portal, origin });
  return ctx.newPage();
}
function observe(page) {
  page.on('websocket', socket => {
    if (!new URL(socket.url()).pathname.startsWith('/api/v1/rooms/')) return;
    socket.on('framereceived', event => {
      if (typeof event.payload !== 'string') return;
      try {
        const message = JSON.parse(event.payload);
        if (message.t === 'room') roster = message.room;
        if (message.t === 'state' && message.state?.z === 'zerek') state = message.state;
        updates.emit('message');
      } catch {}
    });
  });
}
async function leave(page) {
  if (!roomCode || !page || page.isClosed()) return false;
  return page.evaluate(code => {
    const socket = (window.__zerekSmokeSockets || []).findLast(w => w.readyState === WebSocket.OPEN && new URL(w.url).pathname === `/api/v1/rooms/${code}/ws`);
    if (!socket) return false;
    return new Promise(resolve => {
      const timer = setTimeout(() => resolve(false), 5000);
      socket.addEventListener('close', event => { clearTimeout(timer); resolve(event.code === 1000 || event.reason === 'left'); }, { once: true });
      socket.send(JSON.stringify({ t: 'leave' }));
    });
  }, roomCode).catch(() => false);
}
async function question(player, i, count = null) {
  const f = frame(player);
  await f.locator('.qcard .num').filter({ hasText: new RegExp(`^${i + 1} / 5$`) }).waitFor();
  if (count !== null) {
    await f.locator('[data-ra]:not([disabled])').first().waitFor();
    assert.equal(await f.locator('[data-ra]:not([disabled])').count(), count);
  }
}

try {
  const solo = await open(390, 844, languages[0]);
  await solo.goto(portal + '/play/zerek', { waitUntil: 'domcontentloaded' });
  await frame(solo).locator('[data-go="group"]').click();
  await frame(solo).locator('[data-go="portalcreate"]').waitFor();
  assert(!/переда(?:вайте|йте|ют|ёте|ете).*телефон|телефон.*друг\s+другу/i.test(await frame(solo).locator('body').innerText()));
  await screenshot(solo, 'group');
  const opened = solo.context().waitForEvent('page');
  await frame(solo).locator('[data-go="portalcreate"]').click();
  host = await opened;
  await host.waitForURL(url => url.origin === portal && url.pathname === '/game/zerek');
  assert.equal(new URL(host.url()).origin, portal);
  observe(host);
  await host.locator('.together input').fill(names[0]);
  await host.locator('.together button.btn.primary').click();
  await host.waitForURL(/\/room\/[0-9]{6}$/);
  roomCode = new URL(host.url()).pathname.split('/').at(-1);
  await host.locator('.invite img[alt="QR"]').waitFor();
  assert.match(await host.locator('.invite img[alt="QR"]').getAttribute('src'), /^data:image\/png;base64,/);
  assert.equal((await host.locator('.invite .code-big').textContent()).trim(), roomCode);
  await solo.close();
  console.log('Native room created from game mobile group CTA:', roomCode);
  await screenshot(host, 'invite');

  guests = await Promise.all([open(360, 740, languages[1]), open(320, 640, languages[2])]);
  observe(guests[0]);
  for (let i = 0; i < guests.length; i++) {
    await guests[i].goto(`${portal}/room/${roomCode}`, { waitUntil: 'domcontentloaded' });
    await guests[i].locator('#nm').fill(names[i + 1]);
    await guests[i].locator('.row .btn.primary').tap();
    await guests[i].locator('.room .players').waitFor();
  }
  await waitState(() => roster?.players?.filter(p => p.role === 'player' && p.online).length === 3, 'Phone host + 2 guests did not join');
  const ids = names.map(name => roster.players.find(p => p.name === name)?.id);
  assert(ids.every(Boolean)); assert.equal(new Set(ids).size, 3);
  assert.equal(roster.hostId, ids[0]); assert.equal(roster.players.find(p => p.id === ids[0]).role, 'player');
  await screenshot(host, 'three-players');
  await host.locator('.room .row .btn.primary').click();
  const hf = frame(host), players = [host, ...guests];
  await hf.locator('#rgo').waitFor();
  await Promise.all(guests.map(page => frame(page).locator('.rph').waitFor()));
  await waitState(() => state?.ph === 'set', 'native setup state missing');
  assert.equal(state.n, 5, 'Online group must default to 5 questions');
  assert.equal(await hf.locator('.review-room-code').textContent(), roomCode);
  await hf.locator('#review-settings').click(); await hf.locator('[data-rs="tf"]').click();
  await waitState(() => state?.src === 'tf' && state.n === 5, 'five-question topic missing');
  await hf.locator('#review-settings').click(); await hf.locator('#rgo').click();

  for (let i = 0; i < 5; i++) {
    await waitState(() => state?.ph === 'q' && state.i === i, `Question ${i + 1} missing`);
    const q = state;
    assert.deepEqual(q.o, [{tf:'T'}, {tf:'F'}]);
    assert(q.qs.slice(i+1).every(id=>id===null));
    await Promise.all(players.map(page => question(page, i, q.o.length)));
    assert.deepEqual(await Promise.all(players.map(page => frame(page).locator('html').getAttribute('lang'))), languages);
    if (i === 0) {
      await Promise.all(players.map((page, j) => screenshot(page, `question-${languages[j]}`)));
      await frame(guests[0]).locator(`[data-ra="1"]`).tap();
      await waitState(() => state?.ph === 'q' && state.i === i && state.a[ids[1]], 'First guest answer missing before reload');
      await guests[0].reload({ waitUntil: 'domcontentloaded' });
      await question(guests[0], i);
      assert((await frame(guests[0]).locator('.rph .rme').textContent()).includes(names[1]));
      assert.equal(await frame(guests[0]).locator('[data-ra]:not([disabled])').count(), 0);
      await waitState(() => roster?.players?.some(p => p.id === ids[1] && p.online), 'Original guest slot not restored');
      await Promise.all([hf.locator(`[data-ra="0"]`).tap(), frame(guests[1]).locator(`[data-ra="1"]`).tap()]);
    } else await Promise.all(players.map((page, j) => frame(page).locator(`[data-ra="${j === 0 ? 0 : 1}"]`).tap()));
    await waitState(() => state?.ph === 'rev' && state.i === i, `Reveal ${i + 1} missing`);
    assert.deepEqual(Object.keys(state.a).sort(), [...ids].sort());
    for (const [j,id] of ids.entries()) {
      const hit = state.o[j ? 1 : 0].ok;
      assert.equal(state.g[id].ok, hit);
      assert.equal(state.g[id].p > 0, hit);
    }
    await Promise.all(players.map(page => frame(page).locator('.rres').waitFor()));
    console.log(`Native mobile Q${i + 1}/5: all 3 answer, scores match reveal, personal result`);
  }
  await waitState(() => state?.ph === 'end', 'Native final scoreboard missing');
  await Promise.all(players.map(page => frame(page).locator('.podium').waitFor()));
  assert.deepEqual(Object.keys(state.sc).sort(), [...ids].sort()); assert(ids.some(id=>state.sc[id]>0));
  for (const page of players) for (const name of names) assert((await frame(page).locator('.podium').textContent()).includes(name));
  await screenshot(host, 'result');
  await hf.locator('#ragain').tap();
  await waitState(() => state?.ph === 'set' && state.rematch, 'Rematch lobby state missing');
  const choices = [['Остаться', 'Выйти'], ['Қалу', 'Шығу'], ['Stay', 'Leave']];
  for (const [index, page] of players.entries()) {
    const prompt = frame(page).locator('#room-rematch');
    await prompt.waitFor();
    assert.deepEqual(await prompt.locator('button').allTextContents(), choices[index]);
    assert((await prompt.textContent()).includes(roomCode));
  }
  await Promise.all(guests.map(page => frame(page).locator('#rematch-stay').tap()));
  await hf.locator('#rematch-leave').tap();
  await host.waitForURL(url => url.pathname === '/');
  await waitState(() => roster?.hostId === ids[1] && !roster.players.some(p => p.id === ids[0]), 'Host departure did not transfer the room');
  const nextHost = frame(guests[0]);
  await nextHost.locator('#rgo').waitFor();
  assert.equal(await nextHost.locator('.review-room-code').textContent(), roomCode);
  await nextHost.locator('#rgo').tap();
  await Promise.all(guests.map(page => question(page, 0)));
  console.log('PASS rematch choices on all phones, host transfer, original code, two players start the next game');
  assert.deepEqual(errors, []);
  assert(await leave(guests[1]), 'Guest fixture departure missing');
  await waitState(() => roster?.players?.filter(p => p.role === 'player').length === 1, 'Guest fixture departure missing');
  assert(await leave(guests[0]), 'New host fixture departure missing');
  roomCode = null;
  console.log('PASS native FUNTECH mobile room: group CTA → official room, phone host + 2 guests, QR/code, 5 synchronized questions, KK/RU/EN, reload, scores, cleanup');
} catch (error) {
  const failure = out || mkdtempSync(join(tmpdir(), 'zerek-native-mobile-failure-'));
  console.error('Failure artifacts:', failure, 'phase:', state?.ph, 'index:', state?.i, 'errors:', errors);
  for (const [i, context] of contexts.entries()) {
    for (const [j, page] of context.pages().entries()) await page.screenshot({ path: join(failure, `native-mobile-failure-${i}-${j}.png`), fullPage: true }).catch(() => {});
    await context.tracing.stop({ path: join(failure, `native-mobile-trace-${i}.zip`) }).catch(() => {});
  }
  throw error;
} finally {
  if (roomCode) { await Promise.all(guests.map(leave)); await leave(host); }
  await browser.close();
}
