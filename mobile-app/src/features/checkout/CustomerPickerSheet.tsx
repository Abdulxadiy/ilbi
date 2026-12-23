import { useDebounced, usePagedResource } from '../../hooks/usePagedResource';
import { ListState } from '../../components/ui/ListState';
import { noOutline, useFieldFocus } from '../../components/ui/fieldFocus';
import { usePermissions } from '../auth/usePermissions';
import React, { useState } from 'react';
import { FlatList, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { Check, ChevronRight, Plus, Search } from 'lucide-react-native';
import { BottomSheet } from '../../components/ui/BottomSheet';
import { Button } from '../../components/ui/Button';
import { useTheme } from '../../theme/ThemeContext';
import { radius, spacing, typography } from '../../theme/tokens';
import { SelectedCustomer } from '../cart/CartContext';
import { assertAuthScope, captureAuthScope, request } from '../../api/client';
import { getServerScope } from '../../api/environment';
import { useAuth } from '../auth/AuthContext';
import { useApiAction } from '../../hooks/useApiAction';
import { Input } from '../../components/ui/Input';
import { customerBody, customerPhones } from '../customers/model';
import { customerSelection } from '../customers/selection';



interface CustomerPickerSheetProps {
  visible: boolean;
  onClose: () => void;
  selectedCustomerId?: number;
  onSelectCustomer: (customer: SelectedCustomer) => void;
  /** Offered while a customer is chosen: the sale goes on without one. */
  onClearCustomer?: () => void;
}

const parseCustomer = customerSelection;

export const CustomerPickerSheet: React.FC<CustomerPickerSheetProps> = props => {
  const { user, activeTenant } = useAuth();
  return <CustomerPickerBody key={[getServerScope(), user?.id, activeTenant?.id].join(':')} {...props} />;
};
const CustomerPickerBody: React.FC<CustomerPickerSheetProps> = ({
  visible,
  onClose,
  selectedCustomerId,
  onSelectCustomer,
  onClearCustomer,
}) => {
  const { colors } = useTheme();
  const { can } = usePermissions(), { user, activeTenant } = useAuth();
  const create = useApiAction('sales.manage_counterparty');
  const [search, setSearch] = useState('');
  const searchFocus = useFieldFocus();
  const query = useDebounced(search.trim());
  const resource = usePagedResource<SelectedCustomer>(visible ? '/sales/counterparties/?ordering=recent&search=' + encodeURIComponent(query) : null, parseCustomer);
  const customers = resource.rows;
  const [isCreating, setIsCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState(''), [newPhone2, setNewPhone2] = useState('');
  const createLoading = create.busy, createError = create.error;

  const getInitials = (name: string) => {
    return name
      .split(' ')
      .slice(0, 2)
      .map((n) => n[0]?.toUpperCase() || '')
      .join('');
  };

  const handleCreateCustomer = async () => {
    const newCust = await create.run(async () => {
      const body = customerBody({ name: newName, phone_number: newPhone, phone_number_2: newPhone2, note: '', target_tenant_code: '', debt_due_date: '' }, false);
      const scope = captureAuthScope(user?.id, activeTenant?.id); assertAuthScope(scope);
      const selected = customerSelection(await request('/sales/counterparties/', { method: 'POST', body }));
      assertAuthScope(scope); return selected;
    });
    if (newCust) {
      void resource.reload();
      onSelectCustomer(newCust);
      setIsCreating(false);
      setNewName('');
      setNewPhone('');
      setNewPhone2('');
    }
  };

  return (
    <BottomSheet scrollable={isCreating} visible={visible} onClose={() => { if (!createLoading) onClose(); }} title="Mijoz tanlash">
      <View style={styles.content}>
        {createError ? <Text style={{ color: colors.danger }}>{createError}</Text> : null}
        {/* Search input */}
        <View style={[styles.searchBox, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }, searchFocus.ring]}>
          <Search size={16} color={colors.textMuted} />
          <TextInput
            accessibilityLabel="Mijoz qidirish"
            placeholder="Ism yoki telefon"
            placeholderTextColor={colors.textMuted}
            value={search}
            onChangeText={setSearch}
            onFocus={searchFocus.onFocus}
            onBlur={searchFocus.onBlur}
            style={[styles.searchInput, { color: colors.text }, noOutline]}
          />
        </View>

        {/* Create Customer Toggle Button */}
        {!isCreating ? (
          <TouchableOpacity accessibilityRole="button"
            disabled={!can('sales.manage_counterparty')}
            onPress={() => setIsCreating(true)}
            style={[styles.createBtn, { borderColor: colors.border }]}
          >
            <Plus size={16} color={colors.text} />
            <Text style={[styles.createBtnText, { color: colors.text }]}>Yangi mijoz</Text>
          </TouchableOpacity>
        ) : (
          <View style={[styles.createForm, { backgroundColor: colors.surfaceSecondary, borderColor: colors.border }]}>
            <Input accessibilityLabel="Mijoz ismi"
              placeholder="Mijoz ismi"
              placeholderTextColor={colors.textMuted}
              value={newName}
              onChangeText={value => { setNewName(value); create.clearField('name'); }}
              error={create.fields.name} editable={!createLoading}
            />
            <Input accessibilityLabel="Telefon raqami (ixtiyoriy)"
              placeholder="Telefon (ixtiyoriy)"
              placeholderTextColor={colors.textMuted}
              value={newPhone}
              onChangeText={value => { setNewPhone(value); create.clearField('phone_number'); }}
              keyboardType="phone-pad"
              error={create.fields.phone_number} editable={!createLoading}
            />
            <Input accessibilityLabel="Ikkinchi telefon (ixtiyoriy)"
              placeholder="Ikkinchi telefon (ixtiyoriy)"
              placeholderTextColor={colors.textMuted}
              value={newPhone2}
              onChangeText={value => { setNewPhone2(value); create.clearField('phone_number_2'); }}
              keyboardType="phone-pad"
              error={create.fields.phone_number_2} editable={!createLoading}
            />
            <View style={styles.formActionRow}>
              <Button
                title="Bekor qilish"
                disabled={createLoading}
                variant="secondary"
                size="sm"
                onPress={() => setIsCreating(false)}
                style={{ flex: 1, marginRight: spacing.sm }}
              />
              <Button
                title="Saqlash"
                size="sm"
                loading={createLoading}
                onPress={handleCreateCustomer}
                style={{ flex: 1 }}
              />
            </View>
          </View>
        )}

        {/* Customer List */}
        {!isCreating && <FlatList
          data={customers}
          keyExtractor={(item) => String(item.id)}
          style={styles.list}
          // A tap on a customer chooses them at once, even while the search keyboard is open.
          keyboardShouldPersistTaps="handled"
          onEndReached={() => { void resource.loadMore(); }}
          ListEmptyComponent={<ListState loading={resource.loading} error={resource.error} empty onRetry={resource.retry} />}
          ListFooterComponent={customers.length ? <><ListState loading={resource.loadingMore} error={resource.error} onRetry={resource.retry} />{resource.hasMore && <Button title="Yana mijozlar" variant="secondary" onPress={() => { void resource.loadMore(); }} />}</> : undefined}
          renderItem={({ item }) => {
            const isSelected = selectedCustomerId === item.id;
            const debt = Number(item.debtBalanceUzs || 0), debtUsd = Number(item.debtBalanceUsd || 0);
            const owes = [debt > 0 ? debt.toLocaleString('ru-RU') + ' so‘m' : '', debtUsd > 0 ? '$' + debtUsd.toLocaleString('ru-RU') : ''].filter(Boolean).join(' + ');
            return (
              <TouchableOpacity accessibilityRole="button"
                accessibilityLabel={item.name + ': tanlash'}
                onPress={() => onSelectCustomer(item)}
                style={[
                  styles.customerRow,
                  { borderBottomColor: colors.borderSubtle },
                ]}
              >
                <View
                  style={[
                    styles.initialsCircle,
                    {
                      backgroundColor: isSelected ? colors.primaryAction : colors.surfaceSecondary,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.initialsText,
                      {
                        color: isSelected ? colors.primaryActionText : colors.text,
                      },
                    ]}
                  >
                    {getInitials(item.name)}
                  </Text>
                </View>

                <View style={styles.infoCol}>
                  <Text style={[styles.custName, { color: colors.text }]}>{item.name}</Text>
                  <Text style={[styles.custPhone, { color: colors.textSecondary }]}>
                    {customerPhones(item.phoneNumber, item.phoneNumber2)}
                  </Text>
                  {item.targetTenantId ? <Text style={{ color: colors.textSecondary, fontSize: 12 }}>B2B: {item.targetTenantName || 'Bog‘langan do‘kon'}</Text> : null}
                </View>
                {owes ? <Text style={[styles.debt, { color: colors.danger }]}>{owes} qarz</Text> : null}

                {isSelected ? (
                  <Check size={18} color={colors.text} strokeWidth={2.5} />
                ) : (
                  <ChevronRight size={18} color={colors.textMuted} />
                )}
              </TouchableOpacity>
            );
          }}
        />}

        {selectedCustomerId && onClearCustomer && !isCreating ? (
          <Button
            title="Mijozsiz davom etish"
            variant="secondary"
            fullWidth
            onPress={onClearCustomer}
            style={styles.selectBtn}
          />
        ) : null}
      </View>
    </BottomSheet>
  );
};

const styles = StyleSheet.create({
  content: {
    paddingVertical: spacing.sm,
    maxHeight: 480,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    height: 40,
    marginBottom: spacing.md,
  },
  searchInput: {
    flex: 1,
    marginLeft: spacing.sm,
    fontSize: typography.size.sm,
    paddingVertical: 0,
  },
  createBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    marginBottom: spacing.md,
  },
  createBtnText: {
    fontSize: typography.size.sm,
    fontWeight: typography.weight.semibold,
    marginLeft: spacing.xs,
  },
  createForm: {
    padding: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    marginBottom: spacing.md,
  },
  createInput: {
    borderWidth: 1,
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    height: 38,
    marginBottom: spacing.sm,
    fontSize: typography.size.sm,
  },
  formActionRow: {
    flexDirection: 'row',
  },
  list: {
    maxHeight: 280,
  },
  customerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.md,
    borderBottomWidth: 1,
  },
  initialsCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: spacing.md,
  },
  initialsText: {
    fontSize: typography.size.xs,
    fontWeight: typography.weight.bold,
  },
  infoCol: {
    flex: 1,
  },
  custName: {
    fontSize: typography.size.sm,
    fontWeight: typography.weight.semibold,
  },
  custPhone: {
    fontSize: typography.size.xs,
    marginTop: 2,
  },
  debt: {
    fontSize: typography.size.xs,
    fontWeight: typography.weight.semibold,
    marginRight: spacing.sm,
  },
  selectBtn: {
    marginTop: spacing.md,
  },
});
