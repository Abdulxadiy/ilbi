import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readRememberedLogin, rememberLogin, forgetRememberedLogin } from '../src/utils/rememberedLogin.js';

class Storage {
  data = new Map();
  getItem(key) { return this.data.get(key) ?? null; }
  setItem(key, value) { this.data.set(key, String(value)); }
  removeItem(key) { this.data.delete(key); }
}
beforeEach(() => {
  globalThis.localStorage = new Storage(); globalThis.sessionStorage = new Storage(); globalThis.window = {};
  Object.defineProperty(globalThis, 'navigator', {configurable:true,value:{}});
});
const password = 'synthetic-private-password';
const encoded = Buffer.from(password).toString('base64');
const noPassword = () => {
  const stored = JSON.stringify([...localStorage.data, ...sessionStorage.data]);
  for (const secret of [password, encoded, encoded.replace(/=+$/, '')]) assert.equal(stored.includes(secret), false);
};

test('native login uses the OS bridge, separates online/offline and honors opt-out', async () => {
  const vault = new Map();
  window.ilbiDesktop = { saveLogin: async (kind,value)=>vault.set(kind,value), getSavedLogin: async kind=>vault.get(kind)||null, forgetLogin: async kind=>vault.delete(kind) };
  await rememberLogin('online', ' owner ', password);
  await rememberLogin('offline', 'cashier', password);
  assert.deepEqual(await readRememberedLogin(), {username:'owner',password});
  await forgetRememberedLogin();
  assert.equal(await readRememberedLogin(), null);
  assert.equal(vault.has('online'), false);
  assert.equal((await readRememberedLogin('offline')).username, 'cashier');
  noPassword();
});

test('web login uses the browser password manager and prevents automatic sign-in', async () => {
  let saved, prevented = false;
  window.PasswordCredential = class { constructor(value) { Object.assign(this,value,{type:'password'}); } };
  navigator.credentials = {
    store: async value=>{saved=value;},
    get: async options=>{ assert.equal(options.mediation,'silent'); assert.equal(options.password,true); return saved; },
    preventSilentAccess: async ()=>{prevented=true;},
  };
  await rememberLogin('online','owner',password);
  assert.deepEqual(await readRememberedLogin(),{username:'owner',password});
  await forgetRememberedLogin();
  assert.equal(prevented,true);
  assert.equal(await readRememberedLogin(),null);
  noPassword();
});

test('a browser without a password manager remembers the login name only', async () => {
  assert.equal(await readRememberedLogin(), null);
  await rememberLogin('online', ' owner ', password);
  assert.deepEqual(await readRememberedLogin(), {username:'owner',password:''});
  assert.deepEqual([...localStorage.data.keys(), ...sessionStorage.data.keys()].filter(key => /pass/i.test(key)), []);
  noPassword();
  await forgetRememberedLogin();
  assert.equal(await readRememberedLogin(), null);
});

test('a password manager that refuses to save never falls back to browser storage', async () => {
  window.PasswordCredential = class { constructor(value) { Object.assign(this,value,{type:'password'}); } };
  navigator.credentials = { store: async () => { throw new Error('blocked'); }, get: async () => { throw new Error('blocked'); } };
  await rememberLogin('online','owner',password);
  assert.deepEqual(await readRememberedLogin(), {username:'owner',password:''});
  noPassword();
});

test('a password copy left by an earlier build is deleted and never returned', async () => {
  for (const kind of ['', 'offline_']) {
    localStorage.setItem(`ilbi_remember_${kind}login`, 'owner');
    localStorage.setItem(`ilbi_remember_${kind}pass_vault`, 'v1:' + encoded);
  }
  assert.deepEqual(await readRememberedLogin('online'), {username:'owner',password:''});
  assert.deepEqual(await readRememberedLogin('offline'), {username:'owner',password:''});
  noPassword();

  localStorage.setItem('ilbi_remember_pass_vault', 'v1:' + encoded);
  await rememberLogin('online','owner',password);
  noPassword();
});

test('an older desktop build cannot save and never falls back to browser storage', async () => {
  window.ilbiDesktop = {version:'old'};
  await assert.rejects(rememberLogin('online','owner',password), /yangilang/);
  assert.equal(await readRememberedLogin(), null);
  noPassword();
});
