import {db,guard,session,HttpError,fail} from '../core.mjs';

// Server-sent events for one signed-in user.
//
// The stream carries change *signals* only ("support changed"), never message
// content. The client reacts by refetching the endpoint it already trusts, so a
// fault here degrades to a delayed refresh instead of showing stale or wrong
// data. That also means the existing pollers remain a valid fallback.
//
// Vercel Hobby caps a function at 300s, so the response is deliberately closed
// well before that and the client reconnects. Active-CPU billing means an idle
// stream costs almost nothing while it waits between polls.
const CLOSE_AFTER_MS = 240_000;
const POLL_MS = 5_000;
const HEARTBEAT_MS = 15_000;

// Counts only rows this caller may already read. Staff see a wider set than
// their own conversations, so the visibility rules mirror the support route
// instead of assuming every caller is a customer. A staff member whose feed
// never moved would otherwise appear to have a dead stream.
//
// customer_activity_events is a view over several sources, so it is counted
// directly rather than through the tables beneath it.
async function signature(sql, user) {
  // Mirrors isScopedAdmin in server/routes/support.mjs: plain admins only see
  // conversations assigned to them, super admins see everything.
  const scoped = Boolean(user.staff_access?.active) && user.adminRole === 'admin';
  const [row] = await sql`
    SELECT
      (SELECT count(*) FROM support_requests r
        WHERE NOT ${scoped} OR admin_owns_customer(${user.id}::uuid, r.user_id))::text AS requests,
      (SELECT count(*) FROM support_messages m
         JOIN support_requests r ON r.id = m.request_id
        WHERE NOT ${scoped} OR admin_owns_customer(${user.id}::uuid, r.user_id))::text AS messages,
      (SELECT count(*) FROM customer_activity_events WHERE user_id = ${user.id})::text AS events`;
  return `${row.requests}:${row.messages}:${row.events}`;
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    return fail(res, new HttpError(405, 'Method not allowed.'));
  }

  let user;
  try {
    user = await session(req);
  } catch (error) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    return fail(res, error);
  }

  // EventSource cannot send custom headers, so origin checks are not available
  // here. The session cookie is SameSite=Lax and this is a same-origin GET that
  // returns no data, only change notifications for the caller's own account.
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-transform');
  res.setHeader('Connection', 'keep-alive');
  // Prevents proxy buffering from holding the stream until it closes.
  res.setHeader('X-Accel-Buffering', 'no');

  const sql = db();
  let closed = false;
  let pollTimer, heartbeatTimer, closeTimer;
  // One listener per event, released on stop. Registering 'close' a second time
  // to resolve the wait promise leaked a listener per reconnect and eventually
  // tripped MaxListenersExceededWarning on a long-lived process.
  let settle;
  const done = new Promise(resolve => { settle = resolve; });
  const onClose = () => {
    closed = true;
    clearInterval(pollTimer);
    clearInterval(heartbeatTimer);
    clearTimeout(closeTimer);
    res.off?.('close', onClose);
    res.off?.('finish', onClose);
    settle();
  };
  const stop = () => { onClose(); };
  const write = chunk => {
    if (closed) return false;
    try { res.write(chunk); return true; } catch { stop(); return false; }
  };

  res.on?.('close', onClose);
  res.on?.('finish', onClose);

  // Let the browser's built-in reconnect handle drops, but pace retries.
  write('retry: 5000\n');
  write('event: ready\ndata: {}\n\n');

  let previous = null;
  const tick = async () => {
    if (closed) return;
    try {
      const current = await signature(sql, user);
      // The first result only establishes a baseline: events that happened
      // before the client connected are already returned by the initial fetch.
      if (previous !== null && current !== previous) {
        write(`event: change\ndata: ${JSON.stringify({ resource: 'support' })}\n\n`);
      }
      previous = current;
    } catch {
      // A database blip must not kill the stream; the next tick retries.
      write('event: degraded\ndata: {}\n\n');
    }
  };

  await tick();
  pollTimer = setInterval(tick, POLL_MS);
  heartbeatTimer = setInterval(() => write(': keepalive\n\n'), HEARTBEAT_MS);
  closeTimer = setTimeout(() => {
    write('event: rotate\ndata: {}\n\n');
    stop();
    try { res.end(); } catch { /* already closed */ }
  }, CLOSE_AFTER_MS);

  // Resolve only when the response finishes, so the runtime keeps the function
  // alive for the duration of the stream. The promise is settled by the single
  // listener above rather than by a second pair of registrations.
  await done;
}
