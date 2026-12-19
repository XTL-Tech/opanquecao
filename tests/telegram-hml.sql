-- Executar apenas na homologação isolada, após a migração 133.
-- A exceção interna desfaz todas as linhas fictícias, inclusive eventos e pós-venda.
DO $$
DECLARE
 oid_test uuid := gen_random_uuid();
 cid_test uuid := gen_random_uuid();
 staff_test text := 'hml-'||oid_test;
 bot_test bigint := -(floor(random()*10000000000)::bigint+1);
 area_test text := 'hml-'||oid_test;
BEGIN
 BEGIN
  INSERT INTO dp.staff(user_id,email,role) VALUES
   (staff_test,staff_test||'@example.invalid','manager'),
   (staff_test||'-k',staff_test||'-k@example.invalid','kitchen'),
   (staff_test||'-c',staff_test||'-c@example.invalid','courier');
  INSERT INTO dp.customers(id,name,phone) VALUES(cid_test,'Teste de homologação','51900000000');
  INSERT INTO dp.orders(request_id,ref_code,customer_id,origin,status,telegram_state,items,fulfillment,
    subtotal_cents,payload_sha256,contact_name,contact_phone,updated_by)
   VALUES(oid_test,upper(left(oid_test::text,8)),cid_test,'manual','awaiting_acceptance','not_applicable',
    '[{"quantity":1,"product":"Teste","cents":1000}]','{"type":"delivery","city":"Parobé"}',
    1000,repeat('0',64),'Teste fictício','51900000000',staff_test);
  UPDATE dp.orders SET status='accepted' WHERE request_id=oid_test AND delivery_fee_cents IS NOT NULL;
  IF FOUND THEN RAISE EXCEPTION 'Aceite sem frete'; END IF;
  UPDATE dp.orders SET delivery_fee_cents=3500 WHERE request_id=oid_test AND delivery_fee_cents IS NULL;
  UPDATE dp.orders SET status='accepted',accepted_at=now() WHERE request_id=oid_test AND status='awaiting_acceptance';
  UPDATE dp.orders SET status='preparing',updated_by=staff_test||'-k'
   WHERE request_id=oid_test AND status='accepted' AND delivery_fee_cents IS NOT NULL
   AND (NOT (fulfillment->>'city'=ANY(ARRAY['Parobé','Sapiranga'])) OR (payment_status='paid' AND payment_method='pix'));
  IF FOUND THEN RAISE EXCEPTION 'Preparo sem Pix'; END IF;
  UPDATE dp.orders SET payment_method='pix',payment_status='paid',paid_at=now() WHERE request_id=oid_test AND payment_status='pending';
  UPDATE dp.orders SET status='preparing',updated_by=staff_test||'-k' WHERE request_id=oid_test AND status='accepted'
   AND payment_status='paid' AND payment_method='pix';
  UPDATE dp.orders SET status='completed' WHERE request_id=oid_test AND status='preparing';
  UPDATE dp.orders SET status='out_for_delivery',courier_id=staff_test||'-c',dispatched_at=now(),updated_by=staff_test||'-c'
   WHERE request_id=oid_test AND status='completed' AND courier_id IS NULL;
  UPDATE dp.orders SET status='delivered',delivered_at=now() WHERE request_id=oid_test AND status='out_for_delivery' AND courier_id=staff_test;
  IF FOUND THEN RAISE EXCEPTION 'Baixa por outro operador'; END IF;
  UPDATE dp.orders SET status='delivered',delivered_at=now() WHERE request_id=oid_test AND status='out_for_delivery' AND courier_id=staff_test||'-c';
  IF NOT FOUND OR NOT EXISTS(SELECT FROM dp.after_sales WHERE request_id=oid_test AND state='pending')
   OR NOT EXISTS(SELECT FROM dp.order_events WHERE request_id=oid_test AND actor_id=staff_test||'-c' AND next_status='delivered')
   OR NOT EXISTS(SELECT FROM dp.reporting_orders WHERE request_id=oid_test AND payment_method='pix')
   THEN RAISE EXCEPTION 'Verifique entrega, pós-venda, caixa e auditoria'; END IF;
  INSERT INTO dp.telegram_updates(bot_id,update_id) VALUES(bot_test,1);
  INSERT INTO dp.telegram_updates(bot_id,update_id) VALUES(bot_test,1)
   ON CONFLICT(bot_id,update_id) DO UPDATE SET received_at=now()
   WHERE dp.telegram_updates.received_at<now()-interval '48 hours';
  IF FOUND THEN RAISE EXCEPTION 'Reenvio aceito'; END IF;
  INSERT INTO dp.telegram_boards(area,chat_id,bot_id,message_id,actor) VALUES(area_test,-1,bot_test,1,staff_test);
  UPDATE dp.telegram_boards SET lease=gen_random_uuid(),lease_until=now()+interval '25 seconds',
   retry_at=now()+make_interval(secs=>least(3600,30*power(2,least(7,failures)))) WHERE area=area_test;
  UPDATE dp.telegram_boards SET digest='outro' WHERE area=area_test AND (lease_until IS NULL OR lease_until<now());
  IF FOUND THEN RAISE EXCEPTION 'Painel sem exclusão mútua'; END IF;
  INSERT INTO dp.telegram_reminders(business_day,area,slot,state,retry_at) VALUES(current_date,area_test,'00','uncertain',now());
  INSERT INTO dp.telegram_reminders AS r(business_day,area,slot) VALUES(current_date,area_test,'00')
   ON CONFLICT(business_day,area,slot) DO UPDATE SET state='claimed',attempts=r.attempts+1
   WHERE r.state='retry' AND r.attempts<3 AND r.retry_at<=now();
  IF FOUND THEN RAISE EXCEPTION 'Reenvio ambíguo'; END IF;
  RAISE SQLSTATE 'P0999';
 EXCEPTION WHEN SQLSTATE 'P0999' THEN NULL;
 END;
 IF EXISTS(SELECT FROM dp.orders WHERE request_id=oid_test) OR EXISTS(SELECT FROM dp.staff WHERE user_id=staff_test)
   OR EXISTS(SELECT FROM dp.telegram_boards WHERE area=area_test)
   THEN RAISE EXCEPTION 'Falha na reversão do cenário'; END IF;
END $$;
