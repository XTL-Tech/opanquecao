\set ON_ERROR_STOP on
BEGIN;
INSERT INTO dp.staff(user_id,email,role) VALUES('visit-staff','visit@example.test','manager');
INSERT INTO dp.customer_accounts(subject,name,phone,cpf_hash,cpf_last2) VALUES('visit-account-a','Visitante A','51999999991',repeat('a',64),'11'),('visit-account-b','Visitante B','51999999992',repeat('b',64),'22');
INSERT INTO dp.customers(name,phone) VALUES('Contato antigo','51999999991');
DO $$
DECLARE tid uuid; cid uuid; oid uuid:=gen_random_uuid(); otherid uuid:=gen_random_uuid(); oldid uuid; 
BEGIN
 IF EXISTS(SELECT 1 FROM dp.club_open_tab(repeat('a',64),'11',3,'visit-staff',false)) THEN RAISE EXCEPTION 'missing consent accepted';END IF;
 IF EXISTS(SELECT 1 FROM dp.club_open_tab(repeat('a',64),'11',3,'missing-staff',true)) THEN RAISE EXCEPTION 'unknown staff accepted';END IF;
 SELECT tab_id INTO tid FROM dp.club_open_tab(repeat('a',64),'11',3,'visit-staff',true);
 IF tid IS NULL THEN RAISE EXCEPTION 'missing tab';END IF;
 SELECT customer_id INTO cid FROM dp.comandas WHERE id=tid;
 SELECT id INTO oldid FROM dp.customers WHERE phone='51999999991';
 IF cid=oldid OR EXISTS(SELECT 1 FROM dp.customers WHERE id=oldid AND account_subject IS NOT NULL) THEN RAISE EXCEPTION 'old phone contact claimed';END IF;
 IF (SELECT tab_id FROM dp.club_open_tab(repeat('a',64),'11',3,'visit-staff',true)) IS DISTINCT FROM tid THEN RAISE EXCEPTION 'duplicate tab';END IF;
 IF EXISTS(SELECT 1 FROM dp.club_open_tab(repeat('a',64),'11',4,'visit-staff',true)) THEN RAISE EXCEPTION 'second table accepted';END IF;
 BEGIN
 INSERT INTO dp.orders(request_id,ref_code,customer_id,origin,status,items,fulfillment,subtotal_cents,payload_sha256,account_subject,comanda_id) VALUES(otherid,'ABCD1234',cid,'manual','awaiting_acceptance','[{"category":"panquecas-doces","cents":2500,"quantity":1}]','{"type":"table","table":"3"}',2500,repeat('a',64),'visit-account-b',tid);
 RAISE EXCEPTION 'wrong account accepted' USING ERRCODE='XX001';
 EXCEPTION WHEN raise_exception THEN NULL;END;
 INSERT INTO dp.orders(request_id,ref_code,customer_id,origin,status,items,fulfillment,subtotal_cents,payload_sha256,account_subject,comanda_id) VALUES(oid,'ABCD1235',cid,'manual','awaiting_acceptance','[{"category":"panquecas-doces","cents":2500,"quantity":1}]','{"type":"table","table":"3"}',2500,repeat('a',64),'visit-account-a',tid);
 IF dp.club_close_tab(tid,'visit-staff') IS NOT NULL THEN RAISE EXCEPTION 'unpaid tab closed';END IF;
 BEGIN
 UPDATE dp.orders SET account_subject='visit-account-b' WHERE request_id=oid;
 RAISE EXCEPTION 'reassignment accepted' USING ERRCODE='XX001';
 EXCEPTION WHEN raise_exception THEN NULL;END;
 UPDATE dp.orders SET status='delivered',payment_status='paid',payment_method='cash' WHERE request_id=oid;
 IF EXISTS(SELECT 1 FROM dp.club_rank('visit-account-a',extract(year FROM now() AT TIME ZONE 'America/Sao_Paulo')::int) WHERE category='visits' AND own) THEN RAISE EXCEPTION 'open tab counted';END IF;
 IF dp.club_close_tab(tid,'visit-staff') IS DISTINCT FROM tid THEN RAISE EXCEPTION 'paid tab not closed';END IF;
 IF NOT EXISTS(SELECT 1 FROM dp.club_rank('visit-account-a',extract(year FROM now() AT TIME ZONE 'America/Sao_Paulo')::int) WHERE category='visits' AND own AND "position"=1) THEN RAISE EXCEPTION 'closed visit not counted';END IF;
 IF EXISTS(SELECT 1 FROM dp.club_rank('visit-account-b',extract(year FROM now() AT TIME ZONE 'America/Sao_Paulo')::int) WHERE own) THEN RAISE EXCEPTION 'wrong member attributed';END IF;
 IF has_function_privilege('public','dp.club_open_tab(text,text,integer,text,boolean)','EXECUTE') THEN RAISE EXCEPTION 'public open privilege';END IF;
END $$;
ROLLBACK;
\echo PASS presential account identity, confirmed staff, no phone matching, tab lock and eligible visit
