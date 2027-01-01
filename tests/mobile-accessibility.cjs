'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,args:['--no-sandbox']});
 try{
  for(const width of [320,390,700]){
   const c=await browser.newContext({viewport:{width,height:800},reducedMotion:'reduce'});
   await c.route('**/*',route=>{const r=route.request(),u=new URL(r.url());return r.method()!=='GET'||u.hostname!=='127.0.0.1'?route.abort():route.continue()});
   const page=await c.newPage();
   await page.goto('http://127.0.0.1:8766/',{waitUntil:'domcontentloaded'});
   await page.waitForFunction(()=>!!window.storeOperationStatus);
   assert.equal(await page.locator('#storeClosedDialog').count(),0);
   const manage=page.locator('#analyticsManage'),notice=page.locator('#analyticsNotice');
   if(await notice.isVisible())await page.locator('#analyticsReject').click();
   await manage.scrollIntoViewIfNeeded();
   const metrics=async(selector)=>page.locator(selector).evaluateAll(els=>els.filter(e=>e.getClientRects().length).map(e=>({label:e.textContent.trim().slice(0,80),size:parseFloat(getComputedStyle(e).fontSize),height:e.getBoundingClientRect().height,w:e.clientWidth,scroll:e.scrollWidth})));
   for(const selector of ['.gourmet-header .site-tabs a','.category-card-title','.category-card-count','.category-card-action','footer .footer-category-links a','footer #analyticsManage']){
    const m=await metrics(selector);assert.ok(m.length,selector);for(const x of m)assert.ok(x.size>=16,JSON.stringify({selector,...x}));
   }
   assert.ok((await metrics('#analyticsManage'))[0].height>=48);
   await manage.click();await notice.waitFor({state:'visible'});
   for(const id of ['#analyticsReject','#analyticsAccept']){const x=(await metrics(id))[0];assert.ok(x.size>=16&&x.height>=48,JSON.stringify(x))}
   await page.locator('#analyticsReject').click();assert.equal(await page.evaluate(()=>localStorage.getItem('disk-panquecao-analytics-consent-v1')),'rejected');
   await page.locator('.category-card').first().click();
   await page.locator('.menu-item').first().waitFor({state:'visible',timeout:15000});
   for(const selector of ['.menu-item .item-title','.menu-item .item-desc','.menu-item .size-value','.menu-item .details-link']){
    const m=await metrics(selector);for(const x of m)assert.ok(x.size>=16,JSON.stringify({selector,...x}));
   }
   await page.locator('.menu-item').first().screenshot({path:'reports/product-'+width+'.png'});
   await page.evaluate(()=>document.documentElement.style.fontSize='200%');
   await manage.scrollIntoViewIfNeeded();
   await manage.click();await notice.waitFor({state:'visible'});
   const n=await notice.evaluate(e=>({width:e.clientWidth,scroll:e.scrollWidth,h:e.getBoundingClientRect().height,viewport:innerHeight}));
   assert.ok(n.scroll<=n.width+1&&n.h<=n.viewport,JSON.stringify(n));
   for(const id of ['#analyticsReject','#analyticsAccept']){const x=(await metrics(id))[0];assert.ok(x.size>=32&&x.scroll<=x.w+1,JSON.stringify(x))}
   await notice.screenshot({path:'reports/privacy-large-'+width+'.png'});
   await page.locator('#analyticsReject').click();
   console.log('PASS mobile readable text, privacy reopening and 200% privacy reflow',width);
   await c.close();
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
