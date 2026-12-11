-- Club profile and informational annual classification. No financial or prize effects.
BEGIN;
CREATE TABLE IF NOT EXISTS dp.club_profiles (
 subject text PRIMARY KEY REFERENCES dp.customer_accounts(subject) ON DELETE CASCADE,
 avatar_id integer NOT NULL DEFAULT 1 CHECK(avatar_id BETWEEN 1 AND 34),
 public_alias text NOT NULL UNIQUE DEFAULT ('Panque '||upper(substr(replace(gen_random_uuid()::text,'-',''),1,10))) CHECK(public_alias ~ '^Panque [A-F0-9]{10}$'),
 ranking_visible boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE dp.club_profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON dp.club_profiles FROM PUBLIC;
-- Read-only classification. Counts only paid, completed, unequivocally linked orders.
CREATE OR REPLACE FUNCTION dp.club_rank(p_subject text,p_year integer)
RETURNS TABLE(category text,position bigint,alias text,own boolean,avatar_id integer)
LANGUAGE sql STABLE SET search_path='' AS $$
WITH bounds AS (
 SELECT make_date(p_year,1,1) AS first_day,least(make_date(p_year,12,31),(now() AT TIME ZONE 'America/Sao_Paulo')::date) AS last_day
 WHERE p_year BETWEEN 2026 AND extract(year FROM now() AT TIME ZONE 'America/Sao_Paulo')::integer
), eligible AS (
 SELECT a.subject,o.request_id,o.comanda_id,o.items
 FROM dp.orders o JOIN dp.customers c ON c.id=o.customer_id
 JOIN dp.customer_accounts a ON a.subject=coalesce(o.account_subject,c.account_subject)
 LEFT JOIN dp.comandas t ON t.id=o.comanda_id
 CROSS JOIN bounds b
 WHERE a.cpf_hash IS NOT NULL
 AND (o.account_subject IS NULL OR c.account_subject IS NULL OR o.account_subject=c.account_subject)
 AND o.status='delivered' AND o.payment_status='paid'
 AND ((o.comanda_id IS NULL AND o.fulfillment->>'type' IN ('delivery','pickup') AND o.settled_business_date BETWEEN b.first_day AND b.last_day)
 OR (o.comanda_id IS NOT NULL AND t.customer_id=o.customer_id AND t.state='closed' AND o.fulfillment->>'type'='table' AND (t.closed_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN b.first_day AND b.last_day))
 AND NOT EXISTS(SELECT 1 FROM dp.pix_refund_requests r WHERE r.request_id=o.request_id AND r.state IN ('approved','processing','confirmed','uncertain'))
), purchases AS (
 SELECT subject,count(DISTINCT coalesce(comanda_id,request_id)) AS purchases,count(DISTINCT comanda_id) AS visits FROM eligible GROUP BY subject
), pancakes AS (
 SELECT subject,sum(CASE WHEN i->>'cents' ~ '^[0-9]{1,7}$' AND i->>'quantity' ~ '^[0-9]{1,3}$' THEN (i->>'cents')::bigint*(i->>'quantity')::integer ELSE 0 END) AS spend
 FROM eligible CROSS JOIN LATERAL jsonb_array_elements(items) i
 WHERE i->>'category' LIKE 'panquecas-%' GROUP BY subject
), scores AS (
 SELECT p.subject,p.purchases,p.visits,coalesce(v.spend,0) AS spend FROM purchases p LEFT JOIN pancakes v USING(subject)
), ranked AS (
 SELECT 'pancake'::text AS category,subject,dense_rank() OVER(ORDER BY spend DESC) AS pos FROM scores WHERE spend>0
 UNION ALL SELECT 'orders',subject,dense_rank() OVER(ORDER BY purchases DESC) FROM scores WHERE purchases>0
 UNION ALL SELECT 'visits',subject,dense_rank() OVER(ORDER BY visits DESC) FROM scores WHERE visits>0
)
SELECT v.category,v.pos,v.public_alias,v.subject=p_subject,v.avatar_id
FROM (
 SELECT r.category,r.pos,r.subject,p.public_alias,coalesce(p.avatar_id,1) AS avatar_id,p.ranking_visible,
 row_number() OVER(PARTITION BY r.category ORDER BY r.pos,p.public_alias,r.subject) AS list_index
 FROM ranked r LEFT JOIN dp.club_profiles p ON p.subject=r.subject
 WHERE r.subject=p_subject OR (r.pos<=10 AND p.ranking_visible)
) v
WHERE EXISTS(SELECT 1 FROM dp.customer_accounts a WHERE a.subject=p_subject AND a.cpf_hash IS NOT NULL)
AND (v.subject=p_subject OR v.list_index<=100)
ORDER BY v.category,v.pos,v.public_alias;
$$;
REVOKE ALL ON FUNCTION dp.club_rank(text,integer) FROM PUBLIC;
COMMIT;
