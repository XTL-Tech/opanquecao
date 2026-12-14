BEGIN;
CREATE TABLE IF NOT EXISTS dp.telegram_operator_links (
 staff_id text PRIMARY KEY REFERENCES dp.staff(user_id),
 telegram_user_id text UNIQUE CHECK(telegram_user_id ~ '^[0-9]{1,20}$'),
 pairing_hash text UNIQUE CHECK(pairing_hash ~ '^[0-9a-f]{64}$'),
 pairing_expires_at timestamptz,
 linked_at timestamptz,
 CHECK ((pairing_hash IS NULL)=(pairing_expires_at IS NULL))
);
COMMIT;
