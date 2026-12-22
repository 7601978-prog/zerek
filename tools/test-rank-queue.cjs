const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(process.env.FUNTECH_PLAYWRIGHT||'playwright');
const root=path.resolve(process.argv[2]||'public'),origin='http://localhost:18771';
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.webp':'image/webp','.woff2':'font/woff2','.woff':'font/woff','.json':'application/json','.png':'image/png'};
(async()=>{
 const browser=await chromium.launch(process.env.FUNTECH_CHROME?{executablePath:process.env.FUNTECH_CHROME}:{});
 try{
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});
  await context.route(origin+'/**',route=>{
   const pathname=new URL(route.request().url()).pathname;
   const file=path.join(root,pathname==='/'?'index.html':pathname.slice(1));
   if(file.startsWith(root+path.sep)&&fs.existsSync(file)&&fs.statSync(file).isFile()){
    if(pathname==='/'){
     // Test-only access to the actual game closure; never alter the published HTML.
     const html=fs.readFileSync(file,'utf8');
     const marker=/^[ \t]*(?:var retryRankQueue = )?function retryRankQueue\(\)/m;
     assert.ok(marker.test(html));
     const bridge='window.__rankTest={pending:pendingRanks,flushWith:function(finish){S.lb.on=true;DB={finish:finish};return flushRankQueue();}};\n';
     return route.fulfill({contentType:'text/html',body:html.replace(marker,match=>bridge+match)});
    }
    return route.fulfill({path:file,contentType:mime[path.extname(file)]||'application/octet-stream'});
   }
   return route.fulfill({status:404,body:''});
  });
  const a=await context.newPage(),b=await context.newPage(),errors=[];
  a.on('pageerror',error=>errors.push(error.message));
  await a.goto(origin);await b.goto(origin);
  const now=Date.now(),row=n=>({run:'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),proof:[{id:1,a:0}],at:now});
  const one=row(1),two=row(2),key='zerek-rank-pending';
  await a.evaluate(value=>{
   localStorage.setItem('zerek-rank-pending',JSON.stringify([value]));
   window.flushDone=window.__rankTest.flushWith(()=>new Promise(resolve=>{window.finishTest=resolve;}));
  },one);
  await a.waitForFunction(()=>typeof window.finishTest==='function');
  await b.evaluate(rows=>localStorage.setItem('zerek-rank-pending',JSON.stringify(rows)),[one,two]);
  await a.evaluate(async()=>{window.finishTest();await window.flushDone;});
  assert.deepEqual(await a.evaluate(key=>JSON.parse(localStorage.getItem(key)),key),[two]);
  await b.evaluate(key=>localStorage.setItem(key,'[]'),key);
  assert.deepEqual(await a.evaluate(()=>window.__rankTest.pending()),[]);
  assert.deepEqual(errors,[]);
  console.log('A pending result from another tab survives an in-flight ranking upload; clearing stays cleared.');
  await context.close();
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1});
