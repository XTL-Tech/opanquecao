BEGIN;
-- Issue exactly once on settlement or closing a CPF tab. Disabled by default.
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
 OR ord.subtotal_cents NOT BETWEEN 20 AND 1000000
 OR EXISTS(SELECT 1 FROM dp.reporting_order_exclusions e WHERE e.request_id=ord.request_id) THEN RETURN NULL; END IF;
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

CREATE OR REPLACE FUNCTION dp.wallet_on_settlement() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.status='delivered' AND NEW.payment_status='paid' AND NEW.account_subject IS NOT NULL THEN
  PERFORM dp.wallet_credit_order(NEW.request_id);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER dp_wallet_settlement AFTER INSERT OR UPDATE OF status,payment_status ON dp.orders
 FOR EACH ROW EXECUTE FUNCTION dp.wallet_on_settlement();
CREATE OR REPLACE FUNCTION dp.wallet_on_tab_close() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE ord_id uuid;
BEGIN
 IF OLD.state='open' AND NEW.state='closed' AND NEW.account_subject IS NOT NULL THEN
  FOR ord_id IN SELECT request_id FROM dp.orders WHERE comanda_id=NEW.id AND status='delivered' AND payment_status='paid' ORDER BY request_id LOOP
   PERFORM dp.wallet_credit_order(ord_id);
  END LOOP;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER dp_wallet_tab_close AFTER UPDATE OF state ON dp.comandas
 FOR EACH ROW EXECUTE FUNCTION dp.wallet_on_tab_close();
-- A rejected refund can make a settled purchase eligible again.
CREATE OR REPLACE FUNCTION dp.wallet_on_refund() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.state='rejected' AND OLD.state IS DISTINCT FROM NEW.state THEN
  PERFORM dp.wallet_credit_order(NEW.request_id);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER dp_wallet_refund AFTER UPDATE OF state ON dp.pix_refund_requests
 FOR EACH ROW EXECUTE FUNCTION dp.wallet_on_refund();
-- Preserve original entries; place the entire credit under review for any non-rejected refund.
-- No redemption until refund/reversal policy is separately approved.
CREATE OR REPLACE FUNCTION dp.wallet_snapshot(p_subject text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path='' AS $$
 WITH credits AS (
  SELECT w.*,o.ref_code,(EXISTS(SELECT 1 FROM dp.pix_refund_requests r WHERE r.request_id=w.order_id AND r.state<>'rejected')
   OR EXISTS(SELECT 1 FROM dp.reporting_order_exclusions e WHERE e.request_id=w.order_id)
   OR o.status<>'delivered' OR o.payment_status<>'paid') AS held
  FROM dp.wallet_ledger w JOIN dp.orders o ON o.request_id=w.order_id WHERE w.subject=p_subject
 )
 SELECT jsonb_build_object(
  'creditedCents',coalesce((SELECT sum(delta_cents)::text FROM credits WHERE NOT held),'0'),
  'heldCents',coalesce((SELECT sum(delta_cents)::text FROM credits WHERE held),'0'),
  'entries',coalesce((SELECT jsonb_agg(jsonb_build_object('id',v.id::text,'kind',v.kind,'cents',v.delta_cents,'date',v.created_at,'reference',v.ref_code,'held',v.held) ORDER BY v.id DESC)
    FROM (SELECT * FROM credits ORDER BY id DESC LIMIT 50) v),'[]'::jsonb),
  'redeemEnabled',false,'issuanceEnabled',coalesce((SELECT issuance_enabled AND starts_at<=now() FROM dp.wallet_policy WHERE id='panquecoins'),false))
 WHERE EXISTS(SELECT 1 FROM dp.customer_accounts a WHERE a.subject=p_subject AND a.cpf_hash IS NOT NULL);
$$;
REVOKE ALL ON FUNCTION dp.wallet_on_settlement(),dp.wallet_on_tab_close(),dp.wallet_on_refund(),dp.wallet_credit_order(uuid),dp.wallet_snapshot(text) FROM PUBLIC;
COMMIT;
