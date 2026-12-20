import { readFileSync, writeFileSync } from 'node:fs';
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const raw = html.match(/const RAW=\{kk:`([\s\S]*?)`,ru:`/);
if (!raw) throw new Error('Missing canonical Kazakh question bank');
const questions = raw[1].trim().split('\n').map((line, id) => {
  const p = line.split('|');
  return { id, c: p[0], d: +p[1], ...(p[0] === 'tf' ? { ok: p[3] === 'Ш' } : p[0] === 'yr' ? { y:+p[3], min:+p[4], max:+p[5], tol:+p[6] } : {}) };
});
const levels = html.match(/const LEVELS=(\[[\s\S]+?\]);/)[1].replaceAll('ALL', "['muz','maq','emo','kz','sal','jum','bil','tf','yr']");
const data = '// Generated from public/index.html by tools/rank-questions.mjs.\nexport const QS = '+JSON.stringify(questions)+';\nexport const LEVELS = '+JSON.stringify(Function('return '+levels)())+';\n';
const out = new URL('../functions/api/rank-questions.js', import.meta.url);
if (process.argv.includes('--check')) {if (readFileSync(out,'utf8') !== data) throw Error('Run node tools/rank-questions.mjs after changing quiz data');}
else writeFileSync(out,data);
