-- Only the pre-acceptance delivery fee may be changed, under a restricted service role.
CREATE SCHEMA IF NOT EXISTS xtl_panel_fee;
REVOKE ALL ON SCHEMA xtl_panel_fee FROM PUBLIC;
CREATE FUNCTION xtl_panel_fee.change_fee(
 p_actor text,p_owner text,p_order text,p_fee integer,p_confirm boolean,p_status text,p_expected_fee integer
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE id uuid; existing dp.orders%ROWTYPE;
BEGIN
 PERFORM 1 FROM dp.staff WHERE user_id=p_actor AND active
   AND lower(email)=lower(p_owner) AND role IN ('admin','manager') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_order IS NULL OR p_order !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
   OR p_fee IS NULL OR p_fee NOT BETWEEN 0 AND 10000 OR p_confirm IS NULL
   OR (p_confirm AND (p_status IS NULL OR length(p_status)>32 OR (p_expected_fee IS NOT NULL AND p_expected_fee NOT BETWEEN 0 AND 10000)))
 THEN RETURN jsonb_build_object('status',400); END IF;
 id=p_order::uuid;
 SELECT * INTO existing FROM dp.orders WHERE request_id=id FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',404); END IF;
 IF existing.fulfillment->>'type' IS DISTINCT FROM 'delivery'
   OR existing.status NOT IN ('pending_customer','awaiting_acceptance')
   OR existing.payment_status IS DISTINCT FROM 'pending'
 THEN RETURN jsonb_build_object('status',400); END IF;
 IF p_confirm AND (existing.status IS DISTINCT FROM p_status OR existing.delivery_fee_cents IS DISTINCT FROM p_expected_fee)
 THEN RETURN jsonb_build_object('status',409); END IF;
 UPDATE dp.orders SET delivery_fee_cents=p_fee,updated_by=p_actor,updated_at=now()
   WHERE request_id=id AND status=existing.status AND payment_status='pending'
   AND delivery_fee_cents IS NOT DISTINCT FROM existing.delivery_fee_cents
   RETURNING * INTO existing;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',409); END IF;
 -- Web panel reloads the authoritative list after mutation; no customer data or payload hash.
 RETURN jsonb_build_object('status',200,'order',jsonb_build_object(
   'request_id',existing.request_id,'ref_code',existing.ref_code,'status',existing.status,
   'payment_status',existing.payment_status,'delivery_fee_cents',existing.delivery_fee_cents));
END;
$$;
REVOKE ALL ON FUNCTION xtl_panel_fee.change_fee(text,text,text,integer,boolean,text,integer) FROM PUBLIC;
