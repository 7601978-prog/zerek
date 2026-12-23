// Public leaderboard. Published scores are derived from a completed answer proof.
import { validPlan, verifyProof } from './rank-proof.js';
import { cleanName, crudeName } from './nickname.js';
const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const ok = (s, re) => typeof s === 'string' && re.test(s);
const ID = /^[0-9a-f]{16}$/, KEY = /^[0-9a-f]{32}$/, RUN = /^[0-9a-f-]{36}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const LIMIT = 32 * 1024;
async function payload(request) {
  if (Number(request.headers.get('content-length') || 0) > LIMIT) throw new Error('large');
  const reader = request.body?.getReader();
  if (!reader) throw new Error('json');
  const bytes = new Uint8Array(LIMIT);
  let size=0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (size+value.byteLength > LIMIT) { await reader.cancel(); throw new Error('large'); }
    bytes.set(value,size); size+=value.byteLength;
  }
  const body = JSON.parse(new TextDecoder().decode(bytes.subarray(0,size)));
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('json');
  return body;
}
async function limited(request,env,id) {
  const minute=Math.floor(Date.now()/60000);
  const raw=request.headers.get('cf-connecting-ip') || 'local';
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(raw+':'+Math.floor(minute/60)));
  const hash=Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('');
  const sql='INSERT INTO lb_rate (bucket,minute,n) VALUES (?1,?2,1) ON CONFLICT(bucket,minute) DO UPDATE SET n=n+1 RETURNING n';
  const [ip,player] = await env.LB_DB.batch([
    env.LB_DB.prepare(sql).bind('ip:'+hash,minute),
    env.LB_DB.prepare(sql).bind('id:'+id,minute),
    env.LB_DB.prepare('DELETE FROM lb_rate WHERE minute < ?1').bind(minute-120),
  ]);
  return (ip.results?.[0]?.n||0)>60 || (player.results?.[0]?.n||0)>20;
}
async function input({request,env}) {
  let x;
  try { x=await payload(request); } catch(e) { return {error:J({error:e.message==='large'?'too_large':'bad_json'},e.message==='large'?413:400)}; }
  if (!ok(x.id,ID)||!ok(x.k,KEY)) return {error:J({error:'bad_id'},400)};
  if (await limited(request,env,x.id)) return {error:J({error:'rate_limited'},429)};
  return {x};
}
async function owns(db,x) {
  return !!(await db.prepare('SELECT id FROM lb WHERE id=?1 AND k=?2').bind(x.id,x.k).first());
}
const todayNear = day => ok(day,DAY) && Math.abs(Date.parse(day+'T00:00:00Z')-Date.now()) < 48*3600000;

export async function onRequestGet({ env }) {
  const { results } = await env.LB_DB.prepare('SELECT id,n,b,d,dd,s,t FROM lb ORDER BY at DESC LIMIT 1000').all();
  // Names saved before the check stay in the table, but a crude one is not shown.
  return J({ rows: (results || []).map(row => crudeName(row.n) ? { ...row, n: '•••' } : row) });
}

// Start a ranked run. A ticket belongs to one leaderboard player and one question plan.
export async function onRequestPut(context) {
  const {env}=context, {x,error}=await input(context); if(error)return error;
  const db=env.LB_DB;
  if(!await owns(db,x))return J({error:'forbidden'},403);
  if(x.mode==='daily'&&!todayNear(x.day))return J({error:'bad_day'},400);
  if(!validPlan(x.mode,x.level,x.day,x.ids))return J({error:'bad_plan'},400);
  const token=crypto.randomUUID(), now=Date.now();
  await db.batch([
    db.prepare('DELETE FROM lb_runs WHERE score IS NULL AND started < ?1').bind(now-86400000),
    db.prepare('INSERT INTO lb_runs (token,player,mode,level,day,plan,started) VALUES (?1,?2,?3,?4,?5,?6,?7)').bind(token,x.id,x.mode,x.mode==='level'?x.level:-1,x.mode==='daily'?x.day:'',JSON.stringify(x.ids),now)
  ]);
  return J({token},201);
}

export async function onRequestPost(context) {
  const {env}=context, {x,error}=await input(context); if(error)return error;
  const db=env.LB_DB,n=cleanName(x.n);
  if(!n||crudeName(n))return J({error:'bad_name'},400);
  // Existing unverified historical records remain readable. Registration and
  // old clients can edit a nickname, but cannot write numeric ranking values.
  await db.prepare('INSERT INTO lb (id,k,n,at) VALUES (?1,?2,?3,?4) ON CONFLICT(id) DO UPDATE SET n=excluded.n,at=excluded.at WHERE lb.k=excluded.k').bind(x.id,x.k,n,Date.now()).run();
  if(!await owns(db,x))return J({error:'forbidden'},403);
  if(!x.run)return J({ok:true});
  if(!ok(x.run,RUN))return J({error:'bad_run'},400);
  const run=await db.prepare('SELECT * FROM lb_runs WHERE token=?1 AND player=?2').bind(x.run,x.id).first();
  if(!run)return J({error:'bad_run'},404);
  if(run.score!==null)return J({ok:true,score:run.score,stars:run.stars});
  const now=Date.now();
  if(now-run.started>86400000)return J({error:'expired'},410);
  const checked=verifyProof(run,x.proof,now-run.started,x.melody);
  if(!checked)return J({error:'bad_proof'},400);
  // Consuming the ticket and updating aggregate results are atomic. Existing
  // historical scores are retained until subsequently verified runs beat them.
  await db.batch([
    db.prepare('UPDATE lb_runs SET score=?1,stars=?2 WHERE token=?3 AND player=?4 AND score IS NULL').bind(checked.score,checked.stars,x.run,x.id),
    db.prepare(`UPDATE lb SET
      b=MAX(b,COALESCE((SELECT MAX(score) FROM lb_runs WHERE player=?1 AND mode='blitz'),0)),
      d=CASE WHEN ?2='daily' AND ?3>=dd THEN CASE WHEN ?3=dd THEN MAX(d,COALESCE((SELECT MAX(score) FROM lb_runs WHERE player=?1 AND mode='daily' AND day=?3),0)) ELSE COALESCE((SELECT MAX(score) FROM lb_runs WHERE player=?1 AND mode='daily' AND day=?3),0) END ELSE d END,
      dd=CASE WHEN ?2='daily' AND ?3>=dd THEN ?3 ELSE dd END,
      s=MAX(s,COALESCE((SELECT SUM(stars) FROM (SELECT MAX(stars) stars FROM lb_runs WHERE player=?1 AND mode='level' AND score IS NOT NULL GROUP BY level)),0)),
      t=MAX(t,COALESCE((SELECT SUM(score) FROM (SELECT MAX(score) score FROM lb_runs WHERE player=?1 AND mode='level' AND score IS NOT NULL GROUP BY level)),0)),
      at=?4 WHERE id=?1`).bind(x.id,run.mode,run.day,now)
  ]);
  return J({ok:true,score:checked.score,stars:checked.stars});
}

export async function onRequestDelete(context) {
  const {env}=context,{x,error}=await input(context); if(error)return error;
  if(!await owns(env.LB_DB,x))return J({error:'forbidden'},403);
  await env.LB_DB.batch([
    env.LB_DB.prepare('DELETE FROM lb_runs WHERE player=?1').bind(x.id),
    env.LB_DB.prepare('DELETE FROM lb WHERE id=?1 AND k=?2').bind(x.id,x.k)
  ]);
  return J({ok:true});
}
