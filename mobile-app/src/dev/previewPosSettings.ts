/** Explicit synthetic till settings (where sale and debt messages go, F-03 discount limit). Nothing leaves the phone in design preview. */
export function createPreviewPosSettings() {
  // The preview user is the shop's owner: they may give any discount, the limit is for staff.
  const settings = { sale_message_target: 'both', debt_message_target: 'both', notify_on_sale: false, notify_on_debt: true,
    telegram_group_shared_with: [] as string[], cart_alert_target: 'none', can_manage: true, owner_telegram_linked: false, telegram_group_set: false,
    max_discount_percent: '10.00', can_give_discount: true, discount_limit_percent: null };
  return (url: URL, method: string, body: any): { handled: boolean; data?: any } => {
    if (url.pathname !== '/sales/pos-settings/' || !['GET', 'PATCH'].includes(method)) return { handled: false };
    if (method === 'PATCH') {
      if (body?.max_discount_percent !== undefined) {
        const limit = String(body.max_discount_percent);
        if (!/^\d{1,3}(\.\d{1,2})?$/.test(limit) || Number(limit) > 100) throw Object.assign(Error('Foizni 0 dan 100 gacha kiriting.'), { status: 400 });
        settings.max_discount_percent = Number(limit).toFixed(2);
      } else {
        const fields = Object.entries(body || {});
        if (!fields.length || fields.some(([key, value]) => !['sale_message_target', 'debt_message_target'].includes(key) || !['both', 'group', 'personal'].includes(String(value)))) {
          throw Object.assign(Error('Xabar manzili noto‘g‘ri tanlangan.'), { status: 400 });
        }
        Object.assign(settings, body);
      }
    }
    return { handled: true, data: { ...settings, _preview: true } };
  };
}
