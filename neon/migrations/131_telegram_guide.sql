CREATE TABLE IF NOT EXISTS dp.telegram_guide (
 chat_id bigint NOT NULL, sender_id bigint NOT NULL, message_id bigint NOT NULL,
 nonce text NOT NULL, payload text NOT NULL, expires_at timestamptz NOT NULL,
 PRIMARY KEY(chat_id,sender_id)
);
CREATE TABLE IF NOT EXISTS dp.telegram_bot_messages (
 chat_id bigint NOT NULL, message_id bigint NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), removed_at timestamptz,
 PRIMARY KEY(chat_id,message_id)
);
REVOKE ALL ON dp.telegram_guide, dp.telegram_bot_messages FROM PUBLIC;