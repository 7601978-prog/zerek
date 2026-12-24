import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.env.FUNTECH_PLAYWRIGHT || 'playwright');
const stage='https://funtech-staging.7601978.workers.dev',prod='https://funtech.kz';
const portal=new URL(process.argv[2]||stage).origin,expected=process.env.RELEASE_COMMIT||process.env.GITHUB_SHA;
const local=process.env.FUNTECH_LOCAL_GAME_DIR?resolve(process.env.FUNTECH_LOCAL_GAME_DIR):null;
assert([stage,prod].includes(portal));assert(!local||portal===stage);
if(portal===prod)assert(process.argv.includes('--production')&&/^[a-f0-9]{40}$/.test(expected||''),'Production requires exact RELEASE_COMMIT and --production');
const cardURL=new URL('/api/v1/games/zerek',portal);
if(expected)cardURL.searchParams.set('release',expected);
let game,origin,last;
for(let attempt=0;attempt<12;attempt++){
 try{
  const card=await fetch(cardURL,{headers:{'user-agent':'funtech-ci','cache-control':'no-cache'},signal:AbortSignal.timeout(15000)});
  assert(card.ok,`Catalog HTTP ${card.status}`);
  ({game}=await card.json());assert.equal(game.id,'zerek');assert.equal(game.status,'published');assert.equal(game.portalRooms,true);assert.equal(game.maxPlayers,8);
  if(expected)assert.equal(game.sourceCommit,expected,'Publisher has not activated the requested commit');
  origin=new URL(game.playUrl).origin;assert.equal(origin,portal===stage?'https://stage-zerek.funtech.kz':'https://zerek.funtech.kz');
  const marker=await fetch(origin+'/funtech-release.json',{headers:{'cache-control':'no-cache','user-agent':'funtech-ci'},signal:AbortSignal.timeout(15000)});
  assert(marker.ok);assert.equal((await marker.json()).commit,game.sourceCommit,'Public game build differs from Publisher');
  last=null;break;
 }catch(error){last=error;if(attempt<11)await new Promise(resolve=>setTimeout(resolve,5000))}
}
if(last)throw last;
const out=process.env.FUNTECH_SCREENSHOTS;if(out)mkdirSync(out,{recursive:true});
const browser=await chromium.launch({headless:true,...(process.env.FUNTECH_CHROME?{executablePath:process.env.FUNTECH_CHROME}:{})});
const pages=[],errors=[],names=['Smoke A','Smoke B','Smoke C'],languages=['kk','ru','en'];let state,roster,code,exited,passed=false;
async function until(fn,message,ms=25000){const end=Date.now()+ms;while(Date.now()<end){const v=fn();if(v)return v;await new Promise(r=>setTimeout(r,120))}throw Error(message)}
const frame=p=>p.frameLocator(`iframe[src^="${origin}/"]`);
const shot=async(p,name)=>{if(out)await p.screenshot({path:join(out,'portal-phone-'+name+'.png')})};
async function open(width,height,lang,tv=false){
 const ctx=await browser.newContext({viewport:{width,height},serviceWorkers:'block',locale:lang==='kk'?'kk-KZ':lang==='ru'?'ru-RU':'en-US',...(tv?{userAgent:'Mozilla/5.0 (SMART-TV; Linux; Tizen 6.0) AppleWebKit/537.36 (KHTML, like Gecko) TV Safari/537.36'}:{isMobile:true,hasTouch:true})});
 const p=await ctx.newPage();pages.push(p);p.setDefaultTimeout(25000);p.on('pageerror',e=>errors.push(e.message));
 await p.route(portal+'/api/v1/events',r=>r.fulfill({status:200,contentType:'application/json',body:'{}'}));
 if(local)await p.route(origin+'/**',async r=>{const u=new URL(r.request().url());if(u.pathname.startsWith('/__funtech/')||u.pathname.startsWith('/api/'))return r.continue();if(u.pathname==='/'||u.pathname==='/index.html'){
  const live=await r.fetch();assert(live.ok());const parts=[...(await live.text()).matchAll(/<script data-funtech="(legacy|audio|device|native-home)"[^>]*>[\s\S]*?<\/script>/g)];assert.equal(parts.length,4);
  const head=parts.filter(m=>['legacy','audio'].includes(m[1])).map(m=>m[0]).join(''),body=parts.filter(m=>['device','native-home'].includes(m[1])).map(m=>m[0]).join('');
  const html=readFileSync(join(local,'index.html'),'utf8').replace(/<head[^>]*>/i,t=>t+head).replace(/<\/body>/i,()=>body+'</body>');return r.fulfill({response:live,body:html});}
  const file=resolve(local,'.'+decodeURIComponent(u.pathname));if(file.startsWith(local+sep)&&existsSync(file)&&statSync(file).isFile())return r.fulfill({path:file});return r.continue();});
 await p.addInitScript(({lang,portal,origin})=>{if(location.origin===origin&&!localStorage.getItem('bilgir:v1'))localStorage.setItem('bilgir:v1',JSON.stringify({lang,mute:true,help:{solo:1}}));if(location.origin!==portal)return;localStorage.setItem('ft:lang',lang);const sockets=[],Native=window.WebSocket;window.WebSocket=class extends Native{constructor(url,protocols){super(url,protocols);if(new URL(this.url).pathname.startsWith('/api/v1/rooms/'))sockets.push(this)}};window.__zerekSmokeSockets=sockets},{lang,portal,origin});return p;
}
function observe(tv){tv.on('websocket',s=>{if(!new URL(s.url()).pathname.startsWith('/api/v1/rooms/'))return;s.on('framereceived',e=>{if(typeof e.payload!=='string')return;try{const m=JSON.parse(e.payload);if(m.t==='room')roster=m.room;if(m.t==='state'&&m.state?.z==='zerek')state=m.state}catch{}})})}
async function leave(p){if(!code||p.isClosed())return false;return p.evaluate(code=>{const s=(window.__zerekSmokeSockets||[]).findLast(w=>w.readyState===WebSocket.OPEN&&new URL(w.url).pathname===`/api/v1/rooms/${code}/ws`);if(!s)return false;return new Promise(resolve=>{const t=setTimeout(()=>resolve(false),5000);s.addEventListener('close',e=>{clearTimeout(t);resolve(e.code===1000||e.reason==='left')},{once:true});s.send(JSON.stringify({t:'leave'}))})},code).catch(()=>false)}
const question=(f,i)=>f.locator('.qcard .num').filter({hasText:new RegExp(`^${i+1} / 5$`)}).waitFor();
try{
 const tv=await open(1280,720,'ru',true);observe(tv);
 // The main Zerek tile is the actual TV remote game, never an implicit room host.
 // Fail closed if the portal regresses: count and intercept the room POST before it can create a fixture.
 const roomCreateUrl=url=>url.origin===portal&&(url.pathname==='/api/v1/rooms'||url.pathname==='/api/v1/rooms/');
 let implicitRoomCreates=0;
 const rejectImplicitRoom=async route=>{
  if(route.request().method()==='POST'){
   implicitRoomCreates++;
   return route.fulfill({status:409,contentType:'application/json',body:'{}'});
  }
  return route.continue();
 };
 await tv.route(roomCreateUrl,rejectImplicitRoom);
 try{
  await tv.goto(portal+'/tv',{waitUntil:'domcontentloaded'});
  const remote=tv.locator('[data-tv-game-launch="zerek"]');
  await remote.waitFor();assert.equal(await remote.count(),1);
  await remote.focus();await tv.keyboard.press('Enter');
  await tv.waitForURL(u=>u.pathname==='/tv/play/zerek');
  await tv.locator('.gameframe[data-status=ready]').waitFor({state:'visible'});
  const solo=frame(tv);
  const start=solo.locator('[data-go="tvquick"]');await start.waitFor();
  await start.focus();await tv.keyboard.press('Enter');
  const answer=solo.locator('[data-a="0"]');await answer.waitFor();
  await question(solo,0);await tv.waitForTimeout(500);await answer.focus();await tv.keyboard.press('Enter');
  await solo.locator('#next').waitFor();
  assert.equal(implicitRoomCreates,0,'TV remote tile must not create a generic room');
  await shot(tv,'remote-solo');
  // Return to the catalogue while the forbidden implicit POST is still intercepted.
  await tv.goto(portal+'/tv',{waitUntil:'domcontentloaded'});
  assert.equal(implicitRoomCreates,0,'TV solo navigation unexpectedly created a room');
  console.log('PASS Zerek TV remote tile: direct solo route, first answer, no room creation');
 }finally{await tv.unroute(roomCreateUrl,rejectImplicitRoom)}
 // Shared play is now a separate, deliberate selection; keep the full controller regression.
 const tile=tv.locator('[data-tv-shared-room-launch="zerek"]');await tile.waitFor();assert.equal(await tile.count(),1);await tile.focus();await tv.keyboard.press('Enter');
 await tv.waitForURL(u=>/\/tv\/room\/\d{6}$/.test(u.pathname));code=new URL(tv.url()).pathname.split('/').at(-1);const qr=tv.locator('.tv-join img[alt="QR"]');await qr.waitFor();assert.match(await qr.getAttribute('src'),/^data:image\/png;base64,/);assert.equal((await tv.locator('.code-big').textContent()).trim(),code);assert.match(await tv.locator('.tv-url').textContent(),new RegExp(`/room/${code}`));console.log('Room created:',code,'QR and manual code visible');await shot(tv,'lobby');
 const phones=await Promise.all([open(390,844,'kk'),open(360,740,'ru'),open(320,640,'en')]);
 for(let j=0;j<3;j++){const p=phones[j];await p.goto(portal+'/room/'+code,{waitUntil:'domcontentloaded'});await p.locator('#nm').fill(names[j]);await p.locator('.row .btn.primary').tap();await p.locator('.room .players').waitFor()}
 await until(()=>roster?.players?.filter(p=>p.role==='player'&&p.online).length===3,'Three phones did not join');const players=names.map(n=>roster.players.find(p=>p.name===n));assert(players.every(Boolean));assert.equal(new Set(players.map(p=>p.id)).size,3);const hostId=roster.hostId;assert.equal(roster.players.find(p=>p.id===hostId).role,'tv');await shot(tv,'lobby-three');
 await tv.locator('.tv-actions .btn.primary').focus();assert(await tv.locator('.tv-actions .btn.primary').isEnabled());await tv.keyboard.press('Enter');const tf=frame(tv);await tf.locator('#rgo').waitFor();await Promise.all(phones.map(p=>frame(p).locator('.rph').waitFor()));await until(()=>state?.ph==='set','Setup state missing');const initial=state.n;if(expected||local)assert.equal(initial,5,'TV must default to five questions');
 const settings=tf.locator('#review-settings, #room-settings');if(await settings.count()&&!(await tf.locator('[data-rs="tf"]').isVisible()))await settings.first().click();await tf.locator('[data-rs="tf"]').click();if(initial!==5)await tf.locator('[data-rn="5"]').click();await until(()=>state?.src==='tf'&&state?.n===5,'Five question topic missing');if(await settings.count()&&await tf.locator('[data-rs="tf"]').isVisible())await settings.first().click();await tf.locator('#rgo').focus();await tv.keyboard.press('Enter');
 for(let i=0;i<5;i++){
  const q=await until(()=>state?.ph==='q'&&state.i===i&&state,`Question ${i+1} missing`);assert(q.o?.length>=2);assert.deepEqual(q.o,[{tf:"T"},{tf:"F"}]);assert(q.qs.slice(i+1).every(id=>id===null));await question(tf,i);await Promise.all(phones.map(p=>question(frame(p),i)));assert.equal(await tf.locator('.rtv .ans button:not([disabled])').count(),0);
  for(let j=0;j<3;j++){const f=frame(phones[j]);assert.equal(await f.locator('[data-ra]:not([disabled])').count(),q.o.length);assert.equal(await f.locator('html').getAttribute('lang'),languages[j])}
  if(i===0){await shot(tv,'question');await shot(phones[0],'phone-kk');await shot(phones[2],'phone-en');await phones[1].reload({waitUntil:'domcontentloaded'});await question(frame(phones[1]),i);await frame(phones[1]).locator('[data-ra]:not([disabled])').first().waitFor();assert.equal((await frame(phones[1]).locator('.rph .rme').textContent()).trim(),names[1]);await until(()=>roster?.players?.some(p=>p.id===players[1].id&&p.online),'Seat not restored')}
  await frame(phones[0]).locator(`[data-ra="0"]`).tap();await until(()=>state?.a?.[players[0].id],'Answer not accepted');assert.equal(await frame(phones[0]).locator('[data-ra]:not([disabled])').count(),0);await Promise.all(phones.slice(1).map(p=>frame(p).locator(`[data-ra="1"]`).tap()));const reveal=await until(()=>state?.ph==='rev'&&state.i===i&&state,`Reveal ${i+1} missing`);for(const [j,p] of players.entries()){const hit=reveal.o[j?1:0].ok;assert.equal(reveal.g[p.id].ok,hit);assert.equal(reveal.g[p.id].p>0,hit)}await tf.locator('.rrev').waitFor();await Promise.all(phones.map(p=>frame(p).locator('.rres').waitFor()));if(i===0){await shot(tv,'reveal');await shot(phones[0],'answer-right');await shot(phones[2],'answer-wrong')}console.log(`Question ${i+1}/5: three answers and reveal synchronized`);
 }
 const final=await until(()=>state?.ph==='end'&&state,'Final scores missing');await tf.locator('.podium').waitFor();await Promise.all(phones.map(p=>frame(p).locator('.podium').waitFor()));for(const n of names)assert((await tf.locator('.podium').textContent()).includes(n));assert(players.some(p=>final.sc[p.id]>0));assert(!final.sc[hostId]);await shot(tv,'result');await shot(phones[0],'phone-result');
 const again=tf.locator('#ragain');
 assert.equal((await again.textContent()).trim(),'Новая игра');
 await again.focus();await tv.keyboard.press('Enter');
 await until(()=>state?.ph==='set'&&state.k>final.k,'Rematch lobby missing');
 assert.equal(new URL(tv.url()).pathname,`/tv/room/${code}`);
 assert.equal((await tf.locator('.review-room-code').textContent()).trim(),code);
 const choices=[['Қалу','Шығу'],['Остаться','Выйти'],['Stay','Leave']];
 for(const [index,phone] of phones.entries()){
  const prompt=frame(phone).locator('#room-rematch');
  await prompt.waitFor();
  assert.deepEqual(await prompt.locator('button').allTextContents(),choices[index]);
  assert.equal(new URL(phone.url()).pathname,`/room/${code}`);
 }
 await shot(phones[1],'phone-rematch-choice');
 const [first,second,leaving]=phones;
 await Promise.all([first,second].map(async phone=>{
  const f=frame(phone);
  await f.locator('#rematch-stay').tap();
  await f.locator('#room-rematch').waitFor({state:'hidden'});
  assert.equal(new URL(phone.url()).pathname,`/room/${code}`);
 }));
 await frame(leaving).locator('#rematch-leave').tap();
 await leaving.waitForURL(url=>url.pathname!==`/room/${code}`);
 await until(()=>roster?.players?.filter(p=>p.role==='player'&&p.online).length===2&&
  players.slice(0,2).every(retained=>roster.players.some(p=>p.id===retained.id&&p.online))&&
  !roster.players.some(p=>p.id===players[2].id),'Unexpected membership after the rematch choice');
 exited=leaving;
 assert.equal(new URL(tv.url()).pathname,`/tv/room/${code}`);
 await tf.locator('#rgo').focus();await tv.keyboard.press('Enter');
 await Promise.all([tf,frame(first),frame(second)].map(f=>question(f,0)));
 await Promise.all([first,second].map(phone=>frame(phone).locator('[data-ra="0"]').tap()));
 await until(()=>state?.i===0&&players.slice(0,2).every(p=>state.a?.[p.id]),'The two retained players could not answer the next question');
 assert.deepEqual(errors,[]);passed=true;
}catch(e){console.error('Last observed phase:',state?.ph,state?.i,'browser errors:',errors);throw e}finally{
 const guests=await Promise.all(pages.slice(1).filter(page=>page!==exited).map(leave));
 let hostLeft=false;
 if(code&&pages[0]){
  await until(()=>roster?.players?.every(p=>p.role!=='player'),'Guest departure missing',6000).catch(()=>{});
  hostLeft=await leave(pages[0]);console.log('Fixture cleanup:',guests.filter(Boolean).length,'phones and TV',hostLeft?'left':'disconnected');
 }
 await browser.close();
 if(passed){
  assert(guests.length===2&&guests.every(Boolean)&&hostLeft,'Fixture cleanup incomplete');
  console.log('PASS FUNTECH TV + 3 controller browsers, five questions, KK/RU/EN, same-room rematch, one exit, two retained players answered, cleanup');
 }
}
