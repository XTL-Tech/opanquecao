-- Isolated proposal: bind callbacks to a verified message receipt, not just a UUID.
BEGIN;
CREATE TABLE dp.xtl_order_telegram_receipts (
 request_id uuid PRIMARY KEY REFERENCES dp.orders(request_id),
 chat_id bigint NOT NULL CHECK(chat_id BETWEEN -9007199254740991 AND -1),
 message_id bigint NOT NULL CHECK(message_id BETWEEN 1 AND 9007199254740991),
 confirmed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(chat_id,message_id)
);
REVOKE ALL ON dp.xtl_order_telegram_receipts FROM PUBLIC;
CREATE FUNCTION xtl_notify.finish_order_confirmed(p_id uuid,p_chat bigint,p_message bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_chat IS NULL OR p_message IS NULL OR p_chat NOT BETWEEN -9007199254740991 AND -1
   OR p_message NOT BETWEEN 1 AND 9007199254740991 THEN RETURN false; END IF;
 IF NOT xtl_notify.finish_order(p_id,'sent') THEN RETURN false; END IF;
 INSERT INTO dp.xtl_order_telegram_receipts(request_id,chat_id,message_id) VALUES(p_id,p_chat,p_message);
 RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION xtl_notify.finish_order_confirmed(uuid,bigint,bigint) FROM PUBLIC;
CREATE SCHEMA xtl_telegram;
REVOKE ALL ON SCHEMA xtl_telegram FROM PUBLIC;
CREATE FUNCTION xtl_telegram.order_projection(o dp.orders) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object('request_id',o.request_id,'ref_code',o.ref_code,'status',o.status,
   'payment_status',o.payment_status,'payment_method',o.payment_method,'subtotal_cents',o.subtotal_cents,
   'delivery_fee_cents',o.delivery_fee_cents,'fulfillment_type',o.fulfillment->>'type',
   'prepaid',o.fulfillment->>'type'='delivery' AND o.fulfillment->>'city' IN ('Parobé','Sapiranga'));
$$;
-- Only a credential for the webhook may call this function. Its caller checks
-- the Telegram secret, configured group, non-bot sender and callback shape.
CREATE FUNCTION xtl_telegram.order_action(p_order uuid,p_chat bigint,p_message bigint,p_sender bigint,p_action text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE existing dp.orders%ROWTYPE; actor text; delivery boolean; prepaid boolean; next_state text; method text;
BEGIN
 IF p_order IS NULL OR p_chat IS NULL OR p_message IS NULL OR p_sender IS NULL OR p_action IS NULL
    OR p_chat NOT BETWEEN -9007199254740991 AND -1 OR p_message NOT BETWEEN 1 AND 9007199254740991
    OR p_sender NOT BETWEEN 1 AND 9007199254740991 OR p_action NOT IN
    ('accept','reject','prepare','ready','dispatch','finish','deliver','pix_confirm','pay_cash','pay_pix','pay_credit','pay_debit','pay_other','refresh')
 THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT o.* INTO existing FROM dp.orders o JOIN dp.xtl_order_telegram_receipts r USING(request_id)
 WHERE o.request_id=p_order AND r.chat_id=p_chat AND r.message_id=p_message AND o.origin='site' AND o.telegram_state='sent'
 FOR UPDATE OF o;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 actor:='telegram:'||p_sender::text;
 delivery:=existing.fulfillment->>'type'='delivery';
 prepaid:=delivery AND existing.fulfillment->>'city' IN ('Parobé','Sapiranga');
 IF p_action='refresh' THEN RETURN jsonb_build_object('status',200,'applied',false,'order',xtl_telegram.order_projection(existing)); END IF;
 IF p_action='accept' AND existing.status IN ('pending_customer','awaiting_acceptance') AND (NOT delivery OR existing.delivery_fee_cents IS NOT NULL) THEN next_state:='accepted';
 ELSIF p_action='reject' AND existing.status IN ('pending_customer','awaiting_acceptance') AND existing.payment_status='pending' THEN next_state:='cancelled';
 ELSIF p_action IN ('prepare','ready','dispatch','finish','deliver') AND (NOT delivery OR existing.delivery_fee_cents IS NOT NULL)
    AND (NOT prepaid OR (existing.payment_status='paid' AND existing.payment_method='pix')) THEN
    next_state:=CASE
      WHEN p_action='prepare' AND existing.status='accepted' THEN 'preparing'
      WHEN p_action='ready' AND existing.status IN ('accepted','preparing') THEN 'completed'
      WHEN p_action='dispatch' AND existing.status='completed' AND delivery THEN 'out_for_delivery'
      WHEN p_action='finish' AND existing.status='completed' AND NOT delivery THEN 'delivered'
      WHEN p_action='deliver' AND existing.status='out_for_delivery' AND delivery THEN 'delivered' END;
 ELSIF p_action='pix_confirm' AND existing.status='accepted' AND prepaid
      AND existing.payment_status='pending' AND existing.delivery_fee_cents IS NOT NULL THEN method:='pix';
 ELSIF p_action IN ('pay_cash','pay_pix','pay_credit','pay_debit','pay_other') AND existing.payment_status='pending'
      AND existing.status IN ('accepted','preparing','completed','out_for_delivery','delivered')
      AND (NOT delivery OR existing.delivery_fee_cents IS NOT NULL)
      AND (NOT prepaid OR p_action='pay_pix') THEN method:=substr(p_action,5);
 END IF;
 IF next_state IS NOT NULL THEN
  UPDATE dp.orders SET status=next_state,updated_by=actor,
     accepted_at=CASE WHEN next_state='accepted' THEN clock_timestamp() ELSE existing.accepted_at END,
     dispatched_at=CASE WHEN next_state='out_for_delivery' THEN clock_timestamp() ELSE existing.dispatched_at END,
     delivered_at=CASE WHEN next_state='delivered' THEN clock_timestamp() ELSE existing.delivered_at END
   WHERE request_id=p_order RETURNING * INTO existing;
 ELSIF method IS NOT NULL THEN
  UPDATE dp.orders SET payment_status='paid',payment_method=method,paid_at=clock_timestamp(),updated_by=actor
   WHERE request_id=p_order RETURNING * INTO existing;
 ELSE
  RETURN jsonb_build_object('status',409,'applied',false,'order',xtl_telegram.order_projection(existing));
 END IF;
 RETURN jsonb_build_object('status',200,'applied',true,'order',xtl_telegram.order_projection(existing));
END;
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA xtl_telegram FROM PUBLIC;
COMMIT;
