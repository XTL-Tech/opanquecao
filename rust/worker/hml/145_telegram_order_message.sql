-- Scoped message projections; no raw customer/account access.
BEGIN;
CREATE FUNCTION xtl_telegram.message_projection(o dp.orders) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT xtl_telegram.order_projection(o)||jsonb_build_object(
 'contact_name',o.contact_name,'contact_phone',o.contact_phone,'note',o.note,
 'items',(SELECT jsonb_agg(jsonb_build_object('product',i->'product','option',i->'option',
   'quantity',i->'quantity','cents',i->'cents','flavors',i->'flavors','freeExtras',i->'freeExtras',
   'paidExtras',i->'paidExtras','note',i->'note') ORDER BY ord)
   FROM jsonb_array_elements(o.items) WITH ORDINALITY AS item(i,ord)),
 'fulfillment',jsonb_build_object('type',o.fulfillment->'type','table',o.fulfillment->'table',
   'city',o.fulfillment->'city','street',o.fulfillment->'street','number',o.fulfillment->'number',
   'neighborhood',o.fulfillment->'neighborhood','complement',o.fulfillment->'complement',
   'reference',o.fulfillment->'reference','postalCode',o.fulfillment->'postalCode',
   'location',CASE WHEN jsonb_typeof(o.fulfillment->'location')='object' THEN
       jsonb_build_object('latitude',o.fulfillment->'location'->'latitude','longitude',o.fulfillment->'location'->'longitude') ELSE NULL END)
 );
$$;
CREATE FUNCTION xtl_notify.order_message(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT xtl_telegram.message_projection(o) FROM dp.orders o JOIN dp.xtl_order_outbox q USING(request_id)
 WHERE o.request_id=p_id AND o.origin='site' AND o.status IN ('pending_customer','awaiting_acceptance')
  AND o.telegram_state='pending' AND q.event_type='order_registered' AND q.state='claimed';
$$;
CREATE FUNCTION xtl_telegram.order_message(p_id uuid,p_chat bigint,p_message bigint) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT xtl_telegram.message_projection(o) FROM dp.orders o JOIN dp.xtl_order_telegram_receipts r USING(request_id)
 WHERE o.request_id=p_id AND r.chat_id=p_chat AND r.message_id=p_message AND o.origin='site'
  AND o.telegram_state='sent';
$$;
REVOKE ALL ON FUNCTION xtl_telegram.message_projection(dp.orders),xtl_notify.order_message(uuid),
 xtl_telegram.order_message(uuid,bigint,bigint) FROM PUBLIC;
COMMIT;
