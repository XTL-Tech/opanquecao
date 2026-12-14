BEGIN;
-- Exclusions are a reporting scope, not deletion or financial reversal.
CREATE TABLE IF NOT EXISTS dp.reporting_order_exclusions (
 request_id uuid PRIMARY KEY REFERENCES dp.orders(request_id),
 excluded_at timestamptz NOT NULL DEFAULT now(),
 reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 160)
);
CREATE OR REPLACE VIEW dp.reporting_orders AS
 SELECT o.* FROM dp.orders o
 WHERE NOT EXISTS (SELECT 1 FROM dp.reporting_order_exclusions e WHERE e.request_id=o.request_id);
REVOKE ALL ON dp.reporting_order_exclusions,dp.reporting_orders FROM PUBLIC;
COMMIT;
