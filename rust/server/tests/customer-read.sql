\set ON_ERROR_STOP on
\ir ../../../neon/migrations/001_backoffice.sql
\ir ../../../neon/migrations/014_customer_accounts.sql
\ir ../../../neon/migrations/100_customer_cpf_delivery.sql
\ir ../../../neon/migrations/110_xtl_customer_read.sql
INSERT INTO dp.customer_accounts(subject,name,phone) VALUES ('subject-a','Test A','51999999999'),('subject-b','Test B','51988888888');
INSERT INTO dp.customers(id,name,phone) VALUES ('00000000-0000-4000-8000-000000000099','CI test','51977777777');
INSERT INTO dp.orders(request_id,ref_code,customer_id,items,fulfillment,subtotal_cents,payload_sha256,account_subject)
VALUES ('00000000-0000-4000-8000-000000000001','ABCD0001','00000000-0000-4000-8000-000000000099','[{}]','{"type":"pickup"}',1000,repeat('a',64),'subject-a'),
('00000000-0000-4000-8000-000000000002','ABCD0002','00000000-0000-4000-8000-000000000099','[{}]','{"type":"pickup"}',2000,repeat('b',64),'subject-b');
INSERT INTO dp.customer_addresses(owner_subject,label,data)
SELECT 'subject-a','Address '||n,'{}'::jsonb FROM generate_series(1,51) n;
INSERT INTO dp.customer_addresses(owner_subject,label,data) VALUES ('subject-b','Other address','{}');
DO $$ BEGIN
 IF has_table_privilege('xtl_customer_read_access','dp.customer_accounts','SELECT') OR has_table_privilege('xtl_customer_read_access','dp.orders','SELECT') OR has_table_privilege('xtl_customer_read_access','dp.customer_addresses','UPDATE') THEN RAISE EXCEPTION 'excess privileges'; END IF;
 IF EXISTS (SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.pronamespace='xtl_customer_read'::regnamespace AND a.grantee=0 AND a.privilege_type='EXECUTE') THEN RAISE EXCEPTION 'public execute'; END IF;
END $$;
SET ROLE xtl_customer_read_access;
DO $$ DECLARE page jsonb; second jsonb; BEGIN
 IF jsonb_array_length(xtl_customer_read.orders('subject-a'))<>1 OR xtl_customer_read.orders('subject-a')->0->>'ref_code'<>'ABCD0001' OR xtl_customer_read.orders('subject-b')->0->>'ref_code'<>'ABCD0002' OR xtl_customer_read.orders('unknown')<>'[]'::jsonb THEN RAISE EXCEPTION 'history scope'; END IF;
 page:=xtl_customer_read.addresses('subject-a',NULL);
 IF jsonb_array_length(page->'addresses')<>50 OR page->>'next' IS NULL OR page::text LIKE '%Other address%' THEN RAISE EXCEPTION 'address page'; END IF;
 second:=xtl_customer_read.addresses('subject-a',(page->>'next')::uuid);
 IF jsonb_array_length(second->'addresses')<>1 OR second->>'next' IS NOT NULL THEN RAISE EXCEPTION 'address cursor'; END IF;
END $$;
RESET ROLE;
