// Exercise release HTML and the actual local Worker. No upstream network.
import {execFileSync} from "node:child_process";
import assert from "node:assert/strict";
import chrome from "@sparticuz/chromium";
import {chromium} from "playwright-core";

const release = "d1a4c756e31a02a3de106cdca0d9fa38a71d741b";
const assets = new Map([
  ["minha-conta.html","text/html"],
  ["customer-account.css","text/css"],
  ["customer-account.mjs","text/javascript"],
  ["customer-account-client.mjs","text/javascript"],
  ["fulfillment.mjs","text/javascript"],
  ["delivery-areas.json","application/json"],
]);

export async function accountJourney(mf, origin) {
  const browser = await chromium.launch({
    args: chrome.args.filter(x => x !== "--single-process"),
    executablePath: await chrome.executablePath(),
  });
  try {
    const page = await browser.newPage({
      viewport:{width:360,height:800},isMobile:true,hasTouch:true,serviceWorkers:"block",
    });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("response", r => {
      if (r.url().startsWith(origin+"/api/customer-account"))
        console.log("Account browser",new URL(r.url()).searchParams.get("action"),r.status());
    });
    page.on("pageerror", e => errors.push(e.message));
    await page.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === "/api/customer-account") {
        const response = await mf.dispatchFetch(url.href, {
          method:request.method(),headers:await request.allHeaders(),
          body:request.postData() ?? undefined,
        });
        return route.fulfill({
          status:response.status,headers:Object.fromEntries(response.headers),
          body:await response.text(),
        });
      }
      const path = url.pathname.slice(1);
      if (!assets.has(path) || request.method() !== "GET") return route.abort();
      return route.fulfill({
        contentType:assets.get(path)+"; charset=utf-8",
        body:execFileSync("git",["show",release+":"+path]),
      });
    });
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
    await page.goto(origin+"/minha-conta.html?origem=checkout");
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
  } finally { await browser.close(); }
}
