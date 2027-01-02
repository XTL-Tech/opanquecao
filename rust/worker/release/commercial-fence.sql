-- PROPOSAL / isolated rehearsal only. Does not install triggers, initialize
-- a live gate, issue credentials or activate a commercial deployment.
BEGIN;
CREATE SCHEMA xtl_cutover;
REVOKE ALL ON SCHEMA xtl_cutover FROM PUBLIC;
CREATE TABLE xtl_cutover.control(
 singleton boolean PRIMARY KEY CHECK(singleton),
 mode text NOT NULL CHECK(mode IN ('legacy','paused','rust')),
 revision bigint NOT NULL DEFAULT 1 CHECK(revision>=1),
 legacy_roles name[] NOT NULL CHECK(cardinality(legacy_roles)>0 AND array_position(legacy_roles,NULL) IS NULL),
 rust_roles name[] NOT NULL CHECK(cardinality(rust_roles)>0 AND array_position(rust_roles,NULL) IS NULL),
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 changed_by name NOT NULL DEFAULT session_user,
 CHECK(NOT (legacy_roles && rust_roles))
);
REVOKE ALL ON xtl_cutover.control FROM PUBLIC;

-- session_user, not current_user, so a SECURITY DEFINER routine cannot
-- accidentally impersonate the owner of the table. A shared row lock lives
-- until the writer transaction ends; the operator's UPDATE waits for it.
CREATE FUNCTION xtl_cutover.assert_writer() RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c xtl_cutover.control%ROWTYPE;
BEGIN
 SELECT * INTO c FROM xtl_cutover.control WHERE singleton FOR SHARE;
 IF NOT FOUND OR c.mode='paused' OR NOT (
   (c.mode='legacy' AND session_user=ANY(c.legacy_roles)) OR
   (c.mode='rust' AND session_user=ANY(c.rust_roles))
 ) THEN RAISE EXCEPTION 'commercial writer unavailable' USING ERRCODE='42501'; END IF;
 RETURN c.revision;
END;
$$;
CREATE FUNCTION xtl_cutover.guard_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_OP='TRUNCATE' THEN RAISE EXCEPTION 'commercial truncate denied' USING ERRCODE='42501'; END IF;
 PERFORM xtl_cutover.assert_writer();
 RETURN NULL;
END;
$$;

-- Only the owner running this explicit preparation may install a guard.
-- Start in legacy mode, with disjoint verified login identities already
-- configured. Existing table privileges are never modified here.
CREATE FUNCTION xtl_cutover.install_fence() RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE c xtl_cutover.control%ROWTYPE; t text;
BEGIN
 SELECT * INTO c FROM xtl_cutover.control WHERE singleton FOR UPDATE;
 IF NOT FOUND OR c.mode<>'legacy' OR c.revision<>1 THEN
   RAISE EXCEPTION 'initial legacy identity required';
 END IF;
 IF EXISTS(SELECT 1 FROM unnest(c.legacy_roles||c.rust_roles) AS a(role)
    LEFT JOIN pg_catalog.pg_roles r ON r.rolname=a.role
    WHERE r.oid IS NULL OR NOT r.rolcanlogin OR r.rolsuper) THEN
   RAISE EXCEPTION 'invalid application writer identity';
 END IF;
 FOREACH t IN ARRAY ARRAY['orders','order_events','xtl_order_outbox',
                          'xtl_order_telegram_receipts','telegram_nightly_reports'] LOOP
   EXECUTE format('CREATE TRIGGER xtl_commercial_fence BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON dp.%I FOR EACH STATEMENT EXECUTE FUNCTION xtl_cutover.guard_write()',t);
   EXECUTE format('ALTER TABLE dp.%I ENABLE ALWAYS TRIGGER xtl_commercial_fence',t);
 END LOOP;
END;
$$;

-- Authority proof used in the same transaction as a commercial write.
CREATE FUNCTION xtl_cutover.fence_complete() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT (SELECT count(*) FROM pg_catalog.pg_trigger t
      JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid
      JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='dp' AND c.relname IN ('orders','order_events','xtl_order_outbox',
        'xtl_order_telegram_receipts','telegram_nightly_reports')
      AND t.tgname='xtl_commercial_fence' AND t.tgenabled='A'
      AND t.tgfoid='xtl_cutover.guard_write()'::regprocedure AND t.tgtype=62)=5;
$$;

CREATE FUNCTION xtl_cutover.authorize_writer(p_revision bigint,p_database text,p_role text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c xtl_cutover.control%ROWTYPE;
BEGIN
 IF p_revision IS NULL OR p_revision<1 OR p_database IS DISTINCT FROM current_database()::text
    OR p_role IS DISTINCT FROM session_user::text THEN RETURN false; END IF;
 SELECT * INTO c FROM xtl_cutover.control WHERE singleton FOR SHARE;
 IF NOT FOUND OR c.mode<>'rust' OR c.revision<>p_revision
    OR NOT(session_user=ANY(c.rust_roles)) OR NOT xtl_cutover.fence_complete() THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_catalog.pg_roles WHERE rolname=session_user AND rolcanlogin
    AND NOT rolsuper AND NOT rolcreaterole AND NOT rolcreatedb AND NOT rolbypassrls) THEN RETURN false; END IF;
 -- Application logins must not inherit ownership of the order table.
 IF EXISTS(SELECT 1 FROM pg_catalog.pg_class t JOIN pg_catalog.pg_namespace n ON n.oid=t.relnamespace
   WHERE n.nspname='dp' AND t.relname='orders' AND pg_catalog.pg_has_role(session_user,t.relowner,'MEMBER')) THEN RETURN false; END IF;
 RETURN true;
END;
$$;

-- Explicit owner-only compare-and-swap; never transition directly between
-- active writers. Pausing drains transactions that already hold the guard.
-- External notification/webhook draining is a separate operational precondition.
CREATE FUNCTION xtl_cutover.transition(p_revision bigint,p_mode text) RETURNS boolean
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE n integer;
BEGIN
 IF p_revision IS NULL OR p_mode IS NULL OR p_mode NOT IN ('legacy','paused','rust') THEN RETURN false; END IF;
 IF NOT xtl_cutover.fence_complete() THEN RETURN false; END IF;
 UPDATE xtl_cutover.control SET mode=p_mode,revision=revision+1,
   changed_by=session_user,changed_at=clock_timestamp()
 WHERE singleton AND revision=p_revision AND (
   (mode IN ('legacy','rust') AND p_mode='paused') OR
   (mode='paused' AND p_mode IN ('legacy','rust'))
 );
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n=1;
END;
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA xtl_cutover FROM PUBLIC;
COMMIT;
