-- Proposed migration: apply ONLY after integration tests and production review.
-- Functions are deliberately not executable by PUBLIC.
BEGIN;
CREATE SCHEMA IF NOT EXISTS xtl_notify;
REVOKE ALL ON SCHEMA xtl_notify FROM PUBLIC;
CREATE OR REPLACE FUNCTION xtl_notify.claim_order()
RETURNS TABLE(request_id uuid,ref_code text,items jsonb,fulfillment jsonb,subtotal_cents integer,delivery_fee_cents integer,contact_name text)
LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  WITH candidate AS (
    SELECT q.request_id FROM dp.xtl_order_outbox q
    JOIN dp.orders o ON o.request_id=q.request_id
    WHERE q.state='pending' AND q.event_type='order_registered'
      AND o.status='awaiting_acceptance' AND o.telegram_state='pending'
    ORDER BY q.created_at,q.request_id LIMIT 1 FOR UPDATE OF q SKIP LOCKED
  ), claimed AS (
    UPDATE dp.xtl_order_outbox q SET state='claimed',claimed_at=clock_timestamp(),attempts=q.attempts+1
    FROM candidate c WHERE q.request_id=c.request_id AND q.event_type='order_registered'
    RETURNING q.request_id
  )
  SELECT o.request_id,o.ref_code,o.items,o.fulfillment,o.subtotal_cents,o.delivery_fee_cents,o.contact_name
  FROM dp.orders o JOIN claimed c ON c.request_id=o.request_id;
$$;
CREATE OR REPLACE FUNCTION xtl_notify.finish_order(p_id uuid,p_result text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF p_result NOT IN ('sent','uncertain') OR p_result IS NULL THEN RETURN false; END IF;
  UPDATE dp.xtl_order_outbox SET state=p_result,sent_at=CASE WHEN p_result='sent' THEN clock_timestamp() ELSE NULL END
    WHERE request_id=p_id AND event_type='order_registered' AND state='claimed';
  IF NOT FOUND THEN RETURN false; END IF;
  UPDATE dp.orders SET telegram_state=p_result WHERE request_id=p_id AND telegram_state='pending';
  IF NOT FOUND THEN RAISE EXCEPTION 'order notification state conflict'; END IF;
  RETURN true;
END;
$$;
CREATE OR REPLACE FUNCTION xtl_notify.expire_claims()
RETURNS bigint LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  WITH stale AS (
    UPDATE dp.xtl_order_outbox SET state='uncertain'
    WHERE event_type='order_registered' AND state='claimed' AND claimed_at < clock_timestamp()-interval '2 minutes'
    RETURNING request_id
  ), updated AS (
    UPDATE dp.orders o SET telegram_state='uncertain' FROM stale s
    WHERE o.request_id=s.request_id AND o.telegram_state='pending' RETURNING o.request_id
  ) SELECT count(*) FROM updated;
$$;
REVOKE ALL ON FUNCTION xtl_notify.claim_order() FROM PUBLIC;
REVOKE ALL ON FUNCTION xtl_notify.finish_order(uuid,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION xtl_notify.expire_claims() FROM PUBLIC;
COMMIT;
