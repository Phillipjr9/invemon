-- Bound the incoming-message alert scan without changing conversation records.
CREATE INDEX IF NOT EXISTS support_requests_recent_alert_idx ON support_requests(created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS support_messages_customer_alert_idx ON support_messages(created_at DESC,id DESC) WHERE actor_role='customer' AND visibility='public';
CREATE INDEX IF NOT EXISTS support_messages_staff_alert_idx ON support_messages(created_at DESC,id DESC) WHERE actor_role='staff' AND visibility='public';
