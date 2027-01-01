-- Explicitly queued QA cleanup: only positively recorded synthetic messages.
-- Claimed and uncertain deletions are never automatically retried.
BEGIN;
CREATE SCHEMA xtl_qa_cleanup;
REVOKE ALL ON SCHEMA xtl_qa_cleanup FROM PUBLIC;
CREATE TABLE dp.xtl_qa_cleanup_claims(
 removal_id uuid PRIMARY KEY REFERENCES dp.telegram_qa_removals(id),
 chat_id bigint NOT NULL CHECK(chat_id BETWEEN -9007199254740991 AND -1),
 message_id bigint NOT NULL CHECK(message_id BETWEEN 1 AND 9007199254740991),
 actor_id text NOT NULL REFERENCES dp.staff(user_id),
 state text NOT NULL CHECK(state IN ('claimed','removed','uncertain')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 finished_at timestamptz,
 UNIQUE(chat_id,message_id)
);
REVOKE ALL ON dp.xtl_qa_cleanup_claims FROM PUBLIC;
CREATE FUNCTION xtl_qa_cleanup.reserve(p_actor text,p_email text,p_chat bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q jsonb;
BEGIN
 IF p_chat IS NULL OR p_chat NOT BETWEEN -9007199254740991 AND -1 THEN RETURN jsonb_build_object('status',403); END IF;
 PERFORM 1 FROM dp.staff s JOIN dp.telegram_operator_links l ON l.staff_id=s.user_id
 WHERE s.user_id=p_actor AND lower(s.email)=lower(p_email) AND s.active AND s.role IN ('admin','manager') AND l.telegram_user_id IS NOT NULL FOR SHARE OF s,l;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 WITH eligible AS (
  SELECT r.id,r.message_id FROM dp.telegram_qa_removals r
  JOIN dp.xtl_telegram_qa_delivery d ON d.chat_id=p_chat AND d.message_id=r.message_id AND d.state='sent'
  WHERE r.removed_at IS NULL AND r.created_at>clock_timestamp()-interval '48 hours'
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
CREATE FUNCTION xtl_qa_cleanup.finish(p_id uuid,p_chat bigint,p_message bigint,p_state text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_id IS NULL OR p_chat IS NULL OR p_message IS NULL OR p_state IS NULL OR p_state NOT IN ('removed','uncertain') THEN RETURN false; END IF;
 UPDATE dp.xtl_qa_cleanup_claims SET state=p_state,finished_at=clock_timestamp()
 WHERE removal_id=p_id AND chat_id=p_chat AND message_id=p_message AND state='claimed';
 IF NOT FOUND THEN RETURN false; END IF;
 IF p_state='removed' THEN
  UPDATE dp.telegram_qa_removals SET removed_at=clock_timestamp() WHERE id=p_id AND message_id=p_message AND removed_at IS NULL;
 END IF;
 RETURN true;
END;
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA xtl_qa_cleanup FROM PUBLIC;
COMMIT;
