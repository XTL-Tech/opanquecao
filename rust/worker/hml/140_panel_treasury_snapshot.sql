-- Append-only snapshots, exact replay; only the owner/management can insert.
CREATE SCHEMA IF NOT EXISTS xtl_panel_treasury_snapshot;
REVOKE ALL ON SCHEMA xtl_panel_treasury_snapshot FROM PUBLIC;
CREATE FUNCTION xtl_panel_treasury_snapshot.save(p_actor text,p_owner text,p_id text,p_company text,p_amount bigint,p_reserve bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE existing dp.treasury_cash_snapshots%ROWTYPE;
BEGIN
 PERFORM 1 FROM dp.staff WHERE user_id=p_actor AND active AND lower(email)=lower(p_owner) AND role IN ('admin','manager') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_id IS NULL OR p_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
 OR p_company IS NULL OR p_company !~ '^[0-9]{14}$' OR p_company=repeat(left(p_company,1),14)
 OR p_amount IS NULL OR p_amount NOT BETWEEN -10000000000 AND 10000000000
 OR p_reserve IS NULL OR p_reserve NOT BETWEEN 0 AND 10000000000 THEN RETURN jsonb_build_object('status',400); END IF;
 INSERT INTO dp.treasury_cash_snapshots(id,cnpj,amount_cents,reserve_cents,created_by)
 VALUES(p_id::uuid,p_company,p_amount,p_reserve,p_actor) ON CONFLICT(id) DO NOTHING;
 SELECT * INTO existing FROM dp.treasury_cash_snapshots WHERE id=p_id::uuid;
 IF NOT FOUND OR existing.cnpj<>p_company OR existing.amount_cents<>p_amount OR existing.reserve_cents<>p_reserve THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN jsonb_build_object('status',200,'id',existing.id);
EXCEPTION WHEN check_violation OR serialization_failure OR deadlock_detected THEN RETURN jsonb_build_object('status',409);
END;
$$;
REVOKE ALL ON FUNCTION xtl_panel_treasury_snapshot.save(text,text,text,text,bigint,bigint) FROM PUBLIC;
