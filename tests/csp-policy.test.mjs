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

test('the Maps JavaScript API can actually load and run', () => {
  const { 'script-src': script, 'connect-src': connect, 'frame-src': frame } = parse(csp);

  // Google requires 'unsafe-eval' for the Maps JS API; without it the loader
  // fetch fails and address autocomplete silently never initialises.
  assert.ok(script.includes("'unsafe-eval'"), "Maps requires 'unsafe-eval' in script-src");
  assert.ok(script.includes('https://*.googleapis.com'), 'Maps script host must be allowed');
  assert.ok(script.includes('https://*.gstatic.com'), 'Maps dependencies load from gstatic');

  // The API fetches Places/Geocoding over XHR, and cannot be blocked there.
  assert.ok(connect.includes('https://*.googleapis.com'), 'Maps XHR must be allowed in connect-src');
  assert.ok(connect.includes('https://*.gstatic.com'), 'Maps tiles must be allowed in connect-src');
  assert.ok(connect.some(s => s === 'data:' || s === 'blob:'), 'Maps recommends data:/blob: in connect-src');

  assert.ok(frame.includes('https://*.google.com'), 'Maps embeds google.com frames');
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

test('script-src does not need a third-party geocoder host', () => {
  const script = parse(csp)['script-src'] ?? [];
  assert.ok(
    !script.some(source => source.includes('photon.komoot.io')),
    'the geocoder is called with fetch, so it has no place in script-src',
  );
});
