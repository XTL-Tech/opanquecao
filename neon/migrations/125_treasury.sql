BEGIN;
CREATE TABLE dp.treasury_obligations (
 id uuid PRIMARY KEY,
 cnpj text NOT NULL CHECK(cnpj ~ '^[0-9]{14}$'),
 kind text NOT NULL CHECK(kind IN ('loan','supplier','other_payable','receivable')),
 counterparty text NOT NULL CHECK(length(counterparty) BETWEEN 2 AND 120),
 description text NOT NULL CHECK(length(description) BETWEEN 2 AND 200),
 contract_ref text NOT NULL DEFAULT '' CHECK(length(contract_ref)<=100),
 due_on date NOT NULL,
 principal_cents bigint NOT NULL CHECK(principal_cents BETWEEN 1 AND 10000000000),
 charges_cents bigint NOT NULL DEFAULT 0 CHECK(charges_cents BETWEEN 0 AND 10000000000),
 payload_hash text NOT NULL CHECK(payload_hash ~ '^[0-9a-f]{64}$'),
 created_by text NOT NULL REFERENCES dp.staff(user_id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX dp_treasury_due ON dp.treasury_obligations(cnpj,due_on);
CREATE TABLE dp.treasury_settlements (
 id uuid PRIMARY KEY,
 obligation_id uuid NOT NULL REFERENCES dp.treasury_obligations(id),
 settled_on date NOT NULL,
 principal_cents bigint NOT NULL CHECK(principal_cents BETWEEN 0 AND 10000000000),
 charges_cents bigint NOT NULL CHECK(charges_cents BETWEEN 0 AND 10000000000),
 created_by text NOT NULL REFERENCES dp.staff(user_id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(principal_cents+charges_cents>0)
);
CREATE INDEX dp_treasury_settlements_obligation ON dp.treasury_settlements(obligation_id);
CREATE TABLE dp.treasury_voids (
 obligation_id uuid PRIMARY KEY REFERENCES dp.treasury_obligations(id),
 reason text NOT NULL CHECK(length(reason) BETWEEN 3 AND 300),
 created_by text NOT NULL REFERENCES dp.staff(user_id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE dp.treasury_cash_snapshots (
 id uuid PRIMARY KEY,
 cnpj text NOT NULL CHECK(cnpj ~ '^[0-9]{14}$'),
 amount_cents bigint NOT NULL CHECK(amount_cents BETWEEN -10000000000 AND 10000000000),
 reserve_cents bigint NOT NULL CHECK(reserve_cents BETWEEN 0 AND 10000000000),
 created_by text NOT NULL REFERENCES dp.staff(user_id),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX dp_treasury_cash_recent ON dp.treasury_cash_snapshots(cnpj,created_at DESC);
CREATE FUNCTION dp.treasury_settle(p_id uuid,p_obligation uuid,p_on date,p_principal bigint,p_charges bigint,p_actor text)
RETURNS uuid LANGUAGE plpgsql SET search_path='' AS $$
DECLARE o dp.treasury_obligations%ROWTYPE; prior dp.treasury_settlements%ROWTYPE; a bigint; b bigint;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM dp.staff WHERE user_id=p_actor AND active AND role IN ('admin','manager')) THEN RETURN NULL; END IF;
 SELECT * INTO o FROM dp.treasury_obligations WHERE id=p_obligation FOR UPDATE;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT * INTO prior FROM dp.treasury_settlements WHERE id=p_id;
 IF FOUND THEN
  IF (prior.obligation_id,prior.settled_on,prior.principal_cents,prior.charges_cents)=(p_obligation,p_on,p_principal,p_charges) THEN RETURN p_id; END IF;
  RETURN NULL;
 END IF;
 IF EXISTS(SELECT 1 FROM dp.treasury_voids WHERE obligation_id=p_obligation) OR p_on>(now() AT TIME ZONE 'America/Sao_Paulo')::date OR p_principal<0 OR p_charges<0 OR p_principal+p_charges<=0 THEN RETURN NULL; END IF;
 SELECT coalesce(sum(principal_cents),0),coalesce(sum(charges_cents),0) INTO a,b FROM dp.treasury_settlements WHERE obligation_id=p_obligation;
 IF a+p_principal>o.principal_cents OR b+p_charges>o.charges_cents THEN RETURN NULL; END IF;
 INSERT INTO dp.treasury_settlements(id,obligation_id,settled_on,principal_cents,charges_cents,created_by) VALUES(p_id,p_obligation,p_on,p_principal,p_charges,p_actor);
 RETURN p_id;
END $$;
CREATE FUNCTION dp.treasury_void(p_obligation uuid,p_reason text,p_actor text)
RETURNS uuid LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM dp.staff WHERE user_id=p_actor AND active AND role IN ('admin','manager')) THEN RETURN NULL; END IF;
 PERFORM 1 FROM dp.treasury_obligations WHERE id=p_obligation FOR UPDATE;
 IF NOT FOUND OR EXISTS(SELECT 1 FROM dp.treasury_settlements WHERE obligation_id=p_obligation) THEN RETURN NULL; END IF;
 INSERT INTO dp.treasury_voids(obligation_id,reason,created_by) VALUES(p_obligation,p_reason,p_actor) ON CONFLICT DO NOTHING;
 RETURN p_obligation;
END $$;
ALTER TABLE dp.treasury_obligations ENABLE ROW LEVEL SECURITY;
ALTER TABLE dp.treasury_settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE dp.treasury_voids ENABLE ROW LEVEL SECURITY;
ALTER TABLE dp.treasury_cash_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON dp.treasury_obligations,dp.treasury_settlements,dp.treasury_voids,dp.treasury_cash_snapshots FROM PUBLIC;
REVOKE ALL ON FUNCTION dp.treasury_settle(uuid,uuid,date,bigint,bigint,text),dp.treasury_void(uuid,text,text) FROM PUBLIC;
COMMIT;
