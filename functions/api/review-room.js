// Isolated phone-controller transport for the Zerek review build.
const REVIEW_HOST = 'asel-review-zerek.pages.dev';
const TTL = 2 * 60 * 60 * 1000;
const BODY_LIMIT = 64 * 1024;
const STATE_LIMIT = 48 * 1024;
const MAX_PLAYERS = 8;
const MAX_ACTIONS = 4000;
const CODE = /^\d{6}$/;
const REQUEST_ID = /^[a-zA-Z0-9_-]{8,96}$/;
const PLAYER_ID = /^(?:screen|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const SRC = /^[a-zA-Z0-9_-]{1,64}$/;
const PHASES = new Set(['set','go','q','rev','end']);
const NEXT_PHASE = {set:['set','go'],go:['q'],q:['q','rev'],rev:['q','end'],end:['set']};

class ApiError extends Error {
  constructor(status,code){ super(code); this.status=status; }
}
const fail = (status,code)=>{ throw new ApiError(status,code); };
const J = (data,status=200)=>new Response(JSON.stringify(data),{status,headers:{
  'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
}});
const isObject = value=>!!value&&typeof value==='object'&&!Array.isArray(value);
const matches = (value,pattern)=>typeof value==='string'&&pattern.test(value);
const integer = (value,min,max)=>Number.isSafeInteger(value)&&value>=min&&value<=max;
const onlyKeys = (value,keys)=>isObject(value)&&Object.keys(value).every(key=>keys.includes(key));
const changes = result=>Number(result.meta?.changes||0);
function permittedHost(url){
  return (url.protocol==='https:'&&url.hostname===REVIEW_HOST)||
    (['http:','https:'].includes(url.protocol)&&['localhost','127.0.0.1'].includes(url.hostname));
}
async function readBody(request){
  if(!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type')||''))fail(415,'json_required');
  if(Number(request.headers.get('content-length'))>BODY_LIMIT)fail(413,'too_large');
  const reader=request.body?.getReader();
  if(!reader)fail(400,'bad_json');
  const bytes=new Uint8Array(BODY_LIMIT);
  let size=0;
  for(;;){
    const {value,done}=await reader.read(); if(done)break;
    if(size+value.byteLength>BODY_LIMIT){await reader.cancel();fail(413,'too_large');}
    bytes.set(value,size);size+=value.byteLength;
  }
  let body;
  try{body=JSON.parse(new TextDecoder().decode(bytes.subarray(0,size)));}catch{fail(400,'bad_json');}
  if(!isObject(body))fail(400,'bad_json');
  return body;
}
async function hash(value){
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
}
function secret(){return Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');}
function roomCode(){
  const bytes=new Uint32Array(1),max=Math.floor(0x100000000/900000)*900000;
  do{crypto.getRandomValues(bytes);}while(bytes[0]>=max);
  return String(100000+bytes[0]%900000);
}
async function rate(db,bucket,limit,now){
  const minute=Math.floor(now/60000);
  const row=await db.prepare(`INSERT INTO review_room_rate(bucket,minute,n) VALUES (?1,?2,1)
    ON CONFLICT(bucket,minute) DO UPDATE SET n=n+1 RETURNING n`).bind(bucket,minute).first();
  if(!row||row.n>limit)fail(429,'rate_limited');
}
async function publicRate(db,now,code){
  await rate(db,code?'public:join':'public:create',code?150:30,now);
  if(code)await rate(db,'join:'+code,24,now);
  await db.batch([
    db.prepare('DELETE FROM review_room_rate WHERE minute < ?1').bind(Math.floor(now/60000)-120),
    db.prepare('DELETE FROM review_rooms WHERE expires_at <= ?1').bind(now),
  ]);
}
const cleanName=value=>typeof value==='string'?value.replace(/[\u0000-\u001f\u007f-\u009f<>\u202a-\u202e\u2066-\u2069]/g,'').replace(/\s+/g,' ').trim().slice(0,16):'';
const parseState=row=>row.state_json?JSON.parse(row.state_json):null;
async function authenticate(db,request,code,now){
  const bearer=/^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('authorization')||'');
  if(!bearer)fail(401,'unauthorized');
  const tokenHash=await hash(bearer[1]);
  const actor=await db.prepare(`SELECT r.*,m.id,m.name,m.is_host,m.token_hash FROM review_room_members m
    JOIN review_rooms r ON r.code=m.room_code WHERE r.code=?1 AND m.token_hash=?2`).bind(code,tokenHash).first();
  if(!actor)fail(401,'unauthorized');
  if(actor.closed)fail(410,'room_closed');
  if(actor.expires_at<=now)fail(410,'room_expired');
  return actor;
}
async function snapshot(db,actor,cursor=0,actionsEnabled=false){
  const room=await db.prepare('SELECT * FROM review_rooms WHERE code=?1').bind(actor.code).first();
  const now=Date.now();
  if(!room||room.expires_at<=now)fail(410,'room_expired');
  if(room.closed)fail(410,'room_closed');
  const {results:players}=await db.prepare(`SELECT id,name FROM review_room_members WHERE room_code=?1 AND id<>'screen' ORDER BY joined_at,rowid`).bind(actor.code).all();
  let state=parseState(room);
  if(state){
    // Translate elapsed server time into the TV clock's timeline, so the
    // relative deadlines remain correct even with differently set clocks.
    if(typeof state.now==='number'&&room.state_received_at!==null)state.now+=Math.max(0,now-room.state_received_at);
    if(!actor.is_host){
      delete state._reviewCursor;
      if(Array.isArray(state.qs))state.qs=state.qs.map((id,i)=>['q','rev'].includes(state.ph)&&i===state.i?id:null);
      if(state.ph==='q'){
        if(Array.isArray(state.o))state.o=state.o.map(({i,tf})=>tf?{i,tf}:{i});
        state.a=Object.fromEntries(Object.entries(state.a||{}).map(([id,answer])=>[id,id===actor.id?answer:{}]));
        state.g={};
      }
    }
  }
  let actions=[];
  if(actor.is_host&&actionsEnabled){
    const result=await db.prepare(`SELECT seq,player_id,action_json FROM review_room_actions
      WHERE room_code=?1 AND seq>?2 ORDER BY seq LIMIT 100`).bind(actor.code,cursor).all();
    actions=result.results.map(row=>({seq:row.seq,from:row.player_id,data:JSON.parse(row.action_json)}));
    if(actions.length)cursor=actions.at(-1).seq;
  }
  return {ok:true,code:actor.code,me:actor.id,host:!!actor.is_host,screen:actor.id==='screen',players,state,cursor,actions};
}
async function create(db,body,now){
  // Preserve existing TV rooms while allowing a named host to play on a phone.
  const screen=body.name===undefined,name=screen?'TV':cleanName(body.name);
  if(!name)fail(400,'bad_name');
  const id=screen?'screen':crypto.randomUUID();
  await publicRate(db,now);
  const token=secret(),tokenHash=await hash(token);
  for(let i=0;i<16;i++){
    const code=roomCode();
    // A collision is skipped atomically; an existing room never gets a host.
    const result=await db.batch([
      db.prepare('INSERT OR IGNORE INTO review_rooms(code,created_at,expires_at,creation_nonce) VALUES (?1,?2,?3,?4)').bind(code,now,now+TTL,tokenHash),
      db.prepare(`INSERT INTO review_room_members(room_code,id,name,token_hash,is_host,joined_at)
        SELECT r.code,?4,?5,?2,1,?3 FROM review_rooms r WHERE r.code=?1 AND r.creation_nonce=?2`).bind(code,tokenHash,now,id,name),
    ]);
    if(changes(result[0])!==1)continue;
    return J({...await snapshot(db,{code,id,is_host:1}),token},201);
  }
  fail(503,'room_unavailable');
}
async function join(db,body,now){
  if(!matches(body.code,CODE))fail(400,'bad_code');
  const name=cleanName(body.name);
  if(!name)fail(400,'bad_name');
  await publicRate(db,now,body.code);
  const token=secret(),tokenHash=await hash(token),id=crypto.randomUUID();
  const inserted=await db.prepare(`INSERT INTO review_room_members(room_code,id,name,token_hash,is_host,joined_at)
    SELECT r.code,?2,?3,?4,0,?5 FROM review_rooms r WHERE r.code=?1 AND r.closed=0 AND r.expires_at>?5
    AND (r.phase IS NULL OR r.phase='set') AND (SELECT COUNT(*) FROM review_room_members m WHERE m.room_code=r.code AND m.id<>'screen') < ?6`).bind(body.code,id,name,tokenHash,now,MAX_PLAYERS).run();
  if(changes(inserted)!==1){
    const room=await db.prepare('SELECT closed,expires_at,phase FROM review_rooms WHERE code=?1').bind(body.code).first();
    if(!room)fail(404,'room_not_found');
    if(room.closed)fail(410,'room_closed');
    if(room.expires_at<=now)fail(410,'room_expired');
    if(room.phase&&room.phase!=='set')fail(409,'game_started');
    fail(409,'room_full');
  }
  return J({...await snapshot(db,{code:body.code,id,is_host:0}),token},201);
}
const stateKeys=['z','ph','k','src','d','n','sc','sk','a','g','lead','now','dl','qs','i','t0','T','o','own','ot','_reviewCursor'];
const questionId=id=>integer(id,0,1000000)||matches(id,SRC);
const playerMap=(value,check)=>isObject(value)&&Object.entries(value).length<=MAX_PLAYERS&&Object.entries(value).every(([key,item])=>matches(key,PLAYER_ID)&&check(item));
const goodAnswer=o=>onlyKeys(o,['v','t'])&&integer(o.v,-10000,10000)&&integer(o.t,0,Number.MAX_SAFE_INTEGER);
const goodResult=o=>onlyKeys(o,['p','ok'])&&integer(o.p,0,1000000000)&&typeof o.ok==='boolean';
// The host's own questions: plain text of limited length, shown to guests as text.
const text=(value,max)=>typeof value==='string'&&value.length<=max;
const goodOwn=own=>isObject(own)&&Object.entries(own).length<=20&&Object.entries(own).every(([id,q])=>/^own_\d{1,2}$/.test(id)&&onlyKeys(q,['c','q','a','ok','f'])&&
  text(q.q,200)&&text(q.f,200)&&(q.c==='tf'?typeof q.ok==='boolean':q.c==='my'&&Array.isArray(q.a)&&q.a.length>=2&&q.a.length<=4&&q.a.every(a=>text(a,80))));
function validState(s){
  if(!onlyKeys(s,stateKeys)||s.z!=='zerek'||!PHASES.has(s.ph)||!integer(s.k,1,1000000)||
    !matches(s.src,SRC)||!Array.isArray(s.d)||!s.d.length||s.d.length>3||!s.d.every(v=>integer(v,1,3))||
    !integer(s.n,1,20)||!integer(s.now,0,Number.MAX_SAFE_INTEGER)||
    !(s.lead===''||matches(s.lead,PLAYER_ID))||!playerMap(s.sc,n=>integer(n,0,1000000000)))return false;
  if(s._reviewCursor!==undefined&&!integer(s._reviewCursor,0,Number.MAX_SAFE_INTEGER))return false;
  if(s.sk!==undefined&&!playerMap(s.sk,n=>integer(n,0,100)))return false;
  if(s.a!==undefined&&!playerMap(s.a,goodAnswer))return false;
  if(s.g!==undefined&&!playerMap(s.g,goodResult))return false;
  if(s.ot!==undefined&&!text(s.ot,40)||s.own!==undefined&&!goodOwn(s.own))return false;
  if(s.ph==='set')return true;
  if(!Array.isArray(s.qs)||s.qs.length!==s.n||!s.qs.every(questionId)||
    !integer(s.i,-1,s.qs.length)||!integer(s.dl,0,Number.MAX_SAFE_INTEGER))return false;
  if(s.ph==='go')return s.i===-1&&s.dl>=s.now-5000&&s.dl-s.now<=60000;
  if(s.ph==='end')return s.i===s.qs.length;
  if(s.i<0||s.i>=s.qs.length||!integer(s.T,1,120)||!integer(s.t0,0,Number.MAX_SAFE_INTEGER)||s.t0>s.now+2000||
    !playerMap(s.a,goodAnswer)||s.dl<s.now-10000||s.dl-s.now>120000)return false;
  if(!(s.o===null||Array.isArray(s.o)&&s.o.length>=2&&s.o.length<=4&&s.o.every(o=>onlyKeys(o,['i','ok','tf'])&&integer(o.i,0,3)&&typeof o.ok==='boolean'&&(o.tf===undefined||o.tf==='T'||o.tf==='F'))))return false;
  return s.ph!=='rev'||playerMap(s.g,goodResult);
}
function transitionOkay(previous,next){
  if(!previous)return next.ph==='set';
  if(!NEXT_PHASE[previous.ph].includes(next.ph))return false;
  if(next.ph==='q'){
    if(previous.ph==='q')return next.i===previous.i&&next.t0===previous.t0&&next.dl===previous.dl;
    return next.i===previous.i+1;
  }
  if(next.ph==='rev')return next.i===previous.i&&next.t0===previous.t0;
  if(next.ph==='end')return previous.i===next.i-1;
  return true;
}
async function putState(db,actor,body,cursor,now){
  if(!actor.is_host)fail(403,'host_only');
  const s=body.state;
  if(!validState(s))fail(400,'bad_state');
  const serialized=JSON.stringify(s);
  if(new TextEncoder().encode(serialized).length>STATE_LIMIT)fail(413,'too_large');
  if(s.k===actor.revision&&serialized===actor.state_json)return J(await snapshot(db,actor,cursor));
  const previous=parseState(actor);
  if(s.k<=actor.revision||!transitionOkay(previous,s))fail(409,'state_conflict');
  const deadline=s.ph==='q'?(previous?.ph==='q'?actor.deadline_at:now+Math.max(0,s.dl-s.now)):null;
  const updated=await db.prepare(`UPDATE review_rooms SET revision=?2,phase=?3,state_json=?4,state_received_at=?5,deadline_at=?6
    WHERE code=?1 AND revision=?7 AND closed=0 AND expires_at>?5`).bind(actor.code,s.k,s.ph,serialized,now,deadline,actor.revision).run();
  if(changes(updated)!==1){
    const current=await db.prepare('SELECT revision,state_json FROM review_rooms WHERE code=?1').bind(actor.code).first();
    if(current?.revision!==s.k||current.state_json!==serialized)fail(409,'state_conflict');
  }
  return J(await snapshot(db,actor,cursor));
}
function normalizeAction(data){
  if(!onlyKeys(data,['a','i','v'])||typeof data.a!=='string')fail(400,'bad_action');
  if(data.a==='ans'&&integer(data.i,0,19)&&integer(data.v,-10000,10000))return {a:'ans',i:data.i,v:data.v};
  if(data.a==='src'&&matches(data.v,SRC))return {a:'src',v:data.v};
  if(data.a==='n'&&[5,10,15,20].includes(data.v))return {a:'n',v:data.v};
  if(data.a==='d'&&[1,2,3].includes(data.v))return {a:'d',v:data.v};
  if(['go','again'].includes(data.a)&&data.i===undefined&&data.v===undefined)return {a:data.a};
  fail(400,'bad_action');
}
async function sendAction(db,actor,body,cursor,now){
  if(actor.is_host)fail(403,'player_only');
  if(!matches(body.requestId,REQUEST_ID))fail(400,'bad_request_id');
  const data=normalizeAction(body.data),original=JSON.stringify(data);
  const old=await db.prepare('SELECT request_json FROM review_room_actions WHERE room_code=?1 AND player_id=?2 AND request_id=?3').bind(actor.code,actor.id,body.requestId).first();
  if(old){
    if(old.request_json!==original)fail(409,'request_conflict');
    return J(await snapshot(db,actor,cursor));
  }
  await rate(db,'action:'+actor.token_hash,30,now);
  const s=parseState(actor);
  let answerKey=null,accepted={...data},guard,bindings=[];
  if(data.a==='ans'){
    if(!s||s.ph!=='q'||s.i!==data.i||now>actor.deadline_at+1500||(s.o!==null&&!integer(data.v,0,s.o.length-1)))fail(409,'question_closed');
    answerKey=s.t0+':'+s.i;
    const previous=await db.prepare('SELECT request_json FROM review_room_actions WHERE room_code=?1 AND player_id=?2 AND answer_key=?3').bind(actor.code,actor.id,answerKey).first();
    if(previous){
      if(previous.request_json!==original)fail(409,'answer_locked');
      return J(await snapshot(db,actor,cursor));
    }
    accepted={...data,t0:s.t0,receivedAt:Math.max(s.t0,Math.min(s.dl,s.dl-(actor.deadline_at-now)))};
    guard="r.phase='q' AND json_extract(r.state_json,'$.i')=?9 AND json_extract(r.state_json,'$.t0')=?10 AND r.deadline_at+1500>=?7";
    bindings=[data.i,s.t0];
  }else{
    const phase=data.a==='again'?'end':'set';
    if(!s||s.ph!==phase||s.lead!==actor.id)fail(403,'lead_only');
    guard="r.phase=?9 AND json_extract(r.state_json,'$.lead')=?2";
    bindings=[phase];
  }
  // Conditional write and the unique answer slot enforce phase and one answer
  // even when several phones send requests concurrently.
  const inserted=await db.prepare(`INSERT OR IGNORE INTO review_room_actions(room_code,player_id,request_id,request_json,action_json,answer_key,created_at)
    SELECT r.code,?2,?3,?4,?5,?6,?7 FROM review_rooms r WHERE r.code=?1 AND r.closed=0 AND r.expires_at>?7
    AND EXISTS(SELECT 1 FROM review_room_members m WHERE m.room_code=r.code AND m.id=?2 AND m.is_host=0)
    AND (SELECT COUNT(*) FROM review_room_actions a WHERE a.room_code=r.code) < ?8 AND ${guard}`).bind(actor.code,actor.id,body.requestId,original,JSON.stringify(accepted),answerKey,now,MAX_ACTIONS,...bindings).run();
  if(changes(inserted)!==1){
    const repeat=await db.prepare(`SELECT request_json FROM review_room_actions WHERE room_code=?1 AND player_id=?2
      AND (request_id=?3 OR (?4 IS NOT NULL AND answer_key=?4))`).bind(actor.code,actor.id,body.requestId,answerKey).first();
    if(repeat?.request_json!==original)fail(409,data.a==='ans'?'answer_locked':'action_conflict');
  }
  return J(await snapshot(db,actor,cursor));
}
export async function onRequest({request,env}){
  const url=new URL(request.url);
  if(!permittedHost(url))return J({ok:false,error:'not_found'},404);
  if(request.method!=='POST')return J({ok:false,error:'method_not_allowed'},405);
  const origin=request.headers.get('origin');
  if((origin&&origin!==url.origin)||request.headers.get('sec-fetch-site')==='cross-site')return J({ok:false,error:'forbidden'},403);
  try{
    const db=env.LB_DB;
    if(!db)fail(503,'room_unavailable');
    const body=await readBody(request),now=Date.now();
    if(body.op==='create')return await create(db,body,now);
    if(body.op==='join')return await join(db,body,now);
    if(!matches(body.code,CODE))fail(400,'bad_code');
    const cursor=body.cursor===undefined?0:body.cursor;
    if(!integer(cursor,0,Number.MAX_SAFE_INTEGER))fail(400,'bad_cursor');
    const actor=await authenticate(db,request,body.code,now);
    if(body.op==='poll')return J(await snapshot(db,actor,cursor,true));
    if(body.op==='state')return await putState(db,actor,body,cursor,now);
    if(body.op==='action')return await sendAction(db,actor,body,cursor,now);
    if(body.op==='close'&&actor.is_host){
      await db.prepare('UPDATE review_rooms SET closed=1 WHERE code=?1').bind(actor.code).run();
      return J({ok:true,code:actor.code,me:actor.id,host:true,screen:actor.id==='screen',players:[],state:null,cursor,actions:[]});
    }
    if(body.op==='leave'&&!actor.is_host){
      await db.prepare('DELETE FROM review_room_members WHERE room_code=?1 AND id=?2').bind(actor.code,actor.id).run();
      return J(await snapshot(db,actor,cursor));
    }
    if(body.op==='close'||body.op==='leave')fail(403,'forbidden');
    fail(400,'bad_op');
  }catch(error){
    if(error instanceof ApiError)return J({ok:false,error:error.message},error.status);
    return J({ok:false,error:'room_unavailable'},503);
  }
}
