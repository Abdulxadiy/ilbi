import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { request } from '../../api/client';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Notice } from '../../components/ui/Page';
import { useApiAction } from '../../hooks/useApiAction';
import { useApiResource } from '../../hooks/useApiResource';
import { useTheme } from '../../theme/ThemeContext';
import { formatPercent, limitPayload, limitProblem } from '../cart/discounts';

export type DiscountLimitSettings = { max_discount_percent: string; can_manage: boolean };

export function parseDiscountLimitSettings(input: unknown): DiscountLimitSettings {
  const value = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const limit = value.max_discount_percent;
  if (typeof limit !== 'string' || !/^\d{1,3}(\.\d{1,2})?$/.test(limit) || Number(limit) > 100 || typeof value.can_manage !== 'boolean') {
    throw Error('Server chegirma chegarasini tasdiqlamadi.');
  }
  return { max_discount_percent: limit, can_manage: value.can_manage };
}

// The most staff may take off one item at the till (F-03); the shop's owner has no limit.
// It lives with the till settings in the cloud, so it has its own save button.
export function DiscountLimitSection() {
  const { colors } = useTheme();
  const settings = useApiResource('/sales/pos-settings/', parseDiscountLimitSettings);
  const action = useApiAction('tenants.manage_settings');
  const [draft, setDraft] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const data = settings.data;
  if (!data) return settings.error ? <Notice error>{settings.error}</Notice> : null;
  const current = formatPercent(data.max_discount_percent);
  const value = draft ?? current;
  const problem = draft === null ? '' : limitProblem(draft);
  const changed = draft !== null && !problem && limitPayload(draft) !== limitPayload(current);
  const save = async () => {
    if (draft === null) return;
    const result = await action.run(() => request('/sales/pos-settings/', { method: 'PATCH', body: { max_discount_percent: limitPayload(draft) } }));
    if (result) { setDraft(null); setSaved(true); await settings.reload(); }
  };
  return (
    <View testID="discount-limit-settings" style={{ gap: 8, borderColor: colors.border, borderWidth: 1, borderRadius: 14, padding: 14 }}>
      <Text style={{ color: colors.text, fontWeight: '700' }}>Kassadagi chegirma chegarasi</Text>
      <Notice>«Chegirma berish» ruxsati bor xodim har bir tovarga ko‘pi bilan shu foizcha chegirma beradi: tovarning o‘z chegirmasi va chek chegirmasidan tushgan ulushi birga hisoblanadi. Do‘kon egasiga chegara yo‘q. 0 bo‘lsa, xodimlar chegirma bera olmaydi.</Notice>
      <Input label="Eng katta chegirma (foiz)" accessibilityLabel="Eng katta chegirma (foiz)" value={value} keyboardType="decimal-pad" suffix="%" maxLength={6}
        editable={data.can_manage && !action.busy} error={problem || action.fields.max_discount_percent}
        onChangeText={text => { action.clearError(); setSaved(false); setDraft(text); }} />
      {action.error ? <Notice error>{action.error}</Notice> : null}
      {saved ? <Notice>Chegirma chegarasi saqlandi.</Notice> : null}
      {data.can_manage
        ? <Button title="Chegarani saqlash" loading={action.busy} disabled={!changed} onPress={() => { void save(); }} />
        : <Notice>Bu sozlamani faqat do‘kon sozlamalarini boshqaradigan xodim o‘zgartiradi.</Notice>}
    </View>
  );
}
