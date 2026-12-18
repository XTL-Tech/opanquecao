BEGIN;
CREATE TABLE IF NOT EXISTS dp.telegram_daily (
 business_day date NOT NULL, area text NOT NULL, task text NOT NULL,
 actor text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(business_day,area,task)
);
REVOKE ALL ON dp.telegram_daily FROM PUBLIC;
CREATE TABLE IF NOT EXISTS dp.telegram_attendance (
 business_day date NOT NULL,actor text NOT NULL, arrived_at timestamptz NOT NULL DEFAULT now(),
 left_at timestamptz, PRIMARY KEY(business_day,actor)
);
CREATE TABLE IF NOT EXISTS dp.telegram_reminders (
 business_day date NOT NULL,area text NOT NULL,slot text NOT NULL,
 state text NOT NULL DEFAULT 'claimed', PRIMARY KEY(business_day,area,slot)
);
CREATE TABLE IF NOT EXISTS dp.daily_stock_base (
 ingredient_id uuid PRIMARY KEY REFERENCES dp.ingredients(id), since_day date NOT NULL, opening numeric NOT NULL,
 minimum numeric NOT NULL CHECK(minimum>=0),expires_on date
);
CREATE TABLE IF NOT EXISTS dp.daily_recipe (
 product text NOT NULL,variant text NOT NULL,ingredient_id uuid REFERENCES dp.daily_stock_base,
 quantity_base numeric NOT NULL CHECK(quantity_base>0),PRIMARY KEY(product,variant,ingredient_id)
);
CREATE TABLE IF NOT EXISTS dp.daily_stock_adjustment (
 id uuid PRIMARY KEY,ingredient_id uuid NOT NULL REFERENCES dp.daily_stock_base,
 occurred_on date NOT NULL,delta numeric NOT NULL,reason text NOT NULL,actor text NOT NULL
);
CREATE OR REPLACE VIEW dp.daily_stock_balance AS
 SELECT i.name,i.base_unit,b.minimum,b.expires_on,
 b.opening+coalesce((
  SELECT sum(p.quantity_base) FROM dp.ingredient_purchases p
  WHERE p.ingredient_id=i.id AND p.purchased_on BETWEEN b.since_day AND (now() AT TIME ZONE 'America/Sao_Paulo')::date
  AND NOT EXISTS(SELECT 1 FROM dp.ingredient_purchase_voids v WHERE v.purchase_id=p.id)
 ),0)+coalesce((
  SELECT sum(a.delta) FROM dp.daily_stock_adjustment a WHERE a.ingredient_id=b.ingredient_id
  AND a.occurred_on BETWEEN b.since_day AND (now() AT TIME ZONE 'America/Sao_Paulo')::date
 ),0)-coalesce((
  SELECT sum(r.quantity_base*(item->>'quantity')::numeric)
  FROM dp.orders o CROSS JOIN LATERAL jsonb_array_elements(o.items::jsonb) item
  JOIN dp.daily_recipe r ON r.product=item->>'product' AND r.variant=coalesce(item->>'option','')
  WHERE r.ingredient_id=b.ingredient_id AND o.status IN ('preparing','completed','out_for_delivery','delivered')
  AND o.created_at >= (b.since_day::timestamp AT TIME ZONE 'America/Sao_Paulo')
 ),0) AS balance
 FROM dp.daily_stock_base b JOIN dp.ingredients i ON i.id=b.ingredient_id;
REVOKE ALL ON dp.telegram_attendance,dp.telegram_reminders,dp.daily_stock_base,dp.daily_recipe,
 dp.daily_stock_adjustment,dp.daily_stock_balance FROM PUBLIC;
ALTER TABLE dp.telegram_daily ENABLE ROW LEVEL SECURITY;
ALTER TABLE dp.telegram_attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE dp.telegram_reminders ENABLE ROW LEVEL SECURITY;
ALTER TABLE dp.daily_stock_base ENABLE ROW LEVEL SECURITY;
ALTER TABLE dp.daily_recipe ENABLE ROW LEVEL SECURITY;
ALTER TABLE dp.daily_stock_adjustment ENABLE ROW LEVEL SECURITY;
COMMIT;
