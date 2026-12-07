import assert from 'node:assert/strict';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { launchBrowser } from './browser/chrome.mjs';
import { installAuthFixture } from './browser/authFixture.js';

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let server;
const browsers = [];
try {
  server = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], logLevel: 'error', server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const base = `http://127.0.0.1:${server.httpServer.address().port}`;
  async function wait(browser, expression) {
    for (let i = 0; i < 200; i++) {
      try { if (await browser.evaluate(expression)) return; }
      catch (error) {
        if (!/Inspected target navigated or closed|Execution context was destroyed|Cannot find (?:default execution context|context with specified id)/.test(error.message)) throw error;
      }
      await delay(40);
    }
    throw Error('Timeout: ' + expression + '\n' + browser.errors.join('\n'));
  }
  async function open(path, options = {}) {
    const browser = await launchBrowser({ width: 1280, height: 900, reducedMotion: true });
    browsers.push(browser);
    await browser.call('Network.setBlockedURLs', { urls: ['*fonts.googleapis.com*', '*fonts.gstatic.com*'] });
    await browser.call('Page.addScriptToEvaluateOnNewDocument', { source: `(${installAuthFixture.toString()})(${JSON.stringify(options)})` });
    await browser.call('Page.navigate', { url: base + path });
    await wait(browser, 'document.querySelector("#root")?.children.length > 0');
    return browser;
  }
  async function release(browser) {
    assert.deepEqual(browser.errors.filter(error => !error.includes('ERR_BLOCKED_BY_CLIENT')), []);
    await browser.close(); browsers.splice(browsers.indexOf(browser), 1);
  }
  const clickText = (browser, text) => browser.evaluate(`(() => {
    const button = [...document.querySelectorAll('button,a,[role=button]')].find(node => node.textContent.trim() === ${JSON.stringify(text)});
    if (!button) throw Error('Missing button: ' + ${JSON.stringify(text)});
    button.click();
  })()`);
  // The confirmation on top: other dialogs of the page may hold a button with the same words.
  const clickInDialog = (browser, text) => browser.evaluate(`(() => {
    const button = [...document.querySelectorAll('dialog.confirm-dialog-native[open] button')].find(node => node.textContent.trim() === ${JSON.stringify(text)});
    if (!button) throw Error('Missing dialog button: ' + ${JSON.stringify(text)});
    button.click();
  })()`);
  async function openWidget(browser) {
    await wait(browser, 'Boolean(document.querySelector(".support-launcher"))');
    await browser.evaluate('window.dispatchEvent(new Event("open-support-widget"))');
    await wait(browser, 'Boolean(document.querySelector(".support-widget-window"))');
  }
  async function fill(browser, selector, value) {
    await browser.evaluate(`(() => {
      const input = document.querySelector(${JSON.stringify(selector)});
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(value)});
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
  }
  // Nothing of a sign-in: neither an old build's stored tokens, nor the mark, nor the server's cookie.
  const signedOutState = '!localStorage.getItem("ilbi_access_token") && !sessionStorage.getItem("ilbi_access_token") && !localStorage.getItem("inventra_access_token") && !localStorage.getItem("ilbi_session_mark") && !authQA.cookie';
  // No token where a script of the page could read it (the fixture's tokens start with "fixture.").
  const tokenInReach = 'JSON.stringify({...localStorage,...sessionStorage}).includes("fixture.") || document.cookie.includes("fixture.")';
  async function signIn(browser) {
    await wait(browser, 'Boolean(document.querySelector("#username")) && !document.querySelector(".ilbi-intro[open]")');
    await fill(browser, '#username', 'session_test');
    await fill(browser, '#password', 'synthetic-password');
    await browser.evaluate('document.querySelector("#username").closest("form").requestSubmit()');
    await wait(browser, 'Boolean(document.querySelector("#otp-code"))');
    assert.equal(await browser.evaluate(signedOutState), true, 'Password step alone must not grant access');
    if (await browser.evaluate('Boolean(window.ilbiDesktop)')) assert.equal(await browser.evaluate('authQA.credentialSaves'), 0, 'Do not remember credentials before successful OTP verification');
    await fill(browser, '#otp-code', '123456');
    // The sixth digit now starts verification without another submit click.
    await wait(browser, 'Boolean(document.querySelector(".sidebar"))');
  }

  // A shop account: the help button is not shown to the administrator, who answers from the queue.
  const logout = await open('/profile', { guestHistory: true, role: 'owner' });
  await wait(logout, 'Boolean(document.querySelector(".sidebar"))');
  // A new tab of a signed-in browser: one renewal through the cookie, then the private requests.
  assert.equal(await logout.evaluate('authQA.renewals'), 1);
  assert.equal(await logout.evaluate('authQA.requests.filter(item => item.path === "/api/v1/auth/token/refresh/").every(item => item.web && !item.authorized)'), true);
  assert.equal(await logout.evaluate('authQA.requests.find(item => item.path === "/api/v1/auth/me/").authorized'), true);
  assert.equal(await logout.evaluate(tokenInReach), false, 'A signed-in browser keeps no token in storage or in a readable cookie');
  assert.equal(await logout.evaluate('JSON.parse(localStorage.getItem("ilbi_session_mark")).id'), 'fixture-sign-in');
  await openWidget(logout);
  await wait(logout, 'document.body.innerText.includes("PRIVATE_HISTORY_SENTINEL")');
  await logout.evaluate('document.querySelector("button[aria-label=Chiqish]").click()');
  await wait(logout, 'Boolean(document.querySelector("dialog[open]"))');
  await clickText(logout, 'Chiqish');
  await wait(logout, 'location.pathname === "/login"');
  await delay(250);
  assert.equal(await logout.evaluate('document.body.innerText.includes("PRIVATE_HISTORY_SENTINEL")'), false, 'Logout must remove private chat history immediately');
  assert.equal(await logout.evaluate(signedOutState), true);
  assert.equal(await logout.evaluate('authQA.endedSessions.length === 1 && authQA.endedSessions[0] === authQA.tokens.refresh'), true, 'Logout must end the sign-in on the server too');
  assert.equal(await logout.evaluate('authQA.requests.filter(item => item.path === "/api/v1/auth/logout/").every(item => item.web && !item.authorized)'), true);
  console.log('PASS a signed-in tab renews through the cookie only; logout clears private chat, the mark and the cookie, and ends the server session once');
  await release(logout);

  const offline = await open('/support', { profileFailure: true });
  await delay(1000);
  assert.equal(await offline.evaluate('Boolean(document.querySelector(".sidebar"))'), false, 'A cached profile without server validation must not open the private layout');
  assert.equal(await offline.evaluate('authQA.requests.some(r => r.path.includes("/support/inbox/"))'), false, 'Unverified sessions must not request private chats');
  console.log('PASS unverified/offline sessions do not expose private screens');
  await offline.evaluate('authQA.profileFailure = false');
  await clickText(offline, 'Qayta tekshirish');
  await wait(offline, 'Boolean(document.querySelector(".sidebar"))');
  console.log('PASS a failed session check can be retried without losing the saved session');
  await release(offline);

  const savedLogin = await open('/login', { guestHistory: true });
  await wait(savedLogin, 'Boolean(document.querySelector("#username"))');
  await openWidget(savedLogin);
  assert.equal(await savedLogin.evaluate(signedOutState), true);
  assert.equal(await savedLogin.evaluate('authQA.endedSessions.length'), 1, 'Opening the login page ends the sign-in on the server');
  assert.equal(await savedLogin.evaluate('authQA.requests.some(r => r.authorized)'), false, 'Login must not send the old session to private APIs');
  assert.equal(await savedLogin.evaluate('document.body.innerText.includes("PRIVATE_HISTORY_SENTINEL") || document.body.innerText.includes("GUEST_HISTORY_SENTINEL")'), false);
  await savedLogin.evaluate(`document.querySelector('button[title="To‘liq sahifada ochish"]').click()`);
  await wait(savedLogin, 'location.pathname === "/support"');
  assert.equal(await savedLogin.evaluate('Boolean(document.querySelector(".sidebar"))'), false);
  console.log('PASS login clears old authentication and old chat capability; expand stays public');
  await release(savedLogin);

  const guest = await open('/login', { saved: false });
  await wait(guest, 'Boolean(document.querySelector("#username"))');
  await openWidget(guest);
  await guest.evaluate(`document.querySelector('button[title="To‘liq sahifada ochish"]').click()`);
  await wait(guest, 'location.pathname === "/support"');
  assert.equal(await guest.evaluate('Boolean(document.querySelector(".sidebar"))'), false);
  console.log('PASS expanding a guest chat never opens the private layout');
  await release(guest);

  const loginFlow = await open('/login', { saved: false });
  await wait(loginFlow, 'Boolean(document.querySelector("#password"))');
  // An empty password field must not look filled in ("••••••••" read as a saved password).
  assert.equal(await loginFlow.evaluate('document.querySelector("#password").placeholder'), 'Parolingizni kiriting');
  assert.equal(await loginFlow.evaluate('document.querySelector("[data-session-policy]")?.innerText.includes("brauzer yopilganda")'), true, 'The login page says when a browser is signed out');
  await signIn(loginFlow);
  assert.equal(await loginFlow.evaluate(tokenInReach), false, 'Signing in leaves no token in storage or in a readable cookie');
  assert.equal(await loginFlow.evaluate('Boolean(authQA.cookie) && Boolean(JSON.parse(localStorage.getItem("ilbi_session_mark")).id)'), true);
  assert.equal(await loginFlow.evaluate('authQA.requests.filter(item => item.path.startsWith("/api/v1/auth/admin-login")).every(item => item.web)'), true, 'The browser asks for a cookie sign-in');
  console.log('PASS normal login requires the OTP step before authenticated navigation, and keeps no token within the page\'s reach');

  const remembered = await open('/login', { saved:false, desktop:true });
  assert.equal(await remembered.evaluate('Boolean(document.querySelector("[data-session-policy]"))'), false, 'The desktop app has its own lock and says nothing about browsers');
  await signIn(remembered);
  assert.equal(await remembered.evaluate('authQA.credentialSaves'),1);
  assert.equal(await remembered.evaluate('JSON.stringify({...localStorage,...sessionStorage}).includes("synthetic-password")'),false);
  await remembered.evaluate('window.dispatchEvent(new Event("auth:logout"))');
  await wait(remembered, 'location.pathname==="/login" && document.querySelector("#username")?.value==="session_test" && document.querySelector("#password")?.value==="synthetic-password"');
  // A saved password is never shown: no reveal button while it fills the field, and any edit starts a new one.
  assert.equal(await remembered.evaluate('document.querySelector("#password").type'), 'password');
  assert.equal(await remembered.evaluate('Boolean(document.querySelector("button[aria-controls=password]"))'), false, 'A saved password cannot be revealed');
  await fill(remembered, '#password', 'synthetic-passwor');
  await wait(remembered, 'document.querySelector("#password").value===""');
  assert.equal(await remembered.evaluate('Boolean(document.querySelector("button[aria-controls=password]"))'), true, 'A typed password can be revealed');
  await fill(remembered, '#password', 'typed');
  await remembered.evaluate('document.querySelector("button[aria-controls=password]").click()');
  await wait(remembered, 'document.querySelector("#password").type==="text"');
  // Open the sign-in page again so the saved login fills it once more.
  const refill = async () => {
    await remembered.evaluate('history.pushState({}, "", "/support"); dispatchEvent(new PopStateEvent("popstate"))');
    await wait(remembered, 'location.pathname==="/support"');
    await remembered.evaluate('history.pushState({}, "", "/login"); dispatchEvent(new PopStateEvent("popstate"))');
    await wait(remembered, 'document.querySelector("#username")?.value==="session_test" && document.querySelector("#password")?.value==="synthetic-password"');
  };
  await refill();
  await fill(remembered, '#password', 'synthetic-password!');
  await wait(remembered, 'document.querySelector("#password").value==="!"');
  await refill();
  await fill(remembered, '#username', 'another_login');
  await wait(remembered, 'document.querySelector("#password").value===""');
  console.log('PASS a saved password is never revealed; editing it or the login clears it');
  await remembered.evaluate('document.querySelector("#remember-me").click()');
  await wait(remembered,'window.ilbiDesktop.getSavedLogin("online").then(value=>value===null)');
  assert.equal(await remembered.evaluate('localStorage.getItem("ilbi_remember_me")'), 'false');
  console.log('PASS verified login remembers both fields; opt-out deletes native saved credentials without plaintext browser storage');
  await release(remembered);

  const daily = await open('/login', {saved:false,desktop:true,dailyMfa:true});
  await wait(daily,'Boolean(document.querySelector("#username"))&&!document.querySelector(".ilbi-intro[open]")');
  await fill(daily,'#username','session_test');await fill(daily,'#password','synthetic-password');
  await daily.evaluate('document.querySelector("#login-form").requestSubmit()');
  await wait(daily,'Boolean(document.querySelector(".sidebar"))');
  assert.equal(await daily.evaluate('authQA.requests.some(row=>/send-otp|verify-otp/.test(row.path))'),false);
  await daily.evaluate('authQA.idle=true;window.dispatchEvent(new Event("auth:logout"))');
  await wait(daily,'location.pathname==="/login"&&document.querySelector("#username")?.value==="session_test"&&document.body.innerText.includes("Saqlangan parolingiz o‘chirilmagan")');
  assert.equal(await daily.evaluate('document.querySelector("#password").value'), '');
  await fill(daily,'#password','synthetic-password');
  await daily.evaluate('document.querySelector("#login-form").requestSubmit()');
  await wait(daily,'Boolean(document.querySelector(".sidebar"))');
  assert.equal(await daily.evaluate('authQA.requests.some(row=>/send-otp|verify-otp/.test(row.path))'),false);
  await daily.evaluate('authQA.dailyMfa=false;window.dispatchEvent(new Event("auth:logout"))');
  await wait(daily,'location.pathname==="/login"&&Boolean(document.querySelector("#password"))');
  await fill(daily,'#password','synthetic-password');
  await daily.evaluate('document.querySelector("#login-form").requestSubmit()');
  await wait(daily,'Boolean(document.querySelector("#otp-code"))');
  assert.equal(await daily.evaluate('Boolean(localStorage.getItem("ilbi_access_token")||sessionStorage.getItem("ilbi_access_token"))'),false);
  console.log('PASS daily desktop password login skips repeated OTP; idle requires typing; expired second factor returns to OTP');
  await release(daily);

  const draft = await open('/pos', { role: 'owner' });
  await wait(draft, 'Boolean(document.querySelector(".glass-card.interactive"))');
  await draft.evaluate('document.querySelector(".glass-card.interactive").click()');
  await wait(draft, 'JSON.parse(localStorage.getItem("ilbi_account_draft:41:7:pos_cart") || "[]").length === 1');
  await clickText(draft, 'To‘lovga O‘tish');
  await wait(draft, 'Boolean(document.querySelector("dialog[open] form"))');
  await draft.evaluate(`(() => {
    const inputs = [...document.querySelectorAll('dialog[open] input')];
    const input = inputs.find(e => e.value.replaceAll(/[^0-9]/g, '') === '10000');
    if (!input) throw Error('Payment amount input not found');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '12000');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await wait(draft, 'JSON.parse(localStorage.getItem("ilbi_account_draft:41:7:checkout_paid_uzs") || "null") === "12000"');
  await draft.evaluate('window.dispatchEvent(new Event("auth:logout"))');
  await wait(draft, 'location.pathname === "/login"');
  assert.equal(await draft.evaluate('document.body.innerText.includes("Qoralama mahsuloti")'), false);
  assert.equal(await draft.evaluate('JSON.parse(localStorage.getItem("ilbi_account_draft:41:7:pos_cart")).length'), 1);
  // Authenticate through the real form, then revisit POS without making a sale.
  await signIn(draft);
  await draft.evaluate(`document.querySelector('.sidebar a[href="/pos"]').click()`);
  await wait(draft, 'Boolean(document.querySelector(".glass-card.interactive"))');
  await clickText(draft, 'To‘lovga O‘tish');
  await wait(draft, 'Boolean(document.querySelector("dialog[open] form"))');
  assert.equal(await draft.evaluate(`[...document.querySelectorAll('dialog[open] input')].some(e => e.value.replaceAll(/[^0-9]/g, '') === '12000')`), true);
  assert.equal(await draft.evaluate('authQA.requests.some(r => r.method === "POST" && r.path === "/api/v1/sales/")'), false, 'Restoring a draft must not submit a sale');
  console.log('PASS actual POS cart and payment input survive logout/2FA with no automatic sale');

  await draft.evaluate(`document.querySelector('dialog[open]').dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true }))`);
  await wait(draft, '!document.querySelector("dialog[open]")');
  await clickText(draft, 'Birinchi do‘kon');
  await wait(draft, 'Boolean(document.querySelector("[role=listbox]"))');
  await draft.evaluate(`(() => {
    const option = [...document.querySelectorAll('[role=option]')].find(e => e.textContent.includes('Ikkinchi do‘kon'));
    if (!option) throw Error('Second tenant not found');
    option.click();
  })()`);
  await wait(draft, 'localStorage.getItem("ilbi_active_tenant:41") === "8"');
  assert.equal(await draft.evaluate('JSON.parse(localStorage.getItem("ilbi_account_draft:41:7:pos_cart")).length'), 1);
  await clickText(draft, 'Ikkinchi do‘kon');
  await draft.evaluate(`([...document.querySelectorAll('[role=option]')].find(e => e.textContent.includes('Birinchi do‘kon'))).click()`);
  await wait(draft, 'localStorage.getItem("ilbi_active_tenant:41") === "7"');
  await clickText(draft, 'To‘lovga O‘tish');
  await wait(draft, 'Boolean(document.querySelector("dialog[open] form"))');
  console.log('PASS switching shops preserves each shop cart');

  await draft.evaluate(`document.querySelector('dialog[open]').dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true }))`);
  await draft.evaluate(`document.querySelector('.sidebar a[href="/catalog"]').click()`);
  await wait(draft, '[...document.querySelectorAll("button")].some(e => e.textContent.includes("Yangi Tovar"))');
  await clickText(draft, 'Yangi Tovar');
  await wait(draft, 'Boolean(document.querySelector("dialog[open] input[type=file]"))');
  await fill(draft, 'dialog[open] input', 'QORALAMA_MAHSULOTI');
  await draft.evaluate(`(() => {
    const data = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='), c => c.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([data], 'draft-image.png', { type: 'image/png' }));
    const input = document.querySelector('dialog[open] input[type=file]');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await wait(draft, `(async () => {
    const { draftFile } = await import('/src/utils/draftFiles.js');
    return (await draftFile('ilbi_account_draft:41:7:draft_product_image'))?.name === 'draft-image.png';
  })()`);
  await draft.evaluate('window.dispatchEvent(new Event("auth:logout"))');
  await wait(draft, 'location.pathname === "/login"');
  assert.equal(await draft.evaluate('document.body.innerText.includes("QORALAMA_MAHSULOTI") || document.body.innerText.includes("draft-image.png")'), false);
  await signIn(draft);
  await draft.evaluate(`document.querySelector('.sidebar a[href="/catalog"]').click()`);
  await wait(draft, '[...document.querySelectorAll("button")].some(e => e.textContent.includes("Yangi Tovar"))');
  await clickText(draft, 'Yangi Tovar');
  await wait(draft, 'document.querySelector("dialog[open] input")?.value === "QORALAMA_MAHSULOTI" && document.body.innerText.includes("draft-image.png")');
  console.log('PASS actual product form and attached image survive logout and authenticated restoration');

  await draft.evaluate(`(() => {
    window.dispatchEvent(new Event('auth:logout'));
    authQA.user = { ...authQA.user, id: 42, username: 'second_account' };
    const token = kind => 'fixture.' + btoa(JSON.stringify({ user_id: 42, exp: Date.now() / 1000 + 3600, token_type: kind })) + '.fixture';
    authQA.tokens = { access: token('access'), refresh: token('refresh') };
    localStorage.setItem('ilbi_active_tenant:42', '7');
  })()`);
  await wait(draft, 'location.pathname === "/login"');
  await signIn(draft);
  await draft.evaluate(`document.querySelector('.sidebar a[href="/pos"]').click()`);
  await wait(draft, 'Boolean(document.querySelector(".glass-card.interactive"))');
  assert.equal(await draft.evaluate(`([...document.querySelectorAll('button')].find(e => e.textContent.includes('To‘lovga O‘tish'))).disabled`), true, 'A second account in the same shop must receive an empty cart');
  await draft.evaluate(`document.querySelector('.sidebar a[href="/catalog"]').click()`);
  await wait(draft, '[...document.querySelectorAll("button")].some(e => e.textContent.includes("Yangi Tovar"))');
  await clickText(draft, 'Yangi Tovar');
  await wait(draft, 'Boolean(document.querySelector("dialog[open] input[type=file]"))');
  assert.equal(await draft.evaluate('document.querySelector("dialog[open] input").value'), '');
  assert.equal(await draft.evaluate('document.body.innerText.includes("draft-image.png")'), false);
  console.log('PASS another authenticated account in the same shop sees neither cart nor product/image drafts');

  // Cross-tab storage events must also revoke the already-rendered private UI.
  await loginFlow.evaluate(`(() => {
    localStorage.removeItem('ilbi_session_mark');
    window.dispatchEvent(new StorageEvent('storage', { key: 'ilbi_session_mark', newValue: null }));
  })()`);
  await wait(loginFlow, 'location.pathname === "/login"');
  assert.equal(await loginFlow.evaluate('Boolean(document.querySelector(".sidebar"))'), false);
  console.log('PASS logout in another tab hides private screens');

  // A browser that still holds an older build's tokens gives them up: they are ended on the server too.
  const legacy = await open('/dashboard', { saved: false, legacy: true });
  await wait(legacy, 'location.pathname === "/login" && Boolean(document.querySelector("#username"))');
  assert.equal(await legacy.evaluate(signedOutState + ' && !localStorage.getItem("ilbi_refresh_token") && !localStorage.getItem("ilbi_user")'), true);
  assert.equal(await legacy.evaluate('authQA.endedSessions.length === 1 && authQA.endedSessions[0] === authQA.tokens.refresh'), true, 'The stored refresh token is ended on the server');
  assert.equal(await legacy.evaluate('authQA.requests.some(item => item.authorized)'), false, 'A stored token is never used again');
  console.log('PASS tokens stored by an older build are ended on the server and removed; the person signs in once more');
  await release(legacy);

  // The browser was closed and opened again: the mark is still in storage, the cookie is gone.
  const reopened = await open('/profile', { saved: false });
  await reopened.evaluate(`localStorage.setItem('ilbi_session_mark', JSON.stringify({ id: 'left-behind', exp: Math.floor(Date.now() / 1000) + 3600, idle: 7200 }))`);
  await reopened.call('Page.navigate', { url: base + '/profile' });
  await wait(reopened, 'location.pathname === "/login" && Boolean(document.querySelector("#username"))');
  assert.equal(await reopened.evaluate(signedOutState), true);
  assert.equal(await reopened.evaluate('Boolean(document.querySelector(".sidebar")) || authQA.requests.some(item => item.authorized)'), false);
  assert.equal(await reopened.evaluate('Boolean(document.querySelector("[data-signed-out-notice]"))'), false, 'Closing the browser is not idling');
  console.log('PASS a reopened browser without the cookie is signed out, mark or no mark');
  await release(reopened);

  // The server ended the sign-in for idling (a closed laptop lid): the renewal says so, and so does the login page.
  const idleOut = await open('/profile', { idleOut: true });
  await wait(idleOut, 'location.pathname === "/login" && document.querySelector("[data-signed-out-notice]")?.innerText.includes("Uzoq vaqt harakat bo‘lmagani uchun")');
  assert.equal(await idleOut.evaluate(signedOutState), true);
  assert.equal(await idleOut.evaluate('Boolean(document.querySelector(".sidebar")) || authQA.requests.some(item => item.authorized)'), false);
  console.log('PASS a sign-in the server ended for idling opens the login page with the reason');
  await release(idleOut);

  // An open tab left alone: a warning with a countdown, then sign-out. Any work resets the clock.
  const idle = await open('/profile', { idleSeconds: 6 });
  const warned = 'document.querySelector("dialog[open]")?.innerText.includes("Sessiya yopilmoqda")';
  await wait(idle, 'Boolean(document.querySelector(".sidebar"))');
  await wait(idle, warned);
  assert.equal(await idle.evaluate('/\\d soniyadan keyin/.test(document.querySelector("dialog[open]").innerText)'), true);
  await clickText(idle, 'Ishni davom ettirish');
  await wait(idle, '!document.querySelector("dialog[open]")');
  await wait(idle, warned);
  // A real key press (Escape closes the warning) is work as well, and never signs out.
  await idle.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await idle.call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await wait(idle, '!document.querySelector("dialog[open]")');
  assert.equal(await idle.evaluate('location.pathname === "/profile" && authQA.endedSessions.length === 0 && Boolean(authQA.cookie)'), true);
  await wait(idle, warned);
  await wait(idle, 'location.pathname === "/login" && document.querySelector("[data-signed-out-notice]")?.innerText.includes("Uzoq vaqt harakat bo‘lmagani uchun")');
  assert.equal(await idle.evaluate(signedOutState), true);
  assert.equal(await idle.evaluate('authQA.endedSessions.length'), 1, 'Idling ends the sign-in on the server');
  console.log('PASS an idle tab warns with a countdown, stays signed in on "continue" or a key press, then signs out and says why');
  await release(idle);

  // "Faol kirishlar" on the profile page: every device of the account, and a way to sign another one out.
  const devices = await open('/profile');
  await wait(devices, 'document.querySelectorAll("[data-my-sessions] .session-row").length === 3');
  assert.equal(await devices.evaluate('document.querySelector("[data-my-sessions] .session-row.is-current").innerText.includes("Shu qurilma")'), true);
  assert.equal(await devices.evaluate('Boolean(document.querySelector("[data-my-sessions] .session-row.is-current button"))'), false, 'This device is signed out with the ordinary sign-out button');
  assert.equal(await devices.evaluate('document.querySelector("[data-my-sessions]").innerText.includes("120 daqiqa")'), true);
  await devices.evaluate('document.querySelector("[data-my-sessions] [data-session=\\"2\\"] button").click()');
  await wait(devices, 'document.querySelector("dialog[open]")?.innerText.includes("ILBI mobil ilova (Android)")');
  await clickInDialog(devices, 'Bekor qilish');
  await wait(devices, '!document.querySelector("dialog.confirm-dialog-native[open]")');
  assert.equal(await devices.evaluate('authQA.requests.some(item => item.method === "POST" && item.path.includes("/auth/sessions/"))'), false, 'Nothing is ended without the confirmation');
  await devices.evaluate('document.querySelector("[data-my-sessions] [data-session=\\"2\\"] button").click()');
  await wait(devices, 'Boolean(document.querySelector("dialog.confirm-dialog-native[open]"))');
  await clickInDialog(devices, 'Chiqarish');
  await wait(devices, 'document.querySelectorAll("[data-my-sessions] ul[aria-label=\\"Faol kirishlar\\"] .session-row").length === 2 && document.querySelector("[data-my-sessions] .session-history")?.innerText.includes("1 ta")');
  assert.equal(await devices.evaluate('authQA.requests.filter(item => item.path === "/api/v1/auth/sessions/2/end/").every(item => item.method === "POST" && item.authorized && item.web)'), true);
  await devices.evaluate('document.querySelector("[data-end-others]").click()');
  await wait(devices, 'Boolean(document.querySelector("dialog.confirm-dialog-native[open]"))');
  await clickInDialog(devices, 'Hammasidan chiqish');
  await wait(devices, 'document.querySelectorAll("[data-my-sessions] ul[aria-label=\\"Faol kirishlar\\"] .session-row").length === 1 && !document.querySelector("[data-end-others]")');
  assert.equal(await devices.evaluate('location.pathname === "/profile" && Boolean(document.querySelector(".sidebar"))'), true, 'This device stays signed in');
  if (process.env.ILBI_AUTH_QA_DIR) {
    await devices.evaluate('document.querySelector("[data-my-sessions]").scrollIntoView({ block: "center" })');
    await delay(300);
    const { data } = await devices.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    await (await import('node:fs/promises')).writeFile(process.env.ILBI_AUTH_QA_DIR + '/my-sessions.png', Buffer.from(data, 'base64'));
  }
  console.log('PASS the profile lists the account\'s devices; one other device or all others are signed out after a confirmation, this one stays');
  await release(devices);

  const desktopProfile = await open('/profile', { desktop: true });
  await wait(desktopProfile, 'Boolean(document.querySelector(".sidebar")) && document.body.innerText.includes("Xavfsizlik va parol boshqaruvi")');
  assert.equal(await desktopProfile.evaluate('Boolean(document.querySelector("[data-my-sessions]")) || authQA.requests.some(item => item.path.startsWith("/api/v1/auth/sessions/"))'), false, 'The desktop app keeps its own lock and register list');
  console.log('PASS the desktop app shows no browser sign-in list');
  await release(desktopProfile);

  // Changing the password with the old one needs the Telegram code as well (audit SEC-09).
  const change = await open('/login', { saved: false });
  await wait(change, 'Boolean(document.querySelector("#username")) && !document.querySelector(".ilbi-intro[open]")');
  await fill(change, '#username', 'session_test');
  await clickText(change, 'Unutdingizmi?');
  // The form answers every login alike: no word on whether the account or a mailbox exists.
  // The answer is rendered a moment before its dialog is opened, so wait for the open dialog itself.
  await wait(change, 'document.querySelector("dialog[open] [data-reset-answer]")?.innerText.includes("Agar bu login bo‘yicha hisobga email biriktirilgan bo‘lsa")');
  assert.equal(await change.evaluate('document.querySelector("[data-reset-answer]").closest("dialog").innerText.includes("@")'), false, 'No part of a mailbox address is shown');
  await clickText(change, 'Eski parol bilan yangilash →');
  await wait(change, 'Boolean(document.querySelector("[data-api-field=old_password]"))');
  assert.equal(await change.evaluate('Boolean(document.querySelector("#change-password-code"))'), false, 'The code is asked for only after the password was accepted');
  const submitChange = () => change.evaluate('document.querySelector("[data-api-field=old_password]").closest("form").requestSubmit()');
  await fill(change, '[data-api-field=old_password]', 'synthetic-old-password');
  await fill(change, '[data-api-field=new_password]', 'synthetic-new-password');
  await fill(change, '[data-api-field=confirm_password]', 'synthetic-new-password');
  await submitChange();
  await wait(change, 'Boolean(document.querySelector("#change-password-code"))');
  assert.equal(await change.evaluate('authQA.passwordChanges.length === 1 && !("verification_code" in authQA.passwordChanges[0])'), true);
  assert.equal(await change.evaluate('document.body.innerText.includes("+998 ** *** ** 41")'), true, 'The form says where the code went');
  assert.equal(await change.evaluate('document.activeElement?.id'), 'change-password-code');
  await submitChange();
  assert.equal(await change.evaluate('authQA.passwordChanges.length'), 1, 'An empty code is not sent');
  await fill(change, '#change-password-code', '000000');
  await submitChange();
  await wait(change, 'authQA.passwordChanges.length === 2');
  await wait(change, 'document.body.innerText.includes("Tasdiqlash kodi noto‘g‘ri")');
  assert.equal(await change.evaluate('Boolean(document.querySelector("dialog[open] [data-api-field=old_password]"))'), true, 'A wrong code keeps the form open');
  await fill(change, '#change-password-code', '12a34b56');
  assert.equal(await change.evaluate('document.querySelector("#change-password-code").value'), '123456', 'Only six digits are kept');
  await submitChange();
  await wait(change, '!document.querySelector("dialog[open] [data-api-field=old_password]")');
  assert.equal(await change.evaluate('authQA.passwordChanges.length === 3 && authQA.passwordChanges[2].verification_code === "123456" && authQA.passwordChanges[2].login === "session_test"'), true);
  assert.equal(await change.evaluate('document.querySelector("#username").value'), 'session_test');
  assert.equal(await change.evaluate(signedOutState), true, 'Changing the password does not sign in');
  console.log('PASS changing the password with the old one asks for the Telegram code, rejects a wrong one and completes with the right one');
  await release(change);

  // An owner of several shops, on a browser that never worked in one, picks the shop in place (audit UI-02).
  const chooser = await open('/pos', { role: 'owner', shopChosen: false });
  await wait(chooser, 'document.querySelectorAll(".tenant-chooser__shop").length === 2');
  assert.deepEqual(await chooser.evaluate('[...document.querySelectorAll(".tenant-chooser__shop")].map(node => node.innerText.trim())'), ['Birinchi do‘kon', 'Ikkinchi do‘kon']);
  assert.equal(await chooser.evaluate('document.querySelector("#tenant-chooser-title").innerText'), 'Qaysi do‘konda ishlaysiz?');
  assert.equal(await chooser.evaluate('authQA.requests.some(item => item.path.startsWith("/api/v1/catalog/"))'), false, 'No shop data is asked for before a shop is chosen');
  assert.equal(await chooser.evaluate('localStorage.getItem("ilbi_active_tenant:41")'), null);
  if (process.env.ILBI_AUTH_QA_DIR) {
    const { data } = await chooser.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    await (await import('node:fs/promises')).writeFile(process.env.ILBI_AUTH_QA_DIR + '/tenant-chooser.png', Buffer.from(data, 'base64'));
  }
  await chooser.resize(390, 800);
  await delay(200);
  assert.equal(await chooser.evaluate('document.documentElement.scrollWidth <= innerWidth'), true, 'The chooser fits a phone screen');
  if (process.env.ILBI_AUTH_QA_DIR) {
    const { data } = await chooser.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    await (await import('node:fs/promises')).writeFile(process.env.ILBI_AUTH_QA_DIR + '/tenant-chooser-phone.png', Buffer.from(data, 'base64'));
  }
  await chooser.resize(1280, 900);
  await clickText(chooser, 'Ikkinchi do‘kon');
  await wait(chooser, '!document.querySelector(".tenant-chooser") && Boolean(document.querySelector(".glass-card.interactive"))');
  assert.equal(await chooser.evaluate('localStorage.getItem("ilbi_active_tenant:41")'), '8');
  assert.equal(await chooser.evaluate('sessionStorage.getItem("ilbi_active_tenant:41")'), '8');
  // With a shop selected the sidebar has six tools; none may leave the panel (audit UI-03).
  const toolRow = () => chooser.evaluate(`(() => {
    const row = document.querySelector('.sidebar .actions').getBoundingClientRect();
    const panel = document.querySelector('.sidebar').getBoundingClientRect();
    const tools = [...document.querySelectorAll('.sidebar .actions .action-btn')].filter(node => node.offsetParent !== null).map(node => node.getBoundingClientRect());
    return {
      count: tools.length,
      inside: tools.every(tool => tool.left >= row.left - 0.5 && tool.right <= row.right + 0.5 && tool.right <= panel.right),
      usable: tools.every(tool => tool.width >= 30 && tool.height >= 30),
      exitLast: document.querySelector('.sidebar .actions .action-btn:last-child').getAttribute('aria-label'),
    };
  })()`);
  assert.deepEqual(await toolRow(), { count: 6, inside: true, usable: true, exitLast: 'Chiqish' });
  if (process.env.ILBI_AUTH_QA_DIR) {
    const { data } = await chooser.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    await (await import('node:fs/promises')).writeFile(process.env.ILBI_AUTH_QA_DIR + '/sidebar-tools.png', Buffer.from(data, 'base64'));
  }
  // Signed in, the help launcher is a small round button in the page margin (audit UI-05).
  const launcher = () => chooser.evaluate(`(() => {
    const node = document.querySelector('.support-launcher');
    const rect = node.getBoundingClientRect();
    const page = document.querySelector('.main-content');
    const contentRight = page.getBoundingClientRect().right - parseFloat(getComputedStyle(page).paddingRight);
    return {
      classes: ['compact', 'in-margin'].filter(name => node.classList.contains(name)).join(' '),
      size: Math.round(rect.width) + 'x' + Math.round(rect.height),
      overlap: Math.max(0, Math.round(contentRight - rect.left)),
      labelShown: [...node.querySelectorAll('span:not(.support-badge)')].some(span => getComputedStyle(span).display !== 'none'),
      name: node.getAttribute('aria-label'),
      roomBelow: getComputedStyle(document.querySelector('.main-content main')).paddingBottom,
    };
  })()`);
  // The POS keeps its own arrangement: the button above the checkout, no extra room below.
  assert.deepEqual(await launcher(), { classes: 'compact', size: '46x46', overlap: 34, labelShown: false, name: 'Yordam markazi', roomBelow: '0px' });
  await chooser.evaluate(`document.querySelector('.sidebar a[href="/profile"]').click()`);
  await wait(chooser, 'location.pathname === "/profile" && document.querySelector(".support-launcher").classList.contains("in-margin")');
  assert.deepEqual(await launcher(), { classes: 'compact in-margin', size: '40x40', overlap: 14, labelShown: false, name: 'Yordam markazi', roomBelow: '56px' });
  await chooser.evaluate(`document.querySelector('.sidebar a[href="/pos"]').click()`);
  await wait(chooser, 'location.pathname === "/pos" && Boolean(document.querySelector(".glass-card.interactive"))');
  // The compact sidebar stacks the same tools at full size.
  await chooser.evaluate('document.querySelector("[aria-label=\\"Menyuni ixchamlashtirish\\"]").click()');
  await wait(chooser, 'document.querySelector(".sidebar").classList.contains("collapsed")');
  await delay(450);
  const stacked = await chooser.evaluate(`(() => {
    const panel = document.querySelector('.sidebar').getBoundingClientRect();
    const tools = [...document.querySelectorAll('.sidebar .actions .action-btn')].filter(node => node.offsetParent !== null).map(node => node.getBoundingClientRect());
    return { count: tools.length, square: tools.every(tool => Math.round(tool.width) === 42 && Math.round(tool.height) === 42), inside: tools.every(tool => tool.left >= panel.left && tool.right <= panel.right), column: tools.every((tool, index) => index === 0 || tool.top > tools[index - 1].top) };
  })()`);
  assert.deepEqual(stacked, { count: 6, square: true, inside: true, column: true });
  // On a phone the drawer shows five tools (the workspace switch is desktop-only).
  await chooser.resize(360, 760);
  await delay(250);
  await chooser.evaluate('document.querySelector("[aria-label=\\"Menyuni ochish\\"]").click()');
  await wait(chooser, 'document.querySelector(".sidebar").classList.contains("mobile-open")');
  await delay(450);
  assert.deepEqual(await toolRow(), { count: 5, inside: true, usable: true, exitLast: 'Chiqish' });
  // On a phone the POS shows no floating help button; the menu that is open here has the help centre.
  assert.equal(await chooser.evaluate('getComputedStyle(document.querySelector(".support-launcher")).display'), 'none');
  assert.equal(await chooser.evaluate('Boolean(document.querySelector(".sidebar .sidebar-support-widget"))'), true);
  // The open drawer holds the focus: its close button has it and the page behind takes none.
  // Closed, the drawer sits off screen and the keyboard never lands in it (audit UI-17).
  const press = async (key, keyCode, text) => {
    await chooser.call('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key, windowsVirtualKeyCode: keyCode, ...(text ? { text } : {}) });
    await chooser.call('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: keyCode });
  };
  const drawerState = () => chooser.evaluate(`(() => ({
    open: document.querySelector('.sidebar').classList.contains('mobile-open'),
    drawerInert: document.querySelector('.sidebar').inert,
    pageInert: document.querySelector('.main-content').inert,
    focus: document.activeElement.getAttribute('aria-label') || document.activeElement.tagName,
  }))()`);
  await wait(chooser, 'document.activeElement.getAttribute("aria-label") === "Menyuni yopish"');
  assert.deepEqual(await drawerState(), { open: true, drawerInert: false, pageInert: true, focus: 'Menyuni yopish' });
  await press('Escape', 27);
  await wait(chooser, '!document.querySelector(".sidebar").classList.contains("mobile-open")');
  assert.deepEqual({ ...await drawerState(), focus: '' }, { open: false, drawerInert: true, pageInert: false, focus: '' });
  await chooser.evaluate('document.activeElement.blur()');
  const stops = [];
  for (let step = 0; step < 6; step++) {
    await press('Tab', 9);
    stops.push(await chooser.evaluate('document.activeElement.closest(".sidebar") ? "sidebar" : (document.activeElement.getAttribute("aria-label") || document.activeElement.tagName)'));
  }
  assert.ok(!stops.includes('sidebar') && stops.includes('Menyuni ochish'), `Tab stops on a phone: ${stops.join(', ')}`);
  // Enter on the menu button opens the drawer with the focus inside; Escape brings it back to the button.
  await chooser.evaluate('document.querySelector("[aria-label=\\"Menyuni ochish\\"]").focus()');
  await press('Enter', 13, '\r');
  await wait(chooser, 'document.querySelector(".sidebar").classList.contains("mobile-open") && document.activeElement.getAttribute("aria-label") === "Menyuni yopish"');
  // The keyboard stays in the open drawer: Shift+Tab past its first control goes to its last one
  // (the logout button), Tab past the last one back to the first (the logo link).
  const tab = async shift => {
    for (const type of ['keyDown', 'keyUp']) await chooser.call('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: shift ? 8 : 0 });
    return chooser.evaluate('document.activeElement.closest(".sidebar") ? (document.activeElement.getAttribute("aria-label") || document.activeElement.className) : "outside"');
  };
  assert.deepEqual([await tab(true), await tab(true), await tab(false)], ['sidebar-brand', 'Chiqish', 'sidebar-brand']);
  await press('Escape', 27);
  await wait(chooser, '!document.querySelector(".sidebar").classList.contains("mobile-open")');
  assert.deepEqual(await drawerState(), { open: false, drawerInert: true, pageInert: false, focus: 'Menyuni ochish' });
  await chooser.resize(1280, 900);
  await delay(250);
  assert.deepEqual(await drawerState().then(({ drawerInert, pageInert }) => ({ drawerInert, pageInert })), { drawerInert: false, pageInert: false });
  console.log('PASS the phone drawer takes the focus only while open, closes on Escape and gives the focus back to the menu button; closed, Tab never lands in it');
  console.log('PASS an owner of several shops chooses the shop in place and the page opens for it; sidebar tools stay inside the panel when expanded, compact and on a phone; the help launcher keeps to the page margin');
  await release(chooser);

  // On a phone the page header is two short rows, not five (audit UI-06).
  const phone = await open('/profile', { role: 'owner', overdueReminders: 3 });
  await wait(phone, 'Boolean(document.querySelector(".app-header .header-chip-count"))');
  const header = () => phone.evaluate(`(() => {
    const shown = node => Boolean(node) && node.getClientRects().length > 0;
    const head = document.querySelector('.app-header').getBoundingClientRect();
    const title = document.querySelector('.header-page-title');
    const controls = [...document.querySelectorAll('.header-actions-row > *')].filter(shown).map(node => node.getBoundingClientRect());
    const centers = [document.querySelector('.header-title-block').getBoundingClientRect(), ...controls].map(box => (box.top + box.bottom) / 2).sort((a, b) => a - b);
    const text = document.createRange();
    text.selectNodeContents(title);
    return {
      height: Math.round(head.height),
      rows: centers.reduce((count, center, index) => count + (index === 0 || center - centers[index - 1] > 12 ? 1 : 0), 0),
      controls: controls.length,
      inside: controls.every(box => box.left >= head.left - 0.5 && box.right <= head.right + 0.5 && box.right <= innerWidth),
      titleLines: new Set([...text.getClientRects()].map(box => Math.round(box.top))).size,
      titleWidth: Math.round(title.getBoundingClientRect().width),
      description: shown(document.querySelector('.header-page-subtitle')),
      clock: shown(document.querySelector('.header-clock')),
      labels: [...document.querySelectorAll('.app-header .header-chip-label')].some(shown),
      names: [document.querySelector('.header-create-button').getAttribute('aria-label'), document.querySelector('.header-reminders-chip').getAttribute('aria-label')].join(' | '),
      overdue: document.querySelector('.header-chip-count').innerText,
      fits: document.documentElement.scrollWidth <= innerWidth,
    };
  })()`);
  const wide = await header();
  assert.deepEqual({ ...wide, height: 0, titleWidth: 0 }, { height: 0, rows: 1, controls: 5, inside: true, titleLines: 1, titleWidth: 0, description: true, clock: true, labels: true, names: 'Yangi amal | Eslatmalar, 3 tasining muddati o‘tgan', overdue: '3', fits: true });
  for (const [width, height] of [[390, 800], [320, 640]]) {
    await phone.resize(width, height);
    await delay(250);
    const compact = await header();
    assert.deepEqual({ ...compact, height: 0, titleWidth: 0 }, { height: 0, rows: 2, controls: 4, inside: true, titleLines: 1, titleWidth: 0, description: false, clock: false, labels: false, names: 'Yangi amal | Eslatmalar, 3 tasining muddati o‘tgan', overdue: '3', fits: true }, `Phone header at ${width}px`);
    assert.ok(compact.height <= 110, `The phone header is ${compact.height}px tall at ${width}px`);
    // Both icon buttons are finger-sized and their menu opens on screen.
    assert.deepEqual(await phone.evaluate(`[...document.querySelectorAll('.app-header .header-create-button, .app-header .header-reminders-chip')].map(node => Math.round(node.getBoundingClientRect().width) + 'x' + Math.round(node.getBoundingClientRect().height))`), ['40x40', '40x40']);
    await phone.evaluate('document.querySelector(".app-header .header-create-button").click()');
    await wait(phone, 'document.querySelector(".app-header .workspace-dropdown").open');
    // On a failure the message carries the measured boxes, so a CI log alone shows the cause.
    const menu = await phone.evaluate(`(() => {
      const box = selector => { const node = document.querySelector(selector); if (!node) return null; const r = node.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); };
      const panel = document.querySelector('.app-header .workspace-dropdown-panel').getBoundingClientRect();
      return { onScreen: panel.left >= 0 && panel.right <= innerWidth && panel.width >= 200, viewport: [innerWidth, document.documentElement.clientWidth],
        panel: box('.app-header .workspace-dropdown-panel'), header: box('.app-header'), title: box('.header-title-block'),
        create: box('.app-header .header-create-button'), bell: box('.app-header .header-reminders-chip'), shop: box('.app-header .header-shop'),
        open: document.querySelector('.app-header .workspace-dropdown').open, gap: getComputedStyle(document.querySelector('.app-header')).columnGap,
        font: getComputedStyle(document.querySelector('.header-page-title')).fontFamily };
    })()`);
    assert.equal(menu.onScreen, true, `The quick-action menu stays on a ${width}px screen: ${JSON.stringify(menu)}`);
    // Chrome on the CI host once put the menu past the edge here while it passed locally;
    // a bell pushed to the second row would explain it, so say so without failing.
    if (Math.abs(menu.bell[1] - menu.create[1]) > 12) console.warn(`NOTE: at ${width}px the bell is not beside the "+" button: ${JSON.stringify(menu)}`);
    if (process.env.ILBI_AUTH_QA_DIR) {
      const { data } = await phone.call('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
      await (await import('node:fs/promises')).writeFile(`${process.env.ILBI_AUTH_QA_DIR}/phone-header-${width}.png`, Buffer.from(data, 'base64'));
    }
    await phone.evaluate('document.querySelector(".app-header .header-create-button").click()');
    await wait(phone, '!document.querySelector(".app-header .workspace-dropdown").open');
  }
  // A tablet shows the page name in full and every control inside the header.
  await phone.resize(1024, 768);
  await delay(250);
  const tablet = await header();
  assert.deepEqual({ ...tablet, height: 0, titleWidth: 0 }, { height: 0, rows: 2, controls: 4, inside: true, titleLines: 1, titleWidth: 0, description: true, clock: false, labels: true, names: 'Yangi amal | Eslatmalar, 3 tasining muddati o‘tgan', overdue: '3', fits: true });
  assert.ok(tablet.titleWidth >= 180, `The page name has ${tablet.titleWidth}px on a tablet`);
  console.log('PASS the page header is two short rows on a phone, keeps every control inside it on a tablet and is unchanged on a wide screen');
  await release(phone);

  // The opening animation greets a browser once (audit UI-01); "Intro" replays it.
  const intro = await open('/login', { saved: false });
  // A guest still sees the launcher with its name spelled out.
  await wait(intro, 'Boolean(document.querySelector(".support-launcher"))');
  assert.equal(await intro.evaluate('document.querySelector(".support-launcher").classList.contains("compact")'), false);
  assert.equal(await intro.evaluate('document.querySelector(".support-launcher").innerText.trim()'), 'Yordam markazi');
  await wait(intro, 'localStorage.getItem("ilbi_intro_seen") === "1" && Boolean(document.querySelector("#username")) && !document.querySelector(".ilbi-intro[open]")');
  await intro.call('Page.addScriptToEvaluateOnNewDocument', { source: `window.__introNodes = 0; new MutationObserver(records => { for (const record of records) for (const node of record.addedNodes) if (node.nodeType === 1 && (node.matches('.ilbi-intro') || node.querySelector('.ilbi-intro'))) window.__introNodes += 1; }).observe(document, { childList: true, subtree: true });` });
  await intro.call('Page.reload', {});
  await wait(intro, 'window.__introNodes === 0 && Boolean(document.querySelector("#username"))');
  await delay(400);
  assert.equal(await intro.evaluate('window.__introNodes'), 0, 'A returning visitor goes straight to the form');
  assert.equal(await intro.evaluate('Boolean(document.querySelector(".ilbi-intro"))'), false);
  await fill(intro, '#username', 'session_test');
  assert.equal(await intro.evaluate('document.querySelector("#username").value'), 'session_test');
  await intro.evaluate('document.querySelector("button[title=\\"Kirish animatsiyasini qayta ko‘rish\\"]").click()');
  await wait(intro, 'window.__introNodes === 1');
  await wait(intro, '!document.querySelector(".ilbi-intro")');
  assert.equal(await intro.evaluate('document.querySelector("#username").value'), 'session_test', 'Replaying keeps what was typed');
  console.log('PASS the opening animation is shown on the first visit only and can be replayed');
  await release(intro);

  for (const browser of browsers) assert.deepEqual(browser.errors.filter(error => !error.includes('ERR_BLOCKED_BY_CLIENT')), []);
} finally {
  for (const browser of browsers) await browser.close();
  if (server) await server.close();
}
