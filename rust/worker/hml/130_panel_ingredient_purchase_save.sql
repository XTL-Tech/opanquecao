-- One transactional registration. No update, void, payment or other write grant.
CREATE SCHEMA IF NOT EXISTS xtl_panel_purchase_save;
REVOKE ALL ON SCHEMA xtl_panel_purchase_save FROM PUBLIC;
CREATE FUNCTION xtl_panel_purchase_save.save(p_actor text,p_owner text,p_id text,p_payload jsonb,p_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE purchase_id uuid; existing record; ingredient uuid; purchased date; amount integer; quantity integer;
 n text; k text; s text; u text; buyer text; doc text;
BEGIN
 PERFORM 1 FROM dp.staff WHERE user_id=p_actor AND active AND lower(email)=lower(p_owner) AND role IN ('admin','manager') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_id IS NULL OR p_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
   OR p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$' OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object'
   OR octet_length(p_payload::text)>4000 THEN RETURN jsonb_build_object('status',400); END IF;
 n=p_payload->>'name'; k=p_payload->>'nameKey';s=p_payload->>'supplier';u=p_payload->>'baseUnit';buyer=p_payload->>'buyerCnpj';doc=p_payload->>'documentRef';
 IF n IS NULL OR k IS NULL OR s IS NULL OR u IS NULL OR doc IS NULL
   OR length(n) NOT BETWEEN 2 AND 100 OR length(k) NOT BETWEEN 2 AND 100 OR length(s) NOT BETWEEN 2 AND 120 OR length(doc)>100
   OR u NOT IN ('g','ml','un') OR (buyer IS NOT NULL AND buyer !~ '^[0-9]{14}$')
   OR coalesce(p_payload->>'purchasedOn','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
   OR coalesce(p_payload->>'quantityBase','') !~ '^[0-9]{1,9}$' OR coalesce(p_payload->>'totalCents','') !~ '^[0-9]{1,9}$'
 THEN RETURN jsonb_build_object('status',400); END IF;
 BEGIN purchased=(p_payload->>'purchasedOn')::date; EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow THEN RETURN jsonb_build_object('status',400); END;
 quantity=(p_payload->>'quantityBase')::integer;amount=(p_payload->>'totalCents')::integer;
 IF quantity NOT BETWEEN 1 AND 100000000 OR amount NOT BETWEEN 1 AND 100000000 OR purchased>(now() AT TIME ZONE 'America/Sao_Paulo')::date
 THEN RETURN jsonb_build_object('status',400); END IF;
 purchase_id=p_id::uuid;
 PERFORM pg_advisory_xact_lock(hashtextextended(purchase_id::text,130));
 SELECT p.*,i.name,i.base_unit INTO existing FROM dp.ingredient_purchases p JOIN dp.ingredients i ON i.id=p.ingredient_id WHERE p.id=purchase_id;
 IF NOT FOUND THEN
   BEGIN
     INSERT INTO dp.ingredients(name,name_key,base_unit) VALUES(n,k,u)
     ON CONFLICT(name_key,base_unit) DO UPDATE SET name=dp.ingredients.name RETURNING dp.ingredients.id INTO ingredient;
     INSERT INTO dp.ingredient_purchases(id,ingredient_id,purchased_on,supplier,buyer_cnpj,document_ref,quantity_base,total_cents,payload_hash,created_by)
     VALUES(purchase_id,ingredient,purchased,s,buyer,doc,quantity,amount,p_hash,p_actor);
   EXCEPTION WHEN unique_violation THEN NULL; -- subtransaction rolls back any unused ingredient on legacy race
   END;
   SELECT p.*,i.name,i.base_unit INTO existing FROM dp.ingredient_purchases p JOIN dp.ingredients i ON i.id=p.ingredient_id WHERE p.id=purchase_id;
 END IF;
 IF NOT FOUND OR existing.payload_hash IS DISTINCT FROM p_hash THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN jsonb_build_object('status',200,'purchase',jsonb_build_object(
  'id',existing.id,'ingredient_id',existing.ingredient_id,'purchased_on',to_char(existing.purchased_on,'YYYY-MM-DD'),
  'supplier',existing.supplier,'buyer_cnpj',existing.buyer_cnpj,'document_ref',existing.document_ref,
  'quantity_base',existing.quantity_base,'total_cents',existing.total_cents,'created_by',existing.created_by,
  'created_at',to_char(existing.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'name',existing.name,'base_unit',existing.base_unit));
EXCEPTION WHEN check_violation OR serialization_failure OR deadlock_detected THEN RETURN jsonb_build_object('status',409);
END;
$$;
REVOKE ALL ON FUNCTION xtl_panel_purchase_save.save(text,text,text,jsonb,text) FROM PUBLIC;
