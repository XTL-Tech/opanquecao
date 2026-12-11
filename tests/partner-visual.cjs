'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,args:['--no-sandbox']});
 try{
  for(const width of [320,390,768,1440]){
   const context=await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'});
   await context.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()!=='GET'||/facebook\.com$|facebook\.net$/.test(url.hostname))return route.abort();
    return route.continue();
   });
   const page=await context.newPage();
   await page.goto('http://127.0.0.1:8766/',{waitUntil:'domcontentloaded'});
   await page.locator('#storeClosedDialog[open]').waitFor({timeout:15000});
   await page.locator('#dismissStoreClosed').click();
   const section=page.locator('.gourmet-partners');
   await section.scrollIntoViewIfNeeded();
   await section.locator('img').evaluate(el=>el.decode());
   const result=await section.evaluate(el=>{
     const grid=el.querySelector('.gourmet-partners-grid'),cards=[...grid.children],logo=cards[0].querySelector('img');
     return {columns:getComputedStyle(grid).gridTemplateColumns.split(' ').length,cards:cards.map(c=>({x:c.getBoundingClientRect().x,right:c.getBoundingClientRect().right,w:c.clientWidth,scroll:c.scrollWidth})),logo:{w:logo.naturalWidth,h:logo.naturalHeight},background:getComputedStyle(cards[0]).backgroundColor,links:[...el.querySelectorAll('a')].map(a=>a.href)};
   });
   assert.equal(result.cards.length,2);
   assert.equal(result.columns,width<=700?1:2);
   assert.ok(result.logo.w>0&&result.logo.h>0);
   assert.equal(result.background,'rgb(21, 24, 29)');
   assert.deepEqual(result.links,['https://xtltech.com.br/','https://xtltech.com.br/']);
   for(const c of result.cards)assert.ok(c.x>=-1&&c.right<=width+1&&c.scroll<=c.w+1,JSON.stringify(c));
   await section.screenshot({path:'reports/partners-'+width+'.png'});
   console.log('PASS partner section',width,JSON.stringify(result));
   await context.close();
  }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1});
