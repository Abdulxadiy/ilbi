/** Explicit synthetic till settings (F-16 cart reports, F-03 discount limit). Nothing leaves the phone in design preview. */
export function createPreviewCartAlerts() {
  // The preview user is the shop's owner: they may give any discount, the limit is for staff.
  const settings = { cart_alert_target: 'none', can_manage: true, owner_telegram_linked: false, telegram_group_set: false,
    max_discount_percent: '10.00', can_give_discount: true, discount_limit_percent: null };
  const alerts = new Map<string, { reason: string; items: { quantity: number; unit_price: number }[] }>();
  return (url: URL, method: string, body: any): { handled: boolean; data?: any } => {
    if (url.pathname === '/sales/pos-settings/' && ['GET', 'PATCH'].includes(method)) {
      if (method === 'PATCH') {
        if (body?.max_discount_percent !== undefined) {
          const limit = String(body.max_discount_percent);
          if (!/^\d{1,3}(\.\d{1,2})?$/.test(limit) || Number(limit) > 100) throw Object.assign(Error('Foizni 0 dan 100 gacha kiriting.'), { status: 400 });
          settings.max_discount_percent = Number(limit).toFixed(2);
        } else {
          if (!['none', 'personal', 'group', 'both'].includes(body?.cart_alert_target)) throw Object.assign(Error('Xabar manzili noto‘g‘ri tanlangan.'), { status: 400 });
          settings.cart_alert_target = body.cart_alert_target;
        }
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
