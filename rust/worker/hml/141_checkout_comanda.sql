-- Authoritative table/account association; no CPF or physical table accepted from client.
CREATE SCHEMA IF NOT EXISTS xtl_checkout;
REVOKE ALL ON SCHEMA xtl_checkout FROM PUBLIC;
CREATE FUNCTION xtl_checkout.account_tab(p_subject text,p_request text)
RETURNS TABLE(tab_id uuid,customer_id uuid,table_number integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE bound dp.orders%ROWTYPE;
BEGIN
 IF p_subject IS NULL OR length(p_subject) NOT BETWEEN 4 AND 150 OR p_request IS NULL OR p_request !~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' THEN RETURN; END IF;
 -- Share the per-request advisory lock with the checkout writer.
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(lower(p_request),0));
 SELECT o.* INTO bound FROM dp.orders o WHERE o.request_id=p_request::uuid;
 IF FOUND THEN
   IF bound.account_subject IS DISTINCT FROM p_subject OR bound.comanda_id IS NULL THEN RETURN; END IF;
   RETURN QUERY SELECT t.id,t.customer_id,t.table_number FROM dp.comandas t
     WHERE t.id=bound.comanda_id AND t.customer_id=bound.customer_id AND t.account_subject=p_subject;
   RETURN;
 END IF;
 -- The existing CPF function protects the account/customer, CPF lock and active tab.
 RETURN QUERY SELECT t.tab_id,t.customer_id,t.table_number FROM dp.open_account_comanda(p_subject,NULL) t;
END;
$$;
REVOKE ALL ON FUNCTION xtl_checkout.account_tab(text,text) FROM PUBLIC;
