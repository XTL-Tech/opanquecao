\set ON_ERROR_STOP on
BEGIN;
INSERT INTO dp.staff(user_id,email,role) VALUES('reserve-staff','reserve@example.test','manager');
INSERT INTO dp.customer_accounts(subject,name,phone,cpf_hash,cpf_last2) VALUES('reserve-a','Conta A','51999999991',repeat('a',64),'11'),('reserve-b','Conta B','51999999992',repeat('b',64),'22');
INSERT INTO dp.customers(id,name,account_subject) VALUES('11111111-1111-4111-8111-111111111111','Conta A','reserve-a');
INSERT INTO dp.orders(request_id,ref_code,customer_id,status,items,fulfillment,subtotal_cents,payment_status,payment_method,settled_business_date,payload_sha256,account_subject)
SELECT ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,lpad(n::text,8,'0'),'11111111-1111-4111-8111-111111111111',CASE WHEN n=1 THEN 'delivered' ELSE 'accepted' END,'[{"category":"panquecas-doces","cents":10000,"quantity":1}]','{"type":"pickup"}',10000,CASE WHEN n=1 THEN 'paid' ELSE 'pending' END,CASE WHEN n=1 THEN 'pix' ELSE NULL END,CASE WHEN n=1 THEN (now() AT TIME ZONE 'America/Sao_Paulo')::date ELSE NULL END,repeat('a',64),'reserve-a' FROM generate_series(1,5) n;
DO $$DECLARE src uuid:='00000000-0000-4000-8000-000000000001'; o2 uuid:='00000000-0000-4000-8000-000000000002'; o3 uuid:='00000000-0000-4000-8000-000000000003'; o4 uuid:='00000000-0000-4000-8000-000000000004'; o5 uuid:='00000000-0000-4000-8000-000000000005'; r2 uuid:=gen_random_uuid(); r3 uuid:=gen_random_uuid(); r4 uuid:=gen_random_uuid(); r5 uuid:=gen_random_uuid(); v record;
BEGIN
 IF dp.wallet_reserve('reserve-a',o2,r2,300) IS NOT NULL THEN RAISE EXCEPTION 'disabled';END IF;
 UPDATE dp.wallet_policy SET issuance_enabled=true,starts_at=now()-interval '1 minute' WHERE id='panquecoins';
 IF dp.wallet_credit_order(src) IS NULL THEN RAISE EXCEPTION 'source credit';END IF;
 IF dp.wallet_reserve('reserve-a',o2,r2,300) IS NOT NULL THEN RAISE EXCEPTION 'redemption disabled';END IF;
 UPDATE dp.wallet_policy SET redemption_enabled=true WHERE id='panquecoins';
 IF dp.wallet_reserve('reserve-b',o2,r2,300) IS NOT NULL THEN RAISE EXCEPTION 'foreign reserve';END IF;
 IF dp.wallet_reserve('reserve-a',o2,r2,300) IS DISTINCT FROM r2 OR dp.wallet_reserve('reserve-a',o2,r2,300) IS DISTINCT FROM r2 THEN RAISE EXCEPTION 'reserve retry';END IF;
 IF dp.wallet_reserve('reserve-a',o3,r3,201) IS NOT NULL THEN RAISE EXCEPTION 'overspend';END IF;
 IF dp.wallet_capture('reserve-a',r2) THEN RAISE EXCEPTION 'unpaid capture';END IF;
 IF NOT dp.wallet_release('reserve-a',r2) OR NOT dp.wallet_release('reserve-a',r2) OR dp.wallet_capture('reserve-a',r2) THEN RAISE EXCEPTION 'release terminal';END IF;
 IF dp.wallet_reserve('reserve-a',o3,r3,400) IS DISTINCT FROM r3 THEN RAISE EXCEPTION 'release did not restore hold';END IF;
 UPDATE dp.orders SET status='delivered',payment_status='paid',payment_method='cash' WHERE request_id=o3;
 IF dp.wallet_credit_order(o3) IS NOT NULL THEN RAISE EXCEPTION 'credit on redemption';END IF;
 IF NOT dp.wallet_capture('reserve-a',r3) OR NOT dp.wallet_capture('reserve-a',r3) OR dp.wallet_release('reserve-a',r3) THEN RAISE EXCEPTION 'capture terminal';END IF;
 SELECT * INTO v FROM dp.wallet_totals('reserve-a');
 IF v.net<>100 OR v.available<>100 OR v.debits<>400 THEN RAISE EXCEPTION 'wrong capture balance';END IF;
 -- Explicit expired fixture; immutable table permits inserts only by trusted SQL owner.
 INSERT INTO dp.wallet_reservations(id,subject,order_id,amount_cents,created_at,expires_at) VALUES(r4,'reserve-a',o4,100,now()-interval '30 minutes',now()-interval '15 minutes');
 UPDATE dp.orders SET status='delivered',payment_status='paid',payment_method='cash' WHERE request_id=o4;
 IF dp.wallet_capture('reserve-a',r4) THEN RAISE EXCEPTION 'expired capture';END IF;
 IF (SELECT available FROM dp.wallet_totals('reserve-a'))<>100 THEN RAISE EXCEPTION 'expired hold retained';END IF;
 INSERT INTO dp.pix_refund_requests(request_id,amount_cents,reason,state,requested_by,approved_by,provider_ref,confirmed_at) VALUES(src,1000,'QA partial','confirmed','reserve-staff','reserve-staff','qa-partial',now());
 IF dp.wallet_reverse_full(src) OR (SELECT available FROM dp.wallet_totals('reserve-a'))<>0 OR dp.wallet_reserve('reserve-a',o5,r5,1) IS NOT NULL THEN RAISE EXCEPTION 'partial refund must freeze';END IF;
 INSERT INTO dp.pix_refund_requests(request_id,amount_cents,reason,state,requested_by,approved_by,provider_ref,confirmed_at) VALUES(src,9000,'QA remainder','confirmed','reserve-staff','reserve-staff','qa-rest',now());
 IF NOT dp.wallet_reverse_full(src) OR NOT dp.wallet_reverse_full(src) THEN RAISE EXCEPTION 'full reversal idempotency';END IF;
 SELECT * INTO v FROM dp.wallet_totals('reserve-a');
 IF v.net<>-400 OR v.available<>0 OR v.reversals<>500 THEN RAISE EXCEPTION 'negative net must not become spendable';END IF;
 IF dp.wallet_snapshot('reserve-a')->>'balanceCents'<>'0' OR dp.wallet_snapshot('reserve-a')->>'debitedCents'<>'400' OR dp.wallet_snapshot('reserve-a')->>'reversedCents'<>'500' OR dp.wallet_snapshot('reserve-a')->>'adjustmentPending'<>'true' THEN RAISE EXCEPTION 'incorrect private snapshot';END IF;
 IF jsonb_array_length(dp.wallet_snapshot('reserve-a')->'entries')<>3 THEN RAISE EXCEPTION 'incomplete statement';END IF;
 IF jsonb_array_length(dp.wallet_snapshot('reserve-b')->'entries')<>0 THEN RAISE EXCEPTION 'cross-account statement';END IF;
 IF (SELECT net FROM dp.wallet_totals('reserve-b'))<>0 OR dp.wallet_release('reserve-b',r3) THEN RAISE EXCEPTION 'isolation';END IF;
 IF has_function_privilege('public','dp.wallet_reserve(text,uuid,uuid,integer)','EXECUTE') THEN RAISE EXCEPTION 'public grant';END IF;
 BEGIN UPDATE dp.wallet_reservation_events SET kind='release' WHERE reservation_id=r3; RAISE EXCEPTION 'mutated' USING ERRCODE='XX001'; EXCEPTION WHEN raise_exception THEN NULL; END;
END $$;
ROLLBACK;
\echo PASS wallet reservations: idempotent reserve/capture/release, expiry, full reversal, partial refund freeze, no overspend
