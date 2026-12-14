BEGIN;
-- CPF fingerprint identifies the open tab; a physical table is optional.
-- The existing rows, references and closed financial records are unchanged.
ALTER TABLE dp.comandas ALTER COLUMN table_number DROP NOT NULL;
ALTER TABLE dp.comandas ALTER COLUMN opened_by DROP NOT NULL;
CREATE OR REPLACE FUNCTION dp.open_account_comanda(p_subject text,p_actor text DEFAULT NULL)
RETURNS TABLE(tab_id uuid,customer_id uuid,table_number integer,cpf_suffix text)
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE acct dp.customer_accounts%ROWTYPE; cust dp.customers%ROWTYPE; tab dp.comandas%ROWTYPE;
BEGIN
 IF p_actor IS NOT NULL AND NOT EXISTS(SELECT 1 FROM dp.staff WHERE user_id=p_actor AND active AND role IN ('admin','manager','attendant')) THEN RETURN; END IF;
 SELECT a.* INTO acct FROM dp.customer_accounts a WHERE a.subject=p_subject AND a.cpf_hash IS NOT NULL AND a.cpf_last2 IS NOT NULL AND length(trim(a.name))>=2 AND a.phone<>'' FOR SHARE;
 IF NOT FOUND THEN RETURN; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(acct.cpf_hash,55433));
 INSERT INTO dp.customers(name,phone,account_subject) VALUES(acct.name,NULL,acct.subject) ON CONFLICT(account_subject) DO NOTHING;
 SELECT c.* INTO cust FROM dp.customers c WHERE c.account_subject=acct.subject FOR UPDATE;
 SELECT t.* INTO tab FROM dp.comandas t WHERE t.cpf_key=acct.cpf_hash AND t.state='open' FOR UPDATE;
 IF FOUND THEN
  IF tab.account_subject IS DISTINCT FROM acct.subject OR tab.customer_id IS DISTINCT FROM cust.id THEN RETURN; END IF;
 ELSE
  INSERT INTO dp.comandas(customer_id,cpf_key,cpf_suffix,table_number,opened_by,account_subject)
  VALUES(cust.id,acct.cpf_hash,acct.cpf_last2,NULL,p_actor,acct.subject) RETURNING * INTO tab;
 END IF;
 RETURN QUERY SELECT tab.id,tab.customer_id,tab.table_number,tab.cpf_suffix;
END $$;
REVOKE ALL ON FUNCTION dp.open_account_comanda(text,text) FROM PUBLIC;
COMMIT;
