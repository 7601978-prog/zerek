import test from 'node:test';
import assert from 'node:assert/strict';
import { QS, LEVELS } from '../functions/api/rank-questions.js';
import { validPlan, verifyProof, dailyQuestions } from '../functions/api/rank-proof.js';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

test('question metadata agrees with canonical browser quiz',()=> {
  execFileSync(process.execPath,['tools/rank-questions.mjs','--check'],{cwd:new URL('../',import.meta.url)});
});
const daily = '2026-12-20';
const ids = dailyQuestions(daily);
const proof = ids.map(id=>{const q=QS[id];return {id,a:q.c==='yr'?q.y:q.c==='tf'?q.ok:0,left:q.c==='tf'?12:q.c==='yr'||q.d===3?25:20,extra:false,bet:0};});
const run={mode:'daily',level:-1,day:daily,plan:JSON.stringify(ids)};
test('daily run verifies canonical question list and produces score from answers',()=>{
 assert.equal(validPlan('daily',-1,daily,ids),true);
 assert.equal(validPlan('daily',-1,daily,[...ids].reverse()),false);
 const score=verifyProof(run,proof,60000);
 assert.equal(score.stars,3);
 assert.ok(score.score>0);
 assert.equal(verifyProof(run,proof.slice(0,-1),60000),null);
 assert.equal(verifyProof(run,proof.map((a,i)=>i===0?{...a,left:9999}:a),60000),null);
 assert.equal(verifyProof(run,proof.map((a,i)=>i===0?{...a,bet:200000}:a),60000),null);
});
test('blitz rejects impossible answer timing and calculates points',()=>{
 const blitzIds=QS.filter(q=>q.c!=='yr').map(q=>q.id);
 const run={mode:'blitz',plan:JSON.stringify(blitzIds)};
 const answers=blitzIds.slice(0,4).map(id=>({id,a:QS[id].c==='tf'?QS[id].ok:0}));
 assert.equal(verifyProof(run,answers,5000),null);
 assert.equal(verifyProof(run,answers,60000).score,550);
});

test('server daily plan matches the real browser PRNG for several dates',()=>{
 const html=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
 const browserBank=html.slice(html.indexOf('const RAW='),html.indexOf('/* ============ ТАҚЫРЫПТЫҚ ЖИНАҚТАР'));
 const browserRng=html.slice(html.indexOf('const rng='),html.indexOf('const totalStars='));
 const browserPlan=new Function('day',browserBank+browserRng+"const out=[];const qs=shuffle(QS,rng('bilgir'+day));[1,1,2,2,2,3,3].forEach(d=>{const q=qs.find(x=>x.d===d&&!out.includes(x)&&out.filter(z=>z.c===x.c).length<2);if(q)out.push(q)});return out.map(q=>q.id)");
 for(const day of ['2026-12-20','2026-12-21','2027-01-01'])assert.deepEqual(dailyQuestions(day),browserPlan(day));
});
