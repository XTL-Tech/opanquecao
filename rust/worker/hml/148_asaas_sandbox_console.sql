-- Standalone sandbox sessions only; no access to real orders or payments.
BEGIN;
CREATE SCHEMA xtl_asaas_console;
REVOKE ALL ON SCHEMA xtl_asaas_console FROM PUBLIC;
CREATE FUNCTION xtl_asaas_console.admin(p_actor text,p_email text) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM dp.staff WHERE user_id=p_actor AND active AND role='admin' AND lower(email)=lower(p_email));
$$;
CREATE FUNCTION xtl_asaas_console.history(p_actor text,p_email text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE recent jsonb; events jsonb;
BEGIN
 IF NOT xtl_asaas_console.admin(p_actor,p_email) THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.created_at DESC),'[]'::jsonb) INTO recent FROM (
   SELECT id,provider_checkout_id,external_ref,scenario,status,reviewed_at,amount_cents,created_at,changed_at
   FROM dp.asaas_sandbox WHERE created_by=p_actor AND order_id IS NULL ORDER BY created_at DESC LIMIT 10) s;
 SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY e.processed_at DESC),'[]'::jsonb) INTO events FROM (
   SELECT e.event_type,e.processed_at,s.external_ref,s.scenario,s.status
   FROM dp.asaas_events e JOIN dp.asaas_sandbox s ON s.provider_checkout_id=e.provider_checkout_id
   WHERE s.created_by=p_actor AND s.order_id IS NULL ORDER BY e.processed_at DESC LIMIT 30) e;
 RETURN jsonb_build_object('status',200,'recent',recent,'events',events);
END;
$$;
CREATE FUNCTION xtl_asaas_console.claim(p_actor text,p_email text,p_scenario text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE old dp.asaas_sandbox%ROWTYPE; created dp.asaas_sandbox%ROWTYPE;
BEGIN
 PERFORM 1 FROM dp.staff WHERE user_id=p_actor AND active AND role='admin' AND lower(email)=lower(p_email) FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_scenario IS NULL OR p_scenario NOT IN ('pix','credit_card','both') THEN RETURN jsonb_build_object('status',400); END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('asaas-console:'||p_actor||':'||p_scenario,0));
 SELECT * INTO old FROM dp.asaas_sandbox WHERE created_by=p_actor AND order_id IS NULL AND scenario=p_scenario AND
  ((status IN ('creating','uncertain') AND reviewed_at IS NULL) OR
   (status NOT IN ('creating','uncertain') AND created_at>now()-interval '10 minutes'))
 ORDER BY (status NOT IN ('creating','uncertain')),created_at DESC LIMIT 1 FOR UPDATE;
 IF FOUND THEN
   IF old.status='active' AND old.provider_checkout_id IS NOT NULL THEN
      RETURN jsonb_build_object('status',200,'provider_id',old.provider_checkout_id);
   END IF;
   IF old.status='creating' AND old.created_at<now()-interval '2 minutes' THEN
      UPDATE dp.asaas_sandbox SET status='uncertain',changed_at=clock_timestamp() WHERE id=old.id AND status='creating';
   END IF;
   RETURN jsonb_build_object('status',409);
 END IF;
 INSERT INTO dp.asaas_sandbox(external_ref,amount_cents,created_by,scenario)
 VALUES('dp-sandbox-'||gen_random_uuid()::text,500,p_actor,p_scenario) RETURNING * INTO created;
 RETURN jsonb_build_object('status',201,'id',created.id,'external_ref',created.external_ref,'amount_cents',created.amount_cents);
END;
$$;
CREATE FUNCTION xtl_asaas_console.finish(p_actor text,p_email text,p_id uuid,p_state text,p_provider text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM 1 FROM dp.staff WHERE user_id=p_actor AND active AND role='admin' AND lower(email)=lower(p_email) FOR SHARE;
 IF NOT FOUND OR p_id IS NULL OR p_state IS NULL OR p_state NOT IN ('active','uncertain') OR
  (p_state='active' AND (p_provider IS NULL OR p_provider !~ '^[A-Za-z0-9_-]{5,200}$')) OR
  (p_state='uncertain' AND p_provider IS NOT NULL) THEN RETURN false; END IF;
 UPDATE dp.asaas_sandbox SET status=p_state,provider_checkout_id=p_provider,changed_at=clock_timestamp()
 WHERE id=p_id AND created_by=p_actor AND order_id IS NULL AND status='creating';
 RETURN FOUND;
END;
$$;
CREATE FUNCTION xtl_asaas_console.confirm_absent(p_actor text,p_email text,p_id uuid,p_confirmation text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM 1 FROM dp.staff WHERE user_id=p_actor AND active AND role='admin' AND lower(email)=lower(p_email) FOR SHARE;
 IF NOT FOUND OR p_id IS NULL OR p_confirmation IS DISTINCT FROM 'CONFIRMO_AUSENCIA_NO_ASAAS' THEN RETURN false; END IF;
 UPDATE dp.asaas_sandbox SET reviewed_at=clock_timestamp(),reviewed_by=p_actor,review_note='verified_absent_by_manager',changed_at=clock_timestamp()
 WHERE id=p_id AND created_by=p_actor AND order_id IS NULL AND status='uncertain' AND reviewed_at IS NULL
  AND provider_checkout_id IS NULL AND created_at<now()-interval '2 minutes';
 RETURN FOUND;
END;
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA xtl_asaas_console FROM PUBLIC;
COMMIT;
