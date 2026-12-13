// The event stream is the one place where a bug is invisible: a broken stream
// looks exactly like "nothing changed". These tests pin the framing, the fact
// that payloads are never carried, and that the close timer stays inside the
// Hobby function cap.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../server/routes/events.mjs', import.meta.url), 'utf8');
const config = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));

/** Minimal res double that records writes and lets the test end the stream. */
function fakeRes() {
  const chunks = [];
  const listeners = {};
  return {
    headers: {},
    ended: false,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    write(chunk) { chunks.push(chunk); return true; },
    end() { this.ended = true; listeners.close?.(); },
    on(event, fn) { (listeners[event] ??= []).push(fn); },
    chunks,
    close() { listeners.close?.forEach(fn => fn()); },
  };
}

test('stream declares the SSE content type and disables caching and buffering', () => {
  assert.match(source, /text\/event-stream/);
  assert.match(source, /no-store, no-transform/);
  assert.match(source, /X-Accel-Buffering/);
});

test('the stream closes itself inside the Hobby duration cap', () => {
  const closeAfter = Number(source.match(/CLOSE_AFTER_MS = ([\d_]+)/)?.[1].replace(/_/g, ''));
  assert.ok(closeAfter, 'CLOSE_AFTER_MS must be declared');
  // Hobby maximum is 300s. Leave real headroom so the response ends cleanly
  // rather than being killed mid-chunk.
  assert.ok(closeAfter < 300_000, `close after ${closeAfter}ms exceeds the Hobby 300s cap`);
  assert.ok(closeAfter >= 60_000, 'closing sooner than a minute would reconnect too often');
});

test('a change event carries a resource name and no message content', () => {
  const changeWrite = source.match(/write\(`event: change\\ndata: \$\{JSON\.stringify\(([^)]*)\)\}/);
  assert.ok(changeWrite, 'change event must be emitted as a JSON payload');
  // Signals only. Any of these appearing in the payload would mean the stream
  // had become a second data path that leaks content.
  for (const field of ['message', 'subject', 'body', 'email', 'ticket']) {
    assert.ok(!changeWrite[1].includes(field), `change payload must not include ${field}`);
  }
});

test('the stream is authenticated and read-only', () => {
  assert.match(source, /await session\(req\)/, 'must resolve the session');
  assert.match(source, /req\.method !== 'GET'/, 'must reject non-GET');
});

test('the signature respects staff visibility instead of assuming a customer', () => {
  // A scoped admin sees only assigned conversations and a super admin sees all.
  // Counting strictly by user_id would leave staff streams permanently silent,
  // which looks identical to a broken stream.
  assert.match(source, /admin_owns_customer/, 'must apply the same staff scoping as the support route');
  assert.match(source, /staff_access\?\.active/, 'must derive staff status from the session');
  assert.match(source, /adminRole === 'admin'/, 'must mirror the scoped-admin rule');
});

test('the client keeps the stream open while a conversation is selected', () => {
  // Replies arrive exactly when a conversation is open; disabling the stream in
  // that state was backwards.
  const page = readFileSync(new URL('../src/pages/SupportPage.tsx', import.meta.url), 'utf8');
  const call = page.match(/useSupportStream\(([^,]+),/);
  assert.ok(call, 'SupportPage must call the stream hook');
  assert.equal(call[1].trim(), 'signedIn', 'the stream must depend on sign-in only, not selection');
});

test('a database failure degrades instead of killing the stream', () => {
  assert.match(source, /event: degraded/, 'must emit a degraded signal on query failure');
  assert.match(source, /catch \{/, 'tick must catch query errors');
});

test('the endpoint stays inside the function duration budget', () => {
  assert.equal(config.functions['api/*.mjs'].maxDuration, 10);
});

test('each stream attaches exactly one listener per lifecycle event', () => {
  // Node warns once an emitter exceeds ten listeners on one event. The stream
  // used to register 'close' twice: once to stop the timers, once to resolve
  // the promise that keeps the function alive. A repeated or double-registered
  // attachment would leak one listener per reconnect and eventually trip
  // MaxListenersExceededWarning on a long-lived process.
  const closeCount = (source.match(/\.on\?\.\('close'/g) ?? []).length;
  const finishCount = (source.match(/\.on\?\.\('finish'/g) ?? []).length;
  assert.equal(closeCount, 1, "must attach exactly one 'close' listener");
  assert.equal(finishCount, 1, "must attach exactly one 'finish' listener");
});

test('the stream detaches its listeners when it stops', () => {
  // Attaching without removing leaks on every reconnect; the listener must be
  // released when the timers are cleared.
  assert.match(source, /removeListener|off\?\./, 'stop must release the listeners it attached');
});
