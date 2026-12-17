// Synthetic responses only: this fixture never calls a real API or sends an OTP.
// `saved` is a browser that is signed in; `legacy` is one that still holds the tokens an older build kept in storage.
export function installAuthFixture({ saved = true, legacy = false, profileFailure = false, guestHistory = false, role = 'platform_admin', desktop = false, dailyMfa = false, shopChosen = true, overdueReminders = 0, idleSeconds = 7200, idleOut = false } = {}) {
  const tenants = role === 'owner' ? [{ id: 7, name: 'Birinchi do‘kon', is_owner: true, permissions: ['*'] }, { id: 8, name: 'Ikkinchi do‘kon', is_owner: true, permissions: ['*'] }] : [];
  const user = { id: 41, username: 'session_test', first_name: 'Sessiya', last_name: 'Sinov', role, terms_accepted: true, tenants, permissions: ['*'], phone_number: '+998900000041' };
  const jwt = (id, kind) => `fixture.${btoa(JSON.stringify({ user_id: id, exp: Date.now() / 1000 + 3600, token_type: kind }))}.fixture`;
  const tokens = { access: jwt(user.id, 'access'), refresh: jwt(user.id, 'refresh') };
  const conversation = { id: 'private-41', subject: 'Shaxsiy sinov suhbati', name: 'Sinov', status: 'active', operator_id: user.id, unread_count: 0 };
  const message = { id: 101, text: 'PRIVATE_HISTORY_SENTINEL', sender: 'visitor', author_name: 'Sinov', created_at: '2026-10-16T07:00:00Z' };
  // In a browser the refresh token is an HttpOnly cookie that the page cannot read.
  // `authQA.cookie` stands for it: only this double of the server sets, reads and removes it.
  window.authQA = { requests: [], endedSessions: [], passwordChanges: [], user, tokens, profileFailure, dailyMfa, idle:false, holdProfile: false, pendingProfiles: [], holdList: false, pendingLists: [], cookie: null, idleSeconds, idleOut, renewals: 0 };
  const webSession = () => ({ client: 'web', idle_seconds: authQA.idleSeconds, expires_at: Math.floor(Date.now() / 1000) + 3600 });
  const signedIn = (extra = {}) => {
    if (desktop) return { ...authQA.tokens, ...extra };
    authQA.cookie = authQA.tokens.refresh;
    return { access: authQA.tokens.access, session: webSession(), ...extra };
  };
  if (desktop) {
    // In-memory bridge double only. Native acceptance verifies the real encrypted file.
    const vault = new Map();
    authQA.credentialSaves = 0;
    window.ilbiDesktop = {
      version:'qa', getSavedLogin:async kind=>{const saved=vault.get(kind);return saved&&authQA.idle?{username:saved.username,password:'',requiresPassword:true}:saved||null;},
      saveLogin:async (kind,value)=>{ vault.set(kind,value); authQA.credentialSaves++; },
      forgetLogin:async kind=>vault.delete(kind),
    };
  }
  // shopChosen:false is a browser that never worked in any of the owner's shops.
  if (tenants.length && shopChosen) localStorage.setItem('ilbi_active_tenant:41', '7');
  if (legacy || (saved && desktop)) {
    localStorage.setItem('ilbi_access_token', tokens.access);
    localStorage.setItem('ilbi_refresh_token', tokens.refresh);
    localStorage.setItem('ilbi_user', JSON.stringify(user));
  } else if (saved) {
    localStorage.setItem('ilbi_session_mark', JSON.stringify({ id: 'fixture-sign-in', exp: Math.floor(Date.now() / 1000) + 3600, idle: idleSeconds }));
    authQA.cookie = tokens.refresh;
  }
  localStorage.setItem('ilbi_support_guest', 'a'.repeat(64));
  const nativeFetch = window.fetch.bind(window);
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  window.fetch = async (input, options = {}) => {
    const url = new URL(input, location.origin);
    if (desktop && url.pathname.startsWith('/desktop/')) return json({desktop:true,enrolled:false});
    if (!url.pathname.startsWith('/api/')) return nativeFetch(input, options);
    const path = url.pathname;
    const body = typeof options.body === 'string' ? JSON.parse(options.body) : null;
    const web = options.headers?.['X-ILBI-Session'] === 'web';
    authQA.requests.push({ path, query: url.search, method: options.method || 'GET', authorized: Boolean(options.headers?.Authorization), web });
    if (path === '/api/v1/auth/me/') {
      if (authQA.holdProfile) await new Promise(resolve => authQA.pendingProfiles.push(resolve));
      if (authQA.profileFailure) throw new TypeError('Synthetic offline response');
      return json(authQA.user);
    }
    if (path === '/api/v1/auth/token/refresh/') {
      if (desktop) return json(authQA.tokens);
      // Like the server: the cookie counts only with the browser's header, and never a token in the body.
      if (!web || body?.refresh) return json({ refresh: ['This field is required.'] }, 400);
      if (!authQA.cookie) return json({ detail: 'Avval tizimga kiring.', code: 'session_missing' }, 401);
      if (authQA.idleOut) { authQA.cookie = null; return json({ detail: 'Synthetic: idle sign-in ended', code: 'session_idle' }, 401); }
      authQA.renewals += 1;
      return json({ access: authQA.tokens.access, session: webSession() });
    }
    // "Faol kirishlar": this browser and a phone; ended rows move to the history.
    if (path.startsWith('/api/v1/auth/sessions/')) {
      const row = (id, client, device, current) => ({ id, client, client_label: client === 'web' ? 'Brauzer' : 'Mobil ilova', device, ip_address: '203.0.113.7', created_at: '2026-12-07T04:00:00Z', last_seen_at: '2026-12-07T04:30:00Z', expires_at: '2026-12-08T04:00:00Z', current, ended_at: null, end_reason: '' });
      authQA.devices ||= { sessions: [row(1, 'web', 'Chrome · Windows', true), row(2, 'app', 'ILBI mobil ilova (Android)', false), row(3, 'web', 'Firefox · Linux', false)], history: [], idle_minutes: Math.round(authQA.idleSeconds / 60) };
      const end = keep => {
        const gone = authQA.devices.sessions.filter(item => !keep(item)).map(item => ({ ...item, ended_at: '2026-12-07T04:40:00Z', end_reason: 'Boshqa qurilmadan yopildi' }));
        authQA.devices = { ...authQA.devices, sessions: authQA.devices.sessions.filter(keep), history: [...gone, ...authQA.devices.history] };
      };
      const one = path.match(/sessions\/(\d+)\/end\/$/);
      if (one && options.method === 'POST') end(item => item.id !== Number(one[1]));
      else if (path.endsWith('/end-others/') && options.method === 'POST') end(item => item.current);
      else if (path !== '/api/v1/auth/sessions/') return json({ detail: 'Not found' }, 404);
      return json(authQA.devices);
    }
    // Like the server: one answer for every login, with no word about the account or its mailbox.
    if (path === '/api/v1/auth/password-reset/request/') return json({ detail: 'Synthetic: the same answer for every login', has_email: null, email_hint: null });
    if (path === '/api/v1/auth/password-reset/change-with-old/') {
      // Mirrors the server: the old password alone only sends the Telegram code.
      authQA.passwordChanges.push(body);
      if (!body?.verification_code) return json({ error: 'otp_required', detail: 'Synthetic code sent', phone_hint: '+998 ** *** ** 41' }, 428);
      if (body.verification_code !== '123456') return json({ error: 'invalid_otp', detail: 'Tasdiqlash kodi noto‘g‘ri yoki muddati o‘tgan.' }, 400);
      return json({ detail: 'Parolingiz muvaffaqiyatli yangilandi!' });
    }
    if (path === '/api/v1/auth/logout/') {
      // A browser sends no token: the server ends the sign-in its cookie names and removes the cookie.
      if (web) { if (authQA.cookie) authQA.endedSessions.push(authQA.cookie); authQA.cookie = null; }
      else authQA.endedSessions.push(body?.refresh);
      return new Response(null, { status: 204 });
    }
    if (path === '/api/v1/auth/admin-login/') {
      if (authQA.rejectCredentials) return json({ detail: 'Username or password incorrect!' }, 401);
      return authQA.dailyMfa?json(signedIn({password_login:true})):json({ login_ticket: 'synthetic-ticket', telegram_linked: true, phone_hint: '+998 ** *** ** 41' });
    }
    if (path === '/api/v1/auth/admin-login/send-otp/') return json({ otp_sent: true });
    if (path === '/api/v1/auth/admin-login/verify-otp/') return body?.verification_code === '123456' ? json(signedIn()) : json({ detail: 'Invalid OTP' }, 401);
    if (path === '/api/v1/tenants/current/') return json({ id: 7, usd_rate: '12800', receipt_settings: { tax_regime: 'aos', vat_enabled: false, vat_rate: '0', vat_price_mode: 'included' } });
    if (path === '/api/v1/catalog/categories/') return json([{ id: 1, name: 'Sinov', kod: '01', currency: 'UZS' }]);
    if (path === '/api/v1/catalog/variants/') return json({ count: 1, results: [{ id: 51, product: 51, product_name: 'Qoralama mahsuloti', name: 'Standart', stock_quantity: '100', price_recommended: '10000', price_min: '9000', cost_price: '5000', currency: 'UZS', unit: 'dona', barcode: '00051', category: 1, expired_batches: [] }] });
    if (path === '/api/v1/cashbox/shift/current/') return json({ id: 1, opened_at: '2026-10-16T07:00:00Z' });
    if (path.includes('/notifications/')) return json({ results: [], unread_count: 0 });
    // Like the real server: a long list is answered a page at a time and refused without ?page=.
    const paged = (rows, summary) => {
      const page = Number(url.searchParams.get('page')), size = Number(url.searchParams.get('page_size')) || 20;
      if (!page) return json({ error: { code: 'pagination_required', message: 'Ro‘yxat juda katta.' } }, 400);
      return json({ count: rows.length, next: null, previous: null, results: rows.slice((page - 1) * size, page * size), summary });
    };
    if (path === '/api/v1/inventory/batches/') {
      const status = url.searchParams.get('status'), search = (url.searchParams.get('search') || '').toLowerCase();
      const rows = Array.from({ length: 60 }, (_, index) => ({
        id: index + 1, product_name: `Partiyali mahsulot ${index + 1}`, variant_name: 'Standart', batch_code: `P-${String(index + 1).padStart(3, '0')}`,
        received_on: '2026-10-01', expires_on: '2027-01-01', quantity: '2.000', unit: 'dona', currency: 'UZS', cost_price: '1000.00',
        supplier: '', expiry_status: index < 5 ? 'expired' : 'valid',
      })).filter(row => (!status || status === 'all' || row.expiry_status === status) && row.batch_code.toLowerCase().includes(search));
      return paged(rows, { expired_count: 5, soon_count: 11 });
    }
    if (path === '/api/v1/inventory/transfers/') {
      // Goods on their way to this shop (7) are asked for apart from the history.
      if (url.searchParams.get('status') === 'pending') return paged(Array.from({ length: 4 }, (_, index) => ({
        id: 30 + index, kind: 'internal', status: 'pending', source_tenant: 8, destination_tenant: 7,
        source_tenant_name: 'Ikkinchi do‘kon', destination_tenant_name: 'Birinchi do‘kon', created_by_name: 'Sessiya Sinov',
        sent_at: '2026-12-17T07:00:00Z', note: '', items: [{ id: 300 + index, source_product_name: 'Cola', source_variant_name: 'Standart', quantity_sent: '5.000', unit: 'dona' }],
      })), { pending_incoming_count: 4 });
      return paged(Array.from({ length: 26 }, (_, index) => ({
        id: 26 - index, kind: 'internal', status: 'delivered_owner', source_tenant: 7, destination_tenant: 8,
        source_tenant_name: 'Birinchi do‘kon', destination_tenant_name: 'Ikkinchi do‘kon', created_by_name: 'Sessiya Sinov',
        sent_at: '2026-10-16T07:00:00Z', note: '', items: [],
      })), { pending_incoming_count: 4 });
    }
    if (path === '/api/v1/inventory/stock/') return json({ count: 0, next: null, previous: null, results: [] });
    if (path === '/api/v1/inventory/deficits/' || path === '/api/v1/tenants/current/transfer-targets/') return json([]);
    if (path === '/api/v1/workspace/reminders/') return json({ results: [], count: 0, overdue_count: overdueReminders });
    if (path.includes('/counterparties/')) return json({ results: [], count: 0 });
    if (path === '/api/v1/platform/support-unread/') return json({ unread: 0 });
    if (path === '/api/v1/platform/overview/') return json({ counts: {}, activity: [] });
    if (path === '/api/v1/platform/centre/') return json({
      version: '1.17.1', attention: [
        { level: 'danger', key: 'health:disk', title: 'Disk joyi: muammo', detail: '3% bo‘sh', to: '' },
        { level: 'warning', key: 'support', title: '2 ta murojaat javob kutmoqda', detail: '', to: '/support' },
      ],
      counts: { tenants: 12, active_tenants: 10, paused_tenants: 1, new_tenants: 2, accounts: 32, blocked_accounts: 2, receipts: 418, support_waiting: 2, support_active: 4, seller_pending: 1 },
      health: { enabled: true, at: '2026-12-07T09:55:00Z', checks: [
        { name: 'database', label: 'Ma’lumotlar bazasi', ok: true, detail: '' },
        { name: 'site', label: 'Sayt va API', ok: null, detail: '' },
        { name: 'disk', label: 'Disk joyi', ok: false, detail: '3% bo‘sh' },
      ] },
      backup: { last: null, last_ok: null, drill: null, stale_hours: 26 },
      last_24_hours: { errors: 0, task_failures: 1, telegram_failures: null },
      sessions: { web: 7, app: 5, desktop: 3, administrators: 1, opened_24h: 19, idle_ended_24h: 4, ended_by_admin_24h: 0 },
      policy: { web_idle_minutes: 120, admin_idle_minutes: 30, access_minutes: 10 },
      telegram_configured: true, activity: [],
    });
    if (path === '/api/v1/docs/') return json({ documents: [] });
    if (path === '/api/v1/support/metadata/') return json({ phone: '', telegram_username: '', languages: ['uz'] });
    if (path === '/api/v1/support/guest/') return json({ results: guestHistory && options.headers?.['X-Support-Token'] === 'a'.repeat(64) ? [{ ...conversation, id: 'guest-chat' }] : [], unread_total: 0 });
    if (path.endsWith('/guest/guest-chat/messages/')) return json({ results: [{ ...message, id: 7, text: 'GUEST_HISTORY_SENTINEL' }], has_more: false });
    if (path.endsWith('/guest/guest-chat/')) return json({ ...conversation, id: 'guest-chat' });
    if (path.startsWith('/api/v1/support/guest/')) return json({ detail: 'Not found' }, 404);
    if (path === '/api/v1/support/inbox/' || path === '/api/v1/support/conversations/') {
      if (authQA.holdList) await new Promise(resolve => authQA.pendingLists.push(resolve));
      return json({ results: [conversation], unread_total: 0 });
    }
    if (path.endsWith('/private-41/messages/')) return json({ results: url.searchParams.has('after_id') ? [] : [message], has_more: false });
    if (path.endsWith('/private-41/')) return json(conversation);
    throw new Error(`Unexpected synthetic API request: ${path}`);
  };
}
