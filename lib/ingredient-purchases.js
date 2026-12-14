'use strict';
const db=require('./backoffice-neon'),c=require('./backoffice-core'),{AuthError}=require('./backoffice-neon-auth');
function management(actor){if(!['admin','manager'].includes(actor?.role))throw new AuthError('Somente a gestão pode acessar compras.',403);}
function bounded(v,max){const s=c.tidy(v,max);if(s.length<2||s.length>max)c.fail('Confira o nome do insumo ou fornecedor.');return s;}
const units={g:['g',1],kg:['g',1000],ml:['ml',1],l:['ml',1000],un:['un',1]};
function normalize(b){
 const name=bounded(b.name,100),supplier=bounded(b.supplier,120),u=units[b.unit];
 if(!Object.hasOwn(units,b.unit)||!u)c.fail('Unidade inválida.');
 const q=String(b.quantity??'').trim().replace(',','.');
 if(!/^\d{1,9}(?:\.\d{1,3})?$/.test(q))c.fail('Quantidade inválida.');
 const [whole,frac='']=q.split('.');
 const scaled=(Number(whole)*1000+Number(frac.padEnd(3,'0')))*u[1];
 if(scaled%1000!==0||scaled<1000||scaled>100000000000)c.fail('Informe quantidade inteira em gramas, mililitros ou unidades.');
 const quantityBase=scaled/1000,totalCents=c.cents(b.totalCents,100000000);
 if(totalCents===0)c.fail('Informe valor positivo.');
 if(typeof b.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(b.date)||!Number.isFinite(Date.parse(b.date+'T12:00:00Z')))c.fail('Data inválida.');
 const purchasedOn=c.isoDate(b.date);if(purchasedOn>c.businessDate())c.fail('A compra não pode ter data futura.');
 const buyerCnpj=String(b.buyerCnpj||'').replace(/[.\/\s-]/g,'');
 if(buyerCnpj&&!/^\d{14}$/.test(buyerCnpj))c.fail('CNPJ deve ter 14 dígitos.');
 const documentRef=c.note(b.documentRef,100);
 return {name,nameKey:name.normalize('NFC').toLocaleLowerCase('pt-BR'),supplier,baseUnit:u[0],quantityBase,totalCents,purchasedOn,buyerCnpj:buyerCnpj||null,documentRef};
}
function refs(totalCents,quantityBase,unit){
 // Rounding half up for displayed cents, preserving exact integer ratio for recipes.
 const value=n=>Number((BigInt(totalCents)*BigInt(n)*2n+BigInt(quantityBase))/(2n*BigInt(quantityBase)));
 return unit==='un'?{one:value(1)}:{hundred:value(100),fiveHundred:value(500),thousand:value(1000)};
}
function decorate(r){const {payload_hash,...rest}=r;return {...rest,references:refs(r.total_cents,r.quantity_base,r.base_unit)};}
async function save(actor,body){
 management(actor);const id=body.id;if(typeof id!=='string'||!c.UUID.test(id))c.fail('Identificador inválido.');
 const v=normalize(body),hash=c.digest(v);
 const params=[id,v.name,v.nameKey,v.baseUnit,v.purchasedOn,v.supplier,v.buyerCnpj,v.documentRef,v.quantityBase,v.totalCents,hash,actor.id];
 const existing=async()=> (await db.run('SELECT p.*,i.name,i.base_unit FROM dp.ingredient_purchases p JOIN dp.ingredients i ON i.id=p.ingredient_id WHERE p.id=$1',[id]))[0];
 let row=await existing();
 if(!row){
  await db.run("WITH ingredient AS (INSERT INTO dp.ingredients(name,name_key,base_unit) VALUES($2,$3,$4) ON CONFLICT(name_key,base_unit) DO UPDATE SET name=dp.ingredients.name RETURNING id) INSERT INTO dp.ingredient_purchases(id,ingredient_id,purchased_on,supplier,buyer_cnpj,document_ref,quantity_base,total_cents,payload_hash,created_by) SELECT $1,id,$5,$6,$7,$8,$9,$10,$11,$12 FROM ingredient ON CONFLICT(id) DO NOTHING",params);
  row=await existing();
 }
 if(!row||row.payload_hash!==hash)throw new db.StoreError('Identificador de compra já utilizado com outros dados.',409);
 return {purchase:decorate(row)};
}
async function list(actor,query={}){
 management(actor);
 const month=String(query.month||c.businessDate().slice(0,7));
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||month<'2000-01'||month>'2100-12')c.fail('Mês inválido.');
 const start=month+'-01';
 const [rows,summary]=await Promise.all([
 db.run("SELECT p.*,i.name,i.base_unit,v.created_at AS voided_at,v.reason AS void_reason FROM dp.ingredient_purchases p JOIN dp.ingredients i ON i.id=p.ingredient_id LEFT JOIN dp.ingredient_purchase_voids v ON v.purchase_id=p.id WHERE p.purchased_on >= $1::date AND p.purchased_on < $1::date+interval '1 month' ORDER BY p.purchased_on DESC,p.created_at DESC,p.id LIMIT 200",[start]),
 db.run("SELECT count(*) FILTER(WHERE v.purchase_id IS NULL)::int AS purchases,coalesce(sum(p.total_cents) FILTER(WHERE v.purchase_id IS NULL),0)::text AS total_cents,count(*)::int AS records FROM dp.ingredient_purchases p LEFT JOIN dp.ingredient_purchase_voids v ON v.purchase_id=p.id WHERE p.purchased_on >= $1::date AND p.purchased_on < $1::date+interval '1 month'",[start])
 ]);
 return {month,rows:rows.map(decorate),...summary[0],limit:200};
}
async function voidPurchase(actor,body){
 management(actor);if(typeof body.id!=='string'||!c.UUID.test(body.id))c.fail('Compra inválida.');
 const reason=c.note(body.reason,300);if(reason.length<3)c.fail('Informe o motivo da correção.');
 const rows=await db.run("INSERT INTO dp.ingredient_purchase_voids(purchase_id,reason,created_by) SELECT id,$2,$3 FROM dp.ingredient_purchases WHERE id=$1 ON CONFLICT(purchase_id) DO NOTHING RETURNING purchase_id",[body.id,reason,actor.id]);
 if(!rows.length)throw new db.StoreError('Compra não encontrada ou já cancelada.',409);
 return {ok:true};
}
module.exports={normalize,refs,save,list,voidPurchase};
