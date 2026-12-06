/** Explicit synthetic till settings and cart reports (F-16). Nothing leaves the phone in design preview. */
export function createPreviewCartAlerts() {
  const settings = { cart_alert_target: 'none', can_manage: true, owner_telegram_linked: false, telegram_group_set: false };
  const alerts = new Map<string, { reason: string; items: { quantity: number; unit_price: number }[] }>();
  return (url: URL, method: string, body: any): { handled: boolean; data?: any } => {
    if (url.pathname === '/sales/pos-settings/' && ['GET', 'PATCH'].includes(method)) {
      if (method === 'PATCH') {
        if (!['none', 'personal', 'group', 'both'].includes(body?.cart_alert_target)) throw Object.assign(Error('Xabar manzili noto‘g‘ri tanlangan.'), { status: 400 });
        settings.cart_alert_target = body.cart_alert_target;
      }
      return { handled: true, data: { ...settings, _preview: true } };
    }
    if (url.pathname === '/sales/cart-alerts/' && method === 'POST') {
      if (typeof body?.client_key !== 'string' || !Array.isArray(body.items) || !body.items.length) throw Object.assign(Error('Savat ro‘yxati bo‘sh.'), { status: 400 });
      const known = alerts.has(body.client_key);
      if (!known) alerts.set(body.client_key, body);
      const total = body.items.reduce((sum: number, item: { quantity: number; unit_price: number }) => sum + Number(item.quantity) * Number(item.unit_price), 0);
      return { handled: true, data: { id: body.client_key, created: !known, total_uzs: total.toFixed(2), telegram: settings.cart_alert_target, _preview: true } };
    }
    return { handled: false };
  };
}
