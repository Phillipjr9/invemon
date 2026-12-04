# Production domain and mailboxes

Production Vercel origin: `https://www.invenmon.com` (`invenmon.com` redirects to www).

The Vercel project is verified for `www.invenmon.com`; production `APP_ORIGIN` is set to this host. The earlier assumption that this was a misspelling was incorrect. Verify the configured sender and support mailboxes independently; a verified website domain does not prove email delivery works.

The example sender and support address in `.env.example` use `invenmon.com`, but these addresses and their mailboxes have not been verified here. Configure `EMAIL_FROM` and `EMAIL_REPLY_TO` only after independently confirming the actual sending domain and monitored support inbox. Website domain ownership does not establish email ownership or delivery.

Preserve RESEND_API_KEY and all payment/authentication secrets. Verify the chosen sending domain with Resend and publish its exact required DNS records before sending. Mailbox setup is independent of Resend authorization. Keep existing MX and DKIM records; avoid duplicate SPF policies. Real inbox delivery must be tested separately.

Changing APP_ORIGIN changes same-origin authorization, account links and newly created NOWPayments callback/return URLs. Preserve existing invoice callback endpoints and token lifetimes. Do not blanket redirect legacy POST callbacks without provider verification. Sessions are host-only: users must log in again after a hostname change. Verify login/MFA, support, email verification/reset, and new checkout URLs after rollout. Do not create a real payment merely to test redirection.

These source changes do not update Vercel settings or prove delivery. Use isolated origins/databases for previews.
