-- Read-only management list with totals over the entire month, not the page.
CREATE SCHEMA IF NOT EXISTS xtl_panel_purchases;
REVOKE ALL ON SCHEMA xtl_panel_purchases FROM PUBLIC;
CREATE FUNCTION xtl_panel_purchases.list(p_actor text,p_owner text,p_month text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE month_name text; month_start date; result jsonb; summary jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM dp.staff WHERE user_id=p_actor AND active AND lower(email)=lower(p_owner) AND role IN ('admin','manager'))
 THEN RETURN jsonb_build_object('status',403); END IF;
 month_name=coalesce(nullif(p_month,''),to_char(now() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM'));
 IF month_name !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR month_name<'2000-01' OR month_name>'2100-12'
 THEN RETURN jsonb_build_object('status',400); END IF;
 month_start=(month_name||'-01')::date;
 SELECT coalesce(jsonb_agg(q.data ORDER BY q.purchased_on DESC,q.created_at DESC,q.id),'[]'::jsonb) INTO result
 FROM (SELECT p.id,p.purchased_on,p.created_at,jsonb_build_object(
   'id',p.id,'ingredient_id',p.ingredient_id,'purchased_on',to_char(p.purchased_on,'YYYY-MM-DD'),
   'supplier',p.supplier,'buyer_cnpj',p.buyer_cnpj,'document_ref',p.document_ref,
   'quantity_base',p.quantity_base,'total_cents',p.total_cents,'created_by',p.created_by,
   'created_at',to_char(p.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
   'name',i.name,'base_unit',i.base_unit,'voided_at',to_char(v.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
   'void_reason',v.reason) AS data
  FROM dp.ingredient_purchases p JOIN dp.ingredients i ON i.id=p.ingredient_id
  LEFT JOIN dp.ingredient_purchase_voids v ON v.purchase_id=p.id
  WHERE p.purchased_on>=month_start AND p.purchased_on<month_start+interval '1 month'
  ORDER BY p.purchased_on DESC,p.created_at DESC,p.id LIMIT 200) q;
 SELECT jsonb_build_object('purchases',count(*) FILTER(WHERE v.purchase_id IS NULL)::int,
   'total_cents',coalesce(sum(p.total_cents) FILTER(WHERE v.purchase_id IS NULL),0)::text,'records',count(*)::int) INTO summary
 FROM dp.ingredient_purchases p LEFT JOIN dp.ingredient_purchase_voids v ON v.purchase_id=p.id
 WHERE p.purchased_on>=month_start AND p.purchased_on<month_start+interval '1 month';
 RETURN jsonb_build_object('status',200,'month',month_name,'rows',result,'limit',200)||summary;
END;
$$;
REVOKE ALL ON FUNCTION xtl_panel_purchases.list(text,text,text) FROM PUBLIC;
