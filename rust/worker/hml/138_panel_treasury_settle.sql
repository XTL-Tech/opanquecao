-- Keep legacy per-obligation locking and balance/replay invariants.
CREATE SCHEMA IF NOT EXISTS xtl_panel_treasury_settle;
REVOKE ALL ON SCHEMA xtl_panel_treasury_settle FROM PUBLIC;
CREATE FUNCTION xtl_panel_treasury_settle.settle(p_actor text,p_owner text,p_id text,p_obligation text,p_on text,p_principal bigint,p_charges bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE settled date; result_id uuid;
BEGIN
 PERFORM 1 FROM dp.staff WHERE user_id=p_actor AND active AND lower(email)=lower(p_owner) AND role IN ('admin','manager') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_id IS NULL OR p_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
 OR p_obligation IS NULL OR p_obligation !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
 OR p_on IS NULL OR p_on !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
 OR p_principal IS NULL OR p_principal NOT BETWEEN 0 AND 10000000000
 OR p_charges IS NULL OR p_charges NOT BETWEEN 0 AND 10000000000 THEN RETURN jsonb_build_object('status',400); END IF;
 BEGIN
  settled=p_on::date;
 EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RETURN jsonb_build_object('status',400); END;
 IF settled>(now() AT TIME ZONE 'America/Sao_Paulo')::date OR p_principal+p_charges=0 THEN RETURN jsonb_build_object('status',400); END IF;
 result_id=dp.treasury_settle(p_id::uuid,p_obligation::uuid,settled,p_principal,p_charges,p_actor);
 IF result_id IS NULL THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN jsonb_build_object('status',200,'id',result_id);
-- Same ID on different obligations can race before unique index arbitration.
EXCEPTION WHEN unique_violation OR check_violation OR serialization_failure OR deadlock_detected THEN RETURN jsonb_build_object('status',409);
END;
$$;
REVOKE ALL ON FUNCTION xtl_panel_treasury_settle.settle(text,text,text,text,text,bigint,bigint) FROM PUBLIC;
