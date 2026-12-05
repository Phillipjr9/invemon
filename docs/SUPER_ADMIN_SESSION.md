# Super Admin session and confirmation

A Super Admin session requires a verified email, enrolled authenticator and an MFA-verified session. The server enforces role, origin, rate limits, feature gates and validation independently of the UI.

Current-password confirmation is required for financial and operational actions even for Super Admins: withdrawal reviews, destination disclosure, manual payouts and outcomes; balance adjustments; inventory and price changes; promotion decisions and settings; bank-instruction drafts; staff and customer management; and email batch dispatch. Other staff communications and homepage team edits can still use an authenticated Super Admin session without an additional password prompt. Limited staff retain their existing password checks.

Google-only accounts receive a random password at registration. An authorized operator who has never set a password must use the existing account password-reset flow before performing an action requiring confirmation. Do not bypass this control or share credentials.

Password confirmation and MFA do not provide maker/checker separation, external reconciliation, custody verification, or safety against compromised credentials. Sensitive features remain disabled by default where applicable; review and approve launch controls separately.
