// Request tracing. Every API response carries an x-request-id so a customer
// report ("the withdraw button failed at 3pm") can be matched to a log line.
// An inbound id is reused when it is a safe token, so a client or edge proxy
// can correlate across hops; otherwise one is generated.
const SAFE_ID = /^[A-Za-z0-9._-]{8,128}$/;

export function requestId(req) {
  const inbound = req?.headers?.['x-request-id'];
  const value = Array.isArray(inbound) ? inbound[0] : inbound;
  if (typeof value === 'string' && SAFE_ID.test(value)) return value;
  return globalThis.crypto.randomUUID();
}

// One line per request, in a shape that is readable on Vercel's log viewer and
// parseable by a drain later. Deliberately excludes query strings, bodies,
// cookies and authorization headers: request tracing must never become a
// second place where customer data leaks into logs.
export function logRequest({ id, method, path, status, ms, error }) {
  const line = {
    level: error ? 'error' : 'info',
    msg: 'api_request',
    requestId: id,
    method,
    path,
    status,
    ms,
  };
  if (error) {
    line.error = error.name;
    if (error.code) line.code = error.code;
  }
  const text = JSON.stringify(line);
  if (error) console.error(text);
  else console.log(text);
}
