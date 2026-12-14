BEGIN;
CREATE TABLE dp.ingredients (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 name text NOT NULL CHECK(length(name) BETWEEN 2 AND 100),
 name_key text NOT NULL CHECK(length(name_key) BETWEEN 2 AND 100),
 base_unit text NOT NULL CHECK(base_unit IN ('g','ml','un')),
 UNIQUE(name_key,base_unit)
);
CREATE TABLE dp.ingredient_purchases (
 id uuid PRIMARY KEY,
 ingredient_id uuid NOT NULL REFERENCES dp.ingredients(id),
 purchased_on date NOT NULL,
 supplier text NOT NULL CHECK(length(supplier) BETWEEN 2 AND 120),
 buyer_cnpj text CHECK(buyer_cnpj ~ '^[0-9]{14}$'),
 document_ref text NOT NULL DEFAULT '' CHECK(length(document_ref)<=100),
 quantity_base integer NOT NULL CHECK(quantity_base BETWEEN 1 AND 100000000),
 total_cents integer NOT NULL CHECK(total_cents BETWEEN 1 AND 100000000),
 payload_hash text NOT NULL CHECK(payload_hash ~ '^[0-9a-f]{64}$'),
 created_by text NOT NULL REFERENCES dp.staff(user_id),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX dp_ingredient_purchases_date ON dp.ingredient_purchases(purchased_on DESC,id);
CREATE INDEX dp_ingredient_purchases_ingredient ON dp.ingredient_purchases(ingredient_id,purchased_on DESC,created_at DESC);
CREATE TABLE dp.ingredient_purchase_voids (
 purchase_id uuid PRIMARY KEY REFERENCES dp.ingredient_purchases(id),
 reason text NOT NULL CHECK(length(reason) BETWEEN 3 AND 300),
 created_by text NOT NULL REFERENCES dp.staff(user_id),
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE dp.ingredients ENABLE ROW LEVEL SECURITY;
ALTER TABLE dp.ingredient_purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE dp.ingredient_purchase_voids ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON dp.ingredients,dp.ingredient_purchases,dp.ingredient_purchase_voids FROM PUBLIC;
COMMIT;
