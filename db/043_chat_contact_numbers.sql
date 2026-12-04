-- Verified Super Admins control the phone numbers shown alongside private conversations.
CREATE TABLE IF NOT EXISTS chat_contact_settings (
 id boolean PRIMARY KEY DEFAULT true CHECK(id),
 numbers jsonb NOT NULL DEFAULT '[]'::jsonb CHECK(jsonb_typeof(numbers)='array' AND jsonb_array_length(numbers)<=5),
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 updated_by uuid REFERENCES app_users(id),
 updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO chat_contact_settings(id) VALUES(true) ON CONFLICT(id) DO NOTHING;
CREATE TABLE IF NOT EXISTS chat_contact_events (
 id uuid PRIMARY KEY,
 actor_id uuid NOT NULL REFERENCES app_users(id),
 revision integer NOT NULL,
 numbers jsonb NOT NULL,
 reason text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS chat_contact_events_immutable ON chat_contact_events;
CREATE TRIGGER chat_contact_events_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON chat_contact_events FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();
REVOKE ALL ON chat_contact_settings,chat_contact_events FROM PUBLIC;
