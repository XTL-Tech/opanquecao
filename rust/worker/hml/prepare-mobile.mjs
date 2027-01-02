// Build-time only. Use the pinned build-time Chromium WebP encoder without loading storefront code.
import {readFileSync,writeFileSync,readdirSync,mkdirSync} from "node:fs";
import {join} from "node:path";
import assert from "node:assert/strict";
import chrome from "@sparticuz/chromium";
import {chromium} from "playwright-core";
import {decorateCheckout} from "./checkout-preview.mjs";

const root = process.argv[2];
const mode = process.argv[3];
assert.ok(mode === undefined || mode === "--public-candidate");
const original = join(root,"img/cardapio-lite");
const target = join(root,"img/cardapio-small");
mkdirSync(target);
const stories = ["cidade.webp","panquecao-fachada.webp","portal.webp","cascata.webp"];
const storyTarget = join(root,"img/nova-hartz-small");
mkdirSync(storyTarget);
const browser = await chromium.launch({args:chrome.args,executablePath:await chrome.executablePath()});
const dimensions = new Map();
let before = 0, after = 0, count = 0;
try {
  const page = await browser.newPage();
  const encode = async (original,target,file,width)=>{

    const source = readFileSync(join(original,file));
    const data = await page.evaluate(async ({base64,width})=>{
      const img = new Image();
      img.src = "data:image/webp;base64,"+base64;
      await img.decode();
      const canvas = document.createElement("canvas");
      canvas.width = Math.min(width,img.naturalWidth);
      canvas.height = Math.round(canvas.width*img.naturalHeight/img.naturalWidth);
      const ctx = canvas.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(img,0,0,canvas.width,canvas.height);
      return {url:canvas.toDataURL("image/webp",0.81), full:img.naturalWidth, resized:canvas.width};
    },{base64:source.toString("base64"),width});
    assert.ok(data.url.startsWith("data:image/webp;base64,"));
    const small = Buffer.from(data.url.split(",")[1],"base64");
    const chosen = small.length < source.length ? small : source;
    writeFileSync(join(target,file),chosen);
    dimensions.set(file,{full:data.full,small:chosen===small ? data.resized : data.full});
    before += source.length;
    after += chosen.length;
    count++;
  };
  for (const file of readdirSync(original).filter(x=>x.endsWith(".webp")).sort())
    await encode(original,target,file,360);
  for (const file of stories)
    await encode(join(root,"img/nova-hartz"),storyTarget,file,480);
} finally {
  await browser.close();
}
assert.ok(count && after < before);
console.log("WebP inventory", {count,before,after});
const path = join(root,"index.html");
let html = readFileSync(path,"utf8");
for (const file of stories) {
  const source = '/img/nova-hartz/'+file;
  const attr = 'src="'+source+'"';
  assert.ok(html.includes(attr));
  const {full,small}=dimensions.get(file);
  const sizes = ["portal.webp","cascata.webp"].includes(file) ? "(min-width: 1024px) 480px, 100vw" :
    "(min-width: 1024px) 32vw, 100vw";
  if (small>=full) continue;
  html = html.replaceAll(attr,'sizes="'+sizes+'" srcset="/img/nova-hartz-small/'+file+
    ' '+small+'w, '+source+' '+full+'w" '+attr);
}
const src = 'src="img/cardapio-lite/${photo.split(\'/\').pop()}"';
assert.equal(html.split(src).length,2);
assert.ok(html.includes("image.src = image.dataset.fullSrc;"));
// Keep originals on dense displays and dialog zoom.
const responsive = 'sizes="(max-width: 480px) 40vw, (min-width: 1320px) 340px, 560px" srcset="img/cardapio-small/${photo.split(\'/\').pop()} 360w, img/cardapio-lite/${photo.split(\'/\').pop()} 560w" ';
writeFileSync(path,html.replace(src,responsive+src)
  .replace("image.src = image.dataset.fullSrc;",'image.removeAttribute("srcset"); image.removeAttribute("sizes"); image.src = image.dataset.fullSrc;'));

// A test response must never persist tracking, empty the cart or look like a sale.
if (mode !== "--public-candidate") {
  const cartPath = join(root,"cart.mjs");
  const cart = readFileSync(cartPath,"utf8");
  const testBlock = cart.match(/        if \(registration\.test\) \{\n[^}]+\n        \}/g);
  assert.equal(testBlock?.length,1);
  const digital = "        if(registration.digital){";
  assert.equal(cart.split(digital).length,2);
  const preview=decorateCheckout(readFileSync(path,"utf8"),
    cart.replace(testBlock[0],"").replace(digital,testBlock[0]+"\n"+digital));
  writeFileSync(path,preview.html);
  writeFileSync(cartPath,preview.cart);
}
