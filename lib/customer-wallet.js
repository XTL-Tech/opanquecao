'use strict';
const db=require('./backoffice-neon'),{AccountError}=require('./customer-auth');
const enabled=()=>process.env.PANQUECOINS_WALLET_ENABLED==='true';
async function ready(){if(!enabled())return false;try{const r=await db.run("SELECT CASE WHEN to_regprocedure('dp.wallet_snapshot(text)') IS NULL THEN false ELSE has_function_privilege(current_user,to_regprocedure('dp.wallet_snapshot(text)'),'EXECUTE') AND NOT has_function_privilege('public',to_regprocedure('dp.wallet_snapshot(text)'),'EXECUTE') AND EXISTS(SELECT 1 FROM pg_class WHERE oid=to_regclass('dp.wallet_ledger') AND relrowsecurity) END AS ready");return r[0]?.ready===true;}catch{return false;}}
async function snapshot(subject){
 if(!enabled())throw new AccountError('Carteira em preparação.',503);
 const r=await db.run('SELECT dp.wallet_snapshot($1) AS wallet',[subject]);const v=r[0]?.wallet;
 if(!v)throw new AccountError('Vincule o CPF à conta.',403);
 if(typeof v.creditedCents!=='string'||!/^\d+$/.test(v.creditedCents)||!Array.isArray(v.entries))throw new AccountError('Carteira indisponível.',503);
 const totals={};for(const k of ['debitedCents','reversedCents','reservedCents','balanceCents']){
  const raw=v[k]??(k==='balanceCents'?v.creditedCents:'0');
  if(typeof raw!=='string'||!/^\d+$/.test(raw))throw new AccountError('Carteira indisponível.',503);
  totals[k]=raw;
 }
 return {creditedCents:v.creditedCents,...totals,adjustmentPending:v.adjustmentPending===true,entries:v.entries,issuanceEnabled:false,redeemEnabled:false};
}
module.exports={enabled,ready,snapshot};
