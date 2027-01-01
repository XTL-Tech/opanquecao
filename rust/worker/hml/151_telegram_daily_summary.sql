-- Daily operational aggregates only. Avoid treating purchases and costs as
-- additive profit expenses; a purchase may already have a matching cost.
BEGIN;
CREATE FUNCTION xtl_tg_panel.daily(p_chat bigint,p_update bigint,p_sender bigint,p_message bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE r jsonb; d date; totals jsonb;
BEGIN
 r:=xtl_tg_panel.view(p_chat,p_update,p_sender,p_message,'dia');
 IF r->>'status' IS DISTINCT FROM '200' OR r->>'duplicate'='true' THEN RETURN r; END IF;
 d:=(r->'snapshot'->>'date')::date;
 IF d IS NULL THEN RETURN jsonb_build_object('status',503); END IF;
 WITH expenses AS (
  SELECT c.amount_cents,c.category,c.occurred_on,c.due_on,coalesce(p.paid_on,c.paid_on) AS paid,
    c.payment_status='pending' AND p.record_id IS NULL AS pending
  FROM dp.operating_cost_records c LEFT JOIN dp.operating_cost_payments p ON p.record_id=c.id
  WHERE NOT EXISTS(SELECT 1 FROM dp.operating_cost_voids x WHERE x.record_id=c.id)
 )
 SELECT jsonb_build_object(
  'spent',coalesce(sum(amount_cents) FILTER(WHERE paid=d),0),
  'due',coalesce(sum(amount_cents) FILTER(WHERE pending AND due_on<=d),0),
  'losses',coalesce(sum(amount_cents) FILTER(WHERE occurred_on=d AND category IN ('spoilage','damage','theft','waste')),0),
  'purchases',(SELECT coalesce(sum(i.total_cents),0) FROM dp.ingredient_purchases i WHERE i.purchased_on=d
    AND NOT EXISTS(SELECT 1 FROM dp.ingredient_purchase_voids x WHERE x.purchase_id=i.id)))
 INTO totals FROM expenses;
 RETURN r||jsonb_build_object('expenses',totals);
END;
$$;
REVOKE ALL ON FUNCTION xtl_tg_panel.daily(bigint,bigint,bigint,bigint) FROM PUBLIC;
COMMIT;
