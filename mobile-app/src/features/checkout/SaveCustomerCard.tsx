import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { UserPlus } from 'lucide-react-native';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import type { FieldErrors } from '../../api/validation';
import { useDebounced, usePagedResource } from '../../hooks/usePagedResource';
import { useTheme } from '../../theme/ThemeContext';
import { radius, spacing, typography } from '../../theme/tokens';
import { usePermissions } from '../auth/usePermissions';
import type { SelectedCustomer } from '../cart/CartContext';
import { customerSelection } from '../customers/selection';
import { customerPhones } from '../customers/model';
import { customerLookupPhone, emptyNewCustomer, knownCustomer, type NewCustomerDraft } from './newCustomer';

interface Props {
  draft: NewCustomerDraft | undefined;
  errors: FieldErrors;
  disabled: boolean;
  /** Any part on credit: such a sale goes to a known customer only when that customer is chosen. */
  onCredit: boolean;
  onChange: (draft: NewCustomerDraft | undefined, field?: keyof NewCustomerDraft) => void;
  onChooseKnown: (customer: SelectedCustomer) => void;
}

/**
 * «Mijozni bazaga saqlaysizmi?» for any kind of payment; not answering costs nothing. The customer
 * is saved by the sale itself, and a number the base already has offers its customer instead.
 */
export const SaveCustomerCard: React.FC<Props> = ({ draft, errors, disabled, onCredit, onChange, onChooseKnown }) => {
  const { colors } = useTheme(), { can } = usePermissions();
  const national = draft ? customerLookupPhone(draft) : '', query = useDebounced(national);
  const canSearch = can('sales.manage_counterparty') || can('sales.record_debt_payment');
  const matches = usePagedResource<SelectedCustomer>(canSearch && query ? '/sales/counterparties/?search=' + query : null, customerSelection);
  const known = query === national ? knownCustomer(matches.rows, national) : null;
  const box = [styles.box, { backgroundColor: colors.surface, borderColor: colors.border }];
  if (!draft) return (
    <View testID="save-customer-ask" style={[box, styles.ask]}>
      <Text style={[styles.question, { color: colors.text }]}>Mijozni bazaga saqlaysizmi?</Text>
      <Button title="Ha, saqlash" size="sm" variant="secondary" disabled={disabled} icon={<UserPlus size={15} color={colors.text} />} onPress={() => onChange(emptyNewCustomer())} />
    </View>
  );
  const field = (name: keyof NewCustomerDraft) => ({
    value: draft[name], editable: !disabled, error: errors['new_customer.' + name],
    onChangeText: (value: string) => onChange({ ...draft, [name]: value }, name),
  });
  const phone = { keyboardType: 'phone-pad' as const, maxLength: 20, placeholder: '+998 90 123 45 67' };
  return (
    <View testID="save-customer" style={box}>
      <View style={styles.head}>
        <Text style={[styles.title, { color: colors.text }]}>Yangi mijoz</Text>
        <Button title="Saqlamaslik" size="sm" variant="secondary" disabled={disabled} onPress={() => onChange(undefined)} />
      </View>
      <View style={styles.names}>
        <Input label="Ism" {...field('first_name')} maxLength={75} autoFocus={!draft.first_name} containerStyle={styles.half} />
        <Input label="Familiya" {...field('last_name')} maxLength={74} containerStyle={styles.half} />
      </View>
      <Input label="Telefon (ixtiyoriy)" {...field('phone_number')} {...phone} />
      <Input label="Ikkinchi telefon (ixtiyoriy)" {...field('phone_number_2')} {...phone} containerStyle={styles.last} />
      {known ? (
        <View testID="save-customer-known" style={[styles.known, { backgroundColor: colors.surfaceSecondary }]}>
          <Text accessibilityLiveRegion="polite" style={{ color: colors.text, fontSize: typography.size.sm }}>
            Bu raqam bazada bor: {known.name} ({customerPhones(known.phoneNumber, known.phoneNumber2)}).
            {!onCredit && !known.targetTenantId ? ' Chek shu mijoz nomiga yoziladi.' : ''}
          </Text>
          <Button title="Shu mijozni tanlash" size="sm" variant="secondary" disabled={disabled} onPress={() => onChooseKnown(known)} />
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  box: { borderWidth: 1, borderRadius: radius.md, padding: spacing.md, marginBottom: spacing.lg },
  ask: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  question: { flex: 1, fontSize: typography.size.sm, fontWeight: typography.weight.semibold },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm },
  title: { fontSize: typography.size.sm, fontWeight: typography.weight.bold },
  names: { flexDirection: 'row', gap: spacing.sm },
  half: { flex: 1, minWidth: 0 },
  last: { marginBottom: 0 },
  known: { marginTop: spacing.md, padding: spacing.md, borderRadius: radius.md, gap: spacing.sm },
});
