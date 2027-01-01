-- Proposed native closing report. No automatic retry after a claimed date.
BEGIN;
CREATE SCHEMA xtl_nightly;
REVOKE ALL ON SCHEMA xtl_nightly FROM PUBLIC;
CREATE FUNCTION xtl_nightly.report_day(p_now timestamptz) RETURNS date
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT CASE extract(hour FROM p_now AT TIME ZONE 'America/Sao_Paulo')
   WHEN 23 THEN (p_now AT TIME ZONE 'America/Sao_Paulo')::date
   WHEN 0 THEN (p_now AT TIME ZONE 'America/Sao_Paulo')::date-1
   ELSE NULL END;
$$;
CREATE FUNCTION xtl_nightly.snapshot(p_day date) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT to_jsonb(agg)||jsonb_build_object('date',p_day::text,'formalClosing',
   (SELECT jsonb_build_object('counted_cash_cents',c.counted_cash_cents,'discrepancy_cents',c.discrepancy_cents)
    FROM dp.cash_closings c WHERE c.business_date=p_day))
 FROM (WITH bounds AS (SELECT (p_day::timestamp AT TIME ZONE 'America/Sao_Paulo') AS start_at, ((p_day+1)::timestamp AT TIME ZONE 'America/Sao_Paulo') AS end_at), vals AS (SELECT o.*, subtotal_cents+coalesce(delivery_fee_cents,0) AS amount, created_at>=b.start_at AND created_at<b.end_at AS ordered_today, paid_at>=b.start_at AND paid_at<b.end_at AND payment_status='paid' AS received_today FROM dp.reporting_orders o CROSS JOIN bounds b WHERE (created_at>=b.start_at AND created_at<b.end_at) OR (paid_at>=b.start_at AND paid_at<b.end_at) OR settled_business_date=p_day) SELECT count(*) FILTER(WHERE ordered_today) AS received_orders,count(*) FILTER(WHERE ordered_today AND status='cancelled') AS cancelled,count(*) FILTER(WHERE ordered_today AND status='delivered') AS delivered,count(*) FILTER(WHERE ordered_today AND status NOT IN ('delivered','cancelled')) AS open_orders,count(*) FILTER(WHERE ordered_today AND status<>'cancelled' AND payment_status='pending') AS unpaid,count(*) FILTER(WHERE ordered_today AND status<>'cancelled' AND fulfillment->>'type'='delivery' AND delivery_fee_cents IS NULL) AS unknown_fee,coalesce(sum(amount) FILTER(WHERE ordered_today AND status<>'cancelled' AND payment_status='pending'),0) AS unpaid_cents,count(*) FILTER(WHERE received_today) AS payments,count(*) FILTER(WHERE received_today AND status='cancelled') AS paid_cancelled,coalesce(sum(amount) FILTER(WHERE received_today),0) AS paid_total,coalesce(sum(amount) FILTER(WHERE received_today AND payment_method='cash'),0) AS cash,coalesce(sum(amount) FILTER(WHERE received_today AND payment_method='pix'),0) AS pix,coalesce(sum(amount) FILTER(WHERE received_today AND payment_method='credit'),0) AS credit,coalesce(sum(amount) FILTER(WHERE received_today AND payment_method='debit'),0) AS debit,coalesce(sum(amount) FILTER(WHERE received_today AND payment_method='other'),0) AS other,coalesce(sum(amount) FILTER(WHERE received_today AND payment_method IS NULL),0) AS unclassified,count(*) FILTER(WHERE settled_business_date=p_day AND status='delivered' AND payment_status='paid') AS settled_orders,coalesce(sum(amount) FILTER(WHERE settled_business_date=p_day AND status='delivered' AND payment_status='paid'),0) AS settled_total,count(*) FILTER(WHERE ordered_today AND payment_status='paid' AND paid_at>=(SELECT end_at FROM bounds)) AS late_payments,count(*) FILTER(WHERE payment_status='paid' AND paid_at IS NULL AND (ordered_today OR settled_business_date=p_day)) AS undated_payments,(SELECT count(*) FROM dp.orders o CROSS JOIN bounds b WHERE o.payment_status='paid' AND o.paid_at>=b.start_at AND o.paid_at<b.end_at AND NOT EXISTS(SELECT 1 FROM dp.reporting_orders r WHERE r.request_id=o.request_id)) AS excluded_payments FROM vals) agg;
$$;
CREATE FUNCTION xtl_nightly.claim_at(p_now timestamptz) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d date; s jsonb; changed integer;
BEGIN
 d:=xtl_nightly.report_day(p_now);
 IF d IS NULL THEN RETURN NULL; END IF;
 IF EXISTS(SELECT 1 FROM dp.telegram_nightly_reports WHERE business_date=d) THEN RETURN NULL; END IF;
 s:=xtl_nightly.snapshot(d);
 IF s IS NULL OR EXISTS(SELECT 1 FROM jsonb_each(s) k WHERE k.key NOT IN ('date','formalClosing')
    AND (jsonb_typeof(k.value)<>'number' OR (k.value::text)::numeric NOT BETWEEN 0 AND 9007199254740991))
    OR (s->>'paid_total')::numeric<>(s->>'cash')::numeric+(s->>'pix')::numeric+(s->>'credit')::numeric+
       (s->>'debit')::numeric+(s->>'other')::numeric+(s->>'unclassified')::numeric
    OR ((s->>'payments')::numeric=0 AND (s->>'paid_total')::numeric<>0) THEN
    RAISE EXCEPTION 'invalid nightly aggregate';
 END IF;
 INSERT INTO dp.telegram_nightly_reports(business_date,state,snapshot) VALUES(d,'sending',s)
 ON CONFLICT(business_date) DO NOTHING;
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>1 THEN RETURN NULL; END IF;
 RETURN s;
END;
$$;
-- The application cannot provide a clock or a fabricated snapshot.
CREATE FUNCTION xtl_nightly.claim() RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT xtl_nightly.claim_at(clock_timestamp());
$$;
CREATE FUNCTION xtl_nightly.finish(p_day date,p_state text,p_message bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_state IS NULL OR p_state NOT IN ('sent','uncertain') OR
   (p_state='sent' AND (p_message IS NULL OR p_message<=0)) OR
   (p_state='uncertain' AND p_message IS NOT NULL) THEN RETURN false; END IF;
 UPDATE dp.telegram_nightly_reports SET state=p_state,message_id=p_message,updated_at=clock_timestamp()
 WHERE business_date=p_day AND state='sending';
 RETURN FOUND;
END;
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA xtl_nightly FROM PUBLIC;
COMMIT;
