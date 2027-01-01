-- Limited projections for lite/digital administrative reads. No mutation privileges.
CREATE SCHEMA IF NOT EXISTS xtl_panel_lite;
REVOKE ALL ON SCHEMA xtl_panel_lite FROM PUBLIC;
CREATE FUNCTION xtl_panel_lite.read(p_actor text,p_owner text,p_action text,p_args jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE subject text; payload jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM dp.staff WHERE user_id=p_actor AND active
 AND lower(email)=lower(p_owner) AND role IN ('admin','manager')) THEN
  RETURN jsonb_build_object('status',403);
 END IF;
 IF p_action='delivery_map' THEN
  SELECT coalesce(jsonb_agg(q.data ORDER BY q.created_at DESC,q.request_id DESC),'[]'::jsonb) INTO payload
  FROM (SELECT o.created_at,o.request_id,jsonb_build_object('ref_code',o.ref_code,'fulfillment',jsonb_build_object(
   'street',o.fulfillment->'street','number',o.fulfillment->'number','neighborhood',o.fulfillment->'neighborhood','city',o.fulfillment->'city',
   'location',jsonb_build_object('latitude',o.fulfillment->'location'->'latitude','longitude',o.fulfillment->'location'->'longitude'))) AS data
   FROM dp.orders o WHERE o.fulfillment->>'type'='delivery' ORDER BY o.created_at DESC,o.request_id DESC LIMIT 500) q;
 ELSIF p_action='account_history' THEN
  subject=p_args->>'subject';
  IF subject IS NULL OR length(subject)<4 OR length(subject)>150 THEN RETURN jsonb_build_object('status',400); END IF;
  SELECT coalesce(jsonb_agg(q.data ORDER BY q.created_at DESC,q.request_id DESC),'[]'::jsonb) INTO payload
  FROM (SELECT o.created_at,o.request_id,jsonb_build_object('ref_code',o.ref_code,'status',o.status,'items',o.items,'fulfillment',o.fulfillment,
    'subtotal_cents',o.subtotal_cents,'delivery_fee_cents',o.delivery_fee_cents,
    'created_at',to_char(o.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) AS data
    FROM dp.orders o WHERE o.account_subject=subject ORDER BY o.created_at DESC,o.request_id DESC LIMIT 100) q;
 ELSE RETURN jsonb_build_object('status',404);
 END IF;
 RETURN jsonb_build_object('status',200,'data',payload);
END;
$$;
REVOKE ALL ON FUNCTION xtl_panel_lite.read(text,text,text,jsonb) FROM PUBLIC;
