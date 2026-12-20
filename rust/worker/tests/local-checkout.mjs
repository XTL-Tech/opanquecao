import fs from "node:fs";
import { Miniflare } from "miniflare";
import assert from "node:assert/strict";
async function test(c, url) {
  const origin = "https://checkout.example";
  const mf = new Miniflare({
    cf: false,
    host: "127.0.0.1",
    workers: [
      {
        config: {
          name: "checkout",
          compatibilityDate: "2026-12-16",
          manifest: {
            mainModule: "test.mjs",
            modulesRoot: tmp + "/rust/worker/build",
            modules: {
              "test.mjs": {
                type: "esm",
                contents: `
import worker from './worker/shim.mjs'
globalThis.fetch=async req=>{
 if(req.url!=='https://challenges.cloudflare.com/turnstile/v0/siteverify') throw Error('unexpected fetch')
 const body=await req.json()
 return Response.json({success:body.response==='good'&&body.secret==='test',hostname:'checkout.example',action:'order_intent'})
}
export default worker`,
              },
              ...Object.fromEntries(
                ["worker/shim.mjs", "index.js", "index_bg.wasm"].map((file) => [
                  file,
                  {
                    type: file.endsWith("wasm") ? "wasm" : "esm",
                    contents: fs.readFileSync(
                      tmp + "/rust/worker/build/" + file,
                    ),
                  },
                ]),
              ),
            },
          },
          env: Object.fromEntries(
            Object.entries({
              XTL_ORDER_DATABASE_URL: url,
              XTL_CHECKOUT_ENABLED: "true",
              XTL_CHECKOUT_SANDBOX: "true",
              CUSTOMER_ACCOUNT_ORIGIN: origin,
              TURNSTILE_SECRET_KEY: "test",
            }).map(([k, value]) => [k, { type: "text", value }]),
          ),
        },
      },
    ],
  });
  try {
    const post = async (patch = {}, from = origin) => {
      const body = {
        requestId: "abcde123-1111-4111-8111-111111111111",
        name: "Teste",
        note: "",
        challenge: "good",
        fulfillment: { type: "table", table: "2" },
        lines: [
          {
            category: "bebidas",
            product: "Suco",
            option: "Único",
            quantity: 1,
            note: "",
          },
        ],
        ...patch,
      };
      const r = await mf.dispatchFetch(origin + "/api/whatsapp-intent", {
        method: "POST",
        headers: { origin: from, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await r.json();
      console.log(r.status, j.code ?? j.id);
      if (r.ok) {
        assert.equal(j.id, "ABCDE123");
        assert.equal(j.test, true);
        assert.equal(j.tracking, false);
        assert.equal(j.replayed, r.status === 200);
      }
      return r.status;
    };
    assert.equal(await post({}, "https://invalid.example"), 403);
    assert.equal(await post({ challenge: "bad" }), 403);
    assert.deepEqual((await Promise.all([post(), post()])).sort(), [200, 201]);
    assert.equal(await post({ note: "different" }), 409);
    await c.query(
      "REVOKE INSERT ON dp.xtl_order_outbox FROM xtl_checkout_access",
    );
    assert.equal(
      await post({ requestId: "bcdef234-1111-4111-8111-111111111111" }),
      503,
    );
    assert.deepEqual(
      (
        await c.query(
          "select (select count(*)::int from dp.orders) orders,(select count(*)::int from dp.order_events) events,(select count(*)::int from dp.xtl_order_outbox where state='pending') pending",
        )
      ).rows,
      [{ orders: 1, events: 1, pending: 1 }],
    );
  } finally {
    await mf.dispose();
  }
}
import pg from "pg";
const tmp = process.argv[2];
import { randomBytes } from "node:crypto";
const read = (f) => fs.readFileSync(f, "utf8");
const sql = (f) =>
  read("rust/worker/tests/" + f)
    .replace(/^\\set.*$/gm, "")
    .replace(/^\\ir (.*)$/gm, (_, f) => sql(f));
async function db(database) {
  const c = new pg.Client({
    host: "127.0.0.1",
    port: 55433,
    user: "fixture",
    password: read(tmp + "/password").trim(),
    database,
  });
  await c.connect();
  return c;
}
const admin = await db("postgres");
const pass = randomBytes(16).toString("hex");
for (const name of ["delivery", "checkout"]) {
  const database = name + Date.now();
  await admin.query("CREATE DATABASE " + database);
  const c = await db(database);
  await c.query(
    sql(name === "delivery" ? "delivery-status.sql" : "checkout-contract.sql"),
  );
  console.log(name, "passed");
  if (name === "checkout") {
    await c.query(
      "CREATE ROLE login" +
        database +
        " LOGIN PASSWORD '" +
        pass +
        "' IN ROLE xtl_checkout_access",
    );
    await test(
      c,
      "postgres://login" +
        database +
        ":" +
        pass +
        "@127.0.0.1:55433/" +
        database,
    );
  }
  await c.end();
  await admin.query("DROP DATABASE " + database);
}
await admin.end();
