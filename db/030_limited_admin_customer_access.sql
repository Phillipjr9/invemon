-- Expand assigned-customer access controls without granting ownership reassignment.
CREATE OR REPLACE FUNCTION manage_investment_customer(p_id uuid,p_actor uuid,p_user uuid,p_action text,p_data jsonb,p_revision integer,p_super boolean) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE prior customer_management_events; target app_users; portfolio investment_portfolios; current_revision integer;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('customer-operation:'||p_id::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('staff-user:'||p_user::text,0));
 SELECT * INTO target FROM app_users WHERE id=p_user FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Customer not found' USING ERRCODE='P0002'; END IF;
 IF EXISTS(SELECT 1 FROM staff_access WHERE user_id=p_user AND active) OR p_actor=p_user THEN RAISE EXCEPTION 'Staff accounts require staff management' USING ERRCODE='42501'; END IF;
 IF NOT p_super AND (NOT admin_owns_customer(p_actor,p_user) OR p_action='owner.set') THEN RAISE EXCEPTION 'Customer scope denied' USING ERRCODE='42501'; END IF;
 SELECT * INTO prior FROM customer_management_events WHERE id=p_id;
 IF FOUND THEN
  IF prior.actor_id<>p_actor OR prior.user_id<>p_user OR prior.action<>p_action OR prior.payload<>p_data THEN RAISE EXCEPTION 'Retry details changed' USING ERRCODE='40001'; END IF;
  RETURN p_user;
 END IF;
 CASE p_action
 WHEN 'profile.update' THEN
  IF target.profile IS DISTINCT FROM p_data->'expectedProfile' THEN RAISE EXCEPTION 'Profile changed' USING ERRCODE='40001'; END IF;
  UPDATE app_users SET profile=jsonb_set(profile,'{name}',to_jsonb(p_data->>'name')) WHERE id=p_user;
 WHEN 'access.set' THEN
  IF target.access_status<>p_data->>'expectedStatus' THEN RAISE EXCEPTION 'Access changed' USING ERRCODE='40001'; END IF;
  UPDATE app_users SET access_status=p_data->>'status' WHERE id=p_user;
  DELETE FROM app_sessions WHERE user_id=p_user;
 WHEN 'sessions.revoke' THEN DELETE FROM app_sessions WHERE user_id=p_user;
 WHEN 'owner.set' THEN
  SELECT revision INTO current_revision FROM customer_admin_assignments WHERE user_id=p_user FOR UPDATE;
  IF coalesce(current_revision,0)<>p_revision THEN RAISE EXCEPTION 'Owner changed' USING ERRCODE='40001'; END IF;
  INSERT INTO customer_admin_assignments(user_id,owner_id) VALUES(p_user,(p_data->>'ownerId')::uuid)
  ON CONFLICT(user_id) DO UPDATE SET owner_id=excluded.owner_id,revision=customer_admin_assignments.revision+1,updated_at=now();
 WHEN 'portfolio.create' THEN
  INSERT INTO investment_portfolios(id,user_id,label,strategy,status) VALUES(p_id,p_user,p_data->>'label',p_data->>'strategy','open');
 WHEN 'portfolio.update' THEN
  SELECT * INTO portfolio FROM investment_portfolios WHERE id=(p_data->>'portfolioId')::uuid AND user_id=p_user FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Portfolio not found' USING ERRCODE='P0002'; END IF;
  IF portfolio.revision<>p_revision THEN RAISE EXCEPTION 'Portfolio changed' USING ERRCODE='40001'; END IF;
  IF portfolio.status='closed' THEN RAISE EXCEPTION 'Closed portfolios are immutable' USING ERRCODE='40001'; END IF;
  UPDATE investment_portfolios SET label=p_data->>'label',status=p_data->>'status',revision=revision+1,updated_at=now() WHERE id=portfolio.id;
 ELSE RAISE EXCEPTION 'Unsupported operation' USING ERRCODE='22023';
 END CASE;
 INSERT INTO customer_management_events(id,actor_id,user_id,action,payload) VALUES(p_id,p_actor,p_user,p_action,p_data);
 RETURN p_user;
END; $$;
REVOKE ALL ON FUNCTION manage_investment_customer(uuid,uuid,uuid,text,jsonb,integer,boolean) FROM PUBLIC;
