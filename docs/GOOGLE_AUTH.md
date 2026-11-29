# Google signup and sign-in

Google Identity Services is integrated into the live ServerAuthPage, not the old local account picker. Google credentials are verified server-side with Google's rotating public keys (`jose`), RS256, allowed issuer, exact client audience/authorized party, token age/expiry and email verification. An HttpOnly Secure SameSite=Strict browser challenge binds the token nonce to the initiating browser; challenges expire after 10 minutes and are consumed once before session issuance. Raw Google credentials are neither persisted nor logged.

## Enable in production

1. In the business-owned Google Cloud project, configure Google Auth Platform branding, audience, homepage, privacy and terms links. Publish/approve the consent setup as needed; testing-mode apps allow only configured test users.
2. Create an OAuth client of type **Web application**. Set **Authorized JavaScript origins** to `https://www.invemon.org`. Add other origins only when intentionally supported; the apex currently redirects to www. Do not use wildcard preview origins. This popup ID-token flow has no redirect callback URI and needs no client secret.
3. Apply `028_google_auth.sql` through the existing guarded production migration build.
4. Set server environment variable `GOOGLE_CLIENT_ID` to the assigned `…apps.googleusercontent.com` client ID in Vercel production and redeploy. A client ID is public configuration; no Google password, secret, or access token belongs in chat or the repository.
5. Confirm `GET /api/account` reports `capabilities.googleAuth: true`. Test with a Google account you control, then verify signout, login, popup cancellation and MFA on a linked account. Mocked tests do not establish real Google consent or delivery behavior.

Until configured, the button is visibly disabled with a truthful explanation; password authentication remains available. No fake identities or placeholder OAuth client IDs are used.

## Account behavior

- New Google signup requires the same policy version and four legal acknowledgements as password signup. It creates a verified customer, not staff, with an unknowable random password. The customer can request password recovery to establish a password later. Google email ownership makes a separate verification email unnecessary; the welcome notification still follows existing preferences/outbox behavior.
- Login keys on Google's immutable `sub`, never a browser-supplied email. Existing password/staff accounts are **not automatically linked by matching email**. They must continue using their existing password; explicit, reauthenticated linking is not included in this change.
- Account suspension and existing MFA apply. A Google identity alone never issues a session for an MFA-enabled account. The customer must provide their authenticator/recovery code before issuance.
- Nonce challenges are deleted on successful consumption and expired challenges are pruned when a new challenge is requested. Failed or interrupted flows can restart. Provider key fetch failures fail closed.
- Google sign-in does not authorize funding, ledger adjustments, trades or withdrawals. It does not create a brokerage account.

## Validation

`npm run test:google` uses locally signed RSA tokens and a local verification key with the real JWT verifier. It covers issuer, audience, authorized party, expiry, signature, nonce and browser binding, single use, policy consent, unknown-account refusal, no implicit linking, suspended accounts and real authenticator second factor. `verify-google-auth.mjs` exercises the controls with mocked HTTP and GIS only; real Google account selection remains a separately approved live check.
