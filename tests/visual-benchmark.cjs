'use strict';
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,args:['--no-sandbox']});
 try{
 for(const [name,port] of [['before',8765],['after',8766]]){
  for(const [mode,width,height,dpr] of [['mobile',390,844,2],['desktop',1440,900,1]]){
   const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:dpr,reducedMotion:'reduce'});
   // Avoid telemetry and all network writes; visual QA needs only read assets.
   await context.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()!=='GET'||/facebook\.com$|facebook\.net$/.test(url.hostname))return route.abort();
    return route.continue();
   });
   const page=await context.newPage();
   const heroRequests=[];
   page.on('request',request=>{
     const u=new URL(request.url());
     if(u.origin==='http://127.0.0.1:'+port&&/\/img\/cardapio(?:-lite)?\/c02-p15\.webp$/.test(u.pathname))heroRequests.push(u.pathname);
   });
   await page.goto('http://127.0.0.1:'+port+'/',{waitUntil:'domcontentloaded'});
   await page.waitForFunction(()=>window.storeOperationStatus?.open===false && document.querySelector('#storeClosedDialog')?.open===true,{},{timeout:15000});
   await page.screenshot({path:'reports/'+name+'-'+mode+'-closed.png'});
   await page.locator('#dismissStoreClosed').click();
   const image=page.locator('.premium-hero-media img');
   await image.scrollIntoViewIfNeeded();
   await image.evaluate(img=>img.decode());
   const info=await image.evaluate(img=>({src:img.currentSrc,width:img.naturalWidth,height:img.naturalHeight,rect:img.getBoundingClientRect().toJSON()}));
   assert.ok(info.width>0&&info.height>0&&info.rect.width>0&&info.rect.height>0);
   assert.ok(info.src.includes(mode==='mobile'?'/img/cardapio-lite/':'/img/cardapio/'),JSON.stringify(info));
   if(name==='after'){
    const expected=mode==='mobile'?'/img/cardapio-lite/c02-p15.webp':'/img/cardapio/c02-p15.webp';
    assert.deepEqual(heroRequests,[expected],'Preload must not duplicate or download wrong hero variant');
    assert.equal(await page.locator('link[rel="preload"][as="image"]').count(),2);
    console.log('PASS responsive preload without duplicate request',mode,JSON.stringify(heroRequests));
    await page.waitForFunction(()=>document.getElementById('storefrontFonts')?.media==='all',{},{timeout:15000});
    await page.evaluate(async()=>{
     await document.fonts.load('400 16px "Open Sans"','Panquecão');
     await document.fonts.load('800 16px "Montserrat"','Panquecão');
     await document.fonts.ready;
    });
    const fontStatus=await page.evaluate(()=>[...document.fonts].filter(f=>f.status==='loaded').map(f=>f.family.replace(/["']/g,'')));
    assert.ok(fontStatus.includes('Open Sans')&&fontStatus.includes('Montserrat'),JSON.stringify(fontStatus));
    await page.locator('#observationsList .observation-check').first().waitFor({state:'attached',timeout:15000});
    assert.equal(await page.locator('link[href*="font-awesome"]').count(),0);
    console.log('PASS original font families and local icon',JSON.stringify(fontStatus));
    await page.locator('.local-photo img').first().scrollIntoViewIfNeeded();
    for(const img of await page.locator('.local-photo img').all()){
      await img.evaluate(el=>el.decode());
      assert.ok(await img.evaluate(el=>el.naturalWidth>0));
    }
    await page.locator('.local-story').screenshot({path:'reports/'+name+'-'+mode+'-local.png'});
   }
   await page.evaluate(()=>window.scrollTo(0,0));
   await page.screenshot({path:'reports/'+name+'-'+mode+'-home.png'});
   console.log('PASS',name,mode,JSON.stringify(info));
   await context.close();
  }
 }
 }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1});
