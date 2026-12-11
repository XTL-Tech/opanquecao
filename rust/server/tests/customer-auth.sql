\set ON_ERROR_STOP on
\ir ../../../neon/migrations/001_backoffice.sql
\ir ../../../neon/migrations/014_customer_accounts.sql
\ir ../../../neon/migrations/100_customer_cpf_delivery.sql
\ir ../../../neon/migrations/104_panquecoins_enrollment.sql
\ir ../../../neon/migrations/111_xtl_account_auth.sql
DO $$ BEGIN
 IF has_table_privilege('xtl_account_access','dp.customer_accounts','SELECT') OR has_table_privilege('xtl_account_access','dp.customer_otp_limits','UPDATE') THEN RAISE EXCEPTION 'excess privileges'; END IF;
 IF EXISTS(SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.pronamespace='xtl_account'::regnamespace AND a.grantee=0 AND a.privilege_type='EXECUTE') THEN RAISE EXCEPTION 'public execute'; END IF;
END $$;
SET ROLE xtl_account_access;
DO $$ DECLARE p jsonb; BEGIN
 IF NOT xtl_account.otp_reserve(repeat('a',64)) THEN RAISE EXCEPTION 'first reservation'; END IF;
 IF xtl_account.otp_reserve(repeat('a',64)) THEN RAISE EXCEPTION 'OTP replay'; END IF;
 p:=xtl_account.profile('customer-a',true,true);
 IF p->>'hasCpf'<>'false' OR p ? 'cpf_hash' THEN RAISE EXCEPTION 'profile leakage'; END IF;
 p:=xtl_account.save_profile('customer-a','Test A','51999999999',repeat('b',64),'01','1990-01-01',true,true,true);
 IF p IS NULL OR p->>'hasCpf'<>'true' OR p->>'termsAccepted'<>'true' OR p ? 'cpf_hash' THEN RAISE EXCEPTION 'profile save'; END IF;
 IF xtl_account.save_profile('customer-b','Test B','51988888888',repeat('b',64),'01','1990-01-01',true,true,true) IS NOT NULL THEN RAISE EXCEPTION 'duplicate CPF'; END IF;
 IF xtl_account.save_profile('customer-a','Test A','51999999999',repeat('c',64),'02','1990-01-01',true,true,true) IS NOT NULL THEN RAISE EXCEPTION 'CPF replacement'; END IF;
 IF xtl_account.save_profile('customer-c','Test C','51988888888',repeat('d',64),'03','1990-02-30',true,true,true) IS NOT NULL THEN RAISE EXCEPTION 'invalid date'; END IF;
END $$;
RESET ROLE;
