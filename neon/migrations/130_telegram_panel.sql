CREATE TABLE IF NOT EXISTS dp.telegram_panel_actions (
 id uuid PRIMARY KEY,
 chat_id bigint NOT NULL,
 sender_id bigint NOT NULL,
 message_id bigint NOT NULL,
 digest text NOT NULL,
 operation text NOT NULL,
 state text NOT NULL CHECK(state IN ('pending','claimed','cancelled','done','failed')),
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(chat_id,message_id)
);
REVOKE ALL ON dp.telegram_panel_actions FROM PUBLIC;
INSERT INTO dp.staff(user_id,email,role,active)
VALUES ('service:telegram-group','telegram-group@service.invalid','manager',true)
ON CONFLICT(user_id) DO NOTHING;
CREATE TABLE IF NOT EXISTS dp.telegram_qa_removals (
 id uuid PRIMARY KEY, message_id bigint NOT NULL, created_at timestamptz NOT NULL,
 removed_at timestamptz
);
REVOKE ALL ON dp.telegram_qa_removals FROM PUBLIC;