// Rebuild the isolated project extension. Output only, no database connection.
// Default is a rollback rehearsal. --apply-sql prints the guarded one-shot migration.
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve,dirname} from 'node:path';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const files = [
  "neon/migrations/005_after_sales.sql",
  "neon/migrations/006_cashback_foundation.sql",
  "neon/migrations/007_comandas.sql",
  "neon/migrations/008_customer_cpf_identity.sql",
  "neon/migrations/009_fiscal_refunds_ranking.sql",
  "neon/migrations/010_ranking_name_prize.sql",
  "neon/migrations/011_ad_contracts.sql",
  "neon/migrations/112_club_profiles_ranking.sql",
  "neon/migrations/115_club_rank_explicit_order.sql",
  "neon/migrations/116_club_presential_identity.sql",
  "neon/migrations/117_telegram_operator_links.sql",
  "neon/migrations/118_telegram_qa_orders.sql",
  "neon/migrations/119_telegram_nightly_reports.sql",
  "neon/migrations/120_unified_cpf_comanda.sql",
  "neon/migrations/123_ingredient_purchases.sql",
  "neon/migrations/124_operating_costs.sql",
  "neon/migrations/125_treasury.sql",
  "neon/migrations/130_telegram_panel.sql",
  "neon/migrations/131_telegram_guide.sql",
  "neon/migrations/132_telegram_daily.sql",
  "neon/migrations/133_telegram_operations.sql"
];
const ddl = files.map(file => {
  const body = readFileSync(resolve(root,file),'utf8')
    .replace(/^(BEGIN;|COMMIT;)\s*$/gm,'')
    .replace(/INSERT INTO dp\.staff\(user_id,email,role,active\)[\s\S]*?ON CONFLICT\(user_id\) DO NOTHING;/,'')
    .replace(/UPDATE dp.staff SET active=false[^;]+;/,'');
  if (/^(?:BEGIN;|COMMIT;|INSERT INTO dp\.staff|UPDATE dp\.staff|DELETE FROM |TRUNCATE |DROP |GRANT )/im.test(body))
    throw Error('Review migration '+file);
  return '-- '+file+'\n'+body;
}).join('\n');
const before = `DO $xtl$
DECLARE existing_accounts bigint;
BEGIN
 IF current_database() <> 'panquecao_worker_hml' OR current_user <> 'opq_hml_owner' THEN RAISE EXCEPTION 'Wrong target'; END IF;
 PERFORM set_config('lock_timeout','2s',true);
 PERFORM set_config('statement_timeout','20s',true);
 IF NOT pg_try_advisory_xact_lock(913441) OR EXISTS(SELECT 1 FROM dp.orders)
 OR EXISTS(SELECT 1 FROM dp.xtl_order_outbox) OR EXISTS(SELECT 1 FROM dp.customers)
 OR EXISTS(SELECT 1 FROM dp.asaas_sandbox)
 OR EXISTS(SELECT 1 FROM pg_roles WHERE rolname LIKE 'opq_hml_%' AND rolcanlogin AND rolname<>current_user)
 OR EXISTS(SELECT 1 FROM pg_class WHERE relnamespace='dp'::regnamespace AND relname IN ('after_sales','cashback_config','cashback_credits','comandas','fiscal_documents','pix_refund_requests','ranking_campaigns','ranking_participants','ad_contracts','ad_contract_events','club_profiles','telegram_operator_links','telegram_qa_orders','telegram_nightly_reports','ingredients','ingredient_purchases','ingredient_purchase_voids','operating_cost_records','operating_cost_voids','operating_cost_payments','treasury_obligations','treasury_settlements','treasury_voids','treasury_cash_snapshots','telegram_panel_actions','telegram_qa_removals','telegram_guide','telegram_bot_messages','telegram_daily','telegram_attendance','telegram_reminders','daily_stock_base','daily_recipe','daily_stock_adjustment','daily_stock_balance','telegram_updates','telegram_boards'))
 OR EXISTS(SELECT 1 FROM pg_proc WHERE pronamespace='dp'::regnamespace AND proname IN ('enqueue_after_sale','accrue_cashback','guard_comanda_order','close_comanda','open_customer_comanda','check_comanda_identity','request_pix_refund','audit_ad_contract','club_rank','club_open_tab','club_close_tab','club_guard_tab','club_guard_order','open_account_comanda','treasury_settle','treasury_void'))
 THEN RAISE EXCEPTION 'Unexpected HML state'; END IF;
 SELECT count(*) INTO existing_accounts FROM dp.customer_accounts;
 BEGIN
 ALTER TABLE dp.asaas_sandbox ADD COLUMN order_id uuid UNIQUE REFERENCES dp.orders(request_id);
`;
const after = ` REVOKE ALL ON dp.after_sales FROM PUBLIC;
 REVOKE ALL ON dp.cashback_config FROM PUBLIC;
 REVOKE ALL ON dp.cashback_credits FROM PUBLIC;
 REVOKE ALL ON dp.comandas FROM PUBLIC;
 REVOKE ALL ON dp.fiscal_documents FROM PUBLIC;
 REVOKE ALL ON dp.pix_refund_requests FROM PUBLIC;
 REVOKE ALL ON dp.ranking_campaigns FROM PUBLIC;
 REVOKE ALL ON dp.ranking_participants FROM PUBLIC;
 REVOKE ALL ON dp.ad_contracts FROM PUBLIC;
 REVOKE ALL ON dp.ad_contract_events FROM PUBLIC;
 REVOKE ALL ON dp.club_profiles FROM PUBLIC;
 REVOKE ALL ON dp.telegram_operator_links FROM PUBLIC;
 REVOKE ALL ON dp.telegram_qa_orders FROM PUBLIC;
 REVOKE ALL ON dp.telegram_nightly_reports FROM PUBLIC;
 REVOKE ALL ON dp.ingredients FROM PUBLIC;
 REVOKE ALL ON dp.ingredient_purchases FROM PUBLIC;
 REVOKE ALL ON dp.ingredient_purchase_voids FROM PUBLIC;
 REVOKE ALL ON dp.operating_cost_records FROM PUBLIC;
 REVOKE ALL ON dp.operating_cost_voids FROM PUBLIC;
 REVOKE ALL ON dp.operating_cost_payments FROM PUBLIC;
 REVOKE ALL ON dp.treasury_obligations FROM PUBLIC;
 REVOKE ALL ON dp.treasury_settlements FROM PUBLIC;
 REVOKE ALL ON dp.treasury_voids FROM PUBLIC;
 REVOKE ALL ON dp.treasury_cash_snapshots FROM PUBLIC;
 REVOKE ALL ON dp.telegram_panel_actions FROM PUBLIC;
 REVOKE ALL ON dp.telegram_qa_removals FROM PUBLIC;
 REVOKE ALL ON dp.telegram_guide FROM PUBLIC;
 REVOKE ALL ON dp.telegram_bot_messages FROM PUBLIC;
 REVOKE ALL ON dp.telegram_daily FROM PUBLIC;
 REVOKE ALL ON dp.telegram_attendance FROM PUBLIC;
 REVOKE ALL ON dp.telegram_reminders FROM PUBLIC;
 REVOKE ALL ON dp.daily_stock_base FROM PUBLIC;
 REVOKE ALL ON dp.daily_recipe FROM PUBLIC;
 REVOKE ALL ON dp.daily_stock_adjustment FROM PUBLIC;
 REVOKE ALL ON dp.daily_stock_balance FROM PUBLIC;
 REVOKE ALL ON dp.telegram_updates FROM PUBLIC;
 REVOKE ALL ON dp.telegram_boards FROM PUBLIC;
 REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA dp FROM PUBLIC;
 IF (SELECT count(*) FROM dp.customer_accounts) <> existing_accounts OR EXISTS(SELECT 1 FROM dp.orders)
 OR EXISTS(SELECT 1 FROM dp.cashback_config WHERE enabled)
 OR EXISTS(SELECT 1 FROM dp.staff WHERE user_id='service:telegram-group' AND active)
 OR EXISTS(SELECT 1 FROM pg_proc WHERE pronamespace='dp'::regnamespace AND has_function_privilege('public',oid,'EXECUTE'))
 OR EXISTS(SELECT 1 FROM (WITH required(name) AS (SELECT unnest(ARRAY['ad_contracts','after_sales','asaas_events','asaas_sandbox','cash_closings','cashback_config','cashback_credits','catalog','catalog_availability_events','close_cash','close_comanda','club_close_tab','club_open_tab','comandas','customer_accounts','customer_addresses','customer_otp_limits','customers','daily_stock_balance','daily_stock_base','fiscal_documents','ingredient_purchase_voids','ingredient_purchases','ingredients','open_account_comanda','open_customer_comanda','operating_cost_payments','operating_cost_records','operating_cost_voids','order_events','orders','pix_refund_requests','price_changes','ranking_campaigns','ranking_participants','reporting_order_exclusions','reporting_orders','request_pix_refund','staff','store_operations','telegram_attendance','telegram_boards','telegram_bot_messages','telegram_daily','telegram_guide','telegram_nightly_reports','telegram_operator_links','telegram_panel_actions','telegram_qa_orders','telegram_qa_removals','telegram_reminders','telegram_updates','treasury_cash_snapshots','treasury_obligations','treasury_settle','treasury_settlements','treasury_void','treasury_voids']))
SELECT count(*) AS required, count(*) FILTER (WHERE to_regclass('dp.'||name) IS NULL AND NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace='dp'::regnamespace AND proname=name)) AS missing,
array_agg(name ORDER BY name) FILTER (WHERE to_regclass('dp.'||name) IS NULL AND NOT EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace='dp'::regnamespace AND proname=name)) AS missing_objects FROM required) audit WHERE audit.missing<>0)
 THEN RAISE EXCEPTION 'HML validation failed'; END IF;
 -- TRIAL
 END;
END $xtl$;`;
const sql = before + ddl + '\n' + after;
if (process.argv.length > 3 || (process.argv[2] && process.argv[2] !== '--apply-sql')) throw Error('Invalid option');
console.log(process.argv[2] === '--apply-sql' ? sql : sql.replace('-- TRIAL',
  "RAISE EXCEPTION USING ERRCODE = 'Z9011', MESSAGE = 'Trial complete'; EXCEPTION WHEN SQLSTATE 'Z9011' THEN NULL;"));
