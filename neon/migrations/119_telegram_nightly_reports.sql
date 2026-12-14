BEGIN;
CREATE TABLE IF NOT EXISTS dp.telegram_nightly_reports (
 business_date date PRIMARY KEY,
 state text NOT NULL CHECK(state IN ('sending','sent','uncertain')),
 message_id bigint,
 snapshot jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
COMMIT;
