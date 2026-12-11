-- Account authentication and profile boundary. Never apply on commercial DB automatically.
BEGIN;
CREATE SCHEMA IF NOT EXISTS xtl_account;
REVOKE ALL ON SCHEMA xtl_account FROM PUBLIC;
CREATE OR REPLACE FUNCTION xtl_account.otp_reserve(p_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n integer;
BEGIN
 IF p_hash IS NULL OR p_hash !~ '^[a-f0-9]{64}$' THEN RETURN false; END IF;
 INSERT INTO dp.customer_otp_limits(email_key) VALUES(p_hash)
 ON CONFLICT(email_key) DO UPDATE SET requested_at=now()
 WHERE dp.customer_otp_limits.requested_at<now()-interval '90 seconds';
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n=1;
END $$;
CREATE OR REPLACE FUNCTION xtl_account.profile(p_subject text,p_cpf boolean,p_loyalty boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 INSERT INTO dp.customer_accounts(subject) VALUES(p_subject) ON CONFLICT(subject) DO NOTHING;
 SELECT jsonb_build_object('name',name,'phone',phone)
 || CASE WHEN p_cpf OR p_loyalty THEN jsonb_build_object('hasCpf',cpf_hash IS NOT NULL,'cpfLast2',cpf_last2) ELSE '{}'::jsonb END
 || CASE WHEN p_loyalty THEN jsonb_build_object('birthDate',birth_date::text,'termsAccepted',loyalty_terms_at IS NOT NULL,'phoneVerified',phone_verified_at IS NOT NULL) ELSE '{}'::jsonb END
 INTO result FROM dp.customer_accounts WHERE subject=p_subject;
 RETURN result;
END $$;
CREATE OR REPLACE FUNCTION xtl_account.save_profile(p_subject text,p_name text,p_phone text,p_hash text,p_last text,p_birth text,p_terms boolean,p_cpf boolean,p_loyalty boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n integer; birth date;
BEGIN
 IF p_name IS NULL OR length(p_name) NOT BETWEEN 2 AND 80 OR p_phone IS NULL OR p_phone !~ '^[1-9][0-9]{9,10}$' THEN RETURN NULL; END IF;
 IF p_loyalty THEN
  IF p_birth IS NULL OR p_birth !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR p_name !~ '[^ ]+ +[^ ]+' THEN RETURN NULL; END IF;
  BEGIN birth:=p_birth::date; EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format THEN RETURN NULL; END;
  IF birth<'1900-01-01'::date OR birth>(now() AT TIME ZONE 'America/Sao_Paulo')::date THEN RETURN NULL; END IF;
 END IF;
 INSERT INTO dp.customer_accounts(subject) VALUES(p_subject) ON CONFLICT(subject) DO NOTHING;
 UPDATE dp.customer_accounts SET name=p_name,phone=p_phone,
 cpf_hash=CASE WHEN p_cpf OR p_loyalty THEN coalesce(cpf_hash,p_hash) ELSE cpf_hash END,
 cpf_last2=CASE WHEN p_cpf OR p_loyalty THEN coalesce(cpf_last2,p_last) ELSE cpf_last2 END,
 birth_date=CASE WHEN p_loyalty THEN birth ELSE birth_date END,
 loyalty_terms_at=CASE WHEN p_loyalty THEN coalesce(loyalty_terms_at,now()) ELSE loyalty_terms_at END,
 phone_verified_at=CASE WHEN phone=p_phone THEN phone_verified_at ELSE NULL END,
 phone_verified_by=CASE WHEN phone=p_phone THEN phone_verified_by ELSE NULL END,
 phone_challenge_hash=CASE WHEN phone=p_phone THEN phone_challenge_hash ELSE NULL END,
 phone_challenge_at=CASE WHEN phone=p_phone THEN phone_challenge_at ELSE NULL END,updated_at=now()
 WHERE subject=p_subject
 AND (NOT (p_cpf OR p_loyalty) OR ((cpf_hash IS NOT NULL OR p_hash IS NOT NULL) AND (p_hash IS NULL OR cpf_hash IS NULL OR cpf_hash=p_hash)))
 AND (NOT p_loyalty OR p_terms OR loyalty_terms_at IS NOT NULL);
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>1 THEN RETURN NULL; END IF;
 RETURN xtl_account.profile(p_subject,p_cpf,p_loyalty);
 EXCEPTION WHEN unique_violation THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION xtl_account.otp_reserve(text),xtl_account.profile(text,boolean,boolean),xtl_account.save_profile(text,text,text,text,text,text,boolean,boolean,boolean) FROM PUBLIC;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='xtl_account_access') THEN
 CREATE ROLE xtl_account_access NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
 END IF;
END $$;
GRANT USAGE ON SCHEMA xtl_account TO xtl_account_access;
GRANT EXECUTE ON FUNCTION xtl_account.otp_reserve(text),xtl_account.profile(text,boolean,boolean),xtl_account.save_profile(text,text,text,text,text,text,boolean,boolean,boolean) TO xtl_account_access;
COMMIT;
