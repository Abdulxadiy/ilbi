/* Actual installed consumers: keep this test with the reviewed Zod 4 override. */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { createRequire } = require('node:module');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const { z } = require('zod');
// Resolve the CLI the way Expo loads it: npm may keep it nested under expo/node_modules.
const expoRequire = createRequire(require.resolve('expo/package.json'));
const cliRoot = path.dirname(expoRequire.resolve('@expo/cli/package.json'));
const cliRequire = createRequire(path.join(cliRoot, 'package.json'));
// Expo CLI 58.1 checks plugin files with JSON schemas (@expo/schema-utils) and gets Zod
// passed in only for the optional MCP tools, so both consumers are checked as installed.
const { validate, ValidationError } = cliRequire('@expo/schema-utils');
const { DevToolsPlugin } = require(path.join(cliRoot, 'build/src/start/server/devtools/DevToolsPlugin.js'));
const { DevToolsPluginOutputSchema } = require(path.join(cliRoot, 'build/src/start/server/devtools/DevToolsPlugin.schema.js'));
const { createMCPDevToolsExtensionSchema } = require(path.join(cliRoot, 'build/src/start/server/mcp/createMCPDevToolsExtensionSchema.js'));
const { DevToolsPluginCliExtensionResults } = require(path.join(cliRoot, 'build/src/start/server/devtools/DevToolsPluginCliExtensionResults.js'));

test('CLI and React lint resolve the reviewed fixed Zod, without an older nested copy', () => {
  assert.equal(require('zod/package.json').version, '4.6.7');
  assert.equal(cliRequire('zod/package.json').version, '4.6.7');
  const hooksRequire = createRequire(require.resolve('eslint-plugin-react-hooks'));
  assert.equal(hooksRequire('zod/package.json').version, '4.6.7');
});
test('oversized bounded sync/async arrays, exact lengths and sets stop before visiting elements', async () => {
  const invalid = Array.from({ length: 1000 }, (_, index) => index);
  for (const schema of [z.array(z.string()).max(2), z.array(z.string()).length(2)]) {
    const sync = schema.safeParse(invalid), asyncResult = await schema.safeParseAsync(invalid);
    for (const result of [sync, asyncResult]) {
      assert.equal(result.success, false); assert.equal(result.error.issues.length, 1);
      assert.equal(result.error.issues[0].code, 'too_big');
    }
  }
  const result = z.set(z.string()).max(2).safeParse(new Set(invalid));
  assert.equal(result.success, false); assert.equal(result.error.issues.length, 1);
  assert.equal(result.error.issues[0].code, 'too_big');
});
const plugin = { packageName: 'synthetic-devtools', packageRoot: '/synthetic-only', bannerTitle: false,
  cliExtensions: { description: 'Synthetic compatibility check', entryPoint: 'index.js', commands: [
    { name: 'inspect', title: 'Inspect', environments: ['cli', 'mcp'], parameters: [
      { name: 'label', type: 'text' }, { name: 'limit', type: 'number' }, { name: 'confirm', type: 'confirm' },
    ] },
  ] } };
test('actual Expo plugin loader accepts a valid plugin and rejects invalid ones', () => {
  const loaded = new DevToolsPlugin({ ...plugin, extra: 'ignored' }, '/synthetic-project');
  assert.equal(loaded.packageName, plugin.packageName); assert.equal(loaded.packageRoot, plugin.packageRoot);
  for (const change of [{ packageName: '' }, { packageRoot: null }, { bannerTitle: '' }, { cliExtensions: { ...plugin.cliExtensions, commands: [] } }]) {
    assert.throws(() => new DevToolsPlugin({ ...plugin, ...change }, '/synthetic-project'), /Invalid plugin configuration/);
  }
  assert.throws(() => new DevToolsPlugin({ ...plugin, webpageRoot: '/elsewhere' }, '/synthetic-project'), /not inside packageRoot/);
});
test('actual Expo MCP generator keeps command enums, primitive parameters and strict unknown-field rejection', () => {
  const schema = createMCPDevToolsExtensionSchema(plugin, z);
  const valid = { command: 'inspect', label: 'synthetic', limit: 2, confirm: true };
  assert.deepEqual(schema.parse(valid), valid);
  for (const change of [{ command: 'unknown' }, { limit: '2' }, { confirm: 'yes' }, { extra: true }]) assert.equal(schema.safeParse({ ...valid, ...change }).success, false);
  assert.throws(() => createMCPDevToolsExtensionSchema({ packageName: 'empty' }, z), /no commands/);
});
test('actual Expo output parser keeps text/image/audio, invalid JSON, issue messages and exit handling', () => {
  const result = [
    { type: 'text', text: 'synthetic', level: 'info' },
    { type: 'image', url: 'https://example.invalid/image.png' },
    { type: 'audio', url: 'https://example.invalid/audio.mp3', text: 'synthetic' },
  ];
  assert.doesNotThrow(() => validate(DevToolsPluginOutputSchema, result));
  assert.throws(() => validate(DevToolsPluginOutputSchema, [{ type: 'image', url: 'invalid' }]), ValidationError);
  const events = [], output = new DevToolsPluginCliExtensionResults(value => events.push(value));
  output.append(JSON.stringify(result)); output.append('plain\ntext'); output.append(JSON.stringify([{ type: 'unknown' }])); output.exit(2);
  assert.deepEqual(output.getOutput().slice(0, 3), result);
  assert.ok(output.getOutput().some(line => line.level === 'error' && line.text.startsWith('Invalid JSON:')));
  assert.ok(output.getOutput().some(line => line.text === 'Process exited with code 2'));
  assert.equal(output.isTruncated(), false); assert.equal(events.length, 4);
});
test('the installed lint error formatter understands fixed-version validation errors', () => {
  const result = z.object({ count: z.number() }).safeParse({ count: 'wrong' });
  assert.equal(result.success, false);
  const { fromZodError } = require('zod-validation-error');
  assert.match(fromZodError(result.error).message, /count/);
});
test('actual CJS and UMD merges cannot poison a returned object with a null-prototype target', () => {
  const mergeRoot = path.dirname(require.resolve('deepmerge/package.json'));
  for (const merge of [require('deepmerge'), require(path.join(mergeRoot, 'dist/umd.js'))]) {
    const unsafe = JSON.parse('{"__proto__":{"syntheticInherited":"unexpected"},"constructor":{"prototype":{"syntheticInherited":"unexpected"}},"prototype":{"syntheticInherited":"unexpected"},"safe":{"value":2}}');
    for (const target of [{}, Object.create(null), { nested: Object.create(null) }]) {
      const result = merge(target, unsafe);
      assert.equal(result.syntheticInherited, undefined);
      assert.equal(Object.getPrototypeOf(result), Object.prototype);
      for (const name of ['__proto__', 'constructor', 'prototype']) assert.equal(Object.hasOwn(result, name), false);
      assert.deepEqual(result.safe, { value: 2 });
    }
    const result = merge({ nested: Object.create(null) }, { nested: unsafe });
    assert.equal(result.nested.syntheticInherited, undefined);
    assert.equal(({}).syntheticInherited, undefined);
  }
});
test('installed merge still clones nested configs, joins arrays, supports custom arrays, symbols and merge.all', () => {
  const merge = require('deepmerge'), symbol = Symbol('synthetic');
  const input = { nested: { one: 1 }, list: [1], [symbol]: 'kept' };
  const result = merge(input, { nested: { two: 2 }, list: [2] });
  assert.deepEqual(result.nested, { one: 1, two: 2 }); assert.notEqual(result.nested, input.nested);
  assert.deepEqual(result.list, [1, 2]); assert.equal(result[symbol], 'kept');
  assert.deepEqual(input.list, [1]);
  assert.deepEqual(merge({ list: [1] }, { list: [2] }, { arrayMerge: (_target, source) => source }).list, [2]);
  assert.deepEqual(merge.all([{ a: 1 }, { b: 2 }]), { a: 1, b: 2 });
});
test('vendor guard verifies every shipped entry point, is idempotent and fails closed on changed source', () => {
  const { patchDeepmerge } = require('./patch-toolchain.cjs');
  const manifest = require('../vendor/deepmerge-4.3.1-prototype-guard.json');
  const mergeRoot = path.dirname(require.resolve('deepmerge/package.json'));
  assert.equal(require('deepmerge/package.json').version, '4.3.1');
  for (const file of manifest.files) {
    const content = fs.readFileSync(path.join(mergeRoot, file.path));
    assert.equal(crypto.createHash('sha256').update(content).digest('hex'), file.patched_sha256);
  }
  assert.equal(patchDeepmerge(mergeRoot), 0);
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'ilbi-deepmerge-guard-'));
  try {
    fs.cpSync(mergeRoot, sandbox, { recursive: true });
    const file = path.join(sandbox, 'dist/cjs.js'), other = fs.readFileSync(path.join(sandbox, 'dist/umd.js'));
    fs.appendFileSync(file, '\n// Synthetic unexpected edit\n');
    assert.throws(() => patchDeepmerge(sandbox), /Unrecognized deepmerge source/);
    assert.deepEqual(fs.readFileSync(path.join(sandbox, 'dist/umd.js')), other);
  } finally { fs.rmSync(sandbox, { recursive: true, force: true }); }
});
// Reviewed overrides for advisories with no fixed Expo/Jest release yet (2026-12-22):
// plist <5.0.1 (GHSA-rwwr-mcmf-whxp) under Expo config plugins' xcode -> simple-plist, and
// parse5 <8.1.1 (GHSA-wp8c-jm64-5g84) under jest-expo's jsdom. Both new majors are ES modules
// that the CommonJS consumers load through Node 22's require(esm); check them as installed.
// These packages do not export ./package.json, so read it from the folder the consumer resolves.
function installedVersion(consumerRequire, name) {
  for (let dir = path.dirname(consumerRequire.resolve(name)); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    const file = path.join(dir, 'package.json');
    if (fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8')).name === name) return JSON.parse(fs.readFileSync(file, 'utf8')).version;
  }
  throw Error('No package.json for ' + name);
}
const configPluginsRequire = createRequire(require.resolve('@expo/config-plugins/package.json'));
const xcodeRequire = createRequire(configPluginsRequire.resolve('xcode/package.json'));
test('Expo config plugins (xcode -> simple-plist) read and write plists with the fixed plist', () => {
  const simplePlistRequire = createRequire(xcodeRequire.resolve('simple-plist/package.json'));
  assert.equal(installedVersion(simplePlistRequire, 'plist'), '5.2.2');
  const simplePlist = xcodeRequire('simple-plist');
  const text = simplePlist.stringify({ CFBundleName: 'ILBI', list: [1, 2], nested: { on: true } });
  assert.deepEqual(simplePlist.parse(text), { CFBundleName: 'ILBI', list: [1, 2], nested: { on: true } });
});
test('jest-expo jsdom parses HTML with the fixed parse5', () => {
  const environmentRequire = createRequire(require.resolve('jest-expo/package.json'));
  const jsdomRequire = createRequire(environmentRequire.resolve('jest-environment-jsdom/package.json'));
  const jsdomRoot = createRequire(jsdomRequire.resolve('jsdom/package.json'));
  assert.equal(installedVersion(jsdomRoot, 'parse5'), '8.1.1');
  const { JSDOM } = jsdomRequire('jsdom');
  const { document } = new JSDOM('<p id="a">sa\u{1F600}lom</p>').window;
  assert.equal(document.getElementById('a').textContent, 'sa\u{1F600}lom');
});
// Reviewed overrides (2026-12-23): domutils <=4.0.2 (GHSA-42h4-gpjh-8xhf, GHSA-qx47-vpjg-465w,
// GHSA-f3vc-4w2g-4762), css-select <=6.0.0 and css-what <8.1.0 under react-native-svg, which has no
// release with them yet. ILBI does not import react-native-svg/css; its own style inliner is run
// here as installed, with only the native part of react-native-svg replaced.
test('react-native-svg matches its CSS selectors with the fixed css-select', () => {
  const svgRequire = createRequire(require.resolve('react-native-svg/package.json'));
  const selectRequire = createRequire(svgRequire.resolve('css-select'));
  assert.equal(installedVersion(svgRequire, 'css-select'), '7.0.0');
  assert.equal(installedVersion(selectRequire, 'domutils'), '4.1.2');
  assert.equal(installedVersion(selectRequire, 'css-what'), '8.1.0');
  const Module = require('node:module');
  const load = Module._load;
  Module._load = function (name, ...rest) {
    if (name === 'react-native-svg') return { camelCase: text => text.replace(/-([a-z])/g, (_all, letter) => letter.toUpperCase()) };
    return load.call(this, name, ...rest);
  };
  let inlineStyles;
  try { ({ inlineStyles } = require(path.join(path.dirname(require.resolve('react-native-svg/package.json')), 'lib/commonjs/css/css.js'))); }
  finally { Module._load = load; }
  const node = (tag, props, children = []) => {
    const element = { tag, props, parent: null, children };
    for (const child of children) if (typeof child === 'object') child.parent = element;
    return element;
  };
  const plain = node('path', {}), chosen = node('path', { class: 'a' });
  const root = node('svg', {}, [node('style', {}, ['g > .a{fill:red;stroke-width:2}']), node('g', {}, [plain, chosen])]);
  inlineStyles(root);
  assert.deepEqual(chosen.style, { fill: 'red', strokeWidth: '2' });
  assert.equal(plain.style?.fill, undefined);
});
