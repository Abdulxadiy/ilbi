const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, readFile, readdir, writeFile, access, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createHash } = require('node:crypto');
const { DesktopUpdater, candidate } = require('../updater.cjs');
const { OFFICIAL_SERVER } = require('../runtime.cjs');
const body = Buffer.from('complete verified update fixture');
const current = { version: '1.2.0', sourceCommit: 'a'.repeat(40), buildTimestamp: 1000 };
function release(platform = 'linux', values = {}) {
  const name = platform === 'linux' ? 'ILBI-1.2.0-linux-x64.tar.gz' : 'ILBI-Setup-1.2.0-x64.exe';
  return { version: '1.2.0', sourceCommit: 'b'.repeat(40), buildTimestamp: 2000, url: `/downloads/${'b'.repeat(40)}/${name}`, bytes: body.length, sha256: createHash('sha256').update(body).digest('hex'), ...values };
}
async function fixture(t, options = {}) {
  const cache = await mkdtemp(join(tmpdir(), 'ilbi-updater-')); t.after(() => rm(cache, { recursive: true, force: true }));
  let installations = 0, downloads = 0;
  const published = release();
  const fetcher = async (url, settings) => {
    assert.equal(settings.redirect, 'error'); assert.equal(settings.credentials, 'omit'); assert.equal(settings.headers?.Authorization, undefined);
    if (url.endsWith('/releases.json')) return new Response(JSON.stringify({ schema: 1, linux: published }));
    assert.equal(url, OFFICIAL_SERVER + published.url); downloads++;
    return new Response(options.download || body);
  };
  const updater = new DesktopUpdater({ current, cache, platform: 'linux', fetcher, install: async path => { installations++; assert.deepEqual(await readFile(path), body); await options.install?.(); } });
  return { updater, cache, published, counts: () => ({ installations, downloads }) };
}
test('same version receives new builds; identical, older and missing builds are ignored', () => {
  assert(candidate({ linux: release() }, current, 'linux'));
  assert.equal(candidate({ linux: release({}) }, current, 'darwin'), null);
  for (const changes of [{ sourceCommit: current.sourceCommit, url: release().url.replace('b'.repeat(40), current.sourceCommit) }, { buildTimestamp: 999 }, { buildTimestamp: 0 }]) {
    assert.equal(candidate({ linux: release('linux', changes) }, current, 'linux'), null);
  }
  assert.equal(candidate({}, current, 'linux'), null);
  assert(candidate({ windows: release('win32') }, current, 'win32'));
});
test('reminders identify the installed version and exact offered build without changing package versions', async t => {
  const { updater, published } = await fixture(t);
  await updater.check();
  assert.equal(updater.status().installedVersion, current.version);
  assert.equal(updater.status().availableBuild, published.sourceCommit);
  assert.match(updater.status().message, /yangi tuzatishlar/);
});
test('only immutable official packages of bounded size and valid hashes can be installed', () => {
  for (const changes of [{ url: 'https://evil.example/ILBI.exe' }, { url: release().url+'?token=secret' }, { sourceCommit: '../bad' }, { sha256: 'bad' }, { bytes: -1 }, { bytes: 2**40 }, { version: '1;rm' }]) {
    assert.throws(() => candidate({ linux: release('linux', changes) }, current, 'linux'));
  }
});
test('verified download reports progress and applies exactly once even after repeated clicks', async t => {
  const { updater, counts } = await fixture(t);
  const states = []; updater.on('status', state => states.push(state));
  await updater.check(); assert.equal(updater.status().phase, 'available');
  await Promise.all([updater.update(), updater.update()]);
  assert.equal(updater.status().phase, 'installing');
  assert(states.some(state => state.phase === 'downloading'));
  assert(states.some(state => state.phase === 'verifying'));
  await updater.update(); await updater.check();
  assert.deepEqual(counts(), { downloads: 1, installations: 1 });
});
test('truncated and tampered downloads cannot reach the installer', async t => {
  for (const download of [body.subarray(0, 3), Buffer.alloc(body.length, 42), Buffer.concat([body, body])]) {
    const { updater, cache, counts } = await fixture(t, { download });
    await updater.update();
    assert.equal(updater.status().phase, 'error'); assert.equal(counts().installations, 0);
    await assert.rejects(access(join(cache, 'b'.repeat(40)+'-ILBI-1.2.0-linux-x64.tar.gz.part')));
  }
});
test('a failed install can retry a verified cache without downloading again', async t => {
  let attempt = 0;
  const { updater, counts } = await fixture(t, { install: () => { if (!attempt++) throw Error('Busy store'); } });
  await updater.update(); assert.equal(updater.status().phase, 'error');
  await updater.update(); assert.equal(updater.status().phase, 'installing');
  assert.deepEqual(counts(), { downloads: 1, installations: 2 });
});
test('offline checks preserve a known update and do not launch an installer', async t => {
  const { updater, counts } = await fixture(t);
  await updater.check(); updater.fetcher = async () => { throw Error('offline'); };
  await updater.check(); assert.equal(updater.status().phase, 'error');
  await updater.update(); assert.equal(updater.status().phase, 'error');
  assert.equal(counts().installations, 0);
});
test('a check removes packages of earlier updates and keeps the offered one and other files', async t => {
  const { updater, cache, counts } = await fixture(t);
  const offered = 'b'.repeat(40) + '-ILBI-1.2.0-linux-x64.tar.gz';
  const old = ['c'.repeat(40) + '-ILBI-1.1.0-linux-x64.tar.gz', 'c'.repeat(40) + '-ILBI-Setup-1.1.0-x64.exe', 'd'.repeat(40) + '-ILBI-1.1.9-linux-x64.tar.gz.part'];
  const others = ['install-job.json', 'windows-install.ini', 'notes.tar.gz'];
  for (const name of [...old, ...others]) await writeFile(join(cache, name), 'x');
  await writeFile(join(cache, offered), body);
  await updater.check();
  assert.deepEqual((await readdir(cache)).sort(), [offered, ...others].sort());
  await updater.update();
  assert.deepEqual(counts(), { downloads: 0, installations: 1 });
});
test('an installed update leaves no package behind, and an offline check removes nothing', async t => {
  const { updater, cache, published } = await fixture(t);
  const name = published.sourceCommit + '-ILBI-1.2.0-linux-x64.tar.gz';
  await writeFile(join(cache, name), body);
  updater.current = { ...current, sourceCommit: published.sourceCommit, buildTimestamp: published.buildTimestamp };
  const online = updater.fetcher; updater.fetcher = async () => { throw Error('offline'); };
  await updater.check(); assert.deepEqual(await readdir(cache), [name]);
  updater.fetcher = online;
  await updater.check(); assert.equal(updater.status().phase, 'current');
  assert.deepEqual(await readdir(cache), []);
});
test('a corrupt cached file is verified again and replaced before installation', async t => {
  const { updater, cache, counts } = await fixture(t);
  await writeFile(join(cache, 'b'.repeat(40)+'-ILBI-1.2.0-linux-x64.tar.gz'), 'tampered');
  await updater.update(); assert.deepEqual(counts(), { downloads: 1, installations: 1 });
});
test('with a trusted signing key only entries it signed, unchanged, can be installed', () => {
  const { generateKeyPairSync, sign } = require('node:crypto');
  const { signedPayload } = require('../updater.cjs');
  const pair = () => generateKeyPairSync('ed25519');
  const trusted = pair(), stranger = pair();
  const raw = key => key.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
  const keys = [raw(trusted.publicKey)];
  const signed = (platform, item, key = trusted.privateKey) => ({ ...item, signature: sign(null, signedPayload(platform, item), key).toString('base64') });
  // No trusted key yet: unsigned entries are accepted exactly as before.
  assert(candidate({ linux: release() }, current, 'linux', []));
  assert(candidate({ linux: signed('linux', release()) }, current, 'linux', keys));
  assert(candidate({ windows: signed('windows', release('win32')) }, current, 'win32', keys));
  const refused = (feed, platform = 'linux') => assert.throws(() => candidate(feed, current, platform, keys), /imzosi tasdiqlanmadi/);
  refused({ linux: release() });
  refused({ linux: signed('linux', release(), stranger.privateKey) });
  refused({ linux: { ...signed('linux', release()), signature: 'A'.repeat(86) + '==' } });
  // Every field that decides what gets installed is covered by the signature.
  for (const changes of [{ sha256: 'c'.repeat(64) }, { bytes: body.length + 1 }, { buildTimestamp: 3000 }, { channel: 'stable' }]) {
    refused({ linux: { ...signed('linux', release()), ...changes } });
  }
  const other = 'c'.repeat(40);
  refused({ linux: { ...signed('linux', release()), sourceCommit: other, url: `/downloads/${other}/ILBI-1.2.0-linux-x64.tar.gz` } });
  // A signed Windows entry cannot be replayed as a Linux one.
  const windows = signed('windows', release('win32'));
  refused({ linux: { ...release(), signature: windows.signature } });
});
test('every key the app trusts is a valid Ed25519 public key', () => {
  const { UPDATE_SIGNING_KEYS, signingKey } = require('../updater.cjs');
  for (const key of UPDATE_SIGNING_KEYS) assert.equal(signingKey(key).asymmetricKeyType, 'ed25519');
});
test('the updater refuses an unsigned feed once a key is trusted, and keeps the installed app', async t => {
  const cache = await mkdtemp(join(tmpdir(), 'ilbi-updater-')); t.after(() => rm(cache, { recursive: true, force: true }));
  const { generateKeyPairSync } = require('node:crypto');
  const key = generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
  let downloads = 0;
  const updater = new DesktopUpdater({ current, cache, platform: 'linux', signingKeys: [key], install: async () => { throw Error('must not install'); },
    fetcher: async url => { if (url.endsWith('/releases.json')) return new Response(JSON.stringify({ schema: 1, linux: release() })); downloads++; return new Response(body); } });
  await updater.check();
  assert.equal(updater.status().phase, 'error');
  assert.match(updater.status().message, /imzosi tasdiqlanmadi/);
  await updater.update();
  assert.equal(downloads, 0);
});
