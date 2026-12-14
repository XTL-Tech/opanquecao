'use strict';
const db=require('./backoffice-neon');
const enabled=()=>process.env.UNIFIED_CPF_COMANDA_ENABLED==='true';
async function open(subject,actor=null){
 if(typeof subject!=='string'||!subject)throw new db.StoreError('Entre na sua conta com CPF.',403);
 const rows=await db.run('SELECT * FROM dp.open_account_comanda($1,$2)',[subject,actor]);
 if(!rows.length)throw new db.StoreError('Não foi possível identificar a comanda pelo CPF.',409);
 return rows[0];
}
async function forOrder(subject,requestId){
 const rows=await db.run("SELECT t.id AS tab_id,t.customer_id,t.table_number,t.cpf_suffix FROM dp.orders o JOIN dp.comandas t ON t.id=o.comanda_id WHERE o.request_id=$1 AND o.account_subject=$2 AND t.account_subject=$2",[requestId,subject]);
 return rows[0]||await open(subject);
}
function fulfillment(tab){return {type:'table',...(tab.table_number!=null?{table:String(tab.table_number)}:{})};}
module.exports={enabled,open,forOrder,fulfillment};
