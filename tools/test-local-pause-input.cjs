// Exercise real local-game controls with the TV dialog and background suspension.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.FUNTECH_PLAYWRIGHT||'playwright');
const root=path.resolve(process.argv[2]||'public'),origin='http://localhost:18767';
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.webp':'image/webp','.woff2':'font/woff2','.woff':'font/woff','.json':'application/json','.svg':'image/svg+xml','.png':'image/png'};
(async()=>{
  const browser=await chromium.launch({headless:true,...(process.env.FUNTECH_CHROME?{executablePath:process.env.FUNTECH_CHROME}:{})});
  async function open(tv=true,record={}){
    const context=await browser.newContext({viewport:tv?{width:1280,height:720}:{width:390,height:844},serviceWorkers:'block'});
    const page=await context.newPage(),errors=[];
    page.on('pageerror',error=>errors.push(error.message));
    await page.route('**/*',route=>{
      const url=new URL(route.request().url());
      if(url.origin!==origin)return route.abort();
      const file=path.resolve(root,url.pathname==='/'?'index.html':url.pathname.slice(1));
      if(file.startsWith(root+path.sep)&&fs.existsSync(file)&&fs.statSync(file).isFile())
        return route.fulfill({path:file,contentType:mime[path.extname(file)]||'application/octet-stream'});
      return route.fulfill({status:404,body:''});
    });
    await page.addInitScript(record=>localStorage.setItem('bilgir:v1',JSON.stringify({mute:true,lang:'en',help:{solo:1},names:['Player A','Player B'],...record})),record);
    const time=new Date('2026-12-22T00:00:00Z');
    await page.clock.install({time});await page.clock.pauseAt(new Date(time.getTime()+1000));
    await page.goto(origin+(tv?'/?device=tv':'/'));
    return {page,context,errors};
  }
  const click=(page,selector)=>page.locator(selector).first().evaluate(button=>button.click());
  const tick=(page,ms)=>page.clock.runFor(ms);
  const background=(page,hidden)=>page.evaluate(hidden=>window.dispatchEvent(new Event(hidden?'blur':'focus')),hidden);
  async function free(page,category){
    await click(page,'[data-go="solo"]');await click(page,'[data-go="free"]');
    await page.evaluate(category=>{
      for(const c of [...document.querySelectorAll('#fc [data-c]')].map(b=>b.dataset.c))
        if(c!==category)document.querySelector('#fc [data-c="'+c+'"]').click();
    },category);
    await click(page,'#fk [data-k="5"]');await click(page,'#fgo');await tick(page,2500);
  }
  const pause=async(page)=>{await page.keyboard.press('Escape');assert.equal(await page.locator('.tvp').count(),1)};
  const rawBack=(page,selector,code,key)=>page.evaluate(({selector,code,key})=>{
    const target=document.querySelector(selector);target.focus();
    const e=new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true});
    Object.defineProperty(e,'keyCode',{value:code});Object.defineProperty(e,'which',{value:code});
    target.dispatchEvent(e);
  },{selector,code,key});
  const noFeedback=async page=>assert.equal(await page.locator('.fb').count(),0);
  const question=page=>page.locator('.qcard .q').textContent();
  try{
    // TV pause shields answers, lifelines and the feedback Next button, including stale focus.
    {
      const {page,context,errors}=await open();
      await free(page,'muz');
      const q=await question(page),time=await page.locator('#tn').textContent();
      await pause(page);await page.keyboard.press('1');
      await click(page,'#lh');await click(page,'#lt');await click(page,'#ls');await click(page,'[data-a]:not([disabled])');
      await tick(page,3000);
      await noFeedback(page);assert.equal(await question(page),q);
      assert.equal(await page.locator('#tn').textContent(),time);
      for(const life of ['#lh','#lt','#ls'])assert.equal(await page.locator(life).isEnabled(),true);
      for(const [code,key] of [[461,'Unidentified'],[10009,''],[27,'Unidentified']]){
        await rawBack(page,'[data-a]',code,key);
        assert.equal(await page.locator('.tvp').count(),0,'legacy Back must resume regardless of stale focus');
        await pause(page);
      }
      await click(page,'#tvgo');await tick(page,800);await page.keyboard.press('1');
      assert.equal(await page.locator('.fb').count(),1);
      await pause(page);await click(page,'#next');
      assert.equal(await page.locator('.fb').count(),1);
      await page.keyboard.press('Escape');await click(page,'#next');
      assert.equal(await page.locator('.fb').count(),0);
      assert.equal(await page.locator('.qcard .num').textContent(),'2 / 5');
      assert.deepEqual(errors,[]);await context.close();
    }
    // Resuming the TV dialog while the tab is still suspended does not resume the timer or accept a click.
    {
      const {page,context,errors}=await open();
      await free(page,'muz');await tick(page,1000);
      const time=Number(await page.locator('#tn').textContent());
      await pause(page);await background(page,true);await tick(page,3000);
      await click(page,'#tvgo');await tick(page,6000);
      assert.equal(Number(await page.locator('#tn').textContent()),time);
      await click(page,'[data-a]');await noFeedback(page);
      await background(page,false);await tick(page,1200);
      assert.equal(Number(await page.locator('#tn').textContent()),time-1);
      await click(page,'[data-a]');assert.equal(await page.locator('.fb').count(),1);
      assert.deepEqual(errors,[]);await context.close();
    }
    // The year slider is protected even from stale keyboard focus and native input notifications.
    {
      const {page,context,errors}=await open();
      await free(page,'yr');
      const before=await page.locator('#yrng').inputValue();
      await pause(page);
      await page.evaluate(()=>{
        const g=document.getElementById('yrng');g.focus();
        for(const key of ['ArrowRight','Enter'])g.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
      });
      await click(page,'[data-yd="1"]');await click(page,'#yok');
      await page.evaluate(()=>{const g=document.getElementById('yrng');g.value=+g.value+1;g.dispatchEvent(new Event('input',{bubbles:true}))});
      assert.equal(await page.locator('#yrng').inputValue(),before);
      assert.equal(await page.locator('#yv').textContent(),before);
      await noFeedback(page);
      await click(page,'#tvgo');await tick(page,800);await click(page,'[data-yd="1"]');
      assert.equal(Number(await page.locator('#yrng').inputValue()),Number(before)+1);
      await click(page,'#yok');assert.equal(await page.locator('.fb').count(),1);
      assert.deepEqual(errors,[]);await context.close();
    }
    // A Blitz transition already scheduled before pausing must also wait.
    {
      const {page,context,errors}=await open();
      await click(page,'[data-go="solo"]');await click(page,'[data-go="blitz"]');await tick(page,3300);
      await click(page,'[data-z]');
      await page.evaluate(()=>window.beforeBlitz=document.querySelector('[data-z]'));
      await pause(page);const score=await page.locator('#zs').textContent();
      await tick(page,2500);
      assert.equal(await page.evaluate(()=>window.beforeBlitz===document.querySelector('[data-z]')),true);
      assert.equal(await page.locator('[data-z]:not([disabled])').count(),0);
      assert.equal(await page.locator('#zs').textContent(),score);
      await click(page,'#tvgo');await tick(page,700);
      assert.equal(await page.evaluate(()=>window.beforeBlitz===document.querySelector('[data-z]')),false);
      await pause(page);await click(page,'[data-z]');await page.keyboard.press('1');
      assert.equal(await page.locator('#zs').textContent(),score);
      assert.ok(await page.locator('[data-z]:not([disabled])').count());
      await click(page,'#tvquit');assert.equal(await page.locator('[data-go="solo"]').count(),1);
      assert.deepEqual(errors,[]);await context.close();
    }
    // Mobile background suspension guards local lifelines and feedback but permits explicit navigation.
    {
      const {page,context,errors}=await open(false);
      await free(page,'muz');await background(page,true);
      await click(page,'#lt');await click(page,'#ls');await click(page,'[data-a]');
      await noFeedback(page);assert.equal(await page.locator('#lt').isEnabled(),true);
      await background(page,false);await tick(page,800);await click(page,'[data-a]');
      await background(page,true);await click(page,'#next');
      assert.equal(await page.locator('.fb').count(),1);
      await background(page,false);await click(page,'#next');
      assert.equal(await page.locator('.qcard .num').textContent(),'2 / 5');
      await background(page,true);await click(page,'[data-go="quit"]');
      assert.equal(await page.locator('[data-go="solo"]').count(),1);
      assert.deepEqual(errors,[]);await context.close();
    }
    // The standalone melody start button has its own onclick; capture must shield it before it runs.
    {
      const {page,context,errors}=await open(false);
      await click(page,'[data-go="solo"]');await click(page,'[data-go="melody"]');
      await background(page,true);await click(page,'#mgo');
      assert.equal(await page.evaluate(()=>window._M.attempts.length),0);
      await background(page,false);await click(page,'#mgo');await tick(page,1000);
      assert.equal(await page.evaluate(()=>window._M.busy),false);
      const note=await page.evaluate(()=>window._M.seq[0]);
      await background(page,true);await click(page,'[data-pad="'+note+'"]');
      assert.deepEqual(await page.evaluate(()=>window._M.attempts[0].answers),[]);
      await background(page,false);await click(page,'[data-pad="'+note+'"]');
      assert.deepEqual(await page.evaluate(()=>window._M.attempts[0].answers),[note]);
      assert.deepEqual(errors,[]);await context.close();
    }
    // Bonus melody uses the play screen: both its delayed sequence and direct completion handler must pause.
    {
      const {page,context,errors}=await open(true,{stars:{0:1,1:1}});
      await click(page,'[data-go="solo"]');await click(page,'[data-go="map"]');await click(page,'[data-lv="2"]');await tick(page,2500);
      for(let i=0;i<7;i++){
        await tick(page,800);await click(page,'[data-a]');await click(page,'#next');
        if(await page.locator('[data-bet="0"]').count())await click(page,'[data-bet="0"]');
      }
      await click(page,'#mgo');await pause(page);await tick(page,3000);
      assert.equal(await page.evaluate(()=>window._M.busy),true);
      assert.equal(await page.locator('[data-pad]:not([disabled])').count(),0);
      await click(page,'#tvgo');await tick(page,1000);
      assert.equal(await page.evaluate(()=>window._M.busy),false);
      const wrong=await page.evaluate(()=>(window._M.seq[0]+1)%5);
      await pause(page);await click(page,'[data-pad="'+wrong+'"]');
      assert.deepEqual(await page.evaluate(()=>window._M.attempts[0].answers),[]);
      await click(page,'#tvgo');await click(page,'[data-pad="'+wrong+'"]');
      await pause(page);await click(page,'#mgo');
      assert.equal(await page.evaluate(()=>!!window._M),true);
      await click(page,'#tvgo');await click(page,'#mgo');
      assert.equal(await page.evaluate(()=>window._M),null);
      assert.deepEqual(errors,[]);await context.close();
    }
    console.log('PASS: 7 local-pause cases for TV input, old Back, overlap, year slider, Blitz, mobile and Melody.');
  }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
