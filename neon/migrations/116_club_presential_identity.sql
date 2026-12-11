-- Additive, opt-in physical visit identity. No historical backfill or financial operations.
BEGIN;
ALTER TABLE dp.comandas ADD COLUMN IF NOT EXISTS account_subject text REFERENCES dp.customer_accounts(subject) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS dp_club_tabs_account ON dp.comandas(account_subject) WHERE account_subject IS NOT NULL;
CREATE OR REPLACE FUNCTION dp.club_open_tab(p_hash text,p_last2 text,p_table integer,p_actor text,p_confirm boolean)
RETURNS TABLE(tab_id uuid,customer_name text,table_number integer,cpf_suffix text)
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE acct dp.customer_accounts%ROWTYPE; cust dp.customers%ROWTYPE; tab dp.comandas%ROWTYPE;
BEGIN
 IF p_confirm IS DISTINCT FROM true OR p_hash IS NULL OR p_hash !~ '^[a-f0-9]{64}$' OR p_last2 IS NULL OR p_last2 !~ '^[0-9]{2}$' OR p_table IS NULL OR p_table NOT BETWEEN 1 AND 999 THEN RETURN; END IF;
 IF NOT EXISTS(SELECT 1 FROM dp.staff WHERE user_id=p_actor AND active AND role IN ('admin','manager','attendant')) THEN RETURN; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_hash,55433));
 SELECT a.* INTO acct FROM dp.customer_accounts a WHERE a.cpf_hash=p_hash AND a.cpf_last2=p_last2 AND length(trim(a.name))>=2 AND a.phone<>'' FOR SHARE;
 IF NOT FOUND THEN RETURN; END IF;
 INSERT INTO dp.customers(name,phone,account_subject) VALUES(acct.name,NULL,acct.subject) ON CONFLICT(account_subject) DO NOTHING;
 SELECT c.* INTO cust FROM dp.customers c WHERE c.account_subject=acct.subject FOR UPDATE;
 IF NOT FOUND THEN RETURN; END IF;
 SELECT t.* INTO tab FROM dp.comandas t WHERE t.customer_id=cust.id AND t.state='open' ORDER BY t.opened_at LIMIT 1 FOR UPDATE;
 IF FOUND THEN
  IF tab.account_subject IS DISTINCT FROM acct.subject OR tab.cpf_key<>p_hash OR tab.table_number<>p_table THEN RETURN; END IF;
 ELSE
  INSERT INTO dp.comandas(customer_id,cpf_key,cpf_suffix,table_number,opened_by,account_subject)
  VALUES(cust.id,p_hash,p_last2,p_table,p_actor,acct.subject) RETURNING * INTO tab;
 END IF;
 RETURN QUERY SELECT tab.id,acct.name,tab.table_number,tab.cpf_suffix;
END $$;
CREATE OR REPLACE FUNCTION dp.club_close_tab(p_id uuid,p_actor text)
RETURNS uuid LANGUAGE plpgsql SET search_path='' AS $$
DECLARE tab dp.comandas%ROWTYPE;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM dp.staff WHERE user_id=p_actor AND active AND role IN ('admin','manager','attendant')) THEN RETURN NULL; END IF;
 SELECT t.* INTO tab FROM dp.comandas t WHERE t.id=p_id AND t.account_subject IS NOT NULL FOR UPDATE;
 IF NOT FOUND OR tab.state<>'open' THEN RETURN NULL; END IF;
 IF EXISTS(SELECT 1 FROM dp.orders o WHERE o.comanda_id=p_id AND NOT(o.status='cancelled' OR (o.status='delivered' AND o.payment_status='paid'))) THEN RETURN NULL; END IF;
 UPDATE dp.comandas SET state='closed',closed_by=p_actor,closed_at=now() WHERE id=p_id;
 RETURN p_id;
END $$;
-- On older complete installations retain the legacy CPF guard for legacy tabs.
CREATE OR REPLACE FUNCTION dp.check_comanda_identity() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.account_subject IS NOT NULL THEN
  IF NOT EXISTS(SELECT 1 FROM dp.customer_accounts a JOIN dp.customers c ON c.account_subject=a.subject WHERE a.subject=NEW.account_subject AND c.id=NEW.customer_id AND a.cpf_hash=NEW.cpf_key AND a.cpf_last2=NEW.cpf_suffix) THEN RAISE EXCEPTION 'Identidade da comanda incompatível'; END IF;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM dp.customers WHERE id=NEW.customer_id AND cpf_key=NEW.cpf_key AND cpf_suffix=NEW.cpf_suffix) THEN RAISE EXCEPTION 'CPF da comanda não corresponde ao cadastro'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION dp.club_guard_tab() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD.account_subject IS NULL AND NEW.account_subject IS NOT NULL THEN RAISE EXCEPTION 'Não vincule comandas antigas'; END IF;
 IF TG_OP='UPDATE' AND OLD.account_subject IS NOT NULL THEN
  IF NEW.account_subject IS NULL AND NOT EXISTS(SELECT 1 FROM dp.customer_accounts WHERE subject=OLD.account_subject) THEN RETURN NEW; END IF;
  IF (NEW.account_subject,NEW.customer_id,NEW.cpf_key,NEW.cpf_suffix,NEW.table_number) IS DISTINCT FROM (OLD.account_subject,OLD.customer_id,OLD.cpf_key,OLD.cpf_suffix,OLD.table_number) THEN RAISE EXCEPTION 'Identidade da comanda imutável'; END IF;
 END IF;
 IF NEW.account_subject IS NOT NULL AND NOT EXISTS(SELECT 1 FROM dp.customer_accounts a JOIN dp.customers c ON c.account_subject=a.subject WHERE a.subject=NEW.account_subject AND c.id=NEW.customer_id AND a.cpf_hash=NEW.cpf_key AND a.cpf_last2=NEW.cpf_suffix) THEN RAISE EXCEPTION 'Identidade da comanda incompatível'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER dp_club_guard_tab BEFORE INSERT OR UPDATE OF account_subject,customer_id,cpf_key,cpf_suffix,table_number ON dp.comandas FOR EACH ROW EXECUTE FUNCTION dp.club_guard_tab();
CREATE OR REPLACE FUNCTION dp.club_guard_order() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
DECLARE tab dp.comandas%ROWTYPE;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF OLD.comanda_id IS DISTINCT FROM NEW.comanda_id THEN RAISE EXCEPTION 'Vinculo da comanda imutável'; END IF;
  IF OLD.account_subject IS NOT NULL AND NEW.account_subject IS NULL AND NOT EXISTS(SELECT 1 FROM dp.customer_accounts WHERE subject=OLD.account_subject) THEN RETURN NEW; END IF;
  IF OLD.comanda_id IS NOT NULL AND (NEW.account_subject,NEW.customer_id,NEW.fulfillment) IS DISTINCT FROM (OLD.account_subject,OLD.customer_id,OLD.fulfillment) THEN RAISE EXCEPTION 'Identidade do pedido presencial imutável'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.comanda_id IS NULL THEN RETURN NEW; END IF;
 SELECT t.* INTO tab FROM dp.comandas t WHERE t.id=NEW.comanda_id FOR UPDATE;
 IF NOT FOUND OR tab.state<>'open' OR NEW.customer_id IS DISTINCT FROM tab.customer_id OR NEW.fulfillment->>'type' IS DISTINCT FROM 'table' OR NEW.fulfillment->>'table' IS DISTINCT FROM tab.table_number::text OR NEW.account_subject IS DISTINCT FROM tab.account_subject THEN RAISE EXCEPTION 'Comanda fechada ou identidade incompatível'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER dp_club_guard_order BEFORE INSERT OR UPDATE OF comanda_id,account_subject,customer_id,fulfillment ON dp.orders FOR EACH ROW EXECUTE FUNCTION dp.club_guard_order();
REVOKE ALL ON FUNCTION dp.club_open_tab(text,text,integer,text,boolean),dp.club_close_tab(uuid,text),dp.club_guard_tab(),dp.club_guard_order(),dp.check_comanda_identity() FROM PUBLIC;
COMMIT;
