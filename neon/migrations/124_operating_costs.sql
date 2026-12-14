BEGIN;
CREATE TABLE dp.operating_cost_records (
 id uuid PRIMARY KEY,
 occurred_on date NOT NULL,
 category text NOT NULL CHECK(category IN ('staff','staff_extra','water','electricity','rent','gas','internet','maintenance','cleaning','delivery','payment_fee','tax','marketing','equipment','other','spoilage','damage','theft','waste','lost_sale')),
 description text NOT NULL CHECK(length(description) BETWEEN 2 AND 200),
 counterparty text NOT NULL DEFAULT '' CHECK(length(counterparty)<=120),
 buyer_cnpj text CHECK(buyer_cnpj ~ '^[0-9]{14}$'),
 amount_cents integer NOT NULL CHECK(amount_cents BETWEEN 1 AND 100000000),
 payment_status text NOT NULL CHECK(payment_status IN ('paid','pending','not_applicable')),
 paid_on date,
 due_on date,
 document_ref text NOT NULL DEFAULT '' CHECK(length(document_ref)<=100),
 ingredient_id uuid REFERENCES dp.ingredients(id),
 quantity_base integer CHECK(quantity_base BETWEEN 1 AND 100000000),
 note text NOT NULL DEFAULT '' CHECK(length(note)<=500),
 payload_hash text NOT NULL CHECK(payload_hash ~ '^[0-9a-f]{64}$'),
 created_by text NOT NULL REFERENCES dp.staff(user_id),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((payment_status='paid')=(paid_on IS NOT NULL)),
 CHECK((category IN ('spoilage','damage','theft','waste','lost_sale'))=(payment_status='not_applicable')),
 CHECK((ingredient_id IS NULL)=(quantity_base IS NULL)),
 CHECK(ingredient_id IS NULL OR category IN ('spoilage','damage','theft','waste'))
);
CREATE INDEX dp_operating_cost_date ON dp.operating_cost_records(occurred_on DESC,id);
CREATE TABLE dp.operating_cost_voids (
 record_id uuid PRIMARY KEY REFERENCES dp.operating_cost_records(id),
 reason text NOT NULL CHECK(length(reason) BETWEEN 3 AND 300),
 created_by text NOT NULL REFERENCES dp.staff(user_id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE dp.operating_cost_payments (
 record_id uuid PRIMARY KEY REFERENCES dp.operating_cost_records(id),
 paid_on date NOT NULL,
 created_by text NOT NULL REFERENCES dp.staff(user_id),
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE dp.operating_cost_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE dp.operating_cost_voids ENABLE ROW LEVEL SECURITY;
ALTER TABLE dp.operating_cost_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON dp.operating_cost_records,dp.operating_cost_voids,dp.operating_cost_payments FROM PUBLIC;
COMMIT;
