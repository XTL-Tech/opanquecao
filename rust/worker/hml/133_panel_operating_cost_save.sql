-- Append-only registration; a replay does not mutate the original row.
CREATE SCHEMA IF NOT EXISTS xtl_panel_cost_save;
REVOKE ALL ON SCHEMA xtl_panel_cost_save FROM PUBLIC;
CREATE FUNCTION xtl_panel_cost_save.save(p_actor text,p_owner text,p_id text,p_payload jsonb,p_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE cost_id uuid; existing record; occurred date; paid date; due date; today date;
 cat text; descr text; cents integer; buyer text; counterparty text; doc text; notes text; payment text; non_cash boolean;
BEGIN
 PERFORM 1 FROM dp.staff WHERE user_id=p_actor AND active AND lower(email)=lower(p_owner) AND role IN ('admin','manager') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_id IS NULL OR p_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
   OR p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object'
   OR octet_length(p_payload::text)>12000 THEN RETURN jsonb_build_object('status',400); END IF;
 cat=p_payload->>'category';descr=p_payload->>'description';buyer=p_payload->>'buyerCnpj';
 counterparty=p_payload->>'counterparty';doc=p_payload->>'documentRef';notes=p_payload->>'note';payment=p_payload->>'paymentStatus';
 non_cash=cat IN ('spoilage','damage','theft','waste','lost_sale');
 IF cat IS NULL OR cat NOT IN ('staff','staff_extra','water','electricity','rent','gas','internet','maintenance','cleaning','delivery','payment_fee','tax','marketing','equipment','other','spoilage','damage','theft','waste','lost_sale')
   OR descr IS NULL OR length(descr) NOT BETWEEN 2 AND 200 OR counterparty IS NULL OR length(counterparty)>120
   OR doc IS NULL OR length(doc)>100 OR notes IS NULL OR length(notes)>500 OR (buyer IS NOT NULL AND buyer !~ '^[0-9]{14}$')
   OR payment IS NULL OR (non_cash AND payment<>'not_applicable') OR (NOT non_cash AND payment NOT IN ('paid','pending'))
   OR coalesce(p_payload->>'amountCents','') !~ '^[0-9]{1,9}$' OR jsonb_typeof(p_payload->'amountCents') IS DISTINCT FROM 'number'
   OR coalesce(p_payload->>'occurredOn','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   OR ((payment='paid') IS DISTINCT FROM (p_payload->>'paidOn' IS NOT NULL))
   OR (p_payload->>'paidOn' IS NOT NULL AND p_payload->>'paidOn' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
   OR (p_payload->>'dueOn' IS NOT NULL AND (non_cash OR p_payload->>'dueOn' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'))
 THEN RETURN jsonb_build_object('status',400); END IF;
 BEGIN
  occurred=(p_payload->>'occurredOn')::date;paid=(p_payload->>'paidOn')::date;due=(p_payload->>'dueOn')::date;
 EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RETURN jsonb_build_object('status',400); END;
 cents=(p_payload->>'amountCents')::integer;today=(now() AT TIME ZONE 'America/Sao_Paulo')::date;
 IF cents NOT BETWEEN 1 AND 100000000 OR occurred>today OR paid>today THEN RETURN jsonb_build_object('status',400); END IF;
 cost_id=p_id::uuid;
 INSERT INTO dp.operating_cost_records(id,occurred_on,category,description,counterparty,buyer_cnpj,amount_cents,payment_status,paid_on,due_on,document_ref,note,payload_hash,created_by)
 VALUES(cost_id,occurred,cat,descr,counterparty,buyer,cents,payment,paid,due,doc,notes,p_hash,p_actor)
 ON CONFLICT(id) DO NOTHING;
 SELECT id,payload_hash INTO existing FROM dp.operating_cost_records WHERE id=cost_id;
 IF NOT FOUND OR existing.payload_hash IS DISTINCT FROM p_hash THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN jsonb_build_object('status',200,'id',existing.id);
EXCEPTION WHEN check_violation OR serialization_failure OR deadlock_detected THEN RETURN jsonb_build_object('status',409);
END;
$$;
REVOKE ALL ON FUNCTION xtl_panel_cost_save.save(text,text,text,jsonb,text) FROM PUBLIC;
