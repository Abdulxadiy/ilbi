#!/usr/bin/env node
// Signs the Windows and Linux entries of a desktop releases.json so that installed apps can check that
// an update was published by ILBI and not only placed on the download server. Not packaged into the app.
//
//   node sign-update-feed.cjs new-key <private-key-file>
//       Creates an Ed25519 key. The private key goes only to the file (readable by you alone, never printed);
//       the public key is printed for UPDATE_SIGNING_KEYS in updater.cjs.
//   node sign-update-feed.cjs sign <releases.json>
//       Signs with the private key in ILBI_UPDATE_SIGNING_KEY (PEM text) and checks the result.
//   node sign-update-feed.cjs ci <releases.json>
//       For the deploy job: signs when the key is set; without a key it passes only while the app trusts
//       no key yet, because an unsigned feed would stop every installed app from updating.
const { generateKeyPairSync, createPrivateKey, createPublicKey, sign } = require('node:crypto');
const { readFile, writeFile, rename, open } = require('node:fs/promises');
const { candidate, signedPayload, UPDATE_SIGNING_KEYS } = require('./updater.cjs');

const PLATFORMS = { windows: 'win32', linux: 'linux' };

function publicKeyText(key) {
  // The last 32 bytes of an Ed25519 SubjectPublicKeyInfo are the raw public key.
  const publicKey = key.type === 'public' ? key : createPublicKey(key);
  return publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64');
}

function privateKey(pem) {
  const key = createPrivateKey(pem);
  if (key.asymmetricKeyType !== 'ed25519') throw Error('ILBI_UPDATE_SIGNING_KEY must be an Ed25519 private key');
  return key;
}

async function newKey(path) {
  const { privateKey: secret, publicKey } = generateKeyPairSync('ed25519');
  // 'wx' refuses to replace an existing file: an old key may still be the one apps trust.
  // Mode 600 limits it to its owner on Linux and macOS; Windows ignores it (see README).
  const file = await open(path, 'wx', 0o600);
  try { await file.writeFile(secret.export({ format: 'pem', type: 'pkcs8' })); } finally { await file.close(); }
  return publicKeyText(publicKey);
}

async function signFeed(path, pem, trustedKeys) {
  const key = privateKey(pem);
  const ownKey = publicKeyText(key);
  if (trustedKeys.length && !trustedKeys.includes(ownKey)) {
    throw Error('This signing key is not in UPDATE_SIGNING_KEYS; installed apps would refuse the update');
  }
  const feed = JSON.parse(await readFile(path, 'utf8'));
  if (feed?.schema !== 1) throw Error('Not a desktop releases.json (schema 1)');
  const signed = [];
  for (const [platform, appPlatform] of Object.entries(PLATFORMS)) {
    const item = feed[platform];
    if (!item) continue;
    delete item.signature;
    item.signature = sign(null, signedPayload(platform, item), key).toString('base64');
    // Check the entry exactly as an app built with this key will: same validation, same bytes.
    candidate({ [platform]: item }, { version: '0.0.0', sourceCommit: null }, appPlatform, [ownKey]);
    signed.push(platform);
  }
  if (!signed.length) throw Error('The feed has no Windows or Linux entry to sign');
  const temporary = path + '.signing';
  await writeFile(temporary, JSON.stringify(feed, null, 2) + '\n');
  await rename(temporary, path);
  return { signed, publicKey: ownKey };
}

async function run(args, { env = process.env, trustedKeys = UPDATE_SIGNING_KEYS, log = console.log } = {}) {
  const [command, path] = args;
  if (command === 'new-key' && path) {
    const publicKey = await newKey(path);
    log(`Private key written to ${path}. Keep it offline or as a deployment secret; never commit it.`);
    log(`Public key for UPDATE_SIGNING_KEYS in updater.cjs: ${publicKey}`);
    return 0;
  }
  if ((command === 'sign' || command === 'ci') && path) {
    const pem = env.ILBI_UPDATE_SIGNING_KEY;
    if (!pem) {
      if (command === 'ci' && !trustedKeys.length) {
        log('Update entries left unsigned: no signing key is configured and installed apps do not require one yet.');
        return 0;
      }
      throw Error(command === 'ci'
        ? 'Installed apps require signed updates, but ILBI_UPDATE_SIGNING_KEY is not set for this deployment'
        : 'Set ILBI_UPDATE_SIGNING_KEY to the PEM private key');
    }
    const result = await signFeed(path, pem, trustedKeys);
    log(`Signed ${result.signed.join(' and ')} with key ${result.publicKey}${trustedKeys.length ? '' : ' (apps do not require it yet)'}.`);
    return 0;
  }
  throw Error('Usage: sign-update-feed.cjs new-key <private-key-file> | sign <releases.json> | ci <releases.json>');
}

module.exports = { run, signFeed, newKey, publicKeyText };

if (require.main === module) {
  run(process.argv.slice(2)).then(code => { process.exitCode = code; }, error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
