-- Administrative order transitions only, existing lite/digital web flow.
-- Dedicated execute-only credential; preserve database guards/audit triggers.
CREATE SCHEMA IF NOT EXISTS xtl_panel_status;
REVOKE ALL ON SCHEMA xtl_panel_status FROM PUBLIC;
CREATE FUNCTION xtl_panel_status.transition(
 p_actor text,p_owner text,p_order text,p_next text,p_confirm boolean,p_status text,p_expected_fee integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE id uuid; existing dp.orders%ROWTYPE; delivery boolean; releasing boolean; prepaid boolean;
BEGIN
 PERFORM 1 FROM dp.staff WHERE user_id=p_actor AND active
   AND lower(email)=lower(p_owner) AND role IN ('admin','manager') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_order IS NULL OR p_order !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
   OR p_next IS NULL OR p_next NOT IN ('awaiting_acceptance','accepted','preparing','returned_to_attendant','completed','out_for_delivery','delivered','cancelled')
   OR p_confirm IS NULL OR (p_confirm AND (p_status IS NULL OR length(p_status)>32 OR
      (p_expected_fee IS NOT NULL AND p_expected_fee NOT BETWEEN 0 AND 10000)))
 THEN RETURN jsonb_build_object('status',400,'error','Dados de pedido inválidos.'); END IF;
 id=p_order::uuid;
 SELECT * INTO existing FROM dp.orders WHERE request_id=id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',404); END IF;
 IF p_confirm AND (existing.status IS DISTINCT FROM p_status OR existing.delivery_fee_cents IS DISTINCT FROM p_expected_fee)
 THEN RETURN jsonb_build_object('status',409); END IF;
 delivery:=existing.fulfillment->>'type'='delivery';
 releasing:=p_next IN ('preparing','completed','out_for_delivery','delivered');
 -- Paired with delivery-areas.json by a CI assertion. No caller-supplied bypass.
 prepaid:=delivery AND existing.fulfillment->>'city' IN ('Parobé','Sapiranga');
 IF delivery AND p_next='delivered' AND existing.status<>'out_for_delivery'
 THEN RETURN jsonb_build_object('status',400,'error','Registre a saída com o motoboy antes de entregar.'); END IF;
 IF prepaid AND releasing AND (existing.payment_status IS DISTINCT FROM 'paid' OR existing.payment_method IS DISTINCT FROM 'pix')
 THEN RETURN jsonb_build_object('status',400,'error','Confirme o Pix recebido antes de iniciar o preparo.'); END IF;
 IF NOT (CASE existing.status
  WHEN 'pending_customer' THEN p_next IN ('awaiting_acceptance','cancelled')
  WHEN 'awaiting_acceptance' THEN p_next IN ('accepted','cancelled')
  WHEN 'accepted' THEN p_next IN ('preparing','completed','returned_to_attendant','cancelled')
  WHEN 'preparing' THEN p_next IN ('completed','returned_to_attendant','cancelled')
  WHEN 'returned_to_attendant' THEN p_next IN ('awaiting_acceptance','cancelled')
  WHEN 'completed' THEN p_next IN ('out_for_delivery','delivered','cancelled')
  WHEN 'out_for_delivery' THEN p_next IN ('delivered','cancelled')
  ELSE false END)
 THEN RETURN jsonb_build_object('status',400,'error','Transição de pedido inválida. Atualize a tela.'); END IF;
 IF delivery AND (releasing OR p_next='accepted') AND existing.delivery_fee_cents IS NULL
 THEN RETURN jsonb_build_object('status',400,'error','Confirme o frete antes de prosseguir.'); END IF;
 IF p_next='cancelled' AND existing.payment_status IS DISTINCT FROM 'pending'
 THEN RETURN jsonb_build_object('status',400,'error','Pedido já pago. Não é permitido cancelar sem procedimento de estorno.'); END IF;
 UPDATE dp.orders SET status=p_next,updated_by=p_actor,updated_at=now(),
  accepted_at=CASE WHEN p_next='accepted' THEN now() ELSE existing.accepted_at END,
  delivered_at=CASE WHEN p_next='delivered' THEN now() ELSE existing.delivered_at END
 WHERE request_id=id AND status=existing.status AND delivery_fee_cents IS NOT DISTINCT FROM existing.delivery_fee_cents
   AND payment_status=existing.payment_status AND payment_method IS NOT DISTINCT FROM existing.payment_method
 RETURNING * INTO existing;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN jsonb_build_object('status',200,'order',jsonb_build_object(
  'request_id',existing.request_id,'ref_code',existing.ref_code,'status',existing.status,
  'payment_status',existing.payment_status,'delivery_fee_cents',existing.delivery_fee_cents));
END;
$$;
REVOKE ALL ON FUNCTION xtl_panel_status.transition(text,text,text,text,boolean,text,integer) FROM PUBLIC;
