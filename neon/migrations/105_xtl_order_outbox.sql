-- PROPOSED migration. Do not apply to the commercial database until QA, role
-- review and the actual notification worker have passed. No demo data.
BEGIN;
CREATE TABLE IF NOT EXISTS dp.xtl_order_outbox (
    request_id uuid NOT NULL REFERENCES dp.orders(request_id),
    event_type text NOT NULL CHECK(event_type='order_registered'),
    state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','claimed','sent','uncertain')),
    attempts integer NOT NULL DEFAULT 0 CHECK(attempts>=0),
    created_at timestamptz NOT NULL DEFAULT now(),
    claimed_at timestamptz,
    sent_at timestamptz,
    PRIMARY KEY(request_id,event_type)
);
CREATE INDEX IF NOT EXISTS xtl_order_outbox_pending ON dp.xtl_order_outbox(created_at) WHERE state='pending';
REVOKE ALL ON dp.xtl_order_outbox FROM PUBLIC;
COMMIT;
