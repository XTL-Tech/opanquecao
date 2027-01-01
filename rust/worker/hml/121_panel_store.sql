CREATE SCHEMA IF NOT EXISTS xtl_panel_store;
REVOKE ALL ON SCHEMA xtl_panel_store FROM PUBLIC;
CREATE FUNCTION xtl_panel_store.get(p_actor text,p_owner text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE cfg jsonb; override_ms bigint;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM dp.staff WHERE user_id=p_actor AND active AND lower(email)=lower(p_owner)
 AND role IN ('admin','manager')) THEN RETURN jsonb_build_object('status',403); END IF;
 SELECT jsonb_build_object('accepting_orders',accepting_orders,'weekly_schedule',weekly_schedule,
    'holiday_exceptions',holiday_exceptions,'manual_state',manual_state,
    'manual_override_until',to_char(manual_override_until AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'revision',revision,'time_zone',time_zone,'enforce_opening_hours',enforce_opening_hours),
    floor(extract(epoch FROM manual_override_until)*1000)::bigint INTO cfg,override_ms
 FROM dp.store_operations WHERE restaurant_id='opanquecao';
 RETURN jsonb_build_object('status',200,'config',cfg,'clock',jsonb_build_object(
   'date',to_char(statement_timestamp() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD'),
   'weekday',extract(dow FROM statement_timestamp() AT TIME ZONE 'America/Sao_Paulo')::integer,
   'minute',extract(hour FROM statement_timestamp() AT TIME ZONE 'America/Sao_Paulo')::integer*60
           + extract(minute FROM statement_timestamp() AT TIME ZONE 'America/Sao_Paulo')::integer,
   'epoch_ms',floor(extract(epoch FROM statement_timestamp())*1000)::bigint,'override_ms',override_ms));
END;
$$;
REVOKE ALL ON FUNCTION xtl_panel_store.get(text,text) FROM PUBLIC;
CREATE FUNCTION xtl_panel_store.save(p_actor text,p_owner text,p_revision integer,p_week jsonb,
 p_accepting boolean,p_mode text,p_minutes integer,p_special jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE until_time timestamptz; next_revision integer;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM dp.staff WHERE user_id=p_actor AND active AND lower(email)=lower(p_owner)
 AND role IN ('admin','manager')) THEN RETURN jsonb_build_object('status',403); END IF;
 IF p_revision IS NULL OR p_revision<0 OR p_accepting IS NULL OR p_mode IS NULL
 OR p_mode NOT IN ('auto','open','closed') OR jsonb_typeof(p_week) IS DISTINCT FROM 'object'
 OR (SELECT count(*) FROM jsonb_object_keys(p_week))<>7
 OR (p_special IS NOT NULL AND jsonb_typeof(p_special) IS DISTINCT FROM 'object') THEN
  RETURN jsonb_build_object('status',400);
 END IF;
 IF p_mode<>'auto' THEN
   IF p_minutes IS NULL OR p_minutes<5 OR p_minutes>1440 THEN RETURN jsonb_build_object('status',400); END IF;
   until_time=statement_timestamp()+make_interval(mins=>p_minutes);
 END IF;
 IF p_revision=0 THEN
   INSERT INTO dp.store_operations(restaurant_id,weekly_schedule,accepting_orders,manual_state,manual_override_until,updated_by,holiday_exceptions)
   VALUES('opanquecao',p_week,p_accepting,p_mode,until_time,p_actor,coalesce(p_special,'{}'::jsonb))
   ON CONFLICT DO NOTHING RETURNING revision INTO next_revision;
 ELSE
   UPDATE dp.store_operations SET weekly_schedule=p_week,accepting_orders=p_accepting,
     manual_state=p_mode,manual_override_until=until_time,updated_by=p_actor,
     holiday_exceptions=coalesce(p_special,holiday_exceptions),revision=revision+1,updated_at=now()
   WHERE restaurant_id='opanquecao' AND revision=p_revision RETURNING revision INTO next_revision;
 END IF;
 IF next_revision IS NULL THEN RETURN jsonb_build_object('status',409); END IF;
 RETURN jsonb_build_object('status',200,'revision',next_revision);
END;
$$;
REVOKE ALL ON FUNCTION xtl_panel_store.save(text,text,integer,jsonb,boolean,text,integer,jsonb) FROM PUBLIC;
