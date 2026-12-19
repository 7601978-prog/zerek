// Испорченное сохранение не должно ронять игру и не должно стирать целую часть прогресса.
// node --test tests/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const code = html.match(/\/\*save-check:start\*\/([\s\S]*?)\/\*save-check:end\*\//)[1];
const cleanSave = new Function(code + ';return cleanSave')();
const def = new Function('return ' + html.match(/let S=(\{stars:[\s\S]*?\});/)[1]);
const clean = (raw) => cleanSave(raw, def(), ['kk', 'ru', 'en']);

const good = () => ({
  stars: { 0: 3, 1: 2 }, best: { l0: 800, pk_kino: 1200 }, mel: 7, blitz: 14, daily: { last: '2026-12-18', streak: 4, score: 900 },
  ach: ['first', 'fire5'], mute: true, lang: 'ru', seen: [5, 17, 203], names: ['Аня', 'Ержан'], help: { pturn: 1 },
  lb: { on: true, name: 'Аня', no: false }, lbid: 'a'.repeat(16), lbk: 'b'.repeat(32),
  sets: [{ id: 'm1', title: 'Мой набор', qs: [{ type: 'my', q: 'Сколько?', a: ['1', '2'], f: '' }, { type: 'tf', q: 'Да?', ok: true, f: '' }] }],
  draft: { set: { id: 'm2', title: '', qs: [] }, form: { i: -1, type: 'my', q: '', a: ['', '', '', ''], ok: true, f: '' } },
});

test('целое сохранение не меняется', () => assert.deepEqual(clean(good()), good()));

test('пустое и не похожее на сохранение дают новую игру', () => {
  for (const raw of [{}, null, 5, 'x', [], true]) {
    const s = clean(raw);
    assert.deepEqual(s.stars, {}); assert.deepEqual(s.names, def().names); assert.equal(s.lang, 'kk'); assert.equal(s.draft, null);
  }
});

test('одно испорченное поле не уносит остальной прогресс', () => {
  for (const key of Object.keys(good())) for (const bad of [null, 5, -1, 'x', true, [], {}, [null], { a: null }, NaN]) {
    const s = clean({ ...good(), [key]: bad });
    // то, что игра делает с этими полями на главном экране, в наградах, рейтинге и наборах
    assert.equal(typeof Object.values(s.stars).reduce((a, b) => a + b, 0), 'number');
    assert.ok(Object.values(s.best).every(Number.isFinite) && Number.isFinite(s.mel + s.blitz + s.daily.streak + s.daily.score));
    s.ach.includes('first'); s.seen.filter(Boolean); s.names.slice()[0].trim(); s.daily.last.slice(0, 4);
    assert.ok(['kk', 'ru', 'en'].includes(s.lang)); assert.equal(typeof s.lb.name, 'string');
    s.sets.forEach((x) => { x.title.trim(); x.qs.forEach((q) => { q.q.trim(); if (q.type !== 'tf') q.a.map((t) => t.trim()); }); });
    if (s.draft) s.draft.set.title.trim();
    for (const other of Object.keys(good())) if (other !== key && !(/^lbi?d?k?$/.test(key) && /^lb(id|k)$/.test(other))) assert.deepEqual(s[other], good()[other], `${key}=${JSON.stringify(bad)} испортило ${other}`);
  }
});

test('в своём наборе пропадает только битый вопрос', () => {
  const s = good(); s.sets[0].qs.push(null, { type: 'my', q: 'x', a: ['один'] }, { type: 'my', q: 'x', a: [1, 2] }); s.sets.push(null, { id: 'z', title: 'пусто', qs: [] });
  assert.deepEqual(clean(s).sets, good().sets);
});
