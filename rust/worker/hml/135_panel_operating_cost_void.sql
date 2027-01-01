-- Append-only correction. Use the same original-row lock as SQL134 payment.
CREATE SCHEMA IF NOT EXISTS xtl_panel_cost_void;
REVOKE ALL ON SCHEMA xtl_panel_cost_void FROM PUBLIC;
CREATE FUNCTION xtl_panel_cost_void.void_record(p_actor text,p_owner text,p_id text,p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE cost_id uuid;
BEGIN
 PERFORM 1 FROM dp.staff WHERE user_id=p_actor AND active AND lower(email)=lower(p_owner) AND role IN ('admin','manager') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_id IS NULL OR p_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
 OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 3 AND 300 OR length(p_reason)>300
 OR (SELECT sum(CASE WHEN ascii(ch)>65535 THEN 2 ELSE 1 END) FROM regexp_split_to_table(p_reason,'') ch)>300
 OR p_reason ~ '[[:cntrl:]]' THEN RETURN jsonb_build_object('status',400); END IF;
 cost_id=p_id::uuid;
 PERFORM 1 FROM dp.operating_cost_records WHERE id=cost_id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO dp.operating_cost_voids(record_id,reason,created_by)
 VALUES(cost_id,p_reason,p_actor) ON CONFLICT(record_id) DO NOTHING;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN jsonb_build_object('status',200,'ok',true);
EXCEPTION WHEN serialization_failure OR deadlock_detected THEN RETURN jsonb_build_object('status',409);
END;
$$;
REVOKE ALL ON FUNCTION xtl_panel_cost_void.void_record(text,text,text,text) FROM PUBLIC;
