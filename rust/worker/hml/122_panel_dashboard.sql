-- Bounded dashboard projection; no access to underlying relations is granted.
CREATE SCHEMA IF NOT EXISTS xtl_panel_dashboard;
REVOKE ALL ON SCHEMA xtl_panel_dashboard FROM PUBLIC;
CREATE FUNCTION xtl_panel_dashboard.get(p_actor text,p_owner text,p_digital boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE d date; orders jsonb; customers jsonb; closings jsonb; cash jsonb; formal_cash jsonb; queue jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM dp.staff WHERE user_id=p_actor AND active AND lower(email)=lower(p_owner)
  AND role IN ('admin','manager','attendant')) THEN RETURN jsonb_build_object('status',403); END IF;
 d=(statement_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date;
 SELECT coalesce(jsonb_agg(q.data ORDER BY q.created_at DESC,q.request_id DESC),'[]'::jsonb) INTO orders FROM (
  SELECT o.request_id,o.created_at,jsonb_build_object(
   'request_id',o.request_id,'ref_code',o.ref_code,'customer_id',o.customer_id,'origin',o.origin,'status',o.status,
   'telegram_state',o.telegram_state,'items',o.items,'fulfillment',o.fulfillment,'note',o.note,
   'subtotal_cents',o.subtotal_cents,'delivery_fee_cents',o.delivery_fee_cents,'payment_method',o.payment_method,
   'payment_status',o.payment_status,'settled_business_date',o.settled_business_date,
   'created_at',to_char(o.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
   'updated_at',to_char(o.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
   'return_reason',o.return_reason,'dispatched_at',to_char(o.dispatched_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
   'customer_name',CASE WHEN p_digital THEN coalesce(o.contact_name,c.name) ELSE c.name END,
   'customer_phone',CASE WHEN p_digital THEN coalesce(o.contact_phone,c.phone) ELSE c.phone END) AS data
  FROM dp.orders o JOIN dp.customers c ON c.id=o.customer_id ORDER BY o.created_at DESC,o.request_id DESC LIMIT 80) q;
 SELECT coalesce(jsonb_agg(q.data ORDER BY q.created_at DESC,q.id DESC),'[]'::jsonb) INTO customers FROM (
  SELECT c.id,c.created_at,jsonb_build_object('id',c.id,'name',c.name,'phone',c.phone,'notes',c.notes,
   'created_at',to_char(c.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
   'updated_at',to_char(c.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) AS data
  FROM dp.customers c ORDER BY c.created_at DESC,c.id DESC LIMIT 100) q;
 SELECT coalesce(jsonb_agg(q.data ORDER BY q.business_date DESC),'[]'::jsonb) INTO closings FROM (
  SELECT c.business_date,jsonb_build_object('business_date',c.business_date,'summary',c.summary,
   'counted_cash_cents',c.counted_cash_cents,'discrepancy_cents',c.discrepancy_cents,'notes',c.notes,
   'closed_at',to_char(c.closed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) AS data
  FROM dp.cash_closings c ORDER BY c.business_date DESC LIMIT 14) q;
 SELECT jsonb_build_object('orders',count(*),'total_cents',coalesce(sum(subtotal_cents+coalesce(delivery_fee_cents,0)),0),
  'cash_cents',coalesce(sum(subtotal_cents+coalesce(delivery_fee_cents,0)) FILTER(WHERE payment_method='cash'),0),
  'pix_cents',coalesce(sum(subtotal_cents+coalesce(delivery_fee_cents,0)) FILTER(WHERE payment_method='pix'),0),
  'credit_cents',coalesce(sum(subtotal_cents+coalesce(delivery_fee_cents,0)) FILTER(WHERE payment_method='credit'),0),
  'debit_cents',coalesce(sum(subtotal_cents+coalesce(delivery_fee_cents,0)) FILTER(WHERE payment_method='debit'),0),
  'other_cents',coalesce(sum(subtotal_cents+coalesce(delivery_fee_cents,0)) FILTER(WHERE payment_method='other'),0)) INTO cash
 FROM dp.reporting_orders WHERE settled_business_date=d AND status='delivered' AND payment_status='paid';
 SELECT jsonb_build_object('orders',count(*),'total_cents',coalesce(sum(subtotal_cents+coalesce(delivery_fee_cents,0)),0),
  'cash_cents',coalesce(sum(subtotal_cents+coalesce(delivery_fee_cents,0)) FILTER(WHERE payment_method='cash'),0),
  'pix_cents',coalesce(sum(subtotal_cents+coalesce(delivery_fee_cents,0)) FILTER(WHERE payment_method='pix'),0),
  'credit_cents',coalesce(sum(subtotal_cents+coalesce(delivery_fee_cents,0)) FILTER(WHERE payment_method='credit'),0),
  'debit_cents',coalesce(sum(subtotal_cents+coalesce(delivery_fee_cents,0)) FILTER(WHERE payment_method='debit'),0),
  'other_cents',coalesce(sum(subtotal_cents+coalesce(delivery_fee_cents,0)) FILTER(WHERE payment_method='other'),0)) INTO formal_cash
 FROM dp.orders WHERE settled_business_date=d AND status='delivered' AND payment_status='paid';
 SELECT coalesce(jsonb_object_agg(q.status,q.total),'{}'::jsonb) INTO queue FROM (
  SELECT status,count(*) AS total FROM dp.orders WHERE status IN ('pending_customer','awaiting_acceptance','accepted','preparing','returned_to_attendant','completed','out_for_delivery') GROUP BY status) q;
 RETURN jsonb_build_object('status',200,'data',jsonb_build_object('today',d,'orders',orders,'customers',customers,
 'closings',closings,'cash',cash,'formalCash',formal_cash,'catalog',NULL,'queueCounts',queue));
END;
$$;
REVOKE ALL ON FUNCTION xtl_panel_dashboard.get(text,text,boolean) FROM PUBLIC;
