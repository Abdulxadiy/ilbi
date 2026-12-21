// Where a notification's "Ochish" button leads. Older notifications were saved with addresses that
// are not pages of the web app (/sales/counterparties/11/, /sales/45/, /sales/b2b/inbox/,
// /workspace/reminders/3/), and an unknown address fell through to the landing page. Every
// notification is read here into a real page (with the record or tab it is about), a panel to
// open, or nothing at all: never an outside address.

/** Signed-in pages of the web app, as in App.jsx (tests/notificationTarget.test.js checks it). */
export const APP_ROUTES = [
  '/dashboard', '/accounts', '/pos', '/catalog', '/catalog/prices', '/catalog/bundles',
  '/sales/promotions', '/sales/bonus', '/sales/archive', '/inventory', '/inventory/transfers', '/inventory/receiving',
  '/inventory/receiving/:documentId', '/inventory/documents',
  '/inventory/documents/new/:kind', '/inventory/documents/:documentId', '/inventory/stocktakes',
  '/inventory/stocktakes/new', '/inventory/stocktakes/:documentId', '/inventory/analysis', '/suppliers', '/payroll', '/my-pay',
  '/sales', '/debts', '/b2b', '/shifts', '/reports', '/history', '/tenants', '/seller-profiles/review',
  '/my-tenants', '/employees', '/services', '/audit', '/profile', '/docs', '/support',
];

const routeExpressions = APP_ROUTES.map(route => new RegExp(`^${route.replace(/:[^/]+/g, '[^/]+')}/?$`));

export function isAppPath(link) {
  if (typeof link !== 'string' || !link.startsWith('/') || link.startsWith('//')) return false;
  const path = link.split(/[?#]/)[0];
  return routeExpressions.some(expression => expression.test(path));
}

const REMINDERS = { event: 'workspace_open_reminders' };
const b2b = tab => ({ url: '/b2b', state: { searchTab: tab } });

function byType(n) {
  const type = String(n.type || '');
  if (type === 'daily_z_report') {
    const id = String(n.title || '').match(/#(\d+)/)?.[1];
    return id ? { url: `/shifts?workspace_action=z_report&workspace_id=${id}` } : { url: '/shifts', state: { searchTab: 'reports' } };
  }
  if (type.startsWith('debt_')) return { url: '/debts' };
  if (type === 'low_stock_alert') return { url: '/inventory?workspace_action=low_stock' };
  if (type === 'b2b_transfer_request') return b2b('inbox');
  if (type.startsWith('b2b_')) return b2b('outgoing');
  if (type === 'support_message') return { url: '/support' };
  if (type.startsWith('workspace_')) return REMINDERS;
  return null;
}

/**
 * `{ url, state? }` to navigate to, `{ event }` to dispatch on window, or null when the
 * notification has nowhere to lead.
 */
export function notificationTarget(n) {
  if (!n) return null;
  const link = String(n.link || '').trim();
  const type = String(n.type || '');
  let match;
  if ((match = link.match(/^\/sales\/counterparties\/(\d+)\/?$/))) return { url: `/debts?workspace_id=${match[1]}` };
  if (/^\/sales\/b2b\/inbox\/?$/.test(link)) return b2b('inbox');
  if ((match = link.match(/^\/sales\/(\d+)\/?$/))) {
    if (!type.startsWith('b2b_')) return { url: `/sales?workspace_id=${match[1]}` };
    // The receiving shop was told its acceptance time ran out; every other B2B notice goes to the sender.
    return b2b(/qabul muddati/i.test(String(n.title || '')) ? 'inbox' : 'outgoing');
  }
  if (/^\/workspace\/reminders\/\d+\/?$/.test(link)) return REMINDERS;
  if (link === '/b2b' && type === 'b2b_transfer_request') return b2b('inbox');
  if (link === '/inventory' && type === 'low_stock_alert') return { url: '/inventory?workspace_action=low_stock' };
  if (link && isAppPath(link)) return { url: link };
  return byType(n);
}

/** Follow a notification: open its page or its panel. Returns false when it leads nowhere. */
export function openNotification(n, navigate) {
  const target = notificationTarget(n);
  if (!target) return false;
  if (target.event) window.dispatchEvent(new CustomEvent(target.event));
  else navigate(target.url, target.state ? { state: target.state } : undefined);
  return true;
}
