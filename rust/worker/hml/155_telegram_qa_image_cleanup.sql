-- Only explicitly queued, positively confirmed synthetic text or photo receipts.
BEGIN;
CREATE OR REPLACE FUNCTION xtl_qa_cleanup.reserve(p_actor text,p_email text,p_chat bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q jsonb;
BEGIN
 IF p_chat IS NULL OR p_chat NOT BETWEEN -9007199254740991 AND -1 THEN RETURN jsonb_build_object('status',403); END IF;
 PERFORM 1 FROM dp.staff s JOIN dp.telegram_operator_links l ON l.staff_id=s.user_id
 WHERE s.user_id=p_actor AND lower(s.email)=lower(p_email) AND s.active AND s.role IN ('admin','manager') AND l.telegram_user_id IS NOT NULL FOR SHARE OF s,l;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 WITH eligible AS (
  SELECT r.id,r.message_id FROM dp.telegram_qa_removals r
  WHERE r.removed_at IS NULL AND r.created_at>clock_timestamp()-interval '48 hours'
  AND EXISTS(SELECT 1 FROM dp.xtl_telegram_qa_delivery d WHERE d.chat_id=p_chat AND d.state='sent'
    AND (d.message_id=r.message_id OR (d.image_state='sent' AND d.image_message_id=r.message_id)))
  AND NOT EXISTS(SELECT 1 FROM dp.xtl_qa_cleanup_claims c WHERE c.chat_id=p_chat AND c.message_id=r.message_id)
  ORDER BY r.created_at,r.id LIMIT 10 FOR UPDATE OF r SKIP LOCKED
 ), claims AS (
  INSERT INTO dp.xtl_qa_cleanup_claims(removal_id,chat_id,message_id,actor_id,state)
  SELECT id,p_chat,message_id,p_actor,'claimed' FROM eligible ON CONFLICT DO NOTHING
  RETURNING removal_id,message_id
 )
 SELECT coalesce(jsonb_agg(to_jsonb(c)),'[]'::jsonb) INTO q FROM claims c;
 RETURN jsonb_build_object('status',200,'claims',q);
END;
$$;
REVOKE ALL ON FUNCTION xtl_qa_cleanup.reserve(text,text,bigint) FROM PUBLIC;
COMMIT;
