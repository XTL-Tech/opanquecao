-- Supplemental image never invalidates, duplicates, or retries the text.
BEGIN;
CREATE SCHEMA xtl_tg_qa_image;
REVOKE ALL ON SCHEMA xtl_tg_qa_image FROM PUBLIC;
ALTER TABLE dp.xtl_telegram_qa_delivery ADD COLUMN image_state text NOT NULL DEFAULT 'none'
 CHECK(image_state IN ('none','claimed','sent','uncertain'));
ALTER TABLE dp.xtl_telegram_qa_delivery ADD COLUMN image_message_id bigint CHECK(image_message_id BETWEEN 1 AND 9007199254740991);
ALTER TABLE dp.xtl_telegram_qa_delivery ADD CONSTRAINT xtl_qa_image_receipt CHECK((image_state='sent')=(image_message_id IS NOT NULL) AND (image_message_id IS NULL OR image_message_id<>message_id));
ALTER TABLE dp.xtl_telegram_qa_delivery ADD CONSTRAINT xtl_qa_image_unique UNIQUE(chat_id,image_message_id);
CREATE FUNCTION xtl_tg_qa_image.claim(p_id uuid,p_chat bigint,p_message bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_id IS NULL OR p_chat IS NULL OR p_message IS NULL THEN RETURN false; END IF;
 UPDATE dp.xtl_telegram_qa_delivery d SET image_state='claimed'
 FROM dp.telegram_qa_orders q WHERE d.qa_id=p_id AND q.id=d.qa_id AND d.chat_id=p_chat
 AND d.message_id=p_message AND d.state='sent' AND d.image_state='none' AND q.created_at>clock_timestamp()-interval '10 minutes';
 RETURN FOUND;
END;
$$;
CREATE FUNCTION xtl_tg_qa_image.finish(p_id uuid,p_chat bigint,p_message bigint,p_state text,p_image bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_id IS NULL OR p_chat IS NULL OR p_message IS NULL OR p_state IS NULL OR p_state NOT IN ('sent','uncertain')
 OR (p_state='sent' AND (p_image IS NULL OR p_image NOT BETWEEN 1 AND 9007199254740991 OR p_image=p_message))
 OR (p_state='uncertain' AND p_image IS NOT NULL) THEN RETURN false; END IF;
 UPDATE dp.xtl_telegram_qa_delivery SET image_state=p_state,image_message_id=p_image
 WHERE qa_id=p_id AND chat_id=p_chat AND message_id=p_message AND image_state='claimed';
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE dp.telegram_qa_orders SET image_confirmed=(p_state='sent') WHERE id=p_id;
 RETURN true;
END;
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA xtl_tg_qa_image FROM PUBLIC;
COMMIT;
