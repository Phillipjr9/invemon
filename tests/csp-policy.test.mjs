// A Content-Security-Policy is a semicolon-delimited list of directives. If the
// separators are missing the whole header collapses into one invalid directive,
// the browser enforces only default-src, and every external script is blocked.
// That failure is silent server-side, so the structure is asserted here.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
const csp = config.headers
  .flatMap(entry => entry.headers ?? [])
  .find(header => header.key.toLowerCase() === 'content-security-policy')?.value;

/** Splits the header into { directive: [sources] }. */
function parse(value) {
  const out = {};
  for (const part of value.split(';')) {
    const pieces = part.trim().split(/\s+/).filter(Boolean);
    if (!pieces.length) continue;
    const [name, ...sources] = pieces;
    out[name] = sources;
  }
  return out;
}

test('the policy declares distinct directives separated by semicolons', () => {
  assert.ok(csp, 'vercel.json has no Content-Security-Policy');
  // The real bug this guards: a space-separated policy parses as one directive.
  assert.ok(csp.includes(';'), 'directives must be separated by semicolons');

  const directives = parse(csp);
  for (const required of [
    'default-src', 'script-src', 'style-src', 'font-src', 'img-src',
    'connect-src', 'frame-src', 'object-src', 'base-uri', 'form-action', 'frame-ancestors',
  ]) {
    assert.ok(directives[required], `missing ${required} directive`);
  }
  // No stray tokens that only appear because a separator was forgotten.
  for (const name of Object.keys(directives)) {
    assert.match(name, /^[a-z-]+$/, `"${name}" is not a directive name; a semicolon is probably missing`);
  }
});

test('Google Sign-In and Turnstile can still load', () => {
  // These are the remaining Google-hosted dependencies after Maps was replaced
  // by Photon. They need their hosts in script-src, and Google's sign-in widget
  // loads further code from gstatic, so both wildcards stay.
  const { 'script-src': script, connect: _c, 'connect-src': connect, 'frame-src': frame } = parse(csp);
  assert.ok(script.includes('https://accounts.google.com'), 'sign-in script host must be allowed');
  assert.ok(script.includes('https://*.gstatic.com'), 'sign-in loads code from gstatic');
  assert.ok(script.includes('https://challenges.cloudflare.com'), 'Turnstile script host must be allowed');
  assert.ok(frame.includes('https://challenges.cloudflare.com'), 'Turnstile renders a frame');
  assert.ok(connect.includes('https://accounts.google.com'), 'sign-in performs XHR to its own origin');
});

test('the pre-paint theme script is allowed by hash, not by unsafe-inline', () => {
  const { 'script-src': script } = parse(csp);
  assert.ok(
    script.some(s => s.startsWith("'sha256-")),
    'the inline theme script must be allowed by hash',
  );
  // unsafe-inline in script-src would defeat the point of hashing.
  assert.ok(!script.includes("'unsafe-inline'"), "script-src must not fall back to 'unsafe-inline'");
});

test('storage is locked down', () => {
  const directives = parse(csp);
  assert.deepEqual(directives['object-src'], ["'none'"]);
  assert.deepEqual(directives['base-uri'], ["'self'"]);
  assert.deepEqual(directives['frame-ancestors'], ["'self'"]);
});

// Address suggestions come from Photon (OpenStreetMap), which replaced Google
// Places when the Google project could not be billed. script-src deliberately
// carries no third-party geocoder: the widget is plain React, so only
// connect-src needs the host.
test('connect-src allows the Photon geocoder host', () => {
  const connect = parse(csp)['connect-src'] ?? [];
  assert.ok(
    connect.includes('https://photon.komoot.io'),
    'connect-src must allow the address suggestion endpoint',
  );
});

test('connect-src permits the public Coinbase market-data WebSocket', () => {
  const connect = parse(csp)['connect-src'] ?? [];
  assert.ok(connect.includes('wss://ws-feed.exchange.coinbase.com'));
});

test('script-src does not need a third-party geocoder host', () => {
  const script = parse(csp)['script-src'] ?? [];
  assert.ok(
    !script.some(source => source.includes('photon.komoot.io')),
    'the geocoder is called with fetch, so it has no place in script-src',
  );
});

// 'unsafe-eval' was added for one reason: Google Maps cannot run without it.
// Maps was replaced by Photon, which is a plain fetch, so the permission is no
// longer needed. It is a real weakening — it allows eval and new Function — so
// it must not return without a matching dependency and a deliberate decision.
test("script-src does not allow 'unsafe-eval'", () => {
  const script = parse(csp)['script-src'] ?? [];
  assert.ok(
    !script.includes("'unsafe-eval'"),
    "'unsafe-eval' must not be in script-src: the Google Maps dependency that required it is gone",
  );
});

test('nothing in the app loads a Maps or Places script any more', () => {
  // If this fails, a Maps dependency came back and 'unsafe-eval' may be needed
  // again — decide deliberately rather than silently.
  const files = ['src/components/GoogleSignIn.tsx', 'src/components/MarketChart.tsx',
    'src/components/TurnstileChallenge.tsx', 'src/services/auth.ts'];
  for (const file of files) {
    const body = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.ok(!/maps\.googleapis\.com|maps\/api\/js/.test(body), `${file} must not load Maps`);
  }
});
