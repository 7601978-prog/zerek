// Real D-pad/OK/Back acceptance for the ten-foot interface and three languages.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.FUNTECH_PLAYWRIGHT||'playwright');
const target=process.argv[2]||'public',live=/^https:\/\//.test(target),root=live?null:path.resolve(target),origin=live?new URL(target).origin:'http://review.test';
const out=process.env.FUNTECH_SCREENSHOTS;
if(out)fs.mkdirSync(out,{recursive:true});
const focus=page=>page.evaluate(()=>{const e=document.activeElement;return {id:e.id,go:e.dataset.go,answer:e.dataset.a}});
const waitFocus=(page,selector)=>page.waitForFunction(s=>document.activeElement.matches(s),selector);
const raw=async(page,code,type='keydown')=>page.evaluate(({code,type})=>{const event=new KeyboardEvent(type,{key:'Unidentified',bubbles:true,cancelable:true});Object.defineProperty(event,'keyCode',{value:code});Object.defineProperty(event,'which',{value:code});document.activeElement.dispatchEvent(event)},{code,type});
async function geometry(page,label){
 const metrics=await page.evaluate(()=>{const scope=document.querySelector('.tvp')||document.querySelector('.fb')||document.querySelector('#app');return [...scope.querySelectorAll('button,input,textarea')].filter(e=>!e.hidden&&!e.disabled&&e.getClientRects().length).map(e=>{const r=e.getBoundingClientRect();return {name:e.id||e.dataset.go||e.dataset.a||e.textContent.slice(0,15),unsafe:r.top<innerHeight*.05-3||r.bottom>innerHeight*.95+3||r.left<innerWidth*.05-3||r.right>innerWidth*.95+3}})});
 assert(!metrics.some(e=>e.unsafe),label+' outside TV safe area: '+JSON.stringify(metrics.filter(e=>e.unsafe)));
 if(out)await page.screenshot({path:path.join(out,label+'.png')});
}
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.FUNTECH_CHROME?{executablePath:process.env.FUNTECH_CHROME}: {})});
 try{
  for(const [width,height,lang] of [[960,540,'kk'],[1280,720,'ru'],[1920,1080,'en']]){
   const context=await browser.newContext({viewport:{width,height},serviceWorkers:'block',userAgent:'Mozilla/5.0 (Linux; U; BRAVIA; en-US) AppleWebKit/537.36 Vewd Safari/537.36'});
   const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin!==origin)return route.abort();if(url.pathname.startsWith('/api/'))return route.fulfill({status:404,body:'{}'});if(live)return route.continue();const file=path.resolve(root,url.pathname==='/'?'index.html':url.pathname.slice(1));if(file.startsWith(root+path.sep)&&fs.existsSync(file)&&fs.statSync(file).isFile())return route.fulfill({path:file});return route.fulfill({status:404,body:'{}'})});
   await page.addInitScript(lang=>localStorage.setItem('bilgir:v1',JSON.stringify({lang,mute:true,help:{solo:1},names:['Player 1','Player 2']})),lang);
   const label=width+'-'+lang;
   await page.goto(origin+'/?device=tv&lang='+lang);await waitFocus(page,'[data-go="tvquick"]');
   // The portal-owned Home button must also accept a bare 13 including keyup.
   await page.evaluate(()=>{const b=document.createElement('button');b.id='ft-exit';b.textContent='Home';
    b.addEventListener('click',()=>window.homeCount=(window.homeCount||0)+1);document.body.appendChild(b);b.focus()});
   await raw(page,13);await raw(page,13,'keyup');assert.equal(await page.evaluate(()=>window.homeCount),1);
   await page.evaluate(()=>{document.getElementById('ft-exit').remove();document.querySelector('[data-go="tvquick"]').focus()});
   await page.waitForTimeout(350);
   await geometry(page,label+'-home');await page.keyboard.press('Enter');
   await waitFocus(page,'[data-a="0"]');assert.equal(await page.locator('.qcard .num').textContent(),'1 / 5');
   assert(Number(await page.locator('#tn').textContent())>=25);
   const qFont=await page.locator('.qcard .q').evaluate(e=>parseFloat(getComputedStyle(e).fontSize));
   const aFont=await page.locator('[data-a]').first().evaluate(e=>parseFloat(getComputedStyle(e).fontSize));
   assert(qFont>=height*.045&&aFont>=height*.035,'TV typography must scale with height');
   await geometry(page,label+'-question');await page.keyboard.press('ArrowRight');assert.equal((await focus(page)).answer,'1');
   if(await page.locator('[data-a]').count()===4){await page.keyboard.press('ArrowDown');assert.equal((await focus(page)).answer,'3')}
   const previous=(await focus(page)).answer;await raw(page,461);await waitFocus(page,'#tvgo');
   const remaining=await page.locator('#tn').textContent();await page.waitForTimeout(1100);assert.equal(await page.locator('#tn').textContent(),remaining);
   await geometry(page,label+'-pause');await raw(page,10009);await waitFocus(page,'[data-a="'+previous+'"]');
   await page.waitForTimeout(500);await raw(page,13);await raw(page,13,'keyup');await waitFocus(page,'#next');
   assert((await page.locator('.tv-answer-result strong').textContent()).trim());await geometry(page,label+'-feedback');
   await page.evaluate(()=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',repeat:true,bubbles:true,cancelable:true})));assert.equal(await page.locator('.tv-feedback').count(),1);
   await page.waitForTimeout(750);await page.keyboard.press('Enter');
   for(let q=2;q<=5;q++){await waitFocus(page,'[data-a="0"]');assert.equal(await page.locator('.qcard .num').textContent(),q+' / 5');await page.waitForTimeout(450);await page.keyboard.press('Enter');await waitFocus(page,'#next');assert.equal(await page.locator('.tv-feedback').count(),1);await geometry(page,label+'-feedback-'+q);await page.waitForTimeout(450);await page.keyboard.press('Enter')}
   const results=page.locator('.result-actions');
   await waitFocus(page,'.result-actions [data-go="tvquick"]');assert.equal(await page.locator('.stats').count(),1);await geometry(page,label+'-result');
   assert.deepEqual(await results.locator('button').allTextContents(),{kk:['Жаңа ойын','Жабу'],ru:['Новая игра','Закрыть'],en:['New game','Close']}[lang]);
   await page.waitForTimeout(450);
   if(lang==='kk'){
    await page.keyboard.press('Enter');await waitFocus(page,'[data-a="0"]');assert.equal(await page.locator('.qcard .num').textContent(),'1 / 5');
    await page.keyboard.press('Escape');await waitFocus(page,'#tvgo');await page.keyboard.press('ArrowDown');await waitFocus(page,'#tvquit');await page.waitForTimeout(450);await page.keyboard.press('Enter');
   }else{
    await page.keyboard.press('ArrowRight');await waitFocus(page,'.result-actions [data-go="closequick"]');await page.keyboard.press('Enter');
   }
   await waitFocus(page,'[data-go="tvquick"]');await page.keyboard.press('ArrowRight');assert(['group','tvroom'].includes((await focus(page)).go));assert.equal(await page.locator('[data-go="party"]').count(),0,'Shared-device group mode is not offered');if((await focus(page)).go==='group'){await page.waitForTimeout(450);await page.keyboard.press('Enter');await waitFocus(page,'[data-go="portalcreate"]');await geometry(page,label+'-group')}

   assert.deepEqual(errors,[]);await context.close();console.log('PASS',width+'×'+height,lang,'quick play, legacy OK/Back, TV safe areas, focus restoration, separate-device group entry');
  }
 }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
