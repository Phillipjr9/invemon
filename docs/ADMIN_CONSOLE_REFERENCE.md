# Reference-based admin console

The administration layout is informed by `Phillipjr9/chase`:
- `src/components/AdminPage.tsx`: utility strip, navy masthead, horizontal underlined tabs, workspace context.
- `src/components/admin/OverviewTab.tsx`: compact KPI cards, analytics panels and operational tables.

Invemon keeps its own wordmark, authentication, Admin/Super Admin permissions and APIs. The reference's simulator state, impersonation, customer balance editing, credit products, and bank branding are not imported. No new financial capabilities or account permissions are enabled.

The new `admin-console.css` scopes the banking-console presentation to `.admin-console`, preserving customer layouts. Existing review, deposit, order recovery, inventory, bank draft and customer lookup controls remain mounted to retain drafts when changing sections.

The overview includes up to five loaded withdrawal reservations. It is not a global report. The awaiting-review count includes pending and reviewing held records, excluding released/consumed reservations. Existing activity charts continue to report real server counts and explicit empty/unavailable states.

Validation: TypeScript, production build, automated tests, and 14 mocked browser suites. Admin layout coverage includes section navigation, empty states, a populated recent-reservation table and its queue navigation, plus light/dark layouts at 360, 768 and 1440px. Screenshots are kept in ignored `.playwright/`, not committed. Tests do not verify production provider settlement or custody.
