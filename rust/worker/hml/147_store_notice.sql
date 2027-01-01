-- Native store notice observations. Baseline is silent and ambiguous sends never retry.
BEGIN;
CREATE SCHEMA xtl_notice;
REVOKE ALL ON SCHEMA xtl_notice FROM PUBLIC;
CREATE TABLE dp.xtl_store_notice_events(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 from_open boolean NOT NULL,to_open boolean NOT NULL CHECK(from_open<>to_open),
 state text NOT NULL CHECK(state IN ('claimed','sent','uncertain','skipped')),
 observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 finished_at timestamptz,message_id bigint,
 CHECK((state='sent')=(message_id IS NOT NULL)),
 CHECK(message_id IS NULL OR message_id BETWEEN 1 AND 9007199254740991)
);
CREATE TABLE dp.xtl_store_notice_state(
 restaurant_id text PRIMARY KEY CHECK(restaurant_id='opanquecao'),
 open boolean NOT NULL,last_event_id bigint REFERENCES dp.xtl_store_notice_events(id)
);
REVOKE ALL ON dp.xtl_store_notice_events,dp.xtl_store_notice_state FROM PUBLIC;
CREATE FUNCTION xtl_notice.snapshot() RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 WITH t AS MATERIALIZED (SELECT clock_timestamp() AS n)
 SELECT jsonb_build_object('config',jsonb_build_object('time_zone',o.time_zone,
   'accepting_orders',o.accepting_orders,'enforce_opening_hours',o.enforce_opening_hours,
   'weekly_schedule',o.weekly_schedule,'holiday_exceptions',o.holiday_exceptions,'manual_state',o.manual_state),
   'date',to_char(t.n AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD'),
   'weekday',extract(dow FROM t.n AT TIME ZONE 'America/Sao_Paulo')::int,
   'minute',(extract(hour FROM t.n AT TIME ZONE 'America/Sao_Paulo')::int*60+extract(minute FROM t.n AT TIME ZONE 'America/Sao_Paulo')::int),
   'epoch_ms',floor(extract(epoch FROM t.n)*1000)::bigint,
   'override_ms',floor(extract(epoch FROM o.manual_override_until)*1000)::bigint,'revision',o.revision)
 FROM dp.store_operations o CROSS JOIN t WHERE o.restaurant_id='opanquecao' FOR SHARE OF o;
$$;
-- Trusted Rust policy computes the state from the locked snapshot. Reject stale
-- config, a changed database minute, or a manual override expiring since reading.
CREATE FUNCTION xtl_notice.claim(p_open boolean,p_revision integer,p_epoch_ms bigint) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE revision_now integer; override_ms bigint; now_ms bigint;
 current_state dp.xtl_store_notice_state%ROWTYPE; previous_event dp.xtl_store_notice_events%ROWTYPE; event_id bigint;
BEGIN
 IF p_open IS NULL OR p_revision IS NULL OR p_epoch_ms IS NULL THEN RETURN NULL; END IF;
 SELECT revision,floor(extract(epoch FROM manual_override_until)*1000)::bigint INTO revision_now,override_ms
 FROM dp.store_operations WHERE restaurant_id='opanquecao' FOR SHARE;
 IF NOT FOUND OR revision_now<>p_revision THEN RETURN NULL; END IF;
 now_ms:=floor(extract(epoch FROM clock_timestamp())*1000)::bigint;
 IF p_epoch_ms>now_ms OR p_epoch_ms<now_ms-5000 OR p_epoch_ms/60000<>now_ms/60000
   OR (override_ms IS NOT NULL AND override_ms>p_epoch_ms AND override_ms<=now_ms) THEN RETURN NULL; END IF;
 INSERT INTO dp.xtl_store_notice_state(restaurant_id,open) VALUES('opanquecao',p_open)
 ON CONFLICT(restaurant_id) DO NOTHING;
 IF FOUND THEN RETURN NULL; END IF;
 SELECT * INTO current_state FROM dp.xtl_store_notice_state WHERE restaurant_id='opanquecao' FOR UPDATE;
 IF current_state.last_event_id IS NOT NULL THEN
    SELECT * INTO previous_event FROM dp.xtl_store_notice_events WHERE id=current_state.last_event_id FOR UPDATE;
    IF previous_event.state='claimed' THEN
       IF previous_event.observed_at>clock_timestamp()-interval '2 minutes' THEN RETURN NULL; END IF;
       UPDATE dp.xtl_store_notice_events SET state='uncertain',finished_at=clock_timestamp()
       WHERE id=previous_event.id AND state='claimed';
    END IF;
 END IF;
 IF current_state.open=p_open THEN RETURN NULL; END IF;
 INSERT INTO dp.xtl_store_notice_events(from_open,to_open,state)
 VALUES(current_state.open,p_open,'claimed') RETURNING id INTO event_id;
 UPDATE dp.xtl_store_notice_state SET open=p_open,last_event_id=event_id WHERE restaurant_id='opanquecao';
 RETURN event_id;
END;
$$;
CREATE FUNCTION xtl_notice.finish(p_id bigint,p_state text,p_message bigint) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE current_state dp.xtl_store_notice_state%ROWTYPE; event dp.xtl_store_notice_events%ROWTYPE;
BEGIN
 IF p_id IS NULL OR p_state IS NULL OR p_state NOT IN ('sent','uncertain','skipped') OR
   (p_state='sent' AND (p_message IS NULL OR p_message NOT BETWEEN 1 AND 9007199254740991))
   OR (p_state<>'sent' AND p_message IS NOT NULL) THEN RETURN false; END IF;
 SELECT * INTO current_state FROM dp.xtl_store_notice_state WHERE restaurant_id='opanquecao' FOR UPDATE;
 IF NOT FOUND OR current_state.last_event_id IS DISTINCT FROM p_id THEN RETURN false; END IF;
 SELECT * INTO event FROM dp.xtl_store_notice_events WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR event.state<>'claimed' THEN RETURN false; END IF;
 UPDATE dp.xtl_store_notice_events SET state=p_state,message_id=p_message,finished_at=clock_timestamp() WHERE id=p_id;
 IF p_state='skipped' THEN
   UPDATE dp.xtl_store_notice_state SET open=event.from_open,last_event_id=NULL WHERE restaurant_id='opanquecao';
 END IF;
 RETURN true;
END;
$$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA xtl_notice FROM PUBLIC;
COMMIT;
