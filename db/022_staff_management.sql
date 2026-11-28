CREATE TABLE IF NOT EXISTS staff_access (
 user_id uuid PRIMARY KEY REFERENCES app_users(id),
 active boolean NOT NULL,
 permissions jsonb NOT NULL CHECK(jsonb_typeof(permissions)='array'),
 revision integer NOT NULL CHECK(revision>0),
 updated_by uuid NOT NULL REFERENCES app_users(id),
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS staff_management_events (
 id uuid PRIMARY KEY,
 actor_id uuid NOT NULL REFERENCES app_users(id),
 user_id uuid NOT NULL REFERENCES app_users(id),
 action text NOT NULL,
 payload jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
DROP TRIGGER IF EXISTS staff_management_events_immutable ON staff_management_events;
CREATE TRIGGER staff_management_events_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON staff_management_events FOR EACH STATEMENT EXECUTE FUNCTION ledger_immutable();
CREATE OR REPLACE FUNCTION admin_manage_staff(p_id uuid,p_actor uuid,p_user uuid,p_action text,p_data jsonb,p_hash text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE previous staff_management_events; current_revision integer;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('staff-operation:'||p_id::text,0));
 SELECT * INTO previous FROM staff_management_events WHERE id=p_id;
 IF FOUND THEN
  IF previous.actor_id<>p_actor OR previous.user_id<>p_user OR previous.action<>p_action OR previous.payload<>p_data THEN RAISE EXCEPTION 'Retry details changed' USING ERRCODE='40001'; END IF;
  RETURN p_user;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('staff-user:'||p_user::text,0));
 IF p_action='user.create' THEN
  INSERT INTO app_users(id,email,password_hash,profile) VALUES(p_user,p_data->>'email',p_hash,jsonb_build_object('name',p_data->>'name','plan','Free','monthlyAmount','0'));
 ELSIF p_action NOT IN ('staff.set','setup.send') THEN RAISE EXCEPTION 'Unsupported operation' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM app_users WHERE id=p_user) THEN RAISE EXCEPTION 'User not found' USING ERRCODE='P0002'; END IF;
 IF p_action='staff.set' OR (p_action='user.create' AND p_data->>'role'='admin') THEN
  SELECT revision INTO current_revision FROM staff_access WHERE user_id=p_user FOR UPDATE;
  IF coalesce(current_revision,0)<>(p_data->>'revision')::integer THEN RAISE EXCEPTION 'Staff access changed' USING ERRCODE='40001'; END IF;
  INSERT INTO staff_access(user_id,active,permissions,revision,updated_by) VALUES(p_user,(p_data->>'active')::boolean,p_data->'permissions',1,p_actor)
  ON CONFLICT(user_id) DO UPDATE SET active=excluded.active,permissions=excluded.permissions,revision=staff_access.revision+1,updated_by=p_actor,updated_at=now();
  DELETE FROM app_sessions WHERE user_id=p_user;
 END IF;
 INSERT INTO staff_management_events(id,actor_id,user_id,action,payload) VALUES(p_id,p_actor,p_user,p_action,p_data);
 INSERT INTO security_events(id,user_id,action) VALUES(gen_random_uuid(),p_actor,'admin.'||p_action||':'||p_user::text);
 RETURN p_user;
END; $$;
REVOKE ALL ON staff_access,staff_management_events FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_manage_staff(uuid,uuid,uuid,text,jsonb,text) FROM PUBLIC;
