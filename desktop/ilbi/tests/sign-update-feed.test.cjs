const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, readFile, writeFile, stat, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createHash } = require('node:crypto');
const { run } = require('../sign-update-feed.cjs');
const { candidate } = require('../updater.cjs');

const commit = 'b'.repeat(40);
const entry = (name, values = {}) => ({ version: '1.4.0', buildTimestamp: 2000, url: `/downloads/${commit}/${name}`, sourceCommit: commit,
  bytes: 10, sha256: createHash('sha256').update('x').digest('hex'), channel: 'preview', ...values });
const feed = () => ({ schema: 1, windows: entry('ILBI-Setup-1.4.0-x64.exe'), linux: entry('ILBI-1.4.0-linux-x64.tar.gz'), mobile: { android: { version: '1.0.0' } } });
const current = { version: '1.3.0', sourceCommit: 'a'.repeat(40) };

async function workspace(t) {
  const directory = await mkdtemp(join(tmpdir(), 'ilbi-sign-')); t.after(() => rm(directory, { recursive: true, force: true }));
  const lines = [];
  return { directory, lines, log: line => lines.push(line) };
}
test('a new key is written only to its file, for its owner alone, and never replaces an old one', async t => {
  const { directory, lines, log } = await workspace(t);
  const path = join(directory, 'update-signing.pem');
  assert.equal(await run(['new-key', path], { log }), 0);
  assert.match(await readFile(path, 'utf8'), /^-----BEGIN PRIVATE KEY-----/);
  // Windows has no owner/group/other mode bits (Node reports 0o666 for any writable file);
  // there the folder's access list decides, as for the saved logins (login-credentials.test.cjs).
  if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.match(lines.at(-1), /UPDATE_SIGNING_KEYS in updater\.cjs: [A-Za-z0-9+/]{43}=$/);
  assert(!lines.join('\n').includes('PRIVATE KEY'), 'The private key is never printed');
  await assert.rejects(run(['new-key', path], { log }), /EEXIST/);
});

test('signing covers both desktop entries, keeps the mobile entry and verifies as the app will', async t => {
  const { directory, lines, log } = await workspace(t);
  const keyPath = join(directory, 'k.pem');
  await run(['new-key', keyPath], { log });
  const publicKey = lines.at(-1).split(': ').at(-1);
  const feedPath = join(directory, 'releases.json');
  await writeFile(feedPath, JSON.stringify(feed()));
  const env = { ILBI_UPDATE_SIGNING_KEY: await readFile(keyPath, 'utf8') };
  assert.equal(await run(['sign', feedPath], { env, trustedKeys: [publicKey], log }), 0);
  const signed = JSON.parse(await readFile(feedPath, 'utf8'));
  assert.deepEqual(signed.mobile, feed().mobile);
  assert(candidate(signed, current, 'win32', [publicKey]));
  assert(candidate(signed, current, 'linux', [publicKey]));
  // Signing again replaces the signatures instead of stacking them.
  await run(['sign', feedPath], { env, trustedKeys: [publicKey], log });
  assert(candidate(JSON.parse(await readFile(feedPath, 'utf8')), current, 'linux', [publicKey]));
});

test('the deploy step passes unsigned only while apps trust no key, and never signs with a key apps do not trust', async t => {
  const { directory, lines, log } = await workspace(t);
  const feedPath = join(directory, 'releases.json');
  await writeFile(feedPath, JSON.stringify(feed()));
  const before = await readFile(feedPath, 'utf8');
  assert.equal(await run(['ci', feedPath], { env: {}, trustedKeys: [], log }), 0);
  assert.equal(await readFile(feedPath, 'utf8'), before, 'No key and no trust: the feed is left as it was');
  await run(['new-key', join(directory, 'a.pem')], { log });
  const trusted = lines.at(-1).split(': ').at(-1);
  await assert.rejects(run(['ci', feedPath], { env: {}, trustedKeys: [trusted], log }), /require signed updates/);
  await run(['new-key', join(directory, 'b.pem')], { log });
  const env = { ILBI_UPDATE_SIGNING_KEY: await readFile(join(directory, 'b.pem'), 'utf8') };
  await assert.rejects(run(['ci', feedPath], { env, trustedKeys: [trusted], log }), /not in UPDATE_SIGNING_KEYS/);
  assert.equal(await readFile(feedPath, 'utf8'), before, 'A refused key leaves the feed untouched');
  await assert.rejects(run(['sign', feedPath], { env: {}, trustedKeys: [], log }), /Set ILBI_UPDATE_SIGNING_KEY/);
});
