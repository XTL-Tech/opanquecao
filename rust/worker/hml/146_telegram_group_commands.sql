-- No raw order reads; group messages are deduplicated by chat and message ID.
BEGIN;
CREATE TABLE dp.xtl_telegram_group_commands(
 chat_id bigint NOT NULL CHECK(chat_id BETWEEN -9007199254740991 AND -1),
 message_id bigint NOT NULL CHECK(message_id BETWEEN 1 AND 9007199254740991),
 sender_id bigint NOT NULL CHECK(sender_id BETWEEN 1 AND 9007199254740991),
 command text NOT NULL CHECK(command IN ('cash','fee','help')),
 claimed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(chat_id,message_id)
);
REVOKE ALL ON dp.xtl_telegram_group_commands FROM PUBLIC;
CREATE FUNCTION xtl_telegram.group_command(
 p_chat bigint,p_message bigint,p_sender bigint,p_kind text,p_argument text,p_cents integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE today date; chosen date; o dp.orders%ROWTYPE;
BEGIN
 IF p_chat IS NULL OR p_message IS NULL OR p_sender IS NULL OR p_kind IS NULL OR p_argument IS NULL
   OR p_chat NOT BETWEEN -9007199254740991 AND -1 OR p_message NOT BETWEEN 1 AND 9007199254740991
   OR p_sender NOT BETWEEN 1 AND 9007199254740991 OR p_kind NOT IN ('cash','fee','help')
   OR length(p_argument)>10 OR (p_kind<>'fee' AND p_cents IS NOT NULL)
 THEN RETURN jsonb_build_object('status',403); END IF;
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
 AND x.fulfillment->>'type'='delivery' FOR UPDATE OF x;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',404); END IF;
 IF o.delivery_fee_cents IS DISTINCT FROM p_cents THEN
  UPDATE dp.orders SET delivery_fee_cents=p_cents,updated_by='telegram:'||p_sender::text
  WHERE request_id=o.request_id RETURNING * INTO o;
 END IF;
 RETURN jsonb_build_object('status',200,'ref',o.ref_code,'fee',o.delivery_fee_cents,'total',o.subtotal_cents+o.delivery_fee_cents);
END;
$$;
REVOKE ALL ON FUNCTION xtl_telegram.group_command(bigint,bigint,bigint,text,text,integer) FROM PUBLIC;
COMMIT;
