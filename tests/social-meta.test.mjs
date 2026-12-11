// Social crawlers cache previews aggressively and fail silently, so a broken
// or mis-sized og:image can go unnoticed for months. This pins the contract:
// absolute HTTPS URLs, an image that actually exists, and declared dimensions
// that match the file.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, statSync } from 'node:fs';

const read = file => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const meta = (html, key) => {
  const match = html.match(new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`, 'i'));
  return match?.[1];
};

test('social preview tags are complete and point at a real image', () => {
  const html = read('index.html');

  for (const key of ['og:type', 'og:url', 'og:title', 'og:description', 'og:image', 'og:image:width', 'og:image:height']) {
    assert.ok(meta(html, key), `index.html is missing ${key}`);
  }
  for (const key of ['twitter:card', 'twitter:title', 'twitter:description', 'twitter:image']) {
    assert.ok(meta(html, key), `index.html is missing ${key}`);
  }
  assert.equal(meta(html, 'twitter:card'), 'summary_large_image');

  const image = meta(html, 'og:image');
  assert.equal(meta(html, 'twitter:image'), image, 'both crawlers must share one image');

  // Absolute HTTPS: relative paths and http:// are dropped by most crawlers.
  const url = new URL(image);
  assert.equal(url.protocol, 'https:');
  assert.equal(url.origin, 'https://www.invenmon.com');
  assert.equal(url.hash, '');

  // The file has to be in public/ to be served at that path.
  const path = `public${url.pathname}`;
  const { size } = statSync(new URL(`../${path}`, import.meta.url));
  assert.ok(size > 0, `${path} is empty`);

  // Declared dimensions must match the file, or previews render letterboxed.
  const png = readFileSync(new URL(`../${path}`, import.meta.url));
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  assert.equal(String(width), meta(html, 'og:image:width'));
  assert.equal(String(height), meta(html, 'og:image:height'));
  assert.equal(width / height, 1200 / 630, '1200x630 is the 1.91:1 ratio crawlers expect');
});

test('canonical URL matches the sitemap origin', () => {
  const canonical = read('index.html').match(/<link rel="canonical" href="([^"]*)"/i)?.[1];
  assert.ok(canonical, 'index.html is missing a canonical link');
  const origin = new URL(canonical).origin;
  const sitemap = read('public/sitemap.xml');
  assert.ok(sitemap.includes(origin), `canonical origin ${origin} is not in the sitemap`);
  assert.ok(read('public/robots.txt').includes(origin), `canonical origin ${origin} is not in robots.txt`);
});
