import http from "node:http";
import { createRequire } from "node:module";
import chrome from "@sparticuz/chromium";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
// Run from the repository root with visual-preview.sh already listening.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
const legacy = mkdtempSync(path.join(tmpdir(), "panquecao-js-"));
process.on("exit", () => rmSync(legacy, { recursive: true, force: true }));
const files = execFileSync(
  "git",
  [
    "archive",
    "d1a4c756e31a02a3de106cdca0d9fa38a71d741b",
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
const proxy = http.createServer(async (req, res) => {
  if (req.url === "/api/catalog" && js) {
    res.status = (n) => {
      res.statusCode = n;
      return res;
    };
    res.json = (j) => {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(j));
    };
    return catalog(req, res);
  }
  if (
    req.method !== "GET" ||
    !req.url.startsWith("/") ||
    req.url.startsWith("//")
  ) {
    res.writeHead(403);
    res.end();
    return;
  }
  const r = await fetch(origin + req.url, { redirect: "manual" });
  for (const h of [
    "cache-control",
    "content-type",
    "content-security-policy",
    "location",
  ])
    if (r.headers.has(h)) res.setHeader(h, r.headers.get(h));
  res.statusCode = r.status;
  res.end(Buffer.from(await r.arrayBuffer()));
});
let js = true;
await new Promise((resolve) => proxy.listen(8796, "127.0.0.1", resolve));
const site = "http://127.0.0.1:8796";
const ref = await (await fetch(site + "/api/catalog")).json();
assert.deepEqual(await (await fetch(origin + "/api/catalog")).json(), ref);
console.log("same catalog");
const b = await chromium.launch({
  args: chrome.args.filter((x) => x !== "--single-process"),
  executablePath: await chrome.executablePath(),
});
try {
  for (const width of [1366,360]) for (js of [true, false, false, true, true, false]) {
    const p = await b.newPage({
      viewport: { width, height: 800 },
      isMobile: width === 360,
      hasTouch: width === 360,
      serviceWorkers: "block",
      reducedMotion: "reduce",
    });
    const s = await p.context().newCDPSession(p);
    await s.send("Network.enable");
    await s.send("Network.setBlockedURLs", { urls: ["https://*"] });
    await s.send("Emulation.setCPUThrottlingRate", { rate: width === 360 ? 4 : 1 });
    if (width === 360) await s.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 150,
      downloadThroughput: 200000,
      uploadThroughput: 90000,
    });
    await p.addInitScript(() =>
      new PerformanceObserver(
        (list) => (window.lcp = list.getEntries().at(-1).startTime),
      ).observe({ type: "largest-contentful-paint", buffered: true }),
    );
    await p.goto(site, { waitUntil: "domcontentloaded", timeout: 60000 });
    await p.waitForFunction(
      () => document.querySelectorAll(".item-photo").length === 83,
    );
    await p.waitForTimeout(3500);
    assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth),0);
    console.log(
      width, js ? "JS" : "Rust-Worker",
      JSON.stringify(
        await p.evaluate(() => ({
          overflow: document.documentElement.scrollWidth - innerWidth,
          lcp: window.lcp,
          fcp: performance.getEntriesByName("first-contentful-paint")[0]
            ?.startTime,
          catalog: performance
            .getEntriesByType("resource")
            .find((x) => x.name.endsWith("/api/catalog"))?.duration,
        })),
      ),
    );
    await p.close();
  }
} finally {
  await b.close();
  proxy.close();
}
