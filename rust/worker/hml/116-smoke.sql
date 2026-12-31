DO $xtl$
DECLARE cust uuid; item_id uuid:=gen_random_uuid(); claimed uuid;
BEGIN
 IF current_database()<>'panquecao_worker_hml' OR current_user<>'opq_hml_owner'
 OR EXISTS(SELECT 1 FROM dp.orders) OR EXISTS(SELECT 1 FROM dp.xtl_order_outbox)
 OR EXISTS(SELECT 1 FROM dp.store_operations WHERE accepting_orders)
 THEN RAISE EXCEPTION 'Unexpected HML state'; END IF;
 BEGIN
  INSERT INTO dp.customers(name,phone) VALUES ('Teste XTL',NULL) RETURNING id INTO cust;
  INSERT INTO dp.orders(request_id,ref_code,customer_id,origin,status,items,fulfillment,subtotal_cents,payload_sha256)
    VALUES(item_id,upper(left(item_id::text,8)),cust,'site','awaiting_acceptance','[{"product":"Suco","quantity":1,"cents":1050}]','{"type":"pickup"}',1050,repeat('a',64));
  INSERT INTO dp.xtl_order_outbox(request_id,event_type) VALUES(item_id,'order_registered');
  SELECT request_id INTO claimed FROM xtl_notify.claim_order();
  IF claimed IS DISTINCT FROM item_id OR EXISTS(SELECT 1 FROM xtl_notify.claim_order()) THEN RAISE EXCEPTION 'Duplicate or missing claim'; END IF;
  IF NOT xtl_notify.finish_order(item_id,'uncertain') THEN RAISE EXCEPTION 'Missing state'; END IF;
  IF EXISTS(SELECT 1 FROM xtl_notify.claim_order()) THEN RAISE EXCEPTION 'Unexpected retry'; END IF;
  UPDATE dp.orders SET status='accepted',accepted_at=now() WHERE request_id=item_id;
  UPDATE dp.orders SET status='completed' WHERE request_id=item_id;
  UPDATE dp.orders SET status='delivered',delivered_at=now() WHERE request_id=item_id;
  IF (SELECT count(*) FROM dp.after_sales WHERE request_id=item_id)<>1 OR EXISTS(SELECT 1 FROM dp.cashback_credits) THEN RAISE EXCEPTION 'Unexpected after sales state'; END IF;
  RAISE EXCEPTION USING ERRCODE='Z9012',MESSAGE='Rollback synthetic scenario';
 EXCEPTION WHEN SQLSTATE 'Z9012' THEN NULL;
 END;
 IF EXISTS(SELECT 1 FROM dp.orders) OR EXISTS(SELECT 1 FROM dp.xtl_order_outbox) OR EXISTS(SELECT 1 FROM dp.customers WHERE id=cust)
 THEN RAISE EXCEPTION 'Rollback failed'; END IF;
END $xtl$;
