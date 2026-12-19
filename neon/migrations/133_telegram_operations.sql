BEGIN;
-- Identificadores técnicos apenas. A atualização nunca armazena o corpo enviado pelo Telegram.
CREATE TABLE IF NOT EXISTS dp.telegram_updates (
 bot_id bigint NOT NULL, update_id bigint NOT NULL,
 received_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(bot_id,update_id)
);
CREATE INDEX IF NOT EXISTS telegram_updates_received ON dp.telegram_updates(received_at);
CREATE TABLE IF NOT EXISTS dp.telegram_boards (
 area text PRIMARY KEY, chat_id bigint NOT NULL, bot_id bigint NOT NULL,
 message_id bigint NOT NULL CHECK(message_id>0), actor text NOT NULL,
 pinned boolean NOT NULL DEFAULT false, digest text, lease uuid, lease_until timestamptz,
 failures integer NOT NULL DEFAULT 0, retry_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(chat_id,bot_id,message_id)
);
ALTER TABLE dp.telegram_reminders ADD COLUMN IF NOT EXISTS attempts integer NOT NULL DEFAULT 1;
ALTER TABLE dp.telegram_reminders ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE dp.telegram_reminders ADD COLUMN IF NOT EXISTS retry_at timestamptz;
ALTER TABLE dp.telegram_updates ENABLE ROW LEVEL SECURITY;
ALTER TABLE dp.telegram_boards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON dp.telegram_updates,dp.telegram_boards FROM PUBLIC;
-- Preservar o histórico, retirando o acesso da antiga conta técnica de gerente.
UPDATE dp.staff SET active=false WHERE user_id='service:telegram-group'
 AND email='telegram-group@service.invalid' AND role='manager' AND active;
COMMIT;
