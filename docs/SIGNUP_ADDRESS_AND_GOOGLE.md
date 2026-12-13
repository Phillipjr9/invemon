# Signup address and Google configuration

## Behavior

Password and Google signup now offer the same optional residential address fields: street, apartment/suite, city/town, region, postal code and the selected country of residence. If any address text is supplied, street, city/town and country are required server-side. Region and postal code stay optional for international addresses. Signup without an address remains compatible with existing clients and accounts; this change does not introduce a new mandatory identity-collection policy.

Manual entry is always available. When a Maps browser key is configured, Google autocomplete loads into the street-address field; opening the signup form connects to Google and typing sends the search to Google. The screen discloses this and links to its privacy policy and Maps terms. Customers may switch to manual entry. If they start using the manual field before the widget loads, it is not replaced; once loaded, they can switch to address search without losing their typed street. Provider attribution remains inside Google's own PlaceAutocompleteElement; it is not replaced with an unbranded predictions list.

Selecting an address fills editable text and updates the country selector when supported. Users must review the result. Missing Google configuration, denied requests, load failures and missing address components do not prevent manual signup. No place ID, coordinates, raw provider record or inferred verification status is stored.

Addresses are allowlisted/length-limited and stored in the existing account profile JSON, so no database migration is needed. Ordinary profile saves preserve the address. Settings displays the submitted address as unverified, with support as the correction route. This is not a KYC/residence verification service. Address data shares the access, export and retention behavior of the existing profile; the operator should review privacy disclosures before collecting it in production.

## Two separate Google values

1. `GOOGLE_CLIENT_ID` — a **Web application OAuth client ID** ending in `.apps.googleusercontent.com`. Used server-side as the ID-token audience and returned to the sign-in widget. Do not supply an API key or client secret here. Authorize the actual signup origin (for example, `https://www.invenmon.com`) as a JavaScript origin in Google Cloud. Additional test origins must be individually approved. Google sign-in already has nonce, token verification, policy and MFA checks.
2. `VITE_GOOGLE_MAPS_API_KEY` — a **browser Maps Platform key**. Enable **Maps JavaScript API** and **Places API (New)** in the same billing-enabled project. Restrict the key to those APIs and HTTP referrers such as `https://www.invenmon.com/*`; explicitly approve any additional real origins. Do not broadly authorize all Vercel preview domains. This key is intentionally included in the browser build, so it must not be an unrestricted/server key.

Set both in Vercel Project Settings → Environment Variables for the intended environments. Add keys there, not in committed files or chat. The browser key requires a new build; the sign-in client ID requires a deployment with the updated environment. A client secret is not used by this implementation.

The Vercel environment-list response available during this task was truncated, so presence of these values could not be confirmed. No Google key was invented, decrypted or configured by the agent. Existing production financial flags were not modified. Google API enablement, billing, restrictions and real credential operation still require configuration/verification outside the mocked tests.

## Address suggestions: Photon, not Google

The address field suggests addresses using **Photon** (`https://photon.komoot.io`),
an OpenStreetMap geocoder run by komoot. It replaced Google Places because the
Google Cloud project behind `VITE_GOOGLE_MAPS_API_KEY` has billing locked, so
every `AutocompletePlaces` call returned HTTP 403. Photon needs no API key, no
account and no billing, which removes that dependency entirely.

`VITE_GOOGLE_MAPS_API_KEY` is now **unused by the signup form**. It is still read
by nothing else in the address path; leave it or remove it from Vercel. The
`GOOGLE_CLIENT_ID` used for sign-in is unrelated and still required.

### The public demo server is not a production dependency

komoot tightened this deliberately in Dec 2026 (commit `efe3bf4`, PR #1169).
The README now reads:

> It is okay to also use this server in projects where you have **very
> occasional** searches to make. **For anything else, please set up your own
> instance of photon.**

A signup form that thousands of people use is not "very occasional searches".
The current configuration is fine for development and for low traffic, and it is
what ships while the Google billing problem is unresolved, but it should not be
assumed to hold. Hosting is two files and a Java process
(<https://github.com/komoot/photon>), and the client needs no change: only
`ENDPOINT` moves.

Tracked as an open item, not a defect.

### Operating constraints of the free service

Photon's public server is donated capacity offered for fair use. The following
are therefore deliberate, not incidental:

- **At least three characters** before a request is sent, so partial noise never
  reaches the service.
- **250 ms debounce** with the previous request aborted, so a fast typist costs
  one request rather than one per keystroke.
- **Five suggestions**, no pagination, no result caching.
- **A 6 s timeout**, after which no suggestions are shown and manual entry
  continues to work.
- **No coordinates and no place IDs are stored.** Only the typed text is sent,
  and only the customer's own text fields are saved.

If traffic ever outgrows fair use, the same code works against a self-hosted
Photon (it is open source) or any Geocoding API that takes a free-text query —
only `ENDPOINT` and the response mapping in `src/services/address-search.ts`
change.

### Providers that look suitable but are not

**Nominatim** (`nominatim.openstreetmap.org`) is the best-known free OpenStreetMap
geocoder and is explicitly unsuitable here: its usage policy states that
autocomplete is "strictly forbidden and will get you banned", and caps traffic
at one request per second for the whole application. Do not swap it in.

## Validation

- API tests cover storage, field allowlisting, invalid/partial input and preservation across a profile save.
- Google authentication tests cover an address on verified Google signup.
- Address-component parser unit test covers US and postal-town forms.
- With a fake build key, browser coverage mocks Google Places and GIS to check the inline widget, editable address selection and unselected text, signup payload, Maps/sign-in namespace coexistence, blocked-script fallback, and light/dark layouts at 320, 390 and 1440px.
- Run the extra browser test with `VITE_GOOGLE_MAPS_API_KEY=test-browser-key` and the normal browser-test command. This fake value is for mocks only and must never be put in Vercel.
