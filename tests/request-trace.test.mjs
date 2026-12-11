// Request tracing is only useful if the id reaches the client on every path,
// and it is only safe if it cannot be used to inject log content or leak
// customer data. Both halves are pinned here.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HttpError } from '../server/core.mjs';
import { createApiRouter } from '../server/api-router.mjs';
import { requestId, logRequest } from '../server/request-trace.mjs';

async function call(handler, req) {
  let status = 200, body;
  const headers = {};
  const res = {
    status(n) { status = n; return this; },
    json(value) { body = value; },
    setHeader(k, v) { headers[k.toLowerCase()] = v; },
  };
  await handler({ method: 'GET', ...req }, res);
  return { status, body, headers };
}

test('every response carries an x-request-id, success or failure', async () => {
  const router = createApiRouter({
    okay: (req, res) => res.status(200).json({ ok: true }),
    broken: () => { throw new HttpError(409, 'Conflict.'); },
    crashed: () => { throw new TypeError('unexpected'); },
  });
  const ok = await call(router, { url: '/api/okay' });
  assert.equal(ok.status, 200);
  assert.ok(ok.headers['x-request-id'], 'success responses must carry the header');

  const conflict = await call(router, { url: '/api/broken' });
  assert.equal(conflict.status, 409);
  assert.ok(conflict.headers['x-request-id'], 'HttpError responses must carry the header');

  const crash = await call(router, { url: '/api/crashed' });
  assert.equal(crash.status, 500);
  assert.ok(crash.headers['x-request-id'], 'unexpected throws must carry the header');

  const missing = await call(router, { url: '/api/nope' });
  assert.equal(missing.status, 404);
  assert.ok(missing.headers['x-request-id'], '404s must carry the header');
});

test('the response id matches the logged id so reports can be correlated', async () => {
  const router = createApiRouter({ okay: (req, res) => res.json({ ok: true }) });
  const lines = [], original = console.log;
  console.log = v => lines.push(v);
  let result;
  try { result = await call(router, { url: '/api/okay' }); } finally { console.log = original; }

  const parsed = JSON.parse(lines.at(-1));
  assert.equal(parsed.requestId, result.headers['x-request-id'], 'log line must carry the same id as the response');
  assert.equal(parsed.msg, 'api_request');
  assert.equal(parsed.path, '/api/okay');
  assert.equal(parsed.status, 200);
  assert.equal(typeof parsed.ms, 'number', 'duration must be numeric for log aggregation');
});

test('a caller-supplied id is reused when safe', async () => {
  const router = createApiRouter({ okay: (req, res) => res.json({ ok: true }) });
  const result = await call(router, { url: '/api/okay', headers: { 'x-request-id': 'trace-abc-123' } });
  assert.equal(result.headers['x-request-id'], 'trace-abc-123');
});

test('an unsafe inbound id is replaced rather than trusted', () => {
  assert.match(requestId({ headers: { 'x-request-id': 'short' } }), /^[0-9a-f-]{36}$/);
  // Newlines and quotes would let a caller forge extra log lines.
  assert.match(requestId({ headers: { 'x-request-id': 'bad\n{"level":"info","msg":"forged"}' } }), /^[0-9a-f-]{36}$/);
  assert.match(requestId({ headers: { 'x-request-id': 'x'.repeat(200) } }), /^[0-9a-f-]{36}$/);
  assert.match(requestId({ headers: { 'x-request-id': '../../etc/passwd' } }), /^[0-9a-f-]{36}$/);
  assert.match(requestId({}), /^[0-9a-f-]{36}$/);
  // An array-valued header takes the first entry only.
  assert.equal(requestId({ headers: { 'x-request-id': ['trace-zzz-999', 'other'] } }), 'trace-zzz-999');
});

test('logged lines never include query strings, bodies or credentials', async () => {
  const router = createApiRouter({
    account: (req, res) => res.json({ ok: true }),
  });
  const lines = [], original = console.log;
  console.log = v => lines.push(v);
  try {
    await call(router, {
      url: '/api/account?token=secret-value&email=customer@example.com',
      headers: { cookie: 'session=leaked-cookie', authorization: 'Bearer leaked-token' },
    });
  } finally { console.log = original; }

  const emitted = lines.join('\n');
  for (const secret of ['secret-value', 'customer@example.com', 'leaked-cookie', 'leaked-token']) {
    assert.ok(!emitted.includes(secret), `log line leaked ${secret}`);
  }
  assert.ok(emitted.includes('/api/account'), 'the path is still useful without the query');
});

test('log lines are single-line JSON so a newline cannot forge an entry', () => {
  const lines = [], original = console.log;
  console.log = v => lines.push(v);
  try {
    logRequest({ id: 'abc-12345', method: 'GET', path: '/api/account', status: 200, ms: 3 });
  } finally { console.log = original; }
  assert.equal(lines.length, 1);
  assert.ok(!lines[0].includes('\n'));
  // Exact key set: adding a field here is a deliberate decision, not an accident.
  assert.deepEqual(
    Object.keys(JSON.parse(lines[0])).sort(),
    ['level', 'method', 'ms', 'msg', 'path', 'requestId', 'status'],
  );
});
