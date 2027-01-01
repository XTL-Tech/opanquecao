-- Bounded administrative projections; service receives EXECUTE only.
CREATE SCHEMA IF NOT EXISTS xtl_panel_data;
REVOKE ALL ON SCHEMA xtl_panel_data FROM PUBLIC;
CREATE FUNCTION xtl_panel_data.read(p_actor text,p_owner text,p_action text,p_args jsonb,p_digital boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
 needle text; digits text; ref_prefix text; mode text; state text;
 offset_rows integer; before_time timestamptz; before_id uuid; event_id uuid;
 payload jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM dp.staff WHERE user_id=p_actor AND active
 AND lower(email)=lower(p_owner) AND role IN ('admin','manager','attendant')) THEN
   RETURN jsonb_build_object('status',403);
 END IF;
 needle=left(coalesce(p_args->>'term',''),71);
 digits=left(regexp_replace(needle,'[^0-9]','','g'),71);
 IF p_action='customers' THEN
   offset_rows=least(10000,greatest(0,coalesce((p_args->>'cursor')::integer,0)));
   SELECT coalesce(jsonb_agg(q.data ORDER BY q.created_at DESC,q.id DESC),'[]'::jsonb) INTO payload
   FROM (SELECT c.id,c.created_at,jsonb_build_object('id',c.id,'name',c.name,'phone',c.phone,'notes',c.notes,
    'created_at',to_char(c.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updated_at',to_char(c.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) AS data
    FROM dp.customers c
    WHERE needle='' OR lower(c.name) LIKE needle||'%' OR (digits<>'' AND c.phone LIKE digits||'%')
    ORDER BY c.created_at DESC,c.id DESC LIMIT 51 OFFSET offset_rows) q;
 ELSIF p_action='events' THEN
   BEGIN event_id=(p_args->>'id')::uuid; EXCEPTION WHEN invalid_text_representation THEN RETURN jsonb_build_object('status',400); END;
   IF event_id IS NULL THEN RETURN jsonb_build_object('status',400); END IF;
   SELECT coalesce(jsonb_agg(q.data ORDER BY q.changed_at DESC,q.id DESC),'[]'::jsonb) INTO payload
   FROM (SELECT e.id,e.changed_at,jsonb_build_object('event_id',e.id::text,'actor_id',e.actor_id,
    'changed_at',to_char(e.changed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'old_values',jsonb_build_object('status',e.previous_status,'payment_status',e.previous_payment),
    'new_values',jsonb_build_object('status',e.next_status,'payment_status',e.next_payment)) AS data
   FROM dp.order_events e WHERE e.request_id=event_id ORDER BY e.changed_at DESC,e.id DESC LIMIT 30) q;
 ELSIF p_action='orders' THEN
   needle=replace(replace(replace(needle,'%',''),'_',''),chr(92),'');
   digits=regexp_replace(needle,'[^0-9]','','g');
   ref_prefix=upper(regexp_replace(needle,'^#',''));
   mode=coalesce(p_args->>'channel','');state=coalesce(p_args->>'status','');
   BEGIN before_time=(p_args->>'before')::timestamptz;before_id=(p_args->>'beforeId')::uuid;
   EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_text_representation THEN before_time=NULL;before_id=NULL; END;
   IF before_id IS NULL THEN before_time=NULL; END IF;
   SELECT coalesce(jsonb_agg(q.data ORDER BY q.created_at DESC,q.request_id DESC),'[]'::jsonb) INTO payload
   FROM (SELECT o.created_at,o.request_id,jsonb_build_object(
    'request_id',o.request_id,'ref_code',o.ref_code,'customer_id',o.customer_id,'origin',o.origin,'status',o.status,
    'telegram_state',o.telegram_state,'items',o.items,'fulfillment',o.fulfillment,'note',o.note,
    'subtotal_cents',o.subtotal_cents,'delivery_fee_cents',o.delivery_fee_cents,'payment_method',o.payment_method,
    'payment_status',o.payment_status,'settled_business_date',o.settled_business_date,
    'created_at',to_char(o.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updated_at',to_char(o.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'return_reason',o.return_reason,'dispatched_at',to_char(o.dispatched_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'customer_name',CASE WHEN p_digital THEN coalesce(o.contact_name,c.name) ELSE c.name END,
    'customer_phone',CASE WHEN p_digital THEN coalesce(o.contact_phone,c.phone) ELSE c.phone END) AS data
    FROM dp.orders o JOIN dp.customers c ON c.id=o.customer_id
    WHERE (needle='' OR lower(CASE WHEN p_digital THEN coalesce(o.contact_name,c.name) ELSE c.name END) LIKE needle||'%'
      OR (digits<>'' AND (CASE WHEN p_digital THEN coalesce(o.contact_phone,c.phone) ELSE c.phone END) LIKE digits||'%')
      OR o.ref_code LIKE ref_prefix||'%')
     AND (state='' OR o.status=state) AND (mode='' OR o.fulfillment->>'type'=mode)
     AND (before_time IS NULL OR (o.created_at,o.request_id)<(before_time,before_id))
    ORDER BY o.created_at DESC,o.request_id DESC LIMIT 51) q;
 ELSE RETURN jsonb_build_object('status',404);
 END IF;
 RETURN jsonb_build_object('status',200,'data',payload);
END;
$$;
REVOKE ALL ON FUNCTION xtl_panel_data.read(text,text,text,jsonb,boolean) FROM PUBLIC;
