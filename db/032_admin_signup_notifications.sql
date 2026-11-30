-- Admin-facing sign-up inbox. Every new account records one notification with the
-- profile captured at creation time. Read state is per Administrator.
CREATE TABLE IF NOT EXISTS admin_notifications (
 id uuid PRIMARY KEY,
 kind text NOT NULL CHECK(kind IN ('signup')),
 user_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
 payload jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(kind,user_id)
);
CREATE INDEX IF NOT EXISTS admin_notifications_created_idx ON admin_notifications(created_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS admin_notification_reads (
 admin_id uuid NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
 notification_id uuid NOT NULL REFERENCES admin_notifications(id) ON DELETE CASCADE,
 read_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(admin_id,notification_id)
);
REVOKE ALL ON admin_notifications,admin_notification_reads FROM PUBLIC;

-- Capture the details the account was created with. No password hash, MFA
-- secret or session token is copied; those remain private to app_users.
CREATE OR REPLACE FUNCTION record_admin_signup_notification() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO admin_notifications(id,kind,user_id,payload,created_at)
 VALUES(gen_random_uuid(),'signup',NEW.id,jsonb_build_object(
  'email',NEW.email,
  'name',coalesce(NEW.profile->>'name',''),
  'profile',coalesce(NEW.profile,'{}'::jsonb),
  'emailVerified',NEW.email_verified_at IS NOT NULL,
  'accessStatus',coalesce(NEW.access_status,'active'),
  'registeredAt',NEW.created_at
 ),NEW.created_at)
 ON CONFLICT(kind,user_id) DO NOTHING;
 RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS app_user_admin_signup ON app_users;
CREATE TRIGGER app_user_admin_signup AFTER INSERT ON app_users FOR EACH ROW EXECUTE FUNCTION record_admin_signup_notification();

-- Existing accounts remain visible to Administrators after deployment.
INSERT INTO admin_notifications(id,kind,user_id,payload,created_at)
SELECT gen_random_uuid(),'signup',u.id,jsonb_build_object(
 'email',u.email,
 'name',coalesce(u.profile->>'name',''),
 'profile',coalesce(u.profile,'{}'::jsonb),
 'emailVerified',u.email_verified_at IS NOT NULL,
 'accessStatus',coalesce(u.access_status,'active'),
 'registeredAt',u.created_at
),u.created_at
FROM app_users u
ON CONFLICT(kind,user_id) DO NOTHING;

-- Optional operational email alert for explicitly configured Administrator IDs.
-- The full sign-up detail is rendered by the admin_signup_alert template.
ALTER TABLE email_outbox DROP CONSTRAINT IF EXISTS email_outbox_type_check;
ALTER TABLE email_outbox ADD CONSTRAINT email_outbox_type_check CHECK(type IN ('welcome','sign_in','password_changed','support_received','workspace_saved','preview','trade_settled','withdrawal_requested','withdrawal_reviewing','withdrawal_approved','withdrawal_rejected','withdrawal_cancelled','deposit_credited','payment_failed','payment_expired','admin_balance_adjusted','admin_access_changed','admin_account_created','admin_setup_requested','admin_account_updated','secure_message','account_notice','admin_signup_alert','promotion_reward_pending','promotion_reward_approved','promotion_reward_rejected','withdrawal_sent','withdrawal_completed','withdrawal_failed','withdrawal_refunded'));
