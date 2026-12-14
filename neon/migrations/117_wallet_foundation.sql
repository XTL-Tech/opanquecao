-- PanqueCoins v2: accounting foundation only. No triggers issuing money, no checkout discount.
BEGIN;
CREATE TABLE dp.wallet_policy (
 id text PRIMARY KEY CHECK(id='panquecoins'),
 issuance_enabled boolean NOT NULL DEFAULT false,
 starts_at timestamptz,
 CHECK(NOT issuance_enabled OR starts_at IS NOT NULL)
);
INSERT INTO dp.wallet_policy(id) VALUES('panquecoins');
CREATE TABLE dp.wallet_ledger (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 subject text NOT NULL REFERENCES dp.customer_accounts(subject),
 order_id uuid NOT NULL REFERENCES dp.orders(request_id),
 kind text NOT NULL CHECK(kind='purchase_credit'),
 base_cents integer NOT NULL CHECK(base_cents BETWEEN 20 AND 1000000),
 delta_cents integer NOT NULL CHECK(delta_cents>0 AND delta_cents=base_cents/20),
 policy_version text NOT NULL CHECK(policy_version='cashback-5-v1'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(order_id,kind)
);
CREATE INDEX dp_wallet_subject_recent ON dp.wallet_ledger(subject,id DESC);
ALTER TABLE dp.wallet_policy ENABLE ROW LEVEL SECURITY;
ALTER TABLE dp.wallet_ledger ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON dp.wallet_policy,dp.wallet_ledger FROM PUBLIC;
CREATE FUNCTION dp.wallet_immutable() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 RAISE EXCEPTION 'Ledger append-only: alteração não permitida';
END $$;
CREATE TRIGGER dp_wallet_immutable BEFORE UPDATE OR DELETE ON dp.wallet_ledger FOR EACH ROW EXECUTE FUNCTION dp.wallet_immutable();
-- Internal QA foundation: no API calls this writer and no automatic issuance.
CREATE FUNCTION dp.wallet_credit_order(p_order uuid)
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
 IF EXISTS(SELECT 1 FROM dp.pix_refund_requests r WHERE r.request_id=ord.request_id AND r.state<>'rejected') THEN RETURN NULL; END IF;
 INSERT INTO dp.wallet_ledger(subject,order_id,kind,base_cents,delta_cents,policy_version)
 VALUES(ord.account_subject,ord.request_id,'purchase_credit',ord.subtotal_cents,ord.subtotal_cents/20,'cashback-5-v1')
 ON CONFLICT(order_id,kind) DO NOTHING RETURNING id INTO credit_id;
 IF credit_id IS NULL THEN SELECT id INTO credit_id FROM dp.wallet_ledger WHERE order_id=ord.request_id AND kind='purchase_credit' AND subject=ord.account_subject; END IF;
 RETURN credit_id;
END $$;
CREATE FUNCTION dp.wallet_snapshot(p_subject text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object(
  'creditedCents',coalesce((SELECT sum(w.delta_cents)::text FROM dp.wallet_ledger w WHERE w.subject=p_subject),'0'),
  'entries',coalesce((SELECT jsonb_agg(jsonb_build_object('id',v.id::text,'kind',v.kind,'cents',v.delta_cents,'date',v.created_at,'reference',v.ref_code) ORDER BY v.id DESC)
     FROM (SELECT w.id,w.kind,w.delta_cents,w.created_at,o.ref_code FROM dp.wallet_ledger w JOIN dp.orders o ON o.request_id=w.order_id WHERE w.subject=p_subject ORDER BY w.id DESC LIMIT 50) v),'[]'::jsonb),
  'redeemEnabled',false,'issuanceEnabled',false)
 WHERE EXISTS(SELECT 1 FROM dp.customer_accounts a WHERE a.subject=p_subject AND a.cpf_hash IS NOT NULL);
$$;
REVOKE ALL ON FUNCTION dp.wallet_immutable(),dp.wallet_credit_order(uuid),dp.wallet_snapshot(text) FROM PUBLIC;
COMMIT;
