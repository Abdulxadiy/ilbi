import { useEffect, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Button } from '../../components/ui/Button';
import { Notice } from '../../components/ui/Page';
import { captureAuthScope, assertAuthScope } from '../../api/client';
import { defaultCategories, readCategories, saveCategory, type CategoryKind } from './categories';
import { failureDetails } from '../../api/errors';
import { useTheme } from '../../theme/ThemeContext';
import { useCashTone } from './tone';
export function CashboxCategories({ kind, user, tenant, value, disabled, onSelect }: { kind: CategoryKind; user: number; tenant: number; value: string; disabled: boolean; onSelect: (value: string) => void }) {
  const { colors } = useTheme(), tone = useCashTone();
  const [custom, setCustom] = useState<string[]>([]), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void readCategories(kind, user, tenant).then(rows => { if (active) setCustom(rows); }).catch(() => { if (active) setError('Saqlangan nomlar yuklanmadi.'); });
    return () => { active = false; };
  }, [kind, user, tenant]);
  const save = async (remove = false) => {
    if (busy || disabled) return;
    const scope = captureAuthScope(); setBusy(true); setError('');
    try { const rows = await saveCategory(kind, user, tenant, value, remove); assertAuthScope(scope); setCustom(rows); }
    catch (failure) { setError(failureDetails(failure).message || 'Nom saqlanmadi.'); }
    finally { setBusy(false); }
  };
  const choices = [...new Set([...defaultCategories[kind], ...custom])], typed = value.trim();
  const canSave = Boolean(typed) && !choices.includes(typed), canRemove = custom.includes(typed);
  return <View style={styles.root}>
    <Text style={[styles.caption, { color: colors.textSecondary }]}>Tez tanlash</Text>
    {/* The chosen name is marked, so the cashier sees which one the entry will carry. */}
    <View style={styles.chips}>{choices.map(name => {
      const on = name === typed;
      return <TouchableOpacity key={name} accessibilityRole="radio" accessibilityLabel={name} accessibilityState={{ checked: on, disabled: disabled || busy }} disabled={disabled || busy} activeOpacity={0.8} onPress={() => onSelect(name)}
        style={[styles.chip, on ? { backgroundColor: tone.tint, borderColor: colors.primaryAction } : { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Text style={{ color: on ? colors.primaryAction : colors.text, fontWeight: on ? '700' : '500', fontSize: 13.5 }}>{name}</Text>
      </TouchableOpacity>;
    })}</View>
    {canSave && <Button title="Nomni keyingi safar uchun saqlash" variant="secondary" size="sm" disabled={disabled} loading={busy} onPress={() => { void save(); }} />}
    {canRemove && <Button title="Saqlangan nomni o‘chirish" variant="ghost" size="sm" disabled={disabled} loading={busy} onPress={() => { void save(true); }} />}
    {canSave || canRemove ? <Text style={[styles.caption, { color: colors.textMuted, fontWeight: '400' }]}>Saqlangan nomlar shu qurilma, hisob va do‘konga tegishli.</Text> : null}
    {error ? <Notice error>{error}</Notice> : null}
  </View>;
}

const styles = StyleSheet.create({
  root: { gap: 8 },
  caption: { fontSize: 13, fontWeight: '600' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 36, paddingHorizontal: 13, borderRadius: 999, borderWidth: 1, justifyContent: 'center' },
});
