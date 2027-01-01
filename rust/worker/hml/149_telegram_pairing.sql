-- Dedicated sandbox account pairing, no raw table access.
BEGIN;
CREATE SCHEMA xtl_pair;
REVOKE ALL ON SCHEMA xtl_pair FROM PUBLIC;
CREATE FUNCTION xtl_pair.status(p_actor text,p_email text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE r text; linked boolean;
BEGIN
 SELECT role INTO r FROM dp.staff WHERE user_id=p_actor AND active AND role IN ('admin','manager') AND lower(email)=lower(p_email);
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT telegram_user_id IS NOT NULL INTO linked FROM dp.telegram_operator_links WHERE staff_id=p_actor;
 RETURN jsonb_build_object('status',200,'linked',coalesce(linked,false),'canConfigure',
 r='admin' OR NOT EXISTS(SELECT 1 FROM dp.staff WHERE active AND role='admin'));
END;
$$;
CREATE FUNCTION xtl_pair.begin_pair(p_actor text,p_email text,p_hash text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM 1 FROM dp.staff WHERE user_id=p_actor AND active AND role IN ('admin','manager') AND lower(email)=lower(p_email) FOR SHARE;
 IF NOT FOUND OR p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' THEN RETURN false; END IF;
 INSERT INTO dp.telegram_operator_links(staff_id,pairing_hash,pairing_expires_at)
 VALUES(p_actor,p_hash,clock_timestamp()+interval '10 minutes')
 ON CONFLICT(staff_id) DO UPDATE SET pairing_hash=excluded.pairing_hash,pairing_expires_at=excluded.pairing_expires_at;
 RETURN true;
EXCEPTION WHEN unique_violation THEN RETURN false;
END;
$$;
CREATE FUNCTION xtl_pair.redeem(p_telegram text,p_hash text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor text;
BEGIN
 IF p_telegram IS NULL OR p_telegram !~ '^[1-9][0-9]{0,15}$' OR p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' THEN RETURN false; END IF;
 SELECT staff_id INTO actor FROM dp.telegram_operator_links WHERE pairing_hash=p_hash AND pairing_expires_at>clock_timestamp();
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM dp.staff WHERE user_id=actor AND active AND role IN ('admin','manager') FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE dp.telegram_operator_links SET telegram_user_id=p_telegram,pairing_hash=NULL,pairing_expires_at=NULL,linked_at=clock_timestamp()
 WHERE staff_id=actor AND pairing_hash=p_hash AND pairing_expires_at>clock_timestamp()
 AND (telegram_user_id IS NULL OR telegram_user_id=p_telegram);
 RETURN FOUND;
EXCEPTION WHEN unique_violation THEN RETURN false;
END;
$$;
CREATE FUNCTION xtl_pair.revoke(p_actor text,p_email text,p_confirm boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM 1 FROM dp.staff WHERE user_id=p_actor AND active AND role IN ('admin','manager') AND lower(email)=lower(p_email) FOR SHARE;
 IF NOT FOUND OR p_confirm IS DISTINCT FROM true THEN RETURN false; END IF;
 UPDATE dp.telegram_operator_links SET telegram_user_id=NULL,pairing_hash=NULL,pairing_expires_at=NULL,linked_at=NULL WHERE staff_id=p_actor;
 RETURN true;
END;
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA xtl_pair FROM PUBLIC;
COMMIT;
