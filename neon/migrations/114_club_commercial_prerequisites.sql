-- Additive prerequisites for the informational ranking on the older commercial schema.
-- No cashback trigger, fiscal issuance, refund execution, customer linking or historical backfill.
BEGIN;
CREATE TABLE IF NOT EXISTS dp.comandas (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 customer_id uuid NOT NULL REFERENCES dp.customers(id),
 cpf_key text NOT NULL CHECK(cpf_key ~ '^[a-f0-9]{64}$'),
 cpf_suffix text NOT NULL CHECK(cpf_suffix ~ '^[0-9]{2}$'),
 table_number integer NOT NULL CHECK(table_number BETWEEN 1 AND 999),
 state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','closed')),
 opened_by text NOT NULL REFERENCES dp.staff(user_id),
 opened_at timestamptz NOT NULL DEFAULT now(),
 closed_by text REFERENCES dp.staff(user_id),
 closed_at timestamptz,
 CHECK((state='open' AND closed_at IS NULL AND closed_by IS NULL) OR (state='closed' AND closed_at IS NOT NULL AND closed_by IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS dp_comandas_open_cpf ON dp.comandas(cpf_key) WHERE state='open';
CREATE INDEX IF NOT EXISTS dp_comandas_table ON dp.comandas(table_number) WHERE state='open';
ALTER TABLE dp.orders ADD COLUMN IF NOT EXISTS comanda_id uuid REFERENCES dp.comandas(id);
CREATE INDEX IF NOT EXISTS dp_orders_comanda ON dp.orders(comanda_id) WHERE comanda_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS dp.pix_refund_requests (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 request_id uuid NOT NULL REFERENCES dp.orders(request_id),
 amount_cents integer NOT NULL CHECK(amount_cents>0),
 reason text NOT NULL CHECK(length(reason) BETWEEN 3 AND 400),
 state text NOT NULL DEFAULT 'requested' CHECK(state IN ('requested','approved','processing','confirmed','rejected','uncertain')),
 requested_by text NOT NULL REFERENCES dp.staff(user_id),
 approved_by text REFERENCES dp.staff(user_id),
 provider_ref text UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now(),
 confirmed_at timestamptz,
 CHECK(state<>'confirmed' OR (provider_ref IS NOT NULL AND confirmed_at IS NOT NULL AND approved_by IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS dp_pix_refunds_order ON dp.pix_refund_requests(request_id,state);

ALTER TABLE dp.comandas ENABLE ROW LEVEL SECURITY;
ALTER TABLE dp.pix_refund_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON dp.comandas,dp.pix_refund_requests FROM PUBLIC;
COMMIT;
