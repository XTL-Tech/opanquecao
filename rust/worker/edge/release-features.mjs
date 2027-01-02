// Versioned compact flags, qualification only. Secret and origin bindings remain
// separate and cannot be overridden by the feature document.
const allowed = new Set([
  'ASAAS_SANDBOX_ENABLED',
  'BACKOFFICE_ENABLED',
  'CPF_COMANDA_ENABLED',
  'CUSTOMER_ACCOUNTS_ENABLED',
  'DELIVERY_ACCOUNT_REQUIRED',
  'DIGITAL_ORDERS_ENABLED',
  'LITE_ADMIN_ENABLED',
  'PANQUECOINS_CLUB_ENABLED',
  'PANQUECOINS_ENROLLMENT_ENABLED',
  'PANQUECOINS_ISSUANCE_ENABLED',
  'PANQUECOINS_PRESENTIAL_ENABLED',
  'PANQUECOINS_RANKING_ENABLED',
  'UNIFIED_CPF_COMANDA_ENABLED',
  'XTL_ACCOUNT_SANDBOX',
  'XTL_ASAAS_CONSOLE_ENABLED',
  'XTL_ASAAS_CONSOLE_NATIVE_SANDBOX',
  'XTL_ASAAS_HOOK_ENABLED',
  'XTL_CHECKOUT_COMPAT_SANDBOX',
  'XTL_CHECKOUT_ENABLED',
  'XTL_CHECKOUT_SANDBOX',
  'XTL_EDGE_RUNTIME',
  'XTL_HML_CHECKOUT_GUEST',
  'XTL_HML_CUSTOMER_TEST',
  'XTL_HML_STAFF_TEST',
  'XTL_HML_TELEGRAM_TEST',
  'XTL_NIGHTLY_ENABLED',
  'XTL_NIGHTLY_SANDBOX',
  'XTL_NOTIFY_AFTER_COMMIT',
  'XTL_NOTIFY_ENABLED',
  'XTL_PANEL_ACCOUNT_SEARCH_ENABLED',
  'XTL_PANEL_CATALOG_WRITE_ENABLED',
  'XTL_PANEL_COSTS_READ_ENABLED',
  'XTL_PANEL_COST_PAY_ENABLED',
  'XTL_PANEL_COST_SAVE_ENABLED',
  'XTL_PANEL_COST_VOID_ENABLED',
  'XTL_PANEL_CUSTOMER_WRITE_ENABLED',
  'XTL_PANEL_DASHBOARD_ENABLED',
  'XTL_PANEL_DATA_ENABLED',
  'XTL_PANEL_ENABLED',
  'XTL_PANEL_FEE_WRITE_ENABLED',
  'XTL_PANEL_LITE_READ_ENABLED',
  'XTL_PANEL_PAID_WRITE_ENABLED',
  'XTL_PANEL_PURCHASES_READ_ENABLED',
  'XTL_PANEL_PURCHASES_WRITE_ENABLED',
  'XTL_PANEL_PURCHASE_VOID_ENABLED',
  'XTL_PANEL_STATUS_WRITE_ENABLED',
  'XTL_PANEL_STORE_READ_ENABLED',
  'XTL_PANEL_STORE_WRITE_ENABLED',
  'XTL_PANEL_TREASURY_READ_ENABLED',
  'XTL_PANEL_TREASURY_SAVE_ENABLED',
  'XTL_PANEL_TREASURY_SETTLE_ENABLED',
  'XTL_PANEL_TREASURY_SNAPSHOT_ENABLED',
  'XTL_PANEL_TREASURY_VOID_ENABLED',
  'XTL_PUBLIC_PLAYLIST_ENABLED',
  'XTL_STAFF_AUTH_ENABLED',
  'XTL_STORE_NOTICE_ENABLED',
  'XTL_STORE_NOTICE_SANDBOX',
  'XTL_TELEGRAM_CALLBACK_SANDBOX',
  'XTL_TELEGRAM_DETAIL_SANDBOX',
  'XTL_TELEGRAM_ENABLED',
  'XTL_TELEGRAM_GROUP_SANDBOX',
  'XTL_TELEGRAM_PAIRING_SANDBOX',
  'XTL_TELEGRAM_PANEL_READ_SANDBOX',
  'XTL_TELEGRAM_QA_CLEANUP_SANDBOX',
  'XTL_TELEGRAM_QA_IMAGE_SANDBOX',
  'XTL_TELEGRAM_QA_SANDBOX',
  'XTL_TELEGRAM_RECEIPTS_SANDBOX',
]);
const denied=()=>{throw new Error('invalid release features');};
export const telegramHmlOrigin='https://opanquecao-telegram-hml.xtl-tech-br.workers.dev';
const tgRequired=['XTL_HML_STAFF_TEST','XTL_HML_TELEGRAM_TEST','XTL_PANEL_ENABLED','XTL_STAFF_AUTH_ENABLED','BACKOFFICE_ENABLED','XTL_TELEGRAM_ENABLED','XTL_TELEGRAM_CALLBACK_SANDBOX','XTL_TELEGRAM_PAIRING_SANDBOX','XTL_TELEGRAM_QA_SANDBOX'];
export const telegramProfile=env=>env.VERCEL_ENV==='preview'&&env.XTL_PUBLIC_ORIGIN===telegramHmlOrigin&&tgRequired.every(k=>env[k]==='true');
export function expandFeatures(env) {
  const raw=env.XTL_RELEASE_FEATURES;
  if(raw===undefined){if(env.XTL_HML_TELEGRAM_TEST==='true'||env.XTL_PUBLIC_ORIGIN===telegramHmlOrigin)return denied();return env;}
  if(env.VERCEL_ENV!=='preview'||env.XTL_CRON_OWNER!=='disabled'||!['https://opanquecao-hml.xtl-tech-br.workers.dev',telegramHmlOrigin].includes(env.XTL_PUBLIC_ORIGIN)
     ||typeof raw!=='string'||raw.length>8192)return denied();
  let document;
  try{document=JSON.parse(raw);}catch{return denied();}
  if(!document||Array.isArray(document)||typeof document!=='object'
     ||Object.keys(document).length!==2||document.version!==1||!Array.isArray(document.flags)
     ||document.flags.length>allowed.size||JSON.stringify(document)!==raw)return denied();
  const flat=Object.assign(Object.create(null),env);
  const seen=new Set();
  for(const pair of document.flags){
    if(!Array.isArray(pair)||pair.length!==2)return denied();
    const [name,enabled]=pair;
    if(typeof name!=='string'||!allowed.has(name)||typeof enabled!=='boolean'||seen.has(name)
       ||(name.startsWith('PANQUECOINS_')&&enabled))return denied();
    seen.add(name);
    const value=String(enabled);
    if(env[name]!==undefined&&env[name]!==value)return denied();
    flat[name]=value;
  }
  if(flat.XTL_HML_TELEGRAM_TEST==='true'||flat.XTL_PUBLIC_ORIGIN===telegramHmlOrigin){
    if(!telegramProfile(flat)||[...allowed].some(k=>!tgRequired.includes(k)&&flat[k]==='true'))return denied();
    return flat;
  }
  const guest=flat.XTL_HML_CHECKOUT_GUEST==='true',staff=flat.XTL_HML_STAFF_TEST==='true';
  const customer=flat.XTL_HML_CUSTOMER_TEST==='true';
  if(Number(guest)+Number(staff)+Number(customer)!==1 || ['XTL_TELEGRAM_ENABLED','XTL_NOTIFY_ENABLED','XTL_NOTIFY_AFTER_COMMIT',
    'XTL_ASAAS_CONSOLE_ENABLED','ASAAS_SANDBOX_ENABLED','XTL_ASAAS_HOOK_ENABLED',
    'XTL_NIGHTLY_ENABLED','XTL_STORE_NOTICE_ENABLED','XTL_TELEGRAM_CALLBACK_SANDBOX',
    'XTL_TELEGRAM_QA_SANDBOX','XTL_TELEGRAM_QA_CLEANUP_SANDBOX','XTL_TELEGRAM_QA_IMAGE_SANDBOX']
    .some(k=>flat[k]==='true'))return denied();
  return flat;
}
