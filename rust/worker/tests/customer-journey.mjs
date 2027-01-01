import chrome from "@sparticuz/chromium";
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const origin = "http://127.0.0.1:8795";
const b = await chromium.launch({
  args: chrome.args.filter((x) => x !== "--single-process"),
  executablePath: await chrome.executablePath(),
});
try {
  for (const width of [360, 1366]) {
    const p = await b.newPage({
      viewport: { width, height: 800 },
      isMobile: width === 360,
      hasTouch: width === 360,
      serviceWorkers: "block",
      reducedMotion: "reduce",
    });
    p.setDefaultTimeout(6000);
    await p.route("**/*", (r) =>
      new URL(r.request().url()).origin === origin &&
      r.request().method() === "GET"
        ? r.continue()
        : r.abort(),
    );
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    if (width === 360) {
      for (const path of ["/__qa/notify","/__qa/asaas","/__qa/review","/__qa/hook"]) {
        const result = await p.request.get(origin+path,{maxRedirects:0});
        assert.equal(result.status(),404,path);
        assert.deepEqual(await result.json(),{error:"not_available"});
      }
      console.log("PASS normal Worker excludes disposable integration routes");
    }
    await p.goto(origin);
    await p.waitForFunction(
      () => document.querySelectorAll(".menu-item").length >= 80,
    );
    const check = async () =>
      assert.equal(
        await p.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        ),
        0,
      );
    await check();
    console.log(
      width,
      await p.locator(".menu-item").count(),
      await p.locator("#categoryCards > *").count(),
    );
    assert.equal(await p.locator(".menu-item").count(), 83);
    assert.equal(await p.locator("#categoryCards > *").count(), 12);
    const slogan = p.locator(".brand-caption small").first();
    assert.ok(await slogan.isVisible());
    assert.match(
      await slogan.innerText(),
      /MAIS QUE UMA PANQUECA,\s*É O PANQUECÃO/i,
    );
    assert.equal(await p.locator("details.delivery-reference").count(), 1);
    assert.equal(await p.locator("#deliveryStandardFee").count(), 1);
    assert.equal(await p.locator("#checkoutLoyaltyBenefit").count(), 0);
    await p.screenshot({ path: "/tmp/panquecao-" + width + ".png" });
    for (const action of ["state", "config"]) {
      const r = await p.request.get(
        origin + "/api/customer-account?action=" + action,
      );
      assert.equal(r.status(), 503);
      assert.match(r.headers()["cache-control"], /no-store/);
      assert.deepEqual(await r.json(), {
        error: "Serviço temporariamente indisponível.",
      });
    }
    const links = await p
      .locator('a[href^="/"]')
      .evaluateAll((as) => [...new Set(as.map((a) => a.href))]);
    assert.equal(links.filter((u) => u.includes("/categorias/")).length, 12);
    for (const href of links) {
      assert.equal(new URL(href).origin, origin);
      assert.equal((await p.request.get(href)).status(), 200, href);
    }
    console.log("links", links.length);
    await p.waitForFunction(()=>document.documentElement.classList.contains("store-lights-off"));
    assert.equal(await p.locator("#storeClosedDialog").count(),0);
    await p.locator("#premiumSearch").fill("panquetudo");
    await p
      .locator("#premiumResults")
      .getByText(/panquetudo/i)
      .first()
      .click();
    assert.equal(await p.locator("#productDialog").isVisible(),false);
    assert.equal(await p.locator(".product-details:visible").count(),0);
    assert.ok(await p.locator(".menu-item:visible").count()>0);
    console.log("PASS closed/unknown store search without purchase dialog",width);
    await check();
    await p.goto(origin + "/categorias/acai.html");
    await check();
    await p.locator("#sharePage").waitFor();
    await p.goto(origin + "/minha-conta.html?origem=checkout");
    await p.locator("#checkoutReturnNotice").waitFor();
    await p.waitForFunction(() =>
      document
        .querySelector("#accountStatus")
        .textContent.includes("indisponível"),
    );
    assert.equal(await p.locator("#accountDashboard").isVisible(), false);
    await check();
    assert.deepEqual(errors, []);
    console.log("PASS", width);
    const config = await p.request.get(origin+"/api/order-config");
    assert.equal(config.status(),200);
    const disabled = await config.json();
    assert.equal(disabled.digitalOrders,false);
    assert.equal(disabled.siteKey,null);
    // Synthetic opening time. All writes are blocked by the page route.
    await p.route(origin+"/api/store-status",r=>r.fulfill({json:{enabled:true,open:true}}));
    await p.route(origin+"/api/order-config",r=>r.fulfill({json:{digitalOrders:true,siteKey:"fixture",testMode:true}}));
    await p.goto(origin);
    await p.waitForSelector("body.digital-order-mode");
    await p.waitForFunction(()=>window.storeOperationStatus?.open===true);
    const act = async loc=>width<=480 ? loc.tap() : loc.click();
    await p.locator("#premiumSearch").fill("panquetudo");
    await act(p.locator("#premiumResults").getByText(/panquetudo/i).first());
    await p.locator("#productDialogContent").waitFor({state:"visible"});
    await p.goto(origin);
    await p.waitForSelector("body.digital-order-mode");
    await p.waitForFunction(()=>window.storeOperationStatus?.open===true);
    await act(p.locator('#categoryCards a[href="#bebidas"]'));
    await act(p.locator(".quick-add:visible").first());
    await act(p.locator("#cartFeedbackCart"));
    await act(p.locator(".cart-stepper button").last());
    assert.equal(await p.locator(".cart-stepper span").textContent(),"2");
    await act(p.locator(".cart-stepper button").first());
    assert.equal(await p.locator(".cart-stepper span").textContent(),"1");
    await act(p.locator("#startCheckout"));
    for (const mode of ["pickup","table","delivery"]) {
      const radio = p.locator('input[name="fulfillmentType"][value="'+mode+'"]');
      await act(radio.locator(".."));
      assert.ok(await radio.isChecked());
      assert.equal(await p.locator("#tableIdentifier").isEnabled(),mode==="table");
      assert.equal(await p.locator("#deliveryStreet").isEnabled(),mode==="delivery");
      assert.equal(await p.locator("#cartDialog").evaluate(d=>d.scrollWidth-d.clientWidth),0);
      await check();
    }
    assert.deepEqual(errors,[]);
    // Exercise the release form against a local response only. Never send a POST upstream.
    await p.evaluate(()=>{
      let ready;
      window.turnstile = {
        render(_target,options){ready=options.callback;return "local";},
        reset(){}, execute(){ready("fixture-only");}
      };
    });
    let submissions=0;
    await p.route(origin+"/api/whatsapp-intent",async r=>{
      const req=r.request();
      assert.equal(req.method(),"POST");
      const data=req.postDataJSON();
      assert.equal(data.fulfillment.type,"pickup");
      assert.equal(data.lines.length,1);
      assert.equal(data.lines[0].quantity,1);
      assert.equal(data.challenge,"fixture-only");
      submissions++;
      await r.fulfill({status:201,json:{id:data.requestId.slice(0,8).toUpperCase(),
        digital:true,test:true,tracking:false,status:"registered"}});
    });
    await act(p.locator('input[name="fulfillmentType"][value="pickup"]').locator(".."));
    await p.fill("#customerName","Teste");
    await p.fill("#customerPhone","51900000001");
    await act(p.locator("#sendOrder"));
    await p.getByText("Pré-pedido de teste registrado.",{exact:true}).waitFor();
    assert.equal(submissions,1);
    assert.equal(await p.evaluate(()=>localStorage.getItem("dp-delivery-tracking-v1")),null);
    assert.equal(await p.locator("#cartDialog").isVisible(),true);
    assert.equal(await p.locator(".cart-stepper span").textContent(),"1");
    assert.deepEqual(errors,[]);
    console.log("PASS cart, checkout modes and test receipt isolation",width);
    await p.close();
  }
} finally {
  await b.close();
}
