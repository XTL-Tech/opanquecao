-- Proposed least-privilege boundary, to be applied only after integration review.
-- Run with the database migration owner, never the API login.
BEGIN;
CREATE SCHEMA IF NOT EXISTS xtl_checkout;
REVOKE ALL ON SCHEMA xtl_checkout FROM PUBLIC;

-- Lock the actual authoritative rows without granting UPDATE on prices or hours.
CREATE OR REPLACE FUNCTION xtl_checkout.lock_sources()
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
    PERFORM 1 FROM dp.store_operations WHERE restaurant_id='opanquecao' FOR SHARE;
    IF NOT FOUND THEN RETURN false; END IF;
    PERFORM 1 FROM dp.catalog WHERE id='opanquecao' FOR SHARE;
    RETURN FOUND;
END;
$$;

-- The caller is the authenticated application service, not an end user.
-- Return only the requested account's contact validation, not its CPF hash.
CREATE OR REPLACE FUNCTION xtl_checkout.profile(p_subject text)
RETURNS TABLE(name text,phone text,has_cpf boolean)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
    SELECT a.name,a.phone,(a.cpf_hash IS NOT NULL AND length(a.cpf_hash)>0)
    FROM dp.customer_accounts a WHERE a.subject=p_subject FOR SHARE;
$$;
CREATE OR REPLACE FUNCTION xtl_checkout.account_customer(p_subject text,p_name text)
RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
    INSERT INTO dp.customers(name,phone,account_subject)
    VALUES(p_name,NULL,p_subject)
    ON CONFLICT(account_subject) DO UPDATE SET name=excluded.name,updated_at=now()
    RETURNING id;
$$;
CREATE OR REPLACE FUNCTION xtl_checkout.phone_customer(p_name text,p_phone text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result uuid;
BEGIN
    INSERT INTO dp.customers(name,phone) VALUES(p_name,p_phone) ON CONFLICT(phone) DO NOTHING;
    SELECT id INTO result FROM dp.customers WHERE phone=p_phone AND account_subject IS NULL;
    RETURN result;
END;
$$;
CREATE OR REPLACE FUNCTION xtl_checkout.guest_customer(p_id uuid,p_name text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result uuid;
BEGIN
    INSERT INTO dp.customers(id,name,phone) VALUES(p_id,p_name,NULL) ON CONFLICT(id) DO NOTHING;
    SELECT id INTO result FROM dp.customers WHERE id=p_id AND name=p_name AND phone IS NULL AND account_subject IS NULL;
    RETURN result;
END;
$$;
CREATE OR REPLACE FUNCTION xtl_checkout.replay(p_id uuid)
RETURNS TABLE(payload_sha256 text,account_subject text,ref_code text,telegram_state text,payment_status text,status text,delivery_fee_cents integer)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
    SELECT o.payload_sha256,o.account_subject,o.ref_code,o.telegram_state,o.payment_status,o.status,o.delivery_fee_cents
    FROM dp.orders o WHERE o.request_id=p_id;
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA xtl_checkout FROM PUBLIC;

-- Group roles carry no login credentials; provision distinct service logins later.
DO $$
BEGIN
    IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='xtl_checkout_access') THEN
        CREATE ROLE xtl_checkout_access NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    END IF;
    IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='xtl_notify_access') THEN
        CREATE ROLE xtl_notify_access NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    END IF;
END;
$$;
GRANT USAGE ON SCHEMA dp,xtl_checkout TO xtl_checkout_access;
GRANT SELECT(id,data,revision) ON dp.catalog TO xtl_checkout_access;
GRANT SELECT(restaurant_id,time_zone,accepting_orders,enforce_opening_hours,weekly_schedule,holiday_exceptions,manual_state,manual_override_until) ON dp.store_operations TO xtl_checkout_access;
GRANT INSERT(request_id,ref_code,customer_id,origin,status,telegram_state,items,fulfillment,note,subtotal_cents,delivery_fee_cents,payload_sha256,account_subject,contact_name,contact_phone) ON dp.orders TO xtl_checkout_access;
GRANT SELECT(request_id) ON dp.orders TO xtl_checkout_access;
GRANT INSERT(request_id,actor_id,next_status,next_payment) ON dp.order_events TO xtl_checkout_access;
GRANT INSERT(request_id,event_type) ON dp.xtl_order_outbox TO xtl_checkout_access;
GRANT EXECUTE ON FUNCTION xtl_checkout.lock_sources(),xtl_checkout.profile(text),xtl_checkout.account_customer(text,text),xtl_checkout.phone_customer(text,text),xtl_checkout.guest_customer(uuid,text),xtl_checkout.replay(uuid) TO xtl_checkout_access;
GRANT USAGE ON SCHEMA xtl_notify TO xtl_notify_access;
GRANT EXECUTE ON FUNCTION xtl_notify.claim_order(),xtl_notify.finish_order(uuid,text),xtl_notify.expire_claims() TO xtl_notify_access;
COMMIT;
