-- Append-only payment. Lock the original record before checking eligibility.
CREATE SCHEMA IF NOT EXISTS xtl_panel_cost_pay;
REVOKE ALL ON SCHEMA xtl_panel_cost_pay FROM PUBLIC;
CREATE FUNCTION xtl_panel_cost_pay.pay(p_actor text,p_owner text,p_id text,p_paid text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE cost_id uuid; paid date; original_status text;
BEGIN
 PERFORM 1 FROM dp.staff WHERE user_id=p_actor AND active AND lower(email)=lower(p_owner) AND role IN ('admin','manager') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_id IS NULL OR p_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
 OR p_paid IS NULL OR p_paid !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RETURN jsonb_build_object('status',400); END IF;
 BEGIN paid=p_paid::date; EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RETURN jsonb_build_object('status',400); END;
 IF paid>(now() AT TIME ZONE 'America/Sao_Paulo')::date THEN RETURN jsonb_build_object('status',400); END IF;
 cost_id=p_id::uuid;
 SELECT payment_status INTO original_status FROM dp.operating_cost_records WHERE id=cost_id FOR UPDATE;
 IF NOT FOUND OR original_status<>'pending' THEN RETURN jsonb_build_object('status',409); END IF;
 -- Separate statement after the lock guarantees visibility of a committed correction.
 IF EXISTS(SELECT 1 FROM dp.operating_cost_voids WHERE record_id=cost_id) THEN RETURN jsonb_build_object('status',409); END IF;
 INSERT INTO dp.operating_cost_payments(record_id,paid_on,created_by)
 VALUES(cost_id,paid,p_actor) ON CONFLICT(record_id) DO NOTHING;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN jsonb_build_object('status',200,'ok',true);
EXCEPTION WHEN serialization_failure OR deadlock_detected THEN RETURN jsonb_build_object('status',409);
END;
$$;
REVOKE ALL ON FUNCTION xtl_panel_cost_pay.pay(text,text,text,text) FROM PUBLIC;
