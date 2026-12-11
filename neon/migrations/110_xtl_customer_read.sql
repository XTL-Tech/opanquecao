-- Proposed read-only account boundary. Apply only after QA and login provisioning.
BEGIN;
CREATE SCHEMA IF NOT EXISTS xtl_customer_read;
REVOKE ALL ON SCHEMA xtl_customer_read FROM PUBLIC;
CREATE OR REPLACE FUNCTION xtl_customer_read.orders(p_subject text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.created_at DESC,t.ref_code),'[]'::jsonb)
 FROM (SELECT ref_code,status,items,fulfillment,subtotal_cents,delivery_fee_cents,created_at
 FROM dp.orders WHERE account_subject=p_subject ORDER BY created_at DESC,ref_code LIMIT 100) t
$$;
CREATE OR REPLACE FUNCTION xtl_customer_read.addresses(p_subject text,p_after uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 WITH page AS (SELECT id,label,data,revision FROM dp.customer_addresses
 WHERE owner_subject=p_subject AND (p_after IS NULL OR id>p_after) ORDER BY id LIMIT 51),
 visible AS (SELECT * FROM page ORDER BY id LIMIT 50)
 SELECT jsonb_build_object('addresses',coalesce((SELECT jsonb_agg(to_jsonb(v) ORDER BY v.id) FROM visible v),'[]'::jsonb),
 'next',CASE WHEN (SELECT count(*) FROM page)>50 THEN (SELECT id FROM visible ORDER BY id DESC LIMIT 1) ELSE NULL END)
$$;
REVOKE ALL ON FUNCTION xtl_customer_read.orders(text),xtl_customer_read.addresses(text,uuid) FROM PUBLIC;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='xtl_customer_read_access') THEN
 CREATE ROLE xtl_customer_read_access NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
 END IF;
END $$;
GRANT USAGE ON SCHEMA xtl_customer_read TO xtl_customer_read_access;
GRANT EXECUTE ON FUNCTION xtl_customer_read.orders(text),xtl_customer_read.addresses(text,uuid) TO xtl_customer_read_access;
COMMIT;
