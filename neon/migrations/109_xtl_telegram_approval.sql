-- Proposed: provision a dedicated service login only after homologation.
BEGIN;
CREATE SCHEMA IF NOT EXISTS xtl_approval;
REVOKE ALL ON SCHEMA xtl_approval FROM PUBLIC;
CREATE OR REPLACE FUNCTION xtl_approval.decide(p_id uuid,p_actor text,p_decision text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE changed integer;
BEGIN
 IF p_decision IS NULL OR p_decision NOT IN ('accept','reject') THEN RETURN false; END IF;
 PERFORM 1 FROM dp.staff WHERE user_id=p_actor AND active=true AND role IN ('admin','manager') FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 UPDATE dp.orders SET status=CASE WHEN p_decision='accept' THEN 'accepted' ELSE 'cancelled' END,
 accepted_at=CASE WHEN p_decision='accept' THEN now() ELSE accepted_at END,
 updated_by=p_actor,updated_at=now()
 WHERE request_id=p_id AND origin='site' AND telegram_state='sent'
 AND status IN ('pending_customer','awaiting_acceptance')
 AND fulfillment->>'type' IN ('delivery','pickup','table')
 AND ((p_decision='accept' AND (fulfillment->>'type'<>'delivery' OR delivery_fee_cents IS NOT NULL))
      OR (p_decision='reject' AND payment_status='pending'));
 GET DIAGNOSTICS changed = ROW_COUNT;
 RETURN changed=1;
END;
$$;
REVOKE ALL ON FUNCTION xtl_approval.decide(uuid,text,text) FROM PUBLIC;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='xtl_approval_access') THEN
 CREATE ROLE xtl_approval_access NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
 END IF;
END $$;
GRANT USAGE ON SCHEMA xtl_approval TO xtl_approval_access;
GRANT EXECUTE ON FUNCTION xtl_approval.decide(uuid,text,text) TO xtl_approval_access;
COMMIT;
