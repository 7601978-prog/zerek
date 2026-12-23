import test from 'node:test';
import assert from 'node:assert/strict';
import { QS, PACK_QS, LEVELS } from '../functions/api/rank-questions.js';
import { validPlan, verifyProof, dailyQuestions, olderDailyQuestions } from '../functions/api/rank-proof.js';
const bank = new Map(QS.concat(PACK_QS).map(q=>[q.id,q]));
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

test('question metadata agrees with canonical browser quiz',()=> {
  execFileSync(process.execPath,['tools/rank-questions.mjs','--check'],{cwd:new URL('../',import.meta.url)});
});
const daily = '2026-12-20';
const ids = dailyQuestions(daily);
const proof = ids.map(id=>{const q=bank.get(id);return {id,a:q.c==='yr'?q.y:q.c==='tf'?q.ok:0,left:(q.c==='tf'?12:q.c==='yr'||q.d===3?25:20)-2,extra:false,bet:0};});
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
 const browserBank='const S={lang:"kk"};'+html.slice(html.indexOf('const RAW='),html.indexOf('/* ============ ИНТЕРФЕЙС'));
 const topics=html.match(/function partyTopic\([\s\S]*?\n}\n/)[0],rule=html.match(/ \[1,1,2,2,2,3,3\]\.forEach\(d=>.*\n/)[0];
 const browserRng=html.slice(html.indexOf('const rng='),html.indexOf('const totalStars='));
 const browserPlan=new Function('day',browserBank+browserRng+topics+"const catOf=q=>q.cat||q.c,out=[];const qs=shuffle(BANK,rng('bilgir'+day));"+rule+"return out.map(q=>q.id)");
 for(let i=0;i<60;i++){const day=new Date(Date.UTC(2026,11,20+i)).toISOString().slice(0,10);assert.deepEqual(dailyQuestions(day),browserPlan(day))}
});

test('a day never asks about one fact twice, and an installed older copy still gets its ticket',()=>{
 for(let i=0;i<400;i++){
  const day=new Date(Date.UTC(2026,11,20+i)).toISOString().slice(0,10),topics=dailyQuestions(day).map(id=>bank.get(id).topic).filter(Boolean);
  assert.equal(dailyQuestions(day).length,7);assert.equal(new Set(topics).size,topics.length,day);
 }
 assert.equal(validPlan('daily',-1,daily,olderDailyQuestions(daily)),true);
});

test('answers faster than 0.7 seconds are not accepted',()=>{
 const full=id=>{const q=bank.get(id);return q.c==='tf'?12:q.c==='yr'||q.d===3?25:20};
 const at=seconds=>proof.map(a=>({...a,left:full(a.id)-seconds}));
 assert.equal(verifyProof(run,at(.2),600000),null);
 assert.equal(verifyProof(run,at(0),0),null);
 assert.equal(verifyProof(run,at(.7),0),null,'the whole run cannot be over before it started');
 assert.equal(verifyProof(run,at(.7),6000).stars,3);
 assert.equal(verifyProof(run,proof.map((a,i)=>i?a:{...a,a:null,left:0}),60000).stars,2,'running out of time is not an answer');
 const blitz={mode:'blitz',plan:JSON.stringify(QS.filter(q=>q.c!=='yr').map(q=>q.id))},plan=JSON.parse(blitz.plan);
 const right=n=>Array.from({length:n},(_,i)=>{const q=QS[plan[i%plan.length]];return {id:q.id,a:q.c==='tf'?q.ok:0}});
 assert.equal(verifyProof(blitz,right(240),60000),null);
 assert.equal(verifyProof(blitz,right(64),60000),null);
 assert.ok(verifyProof(blitz,right(40),60000).score>0);
});

test('levels accept pack questions of the same topic and keep the older plans valid',()=>{
 LEVELS.forEach((level,index)=>{
  const plan=pool=>pool.filter(q=>level.c.includes(q.cat||q.c)&&level.d.includes(q.d)).slice(0,level.k).sort((a,b)=>a.d-b.d).map(q=>q.id);
  const older=plan(QS);if(older.length===level.k)assert.equal(validPlan('level',index,'',older),true,'older '+index);
  assert.equal(validPlan('level',index,'',plan([...PACK_QS,...QS])),true,'level '+index);
 });
 assert.equal(validPlan('level',1,'',QS.filter(q=>q.c==='muz').slice(0,8).map(q=>q.id)),false);
});
