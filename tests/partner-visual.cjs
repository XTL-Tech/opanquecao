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
   await page.waitForFunction(()=>!!window.storeOperationStatus);
   assert.equal(await page.locator('#storeClosedDialog').count(),0);
   assert.equal(await page.locator('header .xtl-food-top-link').count(),0);
   assert.ok(!(await page.locator('body > header.gourmet-header').innerText()).includes('XTL FOOD'));
   const colors=await page.locator('footer.gourmet-footer').evaluate(footer=>{
     const parse=v=>v.match(/[\d.]+/g).slice(0,3).map(Number);
     const l=v=>parse(v).map(x=>{x/=255;return x<=.04045?x/12.92:((x+.055)/1.055)**2.4}).reduce((s,x,i)=>s+x*[.2126,.7152,.0722][i],0);
     const ratio=(fg,bg)=>{const a=l(fg),b=l(bg);return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)};
     return [...footer.querySelectorAll('a')].map(a=>({label:a.textContent.trim(),color:getComputedStyle(a).color,ratio:ratio(getComputedStyle(a).color,getComputedStyle(footer).backgroundColor)}));
   });
   for(const c of colors)assert.ok(c.ratio>=4.5,JSON.stringify(c));
   await page.locator('footer.gourmet-footer').scrollIntoViewIfNeeded();
   await page.locator('footer.gourmet-footer').screenshot({path:'reports/footer-'+width+'.png'});
   console.log('PASS footer contrast',width,JSON.stringify(colors));
   assert.equal(await page.locator('.gourmet-partners,.local-strip').count(),0);
   assert.equal(await page.locator('a[href*="xtltech.com.br"]').count(),0);
   console.log('PASS no technology partner promotion',width);
   await context.close();
  }
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1});
