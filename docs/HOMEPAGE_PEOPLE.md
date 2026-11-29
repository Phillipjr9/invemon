# Homepage team and independent investor profiles

## Public experience

`HomePeople.tsx` mounts two separately headed homepage sections:

- **Our Team**: genuine Invemon team profiles from `/api/team`, published by a Super Admin. No real staff names or roles were supplied, so the initial directory is honestly empty. There are no fictional executives or automatic imports of public figures.
- **Investment Leaders Spotlight**: five independent educational profiles, alphabetically ordered by surname, with each person's external organization, public sources, available public social links and portrait credits. The section reads **Independent profiles for educational purposes** and **Separate from the Invemon team**. There is no intelligence ranking, invented Invemon title, performance guarantee, endorsement claim or fabricated social account.

Portrait cards use a forest-green/gold CSS frame. Photographs themselves are not AI-generated or face-edited. Remote Wikimedia photographs load lazily with `no-referrer`; an initials fallback handles unavailable images. Source/license links and cropped-frame disclosure are available on each card. These are historical photographs, not claims about current appearance. Biography/social references are in `src/content/investment-leaders.json`.

## Sources reviewed 2026-11-27

- Buffett: Berkshire official homepage and shareholder letters: https://www.berkshirehathaway.com/ ; historical CEO role cross-checked at https://apnews.com/article/berkshire-hathaway-buffett-abel-188684d40a7d7188de4ab4239d598595 . No personal social account is asserted.
- Dalio: https://economicprinciples.org/about explicitly lists official social links. Instagram points to the Principles account linked by that site, not an assumed handle.
- Hobson: https://www.arielinvestments.com/person/mellody-hobson/ ; public social references from https://agln.aspeninstitute.org/profile/3344 and https://www.instagram.com/mellodyhobson/ . No unverified Facebook handle is invented.
- Marks: https://www.oaktreecapital.com/about/leadership/bio/howard-marks . No personal social account is asserted.
- Wood: https://www.ark-invest.com/board-of-directors and https://x.com/CathieDWood . No unverified Instagram or LinkedIn handle is invented.

### Portrait provenance

| Person | Creator | License | Source |
|---|---|---|---|
| Warren Buffett | USA International Trade Administration | US public domain | https://commons.wikimedia.org/wiki/File:Warren_Buffett_at_the_2015_SelectUSA_Investment_Summit.jpg |
| Ray Dalio | Hedge Funds | CC BY 3.0 | https://commons.wikimedia.org/wiki/File:Ray_Dalio,_Bridgewater_Associates.jpg |
| Mellody Hobson | Joi Ito | CC BY 2.0 | https://commons.wikimedia.org/wiki/File:Mellody_Hobson.jpg |
| Howard Marks | kellywritershouse; crop by Ptrnext | CC BY 2.0 | https://commons.wikimedia.org/wiki/File:Howard_Marks_2.17.12_(cropped).jpg |
| Cathie Wood | Steve Jurvetson | CC BY 2.0 | https://commons.wikimedia.org/wiki/File:Cathie_Wood.jpg |

Copyright permissions do not establish employment or endorsement. This is why external public figures remain in a clearly separate editorial section, never seeded as Invemon staff. Recheck roles, links, image availability and applicable publication rights periodically. There are no social-media embeds, tracking widgets or scraped personal contacts.

## Super Admin controls

**Administration → Homepage team** supports create, edit, display order, draft/publish/unpublish, social links, biography, image credit, portrait upload or HTTPS image URL, and card preview. Publication requires an explicit genuine-affiliation and publishing-permission attestation. Both public and staff displays render text as plain React text, not HTML.

All management reads and writes require the existing Super Admin role, verified email, enrolled MFA and an MFA-verified session. Writes also require the current password, same-origin JSON, rate limiting and bounded input. Limited Admins/customers are rejected at the API, independently of navigation visibility. Neither this UI nor any change grants staff access or financial permissions.

Uploads accept JPEG/PNG/WebP only. The browser downsizes/re-encodes the portrait, stripping source metadata, before submission. The server validates the declared raster format against its signature and caps embedded portraits at 64,000 characters (about 48 KB). No SVG, arbitrary HTML, remote server-side downloads, redirects or URL proxy are accepted. External URLs must be public HTTPS URLs; social fields must match their platform hostname. Remote HTTPS images are loaded by the visitor's browser, not fetched by the server.

The retained directory is capped at 50 records so the full bounded public/admin response remains below Vercel's response-size limit, even with embedded portraits. Unpublish removes a card from public results without erasing history. Lower numeric display order comes first, then name and ID. No automatic CEO assignment is made.

`029_homepage_team.sql` installs the directory, append-only publication history, and an advisory-lock serialized save routine. Profile mutation, event and security audit insert commit together. Revision conflicts return 409. Request IDs plus an actor-bound payload hash make exact retries idempotent and reject changed replays. The UI freezes uncertain requests, clears passwords after attempts, retains the request ID for retry, and offers directory refresh/reopening for reconciliation. Dirty form navigation and unload guards protect drafts. History shows the latest 50 events; it is not a complete export.

The dedicated publication history is available in the team editor. `security_events` also records profile IDs through the existing audit console; it does not include image data or credentials.

## Rollout and validation

Apply migration 029 using the existing authorized production build flag and verify the updated schema contract. Reset the migration flag afterward. There is no need to change external auth or database providers. No customer transactions or emails are needed for verification.

Tests: `npm run test:team`, full `npm test`, TypeScript and build; browser suite `verify-team.mjs` (mocked HTTP) covers public separation, five spotlight cards, staff publication, conflict-stable retries, password clearing, restricted navigation and 320–1440px light/dark layout. Live Google/social account ownership is not tested by these mocks.

## Mobile rails and compact credits

On screens up to 800px both directories become a single horizontally scrollable row with scroll snapping, visible arrow controls, keyboard-focusable scroll regions and reduced-motion support. Card portraits shrink to 185px; neither section stacks every profile vertically. Desktop keeps the existing grid. Required photo attribution and biography references move out of individual cards into a single collapsed **Credits & references** section below the spotlight. Credits are retained for licensed photographs; removing a credit from a card does not remove the attribution obligation.

Actual Invemon staff still require confirmed identities, roles and publishing rights through Super Admin. Do not populate Our Team using unrelated public figures, fictional people or inferred employment from a repository/account name.

## Teams we're building fallback

When the public team endpoint successfully returns no published members, the homepage now shows **Teams we’re building**: Investment Research, Customer Support, Platform Engineering and Operations. These are descriptions of focus areas, with original vector role illustrations, not employee biographies or claims that specific staff have been hired. No random names, stock headshots, fabricated credentials, social accounts or production staff records are created. The cards share the compact mobile horizontal rail.

Publishing the first genuine profile through Super Admin automatically replaces this fallback with **Our Team** and the published members. Unpublishing every member restores the focus-area cards. Loading failures still display an explicit retry state rather than masquerading as an empty team. Super Admin-only publication, affiliation attestation and portrait rights checks are unchanged.

### Profile-service resilience

The illustrated focus-area cards render immediately without waiting for the team API. A public profile fetch is bounded to eight seconds and omits account credentials. A failed or malformed response keeps the role cards available and adds a secondary retry notice for published profiles; it never claims the failed directory was confirmed empty. Previously loaded genuine profiles are retained during retry failures. A successful response replaces the cards with genuine published profiles, or restores the role cards if the directory is empty. This also keeps the role section useful on a frontend-only local preview that has no `/api/team` handler.
