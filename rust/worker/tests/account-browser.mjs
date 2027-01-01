// Exercise release HTML and the actual local Worker. No upstream network.
import {execFileSync} from "node:child_process";
import {createServer} from "node:https";
import {mkdtempSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createHash,X509Certificate} from "node:crypto";
import assert from "node:assert/strict";
import chrome from "@sparticuz/chromium";
import {chromium} from "playwright-core";

const release = readFileSync("rust/worker/hml/storefront-source.ref","utf8").trim();
assert.match(release,/^[a-f0-9]{40}$/);
const assets = new Map([
  ["minha-conta.html","text/html"],
  ["img/logo-disk-panquecao.webp","image/webp"],
  ["favicons/oficial/favicon.ico","image/x-icon"],
  ["customer-account.css","text/css"],
  ["customer-account.mjs","text/javascript"],
  ["customer-account-client.mjs","text/javascript"],
  ["fulfillment.mjs","text/javascript"],
  ["delivery-areas.json","application/json"],
]);

export async function accountJourney(mf, origin) {
  const dir = mkdtempSync(join(tmpdir(),"xtl-browser-"));
  let browser,server;
  try {
    const key = join(dir,"key.pem"), cert = join(dir,"cert.pem");
    execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1",
      "-keyout",key,"-out",cert,"-subj","/CN=127.0.0.1","-addext","subjectAltName=IP:127.0.0.1"],
      {stdio:"ignore"});
    const pub = new X509Certificate(readFileSync(cert)).publicKey.export({type:"spki",format:"der"});
    const pin = createHash("sha256").update(pub).digest("base64");
    let local;
    server = createServer({key:readFileSync(key),cert:readFileSync(cert)},async (req,res) => {
      try {
        const url = new URL(req.url,local);
        assert.equal(url.origin,local);
        assert.equal(req.headers.host,new URL(local).host);
        if (url.pathname === "/api/customer-account") {
          assert.equal(req.headers["sec-fetch-site"],"same-origin");
          const headers = new Headers();
          for (const k of ["sec-fetch-site","cookie","content-type"])
            if (req.headers[k]) headers.set(k,req.headers[k]);
          if (req.method === "POST" || req.headers.origin) {
            // Map the verified local HTTPS origin to Miniflare's test hostname.
            assert.equal(req.headers.origin,local);
            headers.set("origin",origin);
          }
          let raw = "";
          for await (const part of req) raw += part;
          const response = await mf.dispatchFetch(origin+url.pathname+url.search,{
            method:req.method, headers:Object.fromEntries(headers),body:raw || undefined,
          });
          const out = {};
          for (const k of ["cache-control","content-type","set-cookie"])
            if (response.headers.has(k)) out[k] = response.headers.get(k);
          res.writeHead(response.status,out);
          return res.end(await response.text());
        }
        const path = url.pathname.slice(1);
        if (!assets.has(path) || req.method !== "GET") {
          res.writeHead(404);return res.end();
        }
        const file = execFileSync("git",["show",release+":"+path]);
        res.writeHead(200,{"Content-Type":assets.get(path)+"; charset=utf-8",
          "Content-Security-Policy":"default-src 'self'; form-action 'none'; frame-src 'none'"});
        res.end(file);
      } catch (e) {
        console.error("Local HTTPS fixture failed",e.message);
        res.writeHead(500);res.end();
      }
    });
    await new Promise((resolve,reject) => server.once("error",reject).listen(0,"127.0.0.1",resolve));
    local = "https://127.0.0.1:"+server.address().port;
    browser = await chromium.launch({
      args:[...chrome.args.filter(x=>x!=="--single-process" && x!=="--disable-web-security" && !x.startsWith("--ignore-certificate-errors")),
        "--ignore-certificate-errors-spki-list="+pin],
      executablePath:await chrome.executablePath(),
    });
    const page = await browser.newPage({
      viewport:{width:360,height:800},isMobile:true,hasTouch:true,serviceWorkers:"block",
    });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("response", r => {
      if (r.url().startsWith(local+"/api/customer-account"))
        console.log("Account browser",new URL(r.url()).searchParams.get("action"),r.status());
    });
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/*", route => new URL(route.request().url()).origin === local
      ? route.continue() : route.abort());
    // Only the widget is replaced in the page. The Worker checks its fixture token.
    await page.addInitScript(() => {
      window.turnstile = {
        render(_, opts) {
          if (opts.action !== "customer_otp") throw Error("wrong action");
          opts.callback("account");
          return 1;
        },
        reset() {},
      };
    });
    await page.goto(local+"/minha-conta.html?origem=checkout");
    await page.locator("#checkoutReturnNotice").waitFor();
    await page.fill("#otpRequest input","alpha@example.test");
    await page.click("#otpRequest button");
    await page.fill("#otpVerify input","123456");
    await page.click("#otpVerify button[type=submit]");
    await page.locator("#accountDashboard").waitFor();
    assert.equal(await page.evaluate(() => document.cookie.includes("dpc_")),false);
    await page.reload();
    await page.locator("#accountDashboard").waitFor();
    assert.equal(await page.inputValue("#profileForm [name=name]"),"Teste");
    await page.click("#addAddress");
    const field = name => page.locator("#addressForm [name="+name+"]");
    await field("label").fill("Casa");
    await field("city").selectOption({label:"Nova Hartz"});
    await field("neighborhood").selectOption({label:"Centro"});
    await field("street").fill("Rua Sintética");
    await field("number").fill("1");
    await page.click("#addressForm button[type=submit]");
    await page.locator("#addressList h3").filter({hasText:"Casa"}).waitFor();
    await page.click("#accountOrdersRefresh");
    await page.locator("#accountOrders article").filter({hasText:"EDCBA321"}).waitFor();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth-innerWidth),0);
    await page.click("#accountLogout");
    await page.locator("#accountLogin").waitFor();
    await page.reload();
    await page.locator("#accountLogin").waitFor();
    assert.equal(await page.locator("#accountDashboard").isVisible(),false);
    assert.deepEqual(errors,[]);
    console.log("PASS account login, reload, address, history, logout at 360px");
  } finally {
    await browser?.close();
    server?.close();
    rmSync(dir,{recursive:true,force:true});
  }
}
