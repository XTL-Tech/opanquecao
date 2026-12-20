\set ON_ERROR_STOP on
CREATE SCHEMA dp;
CREATE TABLE dp.orders(request_id uuid PRIMARY KEY,origin text,status text,fulfillment jsonb,created_at timestamptz,private_note text);
INSERT INTO dp.orders VALUES
 ('00000000-0000-4000-8000-000000000001','site','preparing','{"type":"delivery"}',now(),'private'),
 ('00000000-0000-4000-8000-000000000002','site','accepted','{"type":"pickup"}',now()-interval '25 hours','private'),
 ('00000000-0000-4000-8000-000000000003','manual','accepted','{"type":"table"}',now(),'private'),
 ('00000000-0000-4000-8000-000000000004','site','accepted','{"type":"unknown"}',now(),'private'),
 ('00000000-0000-4000-8000-000000000005','site','delivered','{"type":"table"}',now(),'private');
\ir sql/108_xtl_delivery_status.sql
DO $$ BEGIN
 IF has_table_privilege('xtl_delivery_access','dp.orders','SELECT') OR has_table_privilege('xtl_delivery_access','dp.orders','UPDATE') THEN RAISE EXCEPTION 'unexpected broad access'; END IF;
 IF EXISTS (SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) acl WHERE p.oid='xtl_delivery.status_for(uuid)'::regprocedure AND acl.grantee=0 AND acl.privilege_type='EXECUTE') THEN RAISE EXCEPTION 'public execution'; END IF;
END $$;
SET ROLE xtl_delivery_access;
DO $$ BEGIN
 IF xtl_delivery.status_for('00000000-0000-4000-8000-000000000001') IS DISTINCT FROM 'preparing' THEN RAISE EXCEPTION 'current delivery missing'; END IF;
 IF xtl_delivery.status_for('00000000-0000-4000-8000-000000000005') IS DISTINCT FROM 'delivered' THEN RAISE EXCEPTION 'table order missing'; END IF;
 IF xtl_delivery.status_for('00000000-0000-4000-8000-000000000002') IS NOT NULL OR xtl_delivery.status_for('00000000-0000-4000-8000-000000000003') IS NOT NULL OR xtl_delivery.status_for('00000000-0000-4000-8000-000000000004') IS NOT NULL OR xtl_delivery.status_for('00000000-0000-4000-8000-000000000006') IS NOT NULL THEN RAISE EXCEPTION 'unexpected tracking disclosure'; END IF;
END $$;
PREPARE public_status(uuid) AS
 SELECT status FROM xtl_delivery.status_for($1::uuid) AS t(status) WHERE status IS NOT NULL;
EXECUTE public_status('00000000-0000-4000-8000-000000000001');
DEALLOCATE public_status;
RESET ROLE;
