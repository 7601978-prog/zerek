import { readFileSync, writeFileSync } from 'node:fs';
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const from = html.indexOf('const RAW='), to = html.indexOf('/* ============ ИНТЕРФЕЙС МӘТІНДЕРІ');
if (from < 0 || to < from) throw new Error('Missing canonical question bank');
// The same code that builds the bank in the browser: built-in questions, then the ready-made packs.
const { QS, PACKS } = new Function('S', html.slice(from, to) + ';return {QS,PACKS};')({ lang: 'kk' });
const facts = q => ({ id: q.id, c: q.c, ...(q.cat ? { cat: q.cat } : {}), d: q.d, ...(q.topic ? { topic: q.topic } : {}),
  ...(q.c === 'tf' ? { ok: q.ok } : q.c === 'yr' ? { y: q.y, min: q.min, max: q.max, tol: q.tol } : {}) });
const levels = html.match(/const LEVELS=(\[[\s\S]+?\]);/)[1].replaceAll('ALL', "['muz','maq','emo','kz','sal','jum','bil','tf','yr']");
const data = '// Generated from public/index.html by tools/rank-questions.mjs.\nexport const QS = '+JSON.stringify(QS.map(facts))+';\nexport const PACK_QS = '+JSON.stringify(PACKS.flatMap(p => p.qs).map(facts))+';\nexport const LEVELS = '+JSON.stringify(Function('return '+levels)())+';\n';
const out = new URL('../functions/api/rank-questions.js', import.meta.url);
if (process.argv.includes('--check')) {if (readFileSync(out,'utf8') !== data) throw Error('Run node tools/rank-questions.mjs after changing quiz data');}
else writeFileSync(out,data);
