-- Run only in disposable QA or the dedicated HML database, with separate authorization.
-- No login, password, or grants to existing operational roles.
CREATE SCHEMA IF NOT EXISTS xtl_public;
REVOKE ALL ON SCHEMA xtl_public FROM PUBLIC;
CREATE FUNCTION xtl_public.ad_playlist() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT coalesce(jsonb_agg(ad ORDER BY slot),'[]'::jsonb) FROM (
  SELECT slot,jsonb_build_object('slot',slot,'name',advertiser,'headline',headline,
    'description',description,'url',destination,'media',media_path,'seconds',seconds,
    'tv',show_tv,'checkout',show_checkout,
    'expiresAt',to_char(((ends_on+1)::timestamp AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'UTC',
      'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) AS ad
  FROM dp.ad_contracts
  WHERE state='active' AND starts_on<=(now() AT TIME ZONE 'America/Sao_Paulo')::date
    AND ends_on>=(now() AT TIME ZONE 'America/Sao_Paulo')::date
  ORDER BY slot LIMIT 2
 ) q
$$;
REVOKE ALL ON FUNCTION xtl_public.ad_playlist() FROM PUBLIC;
