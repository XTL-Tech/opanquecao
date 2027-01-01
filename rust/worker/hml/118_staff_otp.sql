-- Dedicated staff OTP throttle. Only EXECUTE is granted to a dedicated service role.
CREATE SCHEMA IF NOT EXISTS xtl_staff_auth;
REVOKE ALL ON SCHEMA xtl_staff_auth FROM PUBLIC;
CREATE FUNCTION xtl_staff_auth.claim_otp(p_email text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE matched integer;
BEGIN
 IF p_email IS NULL OR length(p_email)>254 THEN RETURN false; END IF;
 UPDATE dp.staff SET otp_requested_at=clock_timestamp()
 WHERE lower(email)=lower(p_email) AND active=true
 AND role IN ('admin','manager','attendant','kitchen','courier')
 AND (otp_requested_at IS NULL OR otp_requested_at < clock_timestamp()-interval '90 seconds');
 GET DIAGNOSTICS matched=ROW_COUNT;
 IF matched>1 THEN RAISE EXCEPTION 'Ambiguous staff identity'; END IF;
 RETURN matched=1;
END;
$$;
REVOKE ALL ON FUNCTION xtl_staff_auth.claim_otp(text) FROM PUBLIC;
