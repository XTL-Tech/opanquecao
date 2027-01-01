-- Scoped operational menu. Does not expose customer names, phone, CPF,
-- addresses, arbitrary SQL or any administrative mutation to the group.
BEGIN;
CREATE SCHEMA xtl_tg_panel;
REVOKE ALL ON SCHEMA xtl_tg_panel FROM PUBLIC;
CREATE TABLE dp.xtl_tg_panel_updates(
 chat_id bigint NOT NULL CHECK(chat_id BETWEEN -9007199254740991 AND -1),
 update_id bigint NOT NULL CHECK(update_id BETWEEN 1 AND 9007199254740991),
 sender_id bigint NOT NULL CHECK(sender_id BETWEEN 1 AND 9007199254740991),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(chat_id,update_id)
);
CREATE TABLE dp.xtl_tg_panel_messages(
 chat_id bigint NOT NULL CHECK(chat_id BETWEEN -9007199254740991 AND -1),
 message_id bigint NOT NULL CHECK(message_id BETWEEN 1 AND 9007199254740991),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(chat_id,message_id)
);
REVOKE ALL ON dp.xtl_tg_panel_updates,dp.xtl_tg_panel_messages FROM PUBLIC;
CREATE FUNCTION xtl_tg_panel.view(p_chat bigint,p_update bigint,p_sender bigint,p_message bigint,p_view text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE orders jsonb; day date;
BEGIN
 IF p_chat IS NULL OR p_chat NOT BETWEEN -9007199254740991 AND -1 OR
  p_update IS NULL OR p_update NOT BETWEEN 1 AND 9007199254740991 OR
  p_sender IS NULL OR p_sender NOT BETWEEN 1 AND 9007199254740991 OR
  p_view IS NULL OR p_view NOT IN ('home','fila','cozinha','entrega','receber','caixa','loja','dia','ajuda') THEN
  RETURN jsonb_build_object('status',403);
 END IF;
 PERFORM 1 FROM dp.staff WHERE user_id='service:telegram-group' AND active AND role='manager'
 AND email='telegram-group@service.invalid' FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_message IS NOT NULL AND NOT EXISTS(SELECT 1 FROM dp.xtl_tg_panel_messages
   WHERE chat_id=p_chat AND message_id=p_message AND created_at>clock_timestamp()-interval '24 hours') THEN
   RETURN jsonb_build_object('status',403);
 END IF;
 INSERT INTO dp.xtl_tg_panel_updates(chat_id,update_id,sender_id) VALUES(p_chat,p_update,p_sender)
 ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',200,'duplicate',true); END IF;
 -- Bounded removal of stale read-only navigation records.
 DELETE FROM dp.xtl_tg_panel_updates u WHERE (u.chat_id,u.update_id) IN
  (SELECT x.chat_id,x.update_id FROM dp.xtl_tg_panel_updates x WHERE x.created_at<clock_timestamp()-interval '7 days' LIMIT 100);
 DELETE FROM dp.xtl_tg_panel_messages m WHERE (m.chat_id,m.message_id) IN
  (SELECT x.chat_id,x.message_id FROM dp.xtl_tg_panel_messages x WHERE x.created_at<clock_timestamp()-interval '7 days' LIMIT 100);
 IF p_view IN ('home','ajuda') THEN RETURN jsonb_build_object('status',200); END IF;
 IF p_view='loja' THEN RETURN jsonb_build_object('status',200,'store',xtl_notice.snapshot()); END IF;
 IF p_view IN ('dia','caixa') THEN
  day:=(clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date;
  RETURN jsonb_build_object('status',200,'snapshot',xtl_nightly.snapshot(day));
 END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(q) ORDER BY q.created_at,q.ref),'[]'::jsonb) INTO orders FROM (
  SELECT o.ref_code AS ref,o.status,o.fulfillment->>'type' AS type,o.payment_status,
   CASE WHEN o.fulfillment->>'type'='delivery' AND o.delivery_fee_cents IS NULL THEN NULL
    ELSE o.subtotal_cents+coalesce(o.delivery_fee_cents,0) END AS total,
   o.created_at
  FROM dp.orders o
  WHERE CASE p_view
   WHEN 'fila' THEN o.status NOT IN ('delivered','cancelled')
   WHEN 'cozinha' THEN o.status IN ('accepted','preparing')
   WHEN 'entrega' THEN o.fulfillment->>'type'='delivery' AND o.status IN ('completed','out_for_delivery')
   WHEN 'receber' THEN o.payment_status='pending' AND o.status IN ('accepted','preparing','completed','out_for_delivery','delivered')
   ELSE false END
  ORDER BY o.created_at,o.request_id LIMIT 9
 ) q;
 RETURN jsonb_build_object('status',200,'orders',orders);
END;
$$;
CREATE FUNCTION xtl_tg_panel.receipt(p_chat bigint,p_message bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_chat IS NULL OR p_chat NOT BETWEEN -9007199254740991 AND -1 OR p_message IS NULL OR
  p_message NOT BETWEEN 1 AND 9007199254740991 THEN RETURN false; END IF;
 INSERT INTO dp.xtl_tg_panel_messages(chat_id,message_id) VALUES(p_chat,p_message) ON CONFLICT DO NOTHING;
 RETURN true;
END;
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA xtl_tg_panel FROM PUBLIC;
COMMIT;
