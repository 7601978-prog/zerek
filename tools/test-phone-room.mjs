// Three real controller browser contexts plus a shared TV, against local Pages
// function + SQLite or the approved review URL. No production data or SDK.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, existsSync, statSync, mkdirSync } from 'node:fs';
import { resolve, extname, join } from 'node:path';
import { createRequire } from 'node:module';
import { onRequest } from '../functions/api/review-room.js';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.FUNTECH_PLAYWRIGHT||'playwright');
const target=process.argv[2]||'public',live=/^https:\/\//.test(target),root=live?null:resolve(target),origin=live?new URL(target).origin:'http://localhost:18788';
if(live&&origin!=='https://asel-review-zerek.pages.dev')throw Error('Only the Zerek review address is allowed');
const out=process.env.FUNTECH_SCREENSHOTS;if(out)mkdirSync(out,{recursive:true});
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.webp':'image/webp','.woff':'font/woff','.woff2':'font/woff2','.json':'application/json','.png':'image/png'};
let sqlite,env;
if(!live){sqlite=new DatabaseSync(':memory:');sqlite.exec('PRAGMA foreign_keys=ON;');sqlite.exec(readFileSync(new URL('../review-room.sql',import.meta.url),'utf8'));
 const wrap=(sql,args=[])=>({bind:(...values)=>wrap(sql,values),all:async()=>({results:sqlite.prepare(sql).all(...args)}),first:async()=>sqlite.prepare(sql).get(...args)||null,run:async()=>({meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}}),batch:()=>({meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}})});
 env={LB_DB:{prepare:sql=>wrap(sql),batch:async statements=>{sqlite.exec('BEGIN');try{const result=statements.map(s=>s.batch());sqlite.exec('COMMIT');return result}catch(error){sqlite.exec('ROLLBACK');throw error}}}};
}
const browser=await chromium.launch({headless:true,...(process.env.FUNTECH_CHROME?{executablePath:process.env.FUNTECH_CHROME}:{})});
const contexts=[],errors=[];let hostState=null;
async function open(width,height,language,ua){
 const context=await browser.newContext({viewport:{width,height},serviceWorkers:'block',...(ua?{userAgent:ua}:{isMobile:true,hasTouch:true})});contexts.push(context);
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(lang=>localStorage.setItem('bilgir:v1',JSON.stringify({lang,mute:true,help:{solo:1}})),language);
 await page.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());if(url.origin!==origin)return route.abort();
  if(live)return route.continue();
  if(url.pathname==='/api/review-room'){
   const response=await onRequest({request:new Request(url.href,{method:request.method(),headers:request.headers(),body:request.postData()||undefined}),env});
   return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
  }
  if(url.pathname.startsWith('/api/'))return route.fulfill({status:404,body:'{}'});
  const file=resolve(root,url.pathname==='/'?'index.html':url.pathname.slice(1));if(file.startsWith(root+'/')&&existsSync(file)&&statSync(file).isFile())return route.fulfill({path:file,contentType:mime[extname(file)]||'application/octet-stream'});
  return route.fulfill({status:404,body:''});
 });return page;
}
async function shot(page,name){if(out)await page.screenshot({path:join(out,name+'.png')})}
async function phase(page,selector){await page.locator(selector).first().waitFor({timeout:20000})}
async function waitHostQuestion(index){for(let i=0;i<80;i++){if(hostState&&hostState.ph==='q'&&hostState.i===index)return hostState;await new Promise(r=>setTimeout(r,200))}throw Error('Host question '+index+' missing')}
try{
 const tv=await open(1280,720,'ru','Mozilla/5.0 (SMART-TV; Linux; Tizen 3.0) AppleWebKit/537.36');
 tv.on('response',async response=>{if(response.url().endsWith('/api/review-room')){try{const value=await response.json(),request=response.request().postDataJSON();if(!response.ok())console.log('HOST API',request.op,request.state?.ph,request.state?.k,response.status(),value.error);if(value.host&&value.state&&(!hostState||value.state.k>=hostState.k)){if(hostState?.ph!==value.state.ph||hostState?.i!==value.state.i)console.log('PHASE',value.state.ph,value.state.i,value.state.k);hostState=value.state}}catch{}}});
 await tv.goto(origin+'/?device=tv&lang=ru');await tv.locator('[data-go="tvroom"]').waitFor();
 await tv.waitForFunction(()=>document.activeElement.dataset.go==='tvquick');await tv.keyboard.press('ArrowRight');assert.equal(await tv.evaluate(()=>document.activeElement.dataset.go),'tvroom');await tv.keyboard.press('Enter');
 await phase(tv,'#review-qr svg');const code=(await tv.locator('.review-room-code').textContent()).trim();assert.match(code,/^\d{6}$/);assert.equal(await tv.locator('#rgo').isEnabled(),false);
 assert(!tv.url().includes('token'));console.log('Room created',code);await shot(tv,'room-tv-empty');
 const phones=await Promise.all([open(390,844,'kk'),open(360,740,'ru'),open(320,640,'en')]);
 for(let i=0;i<phones.length;i++){
  const phone=phones[i],lang=['kk','ru','en'][i];
  if(i===2){await phone.goto(origin+'/?lang='+lang);await phone.locator('[data-go="group"]').click();await phone.locator('[data-go="reviewjoin"]').click();await phone.locator('#review-code').fill(code)}
  else await phone.goto(origin+'/?room='+code+'&lang='+lang);
  await phone.locator('#review-name').fill(['Айша','Дана','Alex'][i]);await phone.locator('#review-join').click();await phase(phone,'.rph .hand');assert(!phone.url().includes('token'));
 }
 await tv.waitForFunction(()=>document.querySelectorAll('#rpl .rp').length===3);assert.equal(await tv.locator('#rgo').isEnabled(),true);await shot(tv,'room-tv-three-players');
 // The host selects a conventional four-choice topic before play. The TV shows
 // the questions while the phones own the interactive answer controls.
 await tv.locator('#review-settings').click();await tv.locator('[data-rs="bil"]').click();await tv.locator('#review-settings').click();
 await tv.locator('#rgo').focus();await tv.keyboard.press('Enter');
 for(let i=0;i<5;i++){
  const state=await waitHostQuestion(i);assert(state.o&&state.o.length>=2);const correct=state.o.findIndex(o=>o.ok),wrong=state.o.findIndex(o=>!o.ok);assert(correct>=0&&wrong>=0);
  await Promise.all(phones.map(phone=>phone.waitForFunction(n=>document.querySelector('.qcard .num')?.textContent===n+' / 5'&&document.querySelector('[data-ra]:not([disabled])'),i+1)));
  assert.equal(await tv.locator('.rtv .ans button:not([disabled])').count(),0);
  for(const phone of phones)assert.equal(await phone.locator('[data-ra]:not([disabled])').count(),state.o.length);
  if(i===0){await shot(tv,'room-tv-question');await shot(phones[0],'room-phone-kk-question');await shot(phones[2],'room-phone-en-question')}
  await Promise.all(phones.map((phone,j)=>phone.locator('[data-ra="'+(j===0?correct:wrong)+'"]').tap()));
  await Promise.all(phones.map(phone=>phone.waitForFunction(()=>document.querySelector('.rres')||document.querySelector('.rmsg'))));
  await phase(tv,'.rrev');
  if(i===0){await shot(tv,'room-tv-reveal');await shot(phones[0],'room-phone-feedback');await phones[1].reload();await phase(phones[1],'.rph');}
  await tv.waitForFunction(n=>!document.querySelector('.qcard .num')||document.querySelector('.qcard .num').textContent!==n+' / 5',i+1,{timeout:20000});
 }
 await phase(tv,'.podium');await Promise.all(phones.map(p=>phase(p,'.podium')));assert((await tv.locator('.podium').textContent()).includes('Айша'));
 assert((await tv.locator('.podium').textContent()).includes('Дана'));assert((await tv.locator('.podium').textContent()).includes('Alex'));await shot(tv,'room-tv-result');await shot(phones[0],'room-phone-result');
 assert(hostState.sc[hostState.lead]===undefined||hostState.sc[hostState.lead]===0,'screen must not score');
 const scores=Object.values(hostState.sc).sort((a,b)=>b-a);assert(scores[0]>scores[1]&&scores[1]===0&&scores[2]===0,'correct controller wins, two wrong controllers score zero');
 assert.deepEqual(await tv.locator('.result-actions button').allTextContents(),['Новая игра','Закрыть']);
 for(let i=0;i<phones.length;i++)assert.deepEqual(await phones[i].locator('.result-actions button').allTextContents(),[['Жабу'],['Закрыть'],['Close']][i]);
 await tv.locator('.result-actions #review-leave').click();await phase(tv,'#review-room-exit');
 await tv.locator('#review-stay').click();await tv.locator('.result-actions #ragain').click();await phase(tv,'#rgo');
 assert.equal((await tv.locator('.review-room-code').textContent()).trim(),code);
 const choices=[['Қалу','Шығу'],['Остаться','Выйти'],['Stay','Leave']];
 for(const [index,phone] of phones.entries()){
  const prompt=phone.locator('#room-rematch');
  await prompt.waitFor();
  assert.deepEqual(await prompt.locator('button').allTextContents(),choices[index]);
  assert.equal(new URL(phone.url()).searchParams.get('room'),code);
 }
 await shot(phones[1],'room-phone-rematch-choice');
 const [staying,reloading,exiting]=phones;
 await reloading.reload();
 await phase(reloading,'#room-rematch');
 await staying.locator('#rematch-stay').tap();
 await staying.locator('#room-rematch').waitFor({state:'hidden'});
 await exiting.locator('#rematch-leave').tap();
 await exiting.waitForURL(url=>!url.searchParams.has('room'));
 await tv.waitForFunction(()=>document.querySelectorAll('#rpl .rp').length===2);
 const retained=await tv.locator('#rpl').textContent();
 assert(retained.includes('Айша')&&retained.includes('Дана')&&!retained.includes('Alex'));
 assert.equal((await tv.locator('.review-room-code').textContent()).trim(),code);
 await tv.locator('#rgo').click();
 await waitHostQuestion(0);
 await phase(staying,'.qcard .num');
 await phase(reloading,'#room-rematch');
 assert.equal(await reloading.locator('[data-ra]').count(),0,'An undecided phone must keep its choice after the next game starts');
 await reloading.locator('#rematch-stay').tap();
 await phase(reloading,'.qcard .num');
 await reloading.reload();
 for(const phone of [staying,reloading]){
  const firstQuestion=phone.locator('.qcard .num');
  await firstQuestion.waitFor();
  assert.equal((await firstQuestion.textContent()).trim(),'1 / 5');
  assert.equal(await phone.locator('#room-rematch').count(),0);
  assert.equal(new URL(phone.url()).searchParams.get('room'),code);
 }
 await tv.keyboard.press('Escape');await phase(tv,'#review-room-exit');await tv.locator('#review-exit-now').click();await phase(tv,'[data-go="tvquick"]');await Promise.all([staying,reloading].map(p=>phase(p,'[data-go="reviewjoin"]')));
 assert.deepEqual(errors,[]);console.log('PASS TV + 3 phones, KK/RU/EN, QR/manual join, five questions, rematch choices and reload, two retained players in the next round, close.');
}catch(error){console.log('Last host',hostState?.ph,hostState?.i,hostState?.k,'JS errors',errors);throw error}finally{await browser.close();sqlite?.close()}
