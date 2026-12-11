-- Club profile and informational annual classification. No financial or prize effects.
BEGIN;
CREATE TABLE IF NOT EXISTS dp.club_profiles (
 subject text PRIMARY KEY REFERENCES dp.customer_accounts(subject) ON DELETE CASCADE,
 avatar_id integer NOT NULL DEFAULT 1 CHECK(avatar_id BETWEEN 1 AND 34),
 public_alias text NOT NULL UNIQUE DEFAULT ('Panque '||upper(substr(replace(gen_random_uuid()::text,'-',''),1,10))) CHECK(public_alias ~ '^Panque [A-F0-9]{10}$'),
 ranking_visible boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE dp.club_profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON dp.club_profiles FROM PUBLIC;
COMMIT;
