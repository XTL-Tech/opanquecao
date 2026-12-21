// Build-time only. Reuse QA's Chromium WebP encoder without loading storefront code.
import {readFileSync,writeFileSync,readdirSync,mkdirSync} from "node:fs";
import {join} from "node:path";
import assert from "node:assert/strict";
import chrome from "@sparticuz/chromium";
import {chromium} from "playwright-core";

const root = process.argv[2];
const original = join(root,"img/cardapio-lite");
const target = join(root,"img/cardapio-small");
mkdirSync(target);
const browser = await chromium.launch({args:chrome.args,executablePath:await chrome.executablePath()});
let before = 0, after = 0, count = 0;
try {
  const page = await browser.newPage();
  for (const file of readdirSync(original).filter(x=>x.endsWith(".webp"))) {
    const source = readFileSync(join(original,file));
    const data = await page.evaluate(async base64=>{
      const img = new Image();
      img.src = "data:image/webp;base64,"+base64;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = Math.min(360,img.naturalWidth);
      canvas.height = Math.round(canvas.width*img.naturalHeight/img.naturalWidth);
      const ctx = canvas.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img,0,0,canvas.width,canvas.height);
      return canvas.toDataURL("image/webp",0.81);
    },source.toString("base64"));
    assert.ok(data.startsWith("data:image/webp;base64,"));
    const small = Buffer.from(data.split(",")[1],"base64");
    const chosen = small.length < source.length ? small : source;
    writeFileSync(join(target,file),chosen);
    before += source.length;
    after += chosen.length;
    count++;
  }
} finally {
  await browser.close();
}
assert.ok(count && after < before);
console.log("WebP inventory", {count,before,after});
const path = join(root,"index.html");
const html = readFileSync(path,"utf8");
const src = 'src="img/cardapio-lite/${photo.split(\'/\').pop()}"';
assert.equal(html.split(src).length,2);
assert.ok(html.includes("image.src = image.dataset.fullSrc;"));
// Keep originals on dense displays, large screens and dialog zoom.
const responsive = 'sizes="(max-width: 480px) 40vw, 560px" srcset="img/cardapio-small/${photo.split(\'/\').pop()} 360w, img/cardapio-lite/${photo.split(\'/\').pop()} 560w" ';
writeFileSync(path,html.replace(src,responsive+src)
  .replace("image.src = image.dataset.fullSrc;",'image.removeAttribute("srcset"); image.removeAttribute("sizes"); image.src = image.dataset.fullSrc;'));

// A test response must never persist tracking, empty the cart or look like a sale.
const cartPath = join(root,"cart.mjs");
const cart = readFileSync(cartPath,"utf8");
const testBlock = cart.match(/        if \(registration\.test\) \{\n[^}]+\n        \}/g);
assert.equal(testBlock?.length,1);
const digital = "        if(registration.digital){";
assert.equal(cart.split(digital).length,2);
writeFileSync(cartPath,cart.replace(testBlock[0],"").replace(digital,testBlock[0]+"\n"+digital));
