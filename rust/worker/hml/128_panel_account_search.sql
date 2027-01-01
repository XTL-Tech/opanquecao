-- Bounded read-only administrative account lookup, with no CPF plaintext column.
CREATE SCHEMA IF NOT EXISTS xtl_panel_account_search;
REVOKE ALL ON SCHEMA xtl_panel_account_search FROM PUBLIC;
CREATE FUNCTION xtl_panel_account_search.search(p_actor text,p_owner text,p_name text,p_digits text,p_hash text,p_all boolean,p_verified boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM dp.staff WHERE user_id=p_actor AND active AND lower(email)=lower(p_owner) AND role IN ('admin','manager'))
 THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_name IS NULL OR length(p_name)>160 OR p_digits IS NULL OR p_digits !~ '^[0-9]{0,80}$'
   OR (p_hash IS NOT NULL AND p_hash !~ '^[0-9a-f]{64}$') OR p_all IS NULL OR p_verified IS NULL
   OR (p_all AND (p_name<>'' OR p_digits<>'' OR p_hash IS NOT NULL))
 THEN RETURN jsonb_build_object('status',400); END IF;
 SELECT coalesce(jsonb_agg(q.data ORDER BY q.last_order DESC NULLS LAST,q.subject),'[]'::jsonb) INTO result
 FROM (SELECT a.subject,max(o.created_at) AS last_order,
  jsonb_build_object('subject',a.subject,'name',a.name,'phone',a.phone,'cpf_last2',a.cpf_last2,
   'phone_verified',CASE WHEN p_verified THEN a.phone_verified_at IS NOT NULL ELSE NULL END,
   'orders',count(o.request_id)::int,'last_order',to_char(max(o.created_at) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) AS data
  FROM dp.customer_accounts a LEFT JOIN dp.orders o ON o.account_subject=a.subject
  WHERE a.cpf_hash IS NOT NULL AND (p_all OR (p_name<>'' AND starts_with(lower(a.name),p_name))
   OR (p_digits<>'' AND starts_with(a.phone,p_digits)) OR (p_hash IS NOT NULL AND a.cpf_hash=p_hash))
  GROUP BY a.subject,a.name,a.phone,a.cpf_last2,a.phone_verified_at
  ORDER BY max(o.created_at) DESC NULLS LAST,a.subject LIMIT 100) q;
 RETURN jsonb_build_object('status',200,'accounts',result);
END;
$$;
REVOKE ALL ON FUNCTION xtl_panel_account_search.search(text,text,text,text,text,boolean,boolean) FROM PUBLIC;
