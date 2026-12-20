-- Apply only after QA. The service login receives EXECUTE, never direct order access.
BEGIN;
CREATE SCHEMA IF NOT EXISTS xtl_delivery;
REVOKE ALL ON SCHEMA xtl_delivery FROM PUBLIC;
CREATE OR REPLACE FUNCTION xtl_delivery.status_for(p_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT o.status::text FROM dp.orders o
 WHERE o.request_id=p_id AND o.origin='site'
 AND o.fulfillment->>'type' IN ('delivery','pickup','table')
 AND o.created_at>statement_timestamp()-interval '24 hours'
 LIMIT 1
$$;
REVOKE ALL ON FUNCTION xtl_delivery.status_for(uuid) FROM PUBLIC;
DO $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='xtl_delivery_access') THEN
  CREATE ROLE xtl_delivery_access NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
 END IF;
END
$$;
GRANT USAGE ON SCHEMA xtl_delivery TO xtl_delivery_access;
GRANT EXECUTE ON FUNCTION xtl_delivery.status_for(uuid) TO xtl_delivery_access;
COMMIT;
