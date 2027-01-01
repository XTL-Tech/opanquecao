'use strict';
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const read = p => readFileSync(p, 'utf8');
const html = read('index.html'), slider = read('gourmet-slider.js'), store = read('store-hours-client.mjs');
assert.doesNotMatch(html, /Desenvolvido e mantido por XTL TECH|xtltech\.com\.br|data-partner-slot=/i);
assert.match(html, /<details id="categoryDisclosure"/);
assert.doesNotMatch(html, /id="(?:heroPrev|heroNext|heroDots|localInstallInfo|observationsList|storeClosedDialog|storeLightsStatus)"/);
assert.doesNotMatch(html, /id="heroPause"|src="\/gourmet-slider\.js"|aria-roledescription="carrossel"/,"Destaque estático sem downloads automáticos");
assert.doesNotMatch(html, /data-partner-slot="2"/);
assert.match(html, /id="analyticsManage"/);
assert.doesNotMatch(html, /class="footer-credit"/);
assert.match(html, /regras essenciais|Pré-pedidos sujeitos à confirmação do estabelecimento/i);
assert.doesNotMatch(read('cart.mjs'), /localInstallInfo/);
assert.match(store, /store-lights-off/);
assert.doesNotMatch(store, /showModal|closed-intro/);
assert.doesNotMatch(read('minha-conta.html'), /clubAvatars|clubAvatar|escolha seu avatar/i);
assert.doesNotMatch(read('customer-club.mjs'), /\/img\/avatares|createElement\('img'\)/);
assert.match(read('customer-club.mjs'), /avatarId:currentAvatar/);
const account = read('minha-conta.html');
assert.doesNotMatch(html + account, /PanqueCoins|loyaltyAccountLink|checkoutLoyaltyBenefit|walletPanel|clubPanel/i);
assert.doesNotMatch(read('customer-account.mjs'), /showClub|showWallet|birthDate|panquecoins/i);
assert.doesNotMatch(read('cart.mjs'), /panquecoins|checkoutLoyaltyBenefit/i);
assert.match(account, /id="accountOrdersPanel"/);
assert.match(html, /<div class="container category-jump"/);
assert.match(read('visual-release.css'), /\.category-jump[^}]*position:sticky/);
assert.match(html, /id="localCulture"/);

const storySection=html.match(/<section id="nossa-historia"[\s\S]+?(?=<section class="local-story")/)?.[0];
assert.ok(storySection);
assert.match(storySection, /id="familyStoryTitle">Nossa história<\/h2>/);
assert.doesNotMatch(storySection, /story-chapter|um sonho|juntam famílias e amigos/);
assert.match(html, /id="localStoryTitle">Nova Hartz, RS<\/h2>/);
assert.doesNotMatch(html, /entre cascatas e tradições|termine o dia à mesa/);
assert.equal((storySection.match(/<article class="story-frame"/g)||[]).length,3);
assert.match(storySection, /<img src="\/img\/nova-hartz\/cidade.webp"[^>]*loading="lazy"/);
assert.match(storySection, /Vista de Nova Hartz, com a cidade aos pés dos morros/);
assert.match(storySection, /CC BY-SA 4\.0/);
assert.doesNotMatch(storySection, /\+5 mil|10 anos/);
assert.match(html, /<small>MAIS QUE UMA PANQUECA,<br>É O PANQUECÃO<\/small>/);
assert.match(html, /id="premiumTitle">Cardápio<\/h2>/);
assert.equal((html.split('<div id="analyticsNotice"')[0].match(/MAIS QUE UMA PANQUECA,<br>É O PANQUECÃO/g)||[]).length,1,"Uma única exibição do slogan na abertura");
assert.doesNotMatch(html, /id="premiumHeroText"|class="premium-eyebrow"/);
assert.doesNotMatch(slider, /cta\.href|cta\.textContent/,"A entrada do cardápio deve ser constante");
assert.match(html, /<details id="storeWeek" hidden>/);
assert.doesNotMatch(slider, /premiumTitle|slide\.title|slide\.closing/,'O título da marca não varia na rotação');
assert.doesNotMatch(read('visual-release.css'), /\.brand-caption small\s*\{[^}]*display\s*:\s*none/,'O slogan deve estar visível no cabeçalho');
assert.match(html, /<h2>MAIS QUE UMA PANQUECA,<br>É O PANQUECÃO<span class="brand-stars"/);
for (const page of ['minha-conta.html','turismo-nova-hartz.html','franquias.html']) {
 assert.match(read(page),/MAIS QUE UMA PANQUECA,<br>É O PANQUECÃO/,'Slogan da marca em '+page);
}

assert.match(html, /<summary>Categorias do cardápio<\/summary>/);
assert.match(html, /for="premiumSearch">Buscar no cardápio<\/label>/);
assert.match(html, /placeholder="Prato ou ingrediente"/);

const tourism=read('turismo-nova-hartz.html');
assert.match(tourism, /class="local-photo gallery-waterfall"/);
assert.match(tourism, /Foto editada/);
assert.match(read('turismo-nova-hartz.css'), /gallery-waterfall img\{[^}]*filter:/);

assert.match(storySection, /<img src="\/img\/nova-hartz\/panquecao-fachada.webp"/);
const chapters=[...storySection.matchAll(/<article class="story-frame">([\s\S]*?)<\/article>/g)].map(m=>m[1]);
const expectedStoryPhotos=['/img/nova-hartz/cidade.webp','/img/cardapio-lite/c02-p04.webp','/img/nova-hartz/panquecao-fachada.webp'];
assert.equal(chapters.length,expectedStoryPhotos.length);
assert.deepEqual(chapters.map(chapter=>{
 const photos=[...chapter.matchAll(/<img src="([^"]+)"[^>]*loading="lazy"/g)];
 assert.equal(photos.length,1,'Cada capítulo deve ter uma imagem leve carregada sob demanda');
 return photos[0][1];
}),expectedStoryPhotos);
assert.equal((storySection.match(/<img /g)||[]).length,3,'Sem repetir fotos fora dos capítulos');
assert.match(chapters[1],/Imagem ilustrativa/);
assert.match(chapters[0],/Sandro de Souza Fagundes/);
assert.doesNotMatch(storySection,/Foto do acervo do Panquecão/);

assert.doesNotMatch(storySection, /story-photo-links|google\.com\/maps\/search/);
assert.match(read('visual-release.css'), /\.local-story \.local-photo img[^{]*\{[^}]*height:auto/);

const storefrontCSS = read('visual-release.css'), a11yCSS = read('accessibility.css');
assert.match(html, /html\.store-lights-off \.product-details/);
assert.doesNotMatch(html, /class="closed-browse-note"/);
assert.match(storefrontCSS, /#productDialogContent > \.browse-prices \{ display:none/);
assert.match(html, /'\.item-photo', '\.item-desc', '\.item-footer'/);
assert.match(a11yCSS, /#analyticsNotice\.analytics-notice \{\s*position:static/);
assert.ok(html.indexOf('id="premiumCta"') < html.indexOf('id="analyticsNotice"'));
assert.ok(html.indexOf('class="fulfillment-choice"') < html.indexOf('id="customerName"'));
assert.ok(html.indexOf('id="customerName"') < html.indexOf('id="checkoutAccount"'));

assert.doesNotMatch(html, /class="header-cta"/,'Não duplicar a entrada do cardápio no cabeçalho');
assert.match(html, /<details class="footer-categories">/);
assert.match(html, /<picture><source id="heroLiteSource"[^>]*cardapio-lite/);
assert.match(html, /id="deliveryStandardFee" role="status"/);
assert.match(html, /<details class="delivery-reference">/);
assert.match(html, /<p class="order-terms">Pré-pedidos sujeitos à confirmação do estabelecimento/);
console.log('visual-release: critérios do site público ok');
