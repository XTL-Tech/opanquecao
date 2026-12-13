\set ON_ERROR_STOP on
BEGIN;
INSERT INTO dp.customer_accounts(subject,name,phone,cpf_hash,cpf_last2) VALUES('wallet-account-a','Conta A','51999999991',repeat('a',64),'11'),('wallet-account-b','Conta B','51999999992',repeat('b',64),'22'),('wallet-account-c','Conta C','51999999993',NULL,NULL);
INSERT INTO dp.customers(id,name,phone,account_subject) VALUES('11111111-1111-4111-8111-111111111111','Conta A',NULL,'wallet-account-a'),('22222222-2222-4222-8222-222222222222','Conta B',NULL,'wallet-account-b');
INSERT INTO dp.staff(user_id,email,role) VALUES('wallet-staff','wallet@example.test','manager');
INSERT INTO dp.orders(request_id,ref_code,customer_id,origin,status,telegram_state,items,fulfillment,subtotal_cents,delivery_fee_cents,payment_status,payment_method,settled_business_date,created_at,payload_sha256,account_subject)
SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,lpad(n::text,8,'0'),'11111111-1111-4111-8111-111111111111','site',CASE WHEN n=3 THEN 'cancelled' ELSE 'delivered' END,'sent','[{"category":"panquecas-doces","cents":999,"quantity":1}]','{"type":"pickup"}',999,NULL,CASE WHEN n=4 THEN 'pending' ELSE 'paid' END,'cash',(now() AT TIME ZONE 'America/Sao_Paulo')::date,CASE WHEN n=2 THEN now()-interval '2 days' ELSE now() END,repeat('a',64),CASE WHEN n=5 THEN NULL WHEN n=6 THEN 'wallet-account-b' ELSE 'wallet-account-a' END FROM generate_series(1,7) n;
INSERT INTO dp.pix_refund_requests(request_id,amount_cents,reason,state,requested_by) VALUES('00000000-0000-4000-8000-000000000007',100,'QA refund','requested','wallet-staff');
DO $$BEGIN
 IF dp.wallet_credit_order('00000000-0000-4000-8000-000000000001') IS NOT NULL THEN RAISE EXCEPTION 'disabled issuance'; END IF;
 IF dp.wallet_snapshot('wallet-account-a')->>'creditedCents'<>'0' THEN RAISE EXCEPTION 'initial wallet'; END IF;
END $$;
-- Test fixture only, rolled back. Production configuration remains off.
UPDATE dp.wallet_policy SET issuance_enabled=true,starts_at=now()-interval '1 minute' WHERE id='panquecoins';
DO $$DECLARE id1 bigint; id2 bigint; n integer;
BEGIN
 id1:=dp.wallet_credit_order('00000000-0000-4000-8000-000000000001');
 id2:=dp.wallet_credit_order('00000000-0000-4000-8000-000000000001');
 IF id1 IS NULL OR id1<>id2 THEN RAISE EXCEPTION 'idempotency';END IF;
 FOR n IN 2..7 LOOP
 IF dp.wallet_credit_order(('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid) IS NOT NULL THEN RAISE EXCEPTION 'ineligible credited %',n; END IF;
 END LOOP;
 IF (SELECT count(*) FROM dp.wallet_ledger)<>1 THEN RAISE EXCEPTION 'duplicate ledger';END IF;
 IF dp.wallet_snapshot('wallet-account-a')->>'creditedCents'<>'49' THEN RAISE EXCEPTION 'round down';END IF;
 IF dp.wallet_snapshot('wallet-account-b')->>'creditedCents'<>'0' THEN RAISE EXCEPTION 'isolation';END IF;
 IF dp.wallet_snapshot('wallet-account-c') IS NOT NULL OR dp.wallet_snapshot('anonymous') IS NOT NULL THEN RAISE EXCEPTION 'non member';END IF;
 IF dp.wallet_snapshot('wallet-account-a')->>'redeemEnabled'<>'false' OR dp.wallet_snapshot('wallet-account-a')->>'issuanceEnabled'<>'false' THEN RAISE EXCEPTION 'premature activation';END IF;
 BEGIN UPDATE dp.wallet_ledger SET delta_cents=50; RAISE EXCEPTION 'mutable' USING ERRCODE='XX001'; EXCEPTION WHEN raise_exception THEN NULL; END;
 BEGIN DELETE FROM dp.wallet_ledger; RAISE EXCEPTION 'deletable' USING ERRCODE='XX001'; EXCEPTION WHEN raise_exception THEN NULL; END;
 IF has_function_privilege('public','dp.wallet_credit_order(uuid)','EXECUTE') OR has_table_privilege('public','dp.wallet_ledger','SELECT') THEN RAISE EXCEPTION 'public access';END IF;
END $$;
ROLLBACK;
\echo PASS wallet: 5 percent, no retroactivity, no duplicate issuance, refund hold, immutable ledger, member isolation, disabled redemption
