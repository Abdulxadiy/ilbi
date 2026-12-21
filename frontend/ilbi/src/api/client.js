import { localStore, sessionStore, markAuthenticationCurrent } from '../utils/brandStorage.js';
import { captureRequestValidation, reportRequestValidation } from '../utils/formValidation.js';
import { redactRequestError, safeApiErrorMessage, safeDisplayText } from '../utils/safePresentation.js';
/**
 * ILBI API Client with JWT Interceptor & Automatic Refresh
 */

const BASE_URL = '/api/v1';
let authenticationGeneration = 0;
export const getAuthenticationGeneration = () => authenticationGeneration;
export const invalidateAuthenticationRequests = () => { authenticationGeneration += 1; };

// A request that hears nothing back ends with a clear message instead of a
// button that loads forever (audit FE-03). Uploads and files get longer, and a
// caller may pass its own `timeoutMs`. A caller's own cancel stays an AbortError.
export const REQUEST_TIMEOUT_MS = 30000;
export const TRANSFER_TIMEOUT_MS = 120000;

export function timeoutError(write = false) {
  const error = new Error(write
    ? 'Server javobi kelmadi. Amal bajarilgan bo‘lishi mumkin: natijani tekshirib, keyin qayta urinib ko‘ring.'
    : 'Server javob bermadi. Internetni tekshirib, qayta urinib ko‘ring.');
  error.status = 0;
  error.code = 'TIMEOUT';
  return error;
}

/** Runs `work(signal)` for at most `timeoutMs`; the signal also follows the caller's `signal`. */
export async function withDeadline(work, { signal, timeoutMs = REQUEST_TIMEOUT_MS, write = false } = {}) {
  const controller = new AbortController();
  const follow = () => controller.abort(signal.reason);
  if (signal?.aborted) follow();
  else signal?.addEventListener('abort', follow, { once: true });
  let timer;
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => { reject(timeoutError(write)); controller.abort(); }, timeoutMs);
  });
  try {
    return await Promise.race([work(controller.signal), expired]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', follow);
  }
}
export const isWriteMethod = method => ['POST', 'PUT', 'PATCH', 'DELETE'].includes(String(method || 'GET').toUpperCase());

const queryString = (params = {}) => new URLSearchParams(Object.entries(params).filter(
  ([, value]) => value !== undefined && value !== null && value !== '',
)).toString();

// Token Management
//
// In a browser no token is kept where a script could read it later (audit SEC-05):
// the refresh token is an HttpOnly cookie that only the sign-in endpoints receive,
// and the access token lives in this page's memory. A closed tab keeps nothing; the
// server ends the sign-in when the browser closes or when it sat idle. localStorage
// holds only a mark that names the sign-in, so open tabs follow each other.
//
// The desktop app has its own protected storage and lock, and keeps its tokens as before.
export const WEB_SESSION_HEADER = { 'X-ILBI-Session': 'web' };
const SESSION_MARK = 'ilbi_session_mark';
const WEB_PREFIX = 'web:';
const TOKEN_KEYS = ['ilbi_access_token', 'ilbi_refresh_token'];
let memoryAccess = null;
let memoryAccessSession = null;

export const usesCookieSession = () => typeof window !== 'undefined' && !window.ilbiDesktop;

function readSessionMark() {
  try {
    const mark = JSON.parse(localStore.getItem(SESSION_MARK) || 'null');
    if (!mark || typeof mark.id !== 'string' || !(Number(mark.exp) * 1000 > Date.now())) return null;
    return mark;
  } catch { return null; }
}

function writeSessionMark(mark) {
  const value = JSON.stringify(mark);
  // An unchanged mark is not rewritten: other tabs take every write as news.
  if (localStore.getItem(SESSION_MARK) !== value) localStore.setItem(SESSION_MARK, value);
}

/** The server's facts about this browser sign-in: `{ idleSeconds, expiresAt }`, or null. */
export function webSessionFacts() {
  const mark = usesCookieSession() ? readSessionMark() : null;
  return mark ? { idleSeconds: Number(mark.idle) || 0, expiresAt: Number(mark.exp) } : null;
}

export const isRememberMeActive = () => {
  return localStore.getItem('ilbi_remember_me') !== 'false';
};

export const getAccessToken = () => {
  if (usesCookieSession()) {
    return memoryAccess && readSessionMark()?.id === memoryAccessSession ? memoryAccess : null;
  }
  return localStore.getItem('ilbi_access_token') || sessionStore.getItem('ilbi_access_token');
};

/**
 * The desktop app's refresh token. In a browser the token itself cannot be read;
 * the answer is only a name of the current sign-in (`web:<id>`), or null without one.
 */
export const getRefreshToken = () => {
  if (usesCookieSession()) {
    const mark = readSessionMark();
    return mark ? WEB_PREFIX + mark.id : null;
  }
  return localStore.getItem('ilbi_refresh_token') || sessionStore.getItem('ilbi_refresh_token');
};

const newSessionName = () => {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
};

/** `session` is the server's `{ idle_seconds, expires_at }` of a browser sign-in. */
export const setTokens = (access, refresh, remember = null, preserveSession = false, session = null) => {
  if (!preserveSession) invalidateAuthenticationRequests();
  if (usesCookieSession()) {
    const current = readSessionMark();
    if (preserveSession && !current) return;
    const mark = {
      id: preserveSession ? current.id : newSessionName(),
      exp: Number(session?.expires_at) || current?.exp || Math.floor(Date.now() / 1000) + 86400,
      idle: Number(session?.idle_seconds) || current?.idle || 0,
    };
    writeSessionMark(mark);
    if (access) { memoryAccess = access; memoryAccessSession = mark.id; }
    return;
  }
  const shouldRemember = remember !== null
    ? remember
    : (Boolean(localStore.getItem('ilbi_access_token') || localStore.getItem('ilbi_refresh_token')) || isRememberMeActive());

  if (shouldRemember) {
    if (access) localStore.setItem('ilbi_access_token', access);
    if (refresh) localStore.setItem('ilbi_refresh_token', refresh);
    sessionStore.removeItem('ilbi_access_token');
    sessionStore.removeItem('ilbi_refresh_token');
  } else {
    if (access) sessionStore.setItem('ilbi_access_token', access);
    if (refresh) sessionStore.setItem('ilbi_refresh_token', refresh);
    localStore.removeItem('ilbi_access_token');
    localStore.removeItem('ilbi_refresh_token');
  }
};

export const clearTokens = () => {
  invalidateAuthenticationRequests();
  memoryAccess = null;
  memoryAccessSession = null;
  localStore.removeItem(SESSION_MARK);
  localStore.removeItem('ilbi_access_token');
  localStore.removeItem('ilbi_refresh_token');
  localStore.removeItem('ilbi_user');
  sessionStore.removeItem('ilbi_access_token');
  sessionStore.removeItem('ilbi_refresh_token');
  sessionStore.removeItem('ilbi_user');
  markAuthenticationCurrent();
};

/** The profile copy that names the owner of old drafts; a browser keeps none. */
export function cacheProfile(profile) {
  if (usesCookieSession()) {
    localStore.removeItem('ilbi_user');
    sessionStore.removeItem('ilbi_user');
    return;
  }
  const remember = Boolean(localStore.getItem('ilbi_access_token'));
  (remember ? localStore : sessionStore).setItem('ilbi_user', JSON.stringify(profile));
  (remember ? sessionStore : localStore).removeItem('ilbi_user');
}

export const parseJwt = (token) => {
  try {
    const base64Url = token.split('.')[1];
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const jsonPayload = decodeURIComponent(
      atob(base64)
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    return JSON.parse(jsonPayload);
  } catch {
    return null;
  }
};

export const isTokenExpired = (token) => {
  if (!token) return true;
  if (typeof token === 'string' && token.startsWith(WEB_PREFIX)) return getRefreshToken() !== token;
  try {
    const payload = parseJwt(token);
    if (!payload || !payload.exp) return true;
    return payload.exp * 1000 <= Date.now();
  } catch {
    return true;
  }
};

/**
 * Earlier builds kept both tokens in browser storage. Returns the profile copy
 * that stood next to them (it names the owner of old drafts), ends those sign-ins
 * on the server and removes every trace; the person signs in once more.
 */
export function retireStoredTokens() {
  if (!usesCookieSession()) return null;
  let profile = null;
  try { profile = JSON.parse(localStore.getItem('ilbi_user') || sessionStore.getItem('ilbi_user') || 'null'); } catch { /* No readable copy. */ }
  const access = localStore.getItem('ilbi_access_token') || sessionStore.getItem('ilbi_access_token');
  for (const store of [localStore, sessionStore]) {
    const refresh = store.getItem('ilbi_refresh_token');
    if (refresh && parseJwt(refresh)?.exp * 1000 > Date.now()) {
      void fetch(`${BASE_URL}/auth/logout/`, {
        method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh }),
      }).catch(() => {});
    }
    for (const key of [...TOKEN_KEYS, 'ilbi_user']) store.removeItem(key);
  }
  return access && profile ? { userId: parseJwt(access)?.user_id, profile } : null;
}

export const resolveAvatarUrl = (raw) => {
  if (!raw || typeof raw !== 'string') return null;
  let url = raw.trim();
  url = url.replace(/^https?:\/\/(?:nginx|ilbi|inventra)(?::\d+)?(?=\/|$)/i, '');
  if (url.startsWith('http://') || url.startsWith('https://')) {
    return url;
  }
  return url.startsWith('/') ? url : `/${url}`;
};

export const resolveMediaUrl = resolveAvatarUrl;

async function handleResponse(response, responseType, requestBody) {
  if (response.status === 204) {
    return null;
  }
  if (response.ok && responseType === 'blob') return response.blob();

  const contentType = response.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  let data = isJson ? await response.json() : await response.text();

  if (!response.ok) {
    data = redactRequestError(data, requestBody);
    if (response.status === 423 && typeof window !== 'undefined' && window.ilbiDesktop) window.dispatchEvent(new Event('desktop:locked'));
    let errorMsg = 'Kutilmagan xatolik yuz berdi';

    if (response.status === 429) {
      errorMsg =
        (typeof data === 'object' && (data?.detail || data?.message || data?.error?.message)) ||
        (typeof data === 'object' && data?.retry_after_seconds
          ? `Iltimos, ${data.retry_after_seconds} soniyadan keyin qayta urinib ko'ring.`
          : null) ||
        "So'rovlar soni me'yordan oshib ketdi (429 Too Many Requests). Iltimos, biroz kuting.";
    } else if (data && typeof data === 'object') {
      if (data.error === 'telegram_send_failed') {
        errorMsg = data.detail || 'Telegram bot orqali tasdiqlash kodini yuborib bo‘lmadi. Iltimos, Telegramda @ilbi_bot ga kirib, /start bosing va telefon raqamingizni ulang.';
      } else if (data.error === 'telegram_contact_not_found') {
        errorMsg = data.detail || 'Telefon raqamingiz Telegram botga ulanmagan. Iltimos, Telegramda @ilbi_bot ga kirib, /start bosing va telefon raqamingizni ulang.';
      } else {
        errorMsg =
          data.detail ||
          data.message ||
          (typeof data.error === 'string' ? data.error : data.error?.message) ||
          safeApiErrorMessage(data, response.status);
      }
    } else if (typeof data === 'string') {
      if (data.trim().startsWith('<')) {
        errorMsg = `Server xatoligi (${response.status} ${response.statusText || ''})`.trim();
      } else {
        errorMsg = data;
      }
    }

    const err = new Error(response.status >= 500 ? safeApiErrorMessage(data, response.status) : safeDisplayText(errorMsg));
    err.status = response.status;
    err.data = data;
    err.retryAfterMs = Number(response.headers.get('Retry-After') || 0) * 1000;
    throw err;
  }

  return data;
}

// Signing out ends the sign-in on the server too: clearing this browser alone
// would leave a copied refresh token usable until it expires. Best effort —
// local sign-out never waits for it. The desktop app locks its own offline
// session, so a token it issued is not sent anywhere. In a browser the server
// reads the sign-in from its cookie and removes that cookie.
let sessionEnding = null;

export function endServerSession(refresh = getRefreshToken(), { always = false } = {}) {
  if (usesCookieSession()) {
    if (!refresh && !always) return Promise.resolve(false);
    // A sign-out already on its way names the same cookie.
    if (!refresh && sessionEnding) return sessionEnding;
    const ending = fetch(`${BASE_URL}/auth/logout/`, {
      method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', ...WEB_SESSION_HEADER }, body: '{}',
    }).then((response) => response.ok, () => false);
    sessionEnding = ending;
    void ending.then(() => { if (sessionEnding === ending) sessionEnding = null; });
    return ending;
  }
  const claims = parseJwt(refresh);
  if (!refresh || !claims || claims.desktop_device || isTokenExpired(refresh)) return Promise.resolve(false);
  return fetch(`${BASE_URL}/auth/logout/`, {
    method: 'POST', keepalive: true,
    headers: { 'Content-Type': 'application/json',
      ...(typeof window !== 'undefined' && window.ilbiDesktop ? { 'X-ILBI-Cloud-Session': 'true' } : {}) },
    body: JSON.stringify({ refresh }),
  }).then((response) => response.ok, () => false);
}

let refreshOperation = null;

export function refreshAccessToken() {
  const refresh = getRefreshToken();
  const generation = getAuthenticationGeneration();
  if (refreshOperation?.refresh === refresh && refreshOperation.generation === generation) return refreshOperation.promise;
  const operation = { refresh, generation };
  const web = usesCookieSession();
  operation.promise = (async () => {
    if (!refresh || isTokenExpired(refresh)) {
      const error = new Error('Sessiya muddati tugadi. Qaytadan kiring.');
      error.status = 401;
      throw error;
    }
    // A slow network ends this with status 0, which keeps the tokens for a retry.
    const data = await withDeadline(async signal => handleResponse(await fetch(`${BASE_URL}/auth/token/refresh/`, {
      method: 'POST', headers: { 'Content-Type': 'application/json',
        ...(web ? WEB_SESSION_HEADER : {}),
        ...(typeof window !== 'undefined' && window.ilbiDesktop && !parseJwt(refresh)?.desktop_device ? { 'X-ILBI-Cloud-Session': 'true' } : {}) },
      body: JSON.stringify(web ? {} : { refresh }), signal,
    }), undefined, web ? {} : { refresh }));
    if (getAuthenticationGeneration() !== generation || getRefreshToken() !== refresh) throw new Error('Sessiya o‘zgargan.');
    setTokens(data.access, web ? null : data.refresh || refresh, null, true, data.session);
    window.dispatchEvent(new CustomEvent('auth:token', { detail: data.access }));
    return data.access;
  })().catch((error) => {
    // A browser's renewal carries no body, so 400 can only come from a server that does not
    // know browser sign-ins (the minutes of an update): the sign-in cannot continue either way.
    if (getAuthenticationGeneration() === generation && getRefreshToken() === refresh && (error.status === 401 || (web && error.status === 400) || !refresh || isTokenExpired(refresh))) {
      clearTokens();
      window.dispatchEvent(new CustomEvent('auth:logout', { detail: { reason: error.data?.code === 'session_idle' ? 'idle' : 'expired' } }));
    }
    throw error;
  }).finally(() => { if (refreshOperation === operation) refreshOperation = null; });
  refreshOperation = operation;
  return operation.promise;
}

export async function request(endpoint, options = {}) {
  const validation = captureRequestValidation(options.method, options.body);
  const generation = getAuthenticationGeneration();
  const assertCurrentSession = () => {
    if (getAuthenticationGeneration() !== generation) throw new Error('Sessiya o‘zgargan. Amalni qayta boshlang.');
  };
  const url = `${BASE_URL}${endpoint}`;
  let body = options.body;
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData;
  if (body && !isFormData && typeof body === 'object' && !(body instanceof Blob)) {
    body = JSON.stringify(body);
  }
  const headers = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(options.headers || {}),
  };

  const isPublicAuth = endpoint.startsWith('/auth/admin-login') || endpoint.startsWith('/auth/password-reset') || endpoint.startsWith('/auth/token');
  // The answer that ends the previous sign-in removes its cookie. A new sign-in waits for it
  // (a few seconds at most), or a late answer could remove the new cookie instead.
  if (sessionEnding && endpoint.startsWith('/auth/admin-login')) {
    await Promise.race([sessionEnding, new Promise(resolve => setTimeout(resolve, 4000))]);
  }
  // A new tab has the sign-in's cookie but no access token yet, and a browser's access token
  // is short: ask for one first, so the request leaves with its account and shop.
  if (usesCookieSession() && !isPublicAuth && getRefreshToken() && isTokenExpired(getAccessToken())) {
    try { await refreshAccessToken(); } catch { /* The request is answered as a guest's, or with 401. */ }
    assertCurrentSession();
  }

  const userId = parseJwt(getAccessToken())?.user_id;
  const tenantStorageKey = userId ? `ilbi_active_tenant:${userId}` : null;
  const activeTenantId = tenantStorageKey
    ? sessionStore.getItem(tenantStorageKey) || localStore.getItem(tenantStorageKey)
    : null;
  if (activeTenantId && !options.skipTenant && !endpoint.startsWith('/auth/') && !endpoint.startsWith('/tenants/my/')) {
    headers['X-Tenant-ID'] = activeTenantId;
  }

  const token = getAccessToken();
  if (typeof window !== 'undefined' && window.ilbiDesktop && token && !parseJwt(token)?.desktop_device) {
    headers['X-ILBI-Cloud-Session'] = 'true';
  }
  // Tells the server that a browser signs in: the refresh token then goes to an HttpOnly cookie.
  if (usesCookieSession() && endpoint.startsWith('/auth/')) Object.assign(headers, WEB_SESSION_HEADER);
  if (token && !isPublicAuth && !headers['Authorization']) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const timeoutMs = options.timeoutMs ?? (isFormData || options.responseType === 'blob' ? TRANSFER_TIMEOUT_MS : REQUEST_TIMEOUT_MS);

  try {
    return await withDeadline(async signal => {
      const config = {
        ...options,
        body,
        headers,
        signal,
      };
      let response = await fetch(url, config);
      assertCurrentSession();

      const isAuthRoute = endpoint.startsWith('/auth/admin-login')
        || endpoint.startsWith('/auth/token') || endpoint.startsWith('/auth/password-reset');
      if (response.status === 401 && !options._retry && !isAuthRoute) {
        if (String(parseJwt(getAccessToken())?.user_id) !== String(parseJwt(token)?.user_id)) {
          throw new Error('Hisob o‘zgargan. Amalni qayta boshlang.');
        }
        const refreshed = getAccessToken() !== token && !isTokenExpired(getAccessToken())
          ? getAccessToken() : await refreshAccessToken();
        assertCurrentSession();
        headers.Authorization = `Bearer ${refreshed}`;
        response = await fetch(url, { ...config, headers });
        assertCurrentSession();
        if (response.status === 401 && getAccessToken() === refreshed) {
          clearTokens();
          window.dispatchEvent(new CustomEvent('auth:logout', { detail: { reason: 'expired' } }));
        }
      }

      const result = await handleResponse(response, options.responseType, options.body);
      assertCurrentSession();
      return result;
    }, { signal: options.signal, timeoutMs, write: isWriteMethod(options.method) && !endpoint.startsWith('/auth/admin-login') });
  } catch (error) {
    const currentTenant = tenantStorageKey ? sessionStore.getItem(tenantStorageKey) || localStore.getItem(tenantStorageKey) : null;
    if (generation === getAuthenticationGeneration() && currentTenant === activeTenantId) reportRequestValidation(error, validation);
    throw error;
  }
}

// -------------------------------------------------------------
// Specialized API Endpoints (Complete ILBI v0.9 API Coverage)
// -------------------------------------------------------------

export const authApi = {
  // Where the account is signed in: `{ sessions, history, idle_minutes }`.
  sessions: () => request('/auth/sessions/', { skipTenant: true }),
  endSession: (id) => request(`/auth/sessions/${id}/end/`, { method: 'POST', skipTenant: true }),
  endOtherSessions: () => request('/auth/sessions/end-others/', { method: 'POST', skipTenant: true }),

  adminLogin: (username, password) =>
    request('/auth/admin-login/', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),

  telegramStatus: (login_ticket) =>
    request('/auth/admin-login/telegram-status/', {
      method: 'POST',
      body: JSON.stringify({ login_ticket }),
    }),

  sendTelegramOtp: (login_ticket) =>
    request('/auth/admin-login/send-otp/', {
      method: 'POST',
      body: JSON.stringify({ login_ticket }),
    }),

  verifyOtp: (login_ticket, verification_code) =>
    request('/auth/admin-login/verify-otp/', {
      method: 'POST',
      body: JSON.stringify({ login_ticket, verification_code }),
    }),

  passwordResetRequest: (identifier) => {
    const ident = (typeof identifier === 'string' ? identifier : identifier?.email || identifier?.login || '').trim();
    const payload = ident.includes('@') ? { email: ident, login: ident } : { login: ident };
    return request('/auth/password-reset/request/', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  // The first call answers 428 "otp_required" after sending a Telegram code;
  // the second one repeats it with verification_code.
  changePasswordWithOld: ({ login, old_password, new_password, verification_code }) =>
    request('/auth/password-reset/change-with-old/', {
      method: 'POST',
      body: JSON.stringify({ login, old_password, new_password, ...(verification_code ? { verification_code } : {}) }),
    }),

  // The link token is a credential: it travels in the body, never in a URL
  // that proxies and access logs record.
  passwordResetVerify: (token) =>
    request('/auth/password-reset/verify/', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),

  passwordResetConfirm: (data) =>
    request('/auth/password-reset/confirm/', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  passwordResetResume: (token) =>
    request('/auth/password-reset/resume/', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),

  getProfile: () => request('/auth/me/'),

  updateProfile: (data) =>
    request('/auth/profile/', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  changePassword: (old_password, new_password) =>
    request('/auth/change-password/', {
      method: 'POST',
      body: JSON.stringify({ old_password, new_password }),
    }),

  uploadAvatar: (formData) =>
    request('/auth/profile/avatar/', {
      method: 'POST',
      body: formData,
    }),

  deleteAvatar: () =>
    request('/auth/profile/avatar/', {
      method: 'DELETE',
    }),

  unban: (target_user_id) =>
    request('/auth/unban/', {
      method: 'POST',
      body: JSON.stringify({ target_user_id }),
    }),

  acceptTerms: () =>
    request('/auth/accept-terms/', {
      method: 'POST',
    }),
};

export const docsApi = {
  getDocsList: () => request('/docs/'),
  getDoc: (docKey) => request(`/docs/?doc=${encodeURIComponent(docKey)}`),
  updateDoc: (docKey, content) =>
    request('/docs/', {
      method: 'PUT',
      body: JSON.stringify({ doc: docKey, content }),
    }),
};

export const analyticsApi = {
  getDashboard: (period = 'today', startDate = null, endDate = null, tenantId = null, options = {}) => {
    let q = `?period=${period}`;
    if (period === 'custom' && startDate && endDate) {
      q += `&start_date=${startDate}&end_date=${endDate}`;
    }
    if (tenantId) {
      q += `&tenant_id=${tenantId}`;
    }
    return request(`/analytics/dashboard/${q}`, options);
  },
  // Day-by-day summary (F-27): { date_from, date_to, currency }.
  getDailySummary: (params = {}, options = {}) => request(`/analytics/daily-summary/?${queryString(params)}`, options),
  exportDailySummary: (params = {}) => request(`/analytics/daily-summary/export/?${queryString(params)}`, { responseType: 'blob' }),
  getPeriodReport: (params = {}, options = {}) => request(`/analytics/period-report/?${queryString(params)}`, options),
  exportPeriodReport: (params = {}) => request(`/analytics/period-report/export/?${queryString(params)}`, { responseType: 'blob' }),
};

// Warehouse analysis: kind is reorder, balance, abc, oos, frozen or unsold.
// Money and supplier names come only to people allowed to see them.
export const stockAnalysisApi = {
  get: (kind, params = {}, options = {}) => request(`/analytics/stock/${kind}/?${queryString(params)}`, options),
  exportExcel: (kind, params = {}) => request(`/analytics/stock/${kind}/export/?${queryString(params)}`, { responseType: 'blob' }),
  // Stock norms (F-09): a product's minimum and delivery days, and the shop's planning rule.
  getNorm: (variantId, options = {}) => request(`/inventory/stock-norms/${variantId}/`, options),
  saveNorm: (variantId, data) => request(`/inventory/stock-norms/${variantId}/`, { method: 'PUT', body: JSON.stringify(data) }),
  getSettings: (options = {}) => request('/inventory/stock-norms/settings/', options),
  saveSettings: data => request('/inventory/stock-norms/settings/', { method: 'PATCH', body: JSON.stringify(data) }),
};

// Sale prices (F-13): the revaluation table, saving it, and the history of every change.
export const pricesApi = {
  table: (params = {}, options = {}) => request(`/catalog/prices/?${queryString(params)}`, options),
  revalue: data => request('/catalog/prices/revalue/', { method: 'POST', body: JSON.stringify(data) }),
  history: (params = {}, options = {}) => request(`/catalog/prices/history/?${queryString(params)}`, options),
};

// Bundles (F-12): a bundle's recipe. Assembling and taking apart go through the warehouse
// documents (inventoryApi), since that is what moves the stock.
export const bundlesApi = {
  list: (params = {}, options = {}) => request(`/catalog/bundles/?${queryString(params)}`, options),
  create: data => request('/catalog/bundles/', { method: 'POST', body: JSON.stringify(data) }),
  update: (id, data) => request(`/catalog/bundles/${id}/`, { method: 'PATCH', body: JSON.stringify(data) }),
  remove: id => request(`/catalog/bundles/${id}/`, { method: 'DELETE' }),
};

// F-28, F-07: product cards and label scales (live-only on the desktop).
export const cardsApi = {
  get: (variantId) => request(`/catalog/cards/${variantId}/`),
  update: (variantId, data) => request(`/catalog/cards/${variantId}/`, { method: 'PATCH', body: JSON.stringify(data) }),
  scale: () => request('/catalog/cards/scale/'),
  updateScale: (data) => request('/catalog/cards/scale/', { method: 'PATCH', body: JSON.stringify(data) }),
  exportScale: (turi = 'xlsx') => request(`/catalog/cards/scale/export/?turi=${turi}`, { responseType: 'blob' }),
};

export const tenantApi = {
  getEmployeePermissions: (tenantId) => request(`/tenants/${tenantId}/employees/permissions/`),
  getMyTenants: () => request('/tenants/my/'),
  getMyPausedTenants: () => request('/tenants/my/paused/'),
  createMyTenant: (data) => request('/tenants/my/', {
    method: 'POST',
    body: JSON.stringify(data),
  }),
  bindMyTenantSellerProfile: (tenantId, sellerProfileId) => request(`/tenants/my/${tenantId}/seller-profile/`, {
    method: 'PATCH',
    body: JSON.stringify({ seller_profile_id: sellerProfileId || null }),
  }),
  getSellerProfiles: () => request('/tenants/seller-profiles/'),
  getSellerProfilesForReview: (params = {}) => {
    const query = new URLSearchParams();
    for (const key of ['status', 'q', 'page', 'page_size']) {
      if (params[key] !== undefined && params[key] !== null && params[key] !== '') {
        query.set(key, String(params[key]));
      }
    }
    return request(`/tenants/seller-profiles/review/${query.size ? `?${query}` : ''}`);
  },
  reviewSellerProfile: (id, data) => request(`/tenants/seller-profiles/${id}/review/`, {
    method: 'POST',
    body: JSON.stringify(data),
  }),
  getTransferTargets: () => request('/tenants/current/transfer-targets/'),
  createSellerProfile: (data) => request('/tenants/seller-profiles/', {
    method: 'POST',
    body: JSON.stringify(data),
  }),
  updateSellerProfile: (id, data) => request(`/tenants/seller-profiles/${id}/`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  }),
  getTenants: (params = {}, options = {}) => {
    const query = new URLSearchParams(params).toString();
    return request(`/tenants/${query ? `?${query}` : ''}`, options);
  },
  createTenant: (data) =>
    request('/tenants/', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  resendOwnerInvite: (id) => request(`/tenants/${id}/resend-owner-invite/`, {
    method: 'POST',
  }),
  updateTenant: (id, data) =>
    request(`/tenants/${id}/`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  changeOwner: (id, payload) =>
    request(`/tenants/${id}/change-owner/`, {
      method: 'POST',
      body: JSON.stringify(
        typeof payload === 'object' && payload !== null
          ? payload
          : { new_owner_id: payload }
      ),
    }),
  activateTenant: (id) =>
    request(`/tenants/${id}/activate/`, {
      method: 'POST',
    }),
  deactivateTenant: (id) =>
    request(`/tenants/${id}/deactivate/`, {
      method: 'POST',
    }),
  // Deleting a shop for good (platform administrator, paused shops only).
  getTenantPurgePreview: (id) => request(`/tenants/${id}/purge/`),
  purgeTenant: (id, { admin_password, confirm_name, reason }) =>
    request(`/tenants/${id}/purge/`, { method: 'POST', body: JSON.stringify({ admin_password, confirm_name, reason }) }),
  getDeletedTenants: () => request('/tenants/deleted/'),
  hireEmployee: (tenantId, data) =>
    request(`/tenants/${tenantId}/employees/hire/`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getEmployees: (tenantId, params = {}) => {
    const query = new URLSearchParams(params).toString();
    return request(`/tenants/${tenantId}/employees/${query ? `?${query}` : ''}`);
  },
  updateEmployee: (tenantId, employeeId, data) =>
    request(`/tenants/${tenantId}/employees/${employeeId}/`, { method: 'PATCH', body: JSON.stringify(data) }),
  resendEmployeeInvite: (tenantId, employeeId) =>
    request(`/tenants/${tenantId}/employees/${employeeId}/resend-invite/`, { method: 'POST' }),
  setEmployeeBlocked: (tenantId, employeeId, blocked, reason) =>
    request(`/tenants/${tenantId}/employees/${employeeId}/account-status/`, { method: 'POST', body: JSON.stringify({ blocked, reason }) }),
  archiveEmployee: (tenantId, employeeId, reason) =>
    request(`/tenants/${tenantId}/employees/${employeeId}/`, { method: 'DELETE', body: JSON.stringify({ reason }) }),
  restoreEmployee: (tenantId, employeeId, reason) =>
    request(`/tenants/${tenantId}/employees/${employeeId}/restore/`, { method: 'POST', body: JSON.stringify({ reason }) }),
  // The owner's deputy (o‘rinbosar): the owner appoints with their password; the owner or the platform ends it.
  appointDeputy: (tenantId, employeeId, password) =>
    request(`/tenants/${tenantId}/employees/${employeeId}/deputy/`, { method: 'POST', body: JSON.stringify({ password }) }),
  revokeDeputy: (tenantId, employeeId, reason) =>
    request(`/tenants/${tenantId}/employees/${employeeId}/deputy/`, { method: 'DELETE', body: JSON.stringify({ reason }) }),
  fireEmployee: (tenantId, targetUserId) =>
    request(`/tenants/${tenantId}/employees/fire/`, {
      method: 'POST',
      body: JSON.stringify({ target_user_id: targetUserId }),
    }),
  getCurrentTenant: (params = {}, options = {}) => {
    const q = params.tenant_id ? `?tenant_id=${params.tenant_id}` : '';
    return request(`/tenants/current/${q}`, {
      ...options,
      ...(params.tenant_id ? { skipTenant: true, headers: { ...options.headers, 'X-Tenant-ID': String(params.tenant_id) } } : {}),
    });
  },
  updateCurrentTenant: (data, params = {}) => {
    const q = params.tenant_id ? `?tenant_id=${params.tenant_id}` : '';
    return request(`/tenants/current/${q}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    });
  },
  testTelegram: (data = {}) =>
    request('/tenants/current/test-telegram/', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  sendDailyReportNow: (data = {}) =>
    request('/tenants/current/send-report-now/', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  sendLowStockReportNow: (data = {}) =>
    request('/tenants/current/send-low-stock-report-now/', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
};

export const catalogApi = {
  getImportTemplate: () => request('/catalog/import/template/', { responseType: 'blob' }),
  previewImport: (body) => request('/catalog/import/preview/', { method: 'POST', body }),
  commitImport: (id) => request(`/catalog/import/${id}/commit/`, { method: 'POST' }),
  generateBarcode: (id, params = {}) =>
    request(`/catalog/variants/${id}/barcode/${params?.force ? '?force=true' : ''}`, {
      method: 'POST',
      body: Object.keys(params).length ? JSON.stringify(params) : undefined,
    }),
  // A free in-store barcode for a goods card being filled in; nothing is saved.
  newBarcode: () => request('/catalog/barcodes/new/', { method: 'POST' }),
  getCategories: () => request('/catalog/categories/'),
  createCategory: (data) =>
    request('/catalog/categories/', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateCategory: (id, data) =>
    request(`/catalog/categories/${id}/`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  deleteCategory: (id) =>
    request(`/catalog/categories/${id}/`, {
      method: 'DELETE',
    }),
  // Moving a whole category to the other currency at a rate (owner or deputy, live server only).
  previewCurrencyConversion: (id, params) =>
    request(`/catalog/currency-conversion/${id}/?${queryString(params)}`),
  convertCategoryCurrency: (id, data) =>
    request(`/catalog/currency-conversion/${id}/`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  createProduct: (data) =>
    request('/catalog/products/', {
      method: 'POST',
      body: data instanceof FormData ? data : JSON.stringify(data),
    }),
  getProduct: (id) => request(`/catalog/products/${id}/`),
  updateProduct: (id, data) =>
    request(`/catalog/products/${id}/`, {
      method: 'PATCH',
      body: data instanceof FormData ? data : JSON.stringify(data),
    }),
  deleteProduct: (id) =>
    request(`/catalog/products/${id}/`, {
      method: 'DELETE',
    }),
  archiveProduct: (id) =>
    request(`/catalog/products/${id}/archive/`, {
      method: 'POST',
    }),
  unarchiveProduct: (id) =>
    request(`/catalog/products/${id}/unarchive/`, {
      method: 'POST',
    }),
  uploadProductImage: (productId, formData) =>
    request(`/catalog/products/${productId}/images/`, {
      method: 'POST',
      body: formData,
    }),
  deleteProductImage: (productId, imageId) =>
    request(`/catalog/products/${productId}/images/${imageId}/`, {
      method: 'DELETE',
    }),

  createVariant: (productId, data) =>
    request(`/catalog/products/${productId}/variants/`, {
      method: 'POST',
      body: data instanceof FormData ? data : JSON.stringify(data),
    }),
  getVariants: (params = {}, options = {}) => {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
    }
    const qs = query.toString();
    return request(`/catalog/variants/${qs ? `?${qs}` : ''}`, options);
  },
  updateVariant: (id, data) =>
    request(`/catalog/variants/${id}/`, {
      method: 'PATCH',
      body: data instanceof FormData ? data : JSON.stringify(data),
    }),
  archiveVariant: (id) =>
    request(`/catalog/variants/${id}/archive/`, {
      method: 'POST',
    }),
  unarchiveVariant: (id) =>
    request(`/catalog/variants/${id}/unarchive/`, {
      method: 'POST',
    }),
};

export const inventoryApi = {
  getSuppliers: () => request('/inventory/suppliers/'),
  getBatches: (params = {}, options = {}) => request(`/inventory/batches/?${queryString(params)}`, options),
  getStock: (pageOrParams = 1, search = '', options = {}) => {
    if (typeof pageOrParams === 'object' && pageOrParams !== null) {
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(pageOrParams)) {
        if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
      }
      const qs = query.toString();
      return request(`/inventory/stock/${qs ? `?${qs}` : ''}`, typeof search === 'object' ? search : options);
    }
    let q = `?page=${pageOrParams}`;
    if (search) q += `&search=${encodeURIComponent(search)}`;
    return request(`/inventory/stock/${q}`);
  },
  getStockDetail: (variantId) => {
    return request(`/inventory/stock/${variantId}/`);
  },
  getMovements: (pageOrParams = 1, options = {}) => {
    const params = typeof pageOrParams === 'object' ? pageOrParams : { page: pageOrParams };
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
    }
    return request(`/inventory/movements/?${query}`, options);
  },
  batchStockIntake: (data) =>
    request('/inventory/intake/batch/', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  adjustStock: (data) =>
    request('/inventory/adjust/', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  customerReturn: (data) =>
    request('/inventory/customer-return/', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  supplierReturn: (data) =>
    request('/inventory/supplier-return/', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  writeOff: (data) =>
    request('/inventory/write-off/', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getDeficits: (search = '') => {
    const q = search ? `?search=${encodeURIComponent(search)}` : '';
    return request(`/inventory/deficits/${q}`);
  },

  // Internal tenant-to-tenant stock movements (separate from B2B sales).
  getTransfers: (params = {}, options = {}) => request(`/inventory/transfers/?${queryString(params)}`, options),
  createTransfer: (data) =>
    request('/inventory/transfers/', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  // What receiving will do: goods the shop already has, the suggested category, its categories.
  getTransferReceivePlan: (id, options = {}) => request(`/inventory/transfers/${id}/receive-plan/`, options),
  acceptTransfer: (id, data) =>
    request(`/inventory/transfers/${id}/receive/`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  returnTransfer: (id, data) =>
    request(`/inventory/transfers/${id}/return/`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  closeTransferDiscrepancy: (id, reason) =>
    request(`/inventory/transfers/${id}/close-discrepancy/`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
};

// Numbered multi-line warehouse documents (intake, supplier return, write-off).
// A draft changes no stock; completing it writes every line in one transaction.
export const documentsApi = {
  list: (params = {}, options = {}) => request(`/inventory/documents/?${queryString(params)}`, options),
  get: (id, options = {}) => request(`/inventory/documents/${id}/`, options),
  create: (data) => request('/inventory/documents/', { method: 'POST', body: JSON.stringify(data) }),
  update: (id, data) => request(`/inventory/documents/${id}/`, { method: 'PATCH', body: JSON.stringify(data) }),
  complete: (id, idempotencyKey) => request(`/inventory/documents/${id}/complete/`, {
    method: 'POST', body: JSON.stringify(idempotencyKey ? { idempotency_key: idempotencyKey } : {}),
  }),
  cancel: (id, reason = '') => request(`/inventory/documents/${id}/cancel/`, {
    method: 'POST', body: JSON.stringify({ reason }),
  }),
  exportExcel: (id) => request(`/inventory/documents/${id}/export/`, { responseType: 'blob' }),
  // «Tovar qabul qilish»: an empty Excel sheet to fill, and a filled one read back as lines (nothing is saved).
  intakeTemplate: () => request('/inventory/documents/intake-template/', { responseType: 'blob' }),
  intakeImport: (file) => {
    const data = new FormData();
    data.append('file', file);
    return request('/inventory/documents/intake-import/', { method: 'POST', body: data });
  },
};

// Stocktakes ("inventarizatsiya"): counting into a draft, the uncounted list and Excel.
// Creating, completing, cancelling and the act's export use documentsApi.
export const stocktakesApi = {
  open: (options = {}) => request('/inventory/documents/open-stocktakes/', options),
  counts: (id, params = {}, options = {}) => request(`/inventory/documents/${id}/counts/?${queryString(params)}`, options),
  count: (id, data) => request(`/inventory/documents/${id}/counts/`, { method: 'POST', body: JSON.stringify(data) }),
  removeCount: (id, lineId) => request(`/inventory/documents/${id}/counts/${lineId}/`, { method: 'DELETE' }),
  uncounted: (id, params = {}, options = {}) => request(`/inventory/documents/${id}/uncounted/?${queryString(params)}`, options),
  zeroUncounted: (id) => request(`/inventory/documents/${id}/uncounted/zero/`, { method: 'POST', body: JSON.stringify({}) }),
  importCounts: (id, file, mode = 'set') => {
    const data = new FormData();
    data.append('file', file);
    data.append('mode', mode);
    return request(`/inventory/documents/${id}/import/`, { method: 'POST', body: data });
  },
  template: (id) => request(`/inventory/documents/${id}/count-template/`, { responseType: 'blob' }),
};

// The shop's supplier cards (name, phones, STIR, legal details).
export const suppliersApi = {
  list: (params = {}, options = {}) => request(`/inventory/supplier-directory/?${queryString(params)}`, options),
  get: (id, options = {}) => request(`/inventory/supplier-directory/${id}/`, options),
  create: (data) => request('/inventory/supplier-directory/', { method: 'POST', body: JSON.stringify(data) }),
  update: (id, data) => request(`/inventory/supplier-directory/${id}/`, { method: 'PATCH', body: JSON.stringify(data) }),
  setActive: (id, isActive) => request(`/inventory/supplier-directory/${id}/active/`, {
    method: 'POST', body: JSON.stringify({ is_active: isActive }),
  }),
  historyNames: (options = {}) => request('/inventory/supplier-directory/history/', options),
  importHistory: () => request('/inventory/supplier-directory/history/', { method: 'POST', body: JSON.stringify({}) }),
  // What the shop owes suppliers (needs catalog.view_cost_price).
  summary: (options = {}) => request('/inventory/supplier-directory/summary/', options),
  ledger: (id, params = {}, options = {}) => request(`/inventory/supplier-directory/${id}/ledger/?${queryString(params)}`, options),
  exportLedger: (id, params = {}) => request(`/inventory/supplier-directory/${id}/ledger/export/?${queryString(params)}`, { responseType: 'blob' }),
  pay: (id, data) => request(`/inventory/supplier-directory/${id}/payments/`, { method: 'POST', body: JSON.stringify(data) }),
  correct: (id, data) => request(`/inventory/supplier-directory/${id}/corrections/`, { method: 'POST', body: JSON.stringify(data) }),
};

// Xodimlar oyligi: pay terms, the month's sheet, bonuses and fines, advances and pay. Cloud only;
// the desktop forwards it live. Writes carry a one-time request_key so a retry is never paid twice.
export const payrollApi = {
  sheet: (params = {}, options = {}) => request(`/payroll/sheet/?${queryString(params)}`, options),
  closeMonth: month => request(`/payroll/months/${month}/close/`, { method: 'POST', body: JSON.stringify({}) }),
  reopenMonth: (month, reason) => request(`/payroll/months/${month}/reopen/`, { method: 'POST', body: JSON.stringify({ reason }) }),
  employees: (options = {}) => request('/payroll/employees/', options),
  employee: (id, options = {}) => request(`/payroll/employees/${id}/`, options),
  setTerm: (id, data) => request(`/payroll/employees/${id}/terms/`, { method: 'POST', body: JSON.stringify(data) }),
  deleteTerm: termId => request(`/payroll/terms/${termId}/`, { method: 'DELETE' }),
  setDays: (id, data) => request(`/payroll/employees/${id}/days/`, { method: 'POST', body: JSON.stringify(data) }),
  adjust: (id, data) => request(`/payroll/employees/${id}/adjustments/`, { method: 'POST', body: JSON.stringify(data) }),
  pay: (id, data) => request(`/payroll/employees/${id}/payments/`, { method: 'POST', body: JSON.stringify(data) }),
  correct: (id, data) => request(`/payroll/employees/${id}/corrections/`, { method: 'POST', body: JSON.stringify(data) }),
  entries: (params = {}, options = {}) => request(`/payroll/entries/?${queryString(params)}`, options),
  mine: (params = {}, options = {}) => request(`/payroll/me/?${queryString(params)}`, options),
};

export const salesApi = {
  getSales: (pageOrParams = 1, search = '', options = {}) => {
    const params = typeof pageOrParams === 'object' ? pageOrParams : { page: pageOrParams, search };
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
    }
    return request(`/sales/?${query}`, typeof search === 'object' ? search : options);
  },
  getSaleDetail: (id, options = {}) => request(`/sales/${id}/`, options),
  rotateReceiptToken: (id) => request(`/sales/${id}/receipt-token/rotate/`, { method: 'POST' }),
  getPublicReceipt: (token) =>
    request(`/sales/public/receipt/${encodeURIComponent(token)}/`),
  createSale: (saleData) =>
    request('/sales/', {
      method: 'POST',
      body: JSON.stringify(saleData),
    }),
  voidSale: (saleId, reason) =>
    request(`/sales/${saleId}/void/`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  voidSaleItem: (saleItemId, payload) => {
    const body = typeof payload === 'string' ? { reason: payload, quantity: 1 } : payload;
    return request(`/sales/items/${saleItemId}/void/`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  getCounterparties: (params = {}, options = {}) => request(
    `/sales/counterparties/?${queryString(typeof params === 'string' ? { search: params } : params)}`, options,
  ),
  createCounterparty: (data) =>
    request('/sales/counterparties/', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getCounterpartyImportTemplate: () => request('/sales/counterparties/import/template/', { responseType: 'blob' }),
  previewCounterpartyImport: (body) => request('/sales/counterparties/import/preview/', { method: 'POST', body }),
  commitCounterpartyImport: (id) => request(`/sales/counterparties/import/${id}/commit/`, { method: 'POST' }),
  getCounterparty: (id, options = {}) => request(`/sales/counterparties/${id}/`, options),
  updateCounterparty: (id, data) =>
    request(`/sales/counterparties/${id}/`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  // DELETE on the customer only archives it (history kept, can be restored).
  deleteCounterparty: (id) =>
    request(`/sales/counterparties/${id}/`, {
      method: 'DELETE',
    }),
  restoreCounterparty: (id) =>
    request(`/sales/counterparties/${id}/`, {
      method: 'PATCH',
      body: JSON.stringify({ is_active: true }),
    }),
  // Delete for good (owner or deputy): GET says what would happen, POST does it.
  getCounterpartyDeletePlan: (id, options = {}) => request(`/sales/counterparties/${id}/delete/`, options),
  deleteCounterpartyForGood: (id) => request(`/sales/counterparties/${id}/delete/`, { method: 'POST' }),

  getCounterpartySales: (counterpartyId, params = {}, options = {}) => {
    const qs = new URLSearchParams(params).toString();
    return request(`/sales/counterparties/${counterpartyId}/sales/${qs ? '?' + qs : ''}`, options);
  },
  // Nasiya daftari: every customer's payments, filtered like its Excel file (sales/debt-payments/export/).
  getDebtPaymentJournal: (params = {}, options = {}) => request(`/sales/debt-payments/?${queryString(params)}`, options),
  getCounterpartyPayments: (id, params = { page: 1 }, options = {}) => request(
    `/sales/counterparties/${id}/payments/?${queryString(typeof params === 'object' ? params : { page: params })}`, options,
  ),
  recordDebtPayment: (counterpartyId, data) =>
    request(`/sales/counterparties/${counterpartyId}/payments/`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  correctDebtPayment: (counterpartyId, data) =>
    request(`/sales/counterparties/${counterpartyId}/payments/correct/`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  // The previous program's receipts, a read-only archive. Cloud only; the desktop forwards it live.
  getLegacySales: (params = {}, options = {}) => request(`/sales/legacy-sales/?${queryString(params)}`, options),
  getLegacySale: (id, options = {}) => request(`/sales/legacy-sales/${id}/`, options),
  importLegacySales: receipts =>
    request('/sales/legacy-sales/import/', { method: 'POST', body: JSON.stringify({ receipts }) }),
  // Credit (nasiya) limit, F-30. Kept in the cloud only; the desktop forwards it live.
  getDebtLimit: (counterpartyId, options = {}) => request(`/sales/debt-limits/${counterpartyId}/`, options),
  setDebtLimit: (counterpartyId, limitUzs) =>
    request(`/sales/debt-limits/${counterpartyId}/`, {
      method: 'PUT',
      body: JSON.stringify({ limit_uzs: limitUzs }),
    }),
  removeDebtLimit: (counterpartyId) => request(`/sales/debt-limits/${counterpartyId}/`, { method: 'DELETE' }),
  // Till settings (where sale and debt messages go, discount limit). Cloud only; the desktop forwards them live.
  getPosSettings: (options = {}) => request('/sales/pos-settings/', options),
  updatePosSettings: (data) =>
    request('/sales/pos-settings/', {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  // Promotions (F-11). The list is kept in the cloud (the desktop forwards it live); the till's
  // list and its cart quote are answered by the register itself from what the cloud last sent.
  getPromotions: (params = {}, options = {}) => request(`/sales/promotions/?${queryString(params)}`, options),
  createPromotion: (data) => request('/sales/promotions/', { method: 'POST', body: JSON.stringify(data) }),
  updatePromotion: (id, data) => request(`/sales/promotions/${id}/`, { method: 'PATCH', body: JSON.stringify(data) }),
  deletePromotion: (id) => request(`/sales/promotions/${id}/`, { method: 'DELETE' }),
  getTillPromotions: (options = {}) => request('/sales/pos-promotions/', options),
  quotePromotions: (items, options = {}) => request(`/sales/pos-promotions/quote/?${queryString({ items })}`, options),
  // Bonus points (F-10). Balances live in the cloud only, so the desktop forwards the whole
  // prefix live and a receipt paid with points is rung up live.
  getBonusRules: (options = {}) => request('/sales/bonus/rules/', options),
  createBonusRule: (data) => request('/sales/bonus/rules/', { method: 'POST', body: JSON.stringify(data) }),
  updateBonusRule: (id, data) => request(`/sales/bonus/rules/${id}/`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteBonusRule: (id) => request(`/sales/bonus/rules/${id}/`, { method: 'DELETE' }),
  updateBonusSettings: (data) => request('/sales/bonus/settings/', { method: 'PATCH', body: JSON.stringify(data) }),
  getBonusReport: (params = {}, options = {}) => request(`/sales/bonus/report/?${queryString(params)}`, options),
  exportBonusReport: (params = {}) => request(`/sales/bonus/report/export/?${queryString(params)}`, { responseType: 'blob' }),
  getBonusCustomer: (id, params = {}, options = {}) => request(`/sales/bonus/customer/${id}/?${queryString(params)}`, options),
  correctBonus: (id, data) => request(`/sales/bonus/customer/${id}/`, { method: 'POST', body: JSON.stringify(data) }),
  getTillBonus: (params = {}, options = {}) => request(`/sales/bonus/pos/?${queryString(params)}`, options),
  quoteDebtAdjustment: (counterpartyId, data) => request(`/sales/counterparties/${counterpartyId}/payments/adjustment-quote/`, { method: 'POST', body: data }),
  commitDebtAdjustment: (counterpartyId, data) => request(`/sales/counterparties/${counterpartyId}/payments/adjust/`, { method: 'POST', body: data }),

  getB2BInbox: (params = {}, options = {}) => request(`/sales/b2b/inbox/?${queryString(params)}`, options),
  acceptB2B: (saleId, itemsPayload) =>
    request(`/sales/b2b/${saleId}/accept/`, {
      method: 'POST',
      body: JSON.stringify(itemsPayload || { items: [] }),
    }),
  rejectB2B: (saleId, reason) =>
    request(`/sales/b2b/${saleId}/reject/`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  receiveB2BReturn: (saleId, payload) =>
    request(`/sales/b2b/${saleId}/returns/receive/`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  closeB2BReturnDiscrepancy: (saleId, payload) =>
    request(`/sales/b2b/${saleId}/returns/close-discrepancy/`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getNotifications: (params = {}, options = {}) => request(`/sales/notifications/?${queryString(params)}`, options),
  markAllNotificationsRead: () => request('/sales/notifications/read-all/', { method: 'POST' }),
  markNotificationRead: (id) =>
    request(`/sales/notifications/${id}/read/`, {
      method: 'POST',
    }),
  clearAllNotifications: () =>
    request('/sales/notifications/', {
      method: 'DELETE',
    }),
  deleteNotification: (id) =>
    request(`/sales/notifications/${id}/`, {
      method: 'DELETE',
    }),
};

export const cashboxApi = {
  openShift: (data) => request('/cashbox/shift/open/', { method: 'POST', body: data }),
  getCurrentShift: (params = {}, options = {}) => request(`/cashbox/shift/current/?${queryString(typeof params === 'object' ? params : {})}`, options),
  closeShift: (data) =>
    request('/cashbox/shift/close/', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getExpenses: (params = {}, options = {}) => request(`/cashbox/expenses/?${queryString(params)}`, options),
  createExpense: (data) =>
    request('/cashbox/expenses/', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getIncome: (params = {}, options = {}) => request(`/cashbox/income/?${queryString(params)}`, options),
  createIncome: (data) =>
    request('/cashbox/income/', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  getReports: (params = { page: 1 }, options = {}) => request(
    `/cashbox/reports/?${queryString(typeof params === 'object' ? params : { page: params })}`, options,
  ),
  getReportDetail: (id) => request(`/cashbox/reports/${id}/`),
};

export const auditApi = {
  getHistory: (params = {}, options = {}) => request(`/audit/history/?${queryString(params)}`, options),
  getHistoryDetail: (source, id, params = {}, options = {}) => request(
    `/audit/history/${encodeURIComponent(source)}/${id}/?${queryString(params)}`, options,
  ),
  getLogs: (params = {}) => {
    const query = new URLSearchParams();
    if (params.page) query.append('page', params.page);
    if (params.action) query.append('action', params.action);
    if (params.actor) query.append('actor', params.actor);
    if (params.target_model) query.append('target_model', params.target_model);
    if (params.tenant_id) query.append('tenant_id', params.tenant_id);
    const qs = query.toString();
    return request(`/audit/logs/${qs ? `?${qs}` : ''}`);
  },
};
