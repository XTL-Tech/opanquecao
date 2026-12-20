BEGIN;
CREATE FUNCTION xtl_account.address(p_owner text,p_id uuid,p_revision int,p_label text,p_data jsonb,p_remove boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF p_remove THEN
  DELETE FROM dp.customer_addresses WHERE owner_subject=p_owner AND id=p_id AND revision=p_revision
   RETURNING jsonb_build_object('removed',true) INTO result;
 ELSIF p_id IS NULL THEN
  INSERT INTO dp.customer_addresses(owner_subject,label,data) VALUES(p_owner,p_label,p_data)
   RETURNING jsonb_build_object('id',id,'label',label,'data',data,'revision',revision) INTO result;
 ELSE
  UPDATE dp.customer_addresses SET label=p_label,data=p_data,revision=revision+1,updated_at=now()
   WHERE owner_subject=p_owner AND id=p_id AND revision=p_revision
   RETURNING jsonb_build_object('id',id,'label',label,'data',data,'revision',revision) INTO result;
 END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION xtl_account.address(text,uuid,int,text,jsonb,boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION xtl_account.address(text,uuid,int,text,jsonb,boolean) TO xtl_account_access;
COMMIT;
