import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {onRequest} from '../functions/api/review-room.js';

function setup(){
  const sqlite=new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys=ON;');
  sqlite.exec(readFileSync(new URL('../review-room.sql',import.meta.url),'utf8'));
  const wrap=(sql,args=[])=>({
    bind:(...values)=>wrap(sql,values),
    all:async()=>({results:sqlite.prepare(sql).all(...args)}),
    first:async()=>sqlite.prepare(sql).get(...args)||null,
    run:async()=>({meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}}),
    batch:()=>({meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}}),
  });
  const env={LB_DB:{prepare:sql=>wrap(sql),batch:async statements=>{
    sqlite.exec('BEGIN');try{const result=statements.map(s=>s.batch());sqlite.exec('COMMIT');return result;}catch(error){sqlite.exec('ROLLBACK');throw error;}
  }}};
  async function call(body,token,opts={}){
    const url=opts.url||'https://asel-review-zerek.pages.dev/api/review-room';
    const request=new Request(url,{method:opts.method||'POST',headers:{'Content-Type':'application/json','Origin':opts.origin||new URL(url).origin,...(token?{Authorization:'Bearer '+token}:{})},body:opts.method==='GET'?undefined:JSON.stringify(body)});
    const response=await onRequest({request,env});
    return {status:response.status,...await response.json()};
  }
  return {sqlite,call};
}
const requestId=()=>crypto.randomUUID();
const create=call=>call({op:'create'});
const join=(call,room,name)=>call({op:'join',code:room.code,name});
const auth=(call,room,actor,op,extra={})=>call({op,code:room.code,...extra},actor.token);
const write=(call,room,state)=>auth(call,room,room,'state',{state});
const poll=(call,room,actor,cursor=0)=>auth(call,room,actor,'poll',{cursor});
const action=(call,room,player,data,id=requestId())=>auth(call,room,player,'action',{data,requestId:id});
function lobby(lead,k=1){return {z:'zerek',ph:'set',src:'mix',d:[1,2],n:5,sc:{},k,lead,now:Date.now(),_reviewCursor:0};}
function gameState(lobby,players){const now=Date.now();return {...lobby,ph:'go',k:lobby.k+1,now,dl:now+3500,qs:[1,2,3,4,5],i:-1,sc:Object.fromEntries(players.map(p=>[p.me,0])),sk:{},a:{},g:{}};}
function question(go,i=0){const now=Date.now();return {...go,ph:'q',k:go.k+1,now,dl:now+20000,t0:now,i,T:20,o:[{i:1,ok:false},{i:0,ok:true}],a:{},g:{}};}

test('review host only, origin/method validation, auth and private lobby join',async()=>{
  const {sqlite,call}=setup();
  assert.equal((await call({op:'create'},null,{url:'https://funtech.kz/api/review-room'})).status,404);
  assert.equal((await call({op:'create'},null,{url:'https://evil-asel-review-zerek.pages.dev/api/review-room'})).status,404);
  assert.equal((await call({op:'create'},null,{origin:'https://evil.test'})).status,403);
  assert.equal((await call({},null,{method:'GET'})).status,405);
  const room=await create(call);
  assert.equal(room.status,201,JSON.stringify(room));assert.match(room.code,/^\d{6}$/);assert.equal(room.host,true);assert.equal(room.screen,true);assert.equal(room.state,null);assert.match(room.token,/^[0-9a-f]{64}$/);
  const a=await join(call,room,'  Айша  '),b=await join(call,room,'<Дана>');
  assert.equal(a.status,201);assert.equal(b.status,201);assert.equal(a.host,false);assert.equal(b.players.length,2);assert.equal(a.players[0].name,'Айша');assert.equal(b.players[1].name,'Дана');
  assert.notEqual(a.token,b.token);assert.notEqual(a.me,b.me);assert.notEqual(sqlite.prepare('select token_hash from review_room_members where id=?').get(a.me).token_hash,a.token);
  const forbidden=await call({op:'poll',code:room.code},'f'.repeat(64));assert.equal(forbidden.status,401);assert.equal(forbidden.players,undefined);
  const l=lobby(a.me);assert.equal((await write(call,room,l)).status,200);
  assert.equal((await auth(call,room,a,'state',{state:l})).status,403);
  assert.equal((await action(call,room,b,{a:'n',v:10})).status,403);
  const res=await action(call,room,a,{a:'n',v:10});assert.equal(res.status,200);assert.deepEqual(res.actions,[]);
  const own=await poll(call,room,a);assert.equal(own.state._reviewCursor,undefined);assert.deepEqual(own.actions,[]);
  const host=await poll(call,room,room);assert.equal(host.actions.length,1);assert.deepEqual(host.actions[0].data,{a:'n',v:10});assert.equal(host.actions[0].from,a.me);
  assert.equal((await poll(call,room,room,host.cursor)).actions.length,0);
  assert.equal((await auth(call,room,a,'close')).status,403);
  assert.equal((await auth(call,room,b,'leave')).players.length,1);
  assert.equal((await poll(call,room,b)).status,401);
  assert.equal((await auth(call,room,room,'close')).status,200);
  assert.equal((await poll(call,room,a)).status,410);
});

test('eight-player ceiling is atomic and cannot join once play starts',async()=>{
  const {call}=setup();const room=await create(call);
  const players=await Promise.all(Array.from({length:11},(_,i)=>join(call,room,'P'+i)));
  assert.equal(players.filter(p=>p.status===201).length,8);
  assert.equal(players.filter(p=>p.status===409&&p.error==='room_full').length,3);
  const actual=players.filter(p=>p.status===201);const l=lobby(actual[0].me);
  assert.equal((await write(call,room,l)).status,200);assert.equal((await write(call,room,gameState(l,actual))).status,200);
  const late=await join(call,room,'Late');assert.equal(late.status,409);assert.equal(late.error,'game_started');
});

test('monotonic state, question privacy, answer idempotency, cursor, reveal and expiry',async()=>{
  const {call,sqlite}=setup();const room=await create(call),a=await join(call,room,'A'),b=await join(call,room,'B');
  const l=lobby(a.me),go=gameState(l,[a,b]),q=question(go);
  assert.equal((await write(call,room,q)).status,409);
  assert.equal((await write(call,room,l)).status,200);assert.equal((await write(call,room,l)).status,200);
  const labels=[{kk:'Жоқ',ru:'Нет',en:'No'},{kk:'Иә',ru:'Да',en:'Yes'}];
  q.o.forEach((o,i)=>{o.labels=labels[i]});
  assert.equal((await write(call,room,{...l,src:'emo'})).status,409);
  assert.equal((await write(call,room,go)).status,200);assert.equal((await write(call,room,q)).status,200);
  const before=await poll(call,room,b);assert.deepEqual(before.state.o,labels.map(labels=>({labels})));assert.deepEqual(before.state.qs,[1,null,null,null,null]);
  assert.equal((await action(call,room,a,{a:'ans',i:1,v:0})).status,409);
  assert.equal((await action(call,room,a,{a:'ans',i:0,v:3})).status,409);
  const id=requestId(),first={a:'ans',i:0,v:1};
  const simultaneous=await Promise.all([action(call,room,a,first,id),action(call,room,a,{a:'ans',i:0,v:0}),action(call,room,b,{a:'ans',i:0,v:0})]);
  assert.equal(simultaneous[2].status,200);assert.equal(simultaneous.slice(0,2).filter(r=>r.status===200).length,1);assert.equal(simultaneous.slice(0,2).filter(r=>r.status===409).length,1);
  const host=await poll(call,room,room);assert.equal(host.actions.length,2);assert(host.actions[0].seq<host.actions[1].seq);
  const aa=host.actions.find(x=>x.from===a.me).data,bb=host.actions.find(x=>x.from===b.me).data;
  assert.equal(aa.t0,q.t0);assert(aa.receivedAt>=q.t0&&aa.receivedAt<=q.dl);
  const q2={...q,k:q.k+1,now:Date.now(),_reviewCursor:host.cursor,a:{[a.me]:{v:aa.v,t:aa.receivedAt},[b.me]:{v:bb.v,t:bb.receivedAt}}};
  assert.equal((await write(call,room,q2)).status,200);
  const after=await poll(call,room,b);assert.deepEqual(after.state.a[a.me],{});assert.equal(after.state.a[b.me].v,bb.v);assert.equal(after.state.o[1].ok,undefined);assert.equal(after.state._reviewCursor,undefined);
  const rev={...q2,ph:'rev',k:q2.k+1,now:Date.now(),dl:Date.now()+5000,g:{[a.me]:{ok:aa.v===1,p:100},[b.me]:{ok:false,p:0}}};assert.equal((await write(call,room,rev)).status,200);
  assert.equal((await action(call,room,b,{a:'ans',i:0,v:1})).status,409);
  const reveal=await poll(call,room,b);assert.equal(reveal.state.o[1].ok,true);assert.equal(reveal.state.a[a.me].v,aa.v);
  if(aa.v===1)assert.equal((await action(call,room,a,first,id)).status,200);
  assert.equal((await poll(call,room,room,host.cursor)).actions.length,0);
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM review_room_actions').get().n,2);
  const q3={...question(rev,1),t0:q.t0+20001,now:q.t0+20001,dl:q.t0+40001};assert.equal((await write(call,room,q3)).status,200);
  sqlite.prepare('UPDATE review_rooms SET deadline_at=? WHERE code=?').run(Date.now()-5000,room.code);
  assert.equal((await action(call,room,a,{a:'ans',i:1,v:0})).status,409);
  sqlite.prepare('UPDATE review_rooms SET expires_at=? WHERE code=?').run(Date.now()-1,room.code);
  assert.equal((await poll(call,room,room)).status,410);
});

test('a new match can accept a fresh answer to question index zero',async()=>{
  const {call}=setup();const room=await create(call),player=await join(call,room,'A');
  const l=lobby(player.me),go={...gameState(l,[player]),qs:[1],n:1};
  const q=question(go);
  for(const state of [l,go,q])assert.equal((await write(call,room,state)).status,200);
  const firstId=requestId();
  assert.equal((await action(call,room,player,{a:'ans',i:0,v:0},firstId)).status,200);
  const rev={...q,ph:'rev',k:q.k+1,dl:Date.now()+5000,g:{}};
  const end={...rev,ph:'end',k:rev.k+1,i:1,dl:0};
  assert.equal((await write(call,room,rev)).status,200);
  assert.equal((await write(call,room,end)).status,200);
  assert.equal((await action(call,room,player,{a:'again'})).status,200);
  const again=lobby(player.me,end.k+1),secondGo={...gameState(again,[player]),qs:[2],n:1};
  const secondQ={...question(secondGo),t0:q.t0+1000,now:q.t0+1000,dl:q.t0+21000};
  for(const state of [again,secondGo,secondQ])assert.equal((await write(call,room,state)).status,200,JSON.stringify(state));
  // Replayed old receipt does not submit an answer for the new match.
  assert.equal((await action(call,room,player,{a:'ans',i:0,v:0},firstId)).status,200);
  assert.equal((await action(call,room,player,{a:'ans',i:0,v:1})).status,200);
  const answers=(await poll(call,room,room)).actions.filter(row=>row.data.a==='ans');
  assert.equal(answers.length,2);
  assert.notEqual(answers[0].data.t0,answers[1].data.t0);
  const reconnected=await poll(call,room,player);
  assert.equal(reconnected.state.ph,'q');
  assert.equal(reconnected.state.qs[0],2);
});

test('phone host participates, controls state and keeps guest answers private',async()=>{
  const {call}=setup();
  for(const name of ['',null,123,'<>  '])assert.equal((await call({op:'create',name})).status,400);
  const room=await call({op:'create',name:' <Айша>  '});
  assert.equal(room.status,201);
  assert.equal(room.host,true);
  assert.equal(room.screen,false);
  assert.notEqual(room.me,'screen');
  assert.deepEqual(room.players,[{id:room.me,name:'Айша'}]);
  const guest=await join(call,room,'Дана');
  assert.equal(guest.screen,false);
  assert.equal(guest.host,false);
  assert.deepEqual(guest.players,[{id:room.me,name:'Айша'},{id:guest.me,name:'Дана'}]);
  const reopened=await poll(call,room,room);
  assert.equal(reopened.host,true);
  assert.equal(reopened.screen,false);
  assert.deepEqual(reopened.players,guest.players);
  assert.equal((await auth(call,room,guest,'close')).status,403);
  const l=lobby(room.me),go=gameState(l,[room,guest]),q=question(go);
  for(const state of [l,go,q])assert.equal((await write(call,room,state)).status,200);
  // The host plays locally and publishes its answer together with the room state.
  const hostAnswer={v:1,t:q.t0};
  const qWithHost={...q,k:q.k+1,a:{[room.me]:hostAnswer}};
  assert.equal((await write(call,room,qWithHost)).status,200);
  const publicState=await poll(call,room,guest);
  assert.deepEqual(publicState.state.a[room.me],{});
  assert.deepEqual(publicState.state.o,[{i:1},{i:0}]);
  assert.equal((await action(call,room,guest,{a:'ans',i:0,v:0})).status,200);
  const host=await poll(call,room,room);
  assert.equal(host.actions.length,1);
  assert.equal(host.actions[0].from,guest.me);
  assert.deepEqual(host.state.a[room.me],hostAnswer);
  const closed=await auth(call,room,room,'close');
  assert.equal(closed.status,200);
  assert.equal(closed.host,true);
  assert.equal(closed.screen,false);
  assert.equal((await poll(call,room,guest)).status,410);
});

test('phone host counts toward the eight simultaneous players',async()=>{
  const {call}=setup();const room=await call({op:'create',name:'Host'});
  const joins=await Promise.all(Array.from({length:10},(_,index)=>join(call,room,`P${index}`)));
  assert.equal(joins.filter(p=>p.status===201).length,7);
  assert.equal(joins.filter(p=>p.status===409&&p.error==='room_full').length,3);
  const snapshot=await poll(call,room,room);
  assert.equal(snapshot.players.length,8);
  assert.equal(snapshot.players[0].id,room.me);
  const guest=joins.find(p=>p.status===201);
  const left=await auth(call,room,guest,'leave');
  assert.equal(left.players.length,7);
  assert.equal(left.players[0].id,room.me);
  assert.equal((await join(call,room,'Replacement')).status,201);
  assert.equal((await poll(call,room,room)).players.length,8);
});
