-- Qualification only: exact-ID digital notification claim. The already
-- committed order is never substituted by the oldest unrelated queued order.
BEGIN;
CREATE FUNCTION xtl_notify.claim_digital(p_id uuid)
RETURNS TABLE(request_id uuid,ref_code text,items jsonb,fulfillment jsonb,subtotal_cents integer,delivery_fee_cents integer)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 WITH candidate AS (
   SELECT q.request_id FROM dp.xtl_order_outbox q JOIN dp.orders o ON o.request_id=q.request_id
   WHERE q.request_id=p_id AND q.event_type='order_registered' AND q.state='pending'
     AND o.origin='site' AND o.status='awaiting_acceptance' AND o.telegram_state='pending'
   FOR UPDATE OF q SKIP LOCKED
 ), claimed AS (
   UPDATE dp.xtl_order_outbox q SET state='claimed',claimed_at=clock_timestamp(),attempts=q.attempts+1
   FROM candidate c WHERE q.request_id=c.request_id AND q.event_type='order_registered'
   RETURNING q.request_id
 )
 SELECT o.request_id,o.ref_code,o.items,o.fulfillment,o.subtotal_cents,o.delivery_fee_cents
 FROM dp.orders o JOIN claimed c ON c.request_id=o.request_id;
$$;
REVOKE ALL ON FUNCTION xtl_notify.claim_digital(uuid) FROM PUBLIC;
COMMIT;
