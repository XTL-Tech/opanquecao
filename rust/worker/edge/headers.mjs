import fs from 'node:fs';
import path from 'node:path';
const out = process.argv[2];
const vercel = JSON.parse(fs.readFileSync('vercel.json','utf8'));
const blocks = [];
for (const {source,headers} of vercel.headers) {
  if (source.startsWith('/api/')) continue;
  const values = new Map(headers.map(({key,value})=>[key,value]));
  // No pixels, third-party fonts, maps or external actions in the offline preview.
  if (source === '/(.*)' || source === '/backoffice/(.*)') {
    const inline = source === '/(.*)' ? " 'unsafe-inline'" : '';
    values.set('Content-Security-Policy', "default-src 'self'; script-src 'self'"+inline+
      "; style-src 'self'"+inline+"; img-src 'self' data: blob:; connect-src 'self'; form-action 'none'; frame-src 'none'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
  }
  if (source === '/(.*)') values.set('X-Robots-Tag','noindex, nofollow, noarchive');
  blocks.push([source.replace('(.*)','*'),...[...values].map(([k,v])=>'  '+k+': '+v)].join('\n'));
}
fs.writeFileSync(path.join(out,'_headers'),blocks.join('\n\n')+'\n',{flag:'wx'});
