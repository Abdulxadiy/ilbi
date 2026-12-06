import assert from 'node:assert/strict';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { launchBrowser } from './browser/chrome.mjs';

const artifacts = await mkdtemp(join(tmpdir(), 'ilbi-downloads-ui-'));
const legacyFeedDelay = Number(process.env.ILBI_DOWNLOAD_LEGACY_DELAY_MS ?? 150);
assert(Number.isFinite(legacyFeedDelay) && legacyFeedDelay >= 0 && legacyFeedDelay <= 2000);
let server, browser;
try {
  server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), cacheDir: 'node_modules/.vite-downloads-qa', logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
  browser = await launchBrowser({ width: 1280, height: 1000 });
  await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.downloadsQA={mode:sessionStorage.getItem('download-mode')||'published'};
    const originalFetch=window.fetch.bind(window);
    window.fetch=async(input,options)=>{
      const path=new URL(input,location.origin).pathname;
      if(path==='/downloads/releases.json'){
        if(downloadsQA.mode==='offline')throw new TypeError('Offline');
        if(downloadsQA.mode==='missing')return new Response('',{status:404});
        if(downloadsQA.mode==='html')return new Response('<!doctype html><title>ILBI</title>',{status:200,headers:{'Content-Type':'text/html'}});
        if(downloadsQA.mode==='garbled')return new Response('{"schema":',{status:200,headers:{'Content-Type':'application/json'}});
        if(downloadsQA.delay)await new Promise(resolve=>setTimeout(resolve,downloadsQA.delay));
        if(downloadsQA.mode==='legacy')await new Promise(resolve=>setTimeout(resolve,${legacyFeedDelay}));
        return new Response(JSON.stringify({schema:1,windows:{version:'1.2.0',url:'/downloads/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/ILBI-Setup-1.2.0-x64.exe',bytes:196124625,channel:'preview',sha256:'a'.repeat(64)},linux:downloadsQA.mode==='legacy'?null:{version:'1.2.0',url:'/downloads/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/ILBI-1.2.0-linux-x64.tar.gz',bytes:210000000,channel:'preview',sha256:'b'.repeat(64)},mobile:downloadsQA.mode==='legacy'?null:{android:{version:'1.0.0',buildNumber:'2',url:'/downloads/mobile/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/ILBI-1.0.0-android-2.apk',bytes:42000000,sha256:'c'.repeat(64),channel:'preview'},ios:downloadsQA.mode==='mobile'?{version:'1.0.0',buildNumber:'1',url:'https://apps.apple.com/uz/app/ilbi/id123456789',channel:'preview'}:null}}),{status:200,headers:{'Content-Type':'application/json'}});
      }
      if(sessionStorage.getItem('download-auth')==='true'){
        if(path==='/api/v1/auth/me/'){
          return new Response(JSON.stringify({id:1,username:'owner_test',role:'owner',first_name:'Do‘kon',last_name:'Egasi',terms_accepted:true,permissions:['*']}),{status:200,headers:{'Content-Type':'application/json'}});
        }
        if(path==='/api/v1/auth/token/refresh/'){
          const t='fixture.'+btoa(JSON.stringify({user_id:1,exp:Math.floor(Date.now()/1000)+7200,token_type:'access'}))+'.fixture';
          return new Response(JSON.stringify({access:t,refresh:t}),{status:200,headers:{'Content-Type':'application/json'}});
        }
        if(path.startsWith('/api/v1/support/'))return new Response(JSON.stringify({results:[],count:0,unread_total:0}),{status:200,headers:{'Content-Type':'application/json'}});
        if(path.includes('/notifications/'))return new Response(JSON.stringify({results:[],unread_count:0}),{status:200,headers:{'Content-Type':'application/json'}});
      }
      if(path.startsWith('/api/'))return new Response('{}',{status:401,headers:{'Content-Type':'application/json'}});
      return originalFetch(input,options);
    };
  ` });
  // True once the platform's card sits in the middle of the carousel (within 3 px).
  const centred = platform => `(() => { const track = document.querySelector(".downloads-carousel-track"), card = document.querySelector("article[data-platform=${platform}]"); if (!track || !card) return false; const t = track.getBoundingClientRect(), c = card.getBoundingClientRect(); return Math.abs((c.left + c.right) / 2 - (t.left + t.right) / 2) < 3; })()`;
  const wait = async expression => {
    for (let index = 0; index < 200; index++) {
      if (await browser.evaluate(expression)) return;
      await new Promise(resolve => setTimeout(resolve, 40));
    }
    throw Error('Timed out: ' + expression);
  };
  await browser.call('Page.navigate', { url: origin + '/' });
  await wait('Boolean(document.querySelector(".lp-nav a[href=\\\"/download\\\"]"))');
  await browser.evaluate('document.querySelector(".lp-nav a[href=\\\"/download\\\"]").click()');
  await wait('Boolean(document.querySelector("#panel-updates")) && !document.querySelector(".ilbi-loading")');
  await wait('document.querySelector(".updates-platform-link[data-platform=android]")?.textContent.includes("v1.0.0")');
  assert.equal(await browser.evaluate('document.querySelector("#tab-updates").getAttribute("aria-selected")'), 'true', 'Anonymous desktop entry defaults to updates');
  assert.equal(await browser.evaluate('document.querySelectorAll(".updates-platform-link").length'), 3);
  assert.deepEqual(await browser.evaluate('[...document.querySelectorAll(".updates-platform-link")].map(link => link.dataset.platform)'), ['windows', 'linux', 'android']);
  assert.equal(await browser.evaluate('/iPhone|iPad/.test(document.body.innerText)'), false, 'No iPhone/iPad package is offered');
  assert.equal(await browser.evaluate('[...document.querySelectorAll(".updates-platform-link svg.platform-icon")].length'), 3, 'Each shortcut shows its system mark');
  assert.equal(await browser.evaluate('document.body.innerText.includes("Barcha tizim yangilanishlari va xavfsizlik sozlamalari dolzarb")'), false, 'An unchecked state cannot claim every security update is current');
  await writeFile(join(artifacts, 'updates-default-desktop.png'), Buffer.from((await browser.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  await browser.resize(390, 844);
  assert.equal(await browser.evaluate('document.documentElement.scrollWidth<=innerWidth'), true);
  await browser.evaluate('window.downloadBeforeReload=true');
  await browser.call('Page.reload');
  await wait('!window.downloadBeforeReload && Boolean(document.querySelector("#panel-updates")) && !document.querySelector(".ilbi-loading")');
  assert.equal(await browser.evaluate('document.querySelector("#tab-updates").getAttribute("aria-selected")'), 'true', 'Anonymous phone reload also defaults to updates');
  await writeFile(join(artifacts, 'updates-default-phone.png'), Buffer.from((await browser.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  await browser.evaluate('document.querySelector(".updates-platform-link[data-platform=android]").click()');
  await wait('Boolean(document.querySelector("#panel-downloads"))');
  await wait('Boolean(document.querySelector(".downloads-button[href]"))');
  await wait('!document.querySelector(".ilbi-loading")');
  assert.equal(await browser.evaluate('location.pathname'), '/download');
  assert.equal(await browser.evaluate('document.querySelector(".downloads-button[href]").href'), origin + '/downloads/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/ILBI-Setup-1.2.0-x64.exe');
  assert.equal(await browser.evaluate('document.body.innerText.includes("Sinov nusxasi")'), false, 'Preview packages carry no "Sinov nusxasi" label');
  assert.equal(await browser.evaluate('document.querySelectorAll(".downloads-card button:disabled").length'), 0);
  assert.deepEqual(await browser.evaluate('[...document.querySelectorAll(".downloads-card")].map(card => card.dataset.platform)'), ['windows', 'linux', 'android']);
  assert.equal(await browser.evaluate('Boolean(document.querySelector("#download-ios, [data-platform=ios]"))'), false);
  assert.deepEqual(await browser.evaluate('[...document.querySelectorAll(".downloads-platform-icon")].map(icon => [icon.className, Boolean(icon.querySelector("svg.platform-icon")), Boolean(icon.querySelector("img"))])'), [['downloads-platform-icon is-windows', true, false], ['downloads-platform-icon is-linux', true, false], ['downloads-platform-icon is-android', true, false]], 'Cards show the Windows, Linux and Android marks instead of the ILBI logo');
  assert.equal(await browser.evaluate('document.querySelector("[data-platform=linux] a.downloads-button").href'), origin + '/downloads/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/ILBI-1.2.0-linux-x64.tar.gz');
  assert.equal(await browser.evaluate('document.querySelector("#download-android a.downloads-button").href'), origin + '/downloads/mobile/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/ILBI-1.0.0-android-2.apk');
  // The Android shortcut opens the carousel on the Android card, centred on the phone screen.
  await wait('document.querySelector(".downloads-slide.is-active .downloads-card")?.dataset.platform === "android"');
  await wait(centred('android'));
  assert.equal(await browser.evaluate('document.querySelector(".downloads-carousel-pill[aria-current=true]").dataset.platform'), 'android');
  assert.equal(await browser.evaluate('document.querySelector(".downloads-linux-install").textContent.includes("bash install.sh")'), true);
  assert.equal(await browser.evaluate('document.querySelector(".downloads-linux-install").lastElementChild.matches("a.downloads-linux-guide")'), true);
  assert.equal(await browser.evaluate('document.querySelector(".downloads-linux-guide").getAttribute("href")'), '/desktop-guide#7-linux-uchun-batafsil-qollanma');
  await browser.resize(1280, 1000);
  await browser.evaluate('window.scrollTo(0,0)');
  await writeFile(join(artifacts, 'downloads-desktop.png'), Buffer.from((await browser.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  assert.equal(await browser.evaluate('Boolean(document.querySelector(".downloads-checksum"))'), false);
  assert.equal(await browser.evaluate('document.body.innerText.includes("a".repeat(64)) || document.body.innerText.includes("b".repeat(64))'), false);
  await browser.resize(390, 844);
  await browser.evaluate('window.scrollTo(0,0)');
  assert.equal(await browser.evaluate('document.documentElement.scrollWidth<=innerWidth'), true);
  await writeFile(join(artifacts, 'downloads-mobile.png'), Buffer.from((await browser.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  // 'html' is a server that answers the manifest with the app's own page; 'garbled' is a cut-off manifest.
  for (const mode of ['missing', 'html', 'garbled', 'offline']) {
    await browser.evaluate(`sessionStorage.setItem('download-mode',${JSON.stringify(mode)});window.downloadBeforeReload=true`);
    await browser.call('Page.reload');
    await wait('!window.downloadBeforeReload&&Boolean(document.querySelector(".downloads-carousel"))');
    await wait(['missing', 'html'].includes(mode) ? 'document.querySelector(".downloads-card button")?.textContent.includes("hali ochilmagan")' : 'Boolean(document.querySelector(".downloads-notice button"))');
    assert.equal(await browser.evaluate('document.querySelectorAll(".downloads-button[href]").length'), 0);
    assert.equal(await browser.evaluate('Boolean(document.querySelector(".downloads-notice"))'), ['garbled', 'offline'].includes(mode));
    // The parser's own words ("Unexpected token '<' ... is not valid JSON") must never reach the page.
    assert.equal(await browser.evaluate('/Unexpected|JSON|doctype/i.test(document.body.innerText)'), false, mode);
    if (mode === 'garbled') assert.equal(await browser.evaluate('document.querySelector(".downloads-notice").innerText.includes("Yuklamalar ro‘yxatini o‘qib bo‘lmadi")'), true);
  }
  for (const [width, theme] of [[1280, 'light'], [1280, 'dark'], [390, 'light'], [390, 'dark']]) {
    await browser.resize(width, 900);
    await browser.evaluate(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`);
    const control = await browser.evaluate(`(() => {
      const button=document.querySelector('.downloads-notice .retry-button');
      const style=getComputedStyle(button), rect=button.getBoundingClientRect();
      return {height:rect.height,radius:parseFloat(style.borderRadius),fontMatches:style.fontFamily===getComputedStyle(document.body).fontFamily,overflow:document.documentElement.scrollWidth>innerWidth};
    })()`);
    assert(control.height >= 40); assert(control.radius >= 8); assert(control.fontMatches); assert.equal(control.overflow, false);
    await writeFile(join(artifacts, `downloads-retry-${theme}-${width}.png`), Buffer.from((await browser.call('Page.captureScreenshot', {format:'png'})).data, 'base64'));
  }
  await browser.evaluate('downloadsQA.mode="published";downloadsQA.delay=500;document.querySelector(".downloads-notice .retry-button").click()');
  await wait('document.querySelector(".downloads-notice .retry-button")?.disabled && document.querySelector(".downloads-notice .retry-button")?.getAttribute("aria-busy") === "true"');
  await wait('Boolean(document.querySelector(".downloads-button[href]"))');
  assert.deepEqual(browser.errors, []);
  await browser.evaluate('sessionStorage.setItem("download-mode","legacy");window.downloadBeforeReload=true');
  await browser.call('Page.reload');
  // Linux is disabled even while the feed is pending. Wait for the published
  // Windows link before asserting this Windows-only legacy feed is complete.
  await wait(`!window.downloadBeforeReload && Boolean(document.querySelector('a.downloads-button[href$=".exe"]')) && Boolean(document.querySelector('[data-platform=linux] button:disabled'))`);
  assert.equal(await browser.evaluate('document.querySelectorAll(".downloads-button[href]").length'), 1);

  await browser.evaluate('sessionStorage.setItem("download-mode","mobile");window.downloadBeforeReload=true');
  await browser.call('Page.reload');
  await wait('!window.downloadBeforeReload && Boolean(document.querySelector("[data-platform=android] a.downloads-button"))');
  assert.equal(await browser.evaluate('document.querySelector("[data-platform=android] a.downloads-button").getAttribute("href")'), origin + '/downloads/mobile/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/ILBI-1.0.0-android-2.apk');
  assert.equal(await browser.evaluate('document.querySelector("article[data-platform=android]").textContent.includes("Yig‘ilma 2")'), true);
  assert.equal(await browser.evaluate('document.documentElement.scrollWidth<=innerWidth'), true);
  // A feed that still lists an iPhone package does not bring the iPhone card back.
  assert.equal(await browser.evaluate('document.querySelectorAll(".downloads-button[href]").length'), 3);
  assert.equal(await browser.evaluate('Boolean(document.querySelector("a[href*=\\"apps.apple.com\\"], #download-ios"))'), false);

  await browser.call('Page.navigate', { url: origin + '/download#linux-install' });
  await wait('Boolean(document.querySelector("#panel-downloads")) && !document.querySelector(".ilbi-loading")');
  assert.equal(await browser.evaluate('document.querySelector("#tab-downloads").getAttribute("aria-selected")'), 'true', 'An existing direct installation-guide link still opens downloads');
  await browser.evaluate('document.querySelector("#tab-updates").click()');
  await wait('Boolean(document.querySelector("#panel-updates"))');
  assert.equal(await browser.evaluate('location.hash'), '');
  await browser.evaluate('document.querySelector(".updates-platform-link[data-platform=linux]").click()');
  await wait('Boolean(document.querySelector("#download-linux a.downloads-button"))');
  assert.equal(await browser.evaluate('location.hash'), '#download-linux');
  await wait('document.querySelector(".downloads-slide.is-active .downloads-card")?.dataset.platform === "linux"');

  // Carousel on a Windows computer: opens on Windows, arrows, keys and pills move it, the chosen card is centred.
  await browser.resize(1280, 1000);
  await browser.call('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36' });
  await browser.evaluate('window.downloadBeforeReload=true');
  await browser.call('Page.navigate', { url: origin + '/download?tab=downloads' });
  await wait('!window.downloadBeforeReload && Boolean(document.querySelector(".downloads-carousel a.downloads-button")) && !document.querySelector(".ilbi-loading")');
  await wait(centred('windows'));
  assert.equal(await browser.evaluate('document.querySelector(".downloads-carousel-arrow[aria-label=\\"Oldingi qurilma\\"]").disabled'), true);
  assert.equal(await browser.evaluate('getComputedStyle(document.querySelector(".downloads-slide:not(.is-active)")).opacity < 1'), true, 'Side cards are dimmed');
  await writeFile(join(artifacts, 'carousel-windows-desktop.png'), Buffer.from((await browser.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  await browser.evaluate('document.querySelector(".downloads-carousel-arrow[aria-label=\\"Keyingi qurilma\\"]").click()');
  await wait(centred('linux'));
  await wait('document.querySelector(".downloads-slide.is-active .downloads-card")?.dataset.platform === "linux"');
  await writeFile(join(artifacts, 'carousel-linux-desktop.png'), Buffer.from((await browser.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  await browser.evaluate('document.querySelector(".downloads-carousel").dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true}))');
  await wait(centred('android'));
  assert.equal(await browser.evaluate('document.querySelector(".downloads-carousel-arrow[aria-label=\\"Keyingi qurilma\\"]").disabled'), true);
  await browser.evaluate('document.querySelector(".downloads-carousel-pill[data-platform=windows]").click()');
  await wait(centred('windows'));
  // Tab focus on a side card's download link brings that card to the middle.
  // A background headless tab sends no focus events unless focus is emulated.
  await browser.call('Emulation.setFocusEmulationEnabled', { enabled: true });
  await browser.evaluate('document.querySelector("article[data-platform=linux] a.downloads-button").focus()');
  await wait(centred('linux'));
  for (const theme of ['light', 'dark']) {
    await browser.evaluate(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`);
    await new Promise(resolve => setTimeout(resolve, 500)); // let colour transitions finish before the picture
    await browser.evaluate('window.scrollTo(0, document.querySelector(".downloads-carousel").getBoundingClientRect().top + scrollY - 160)');
    await writeFile(join(artifacts, `carousel-${theme}-desktop.png`), Buffer.from((await browser.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  }
  // An Android phone opens on the Android card; side cards peek in at the edges and nothing overflows.
  await browser.resize(390, 844);
  await browser.call('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36' });
  await browser.evaluate('window.downloadBeforeReload=true');
  await browser.call('Page.reload');
  await wait('!window.downloadBeforeReload && Boolean(document.querySelector(".downloads-carousel a.downloads-button")) && !document.querySelector(".ilbi-loading")');
  await wait(centred('android'));
  assert.equal(await browser.evaluate('document.documentElement.scrollWidth<=innerWidth'), true);
  assert.equal(await browser.evaluate('(() => { const r = document.querySelector("article[data-platform=linux]").getBoundingClientRect(); return r.right > 0 && r.right < 60; })()'), true, 'The previous card peeks in at the left edge');
  for (const theme of ['light', 'dark']) {
    await browser.evaluate(`document.documentElement.dataset.theme=${JSON.stringify(theme)}`);
    await new Promise(resolve => setTimeout(resolve, 500)); // let colour transitions finish before the picture
    await browser.evaluate('window.scrollTo(0, document.querySelector(".downloads-carousel").getBoundingClientRect().top + scrollY - 120)');
    await writeFile(join(artifacts, `carousel-${theme}-phone.png`), Buffer.from((await browser.call('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  }
  await browser.evaluate('document.documentElement.dataset.theme="light"');
  await browser.call('Emulation.setUserAgentOverride', { userAgent: '' });
  await browser.resize(1280, 1000);

  // Authenticated in-app scenario: tabs navigation, check for updates, and tab switching
  await browser.evaluate(`
    const makeJwt = kind => 'fixture.' + btoa(JSON.stringify({ user_id: 1, exp: Math.floor(Date.now() / 1000) + 7200, token_type: kind })) + '.fixture';
    const access = makeJwt('access');
    const refresh = makeJwt('refresh');
    localStorage.setItem('ilbi_access_token', access);
    localStorage.setItem('ilbi_refresh_token', refresh);
    localStorage.setItem('ilbi_user', JSON.stringify({ id: 1, username: 'owner_test', role: 'owner', first_name: 'Do‘kon', last_name: 'Egasi', terms_accepted: true, permissions: ['*'] }));
    sessionStorage.setItem('download-auth', 'true');
    sessionStorage.setItem('download-mode', 'published');
    window.downloadBeforeReload = true;
  `);
  await browser.call('Page.navigate', { url: origin + '/download' });
  await wait('!window.downloadBeforeReload && Boolean(document.querySelector(".downloads-tabs-nav"))');
  assert.equal(await browser.evaluate('Boolean(document.querySelector("#tab-updates.active"))'), true);
  assert.equal(await browser.evaluate('Boolean(document.querySelector("#panel-updates"))'), true);
  assert.equal(await browser.evaluate('Boolean(document.querySelector(".updates-check-btn"))'), true);
  assert.equal(await browser.evaluate('Boolean(document.querySelector(".updates-switch-btn"))'), true);

  // Switch to downloads tab via switch banner button
  await browser.evaluate('document.querySelector(".updates-switch-btn").click()');
  await wait('Boolean(document.querySelector("#panel-downloads"))');
  assert.equal(await browser.evaluate('Boolean(document.querySelector("#tab-downloads.active"))'), true);
  assert.equal(await browser.evaluate('Boolean(document.querySelector(".downloads-carousel"))'), true);

  // Switch back to updates tab via top tab pill
  await browser.evaluate('document.querySelector("#tab-updates").click()');
  await wait('Boolean(document.querySelector("#panel-updates"))');
  assert.equal(await browser.evaluate('Boolean(document.querySelector("#tab-updates.active"))'), true);

  // Trigger update check
  await browser.evaluate('document.querySelector(".updates-check-btn").click()');
  await wait('document.querySelector(".updates-status-title")?.textContent === "Rasmiy yuklamalar tekshirildi"');
  assert.equal(await browser.evaluate('document.body.innerText.includes("Siz ILBI ning eng so‘nggi talqinidan foydalanmoqdasiz")'), false, 'The browser cannot attest an installed native package version');

  console.log(JSON.stringify({ passed: true, scenarios: ['landing download link', 'anonymous desktop and phone default to updates', 'three platform shortcuts with system marks and anchor navigation', 'no iPhone/iPad card even when the feed lists one', 'no preview label', 'carousel: opens on the visitor system or linked card, arrows, keys, pills and focus centre a card, light/dark desktop and Android phone', 'versioned Windows and Linux links', 'Linux installation guide and legacy direct link', 'published Android APK and mobile build', 'missing release', 'offline and retry', 'retry controls in light/dark desktop/mobile themes', 'disabled retry during request', 'older feed without Linux', 'authenticated browser catalogue check without claiming installed-native currency', 'authenticated tab switching'], artifacts }));

} catch (error) {
  console.error('Browser errors:', browser?.errors);
  if (browser) console.error(await browser.evaluate('({body:document.body.innerText.slice(0,1500),url:location.href})'));
  throw error;
} finally { await browser?.close(); await server?.close(); }
