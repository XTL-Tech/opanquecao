-- Prepared for the dedicated HML database ONLY. Test in a disposable cluster.
-- No LOGIN, credentials, changes to the demonstration, or provider calls.
DO $hml$
DECLARE role_oid oid;
BEGIN
  IF current_database() <> 'panquecao_worker_hml' THEN
    RAISE EXCEPTION 'HML read profile requires dedicated database';
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='panquecao_demo_app')
    OR has_database_privilege('public',current_database(),'CONNECT')
    OR has_database_privilege('panquecao_demo_app',current_database(),'CONNECT')
  THEN RAISE EXCEPTION 'HML isolation required'; END IF;

  CREATE ROLE opq_hml_read NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  GRANT CONNECT ON DATABASE panquecao_worker_hml TO opq_hml_read;
  GRANT USAGE ON SCHEMA dp TO opq_hml_read;
  -- Exact columns consumed by neon.rs and store.rs via DATABASE_URL.
  GRANT SELECT(id,data) ON dp.catalog TO opq_hml_read;
  GRANT SELECT(restaurant_id,time_zone,accepting_orders,enforce_opening_hours,
    weekly_schedule,holiday_exceptions,manual_state,manual_override_until)
    ON dp.store_operations TO opq_hml_read;

  SELECT oid INTO STRICT role_oid FROM pg_roles WHERE rolname='opq_hml_read';
  IF pg_has_role('panquecao_demo_app',role_oid,'MEMBER')
    OR has_schema_privilege(role_oid,'dp','CREATE')
    OR EXISTS (
      SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE CASE WHEN n.nspname='dp' AND c.relkind IN ('r','p','v','m','f')
        THEN (
          has_table_privilege(role_oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
          OR has_any_column_privilege(role_oid,c.oid,'INSERT,UPDATE,REFERENCES')
          OR (c.oid NOT IN ('dp.catalog'::regclass,'dp.store_operations'::regclass)
              AND has_any_column_privilege(role_oid,c.oid,'SELECT'))
        ) ELSE false END
    )
    OR EXISTS (
      SELECT FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
      WHERE n.nspname='dp' AND has_function_privilege(role_oid,p.oid,'EXECUTE')
    )
    OR EXISTS (
      SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE CASE WHEN n.nspname='dp' AND c.relkind='S'
        THEN has_sequence_privilege(role_oid,c.oid,'USAGE,SELECT,UPDATE') ELSE false END
    )
    OR EXISTS (
      SELECT FROM pg_attribute a
      WHERE a.attnum>0 AND NOT a.attisdropped
        AND ((a.attrelid='dp.catalog'::regclass AND a.attname NOT IN ('id','data'))
          OR (a.attrelid='dp.store_operations'::regclass AND a.attname NOT IN
            ('restaurant_id','time_zone','accepting_orders','enforce_opening_hours',
             'weekly_schedule','holiday_exceptions','manual_state','manual_override_until')))
        AND has_column_privilege(role_oid,a.attrelid,a.attnum,'SELECT')
    )
  THEN RAISE EXCEPTION 'HML read profile violates least privilege'; END IF;
END $hml$;
