-- Append-only registration with idempotency compatible with the legacy hash.
CREATE SCHEMA IF NOT EXISTS xtl_panel_treasury_save;
REVOKE ALL ON SCHEMA xtl_panel_treasury_save FROM PUBLIC;
CREATE FUNCTION xtl_panel_treasury_save.save(p_actor text,p_owner text,p_id text,p_payload jsonb,p_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE obligation_id uuid; existing record; due date; principal bigint; charges bigint;
 kind text; company text; descr text; counterparty text; contract_ref text;
BEGIN
 PERFORM 1 FROM dp.staff WHERE user_id=p_actor AND active AND lower(email)=lower(p_owner) AND role IN ('admin','manager') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_id IS NULL OR p_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
 OR p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>12000 THEN RETURN jsonb_build_object('status',400); END IF;
 kind=p_payload->>'kind';company=p_payload->>'cnpj';descr=p_payload->>'description';counterparty=p_payload->>'counterparty';contract_ref=p_payload->>'contractRef';
 IF kind IS NULL OR kind NOT IN ('loan','supplier','other_payable','receivable')
 OR company IS NULL OR company !~ '^[0-9]{14}$' OR company=repeat(left(company,1),14)
 OR descr IS NULL OR length(descr) NOT BETWEEN 2 AND 200 OR counterparty IS NULL OR length(counterparty) NOT BETWEEN 2 AND 120
 OR contract_ref IS NULL OR length(contract_ref)>100 OR (kind='loan' AND contract_ref='')
 OR coalesce(p_payload->>'dueOn','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
 OR coalesce(p_payload->>'principal','') !~ '^[0-9]{1,11}$' OR jsonb_typeof(p_payload->'principal') IS DISTINCT FROM 'number'
 OR coalesce(p_payload->>'charges','') !~ '^[0-9]{1,11}$' OR jsonb_typeof(p_payload->'charges') IS DISTINCT FROM 'number'
 THEN RETURN jsonb_build_object('status',400); END IF;
 BEGIN
  due=(p_payload->>'dueOn')::date;
 EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RETURN jsonb_build_object('status',400); END;
 principal=(p_payload->>'principal')::bigint;charges=(p_payload->>'charges')::bigint;
 IF principal NOT BETWEEN 1 AND 10000000000 OR charges NOT BETWEEN 0 AND 10000000000 THEN RETURN jsonb_build_object('status',400); END IF;
 obligation_id=p_id::uuid;
 INSERT INTO dp.treasury_obligations(id,cnpj,kind,counterparty,description,contract_ref,due_on,principal_cents,charges_cents,payload_hash,created_by)
 VALUES(obligation_id,company,kind,counterparty,descr,contract_ref,due,principal,charges,p_hash,p_actor)
 ON CONFLICT(id) DO NOTHING;
 SELECT o.id,o.payload_hash,o.cnpj,o.kind,o.description,o.counterparty,o.contract_ref,o.due_on,o.principal_cents,o.charges_cents INTO existing FROM dp.treasury_obligations o WHERE o.id=obligation_id;
 IF NOT FOUND OR existing.payload_hash IS DISTINCT FROM p_hash OR (existing.cnpj,existing.kind,existing.description,existing.counterparty,existing.contract_ref,existing.due_on,existing.principal_cents,existing.charges_cents) IS DISTINCT FROM (company,kind,descr,counterparty,contract_ref,due,principal,charges) THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN jsonb_build_object('status',200,'id',existing.id);
EXCEPTION WHEN check_violation OR serialization_failure OR deadlock_detected THEN RETURN jsonb_build_object('status',409);
END;
$$;
REVOKE ALL ON FUNCTION xtl_panel_treasury_save.save(text,text,text,jsonb,text) FROM PUBLIC;
