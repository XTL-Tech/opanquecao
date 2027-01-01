'use strict';
// Validação em Chromium real, sem criar pedidos nem acionar a loja.
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),http=require('node:http');
const {spawn,spawnSync}=require('node:child_process');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let root=process.cwd();
const mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.json':'application/json','.css':'text/css','.webp':'image/webp','.png':'image/png','.svg':'image/svg+xml','.ico':'image/x-icon'};
let delayDemoCatalog=false,demoCatalogRequests=0,visualStoreClosed=false;
const server=http.createServer((req,res)=>{
    const url=new URL(req.url,'http://localhost');
    if(delayDemoCatalog&&url.pathname==='/cardapio.json'){
        demoCatalogRequests++;
        setTimeout(()=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(fs.readFileSync(path.join(root,'cardapio.json')));},1200);return;
    }
    if(url.pathname==='/api/catalog'){
        res.writeHead(200,{'Content-Type':'application/json'});
        res.end(fs.readFileSync(path.join(root,'cardapio.json')));return;
    }
    if(url.pathname==='/api/store-status'){
        res.writeHead(200,{'Content-Type':'application/json'});
        res.end(JSON.stringify(visualStoreClosed?{enabled:true,open:false,reason:'scheduled_closed',date:'2026-12-20',weeklySchedule:{0:[{start:'19:00',end:'23:00'}],1:[],2:[],3:[{start:'19:00',end:'23:00'}],4:[{start:'19:00',end:'23:00'}],5:[{start:'19:00',end:'23:00'}],6:[{start:'19:00',end:'23:00'}]}}:{enabled:false,open:true}));return;
    }
    const pathname=decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname);
    const filename=path.resolve(root,'.'+pathname);
    if(!filename.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}
    fs.readFile(filename,(error,data)=>{
        if(error){res.writeHead(404);res.end();return;}
        res.writeHead(200,{'Content-Type':mime[path.extname(filename)]||'application/octet-stream'});
        res.end(data);
    });
});
const chrome=process.env.CHROME_BIN ||
    ['google-chrome','google-chrome-stable','chromium','chromium-browser']
        .find(x=>spawnSync('which',[x],{stdio:'ignore'}).status===0);
assert.ok(chrome,'Chromium não encontrado para testar responsividade');
class CDP {
    constructor(socket){
        this.socket=socket;this.id=0;this.calls=new Map();
        socket.addEventListener('message',event=>{
            const message=JSON.parse(event.data);
            if(!message.id||!this.calls.has(message.id))return;
            const {resolve,reject}=this.calls.get(message.id);
            this.calls.delete(message.id);
            if(message.error)reject(new Error(JSON.stringify(message.error)));
            else resolve(message.result||{});
        });
    }
    call(method,params={}){
        const id=++this.id;
        return new Promise((resolve,reject)=>{
            this.calls.set(id,{resolve,reject});
            this.socket.send(JSON.stringify({id,method,params}));
        });
    }
    async eval(expression){
        const result=await this.call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
        if(result.exceptionDetails)throw new Error(result.exceptionDetails.text);
        return result.result?.value;
    }
}
async function waitFor(check,timeout=20000){
    const until=Date.now()+timeout;
    while(Date.now()<until){if(await check())return;await sleep(150);}
    throw new Error('Tempo esgotado no navegador');
}
(async()=>{
    let browser,socket;
    try{
        await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
        const port=server.address().port;
        const profile=fs.mkdtempSync(path.join(os.tmpdir(),'xtl-responsive-'));
        browser=spawn(chrome,['--headless=new','--no-sandbox','--disable-gpu',
            '--disable-extensions','--disable-background-networking','--no-first-run',
            '--remote-allow-origins=*','--remote-debugging-port=0',
            '--user-data-dir='+profile,'about:blank'],{stdio:'ignore'});
        const portFile=path.join(profile,'DevToolsActivePort');
        await waitFor(()=>fs.existsSync(portFile),15000);
        const chromePort=Number(fs.readFileSync(portFile,'utf8').split('\n')[0]);
        const targets=await(await fetch('http://127.0.0.1:'+chromePort+'/json/list')).json();
        const page=targets.find(x=>x.type==='page');
        assert.ok(page?.webSocketDebuggerUrl,'Nenhuma aba Chromium encontrada');
        socket=new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((resolve,reject)=>{
            socket.addEventListener('open',resolve,{once:true});
            socket.addEventListener('error',reject,{once:true});
        });
        const cdp=new CDP(socket);
        await cdp.call('Page.enable');
        await cdp.call('Runtime.enable');

        visualStoreClosed=true;
        const candidate=process.cwd();
        const baseline=process.env.BASELINE_DIR;
        const results=[];
        await cdp.call('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
        for(const [version,location] of [...(baseline?[['before',baseline]]:[]),['after',candidate]]) {
          root=location;
          for(const width of [320,390,1366]) {
            const height=width===1366?900:740;
            await cdp.call('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<700});
            await cdp.call('Page.navigate',{url:'http://127.0.0.1:'+port+'/?visual='+version+width});
            await waitFor(()=>cdp.eval("document.readyState==='complete' && document.querySelectorAll('.category-card').length===12 && !document.getElementById('storeOpenStatus').hidden"));
            await cdp.eval('document.fonts.ready.then(()=>true)');
            const metrics=await cdp.eval(`(()=>{const box=s=>document.querySelector(s).getBoundingClientRect();return {scroll:document.documentElement.scrollWidth,head:Math.round(box('header').height),heroWidth:Math.round(box('.premium-hero').width),hero:Math.round(box('.premium-hero').height),search:Math.round(box('#premiumSearch').top),firstCard:Math.round(box('.category-card').top),consent:!document.querySelector('#analyticsNotice').hidden,weekOpen:document.querySelector('#storeWeek').open??true,cta:document.querySelector('#premiumCta').getAttribute('href')}})()`);
            results.push({version,width,...metrics});
            assert.ok(metrics.scroll<=width+2,JSON.stringify(metrics));
            assert.equal(metrics.consent,true);
            const screenshot=await cdp.call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
            fs.writeFileSync('/tmp/panquecao-'+version+'-'+width+'.png',Buffer.from(screenshot.data,'base64'));
            if(version==='after'){
              assert.equal(metrics.weekOpen,false);
              assert.ok(metrics.heroWidth>=Math.min(width-15,1200)-2,JSON.stringify(metrics));
              assert.equal(metrics.cta,'#cardapio');
              const controls=await cdp.eval(`(()=>{const a=document.querySelector('#analyticsAccept'),r=document.querySelector('#analyticsReject'),c=document.querySelector('#premiumCta'),d=document.querySelector('#categoryDisclosure summary');return {equal:getComputedStyle(a).backgroundColor===getComputedStyle(r).backgroundColor,heights:[a,r,c,d].map(e=>e.getBoundingClientRect().height),border:getComputedStyle(a).borderTopWidth,radius:getComputedStyle(c).borderTopLeftRadius}})()`);
              assert.ok(controls.equal&&controls.heights.every(h=>h>=44));
              assert.equal(controls.border,'1px');
              assert.equal(controls.radius,'10px');
              assert.equal(await cdp.eval("document.querySelector('#heroPause')===null && !document.querySelector('script[src=\"/gourmet-slider.js\"]')"),true);
              assert.ok(metrics.search<height&&metrics.firstCard<height,JSON.stringify(metrics));
              await cdp.eval("document.querySelector('#storeWeekSummary').click()");
              assert.equal(await cdp.eval("document.getElementById('storeWeek').open"),true);
              await cdp.eval("document.querySelector('#storeWeekList button[data-day=\"1\"]').click()");
              assert.equal(await cdp.eval("document.querySelector('#storeToday').textContent"),'Segunda-feira: fechado');
              await cdp.eval("document.querySelector('#storeWeekSummary').click()");
              assert.equal(await cdp.eval("document.getElementById('storeWeek').open"),false);
              const editorial=await cdp.eval(`(()=>{const story=document.querySelector('#nossa-historia'),city=document.querySelector('.local-story');return {story:story.scrollWidth<=story.clientWidth+2,city:city.scrollWidth<=city.clientWidth+2,photos:story.querySelectorAll('.story-frame img').length,cityPhotos:city.querySelectorAll('img').length,visible:story.querySelector('h2').textContent}})()`);
              assert.deepEqual(editorial,{story:true,city:true,photos:3,cityPhotos:2,visible:'Nossa história'});
              for(const selector of ['#nossa-historia','.local-story']){
                await cdp.eval(`document.querySelector('${selector}').scrollIntoView({block:'start',behavior:'instant'})`);
                await sleep(300);
                const image=await cdp.call('Page.captureScreenshot',{format:'png',captureBeyondViewport:false});
                fs.writeFileSync('/tmp/panquecao-'+(selector.includes('historia')?'story':'city')+'-'+width+'.png',Buffer.from(image.data,'base64'));
              }
              await cdp.eval("document.querySelector('#premiumCta').click()");
              assert.equal(await cdp.eval("location.hash"),'#cardapio');
            }
          }
        }
        if(baseline)for(const w of [320,390,1366]){const before=results.find(x=>x.width===w&&x.version==='before'),after=results.find(x=>x.width===w&&x.version==='after');assert.ok(after.search<before.search,JSON.stringify({before,after}));}
        console.log(JSON.stringify(results,null,2));
    }finally{
        try{socket?.close()}catch{}
        if(browser)browser.kill('SIGKILL');
        await new Promise(resolve=>server.close(resolve));
    }
})().catch(error=>{console.error(error);process.exitCode=1;});
