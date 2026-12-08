// The sitemap lists the pages the app marks "index, follow" (App.jsx), and
// robots.txt lets crawlers read each of them (audit OPS-13).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (name) => readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8');

// Google's reading of robots.txt: the longest matching rule wins and Allow
// wins a tie; "*" is any run of characters and a final "$" ends the path.
function allowed(robots, path) {
  let best = { length: -1, allow: true };
  for (const line of robots.split('\n')) {
    const match = /^(Allow|Disallow):\s*(\S+)/.exec(line.trim());
    if (!match) continue;
    const [, kind, rule] = match;
    const pattern = new RegExp(`^${rule.replace(/[.+?^{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}`);
    const longer = rule.length > best.length || (rule.length === best.length && kind === 'Allow');
    if (pattern.test(path) && longer) best = { length: rule.length, allow: kind === 'Allow' };
  }
  return best.allow;
}

test('the sitemap names the public pages and crawlers may read each one', () => {
  const sitemap = read('sitemap.xml');
  const robots = read('robots.txt');
  assert.match(sitemap, /<urlset xmlns="http:\/\/www\.sitemaps\.org\/schemas\/sitemap\/0\.9">/);
  const paths = [...sitemap.matchAll(/<loc>https:\/\/ilbi\.uz(\/[^<]*)<\/loc>/g)].map((m) => m[1]);
  assert.deepEqual(paths, ['/', '/download']);
  // The landing page's theme script and the download page's release list are fetched while
  // the page renders; a crawler that may not read them sees an unfinished page.
  for (const path of [...paths, '/sitemap.xml', '/theme-init.js', '/downloads/releases.json', '/assets/index-1.js', '/fonts/manrope-latin.woff2']) assert.equal(allowed(robots, path), true, path);
  for (const path of ['/login', '/dashboard', '/download/extra', '/r/receipt', '/api/v1/auth/me/', '/downloads/ilbi-setup.exe', '/media/x.png']) assert.equal(allowed(robots, path), false, path);
  assert.match(robots, /^Sitemap: https:\/\/ilbi\.uz\/sitemap\.xml$/m);
});
