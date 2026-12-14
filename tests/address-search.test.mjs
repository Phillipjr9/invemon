// Photon returns one record per place with whatever components it knows, so a
// mapping bug does not fail loudly: it fills the wrong field and the customer
// submits a plausible-looking but wrong address. These pin the mapping against
// the shapes Photon actually returns, and pin the request contract.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

import {
  addressFromPhoton,
  detailFromPhoton,
  labelFromPhoton,
  MIN_QUERY_LENGTH,
  suggestAddresses,
} from '../src/services/address-search.ts';

const source = readFileSync(new URL('../src/services/address-search.ts', import.meta.url), 'utf8');

// A house with every component present.
const house = {
  osm_type: 'N', osm_id: 1, name: 'Google Building 40', housenumber: '1600',
  street: 'Amphitheatre Parkway', city: 'Mountain View', state: 'California',
  postcode: '94043', country: 'United States',
};

test('a full street address maps onto every field', () => {
  assert.deepEqual(addressFromPhoton(house), {
    line1: '1600 Amphitheatre Parkway',
    line2: '',
    city: 'Mountain View',
    region: 'California',
    postalCode: '94043',
  });
});

test('a house with no street name still yields a usable line', () => {
  // Photon returns premise records where the street is absent but the name is not.
  const premise = { name: 'Some Mansion', housenumber: '7', city: 'London', postcode: 'SW1A 2AA', country: 'United Kingdom' };
  assert.equal(addressFromPhoton(premise).line1, '7');
  assert.equal(addressFromPhoton(premise).city, 'London');
});

test('a town result falls back to its name for the street line', () => {
  const town = { name: 'Brighton', city: 'Brighton', state: 'England', postcode: 'BN1', country: 'United Kingdom' };
  assert.equal(addressFromPhoton(town).line1, 'Brighton');
});

test('missing components become empty strings, never "undefined"', () => {
  const mapped = addressFromPhoton({});
  for (const value of Object.values(mapped)) assert.equal(value, '');
  assert.ok(!JSON.stringify(mapped).includes('undefined'));
});

test('city falls back through district then county', () => {
  assert.equal(addressFromPhoton({ district: 'Shoreditch' }).city, 'Shoreditch');
  assert.equal(addressFromPhoton({ county: 'Greater London' }).city, 'Greater London');
});

test('the detail line never starts or ends with a stray comma', () => {
  for (const properties of [house, {}, { city: 'Paris' }, { postcode: '94043' }]) {
    const detail = detailFromPhoton(properties);
    if (detail) {
      assert.ok(!detail.startsWith(','), `leading comma in ${JSON.stringify(detail)}`);
      assert.ok(!detail.endsWith(','), `trailing comma in ${JSON.stringify(detail)}`);
      assert.ok(!detail.includes(', ,'), `doubled comma in ${JSON.stringify(detail)}`);
    }
  }
});

test('the label never renders an empty option', () => {
  assert.ok(labelFromPhoton(house).length > 0);
  assert.equal(labelFromPhoton({ name: 'Nowhere' }), 'Nowhere');
});

test('the endpoint is Photon over HTTPS and needs no key', () => {
  assert.match(source, /https:\/\/photon\.komoot\.io\/api\//);
  assert.ok(!/api[_-]?key|apikey/i.test(source), 'Photon must not be sent a key it does not use');
});

test('a short query is not sent to the network', async () => {
  // Typing one or two characters must not fire a request per keystroke; the
  // public service is donated capacity and should not see partial noise.
  // Asserted by behaviour, not by the presence of the constant: a guard that
  // exists but is not consulted would pass a source check.
  assert.ok(MIN_QUERY_LENGTH >= 3, 'must require at least three characters');
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = (...args) => { calls.push(args[0]); return Promise.resolve({ ok: true, json: async () => ({ features: [] }) }); };
  try {
    for (const query of ['', 'a', 'ab', '  a  ']) await suggestAddresses(query);
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(calls.length, 0, `short queries must not reach the network, saw ${calls.length}`);
});

test('the request is capped at five suggestions', async () => {
  // Parsed from the URL that is actually built, so changing the cap without
  // changing the assertion is caught.
  const original = globalThis.fetch;
  let requested = '';
  globalThis.fetch = url => {
    requested = String(url);
    return Promise.resolve({ ok: true, json: async () => ({ features: [] }) });
  };
  try {
    await suggestAddresses('1600 Amphitheatre Parkway');
  } finally {
    globalThis.fetch = original;
  }
  const limit = new URL(requested).searchParams.get('limit');
  assert.equal(limit, '5', 'must request at most five suggestions');
});

test('multi-valued filter parameters are repeated, never comma-joined', async () => {
  // Photon declares layer as multi-valued: ?layer=a&layer=b. Sending
  // ?layer=a,b returns 400 "Invalid layer", which looks like a malformed query
  // rather than a rejected filter. This shipped once and every lookup failed.
  const original = globalThis.fetch;
  let requested = '';
  globalThis.fetch = url => {
    requested = String(url);
    return Promise.resolve({ ok: true, json: async () => ({ features: [] }) });
  };
  try {
    await suggestAddresses('1035 Main Street');
  } finally {
    globalThis.fetch = original;
  }
  const url = new URL(requested);
  const layers = url.searchParams.getAll('layer');
  assert.ok(layers.length > 1, 'layer must be sent once per value');
  for (const layer of layers) {
    assert.ok(!layer.includes(','), `layer value must not be comma-joined: ${layer}`);
  }
  assert.deepEqual(layers.sort(), ['house', 'locality', 'street']);
});

test('only documented Photon parameters are sent', async () => {
  // An invented parameter is either ignored or, worse, rejected. Keep the
  // request to what the API documents.
  const original = globalThis.fetch;
  let requested = '';
  globalThis.fetch = url => {
    requested = String(url);
    return Promise.resolve({ ok: true, json: async () => ({ features: [] }) });
  };
  try {
    await suggestAddresses('1035 Main Street');
  } finally {
    globalThis.fetch = original;
  }
  const allowed = new Set(['q', 'limit', 'layer', 'countrycode']);
  for (const key of new URL(requested).searchParams.keys()) {
    assert.ok(allowed.has(key), `undocumented parameter sent: ${key}`);
  }
  assert.equal(new URL(requested).searchParams.get('countrycode'),'us');
});

test('suggestions are filtered to US locations even if the provider returns others',async()=>{
 const original=globalThis.fetch;
 globalThis.fetch=()=>Promise.resolve({ok:true,json:async()=>({features:[
  {properties:{osm_id:1,osm_type:'N',name:'US Street',country:'United States'}},
  {properties:{osm_id:2,osm_type:'N',name:'Canadian Street',country:'Canada',countrycode:'ca'}},
 ]})});
 try{const results=await suggestAddresses('103 Main Street');assert.equal(results.length,1);assert.equal(results[0].address.line1,'US Street');}
 finally{globalThis.fetch=original;}
});

test('the lookup is cancellable and honours the caller signal', () => {
  assert.match(source, /AbortController/, 'must abort slow lookups');
  assert.match(source, /timeout\.abort\(\)/, 'must time the request out');
  assert.match(source, /signal\?\.addEventListener\('abort'/, 'must forward the caller signal');
});

test('reverse geocoding is never used, so no coordinates are collected', () => {
  // The privacy statement on the form promises only the typed text is sent.
  // Strip comments first: the prose above explains that no coordinates are
  // sent, and matching on it would make this test assert the opposite of its
  // intent.
  const code = source.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/reverse|lat=|lon=|coordinates/i.test(code), 'must only send typed text');
});

test('the old Google widget is gone', () => {
  const component = readFileSync(new URL('../src/components/SignupAddressFields.tsx', import.meta.url), 'utf8');
  assert.ok(!/PlaceAutocompleteElement|google\.maps|googleapis/.test(component), 'Google Places must not remain');
  assert.match(component, /suggestAddresses/, 'must use the new geocoder');
});

test('the field carries no helper or confirmation copy', () => {
  // Removed on request: the "address filled" confirmation and both guidance
  // notes. Reinstating one silently would undo a deliberate product decision.
  const component = readFileSync(new URL('../src/components/SignupAddressFields.tsx', import.meta.url), 'utf8');
  // Strip comments: the file's own comments legitimately explain what was removed.
  const markup = component.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  for (const removed of ['Manual entry always works', 'Address filled', 'Review local address formatting']) {
    assert.ok(!markup.includes(removed), `removed copy came back: ${removed}`);
  }
});

test('the search indicator still exists so a slow lookup is not silent', () => {
  const component = readFileSync(new URL('../src/components/SignupAddressFields.tsx', import.meta.url), 'utf8');
  assert.match(component, /Searching for addresses/, 'a pending lookup must announce itself');
  assert.match(component, /role="status"/, 'the indicator must be announced to assistive tech');
});
