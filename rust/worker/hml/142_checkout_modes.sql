-- Qualification only. New scoped writer for the existing CPF domain and exact-ID
-- pre-order claim. The API role must never get direct comanda table access.
BEGIN;
CREATE FUNCTION xtl_checkout.insert_account_order(
 p_id text,p_subject text,p_name text,p_phone text,p_items jsonb,p_note text,p_total integer,p_hash text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE tab record; changed integer;
BEGIN
 IF p_id IS NULL OR p_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    OR p_subject IS NULL OR p_name IS NULL OR p_phone IS NULL
    OR p_total IS NULL OR p_total < 0 OR p_total > 1000000
    OR p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$'
    OR p_items IS NULL OR jsonb_typeof(p_items)<>'array' OR jsonb_array_length(p_items)=0
    OR p_note IS NULL OR length(p_note)>400 THEN RETURN false; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(lower(p_id),0));
 IF EXISTS(SELECT 1 FROM dp.orders WHERE request_id=p_id::uuid) THEN RETURN false; END IF;
 PERFORM 1 FROM dp.customer_accounts a WHERE a.subject=p_subject AND a.name=p_name
    AND a.phone=p_phone AND a.cpf_hash IS NOT NULL AND a.cpf_last2 IS NOT NULL FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO tab FROM xtl_checkout.account_tab(p_subject,p_id);
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO dp.orders(request_id,ref_code,customer_id,origin,status,telegram_state,items,fulfillment,note,
   subtotal_cents,delivery_fee_cents,payload_sha256,account_subject,contact_name,contact_phone,comanda_id)
 VALUES(p_id::uuid,upper(substr(p_id,1,8)),tab.customer_id,'site','awaiting_acceptance','pending',p_items,
   jsonb_strip_nulls(jsonb_build_object('type','table','table',tab.table_number::text)),p_note,
   p_total,NULL,p_hash,p_subject,p_name,p_phone,tab.tab_id)
 ON CONFLICT(request_id) DO NOTHING;
 GET DIAGNOSTICS changed=ROW_COUNT;
 RETURN changed=1;
END;
$$;
REVOKE ALL ON FUNCTION xtl_checkout.insert_account_order(text,text,text,text,jsonb,text,integer,text) FROM PUBLIC;

CREATE FUNCTION xtl_notify.claim_preorder(p_id uuid)
RETURNS TABLE(request_id uuid,ref_code text,items jsonb,fulfillment jsonb,subtotal_cents integer,delivery_fee_cents integer)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 WITH candidate AS (
   SELECT q.request_id FROM dp.xtl_order_outbox q JOIN dp.orders o ON o.request_id=q.request_id
   WHERE q.request_id=p_id AND q.event_type='order_registered' AND q.state='pending'
     AND o.status='pending_customer' AND o.telegram_state='pending'
   FOR UPDATE OF q SKIP LOCKED
 ), claimed AS (
   UPDATE dp.xtl_order_outbox q SET state='claimed',claimed_at=clock_timestamp(),attempts=q.attempts+1
   FROM candidate c WHERE q.request_id=c.request_id AND q.event_type='order_registered'
   RETURNING q.request_id
 )
 SELECT o.request_id,o.ref_code,o.items,o.fulfillment,o.subtotal_cents,o.delivery_fee_cents
 FROM dp.orders o JOIN claimed c ON c.request_id=o.request_id;
$$;
REVOKE ALL ON FUNCTION xtl_notify.claim_preorder(uuid) FROM PUBLIC;
COMMIT;
