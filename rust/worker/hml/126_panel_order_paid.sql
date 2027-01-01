-- Register payment already received. Never create charges, refunds or Pix.
CREATE SCHEMA IF NOT EXISTS xtl_panel_paid;
REVOKE ALL ON SCHEMA xtl_panel_paid FROM PUBLIC;
CREATE FUNCTION xtl_panel_paid.register_received(
 p_actor text,p_owner text,p_order text,p_method text,p_received boolean,
 p_confirm boolean,p_status text,p_expected_fee integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE id uuid; existing dp.orders%ROWTYPE;
BEGIN
 PERFORM 1 FROM dp.staff WHERE user_id=p_actor AND active
   AND lower(email)=lower(p_owner) AND role IN ('admin','manager') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_order IS NULL OR p_order !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
   OR p_method IS NULL OR p_method NOT IN ('cash','pix','credit','debit','other')
   OR p_received IS DISTINCT FROM true OR p_confirm IS NULL
   OR (p_confirm AND (p_status IS NULL OR length(p_status)>32 OR
        (p_expected_fee IS NOT NULL AND p_expected_fee NOT BETWEEN 0 AND 10000)))
 THEN RETURN jsonb_build_object('status',400,'error','Confirme que o pagamento foi realmente recebido.'); END IF;
 id=p_order::uuid;
 SELECT * INTO existing FROM dp.orders WHERE request_id=id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',404); END IF;
 IF p_confirm AND (existing.status IS DISTINCT FROM p_status OR existing.delivery_fee_cents IS DISTINCT FROM p_expected_fee)
 THEN RETURN jsonb_build_object('status',409); END IF;
 IF existing.status NOT IN ('accepted','preparing','completed','out_for_delivery','delivered')
   OR existing.payment_status IS DISTINCT FROM 'pending'
 THEN RETURN jsonb_build_object('status',400,'error','Pagamento só pode ser confirmado em pedido aceito e ainda não pago.'); END IF;
 IF existing.fulfillment->>'type'='delivery' AND existing.fulfillment->>'city' IN ('Parobé','Sapiranga') AND p_method<>'pix'
 THEN RETURN jsonb_build_object('status',400,'error','Esta localidade exige pagamento antecipado via Pix.'); END IF;
 IF existing.fulfillment->>'type'='delivery' AND existing.delivery_fee_cents IS NULL
 THEN RETURN jsonb_build_object('status',400,'error','Defina a taxa de entrega antes de registrar o pagamento.'); END IF;
 -- Existing guard sets settlement date if delivered (and rejects a closed cash day).
 -- Existing audit trigger records the actor and payment change in the same transaction.
 UPDATE dp.orders SET payment_status='paid',payment_method=p_method,paid_at=now(),updated_by=p_actor,updated_at=now()
 WHERE request_id=id AND status=existing.status AND payment_status='pending'
   AND delivery_fee_cents IS NOT DISTINCT FROM existing.delivery_fee_cents
 RETURNING * INTO existing;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN jsonb_build_object('status',200,'order',jsonb_build_object(
  'request_id',existing.request_id,'ref_code',existing.ref_code,'status',existing.status,
  'payment_status',existing.payment_status,'payment_method',existing.payment_method,
  'delivery_fee_cents',existing.delivery_fee_cents));
END;
$$;
REVOKE ALL ON FUNCTION xtl_panel_paid.register_received(text,text,text,text,boolean,boolean,text,integer) FROM PUBLIC;
