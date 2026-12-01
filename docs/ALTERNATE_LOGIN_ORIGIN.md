# Alternate login origin: rollout notes

The app uses `APP_ORIGIN` as one canonical URL for security links, email and payment URLs. A comma-separated list in `APP_ORIGIN` is invalid and can break every state-changing request, including sign-in, as well as other URL generation. The runtime snapshot of the current deployment must be verified independently of project settings.

The local change in `server/core.mjs` accepts additional exact browser origins via `ADDITIONAL_APP_ORIGINS`, while preserving the canonical origin for links. It does not trust request Host or wildcard names; production origins must be HTTPS. Configure explicitly:

- `APP_ORIGIN=https://www.invemon.org`
- `ADDITIONAL_APP_ORIGINS=https://invemon.vercel.app`

Do not enter both values into APP_ORIGIN. Project environment edits apply to future builds, not necessarily the currently live deployment; coordinate config and the compatible code deployment. Confirm `RUN_DB_MIGRATIONS` is false, examine inherited environment behavior, and perform a controlled deployment and rollback plan. PR #20 contains unrelated trading and polling work, and branch commit 786ceda was promoted independently; do not assume production matches main. Production schema state of migration 040 is unverified.

Sessions use `__Host-` host-only cookies, so each host requires its own sign-in. Email recovery links use the canonical origin. For Google sign-in, Google Cloud's OAuth client must explicitly authorize both browser origins, and only a real end-to-end user test can establish that it works. Verify password login/MFA, logout, CSRF rejection, recovery links and both domains after release using authorized test accounts; do not send passwords to operators. Do not test payment or trade operations with real money.

Local origin, API and Google authentication regression tests passed; they are not live tests. No production changes were made while preparing this fix.
