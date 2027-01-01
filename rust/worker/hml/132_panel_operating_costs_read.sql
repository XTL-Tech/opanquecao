-- Read-only operating costs: classify amounts exactly as existing report.
CREATE SCHEMA IF NOT EXISTS xtl_panel_costs;
REVOKE ALL ON SCHEMA xtl_panel_costs FROM PUBLIC;
CREATE FUNCTION xtl_panel_costs.list(p_actor text,p_owner text,p_month text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE month_name text; month_start date; result jsonb; summary jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM dp.staff WHERE user_id=p_actor AND active AND lower(email)=lower(p_owner) AND role IN ('admin','manager'))
 THEN RETURN jsonb_build_object('status',403); END IF;
 month_name=coalesce(nullif(p_month,''),to_char(now() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM'));
 IF month_name !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' OR month_name<'2000-01' OR month_name>'2100-12'
 THEN RETURN jsonb_build_object('status',400); END IF;
 month_start=(month_name||'-01')::date;
 SELECT coalesce(jsonb_agg(q.data ORDER BY q.occurred_on DESC,q.created_at DESC,q.id),'[]'::jsonb) INTO result
 FROM (SELECT r.id,r.occurred_on,r.created_at,jsonb_build_object(
  'id',r.id,'occurred_on',to_char(r.occurred_on,'YYYY-MM-DD'),'category',r.category,'description',r.description,
  'counterparty',r.counterparty,'buyer_cnpj',r.buyer_cnpj,'amount_cents',r.amount_cents,
  'payment_status',CASE WHEN p.record_id IS NOT NULL THEN 'paid' ELSE r.payment_status END,
  'paid_on',to_char(coalesce(p.paid_on,r.paid_on),'YYYY-MM-DD'),'due_on',to_char(r.due_on,'YYYY-MM-DD'),
  'document_ref',r.document_ref,'note',r.note,'void_reason',v.reason) AS data
  FROM dp.operating_cost_records r LEFT JOIN dp.operating_cost_payments p ON p.record_id=r.id
  LEFT JOIN dp.operating_cost_voids v ON v.record_id=r.id
  WHERE r.occurred_on>=month_start AND r.occurred_on<month_start+interval '1 month'
  ORDER BY r.occurred_on DESC,r.created_at DESC,r.id LIMIT 200) q;
 SELECT jsonb_build_object(
  'expenses_cents',coalesce(sum(r.amount_cents) FILTER(WHERE r.payment_status<>'not_applicable' AND r.category<>'equipment'),0)::text,
  'equipment_cents',coalesce(sum(r.amount_cents) FILTER(WHERE r.category='equipment'),0)::text,
  'losses_cents',coalesce(sum(r.amount_cents) FILTER(WHERE r.payment_status='not_applicable' AND r.category<>'lost_sale'),0)::text,
  'lost_sales_cents',coalesce(sum(r.amount_cents) FILTER(WHERE r.category='lost_sale'),0)::text,
  'records',count(*)::int) INTO summary
 FROM dp.operating_cost_records r WHERE r.occurred_on>=month_start AND r.occurred_on<month_start+interval '1 month'
  AND NOT EXISTS(SELECT 1 FROM dp.operating_cost_voids v WHERE v.record_id=r.id);
 RETURN jsonb_build_object('status',200,'month',month_name,'rows',result)||summary;
END;
$$;
REVOKE ALL ON FUNCTION xtl_panel_costs.list(text,text,text) FROM PUBLIC;
