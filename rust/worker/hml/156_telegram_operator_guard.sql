-- Paired active staff only; preserve role and first-write fee policy.
BEGIN;
CREATE OR REPLACE FUNCTION xtl_telegram.order_action(p_order uuid,p_chat bigint,p_message bigint,p_sender bigint,p_action text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE existing dp.orders%ROWTYPE; actor text; delivery boolean; prepaid boolean; next_state text; method text;
BEGIN
 IF p_order IS NULL OR p_chat IS NULL OR p_message IS NULL OR p_sender IS NULL OR p_action IS NULL
    OR p_chat NOT BETWEEN -9007199254740991 AND -1 OR p_message NOT BETWEEN 1 AND 9007199254740991
    OR p_sender NOT BETWEEN 1 AND 9007199254740991 OR p_action NOT IN
    ('accept','reject','prepare','ready','dispatch','finish','deliver','pix_confirm','pay_cash','pay_pix','pay_credit','pay_debit','pay_other','refresh')
 THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT s.user_id INTO actor FROM dp.staff s JOIN dp.telegram_operator_links l ON l.staff_id=s.user_id
 WHERE l.telegram_user_id=p_sender::text AND s.active AND s.user_id NOT LIKE 'service:%'
 AND s.role IN ('admin','manager','attendant')
 AND (p_action IN ('accept','refresh') OR s.role IN ('admin','manager')) FOR SHARE OF s,l;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT o.* INTO existing FROM dp.orders o JOIN dp.xtl_order_telegram_receipts r USING(request_id)
 WHERE o.request_id=p_order AND r.chat_id=p_chat AND r.message_id=p_message AND o.origin='site' AND o.telegram_state='sent'
 FOR UPDATE OF o;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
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
CREATE OR REPLACE FUNCTION xtl_telegram.group_command(
 p_chat bigint,p_message bigint,p_sender bigint,p_kind text,p_argument text,p_cents integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor text; today date; chosen date; o dp.orders%ROWTYPE;
BEGIN
 IF p_chat IS NULL OR p_message IS NULL OR p_sender IS NULL OR p_kind IS NULL OR p_argument IS NULL
   OR p_chat NOT BETWEEN -9007199254740991 AND -1 OR p_message NOT BETWEEN 1 AND 9007199254740991
   OR p_sender NOT BETWEEN 1 AND 9007199254740991 OR p_kind NOT IN ('cash','fee','help')
   OR length(p_argument)>10 OR (p_kind<>'fee' AND p_cents IS NOT NULL)
 THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT s.user_id INTO actor FROM dp.staff s JOIN dp.telegram_operator_links l ON l.staff_id=s.user_id
 WHERE l.telegram_user_id=p_sender::text AND s.active AND s.user_id NOT LIKE 'service:%'
 AND s.role IN ('admin','manager','attendant')
 AND (p_kind<>'fee' OR s.role IN ('admin','manager')) FOR SHARE OF s,l;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 INSERT INTO dp.xtl_telegram_group_commands(chat_id,message_id,sender_id,command)
 VALUES(p_chat,p_message,p_sender,p_kind) ON CONFLICT(chat_id,message_id) DO NOTHING;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',200,'duplicate',true); END IF;
 IF p_kind='help' THEN RETURN jsonb_build_object('status',400); END IF;
 IF p_kind='cash' THEN
   today:=(clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date;
   IF p_argument='hoje' THEN chosen:=today;
   ELSIF p_argument='ontem' THEN chosen:=today-1;
   ELSIF p_argument ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
     BEGIN chosen:=p_argument::date;
     EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN
       RETURN jsonb_build_object('status',400);
     END;
   END IF;
   IF chosen IS NULL OR chosen>today THEN RETURN jsonb_build_object('status',400); END IF;
   RETURN jsonb_build_object('status',200,'snapshot',xtl_nightly.snapshot(chosen));
 END IF;
 IF p_argument !~ '^[A-F0-9]{8}$' OR p_cents IS NULL OR p_cents NOT BETWEEN 0 AND 10000
 THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT x.* INTO o FROM dp.orders x JOIN dp.xtl_order_telegram_receipts r USING(request_id)
 WHERE x.ref_code=p_argument AND r.chat_id=p_chat AND x.origin='site' AND x.telegram_state='sent'
 AND x.status IN ('pending_customer','awaiting_acceptance') AND x.payment_status='pending'
 AND x.fulfillment->>'type'='delivery' AND x.delivery_fee_cents IS NULL FOR UPDATE OF x;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',404); END IF;
 IF o.delivery_fee_cents IS DISTINCT FROM p_cents THEN
  UPDATE dp.orders SET delivery_fee_cents=p_cents,updated_by=actor
  WHERE request_id=o.request_id RETURNING * INTO o;
 END IF;
 RETURN jsonb_build_object('status',200,'ref',o.ref_code,'fee',o.delivery_fee_cents,'total',o.subtotal_cents+o.delivery_fee_cents);
END;
$$;
REVOKE ALL ON FUNCTION xtl_telegram.order_action(uuid,bigint,bigint,bigint,text),xtl_telegram.group_command(bigint,bigint,bigint,text,text,integer) FROM PUBLIC;
COMMIT;
