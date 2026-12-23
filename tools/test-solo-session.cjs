/* Solo session: reload and Back keep the level, answer colours match the verdict, a draft survives "← Menu",
   a room survives the loss of its host, an own set reaches the guests. Usage: node tools/test-solo-session.cjs [public] */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.FUNTECH_PLAYWRIGHT || 'playwright');
const root = path.resolve(process.argv[2] || 'public'), origin = 'http://localhost:18773';
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png' };
// Right answers come from the same question bank the page is built from.
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
const { BANK } = new Function('S', html.slice(html.indexOf('const RAW='), html.indexOf('/* ============ ИНТЕРФЕЙС')) + ';return {BANK};')({ lang: 'ru' });
// A stand-in for the portal room: one shared state, actions go to the host.
const SDK = `window.FuntechSDK=(()=>{const h={};const emit=(n,p)=>(h[n]||[]).forEach(f=>f(p));
 window.portal={emit,sent:[],actions:[]};const room=JSON.parse(sessionStorage.getItem('room')||'null');
 return {on:(n,f)=>{(h[n]=h[n]||[]).push(f)},init:()=>Promise.resolve({lang:'ru',mode:room?'room':'solo',room}),ready(){},exit(){},home(){},event(n){(portal.events=portal.events||[]).push(n)},
  submitResult:()=>Promise.reject(new Error('timeout')),room:{setState:s=>{portal.sent.push(JSON.parse(JSON.stringify(s)))},action:a=>{portal.actions.push(a)},end(){}}}})();`;
(async () => {
  const browser = await chromium.launch(process.env.FUNTECH_CHROME ? { executablePath: process.env.FUNTECH_CHROME } : {});
  const errors = [];
  async function open(save, { locale = 'ru-RU', width = 390, height = 844, sdk = null } = {}) {
    const context = await browser.newContext({ viewport: { width, height }, serviceWorkers: 'block', reducedMotion: 'reduce', locale });
    const page = await context.newPage(); page.setDefaultTimeout(9000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', m => { if (/Uncaught|timeout/.test(m.text())) errors.push(m.text()); });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.hostname === 'funtech.kz') return route.fulfill({ contentType: 'text/html', body: '<title>portal</title>' });
      if (url.origin !== origin) return route.abort();
      const file = path.resolve(root, '.' + (url.pathname === '/' ? '/index.html' : url.pathname));
      if (file.startsWith(root + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) return route.fulfill({ path: file, contentType: mime[path.extname(file)] || 'application/octet-stream' });
      return route.fulfill({ status: 404, body: '' });
    });
    if (save) await page.addInitScript(s => { if (!localStorage.getItem('bilgir:v1')) localStorage.setItem('bilgir:v1', JSON.stringify(s)); }, save);
    if (sdk) await page.addInitScript(({ code, room }) => { if (room) sessionStorage.setItem('room', JSON.stringify(room)); (0, eval)(code); }, { code: SDK, room: sdk.room || null });
    await page.goto(origin);
    return { page, context, click: selector => page.locator(selector).first().evaluate(b => b.click()) };
  }
  const base = { mute: true, lang: 'ru', help: { solo: 1 }, stars: { 0: 1, 1: 1, 2: 1, 3: 1, 4: 1 } };
  const saved = page => page.evaluate(() => JSON.parse(localStorage.getItem('bilgir:v1')));
  try {
    await Promise.all([
      (async () => { // first visit
        for (const [locale, lang] of [['ru-RU', 'ru'], ['kk-KZ', 'kk'], ['en-US', 'en'], ['de-DE', 'kk']]) {
          const { page, context } = await open(null, { locale });
          assert.equal(await page.evaluate(() => document.documentElement.lang), lang, locale);
          await context.close();
        }
      })(),
      (async () => { // reload, Back, colours
        const { page, context, click } = await open(base, { sdk: {} });
        await click('[data-go="solo"]'); await click('[data-go="map"]'); await click('[data-lv="5"]');
        await page.locator('.qcard').waitFor();
        const answer = async right => {
          await page.waitForTimeout(800);
          if (await page.locator('#yok').count()) { await click('#yok'); return; }
          const run = (await saved(page)).run, q = BANK.find(x => x.id === run.ids[run.i]);
          const good = q.c === 'tf' ? (q.ok ? 'Правда' : 'Ложь') : q.t.ru.a[0];
          await page.evaluate(([good, right]) => { [...document.querySelectorAll('[data-a]')].find(b => (b.lastElementChild.textContent === good) === right).click(); }, [good, right]);
        };
        const colours = () => page.locator('[data-a]').evaluateAll(all => all.map(b => [b.className.match(/ok|bad|dim/)[0], getComputedStyle(b).backgroundColor]));
        const want = { ok: 'rgb(31, 211, 154)', bad: 'rgb(255, 90, 78)', dim: 'rgb(220, 214, 226)' };
                for (let i = 0; i < 3; i++) {
          await answer(i % 2 === 1); await page.locator('.fb').waitFor(); await page.waitForTimeout(300);
          if (await page.locator('[data-a]').count()) for (const [kind, colour] of await colours()) assert.equal(colour, want[kind], kind);
          if (i < 2) await click('#next');
        }
        assert.deepEqual(await page.evaluate(() => portal.events), ['session_start', 'first_move']);
        const before = (await saved(page)).run, question = await page.locator('.qcard .num').textContent();
        assert.equal(question, '3 / 8'); assert.equal(before.step, 'done');
        await page.reload(); // on the feedback of question 3: goes on with question 4
        await page.locator('[data-go="resume"]').waitFor(); assert.match(await page.locator('[data-go="resume"]').innerText(), /вопрос 4 из 8/);
        await click('[data-go="resume"]'); assert.equal(await page.locator('.qcard .num').textContent(), '4 / 8');
        assert.equal((await saved(page)).run.score, before.score);
        const text = await page.locator('.qcard .q').textContent(); await page.waitForTimeout(3200);
        await page.reload(); await page.locator('[data-go="resume"]').click(); // a real tap: Chrome counts history entries only after one
        assert.equal(await page.locator('.qcard .q').textContent(), text, 'the same question returns');
        const left = +await page.locator('#tn').textContent(), whole = (await saved(page)).run.T; assert(left < whole - 2, `the timer goes on: ${left} of ${whole}`);
        await page.waitForTimeout(150);
        await page.goBack(); await page.locator('.two').waitFor(); // browser Back leaves the level, not the game
        assert.equal(await page.locator('.resume').count(), 1, 'the home screen offers to continue');
        assert.equal(new URL(page.url()).origin, origin);
        await page.reload(); assert.equal(await page.locator('.two').count(), 1, 'after leaving on purpose the home screen opens');
        await click('[data-go="resume"]');
        for (let i = 0; i < 6 && !await page.locator('.rstars').count(); i++) {
          if (await page.locator('[data-bet]').count()) await click('[data-bet="0"]');
          await answer(true); await page.locator('.fb').waitFor(); await click('#next');
          if (await page.locator('[data-bet]').count()) await click('[data-bet="0"]');
        }
        await page.locator('.rstars').waitFor(); assert.equal((await saved(page)).run, null, 'a finished level is not offered again');
        await context.close();
      })(),
      (async () => { // drafts
        const { page, context, click } = await open(base, { sdk: {} });
        const add = async (q, right) => { await page.fill('#eq', q); await page.fill('#ea0', right); await page.fill('#ea1', 'нет'); await click('#esaveq'); };
        await click('[data-go="sets"]'); await click('#snew'); await page.fill('#etitle', 'День рождения'); await add('Кто самый весёлый?', 'Данияр'); await page.fill('#eq', 'Второй воп');
        await click('#ecancel');
        assert.match(await page.locator('body').innerText(), /День рождения[\s\S]*Незаконченный набор/i);
        await page.reload(); assert.equal(await page.locator('.two').count(), 1); await click('[data-go="sets"]');
        await click('#snew'); await page.fill('#etitle', 'Другой'); await click('#ecancel'); // a second draft does not replace the first
        assert.equal(await page.locator('[data-ed]').count(), 2);
        await page.locator('.panel', { hasText: 'День рождения' }).locator('[data-ed]').evaluate(b => b.click());
        assert.equal(await page.inputValue('#eq'), 'Второй воп'); await page.fill('#eq', ''); await click('#edone');
        const s = await saved(page); assert.deepEqual(s.sets.map(x => x.title), ['День рождения']); assert.deepEqual(s.drafts.map(x => x.set.title), ['Другой']);
        assert.equal(await page.locator('.panel', { hasText: 'День рождения' }).locator('[data-pp]').count(), 1);
        await page.locator('[data-pp]').evaluate(b => b.click()); assert.match(await page.locator('.group-choice').innerText(), /День рождения/);
        await Promise.all([page.waitForURL('https://funtech.kz/game/zerek'), click('[data-go="portalcreate"]')]);
        // the portal opens the room in a frame of the same site: the chosen set is already selected there
        const own = s.sets[0].id;
        await page.addInitScript(code => { sessionStorage.setItem('room', JSON.stringify({ code: '123456', you: 'h', isHost: true, players: [{ id: 'h', name: 'Айша' }, { id: 'g', name: 'Мира' }] })); (0, eval)(code); }, SDK);
        await page.goto(origin); await page.locator('#rgo').waitFor();
        assert.equal(await page.evaluate(() => portal.sent[0].src), 'own_' + own); await click('#rgo');
        await page.waitForFunction(() => portal.sent.some(x => x.ph === 'q'), null, { timeout: 8000 });
        const state = await page.evaluate(() => portal.sent.filter(x => x.ph === 'q').pop());
        const guest = await open({ ...base, lang: 'ru' }, { sdk: { room: { code: '123456', you: 'g', isHost: false, players: [{ id: 'h', name: 'Айша' }, { id: 'g', name: 'Мира' }] } } });
        await guest.page.locator('.rph').waitFor();
        await guest.page.evaluate(state => portal.emit('roomState', { state: { ...state, now: Date.now(), dl: Date.now() + 3000, t0: Date.now() - 32000 } }), state);
        assert.equal((await guest.page.locator('.qcard .q').textContent()).trim(), 'Кто самый весёлый?');
        // the host disappears during the question
        await guest.page.locator('[data-ra]').first().evaluate(b => b.click());
        await guest.page.locator('#rlost').waitFor({ timeout: 9000 }); assert.match(await guest.page.locator('#rlost').innerText(), /Ведущий не на связи/);
        await guest.page.evaluate(() => portal.emit('room', { code: '123456', you: 'g', isHost: true, players: [{ id: 'g', name: 'Мира' }] }));
        await guest.page.waitForFunction(() => portal.sent.some(x => x.ph === 'rev'), null, { timeout: 9000 });
        const taken = await guest.page.evaluate(() => portal.sent.filter(x => x.ph === 'rev').pop());
        assert.equal(taken.lead, 'g'); assert(taken.a.g, 'the answer that the lost host never received still counts');
        assert.equal(await guest.page.locator('#rlost').count(), 0);
        await guest.context.close(); await context.close();
      })()
    ]);
    assert.deepEqual(errors, []);
    console.log('PASS: first language, reload and Back inside a level, answer colours, drafts, own set in a room, host handover, no unhandled SDK timeouts.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exit(1); });
