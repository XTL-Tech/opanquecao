-- Dedicated catalog writer. No grants to PUBLIC and no access to orders/customers.
CREATE SCHEMA IF NOT EXISTS xtl_panel_catalog;
REVOKE ALL ON SCHEMA xtl_panel_catalog FROM PUBLIC;
CREATE FUNCTION xtl_panel_catalog.change_item(
 p_actor text,p_owner text,p_revision integer,p_category text,p_product text,
 p_variant text,p_price text,p_available boolean
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 current_data jsonb; rev integer; stamp timestamptz;
 cat_idx integer; item_idx integer; opt_idx integer; matched integer;
 item_path text[]; price_path text[]; old_price text; previous boolean;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM dp.staff WHERE user_id=p_actor AND active=true
     AND lower(email)=lower(p_owner) AND role IN ('admin','manager')) THEN
   RETURN jsonb_build_object('status',403,'error','Acesso não autorizado.');
 END IF;
 SELECT data,revision,updated_at INTO current_data,rev,stamp FROM dp.catalog WHERE id='opanquecao' FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('status',503,'error','Catálogo indisponível.'); END IF;
 IF rev IS DISTINCT FROM p_revision THEN
   RETURN jsonb_build_object('status',409,'error','Cardápio alterado em outra sessão.');
 END IF;
 IF jsonb_typeof(current_data->'categorias') IS DISTINCT FROM 'array' THEN
   RETURN jsonb_build_object('status',503,'error','Catálogo inválido.'); END IF;
 SELECT count(*),min(ord::integer-1) INTO matched,cat_idx
 FROM jsonb_array_elements(current_data->'categorias') WITH ORDINALITY AS c(data,ord)
 WHERE c.data->>'id'=p_category;
 IF matched<>1 THEN RETURN jsonb_build_object('status',404,'error','Categoria não encontrada ou ambígua.'); END IF;
 IF jsonb_typeof(current_data#>ARRAY['categorias',cat_idx::text,'itens']) IS DISTINCT FROM 'array' THEN
   RETURN jsonb_build_object('status',503,'error','Catálogo inválido.'); END IF;
 SELECT count(*),min(ord::integer-1) INTO matched,item_idx
 FROM jsonb_array_elements(current_data#>ARRAY['categorias',cat_idx::text,'itens']) WITH ORDINALITY AS i(data,ord)
 WHERE i.data->>'nome'=p_product;
 IF matched<>1 THEN RETURN jsonb_build_object('status',404,'error','Produto não encontrado ou ambíguo.'); END IF;
 item_path=ARRAY['categorias',cat_idx::text,'itens',item_idx::text];
 IF p_available IS NOT NULL AND p_price IS NULL AND p_variant IS NULL THEN
   previous=(current_data#>(item_path||ARRAY['available'])) IS DISTINCT FROM 'false'::jsonb;
   IF previous IS DISTINCT FROM p_available THEN
     IF p_available THEN current_data=current_data#-(item_path||ARRAY['available']);
     ELSE current_data=jsonb_set(current_data,item_path||ARRAY['available'],'false'::jsonb,true); END IF;
     UPDATE dp.catalog SET data=current_data,revision=revision+1,updated_at=now()
     WHERE id='opanquecao' RETURNING revision,updated_at INTO rev,stamp;
     INSERT INTO dp.catalog_availability_events(category,product,previous_available,available,actor_id)
     VALUES(p_category,p_product,previous,p_available,p_actor);
   END IF;
 ELSIF p_available IS NULL AND p_price IS NOT NULL AND p_variant IS NOT NULL THEN
   IF p_price !~ '^R\$ [0-9]{1,5},[0-9]{2}$' OR replace(substr(p_price,4),',','.')::numeric NOT BETWEEN 0.01 AND 10000 THEN
     RETURN jsonb_build_object('status',400,'error','Valor monetário inválido.');
   END IF;
   IF p_variant='preco' THEN
     price_path=item_path||ARRAY['preco'];
     IF (current_data#>>price_path) !~ '^R\$|^Consultar$' OR (current_data#>>price_path) IS NULL THEN price_path=NULL; END IF;
   ELSIF left(p_variant,5)='size:' THEN
     price_path=item_path||ARRAY['tamanhos',substr(p_variant,6)];
   ELSIF left(p_variant,5)='acai:' AND jsonb_typeof(current_data#>(item_path||ARRAY['tamanhos_acai']))='array' THEN
     SELECT count(*),min(ord::integer-1) INTO matched,opt_idx
     FROM jsonb_array_elements(current_data#>(item_path||ARRAY['tamanhos_acai'])) WITH ORDINALITY AS a(data,ord)
     WHERE a.data->>'tamanho'=substr(p_variant,6);
     IF matched=1 THEN price_path=item_path||ARRAY['tamanhos_acai',opt_idx::text,'preco']; END IF;
   END IF;
   IF price_path IS NULL OR jsonb_typeof(current_data#>price_path) IS DISTINCT FROM 'string' THEN
     RETURN jsonb_build_object('status',400,'error','Opção de preço inválida.');
   END IF;
   old_price=current_data#>>price_path;
   current_data=jsonb_set(current_data,price_path,to_jsonb(p_price),false);
   UPDATE dp.catalog SET data=current_data,revision=revision+1,updated_at=now()
   WHERE id='opanquecao' RETURNING revision,updated_at INTO rev,stamp;
   INSERT INTO dp.price_changes(category,product,variant,old_price,new_price,actor_id)
   VALUES(p_category,p_product,p_variant,old_price,p_price,p_actor);
 ELSE RETURN jsonb_build_object('status',400,'error','Seleção inválida.');
 END IF;
 RETURN jsonb_build_object('status',200,'catalog',jsonb_build_object('catalog',current_data,'revision',rev,
      'updated_at',to_char(stamp AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
END;
$$;
REVOKE ALL ON FUNCTION xtl_panel_catalog.change_item(text,text,integer,text,text,text,text,boolean) FROM PUBLIC;
