-- Apply once to the dedicated HML database. No service credentials.
DO $hml$
BEGIN
 IF current_database() <> 'panquecao_worker_hml'
    OR has_database_privilege('public',current_database(),'CONNECT')
    OR has_database_privilege('panquecao_demo_app',current_database(),'CONNECT')
 THEN RAISE EXCEPTION 'HML isolation required'; END IF;
 CREATE ROLE opq_hml_account NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
 CREATE ROLE opq_hml_checkout NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
 CREATE ROLE opq_hml_delivery NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
 CREATE ROLE opq_hml_notify NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
 GRANT CONNECT ON DATABASE panquecao_worker_hml TO opq_hml_account, opq_hml_checkout, opq_hml_delivery, opq_hml_notify;
GRANT USAGE ON SCHEMA dp,xtl_checkout TO opq_hml_checkout;
GRANT SELECT(id,data,revision) ON dp.catalog TO opq_hml_checkout;
GRANT SELECT(restaurant_id,time_zone,accepting_orders,enforce_opening_hours,weekly_schedule,holiday_exceptions,manual_state,manual_override_until) ON dp.store_operations TO opq_hml_checkout;
GRANT INSERT(request_id,ref_code,customer_id,origin,status,telegram_state,items,fulfillment,note,subtotal_cents,delivery_fee_cents,payload_sha256,account_subject,contact_name,contact_phone) ON dp.orders TO opq_hml_checkout;
GRANT SELECT(request_id) ON dp.orders TO opq_hml_checkout;
GRANT INSERT(request_id,actor_id,next_status,next_payment) ON dp.order_events TO opq_hml_checkout;
GRANT INSERT(request_id,event_type) ON dp.xtl_order_outbox TO opq_hml_checkout;
GRANT EXECUTE ON FUNCTION xtl_checkout.lock_sources(),xtl_checkout.profile(text),xtl_checkout.account_customer(text,text),xtl_checkout.phone_customer(text,text),xtl_checkout.guest_customer(uuid,text),xtl_checkout.replay(uuid) TO opq_hml_checkout;
GRANT USAGE ON SCHEMA xtl_notify TO opq_hml_notify;
GRANT EXECUTE ON FUNCTION xtl_notify.claim_order(),xtl_notify.finish_order(uuid,text),xtl_notify.expire_claims() TO opq_hml_notify;
GRANT USAGE ON SCHEMA xtl_delivery TO opq_hml_delivery;
GRANT EXECUTE ON FUNCTION xtl_delivery.status_for(uuid) TO opq_hml_delivery;
GRANT USAGE ON SCHEMA xtl_customer_read TO opq_hml_account;
GRANT EXECUTE ON FUNCTION xtl_customer_read.orders(text),xtl_customer_read.addresses(text,uuid) TO opq_hml_account;
GRANT USAGE ON SCHEMA xtl_account TO opq_hml_account;
GRANT EXECUTE ON FUNCTION xtl_account.otp_reserve(text),xtl_account.profile(text,boolean,boolean),xtl_account.save_profile(text,text,text,text,text,text,boolean,boolean,boolean) TO opq_hml_account;
GRANT EXECUTE ON FUNCTION xtl_account.address(text,uuid,int,text,jsonb,boolean) TO opq_hml_account;
 IF EXISTS (
  SELECT FROM pg_roles r WHERE r.rolname IN ('opq_hml_account','opq_hml_checkout','opq_hml_delivery','opq_hml_notify')
    AND (r.rolcanlogin OR r.rolbypassrls OR r.rolsuper
      OR has_table_privilege(r.oid,'dp.customer_accounts','SELECT')
      OR has_table_privilege(r.oid,'dp.orders','UPDATE')
      OR has_column_privilege(r.oid,'dp.orders','contact_phone','SELECT')
      OR has_function_privilege(r.oid,'xtl_account.profile(text,boolean,boolean)','EXECUTE') <> (r.rolname='opq_hml_account')
      OR has_function_privilege(r.oid,'xtl_notify.claim_order()','EXECUTE') <> (r.rolname='opq_hml_notify')
      OR has_function_privilege(r.oid,'xtl_delivery.status_for(uuid)','EXECUTE') <> (r.rolname='opq_hml_delivery')
      OR has_function_privilege(r.oid,'xtl_checkout.lock_sources()','EXECUTE') <> (r.rolname='opq_hml_checkout'))
 ) THEN RAISE EXCEPTION 'HML privilege violation'; END IF;
END $hml$;

-- Effective grants inspected after installation. Expect 6, 6, 1 and 3 functions respectively.
SELECT r.rolname, r.rolcanlogin, pg_has_role('panquecao_demo_app',r.oid,'MEMBER') AS demo_member,
 array_agg(p.proname ORDER BY p.proname) AS callable
FROM pg_roles r CROSS JOIN pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE r.rolname IN ('opq_hml_account','opq_hml_checkout','opq_hml_delivery','opq_hml_notify')
 AND n.nspname LIKE 'xtl_%' AND has_schema_privilege(r.oid,n.oid,'USAGE')
 AND has_function_privilege(r.oid,p.oid,'EXECUTE')
GROUP BY r.oid,r.rolname,r.rolcanlogin;
