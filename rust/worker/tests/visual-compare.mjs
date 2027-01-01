import http from "node:http";
import { createRequire } from "node:module";
import chrome from "@sparticuz/chromium";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
// Run from the repository root with visual-preview.sh already listening.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
const release = readFileSync("rust/worker/hml/storefront-source.ref","utf8").trim();
assert.match(release,/^[a-f0-9]{40}$/);
const legacy = mkdtempSync(path.join(tmpdir(), "panquecao-js-"));
process.on("exit", () => rmSync(legacy, { recursive: true, force: true }));
const files = execFileSync(
  "git",
  [
    "archive",
    release,
    "api/catalog.js",

    "lib",
    "cardapio.json",
  ],
  { maxBuffer: 16777216 },
);
execFileSync("tar", ["-x", "-C", legacy], { input: files });
process.chdir(legacy);
process.env.CATALOG_SOURCE = "file";
const catalog = createRequire(import.meta.url)(
  path.join(legacy, "api/catalog.js"),
);
const origin = "http://127.0.0.1:8795";
const legacyServer = http.createServer((req,res)=>{
    if (req.method !== "GET" || req.url !== "/api/catalog") return res.writeHead(404).end();
    res.status = (n) => {
      res.statusCode = n;
      return res;
    };
    res.json = (j) => {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(j));
    };
    return catalog(req, res);
});
await new Promise(resolve=>legacyServer.listen(0,"127.0.0.1",resolve));
const legacyOrigin = "http://127.0.0.1:"+legacyServer.address().port;
const proxy = http.createServer(async (req,res)=>{
  if (
    req.method !== "GET" ||
    !req.url.startsWith("/") ||
    req.url.startsWith("//")
  ) {
    res.writeHead(403);
    res.end();
    return;
  }
  if (req.url === "/api/store-status") {
    res.writeHead(200,{"content-type":"application/json","cache-control":"no-store"});
    return res.end(JSON.stringify({enabled:true,open:true,reason:"scheduled_open",date:"2027-01-01",weeklySchedule:Object.fromEntries(Array.from({length:7},(_,i)=>[i,[{start:"19:00",end:"23:00"}]]))}));
  }
  const upstream = js && req.url === "/api/catalog" ? legacyOrigin : origin;
  const prefix = js && !req.url.startsWith("/api/") ? "/baseline" : "";
  const r = await fetch(upstream + prefix + req.url, { redirect: "manual" });
  for (const h of [
    "cache-control",
    "content-type",
    "content-security-policy",
    "location",
  ])
    if (r.headers.has(h)) res.setHeader(h, r.headers.get(h));
  res.statusCode = r.status;
  const body = Buffer.from(await r.arrayBuffer());
  res.end(body);
});
let js = true;

await new Promise((resolve) => proxy.listen(8796, "127.0.0.1", resolve));
const site = "http://127.0.0.1:8796";
const ref = await (await fetch(site + "/api/catalog")).json();
assert.deepEqual(await (await fetch(origin + "/api/catalog")).json(), ref);
console.log("same catalog");
// Same local proxy for both. Both handlers receive a loopback HTTP request.
const times = [[],[]];
for (let i=0;i<32;i++) {
  for (js of i%2 ? [true,false] : [false,true]) {
    const start = performance.now();
    const body = await (await fetch(site+"/api/catalog")).json();
    const elapsed = performance.now()-start;
    assert.deepEqual(body,ref);
    if (i>=2) times[Number(js)].push(elapsed);
  }
}
for (const [index,values] of times.entries()) {
  values.sort((a,b)=>a-b);
  console.log("CATALOG", index ? "JS" : "Rust", "median ms",(values[14]+values[15])/2,"p95",values[28]);
}
const b = await chromium.launch({
  args: chrome.args.filter((x) => x !== "--single-process"),
  executablePath: await chrome.executablePath(),
});
try {
  const samples = [];
  console.log("Baseline",release,"vs optimized source + Rust. Store opening synthetic; remaining non-catalog APIs shared.");
  for (const profile of ["desktop","mobile","mobile-limited"]) {
    const width = profile === "desktop" ? 1366 : 360;
    for (js of [true, false, false, true, true, false, false, true, true, false]) {
      const p = await b.newPage({
        viewport: { width, height: 800 },
        deviceScaleFactor: width === 360 ? 2 : 1,
        isMobile: width === 360,
        hasTouch: width === 360,
        serviceWorkers: "block",
        reducedMotion: "reduce",
      });
      const s = await p.context().newCDPSession(p);
      await s.send("Network.enable");
      await s.send("Network.setCacheDisabled",{cacheDisabled:true});
      const requests = new Set();
      let bytes = 0;
      const images = new Set();
      let imageBytes = 0;
      s.on("Network.requestWillBeSent", ({requestId,request})=>{
        if (request.url.startsWith(site+"/")) requests.add(requestId);
        if (request.url.startsWith(site+"/img/")) images.add(requestId);
      });
      s.on("Network.loadingFinished", ({requestId,encodedDataLength})=>{
        if (requests.delete(requestId)) bytes += encodedDataLength;
        if (images.delete(requestId)) imageBytes += encodedDataLength;
      });
      await s.send("Network.setBlockedURLs", { urls: ["https://*"] });
      await s.send("Emulation.setCPUThrottlingRate", { rate: width === 360 ? 4 : 1 });
      if (profile === "mobile-limited") await s.send("Network.emulateNetworkConditions", {
        offline: false,
        latency: 150,
        downloadThroughput: 200000,
        uploadThroughput: 90000,
      });
      await p.addInitScript(() => {
        window.shiftSum = 0;
        new PerformanceObserver(list => {
          for (const entry of list.getEntries())
            if (!entry.hadRecentInput) window.shiftSum += entry.value;
        }).observe({type:"layout-shift", buffered:true});
        new PerformanceObserver(list => {
          window.lcp = list.getEntries().at(-1).startTime;
        }).observe({type:"largest-contentful-paint", buffered:true});
        document.addEventListener("input", e => {
          if (e.target.id === "premiumSearch") window.searchStart = performance.now();
        }, true);
      });
      await p.goto(site, {waitUntil:"domcontentloaded", timeout:60000});
      await p.waitForFunction(() => document.querySelectorAll(".item-photo").length === 83);
      await p.waitForTimeout(3500);
      const thumbs = await p.evaluate(()=>Array.from(document.querySelectorAll(".category-card-media img"))
        .filter(img=>img.naturalWidth).map(img=>img.currentSrc));
      assert.ok(thumbs.length);
      assert.equal(thumbs.some(url=>url.includes("/cardapio-small/")),!js);
      const metrics = await p.evaluate(() => {
        const resources = performance.getEntriesByType("resource");

        return {
          overflow:document.documentElement.scrollWidth - innerWidth,
          lcp:window.lcp,
          fcp:performance.getEntriesByName("first-contentful-paint")[0]?.startTime,
          catalog:resources.find(x=>x.name.endsWith("/api/catalog"))?.duration,
          shiftSum:window.shiftSum,

        };
      });
      // Snapshot completed local requests before search, including images and scripts.
      metrics.completedKiB = bytes/1024;
      metrics.imageKiB = imageBytes/1024;
      assert.ok(bytes > 150*1024,"Incomplete network capture");
      assert.equal(metrics.overflow,0);
      assert.equal(await p.locator("#storeClosedDialog").count(),0);
      await p.waitForFunction(()=>window.storeOperationStatus?.open===true);
      await p.locator("#premiumSearch").fill("panquetudo");
      assert.equal(await p.locator("#premiumSearch").inputValue(),"panquetudo");
      const result = p.locator("#premiumResults").getByText(/panquetudo/i).first();
      if (width === 360) await result.tap();
      else await result.click();
      await p.locator("#productDialogContent").waitFor({state:"visible"});
      metrics.searchToDialog = await p.evaluate(()=>performance.now()-window.searchStart);
      assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0);
      const photo = p.locator("#productDialogContent img[data-full-src]").first();
      await photo.evaluate(async img=>{
        await img.decode();
        if (img.currentSrc !== new URL(img.dataset.fullSrc,document.baseURI).href) throw Error("Wrong dialog photo");
      });
      for (const [key,value] of Object.entries(metrics)) assert.ok(Number.isFinite(value),key);
      const engine = js ? "JS" : "Rust-Worker";
      samples.push({profile,engine,metrics});
      console.log("sample",profile,engine,JSON.stringify(metrics));
      await p.close();
    }
    for (const engine of ["JS","Rust-Worker"]) {
      const rows = samples.filter(x=>x.profile===profile && x.engine===engine);
      assert.equal(rows.length,5);
      const median = {};
      for (const key of Object.keys(rows[0].metrics)) {
        const values = rows.map(x=>x.metrics[key]).sort((a,b)=>a-b);
        median[key] = Number(values[2].toFixed(3));
      }
      console.log("MEDIAN",profile,engine,JSON.stringify(median));
    }
  }
} finally {
  await b.close();
  proxy.close();
  legacyServer.close();
}
