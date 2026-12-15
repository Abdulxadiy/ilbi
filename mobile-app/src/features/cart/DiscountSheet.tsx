import React, { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { BottomSheet } from '../../components/ui/BottomSheet';
import { Button } from '../../components/ui/Button';
import { ChoiceField } from '../../components/ui/ChoiceField';
import { useTheme } from '../../theme/ThemeContext';
import { noOutline, useFieldFocus } from '../../components/ui/fieldFocus';
import { DISCOUNT_KINDS, isGiven, type DiscountKind, type DiscountRequest } from './discounts';

export interface DiscountTarget { title: string; label: string; current: DiscountRequest | null; }
export interface DiscountPreview { saved: number; total: number; problem: string | null; }
const money = (value: number) => value.toLocaleString('ru-RU', { maximumFractionDigits: 2 });

/**
 * One discount being typed (F-03): a percent or an amount, what it takes off and what is left, or
 * the server's words when it cannot be given. The parent keys it by target, so it starts afresh.
 */
export function DiscountSheet({ target, onClose, preview, onApply, onRemove, sign = 'so‘m' }: {
  /** "so‘m" or "$": the cart's currency. */
  sign?: string;
  target: DiscountTarget | null;
  onClose: () => void;
  preview: (draft: DiscountRequest | null) => DiscountPreview;
  onApply: (discount: DiscountRequest) => void;
  onRemove: () => void;
}) {
  const { colors } = useTheme();
  const [draft, setDraft] = useState<DiscountRequest>(() => target?.current ?? { kind: 'percent', value: '' });
  const given = isGiven(draft);
  const result = preview(given ? draft : null);
  const focus = useFieldFocus({ error: Boolean(given && result.problem) });
  return (
    <BottomSheet scrollable visible={Boolean(target)} onClose={onClose} title={target?.title || 'Chegirma'}>
      {target ? (
        <View style={{ gap: 12 }}>
          <Text style={{ color: colors.textSecondary }}>{target.label}</Text>
          <ChoiceField<DiscountKind> label="Chegirma turi" value={draft.kind} options={DISCOUNT_KINDS} onChange={kind => setDraft({ ...draft, kind })} />
          <TextInput
            accessibilityLabel="Chegirma qiymati"
            value={draft.value}
            onChangeText={value => setDraft({ ...draft, value })}
            keyboardType="decimal-pad"
            placeholder={draft.kind === 'percent' ? 'Masalan: 10' : 'Masalan: 5000'}
            placeholderTextColor={colors.textMuted}
            autoFocus
            aria-invalid={Boolean(given && result.problem)}
            onFocus={focus.onFocus}
            onBlur={focus.onBlur}
            style={[{ minHeight: 48, borderWidth: 1, borderRadius: 10, paddingHorizontal: 14, fontSize: 18, color: colors.text,
              borderColor: given && result.problem ? colors.danger : colors.border, backgroundColor: colors.surfaceSecondary }, noOutline, focus.ring]}
          />
          {given && result.problem
            ? <Text accessibilityRole="alert" style={{ color: colors.danger }}>{result.problem}</Text>
            : <Text style={{ color: colors.text }}>Chegirma: −{money(result.saved)} {sign} · Jami: <Text style={{ fontWeight: '700' }}>{money(result.total)} {sign}</Text></Text>}
          <Button title="Chegirmani qo‘llash" fullWidth disabled={!given || Boolean(result.problem)} onPress={() => onApply(draft)} />
          {target.current ? <Button title="Chegirmani olib tashlash" variant="secondary" fullWidth onPress={onRemove} /> : null}
        </View>
      ) : null}
    </BottomSheet>
  );
}
