// Synthetic platform API for tests/platformAlerts.browser.mjs. Installed after installAuthFixture
// (role platform_admin): it answers the platform settings routes and hands the rest on. It checks
// a saved value like the server does (a group needs a negative chat ID). No real API is called.
export function installPlatformAlertsFixture() {
  const kinds = [
    { key: 'errors', label: 'Server xatoliklari' },
    { key: 'health', label: 'Platforma holati' },
    { key: 'releases', label: 'Yangi versiya' },
    { key: 'security', label: 'Xavfsizlik' },
    { key: 'reviews', label: 'Sotuvchi profillari' },
    { key: 'daily_summary', label: 'Kunlik platforma hisoboti' },
  ];
  const qa = window.platformAlertsQA = {
    requests: [], saves: [], tests: 0,
    settings: { target: 'personal', group_chat_id: '', errors: true, health: true, releases: true, security: true, reviews: true, daily_summary: true, daily_summary_time: '09:00', saved: false },
  };
  const previous = window.fetch;
  window.fetch = async (input, options = {}) => {
    const url = new URL(input, location.origin);
    const path = url.pathname, method = options.method || 'GET';
    const body = typeof options.body === 'string' ? JSON.parse(options.body) : null;
    const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
    const view = () => ({ ...qa.settings, kinds, personal_linked: true, bot_configured: true });
    if (path === '/api/v1/support/settings/telegram/') {
      return json({ enabled: true, target: 'personal', group_chat_id: '', personal_linked: true, bot_configured: true });
    }
    if (path === '/api/v1/platform/alerts/settings/') {
      qa.requests.push({ method, path, body });
      if (method === 'PUT') {
        qa.saves.push(body);
        if (body.target !== 'personal' && !/^-[1-9][0-9]*$/.test(body.group_chat_id || '')) {
          return json({ group_chat_id: ['Guruhning manfiy raqamli chat ID sini kiriting.'] }, 400);
        }
        qa.settings = { ...body, saved: true };
      }
      return json(view());
    }
    if (path === '/api/v1/platform/alerts/test/') {
      qa.requests.push({ method, path, body });
      qa.tests += 1;
      return json({ detail: 'Sinov xabari yuborish navbatiga qo‘yildi.' }, 202);
    }
    return previous(input, options);
  };
}
