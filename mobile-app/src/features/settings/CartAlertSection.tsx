import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { request } from '../../api/client';
import { Button } from '../../components/ui/Button';
import { ChoiceField } from '../../components/ui/ChoiceField';
import { Notice } from '../../components/ui/Page';
import { useApiAction } from '../../hooks/useApiAction';
import { useApiResource } from '../../hooks/useApiResource';
import { useTheme } from '../../theme/ThemeContext';

export type CartAlertTarget = 'none' | 'personal' | 'group' | 'both';
export type PosSettings = { cart_alert_target: CartAlertTarget; can_manage: boolean; owner_telegram_linked: boolean; telegram_group_set: boolean };
const targets: { value: CartAlertTarget; label: string }[] = [
  { value: 'none', label: 'Yuborilmasin' }, { value: 'personal', label: 'Shaxsiy chat' },
  { value: 'group', label: 'Guruh yoki kanal' }, { value: 'both', label: 'Shaxsiy chat va guruh' },
];

export function parsePosSettings(input: unknown): PosSettings {
  const value = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const target = targets.find(row => row.value === value.cart_alert_target)?.value;
  if (!target || typeof value.can_manage !== 'boolean') throw Error('Server kassa sozlamasini tasdiqlamadi.');
  return { cart_alert_target: target, can_manage: value.can_manage, owner_telegram_linked: value.owner_telegram_linked === true, telegram_group_set: value.telegram_group_set === true };
}

/** Why a chosen target would not reach anyone yet; empty when it would. */
export function cartAlertHints(target: CartAlertTarget, settings: PosSettings): string[] {
  const hints: string[] = [];
  if ((target === 'group' || target === 'both') && !settings.telegram_group_set) hints.push('Guruh yoki kanal IDsi saqlanmagan: guruhga xabar bormaydi.');
  if ((target === 'personal' || target === 'both') && !settings.owner_telegram_linked) hints.push('Do‘kon egasi @ilbi_bot bilan bog‘lanmagan: shaxsiy chatga xabar bormaydi.');
  return hints;
}

// Where a cart emptied without a sale is reported (F-16). Kept apart from the shop's other
// settings in the cloud, so it has its own save button.
export function CartAlertSection() {
  const { colors } = useTheme();
  const settings = useApiResource('/sales/pos-settings/', parsePosSettings);
  const action = useApiAction('tenants.manage_settings');
  const [draft, setDraft] = useState<CartAlertTarget | null>(null);
  const data = settings.data;
  if (!data) return settings.error ? <Notice error>{settings.error}</Notice> : null;
  const target = draft ?? data.cart_alert_target;
  const save = async () => {
    const result = await action.run(() => request('/sales/pos-settings/', { method: 'PATCH', body: { cart_alert_target: target } }));
    if (result) { setDraft(null); await settings.reload(); }
  };
  return (
    <View testID="cart-alert-settings" style={{ gap: 8, borderColor: colors.border, borderWidth: 1, borderRadius: 14, padding: 14 }}>
      <Text style={{ color: colors.text, fontWeight: '700' }}>To‘lovsiz tozalangan savat haqida xabar</Text>
      <Notice>Kassada savat to‘lovsiz tozalansa yoki oxirgi tovar olib tashlansa, undagi tovarlar, kassir va vaqt Telegramga yuboriladi. Har bir holat baribir audit jurnaliga yoziladi.</Notice>
      <ChoiceField label="Savat xabari manzili" value={target} options={targets} disabled={!data.can_manage || action.busy}
        error={action.fields.cart_alert_target} onChange={value => { action.clearError(); setDraft(value === data.cart_alert_target ? null : value); }} />
      {cartAlertHints(target, data).map(hint => <Notice key={hint} error>{hint}</Notice>)}
      {action.error ? <Notice error>{action.error}</Notice> : null}
      {data.can_manage
        ? <Button title="Savat xabarini saqlash" loading={action.busy} disabled={draft === null} onPress={() => { void save(); }} />
        : <Notice>Bu sozlamani faqat do‘kon sozlamalarini boshqaradigan xodim o‘zgartiradi.</Notice>}
    </View>
  );
}
