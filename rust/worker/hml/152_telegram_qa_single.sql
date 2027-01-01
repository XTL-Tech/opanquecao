-- Synthetic QA only: no access to commercial orders, payments or customers.
BEGIN;
CREATE SCHEMA xtl_tg_qa;
REVOKE ALL ON SCHEMA xtl_tg_qa FROM PUBLIC;
CREATE TABLE dp.xtl_telegram_qa_delivery (
 qa_id uuid PRIMARY KEY REFERENCES dp.telegram_qa_orders(id),
 chat_id bigint NOT NULL CHECK(chat_id BETWEEN -9007199254740991 AND -1),
 state text NOT NULL CHECK(state IN ('claimed','sent','uncertain')),
 message_id bigint CHECK(message_id BETWEEN 1 AND 9007199254740991),
 UNIQUE(chat_id,message_id),
 CHECK((state='sent')=(message_id IS NOT NULL))
);
REVOKE ALL ON dp.xtl_telegram_qa_delivery FROM PUBLIC;
CREATE FUNCTION xtl_tg_qa.reserve(p_actor text,p_email text,p_chat bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE q uuid; window_bucket bigint;
BEGIN
 IF p_chat IS NULL OR p_chat NOT BETWEEN -9007199254740991 AND -1 THEN RETURN jsonb_build_object('status',403); END IF;
 PERFORM 1 FROM dp.staff s JOIN dp.telegram_operator_links l ON l.staff_id=s.user_id
 WHERE s.user_id=p_actor AND lower(s.email)=lower(p_email) AND s.active AND s.role IN ('admin','manager') AND l.telegram_user_id IS NOT NULL FOR SHARE OF s,l;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('telegram-qa:'||p_actor,0));
 IF EXISTS(SELECT 1 FROM dp.telegram_qa_orders o JOIN dp.xtl_telegram_qa_delivery d ON d.qa_id=o.id
 WHERE o.staff_id=p_actor AND d.state IN ('claimed','uncertain') AND o.created_at>clock_timestamp()-interval '2 minutes')
 THEN RETURN jsonb_build_object('status',409); END IF;
 window_bucket:=floor(extract(epoch FROM clock_timestamp())/30)::bigint;
 INSERT INTO dp.telegram_qa_orders(id,staff_id,bucket) VALUES(gen_random_uuid(),p_actor,window_bucket)
 ON CONFLICT(staff_id,bucket) DO NOTHING RETURNING id INTO q;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO dp.xtl_telegram_qa_delivery(qa_id,chat_id,state) VALUES(q,p_chat,'claimed');
 RETURN jsonb_build_object('status',201,'id',q);
END;
$$;
CREATE FUNCTION xtl_tg_qa.finish(p_id uuid,p_chat bigint,p_state text,p_message bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_id IS NULL OR p_chat IS NULL OR p_state IS NULL OR p_state NOT IN ('sent','uncertain') OR
 (p_state='sent' AND (p_message IS NULL OR p_message NOT BETWEEN 1 AND 9007199254740991)) OR
 (p_state='uncertain' AND p_message IS NOT NULL) THEN RETURN false; END IF;
 UPDATE dp.xtl_telegram_qa_delivery SET state=p_state,message_id=p_message
 WHERE qa_id=p_id AND chat_id=p_chat AND state='claimed';
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE dp.telegram_qa_orders SET message_id=p_message,image_confirmed=false,updated_at=clock_timestamp() WHERE id=p_id;
 RETURN true;
EXCEPTION WHEN unique_violation THEN RETURN false;
END;
$$;
CREATE FUNCTION xtl_tg_qa.step(p_id uuid,p_chat bigint,p_message bigint,p_sender bigint,p_action text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor text; q dp.telegram_qa_orders%ROWTYPE; next_state text;
BEGIN
 IF p_id IS NULL OR p_chat IS NULL OR p_message IS NULL OR p_sender IS NULL OR
 p_sender NOT BETWEEN 1 AND 9007199254740991 OR p_action IS NULL OR
 p_action NOT IN ('accept','reject','prepare','ready','dispatch','deliver','refresh') THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT s.user_id INTO actor FROM dp.staff s JOIN dp.telegram_operator_links l ON l.staff_id=s.user_id
 WHERE l.telegram_user_id=p_sender::text AND s.active AND s.role IN ('admin','manager') FOR SHARE OF s,l;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT o.* INTO q FROM dp.telegram_qa_orders o JOIN dp.xtl_telegram_qa_delivery d ON d.qa_id=o.id
 WHERE o.id=p_id AND d.chat_id=p_chat AND d.message_id=p_message AND d.state='sent'
 AND o.created_at>clock_timestamp()-interval '24 hours' FOR UPDATE OF o;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',404); END IF;
 next_state:=CASE WHEN p_action='accept' AND q.status='awaiting_acceptance' THEN 'accepted'
 WHEN p_action='reject' AND q.status='awaiting_acceptance' THEN 'cancelled'
 WHEN p_action='prepare' AND q.status='accepted' THEN 'preparing'
 WHEN p_action='ready' AND q.status IN ('accepted','preparing') THEN 'completed'
 WHEN p_action='dispatch' AND q.status='completed' THEN 'out_for_delivery'
 WHEN p_action='deliver' AND q.status='out_for_delivery' THEN 'delivered' END;
 IF next_state IS NOT NULL THEN
  UPDATE dp.telegram_qa_orders SET status=next_state,updated_by=actor,updated_at=clock_timestamp() WHERE id=p_id;
 END IF;
 RETURN jsonb_build_object('status',200,'state',coalesce(next_state,q.status),'applied',next_state IS NOT NULL);
END;
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA xtl_tg_qa FROM PUBLIC;
COMMIT;
