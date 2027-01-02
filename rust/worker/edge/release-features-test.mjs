import assert from 'node:assert/strict';
import {expandFeatures} from './release-features.mjs';
const assets={fetch(){return 'fixture';}};
const basic={ASSETS:assets,DATABASE_URL:'fixture-db',XTL_HML_ACCESS_SECRET:'fixture-hml',VERCEL_ENV:'preview',XTL_CRON_OWNER:'disabled',XTL_PUBLIC_ORIGIN:'https://opanquecao-hml.xtl-tech-br.workers.dev'};
const pack=(flags)=>JSON.stringify({version:1,flags});
assert.equal(expandFeatures(basic),basic);
const input={...basic,XTL_RELEASE_FEATURES:pack([['XTL_HML_STAFF_TEST',true],['XTL_CHECKOUT_ENABLED',false],['XTL_PANEL_ENABLED',true]])};
const result=expandFeatures(input);
assert.equal(result.XTL_HML_STAFF_TEST,'true');
assert.equal(result.XTL_CHECKOUT_ENABLED,'false');
assert.equal(result.XTL_PANEL_ENABLED,'true');
assert.equal(input.XTL_PANEL_ENABLED,undefined);
assert.equal(result.ASSETS,assets);assert.equal(result.DATABASE_URL,'fixture-db');
assert.equal(result.XTL_HML_ACCESS_SECRET,'fixture-hml');
for(const flags of [
 [['XTL_PANEL_ENABLED',true],['XTL_PANEL_ENABLED',false]],
 [['XTL_PANEL_ENABLED','true']],
 [['XTL_PANEL_ENABLED',1]],
 [['XTL_HML_ACCESS_SECRET',true]],
 [['DATABASE_URL',false]],
 [['XTL_PUBLIC_ORIGIN',true]],
 [['__proto__',true]],
 [['UNKNOWN_ENABLED',true]],
])assert.throws(()=>expandFeatures({...basic,XTL_RELEASE_FEATURES:pack(flags)}),/release features/);
assert.throws(()=>expandFeatures({...input,VERCEL_ENV:'production'}),/release features/);
assert.throws(()=>expandFeatures({...input,XTL_CRON_OWNER:'cloudflare'}),/release features/);
for(const flag of ['XTL_TELEGRAM_ENABLED','XTL_NOTIFY_ENABLED','XTL_NOTIFY_AFTER_COMMIT','XTL_ASAAS_CONSOLE_ENABLED','ASAAS_SANDBOX_ENABLED','XTL_NIGHTLY_ENABLED','PANQUECOINS_CLUB_ENABLED'])assert.throws(()=>expandFeatures({...basic,XTL_RELEASE_FEATURES:pack([['XTL_HML_STAFF_TEST',true],[flag,true]])}),/release features/);
assert.throws(()=>expandFeatures({...basic,XTL_RELEASE_FEATURES:pack([['XTL_HML_CHECKOUT_GUEST',true],['XTL_HML_STAFF_TEST',true]])}),/release features/);
assert.throws(()=>expandFeatures({...basic,XTL_RELEASE_FEATURES:pack([])}),/release features/);
assert.throws(()=>expandFeatures({...input,XTL_PANEL_ENABLED:'false'}),/release features/);
assert.throws(()=>expandFeatures({...basic,XTL_RELEASE_FEATURES:'{"version":2,"flags":[]}'}),/release features/);
assert.throws(()=>expandFeatures({...basic,XTL_RELEASE_FEATURES:'{"version":1,"flags":[],"extra":true}'}),/release features/);
assert.throws(()=>expandFeatures({...basic,XTL_RELEASE_FEATURES:'x'.repeat(8193)}),/release features/);
console.log('PASS versioned compact HML flags, direct conflict/secret/production denial');
const customerFlags=[['XTL_HML_CUSTOMER_TEST',true],['CUSTOMER_ACCOUNTS_ENABLED',true],['XTL_ACCOUNT_SANDBOX',true],['XTL_CHECKOUT_ENABLED',false],['XTL_PANEL_ENABLED',false]];
assert.equal(expandFeatures({...basic,XTL_RELEASE_FEATURES:pack(customerFlags)}).XTL_HML_CUSTOMER_TEST,'true');
for(const k of ['XTL_HML_STAFF_TEST','XTL_HML_CHECKOUT_GUEST'])assert.throws(()=>expandFeatures({...basic,XTL_RELEASE_FEATURES:pack([...customerFlags,[k,true]])}),/release features/);
const tgBase={...basic,XTL_PUBLIC_ORIGIN:'https://opanquecao-telegram-hml.xtl-tech-br.workers.dev'};
const tgFlags=[['XTL_HML_STAFF_TEST',true],['XTL_HML_TELEGRAM_TEST',true],['XTL_PANEL_ENABLED',true],['XTL_STAFF_AUTH_ENABLED',true],['BACKOFFICE_ENABLED',true],['XTL_TELEGRAM_ENABLED',true],['XTL_TELEGRAM_CALLBACK_SANDBOX',true],['XTL_TELEGRAM_PAIRING_SANDBOX',true],['XTL_TELEGRAM_QA_SANDBOX',true]];
assert.equal(expandFeatures({...tgBase,XTL_RELEASE_FEATURES:pack(tgFlags)}).XTL_HML_TELEGRAM_TEST,'true');
assert.throws(()=>expandFeatures({...basic,XTL_RELEASE_FEATURES:pack(tgFlags)}),/release features/);
for(const [name] of tgFlags)assert.throws(()=>expandFeatures({...tgBase,XTL_RELEASE_FEATURES:pack(tgFlags.filter(([k])=>k!==name))}),/release features/,name);
for(const flag of ['XTL_HML_CUSTOMER_TEST','XTL_HML_CHECKOUT_GUEST','XTL_NOTIFY_ENABLED','XTL_NIGHTLY_ENABLED','XTL_STORE_NOTICE_ENABLED','XTL_TELEGRAM_GROUP_SANDBOX','XTL_TELEGRAM_PANEL_READ_SANDBOX','XTL_TELEGRAM_QA_CLEANUP_SANDBOX','XTL_TELEGRAM_QA_IMAGE_SANDBOX','XTL_CHECKOUT_ENABLED','CUSTOMER_ACCOUNTS_ENABLED','XTL_PANEL_STATUS_WRITE_ENABLED','ASAAS_SANDBOX_ENABLED'])assert.throws(()=>expandFeatures({...tgBase,XTL_RELEASE_FEATURES:pack([...tgFlags,[flag,true]])}),/release features/,flag);
console.log('PASS distinct compact Telegram QA profile');
