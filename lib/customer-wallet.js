'use strict';
const db=require('./backoffice-neon'),{AccountError}=require('./customer-auth');
const enabled=()=>process.env.PANQUECOINS_WALLET_ENABLED==='true';
async function ready(){if(!enabled())return false;try{const r=await db.run("SELECT CASE WHEN to_regprocedure('dp.wallet_snapshot(text)') IS NULL THEN false ELSE has_function_privilege(current_user,to_regprocedure('dp.wallet_snapshot(text)'),'EXECUTE') AND NOT has_function_privilege('public',to_regprocedure('dp.wallet_snapshot(text)'),'EXECUTE') AND EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass('dp.wallet_ledger') AND relrowsecurity) END AS ready");return r[0]?.ready===true;}catch{return false;}}
async function issuanceReady(){
 if(!await ready())return false;
 try{const rows=await db.run("SELECT issuance_enabled AND starts_at<=now() AND EXISTS(SELECT 1 FROM pg_trigger WHERE tgname='dp_wallet_settlement' AND tgrelid='dp.orders'::regclass AND tgenabled='O') AS active FROM dp.wallet_policy WHERE id='panquecoins'");return rows[0]?.active===true;}catch{return false;}
}
async function snapshot(subject){
 if(!enabled())throw new AccountError('Carteira em preparação.',503);
 const r=await db.run('SELECT dp.wallet_snapshot($1) AS wallet',[subject]);const v=r[0]?.wallet;
 if(!v)throw new AccountError('Vincule o CPF à conta.',403);
 if(typeof v.creditedCents!=='string'||!/^\d+$/.test(v.creditedCents)||!Array.isArray(v.entries))throw new AccountError('Carteira indisponível.',503);
 return {creditedCents:v.creditedCents,heldCents:typeof v.heldCents==='string'&&/^\d+$/.test(v.heldCents)?v.heldCents:'0',entries:v.entries,issuanceEnabled:v.issuanceEnabled===true,redeemEnabled:false};
}
module.exports={enabled,ready,issuanceReady,snapshot};
