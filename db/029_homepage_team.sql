-- Only genuine Invemon team members belong here. Independent editorial profiles
-- are maintained separately and are never copied into this directory.
CREATE TABLE IF NOT EXISTS homepage_team (
 id uuid PRIMARY KEY, revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 name text NOT NULL, role text NOT NULL, bio text NOT NULL,
 image text NOT NULL CHECK(length(image) BETWEEN 1 AND 64000), image_credit text NOT NULL, links jsonb NOT NULL DEFAULT '{}',
 sort_order integer NOT NULL DEFAULT 100 CHECK(sort_order BETWEEN 0 AND 9999), published boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS homepage_team_events (
 request_id uuid PRIMARY KEY, profile_id uuid NOT NULL REFERENCES homepage_team(id),
 actor_id uuid NOT NULL REFERENCES app_users(id), payload_hash text NOT NULL,
 revision integer NOT NULL, published boolean NOT NULL, reason text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE OR REPLACE FUNCTION save_homepage_team(p_request uuid,p_id uuid,p_actor uuid,p_revision integer,p_hash text,p_data jsonb,p_reason text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE old_event homepage_team_events%ROWTYPE; next_revision integer;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('homepage-team-management',0));
 SELECT * INTO old_event FROM homepage_team_events WHERE request_id=p_request;
 IF FOUND THEN
  IF old_event.actor_id<>p_actor OR old_event.profile_id<>p_id OR old_event.payload_hash<>p_hash THEN
   RAISE EXCEPTION 'Replay differs' USING ERRCODE='40001';
  END IF;
  RETURN old_event.revision;
 END IF;
 IF p_revision=0 THEN
  IF (SELECT count(*) FROM homepage_team)>=50 THEN RAISE EXCEPTION 'Directory full' USING ERRCODE='54000'; END IF;
  INSERT INTO homepage_team(id,name,role,bio,image,image_credit,links,sort_order,published)
   VALUES(p_id,p_data->>'name',p_data->>'role',p_data->>'bio',p_data->>'image',p_data->>'imageCredit',p_data->'links',(p_data->>'sortOrder')::integer,(p_data->>'published')::boolean)
   ON CONFLICT(id) DO NOTHING RETURNING revision INTO next_revision;
 ELSE
  UPDATE homepage_team SET name=p_data->>'name',role=p_data->>'role',bio=p_data->>'bio',image=p_data->>'image',image_credit=p_data->>'imageCredit',links=p_data->'links',sort_order=(p_data->>'sortOrder')::integer,published=(p_data->>'published')::boolean,revision=revision+1,updated_at=now()
   WHERE id=p_id AND revision=p_revision RETURNING revision INTO next_revision;
 END IF;
 IF next_revision IS NULL THEN RAISE EXCEPTION 'Profile changed' USING ERRCODE='40001'; END IF;
 INSERT INTO homepage_team_events(request_id,profile_id,actor_id,payload_hash,revision,published,reason)
  VALUES(p_request,p_id,p_actor,p_hash,next_revision,(p_data->>'published')::boolean,p_reason);
 INSERT INTO security_events(id,user_id,action) VALUES(gen_random_uuid(),p_actor,'homepage.team.updated:'||p_id::text);
 RETURN next_revision;
END $$;
CREATE OR REPLACE FUNCTION protect_homepage_team_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Team publication history is append-only'; END $$;
DROP TRIGGER IF EXISTS homepage_team_events_immutable ON homepage_team_events;
CREATE TRIGGER homepage_team_events_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON homepage_team_events FOR EACH STATEMENT EXECUTE FUNCTION protect_homepage_team_event();
