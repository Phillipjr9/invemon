# Incident controls: initial scope

The Super Admin **System operations** view can pause or resume **new withdrawal requests** and **new internal inventory quotes/trades** separately. These are narrow controls, not a global emergency stop.

## What they do

- Only a verified-email, MFA-verified Super Admin can change a control through the API. A current password, a 10–1,000 character internal reason, a confirmation and the current revision are required. Conflicting or repeated stale changes fail; refresh before retrying. Changes and the reason are recorded atomically in immutable `incident_control_events`; the consolidated audit shows actor, feature, action and time but not the private reason.
- A pause blocks new withdrawal-request inserts, new internal quotes and new internal trades at the database boundary. The request/trade transaction rolls back, including any reservation, journal or associated notifications created earlier in that transaction. Returning a previously completed idempotent request or trade is still allowed at the database boundary. The customer pages show a temporary-pause message on refresh.
- Each protected insert takes a shared lock on its control row and changing the control takes an exclusive row lock. A pause waits for protected transactions already past their guard to finish; transactions not yet past it see the new state and fail. Transaction failures and connection failures require checking actual recorded history before retrying. Lock timeouts and hosted concurrency must be tested against the real database in an isolated environment.
- A pause leaves all existing balances, holds, completed trades and prior requests unchanged. Customers can still cancel eligible withdrawals. It does **not** stop manual payout preparation/recording, transfers already initiated externally, deposits/callbacks, referral rewards, promotions, account changes, order execution adapters, emails or other actions. Use existing flags, provider controls and the incident runbook for those separately.
- Resuming removes only this pause. Existing feature flags, authentication, policy acceptance, available balances, destination encryption and other controls remain in effect. Unpaused does not mean configured or operational.

## Deployment and response

Migration `050_incident_controls.sql` is required before deploying matching application code. It initializes both controls unpaused without enabling any other feature, and reapplication preserves existing states. Back up and validate migrations in an isolated environment. Do not run a pause test against real customer activity without authorization. Failure of the control table or guard does not certify a successful pause; use independent operational safeguards. No automated escalation or external notification is supplied. Coordinate incident ownership, check outstanding activity, reconcile real provider activity, and agree on customer communications before resuming.

The owner should establish an independently tested break-glass procedure for a database outage or compromised Super Admin access; these controls rely on the database and normal staff authentication. PGlite tests verify logic and rollback, not hosted database concurrency or live payments.
