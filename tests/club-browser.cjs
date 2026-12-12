'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),{chromium}=require('playwright');
const origin='http://127.0.0.1:8766';
(async()=>{
 fs.mkdirSync('reports',{recursive:true});
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH,args:['--no-sandbox']});
 try{
 for(const width of [320,390,768,1440]){
  const page=await browser.newPage({viewport:{width,height:900}});let avatar=1,visible=false,fail=false,session='A',saves=0;
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
   const req=route.request(),url=new URL(req.url());
   if(url.origin!==origin)return route.abort();
   if(url.pathname!='/api/customer-account')return req.method()==='GET'?route.continue():route.abort();
   const action=url.searchParams.get('action');let value,status=200;
   const profile={name:'Cliente QA '+session,phone:'51999999999',hasCpf:true,cpfLast2:'25'};
   switch(action){
    case 'config':value={enabled:true,siteKey:'qa',cpfRequired:true,enrollmentEnabled:true,clubEnabled:true,rankingEnabled:true};break;
    case 'state':value={email:session.toLowerCase()+'@example.test',profile};break;
    case 'addresses':value={addresses:[],next:null};break;
    case 'orders':value={orders:[]};break;
    case 'club_profile':if(fail){status=503;value={error:'Indisponível'};}else value={avatar_id:avatar,public_alias:'Panque '+(session==='A'?'AAAAAAAAAA':'BBBBBBBBBB'),ranking_visible:visible};break;
    case 'club_save':{const body=req.postDataJSON();assert.equal(req.method(),'POST');avatar=body.avatarId;visible=body.rankingVisible;saves++;value={avatar_id:avatar,public_alias:'Panque '+(session==='A'?'AAAAAAAAAA':'BBBBBBBBBB'),ranking_visible:visible};break;}
    case 'club_ranking':value={year:Number(url.searchParams.get('year')||2026),currentYear:2027,prize:false,entries:[{category:'orders',position:2,alias:null,own:true,avatarId:avatar},{category:'visits',position:1,alias:'Panque CCCCCCCCCC',own:false,avatarId:7}]};break;
    default:status=405;value={error:'QA route disabled'};
   }
   await route.fulfill({status,contentType:'application/json',body:JSON.stringify(value)});
  });
  await page.goto(origin+'/minha-conta.html');
  await page.locator('#clubControls').waitFor({state:'visible'});
  await page.locator('#clubPositions').getByText('Sua posição: 2º',{exact:true}).waitFor();
  assert.equal(await page.locator('#clubAvatars button').count(),34);
  assert.equal(await page.locator('#clubAvatars button[aria-pressed=true]').count(),1);
  await page.locator('[data-avatar="34"]').click();await page.locator('#clubVisibility').check();await page.locator('#clubSave').click();
  await page.locator('#clubStatus').getByText('Perfil salvo.',{exact:true}).waitFor();
  assert.equal(saves,1);assert.equal(avatar,34);assert.equal(visible,true);
  assert.equal(await page.locator('#clubAvatar').getAttribute('src'),'/img/avatares/chef-34.svg');
  await page.locator('#clubYear').selectOption('2027');await page.locator('#clubRefresh').click();
  await page.waitForFunction(()=>document.querySelector('#clubYear').value==='2027');
  await page.locator('#clubAvatar').scrollIntoViewIfNeeded();
  assert.ok(await page.locator('#clubAvatar').evaluate(img=>img.complete&&img.naturalWidth>0));
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'horizontal overflow '+width);
  const box=await page.locator('[data-avatar="34"]').boundingBox();assert.ok(box.width>=44&&box.height>=44);
  await page.locator('#clubPanel').screenshot({path:'reports/club-'+width+'.png'});
  if(width===320){await page.evaluate(()=>document.documentElement.style.fontSize='200%');const overflow=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,offenders:[...document.querySelectorAll('body *')].filter(e=>e.getBoundingClientRect().right>innerWidth+1).slice(0,15).map(e=>({tag:e.tagName,id:e.id,cls:e.className,width:e.getBoundingClientRect().width,right:e.getBoundingClientRect().right}))}));assert.ok(overflow.scroll<=overflow.width+1,'200% text overflow '+JSON.stringify(overflow));await page.locator('#clubPanel').screenshot({path:'reports/club-320-large-text.png'});}
  fail=true;session='B';avatar=1;visible=false;
  await page.reload();await page.locator('#clubStatus').getByText('Clube temporariamente indisponível.',{exact:true}).waitFor();
  assert.equal(await page.locator('#clubControls').isVisible(),false);assert.equal(await page.locator('#clubRanking').isVisible(),false);
  assert.equal(await page.locator('#clubAlias').textContent(),'');assert.equal(await page.locator('#clubSave').isDisabled(),true);
  assert.deepEqual(errors,[]);await page.close();
  console.log('PASS club browser '+width+'px: 34 avatars, selection, save, ranking, no overflow, failure closed');
 }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
