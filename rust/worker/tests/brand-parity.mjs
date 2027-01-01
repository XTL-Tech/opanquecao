import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import {join} from 'node:path';

const root = process.argv[2];
assert.ok(root, 'diretório dos assets obrigatório');
const read = file => readFileSync(join(root,file),'utf8');
const pages = ['index.html','minha-conta.html','franquias.html','turismo-nova-hartz.html','privacidade.html','termos.html',
  ...readdirSync(join(root,'categorias')).filter(file=>file.endsWith('.html')).map(file=>'categorias/'+file)];
for (const file of pages) {
  const html = read(file);
  assert.doesNotMatch(html,/https?:\/\/xtltech\.com\.br|Desenvolvido e mantido por XTL TECH|Anuncie com a XTL|data-partner-slot=/i,file);
}
assert.match(read('index.html'),/MAIS QUE UMA PANQUECA,<br>É O PANQUECÃO/);
const config = read('partners-config.mjs');
assert.match(config,/export const partners\s*=\s*\[\s*\]/);
const backoffice = read('backoffice/index.html');
assert.doesNotMatch(backoffice,/XTL TECH|XTL FOOD|Integrações XTL|XTL — Feito para durar/i);
assert.doesNotMatch(read('anuncios/tv.js'),/XTL TECH|XTL — Feito para durar/i);
assert.match(read('anuncios/tv.js'),/slot\s*!==\s*1/);
console.log('PASS: marca independente em '+pages.length+' páginas, painel e TV.');
