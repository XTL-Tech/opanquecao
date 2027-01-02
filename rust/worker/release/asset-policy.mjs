// Candidate policy only. No deployment, no network calls.
// Reuse the pinned production site's existing headers; do not silently expand CSP.
const patterns = new Map([
  ['/(.*)', path => true],
  ['/cardapio.json', path => path === '/cardapio.json'],
  ['/img/(.*)', path => path.startsWith('/img/')],
  ['/favicons/(.*)', path => path.startsWith('/favicons/')],
  ['/backoffice/(.*)', path => path === '/backoffice' || path.startsWith('/backoffice/')],
  ['/api/backoffice', path => path === '/api/backoffice'],
  ['/minha-conta.html', path => path === '/minha-conta.html' || path === '/minha-conta'],
  ['/api/customer-account', path => path === '/api/customer-account'],
  ['/local', path => path === '/local' || path === '/local/'],
  ['/local-worker.js', path => path === '/local-worker.js']
]);
const headerNames = new Set(['content-security-policy','x-frame-options','x-content-type-options',
  'referrer-policy','permissions-policy','cache-control','x-robots-tag','service-worker-allowed']);
export function compileAssetPolicy(config) {
  if (!Array.isArray(config?.headers) || config.headers.length !== patterns.size)
    throw Error('Unsupported baseline header routes');
  const seen = new Set();
  return config.headers.map(({source,headers})=>{
    if(!patterns.has(source)||seen.has(source)||!Array.isArray(headers)||!headers.length)
      throw Error('Unsupported baseline header rule');
    seen.add(source);
    const result=Object.create(null);
    for(const {key,value} of headers){
      const name=key?.toLowerCase();
      if(!headerNames.has(name)||Object.hasOwn(result,name)||typeof value!=='string'||
         !value.length||value.length>8192||/[\r\n]/.test(value))throw Error('Unsupported header value');
      result[name]=value;
    }
    return [source,result];
  });
}
// The global baseline and more-specific policies apply in the same order as Vercel.
export function headersFor(path,policy) {
  if(typeof path!=='string'||!path.startsWith('/')||path.includes('\\')||path.includes('?')||
     path.includes('#')||/%(?:2f|5c|2e)/i.test(path)) throw Error('Uncanonical path');
  const headers=new Headers();
  for(const [source,values] of policy){
    const match=patterns.get(source);
    if(!match)throw Error('Unsupported policy path');
    if(match(path))for(const [name,value] of Object.entries(values))headers.set(name,value);
  }
  return headers;
}
