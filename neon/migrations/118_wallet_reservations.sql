-- Internal accounting primitives. Never enable before checkout, cash and refund reconciliation.
BEGIN;
ALTER TABLE dp.wallet_policy ADD COLUMN redemption_enabled boolean NOT NULL DEFAULT false CHECK(NOT redemption_enabled OR issuance_enabled);
CREATE TABLE dp.wallet_reservations (
 id uuid PRIMARY KEY,
 subject text NOT NULL REFERENCES dp.customer_accounts(subject),
 order_id uuid NOT NULL UNIQUE REFERENCES dp.orders(request_id),
 amount_cents integer NOT NULL CHECK(amount_cents BETWEEN 1 AND 1000000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 CHECK(expires_at>created_at)
);
CREATE TABLE dp.wallet_reservation_events (
 reservation_id uuid PRIMARY KEY REFERENCES dp.wallet_reservations(id),
 kind text NOT NULL CHECK(kind IN ('capture','release')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE dp.wallet_reversals (
 credit_id bigint PRIMARY KEY REFERENCES dp.wallet_ledger(id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 reason text NOT NULL CHECK(reason='confirmed_full_refund')
);
CREATE INDEX dp_wallet_reservations_subject ON dp.wallet_reservations(subject,expires_at);
ALTER TABLE dp.wallet_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE dp.wallet_reservation_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE dp.wallet_reversals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON dp.wallet_reservations,dp.wallet_reservation_events,dp.wallet_reversals FROM PUBLIC;
CREATE TRIGGER dp_wallet_reservations_immutable BEFORE UPDATE OR DELETE ON dp.wallet_reservations FOR EACH ROW EXECUTE FUNCTION dp.wallet_immutable();
CREATE TRIGGER dp_wallet_reservation_events_immutable BEFORE UPDATE OR DELETE ON dp.wallet_reservation_events FOR EACH ROW EXECUTE FUNCTION dp.wallet_immutable();
CREATE TRIGGER dp_wallet_reversals_immutable BEFORE UPDATE OR DELETE ON dp.wallet_reversals FOR EACH ROW EXECUTE FUNCTION dp.wallet_immutable();

-- Gross credits, captured debits, reversed credits and unexpired holds are independently auditable.
CREATE FUNCTION dp.wallet_totals(p_subject text)
RETURNS TABLE(credits bigint,debits bigint,reversals bigint,held bigint,net bigint,available bigint,refund_hold boolean)
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH c AS (SELECT coalesce(sum(delta_cents),0)::bigint AS n FROM dp.wallet_ledger WHERE subject=p_subject),
 d AS (SELECT coalesce(sum(r.amount_cents),0)::bigint AS n FROM dp.wallet_reservations r JOIN dp.wallet_reservation_events e ON e.reservation_id=r.id WHERE r.subject=p_subject AND e.kind='capture'),
 v AS (SELECT coalesce(sum(w.delta_cents),0)::bigint AS n FROM dp.wallet_ledger w JOIN dp.wallet_reversals x ON x.credit_id=w.id WHERE w.subject=p_subject),
 h AS (SELECT coalesce(sum(r.amount_cents),0)::bigint AS n FROM dp.wallet_reservations r LEFT JOIN dp.wallet_reservation_events e ON e.reservation_id=r.id WHERE r.subject=p_subject AND e.reservation_id IS NULL AND r.expires_at>statement_timestamp()),
 f AS (SELECT EXISTS(SELECT 1 FROM dp.wallet_ledger w JOIN dp.pix_refund_requests x ON x.request_id=w.order_id LEFT JOIN dp.wallet_reversals z ON z.credit_id=w.id WHERE w.subject=p_subject AND z.credit_id IS NULL AND x.state<>'rejected') AS blocked)
 SELECT c.n,d.n,v.n,h.n,c.n-d.n-v.n,CASE WHEN f.blocked THEN 0 ELSE greatest(0,c.n-d.n-v.n-h.n) END,f.blocked FROM c,d,v,h,f;
$$;
CREATE FUNCTION dp.wallet_reserve(p_subject text,p_order uuid,p_id uuid,p_cents integer)
RETURNS uuid LANGUAGE plpgsql SET search_path='' AS $$
DECLARE ord dp.orders%ROWTYPE; r dp.wallet_reservations%ROWTYPE; bal bigint; moment timestamptz;
BEGIN
 IF p_subject IS NULL OR p_id IS NULL OR p_cents IS NULL OR p_cents<1 THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM dp.wallet_policy WHERE id='panquecoins' AND issuance_enabled AND redemption_enabled FOR SHARE) THEN RETURN NULL; END IF;
 SELECT * INTO ord FROM dp.orders WHERE request_id=p_order FOR UPDATE;
 IF NOT FOUND OR ord.account_subject IS DISTINCT FROM p_subject OR ord.payment_status<>'pending' OR ord.status NOT IN ('pending_customer','awaiting_acceptance','accepted') OR p_cents>ord.subtotal_cents THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM dp.customer_accounts a WHERE a.subject=p_subject AND a.cpf_hash IS NOT NULL) OR EXISTS(SELECT 1 FROM dp.customers c WHERE c.id=ord.customer_id AND c.account_subject IS NOT NULL AND c.account_subject<>p_subject) THEN RETURN NULL; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_subject,117118));
 SELECT * INTO r FROM dp.wallet_reservations WHERE order_id=p_order;
 IF FOUND THEN
  IF r.id=p_id AND r.subject=p_subject AND r.amount_cents=p_cents AND r.expires_at>clock_timestamp() AND NOT EXISTS(SELECT 1 FROM dp.wallet_reservation_events WHERE reservation_id=r.id) THEN RETURN r.id; END IF;
  RETURN NULL;
 END IF;
 IF EXISTS(SELECT 1 FROM dp.wallet_reservations WHERE id=p_id) OR EXISTS(SELECT 1 FROM dp.wallet_ledger WHERE order_id=p_order) OR EXISTS(SELECT 1 FROM dp.pix_refund_requests WHERE request_id=p_order AND state<>'rejected') THEN RETURN NULL; END IF;
 SELECT available INTO bal FROM dp.wallet_totals(p_subject);
 IF bal<p_cents THEN RETURN NULL; END IF;
 moment:=clock_timestamp();
 INSERT INTO dp.wallet_reservations(id,subject,order_id,amount_cents,created_at,expires_at) VALUES(p_id,p_subject,p_order,p_cents,moment,moment+interval '15 minutes') ON CONFLICT DO NOTHING;
 IF NOT FOUND THEN RETURN NULL; END IF;
 RETURN p_id;
END $$;
-- Accounting-only settlement; no external caller, no discounts or cash mutations.
CREATE FUNCTION dp.wallet_capture(p_subject text,p_id uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE r dp.wallet_reservations%ROWTYPE; ord dp.orders%ROWTYPE; k text; bal record;
BEGIN
 SELECT * INTO r FROM dp.wallet_reservations WHERE id=p_id AND subject=p_subject;
 IF NOT FOUND THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM dp.wallet_policy WHERE id='panquecoins' AND issuance_enabled AND redemption_enabled FOR SHARE) THEN RETURN false; END IF;
 SELECT * INTO ord FROM dp.orders WHERE request_id=r.order_id FOR UPDATE;
 IF NOT FOUND OR ord.account_subject IS DISTINCT FROM p_subject THEN RETURN false; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_subject,117118));
 SELECT kind INTO k FROM dp.wallet_reservation_events WHERE reservation_id=r.id;
 IF FOUND THEN RETURN k='capture'; END IF;
 IF r.expires_at<=clock_timestamp() OR ord.status<>'delivered' OR ord.payment_status<>'paid' OR r.amount_cents>ord.subtotal_cents THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM dp.pix_refund_requests WHERE request_id=ord.request_id AND state<>'rejected') THEN RETURN false; END IF;
 SELECT * INTO bal FROM dp.wallet_totals(p_subject);
 IF bal.refund_hold OR bal.net<bal.held OR bal.net<r.amount_cents THEN RETURN false; END IF;
 INSERT INTO dp.wallet_reservation_events(reservation_id,kind) VALUES(r.id,'capture');
 RETURN true;
END $$;
CREATE FUNCTION dp.wallet_release(p_subject text,p_id uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE r dp.wallet_reservations%ROWTYPE; k text;
BEGIN
 SELECT * INTO r FROM dp.wallet_reservations WHERE id=p_id AND subject=p_subject;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_subject,117118));
 SELECT kind INTO k FROM dp.wallet_reservation_events WHERE reservation_id=r.id;
 IF FOUND THEN RETURN k='release'; END IF;
 INSERT INTO dp.wallet_reservation_events(reservation_id,kind) VALUES(r.id,'release');
 RETURN true;
END $$;
-- Only confirmed full refunds. Partial, uncertain or unconfirmed events freeze spendable balance.
CREATE FUNCTION dp.wallet_reverse_full(p_order uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE ord dp.orders%ROWTYPE; w dp.wallet_ledger%ROWTYPE; refunded bigint;
BEGIN
 SELECT * INTO ord FROM dp.orders WHERE request_id=p_order FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO w FROM dp.wallet_ledger WHERE order_id=p_order;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(w.subject,117118));
 IF EXISTS(SELECT 1 FROM dp.wallet_reversals WHERE credit_id=w.id) THEN RETURN true; END IF;
 IF ord.payment_method IS DISTINCT FROM 'pix' OR ord.subtotal_cents<>w.base_cents THEN RETURN false; END IF;
 SELECT coalesce(sum(amount_cents),0) INTO refunded FROM dp.pix_refund_requests WHERE request_id=p_order AND state='confirmed';
 IF refunded<>ord.subtotal_cents+coalesce(ord.delivery_fee_cents,0) THEN RETURN false; END IF;
 INSERT INTO dp.wallet_reversals(credit_id,reason) VALUES(w.id,'confirmed_full_refund');
 RETURN true;
END $$;
CREATE OR REPLACE FUNCTION dp.wallet_credit_order(p_order uuid)
RETURNS bigint LANGUAGE plpgsql SET search_path='' AS $$
DECLARE cfg dp.wallet_policy%ROWTYPE; ord dp.orders%ROWTYPE; member dp.customer_accounts%ROWTYPE; credit_id bigint;
BEGIN
 SELECT * INTO cfg FROM dp.wallet_policy WHERE id='panquecoins' AND issuance_enabled FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO ord FROM dp.orders WHERE request_id=p_order FOR UPDATE;
 IF NOT FOUND OR ord.account_subject IS NULL OR ord.status<>'delivered' OR ord.payment_status<>'paid'
 OR ord.created_at<cfg.starts_at OR ord.settled_business_date IS NULL
 OR ord.settled_business_date<(cfg.starts_at AT TIME ZONE 'America/Sao_Paulo')::date
 OR ord.subtotal_cents<20 THEN RETURN NULL; END IF;
 SELECT * INTO member FROM dp.customer_accounts WHERE subject=ord.account_subject AND cpf_hash IS NOT NULL FOR SHARE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF EXISTS(SELECT 1 FROM dp.customers c WHERE c.id=ord.customer_id AND c.account_subject IS NOT NULL AND c.account_subject<>ord.account_subject) THEN RETURN NULL; END IF;
 IF ord.comanda_id IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM dp.comandas t WHERE t.id=ord.comanda_id AND t.customer_id=ord.customer_id AND t.account_subject=ord.account_subject AND t.state='closed' AND t.closed_at>=cfg.starts_at AND ord.fulfillment->>'type'='table') THEN RETURN NULL; END IF;
 ELSIF ord.fulfillment->>'type' NOT IN ('delivery','pickup') OR ord.fulfillment->>'type' IS NULL THEN RETURN NULL;
 END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(ord.account_subject,117118));
 IF EXISTS(SELECT 1 FROM dp.wallet_reservations r WHERE r.order_id=p_order) THEN RETURN NULL; END IF;
 IF EXISTS(SELECT 1 FROM dp.pix_refund_requests r WHERE r.request_id=ord.request_id AND r.state<>'rejected') THEN RETURN NULL; END IF;
 INSERT INTO dp.wallet_ledger(subject,order_id,kind,base_cents,delta_cents,policy_version)
 VALUES(ord.account_subject,ord.request_id,'purchase_credit',ord.subtotal_cents,ord.subtotal_cents/20,'cashback-5-v1')
 ON CONFLICT(order_id,kind) DO NOTHING RETURNING id INTO credit_id;
 IF credit_id IS NULL THEN SELECT id INTO credit_id FROM dp.wallet_ledger WHERE order_id=ord.request_id AND kind='purchase_credit' AND subject=ord.account_subject; END IF;
 RETURN credit_id;
END $$;

-- Customer-facing accounting projection: no spendable balance promised while disabled.
CREATE OR REPLACE FUNCTION dp.wallet_snapshot(p_subject text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object(
  'creditedCents',t.credits::text,'debitedCents',t.debits::text,'reversedCents',t.reversals::text,'reservedCents',t.held::text,
  'balanceCents',greatest(0,t.net)::text,'adjustmentPending',t.refund_hold OR t.net<0,
  'entries',coalesce((SELECT jsonb_agg(jsonb_build_object('id',v.id,'kind',v.kind,'cents',v.cents,'date',v.moment,'reference',v.ref_code) ORDER BY v.moment DESC,v.id DESC)
   FROM (
    SELECT e.* FROM (
      SELECT 'credit:'||w.id AS id,'purchase_credit'::text AS kind,w.delta_cents AS cents,w.created_at AS moment,o.ref_code FROM dp.wallet_ledger w JOIN dp.orders o ON o.request_id=w.order_id WHERE w.subject=p_subject
      UNION ALL
      SELECT 'capture:'||r.id,'redemption_debit',r.amount_cents,e.created_at,o.ref_code FROM dp.wallet_reservations r JOIN dp.wallet_reservation_events e ON e.reservation_id=r.id AND e.kind='capture' JOIN dp.orders o ON o.request_id=r.order_id WHERE r.subject=p_subject
      UNION ALL
      SELECT 'reversal:'||w.id,'credit_reversal',w.delta_cents,x.created_at,o.ref_code FROM dp.wallet_ledger w JOIN dp.wallet_reversals x ON x.credit_id=w.id JOIN dp.orders o ON o.request_id=w.order_id WHERE w.subject=p_subject
    ) e ORDER BY e.moment DESC,e.id DESC LIMIT 50
   ) v),'[]'::jsonb),
  'redeemEnabled',false,'issuanceEnabled',false)
 FROM dp.wallet_totals(p_subject) t
 WHERE EXISTS(SELECT 1 FROM dp.customer_accounts a WHERE a.subject=p_subject AND a.cpf_hash IS NOT NULL);
$$;
REVOKE ALL ON FUNCTION dp.wallet_snapshot(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION dp.wallet_totals(text),dp.wallet_reserve(text,uuid,uuid,integer),dp.wallet_capture(text,uuid),dp.wallet_release(text,uuid),dp.wallet_reverse_full(uuid) FROM PUBLIC;
COMMIT;
