-- Preserve original append-only correction, including first reason on replay.
CREATE SCHEMA IF NOT EXISTS xtl_panel_treasury_void;
REVOKE ALL ON SCHEMA xtl_panel_treasury_void FROM PUBLIC;
CREATE FUNCTION xtl_panel_treasury_void.void_record(p_actor text,p_owner text,p_id text,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result_id uuid;
BEGIN
 PERFORM 1 FROM dp.staff WHERE user_id=p_actor AND active AND lower(email)=lower(p_owner) AND role IN ('admin','manager') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_id IS NULL OR p_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
 OR p_reason IS NULL OR length(p_reason) NOT BETWEEN 3 AND 300 THEN RETURN jsonb_build_object('status',400); END IF;
 -- This locks the obligation exactly as treasury_settle does, rejects any existing
 -- settlement, and uses ON CONFLICT DO NOTHING to preserve the initial reason.
 result_id=dp.treasury_void(p_id::uuid,p_reason,p_actor);
 IF result_id IS NULL THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN jsonb_build_object('status',200,'id',result_id);
EXCEPTION WHEN check_violation OR serialization_failure OR deadlock_detected THEN RETURN jsonb_build_object('status',409);
END;
$$;
REVOKE ALL ON FUNCTION xtl_panel_treasury_void.void_record(text,text,text,text) FROM PUBLIC;
