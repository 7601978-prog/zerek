// Таблица лидеров «Зерек» для Cloudflare Pages (база D1, привязка LB_DB).
const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const int = (v, max) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));
const ok = (s, re) => typeof s === 'string' && re.test(s);
const ID = /^[0-9a-f]{16}$/, KEY = /^[0-9a-f]{32}$/;

export async function onRequestGet({ env }) {
  const { results } = await env.LB_DB.prepare('SELECT id,n,b,d,dd,s,t FROM lb ORDER BY at DESC LIMIT 1000').all();
  return J({ rows: results || [] });
}

export async function onRequestPost({ request, env }) {
  let x; try { x = await request.json(); } catch { return J({ error: 'bad_json' }, 400); }
  if (!ok(x.id, ID) || !ok(x.k, KEY)) return J({ error: 'bad_id' }, 400);
  const n = String(x.n || '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 20);
  if (!n) return J({ error: 'bad_name' }, 400);
  const dd = ok(x.dd, /^\d{4}-\d{2}-\d{2}$/) ? x.dd : '';
  const row = [x.id, x.k, n, int(x.b, 200000), int(x.d, 100000), dd, int(x.s, 36), int(x.t, 2000000), Date.now()];
  const r = await env.LB_DB.prepare(
    `INSERT INTO lb (id,k,n,b,d,dd,s,t,at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9)
     ON CONFLICT(id) DO UPDATE SET n=excluded.n,b=excluded.b,d=excluded.d,dd=excluded.dd,s=excluded.s,t=excluded.t,at=excluded.at WHERE lb.k=excluded.k`
  ).bind(...row).run();
  if (!r.meta || !r.meta.changes) return J({ error: 'forbidden' }, 403);
  return J({ ok: true });
}

export async function onRequestDelete({ request, env }) {
  let x; try { x = await request.json(); } catch { return J({ error: 'bad_json' }, 400); }
  if (!ok(x.id, ID) || !ok(x.k, KEY)) return J({ error: 'bad_id' }, 400);
  await env.LB_DB.prepare('DELETE FROM lb WHERE id=?1 AND k=?2').bind(x.id, x.k).run();
  return J({ ok: true });
}
