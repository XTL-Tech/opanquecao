-- Use only an empty, disposable local database. No external notifications.
\set ON_ERROR_STOP on
\ir checkout-schema.sql
\ir sql/105_xtl_order_outbox.sql
\ir sql/106_xtl_notification_worker.sql
\ir sql/107_xtl_checkout_permissions.sql
BEGIN;
SET LOCAL ROLE xtl_checkout_access;
DO $$ BEGIN
 IF NOT xtl_checkout.lock_sources() THEN RAISE EXCEPTION 'missing sources'; END IF;
 IF has_table_privilege(current_user,'dp.orders','UPDATE') OR has_column_privilege(current_user,'dp.orders','contact_phone','SELECT') THEN RAISE EXCEPTION 'broad access'; END IF;
END $$;
INSERT INTO dp.orders(request_id,ref_code,customer_id,origin,status,telegram_state,items,fulfillment,note,subtotal_cents,delivery_fee_cents,payload_sha256,account_subject,contact_name,contact_phone)
VALUES('11111111-1111-4111-8111-111111111111','11111111',xtl_checkout.guest_customer('11111111-1111-4111-8111-111111111111','Teste'),'site','awaiting_acceptance','pending','[{"quantity":1}]','{"type":"table"}','',1050,NULL,repeat('f',64),NULL,'Teste',NULL)
ON CONFLICT(request_id) DO NOTHING;
INSERT INTO dp.order_events(request_id,actor_id,next_status,next_payment) VALUES('11111111-1111-4111-8111-111111111111',NULL,'awaiting_acceptance','pending');
INSERT INTO dp.xtl_order_outbox(request_id,event_type) VALUES('11111111-1111-4111-8111-111111111111','order_registered');
DO $$ BEGIN
 IF (SELECT ref_code FROM xtl_checkout.replay('11111111-1111-4111-8111-111111111111')) IS DISTINCT FROM '11111111' THEN RAISE EXCEPTION 'replay'; END IF;
 BEGIN
 INSERT INTO dp.xtl_order_outbox(request_id,event_type) VALUES('11111111-1111-4111-8111-111111111111','order_registered');
 RAISE EXCEPTION 'duplicate allowed';
 EXCEPTION WHEN unique_violation THEN NULL;
 END;
END $$;
SET LOCAL ROLE xtl_notify_access;
DO $$ BEGIN
 IF (SELECT count(*) FROM xtl_notify.claim_order())<>1 THEN RAISE EXCEPTION 'missing claim'; END IF;
 IF EXISTS (SELECT FROM xtl_notify.claim_order()) THEN RAISE EXCEPTION 'duplicate claim'; END IF;
 IF NOT xtl_notify.finish_order('11111111-1111-4111-8111-111111111111','uncertain') THEN RAISE EXCEPTION 'missing update'; END IF;
 IF xtl_notify.finish_order('11111111-1111-4111-8111-111111111111','sent') THEN RAISE EXCEPTION 'duplicate finish'; END IF;
END $$;
ROLLBACK;
DO $$ BEGIN
 IF EXISTS (SELECT FROM dp.orders) OR EXISTS (SELECT FROM dp.xtl_order_outbox) OR EXISTS (SELECT FROM dp.order_events) THEN RAISE EXCEPTION 'rollback'; END IF;
END $$;
