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
  // The signature query counts only the caller's own rows.
  const ownRows = source.match(/WHERE (user_id = \$\{userId\}|r\.user_id = \$\{userId\})/g) ?? [];
  assert.ok(ownRows.length >= 2, 'signature counts must be scoped to the caller');
});

test('a database failure degrades instead of killing the stream', () => {
  assert.match(source, /event: degraded/, 'must emit a degraded signal on query failure');
  assert.match(source, /catch \{/, 'tick must catch query errors');
});

test('the endpoint stays inside the function duration budget', () => {
  assert.equal(config.functions['api/*.mjs'].maxDuration, 10);
});
