import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { onRequestGet,onRequestPost,onRequestPut,onRequestDelete } from '../functions/api/lb.js';
import { dailyQuestions } from '../functions/api/rank-proof.js';
import { QS, PACK_QS } from '../functions/api/rank-questions.js';

function setup(){
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec(readFileSync(new URL('../schema.sql',import.meta.url),'utf8'));
 const wrap=(sql,args=[])=>({bind:(...args)=>wrap(sql,args),all:async()=>({results:sqlite.prepare(sql).all(...args)}),first:async()=>sqlite.prepare(sql).get(...args)||null,run:async()=>({meta:{changes:sqlite.prepare(sql).run(...args).changes}}),batch:()=>({results:sqlite.prepare(sql).all(...args)})});
 const env={LB_DB:{prepare:sql=>wrap(sql),batch:async statements=>{sqlite.exec('BEGIN');try{const out=statements.map(s=>s.batch());sqlite.exec('COMMIT');return out}catch(e){sqlite.exec('ROLLBACK');throw e}}}};
 const identity={id:'a'.repeat(16),k:'b'.repeat(32),n:'Falcon'};
 const request=(method,x)=>({request:new Request('https://zerek.test/api/lb',{method,body:JSON.stringify(x)}),env});
 return {sqlite,env,identity,request};
}
test('new leaderboard score cannot be set by arbitrary client totals; a valid ticket is consumed exactly once',async()=>{
 const {sqlite,env,identity,request}=setup();
 let r=await onRequestPost(request('POST',{...identity,b:200000,s:36,d:100000,t:2000000}));
 assert.equal(r.status,200);
 assert.deepEqual((await (await onRequestGet({env})).json()).rows,[{id:identity.id,n:identity.n,b:0,d:0,dd:'',s:0,t:0}]);
 const day=new Date().toISOString().slice(0,10),ids=dailyQuestions(day);
 r=await onRequestPut(request('PUT',{...identity,mode:'daily',day,ids}));
 assert.equal(r.status,201);
 const {token}=await r.json();
 const proof=ids.map(id=>{const q=QS.concat(PACK_QS).find(x=>x.id===id);return {id,a:q.c==='yr'?q.y:q.c==='tf'?q.ok:0,left:(q.c==='tf'?12:q.c==='yr'||q.d===3?25:20)-2,extra:false,bet:0};});
 r=await onRequestPost(request('POST',{...identity,run:token,proof}));
 assert.equal(r.status,400,'seven answers cannot be ready the moment the game starts');
 sqlite.prepare('UPDATE lb_runs SET started=started-60000').run();
 r=await onRequestPost(request('POST',{...identity,run:token,proof}));
 assert.equal(r.status,200); const score=(await r.json()).score;
 assert.ok(score>0);
 r=await onRequestPost(request('POST',{...identity,run:token,proof:[]}));
 assert.equal((await r.json()).score,score);
 assert.equal(sqlite.prepare('SELECT d FROM lb').get().d,score);
 assert.equal((await onRequestDelete(request('DELETE',{...identity,k:'c'.repeat(32)}))).status,403);
 assert.equal((await onRequestDelete(request('DELETE',identity))).status,200);
 assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM lb_runs').get().n,0);
});
test('body and request rate limits are enforced',async()=>{
 const {identity,request}=setup();
 assert.equal((await onRequestPost(request('POST',{...identity,n:'x'.repeat(40000)}))).status,413);
 for(let n=0;n<20;n++)assert.equal((await onRequestPost(request('POST',identity))).status,200);
 assert.equal((await onRequestPost(request('POST',identity))).status,429);
});
test('a crude nickname is refused, and one saved earlier is not shown',async()=>{
 const {sqlite,env,identity,request}=setup();
 const r=await onRequestPost(request('POST',{...identity,n:'f u c k'}));
 assert.equal(r.status,400);assert.equal((await r.json()).error,'bad_name');
 assert.equal((await onRequestPost(request('POST',identity))).status,200);
 sqlite.prepare("UPDATE lb SET n='fuuuck'").run();
 assert.equal((await (await onRequestGet({env})).json()).rows[0].n,'•••');
});
