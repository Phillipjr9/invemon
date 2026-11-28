# Admin dashboard redesign

Sidebar-based operations shell, role-aware navigation, overview cards and focused sections replace the single stacked form page. Counts are explicitly limited to loaded withdrawal records (latest 100), not claimed global statistics. No chart, balance or customer activity is fabricated.

Sections remain mounted while hidden to preserve drafts during in-workspace navigation. Existing API authorization, revision checks, password confirmation and dirty-navigation protection remain unchanged. Super-admin-only bank/inventory controls remain role restricted. Unauthorized access shows the existing server error and a path to account security setup.

Responsive light/dark styles are scoped to admin-page. Narrow screens use horizontally scrollable navigation instead of a fixed sidebar. Section headings receive focus on navigation. Empty records remain honest.

Validation: `npm run test:admin`, TypeScript, production build, `scripts/verify-admin.mjs` and `scripts/verify-admin-layout.mjs` passed. Browser suites use mocked HTTP records, not production data; checked navigation, withdrawal review/conflict behavior, customer lookup and no horizontal page overflow at 320–1440px across light/dark. For standalone layout checks run Vite on port 3000 and execute `node scripts/verify-admin-layout.mjs`; existing admin flow supports SERVER_TEST_BASE_URL.
