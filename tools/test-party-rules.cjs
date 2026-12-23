const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.FUNTECH_PLAYWRIGHT || 'playwright');
const root = path.resolve(process.argv[2] || 'public'), origin = 'http://localhost:18771';
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff', '.png': 'image/png', '.json': 'application/json' };
(async()=>{
  const browser = await chromium.launch(process.env.FUNTECH_CHROME ? { executablePath: process.env.FUNTECH_CHROME } : {});
  try {
    async function setup(mode, width=390, height=844){
      const context=await browser.newContext({viewport:{width,height},serviceWorkers:'block',reducedMotion:'reduce'});
      const page=await context.newPage(),errors=[];
      page.on('pageerror',error=>errors.push(error.message));
      await page.route('**/*',route=>{
        const url=new URL(route.request().url());if(url.origin!==origin)return route.abort();
        const file=path.resolve(root,'.'+(url.pathname==='/'?'/index.html':url.pathname));
        if(file.startsWith(root+path.sep)&&fs.existsSync(file)&&fs.statSync(file).isFile())return route.fulfill({path:file,contentType:mime[path.extname(file)]||'application/octet-stream'});
        return route.fulfill({status:404,body:''});
      });
      await page.addInitScript(()=>localStorage.setItem('bilgir:v1',JSON.stringify({mute:true,lang:'ru',help:{pbuzz:1,pblitz:1},names:['Айша','Данияр','Мира']})));
      await page.clock.install();await page.goto(origin);
      const click=selector=>page.locator(selector).evaluate(button=>button.click());
      await page.evaluate(()=>go('party')); // Legacy local mechanics remain regression-tested.
await click(`#pm [data-m="${mode}"]`);
      if(mode==='buzz'){
        const categories=await page.locator('#pc [data-c]:not([data-c="tf"])[aria-pressed="true"]').evaluateAll(items=>items.map(el=>el.dataset.c));
        for(const category of categories)await click(`#pc [data-c="${category}"]`);
      }
      await click('#pgo');
      return {context,page,errors,click};
    }
    const buzz=await setup('buzz',1280,720);
    await buzz.page.clock.runFor(2500);
    await buzz.click('[data-bz="0"]');await buzz.click('[data-b="0"]');
    let winner=0;
    if(!await buzz.page.locator('.fb').count()){
      assert.match(await buzz.page.locator('[data-bz="0"] small').textContent(),/^-300/);
      await buzz.click('[data-bz="1"]');await buzz.click('[data-b="1"]');winner=1;
    }
    assert(await buzz.page.locator('.fb').isVisible());
    assert.match((await buzz.page.locator(`[data-bz="${winner}"] small`).textContent()).replace(/\s/g,''),/^1000/,'New score must be visible during reveal');
    assert.deepEqual(buzz.errors,[]);await buzz.context.close();
    const blitz=await setup('blitz');
    for(let i=0;i<3;i++){
      await blitz.click('#bready');await blitz.page.clock.fastForward(46000);
      if(i<2){assert.deepEqual(await blitz.page.locator('.board .brow b:first-of-type').allTextContents(),['1','1','1']);await blitz.click('#bznext');}
    }
    assert.deepEqual(await blitz.page.locator('.podium .p').allTextContents(),['1','1','1']);
    assert.match(await blitz.page.locator('.sec').textContent(),/Победители:/);
    const heights=await blitz.page.locator('.podium div').evaluateAll(items=>items.map(item=>item.style.height));
    assert.equal(new Set(heights).size,1);assert.deepEqual(blitz.errors,[]);await blitz.context.close();
    console.log('PASS: live buzzer score update and shared ranking on intermediate and final podium.');
  }finally{await browser.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
