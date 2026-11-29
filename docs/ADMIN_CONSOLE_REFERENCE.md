# Reference-based admin console

The administration layout is informed by `Phillipjr9/chase`:
- `src/components/AdminPage.tsx`: utility strip, navy masthead, horizontal underlined tabs, workspace context.
- `src/components/admin/OverviewTab.tsx`: compact KPI cards, analytics panels and operational tables.

Invemon keeps its own wordmark, authentication, Admin/Super Admin permissions and APIs. The reference's simulator state, impersonation, customer balance editing, credit products, and bank branding are not imported. No new financial capabilities or account permissions are enabled.

The new `admin-console.css` scopes the banking-console presentation to `.admin-console`, preserving customer layouts. Existing review, deposit, order recovery, inventory, bank draft and customer lookup controls remain mounted to retain drafts when changing sections.

The overview includes up to five loaded withdrawal reservations. It is not a global report. The awaiting-review count includes pending and reviewing held records, excluding released/consumed reservations. Existing activity charts continue to report real server counts and explicit empty/unavailable states.

Validation: TypeScript, production build, automated tests, and 14 mocked browser suites. Admin layout coverage includes section navigation, empty states, a populated recent-reservation table and its queue navigation, plus light/dark layouts at 360, 768 and 1440px. Screenshots are kept in ignored `.playwright/`, not committed. Tests do not verify production provider settlement or custody.

## Functional parity review (follow-up)

Re-read `Phillipjr9/chase` through GitHub: `src/components/AdminPage.tsx`, `src/components/admin/UsersTab.tsx`, and `src/components/admin/types.ts`. The reference is explicitly an administration **and simulator** console. Earlier work was layout adaptation, not full functional parity.

The reference has Overview, Users, Accounts, Transactions, Operations, Wealth, Messages, Audit and Settings groups. Users includes customer creation/creator ownership, promotion, bulk suspension/deletion, raw JSON editing, session revocation, password reset, impersonation and generated test history. These should not be described as all copied into Invemon.

Implemented equivalents now include customer creation for limited Admins with Customer records permission, creator-scoped invitation lists/history, Super Admin staff grants/revocation, authenticated customer financial detail, audited ledger corrections, delivery monitoring, consolidated audit and configuration status. The invitation flow uses safe setup links instead of a staff-chosen customer password. Full reference feature parity remains incomplete.

Not imported: simulator-generated money/history, impersonation, raw customer JSON overwrite, fake cards/loans/wealth products. Owner reassignment, bulk account suspension/deletion, standalone session revocation, general customer profile editing, announcements and dispute tooling still need explicit backend workflows before they can become working controls. See `SUPER_ADMIN_DASHBOARD_AUDIT.md` for the actual capability inventory.

## Investment adaptation stage 1

Customer ownership/reassignment, scoped limited-Admin financial views, display-name editing, session revocation, Super Admin suspension/reactivation/archive, and investment portfolio metadata are now implemented. The earlier missing-feature list above describes the preceding state. See `INVESTMENT_CONSOLE_IMPLEMENTATION.md` for current completed scope, safeguards and remaining gaps. Checking/savings/cards/loan simulation has not been imported.
