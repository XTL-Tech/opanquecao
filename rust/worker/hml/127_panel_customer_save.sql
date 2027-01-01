-- Administrative customer save: no account, CPF, order or payment mutation.
CREATE SCHEMA IF NOT EXISTS xtl_panel_customer;
REVOKE ALL ON SCHEMA xtl_panel_customer FROM PUBLIC;
CREATE TABLE xtl_panel_customer.events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 customer_id uuid NOT NULL, actor_id text NOT NULL,
 operation text NOT NULL CHECK (operation IN ('upsert','edit')),
 changed_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE xtl_panel_customer.events FROM PUBLIC;
CREATE FUNCTION xtl_panel_customer.save(p_actor text,p_owner text,p_id text,p_name text,p_phone text,p_notes text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE customer dp.customers%ROWTYPE; result jsonb;
BEGIN
 PERFORM 1 FROM dp.staff WHERE user_id=p_actor AND active AND lower(email)=lower(p_owner) AND role IN ('admin','manager') FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_name IS NULL OR p_phone IS NULL OR p_notes IS NULL
   OR length(p_name) NOT BETWEEN 2 AND 80 OR length(p_notes)>500
   OR (SELECT sum(CASE WHEN ascii(ch)>65535 THEN 2 ELSE 1 END) FROM regexp_split_to_table(p_name,'') ch)>80
   OR (SELECT sum(CASE WHEN ascii(ch)>65535 THEN 2 ELSE 1 END) FROM regexp_split_to_table(p_notes,'') ch)>500
   OR p_phone !~ '^[1-9][0-9]{9,10}$'
   OR p_name ~ '[[:cntrl:]]' OR p_notes ~ '[[:cntrl:]]'
   OR (p_id IS NOT NULL AND p_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
 THEN RETURN jsonb_build_object('status',400,'error','Dados do cliente inválidos.'); END IF;
 IF p_id IS NULL THEN
   -- Match legacy upsert: matching phone preserves existing name and blank notes.
   INSERT INTO dp.customers(name,phone) VALUES(p_name,p_phone)
   ON CONFLICT(phone) DO UPDATE SET phone=excluded.phone RETURNING * INTO customer;
   result=jsonb_build_object('id',customer.id,'name',customer.name,'phone',customer.phone,'notes',customer.notes);
   IF p_notes<>'' THEN UPDATE dp.customers SET notes=p_notes,updated_at=now() WHERE id=customer.id; END IF;
 ELSE
   UPDATE dp.customers SET name=p_name,phone=p_phone,notes=p_notes,updated_at=now()
   WHERE id=p_id::uuid RETURNING * INTO customer;
   IF NOT FOUND THEN RETURN jsonb_build_object('status',404); END IF;
   result=jsonb_build_object('id',customer.id,'name',customer.name,'phone',customer.phone,'notes',customer.notes,
    'created_at',to_char(customer.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'updated_at',to_char(customer.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
 END IF;
 -- Audit actor/action only; never duplicate customer name, phone or notes.
 INSERT INTO xtl_panel_customer.events(customer_id,actor_id,operation)
 VALUES(customer.id,p_actor,CASE WHEN p_id IS NULL THEN 'upsert' ELSE 'edit' END);
 RETURN jsonb_build_object('status',200,'customer',result);
EXCEPTION WHEN unique_violation OR check_violation OR serialization_failure OR deadlock_detected THEN
 RETURN jsonb_build_object('status',409);
END;
$$;
REVOKE ALL ON FUNCTION xtl_panel_customer.save(text,text,text,text,text,text) FROM PUBLIC;
