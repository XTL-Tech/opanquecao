BEGIN;
CREATE TABLE IF NOT EXISTS dp.telegram_qa_orders (
 id uuid PRIMARY KEY,
 staff_id text NOT NULL REFERENCES dp.staff(user_id),
 bucket bigint NOT NULL,
 status text NOT NULL DEFAULT 'awaiting_acceptance' CHECK(status IN ('awaiting_acceptance','accepted','preparing','completed','out_for_delivery','delivered','cancelled')),
 message_id bigint,
 image_confirmed boolean,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 updated_by text REFERENCES dp.staff(user_id),
 UNIQUE(staff_id,bucket)
);
COMMIT;
