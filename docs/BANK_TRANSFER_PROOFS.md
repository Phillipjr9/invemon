# ACH / domestic wire proof submissions

The authenticated funding form accepts only a JPEG or PDF up to 2 MB, validates the file signature, and encrypts it with AES-256-GCM before storing it. The admin review API returns proof only to admins with deposit permission; list results contain metadata, not file bytes. Proof views and review actions are audited. Admins can preview or download documents from Admin → Deposits. Email alerts do not attach proof or expose banking details.

Before deploying, apply migrations 056 and 057 and set `BANK_TRANSFER_PROOF_KEY` to a random 32-byte (64 hexadecimal character) secret on the server only. Generate it with an approved secret manager. Never use a `VITE_` variable, commit the key, or send it to the browser. Back it up securely: losing or changing it without controlled re-encryption makes existing proof files unreadable. Test the entire workflow in a non-production environment.

Bank instructions remain unpublished drafts in the current app. The proof form is for reporting an already-sent transfer only when the customer has separately received verified instructions. It does not authorize a transfer, prove settlement, or credit an account. Admin confirmation records a review status; an authorized, separately audited ledger credit is still required.
