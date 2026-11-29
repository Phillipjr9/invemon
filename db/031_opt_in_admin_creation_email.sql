-- Account creation emails are opt-in; existing queued mail is not modified.
CREATE OR REPLACE FUNCTION enqueue_admin_account_email() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event_type text;
BEGIN
 IF TG_TABLE_NAME='admin_balance_adjustments' THEN event_type:='admin_balance_adjusted';
 ELSE
  IF NEW.action='user.create' AND coalesce(NEW.payload->>'sendEmail','false')<>'true' THEN RETURN NEW; END IF;
  event_type:=CASE NEW.action WHEN 'staff.set' THEN 'admin_access_changed' WHEN 'user.create' THEN 'admin_account_created' WHEN 'setup.send' THEN 'admin_setup_requested' END;
 END IF;
 IF event_type IS NULL THEN RETURN NEW; END IF;
 INSERT INTO email_outbox(id,user_id,event_key,type,payload)
 VALUES(gen_random_uuid(),NEW.user_id,'admin-event:'||event_type||':'||NEW.id::text,event_type,jsonb_build_object('reference',NEW.id::text,'occurredAt',NEW.created_at))
 ON CONFLICT(event_key) DO NOTHING;
 RETURN NEW;
END; $$;
