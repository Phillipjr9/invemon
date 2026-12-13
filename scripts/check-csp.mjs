// Fails when the Content-Security-Policy in vercel.json would block a script
// that the production build actually emits. The pre-paint theme script is
// inlined by Vite, so its hash has to be re-pinned whenever that script changes.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const html = await readFile('dist/index.html', 'utf8');
const config = JSON.parse(await readFile('vercel.json', 'utf8'));
const csp = config.headers
  ?.flatMap(entry => entry.headers ?? [])
  .find(header => header.key.toLowerCase() === 'content-security-policy')?.value;

if (!csp) throw new Error('vercel.json has no Content-Security-Policy header');

// A policy without semicolons is a single malformed directive: the browser
// enforces only the first token and blocks every external script.
if (!csp.includes(';')) {
  throw new Error(
    'Content-Security-Policy has no semicolon separators, so it parses as one directive. Directives must be "; " separated.',
  );
}

const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)];
if (!inline.length) {
  console.log('No inline scripts in dist/index.html — CSP needs no hash.');
  process.exit(0);
}
const missing = inline
  .map(match => `'sha256-${createHash('sha256').update(match[1]).digest('base64')}'`)
  .filter(hash => !csp.includes(hash));
if (missing.length) {
  throw new Error(
    `Inline script hash changed. Add ${missing.join(', ')} to the script-src of the Content-Security-Policy in vercel.json.`,
  );
}
console.log(`CSP covers all ${inline.length} inline script(s).`);
