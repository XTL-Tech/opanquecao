\set ON_ERROR_STOP on
BEGIN;
INSERT INTO dp.staff(user_id,email,role) VALUES('qa-staff','qa@example.test','manager');
INSERT INTO dp.customer_accounts(subject,name,phone,cpf_hash,cpf_last2) VALUES
 ('qa-account-a','Conta A','51999999991',repeat('a',64),'11'),
 ('qa-account-b','Conta B','51999999992',repeat('b',64),'22'),
 ('qa-account-c','Conta C','51999999993',repeat('c',64),'33'),
 ('qa-account-d','Conta D','51999999994',NULL,NULL);
INSERT INTO dp.customers(id,name,phone,account_subject) VALUES
 ('11111111-1111-4111-8111-111111111111','Conta A','51999999991','qa-account-a'),
 ('22222222-2222-4222-8222-222222222222','Conta B','51999999992','qa-account-b'),
 ('33333333-3333-4333-8333-333333333333','Conta C','51999999993','qa-account-c');
INSERT INTO dp.club_profiles(subject,avatar_id,public_alias,ranking_visible) VALUES
 ('qa-account-a',1,'Panque AAAAAAAAAA',false),
 ('qa-account-b',34,'Panque BBBBBBBBBB',true),
 ('qa-account-c',25,'Panque CCCCCCCCCC',false);
INSERT INTO dp.orders(request_id,ref_code,customer_id,origin,status,telegram_state,items,fulfillment,subtotal_cents,delivery_fee_cents,payment_method,payment_status,settled_business_date,payload_sha256,account_subject)
SELECT gen_random_uuid(),lpad(n::text,8,'0'),CASE WHEN n IN(2,4,5) THEN '22222222-2222-4222-8222-222222222222'::uuid WHEN n=3 THEN '33333333-3333-4333-8333-333333333333'::uuid ELSE '11111111-1111-4111-8111-111111111111'::uuid END,
 'site',CASE WHEN n=4 THEN 'cancelled' ELSE 'delivered' END,'sent',
 jsonb_build_array(jsonb_build_object('category','panquecas-doces','cents',CASE WHEN n=1 THEN 5000 WHEN n=2 THEN 3000 WHEN n=3 THEN 6000 ELSE 99999 END,'quantity',1)),
 '{"type":"pickup"}'::jsonb,CASE WHEN n=1 THEN 5000 WHEN n=2 THEN 3000 WHEN n=3 THEN 6000 ELSE 99999 END,0,'pix','paid',
 CASE WHEN n=6 THEN '2025-12-31'::date ELSE '2026-01-02'::date END,repeat('a',64),
 CASE WHEN n IN(2,4,5) THEN 'qa-account-b' WHEN n=3 THEN 'qa-account-c' WHEN n=7 THEN 'qa-account-b' WHEN n=8 THEN NULL ELSE 'qa-account-a' END
FROM generate_series(1,8) n;
INSERT INTO dp.pix_refund_requests(request_id,amount_cents,reason,state,requested_by,approved_by)
SELECT request_id,100,'Teste de exclusão','approved','qa-staff','qa-staff' FROM dp.orders WHERE ref_code='00000005';
DO $$
BEGIN
 IF (SELECT "position" FROM dp.club_rank('qa-account-a',2026) WHERE own AND category='pancake') IS DISTINCT FROM 2::bigint THEN RAISE EXCEPTION 'own ranking wrong';END IF;
 IF (SELECT "position" FROM dp.club_rank('qa-account-a',2026) WHERE alias='Panque BBBBBBBBBB' AND category='pancake') IS DISTINCT FROM 3::bigint THEN RAISE EXCEPTION 'refund, cancelled or conflicting account counted';END IF;
 IF EXISTS(SELECT 1 FROM dp.club_rank('qa-account-a',2026) WHERE alias='Panque CCCCCCCCCC') THEN RAISE EXCEPTION 'private alias exposed';END IF;
 IF EXISTS(SELECT 1 FROM dp.club_rank('qa-account-d',2026)) THEN RAISE EXCEPTION 'no CPF access';END IF;
 IF EXISTS(SELECT 1 FROM dp.club_rank('qa-account-a',2027)) THEN RAISE EXCEPTION 'new season not empty';END IF;
 IF EXISTS(SELECT 1 FROM dp.club_rank('qa-account-a',2025)) THEN RAISE EXCEPTION 'out of range season';END IF;
 IF has_table_privilege('public','dp.club_profiles','SELECT') OR has_function_privilege('public','dp.club_rank(text,integer)','EXECUTE') THEN RAISE EXCEPTION 'public grants';END IF;
END $$;
UPDATE dp.club_profiles SET ranking_visible=false WHERE subject='qa-account-b';
DO $$BEGIN IF EXISTS(SELECT 1 FROM dp.club_rank('qa-account-a',2026) WHERE alias='Panque BBBBBBBBBB') THEN RAISE EXCEPTION 'revocation failed';END IF;END$$;
ROLLBACK;
\echo PASS disposable PostgreSQL: account-linked annual rankings, consent, refund exclusion, annual separation
