'use strict';
const db=require('./backoffice-neon');
const {AccountError}=require('./customer-auth');
const enabled=()=>process.env.PANQUECOINS_CLUB_ENABLED==='true';
const rankingEnabled=()=>enabled()&&process.env.PANQUECOINS_RANKING_ENABLED==='true';
async function readiness(){
 if(!enabled())return {clubEnabled:false,rankingEnabled:false};
 try{
  const rows=await db.run("SELECT CASE WHEN to_regclass('dp.club_profiles') IS NOT NULL THEN has_table_privilege(current_user,to_regclass('dp.club_profiles'),'SELECT,INSERT,UPDATE') AND (SELECT relrowsecurity FROM pg_class WHERE oid=to_regclass('dp.club_profiles')) AND NOT has_table_privilege('public',to_regclass('dp.club_profiles'),'SELECT,INSERT,UPDATE') ELSE false END AS profiles_ready, CASE WHEN to_regprocedure('dp.club_rank(text,integer)') IS NOT NULL THEN has_function_privilege(current_user,to_regprocedure('dp.club_rank(text,integer)'),'EXECUTE') AND NOT has_function_privilege('public',to_regprocedure('dp.club_rank(text,integer)'),'EXECUTE') ELSE false END AS ranking_ready");
  const p=rows[0]||{};const ready=p.profiles_ready===true;
  return {clubEnabled:ready,rankingEnabled:ready&&rankingEnabled()&&p.ranking_ready===true};
 }catch{return {clubEnabled:false,rankingEnabled:false};}
}
function currentYear(){return Number(new Intl.DateTimeFormat('en-US',{year:'numeric',timeZone:'America/Sao_Paulo'}).format(new Date()));}
function yearOf(value){const y=value==null?currentYear():Number(value);if(!Number.isInteger(y)||y<2026||y>currentYear())throw new AccountError('Temporada inválida.');return y;}
function guard(){if(!enabled())throw new AccountError('Clube em preparação.',503);}
async function profile(subject){guard();const rows=await db.run('INSERT INTO dp.club_profiles(subject) VALUES($1) ON CONFLICT(subject) DO UPDATE SET subject=excluded.subject RETURNING avatar_id,public_alias,ranking_visible',[subject]);return rows[0];}
async function save(subject,body){guard();if(!Number.isInteger(body.avatarId)||body.avatarId<1||body.avatarId>34||typeof body.rankingVisible!=='boolean')throw new AccountError('Escolha um avatar válido.');
 const rows=await db.run('INSERT INTO dp.club_profiles(subject,avatar_id,ranking_visible) VALUES($1,$2,$3) ON CONFLICT(subject) DO UPDATE SET avatar_id=excluded.avatar_id,ranking_visible=excluded.ranking_visible,updated_at=now() RETURNING avatar_id,public_alias,ranking_visible',[subject,body.avatarId,rankingEnabled()&&body.rankingVisible]);return rows[0];}
async function ranking(subject,rawYear){guard();if(!rankingEnabled())throw new AccountError('Classificação em preparação.',503);const year=yearOf(rawYear);const rows=await db.run('SELECT category,"position",alias,own,avatar_id FROM dp.club_rank($1,$2)',[subject,year]);return {year,currentYear:currentYear(),prize:false,entries:rows.map(r=>({category:r.category,position:Number(r.position),alias:r.alias,own:r.own,avatarId:r.avatar_id}))};}
module.exports={enabled,rankingEnabled,readiness,currentYear,yearOf,profile,save,ranking};
