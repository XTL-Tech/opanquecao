-- Disposable database only. Never infer the order from webhook input.
ALTER TABLE dp.asaas_sandbox ADD COLUMN order_id uuid UNIQUE REFERENCES dp.orders(request_id);

CREATE FUNCTION dp.reserve_fixture(wanted uuid)
RETURNS TABLE(ref text,cents integer)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  INSERT INTO dp.asaas_sandbox(order_id,external_ref,amount_cents,created_by,scenario)
  SELECT request_id,'dp-sandbox-order-'||gen_random_uuid()::text,
         subtotal_cents+delivery_fee_cents,'fixture','pix'
  FROM dp.orders WHERE request_id=wanted AND status='accepted' AND payment_status='pending'
  ON CONFLICT(order_id) DO NOTHING RETURNING external_ref,amount_cents
$$;

CREATE FUNCTION dp.settle_fixture(provider text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  UPDATE dp.orders o SET payment_status='paid',payment_method='pix',paid_at=now(),updated_by='fixture'
  FROM dp.asaas_sandbox s
  WHERE s.provider_checkout_id=provider AND s.status='active' AND s.scenario='pix'
    AND o.request_id=s.order_id AND o.status='accepted' AND o.payment_status='pending'
    AND o.subtotal_cents+o.delivery_fee_cents=s.amount_cents;
  RETURN FOUND;
END
$$;
REVOKE ALL ON FUNCTION dp.reserve_fixture(uuid),dp.settle_fixture(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dp.reserve_fixture(uuid),dp.settle_fixture(text) TO pay_fixture;
