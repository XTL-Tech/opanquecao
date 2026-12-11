\set ON_ERROR_STOP on
\ir ../../../neon/migrations/001_backoffice.sql
\ir ../../../neon/migrations/004_operational_roles.sql
\ir ../../../neon/migrations/109_xtl_telegram_approval.sql
INSERT INTO dp.staff(user_id,email,role,active) VALUES ('manager','manager@example.invalid','manager',true),('attendant','attendant@example.invalid','attendant',true),('disabled','disabled@example.invalid','manager',false);
INSERT INTO dp.customers(id,name,phone) VALUES ('00000000-0000-4000-8000-000000000099','CI test','51999999999');
INSERT INTO dp.orders(request_id,ref_code,customer_id,origin,status,telegram_state,items,fulfillment,subtotal_cents,delivery_fee_cents,payload_sha256,payment_status)
SELECT ('00000000-0000-4000-8000-00000000000'||n)::uuid, 'ABCD000'||n,'00000000-0000-4000-8000-000000000099',CASE WHEN n=5 THEN 'manual' ELSE 'site' END,'awaiting_acceptance',CASE WHEN n=4 THEN 'pending' ELSE 'sent' END,'[{}]'::jsonb,CASE WHEN n=2 THEN '{"type":"delivery"}'::jsonb ELSE '{"type":"pickup"}'::jsonb END,1000,NULL,repeat('a',64),CASE WHEN n=3 THEN 'paid' ELSE 'pending' END FROM generate_series(1,6) n;
DO $$ BEGIN
 IF has_table_privilege('xtl_approval_access','dp.orders','UPDATE') OR has_table_privilege('xtl_approval_access','dp.staff','SELECT') THEN RAISE EXCEPTION 'excess privileges'; END IF;
 IF EXISTS (SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid='xtl_approval.decide(uuid,text,text)'::regprocedure AND a.grantee=0 AND a.privilege_type='EXECUTE') THEN RAISE EXCEPTION 'public execution'; END IF;
END $$;
SET ROLE xtl_approval_access;
DO $$ BEGIN
 IF xtl_approval.decide('00000000-0000-4000-8000-000000000001','attendant','accept') OR xtl_approval.decide('00000000-0000-4000-8000-000000000001','disabled','accept') OR xtl_approval.decide('00000000-0000-4000-8000-000000000001','manager','pay') THEN RAISE EXCEPTION 'unauthorized action'; END IF;
 IF NOT xtl_approval.decide('00000000-0000-4000-8000-000000000001','manager','accept') OR xtl_approval.decide('00000000-0000-4000-8000-000000000001','manager','accept') THEN RAISE EXCEPTION 'accept replay'; END IF;
 IF xtl_approval.decide('00000000-0000-4000-8000-000000000002','manager','accept') OR xtl_approval.decide('00000000-0000-4000-8000-000000000003','manager','reject') OR xtl_approval.decide('00000000-0000-4000-8000-000000000004','manager','accept') OR xtl_approval.decide('00000000-0000-4000-8000-000000000005','manager','accept') THEN RAISE EXCEPTION 'unsafe transition'; END IF;
 IF NOT xtl_approval.decide('00000000-0000-4000-8000-000000000006','manager','reject') THEN RAISE EXCEPTION 'reject failed'; END IF;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM dp.order_events WHERE actor_id='manager')<>2 THEN RAISE EXCEPTION 'audit missing'; END IF;
 IF (SELECT payment_status FROM dp.orders WHERE request_id='00000000-0000-4000-8000-000000000003')<>'paid' THEN RAISE EXCEPTION 'payment changed'; END IF;
END $$;
