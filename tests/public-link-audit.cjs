const fs=require('node:fs'),{JSDOM}=require('jsdom');
const files=['index.html','minha-conta.html','privacidade.html','termos.html','turismo-nova-hartz.html','franquias.html',...fs.readdirSync('categorias').filter(f=>f.endsWith('.html')).map(f=>'categorias/'+f)];
const catalog=require('../cardapio.json'),base='https://opanquecao.com.br',byPath={};
for(const f of files){byPath[f==='index.html'?'/':'/'+f]=new JSDOM(fs.readFileSync(f,'utf8'),{url:base+'/'+f}).window.document;}
const a=new Map(),x=new Map(),bad=[];let total=0;
for(const [page,doc] of Object.entries(byPath)){
for(const node of doc.querySelectorAll('a[href]')){
const raw=node.getAttribute('href');if(node.hidden||!raw||raw==='#')continue;const url=new URL(raw,base+page);total++;
if(url.origin!==base&&url.origin!=='https://opanquecao.vercel.app'){x.set(url.href,[node.textContent.trim().replace(/\s+/g,' '),page]);continue;}
a.set(url.pathname+url.search+url.hash,true);
if(!byPath[url.pathname]&&!fs.existsSync('.'+url.pathname))bad.push([page,raw,'not found']);
else if(url.hash&&byPath[url.pathname]&&!byPath[url.pathname].getElementById(decodeURIComponent(url.hash.slice(1)))&&!(url.pathname==='/'&&catalog.categorias.some(c=>'#'+c.id===url.hash)))bad.push([page,raw,'missing anchor']);
else if(url.searchParams.has('produto')&&!catalog.categorias.find(c=>c.id===url.searchParams.get('categoria'))?.itens.some(i=>i.nome===url.searchParams.get('produto')))bad.push([page,raw,'product missing']);
}}
if(bad.length)throw new Error(JSON.stringify(bad));
console.log('PASS links públicos: '+files.length+' páginas, '+a.size+' destinos internos, '+x.size+' destinos externos/app inventariados.');
