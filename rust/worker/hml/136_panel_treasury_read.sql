-- Consistent read-only input for native projection. No partial totals.
CREATE SCHEMA IF NOT EXISTS xtl_panel_treasury;
REVOKE ALL ON SCHEMA xtl_panel_treasury FROM PUBLIC;
CREATE FUNCTION xtl_panel_treasury.list(p_actor text,p_owner text,p_cnpj text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE today text; obligations bigint; costs bigint; records bigint; result_rows jsonb; snap jsonb; stale boolean;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM dp.staff WHERE user_id=p_actor AND active AND lower(email)=lower(p_owner) AND role IN ('admin','manager')) THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_cnpj IS NULL OR p_cnpj !~ '^[0-9]{14}$' OR p_cnpj=repeat(left(p_cnpj,1),14) THEN RETURN jsonb_build_object('status',400); END IF;
 today=to_char(now() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD');
 SELECT count(*) INTO obligations FROM dp.treasury_obligations o WHERE o.cnpj=p_cnpj AND NOT EXISTS(SELECT 1 FROM dp.treasury_voids v WHERE v.obligation_id=o.id);
 SELECT count(*) INTO costs FROM dp.operating_cost_records r WHERE r.buyer_cnpj=p_cnpj AND r.payment_status='pending'
 AND NOT EXISTS(SELECT 1 FROM dp.operating_cost_payments p WHERE p.record_id=r.id) AND NOT EXISTS(SELECT 1 FROM dp.operating_cost_voids v WHERE v.record_id=r.id);
 records=obligations+costs;
 IF records>5000 THEN RETURN jsonb_build_object('status',413); END IF;
 WITH paid AS (
  SELECT s.obligation_id,sum(s.principal_cents) AS p,sum(s.charges_cents) AS q
  FROM dp.treasury_settlements s JOIN dp.treasury_obligations o ON o.id=s.obligation_id WHERE o.cnpj=p_cnpj GROUP BY s.obligation_id
 ), all_rows AS (
 SELECT 0 AS group_no,o.due_on,o.id,jsonb_build_object('id',o.id,'kind',o.kind,'description',o.description,'counterparty',o.counterparty,
 'contract_ref',o.contract_ref,'due_on',to_char(o.due_on,'YYYY-MM-DD'),'principal_cents',o.principal_cents::text,'charges_cents',o.charges_cents::text,
 'remaining_principal',(o.principal_cents-coalesce(p.p,0))::text,'remaining_charges',(o.charges_cents-coalesce(p.q,0))::text,
 'remaining_cents',(o.principal_cents+o.charges_cents-coalesce(p.p,0)-coalesce(p.q,0))::text,'source','treasury') AS data
 FROM dp.treasury_obligations o LEFT JOIN paid p ON p.obligation_id=o.id WHERE o.cnpj=p_cnpj AND NOT EXISTS(SELECT 1 FROM dp.treasury_voids v WHERE v.obligation_id=o.id)
 UNION ALL
 SELECT 1,r.due_on,r.id,jsonb_build_object('id',r.id,'kind','other_payable','description',r.description,'counterparty',r.counterparty,
 'due_on',to_char(r.due_on,'YYYY-MM-DD'),'remaining_cents',r.amount_cents,'remaining_principal',r.amount_cents,'remaining_charges',0,'source','cost')
 FROM dp.operating_cost_records r WHERE r.buyer_cnpj=p_cnpj AND r.payment_status='pending'
 AND NOT EXISTS(SELECT 1 FROM dp.operating_cost_payments p WHERE p.record_id=r.id) AND NOT EXISTS(SELECT 1 FROM dp.operating_cost_voids v WHERE v.record_id=r.id)
 )
 SELECT coalesce(jsonb_agg(data ORDER BY group_no,due_on,id),'[]'::jsonb) INTO result_rows FROM all_rows;
 SELECT jsonb_build_object('id',s.id,'amount_cents',s.amount_cents::text,'reserve_cents',s.reserve_cents::text,
 'created_at',to_char(s.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
 'business_date',to_char(s.created_at AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD'),
 'changed',EXISTS(SELECT 1 FROM dp.treasury_settlements p JOIN dp.treasury_obligations o ON o.id=p.obligation_id WHERE o.cnpj=p_cnpj AND p.created_at>s.created_at)
 OR EXISTS(SELECT 1 FROM dp.operating_cost_payments p JOIN dp.operating_cost_records r ON r.id=p.record_id WHERE r.buyer_cnpj=p_cnpj AND p.created_at>s.created_at)
 OR EXISTS(SELECT 1 FROM dp.operating_cost_records r WHERE r.buyer_cnpj=p_cnpj AND r.payment_status='paid' AND r.created_at>s.created_at))
 INTO snap FROM dp.treasury_cash_snapshots s WHERE s.cnpj=p_cnpj ORDER BY s.created_at DESC,s.id DESC LIMIT 1;
 stale=coalesce(snap->>'business_date'<>today OR (snap->>'changed')::boolean,false);
 RETURN jsonb_build_object('status',200,'cnpj',p_cnpj,'today',today,'snapshot',snap,'stale',stale,'rows',result_rows,'totalRecords',records);
END;
$$;
REVOKE ALL ON FUNCTION xtl_panel_treasury.list(text,text,text) FROM PUBLIC;
