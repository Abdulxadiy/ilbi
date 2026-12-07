import React, { useCallback, useState } from 'react';
import { Text, View } from 'react-native';
import { request } from '../../api/client';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Notice } from '../../components/ui/Page';
import { useApiAction } from '../../hooks/useApiAction';
import { useApiResource } from '../../hooks/useApiResource';
import { useTheme } from '../../theme/ThemeContext';
import { formatUzs } from '../checkout/debtLimit';

export type DebtLimitCard = {
  counterparty_id: number; limit_uzs: string | null; debt_uzs: string; available_uzs: string | null;
  updated_at: string | null; updated_by_name: string | null; can_manage: boolean;
};

export function parseDebtLimitCard(input: unknown, customerId: number): DebtLimitCard {
  const value = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  if (value.counterparty_id !== customerId || typeof value.can_manage !== 'boolean') throw Error('Server mijozning nasiya limitini tasdiqlamadi.');
  const amount = (item: unknown) => (item === null || item === undefined ? null : String(item));
  const text = (item: unknown) => (typeof item === 'string' ? item : null);
  return {
    counterparty_id: customerId, limit_uzs: amount(value.limit_uzs), debt_uzs: String(value.debt_uzs ?? '0'),
    available_uzs: amount(value.available_uzs), updated_at: text(value.updated_at), updated_by_name: text(value.updated_by_name),
    can_manage: value.can_manage,
  };
}

/** Whole so‘m or with up to 2 decimals; spaces and a comma allowed. A string for the API, or an error. */
export function limitInput(text: string): { value?: string; error?: string } {
  const value = text.replace(/[\s  ]/g, '').replace(',', '.');
  if (!value) return { error: 'Limit summasini kiriting.' };
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(value)) return { error: 'Limit 0 yoki musbat summa bo‘lishi kerak.' };
  return { value };
}

// A customer's credit (nasiya) limit on their page (F-30). The limit lives in the cloud; only a
// user with "Mijoz qarz limiti" changes it.
export function DebtLimitSection({ customerId, onChanged }: { customerId: number; onChanged?: () => void }) {
  const { colors } = useTheme();
  const endpoint = `/sales/debt-limits/${customerId}/`;
  const parse = useCallback((value: unknown) => parseDebtLimitCard(value, customerId), [customerId]);
  const card = useApiResource(endpoint, parse);
  const action = useApiAction('sales.manage_debt_limit');
  const [draft, setDraft] = useState<string | null>(null), [inputError, setInputError] = useState('');
  const save = async () => {
    const parsed = limitInput(draft || '');
    if (parsed.error) { setInputError(parsed.error); return; }
    const result = await action.run(() => request(endpoint, { method: 'PUT', body: { limit_uzs: parsed.value } }));
    if (result) { setDraft(null); await card.reload(); onChanged?.(); }
  };
  const remove = async () => {
    const result = await action.run(() => request(endpoint, { method: 'DELETE' }));
    if (result) { setDraft(null); await card.reload(); onChanged?.(); }
  };
  const data = card.data;
  if (!data) return card.error ? <Notice error>{card.error}</Notice> : null;
  const hasLimit = data.limit_uzs !== null;
  return (
    <View testID="customer-debt-limit" style={{ gap: 8, borderColor: colors.border, borderWidth: 1, borderRadius: 14, padding: 14 }}>
      <Text style={{ color: colors.text, fontWeight: '700' }}>Nasiya limiti</Text>
      <Text style={{ color: colors.text }}>
        {hasLimit
          ? `${formatUzs(data.limit_uzs)} · Yana berish mumkin: ${formatUzs(data.available_uzs)}`
          : 'Belgilanmagan: nasiya cheklanmagan'}
      </Text>
      {hasLimit && Number(data.limit_uzs) === 0 ? <Notice>0 — bu mijozga nasiya berilmaydi (oldindan to‘lagan pulidan tashqari).</Notice> : null}
      {data.can_manage && draft === null ? (
        <Button title={hasLimit ? 'Limitni o‘zgartirish' : 'Limit belgilash'} variant="secondary"
          onPress={() => { action.clearError(); setInputError(''); setDraft(hasLimit ? String(Number(data.limit_uzs)) : ''); }} />
      ) : null}
      {data.can_manage && draft !== null ? <>
        <Input label="Eng ko‘p nasiya (so‘m)" accessibilityLabel="Nasiya limiti" keyboardType="decimal-pad" value={draft}
          error={inputError || action.fields.limit_uzs} onChangeText={value => { setDraft(value); setInputError(''); }} />
        <Notice>Kassada qarz shu summadan oshadigan nasiya rad etiladi. Limitdan oshirib berishni faqat shu ruxsati bor xodim tasdiqlaydi.</Notice>
        {action.error ? <Notice error>{action.error}</Notice> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Button title="Limitni saqlash" loading={action.busy} onPress={() => { void save(); }} />
          {hasLimit ? <Button title="Limitni olib tashlash" variant="danger" disabled={action.busy} onPress={() => { void remove(); }} /> : null}
          <Button title="Bekor qilish" variant="ghost" disabled={action.busy} onPress={() => { setDraft(null); action.clearError(); }} />
        </View>
      </> : null}
    </View>
  );
}
