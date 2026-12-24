const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium,webkit}=require(process.env.FUNTECH_PLAYWRIGHT||'playwright');
const root=path.resolve(process.argv[2]||'public');
async function test(engine){
 const browser=await engine.launch();
 try {
 const clients=[], states=[],errors=[];
 const players=[{id:'host',name:'Host'},{id:'p1',name:'One'},{id:'p2',name:'Two'}];
 const emit=(p,type,data)=>p.evaluate(([k,v])=>window.events[k](v),[type,data]);
 for (const [i,lang] of ['kk','ru','en'].entries()){
  const p=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});clients.push(p);
  p.setDefaultTimeout(8000);p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',async route=>{
   const u=new URL(route.request().url()),f=path.join(root,u.pathname==='/'?'index.html':u.pathname);
   if(u.hostname==='test.local'&&f.startsWith(root+path.sep)&&fs.existsSync(f))return route.fulfill({path:f});
   return route.abort()
  });
  await p.exposeFunction('publish',async state=>{states.push(state);await Promise.all(clients.slice(1).map(c=>emit(c,'roomState',{state})))});
  await p.exposeFunction('__sendSDKAction',data=>emit(clients[0],'roomAction',{from:players[i].id,data}));
  await p.addInitScript(({i,players,lang})=>{
   window.events={};window.FuntechSDK={
    on:(k,fn)=>{window.events[k]=fn},ready(){},
    init:async()=>({lang,mode:'room',room:{code:'123456',you:players[i].id,isHost:i===0,isScreen:false,players}}),
    room:{setState:s=>window.publish(s),action:d=>window.__sendSDKAction(d)}
   }
  },{i,players,lang});
  await p.goto('https://test.local/?lang='+lang)
 }
 const [host,p1,p2]=clients;
 await host.locator('#review-settings').click();await host.locator('[data-rs="bil"]').click();
 await host.locator('#review-settings').click();await host.locator('#rgo').click();
 for(const page of clients)await page.waitForSelector('[data-ra="0"]');
 const q=states.at(-1);
 assert.equal(q.ph,'q');assert(q.qs.slice(1).every(v=>v===null));
 for(const o of q.o){assert.deepEqual(Object.keys(o),['labels']);assert.deepEqual(Object.keys(o.labels).sort(),['en','kk','ru'])}
 for(const [i,p] of clients.entries())assert.equal((await p.locator('[data-ra="0"] span').last().textContent()).trim(),q.o[0].labels[['kk','ru','en'][i]].trim());
 await p1.locator('[data-ra="0"]').click();for(let j=0;j<45&&!states.at(-1).a.p1;j++)await p2.waitForTimeout(60);
 const update=states.at(-1);assert.deepEqual(update.a.p1,{});assert.deepEqual(update.o,q.o);
 for(const p of [p1,host]){
   await p.reload();await emit(p,'roomState',{state:update});await p.waitForSelector('[data-ra="0"]');
 }
 assert(await p1.locator('[data-ra="0"]').isDisabled());
 await p2.locator('[data-ra="1"]').click();await host.locator('[data-ra="2"]').click();
 await p1.waitForSelector('.rres');const rev=states.at(-1);assert.equal(rev.ph,'rev');
 assert.equal(rev.o.filter(o=>o.ok).length,1);
 for(const [id,v] of Object.entries({p1:0,p2:1,host:2})){
  assert.equal(rev.a[id].v,v);assert.equal(rev.g[id].ok,rev.o[v].ok);
  assert.equal(rev.g[id].p>0,rev.o[v].ok)
 }
 assert.deepEqual(errors,[]);console.log('PASS',engine.name(),'real client with local SDK, 3 languages, hidden answers and votes, guest + host reload, reveal and scoring')
 }finally{await browser.close()}
}
(async()=>{await test(chromium);await test(webkit)})().catch(e=>{console.error(e);process.exitCode=1});
