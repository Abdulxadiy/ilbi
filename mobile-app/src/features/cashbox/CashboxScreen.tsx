import React, { useEffect, useRef, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import * as Crypto from 'expo-crypto';
import { FileText, Plus } from 'lucide-react-native';
import { request, assertAuthScope, captureAuthScope } from '../../api/client';
import { getServerScope } from '../../api/environment';
import { confirmFinancialIdentity, getFinancialIntent } from '../../api/financialIdentity';
import { formError } from '../../api/validation';
import { useAuth } from '../auth/AuthContext';
import { usePermissions } from '../auth/usePermissions';
import { useAppNavigation } from '../../navigation/useAppNavigation';
import { useTheme } from '../../theme/ThemeContext';
import { useScopedQuery } from '../../hooks/useScopedQuery';
import { usePagedResource } from '../../hooks/usePagedResource';
import { useFormErrors } from '../../hooks/useFormErrors';
import { Page, Notice } from '../../components/ui/Page';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { ListState } from '../../components/ui/ListState';
import { BottomSheet } from '../../components/ui/BottomSheet';
import { isIsoDate } from '../../domain/date';
import { parseMoneyMinor } from '../../domain/money';
import { positiveId } from '../reports/model';
import { CashboxAcceptedButUnrecorded, submitCashbox } from './commands';
import { CashboxCategories } from './CashboxCategories';
import { amount, cashEntriesExcel, cashboxPermission, parseShift, type CashboxKind, type ShiftStatus } from './model';
import { DateRangeFilter } from '../../components/ui/DateRangeFilter';
import { rangeParams, type DayRange, type RangeChoice } from '../../domain/dateRange';
import { queryOf } from '../reports/excelFile';
import { failureDetails } from '../../api/errors';
import { shiftDifference } from './shiftClose';
import { ShiftHero } from './ShiftHero';
import { ShiftLedger } from './ShiftLedger';
import { Banner } from '../../components/ui/Banner';
import { CashActions, EmptyEntries, EntryRow, ExcelChip, LinkRow, Segmented, useExcelShare, type CashEntry } from './CashParts';
import { dollars, som } from './shiftView';
import { useCashTone } from './tone';

const statusPath = '/cashbox/shift/current/?compact=true';
const titles: Record<CashboxKind, string> = { open: 'Smenani ochish', close: 'Smenani yopish', income: 'Kassaga kirim', expense: 'Kassadan xarajat' };
const done: Record<CashboxKind, string> = { open: 'Smena ochildi.', close: 'Smena yopildi, Z-hisobot saqlandi.', income: 'Kirim kassaga yozildi.', expense: 'Xarajat kassaga yozildi.' };
const money = (value: string) => {
  const minor = BigInt(parseMoneyMinor(value));
  return `${minor / 100n}.${(minor % 100n).toString().padStart(2, '0')}`;
};
/** The server's "1403000.00" as a cashier would type it: "1403000"; cents stay when there are any. */
const typed = (value: string) => value.replace(/\.00$/, '');
const allDays = { choice: 'all' as RangeChoice, range: { dateFrom: '', dateTo: '' } as DayRange };
const tabs = [{ value: 'income' as const, label: 'Kirimlar' }, { value: 'expenses' as const, label: 'Xarajatlar' }];
const currencies = [{ value: 'UZS' as const, label: 'So‘m' }, { value: 'USD' as const, label: 'Dollar' }];
const parseCapability = (value: any) => value?.cashbox_mutations === 1 && Array.isArray(value.idempotent_operations) && ['open', 'close', 'income', 'expense'].every(kind => value.idempotent_operations.includes(kind));
function parseEntry(value: any): CashEntry {
  if (!['UZS', 'USD'].includes(value?.currency) || typeof value?.date !== 'string') throw Error('Kassa yozuvi tasdiqlanmadi.');
  return { ...value, id: positiveId(value.id), amount: amount(value.amount) };
}
export const CashboxScreen: React.FC = () => {
  const { user, activeTenant } = useAuth();
  return <CashboxBody key={[getServerScope(), user?.id, activeTenant?.id].join(':')} />;
};
function CashboxBody() {
  const navigation = useAppNavigation(), { can, isOwner } = usePermissions(), { colors } = useTheme();
  const allowed = can('cashbox.view_cashbox');
  const shift = useScopedQuery(allowed ? statusPath : null, parseShift);
  const capability = useScopedQuery(allowed ? '/cashbox/capabilities/' : null, parseCapability);
  const [tab, setTab] = useState<'income' | 'expenses'>('income'), [days, setDays] = useState(allDays);
  const entries = usePagedResource(allowed ? '/cashbox/' + tab + '/' + queryOf(rangeParams(days.range)) : null, parseEntry);
  const excel = useExcelShare(cashEntriesExcel(tab, days.range));
  const [draft, setDraft] = useState<{ id: string; kind: CashboxKind; shift: ShiftStatus } | null>(null);
  const [finished, setFinished] = useState<CashboxKind | null>(null);
  // The shift stays on screen while it is read again (pull to refresh, after an entry); its buttons wait for the new read.
  const [kept, setKept] = useState<ShiftStatus | null>(null);
  if (shift.data && shift.data !== kept) setKept(shift.data);
  const current = shift.data ?? (shift.loading ? kept : null);
  const open = (kind: CashboxKind) => { if (shift.data) { setFinished(null); setDraft({ id: Crypto.randomUUID(), kind, shift: shift.data }); } };
  const reload = () => { void shift.reload(); void entries.reload(); void capability.reload(); };
  // "Smenani yopish" / "Smenani ochish" on the home screen opens the form straight away.
  // Each press sends a new `at`, so the same mounted screen answers it again.
  const params = useLocalSearchParams<{ action?: string; at?: string }>(), handled = useRef('');
  useEffect(() => {
    if (!params.at || handled.current === params.at || !shift.data || capability.data !== true || !can('cashbox.manage_shift')) return;
    handled.current = params.at;
    const wanted = params.action === 'close' ? shift.data.open : params.action === 'open' ? !shift.data.open : false;
    const kind = shift.data.open ? 'close' : 'open';
    if (wanted) void Promise.resolve().then(() => open(kind));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shift.data, capability.data, params.action, params.at]);
  // Writes only where the server takes them with their original key, and only with the right for each.
  const writable = capability.data === true;
  const action = (kind: CashboxKind) => writable && can(cashboxPermission(kind)) ? () => open(kind) : null;
  const income = current?.open ? action('income') : null, expense = current?.open ? action('expense') : null;
  const listIncome = tab === 'income', addHint = (listIncome ? income : expense) ? `Qo‘shish uchun yuqoridagi «${listIncome ? 'Kirim' : 'Xarajat'}» tugmasini bosing.` : '';
  return <Page title="Kassa va smena" onBack={navigation.goBack} scroll={false} insetBottom={false}>
    <FlatList keyboardShouldPersistTaps="handled" data={entries.rows} keyExtractor={row => String(row.id)} contentContainerStyle={styles.list} refreshing={shift.loading || entries.loading} onRefresh={reload}
      ListHeaderComponent={<View style={styles.header}>
        {!allowed && <Banner kind="error" text="Kassani ko‘rish uchun vakolat berilmagan." />}
        {allowed && !current && <ListState loading={shift.loading} error={shift.error} onRetry={shift.reload} />}
        {finished ? <Banner text={done[finished]} action={finished === 'close' ? { title: 'Ko‘rish', onPress: () => navigation.navigate('Reports') } : undefined} /> : null}
        {current && <>
          <ShiftHero shift={current} onAction={action(current.open ? 'close' : 'open')} waiting={!shift.data} />
          {income || expense ? <CashActions onIncome={income} onExpense={expense} /> : null}
          {capability.error && <ListState error={capability.error} onRetry={capability.reload} />}
          {current.open && <ShiftLedger values={current.values} />}
        </>}
        {allowed && <LinkRow title="Z-hisobotlar" hint="Yopilgan smenalar, farq va PDF" icon={<FileText size={20} color={colors.primaryAction} />} onPress={() => navigation.navigate('Reports')} />}
        {allowed && <View style={styles.entriesHead}>
          <View style={styles.titleRow}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.sectionTitle, { color: colors.text }]} accessibilityRole="header">Kassa yozuvlari</Text>
              <Text style={{ color: colors.textSecondary, fontSize: 13 }}>{entries.loading ? 'Yuklanmoqda…' : entries.count + ' ta ' + (listIncome ? 'kirim' : 'xarajat')}</Text>
            </View>
            {isOwner && <ExcelChip label={listIncome ? 'Excel: kirimlar' : 'Excel: chiqimlar'} busy={excel.busy} onPress={excel.share} testID="cash-excel" />}
          </View>
          <Segmented value={tab} options={tabs} onChange={setTab} />
          <DateRangeFilter compact label="Yozuvlar sanasi" allowAll value={days.range} choice={days.choice} onChange={(range, choice) => setDays({ range, choice })} testID="cash-dates" />
          {excel.error ? <Notice error>{excel.error}</Notice> : excel.message ? <Notice>{excel.message}</Notice> : null}
        </View>}
      </View>}
      ListEmptyComponent={allowed ? entries.loading || entries.error ? <ListState loading={entries.loading} error={entries.error} onRetry={entries.retry} /> : <EmptyEntries income={listIncome} hint={addHint} /> : undefined}
      ListFooterComponent={<>{entries.rows.length > 0 && entries.error && <ListState error={entries.error} onRetry={entries.retry} />}{entries.hasMore && <Button title="Yana kassa yozuvlari" variant="secondary" loading={entries.loadingMore} onPress={entries.loadMore} />}</>}
      renderItem={({ item }) => <EntryRow entry={item} income={listIncome} />} />
    {draft && <CashboxForm key={draft.id} draft={draft} onDismiss={() => setDraft(null)} onComplete={() => { const kind = draft.kind; setDraft(null); setFinished(kind); reload(); }} />}
  </Page>;
}

function CashboxForm({ draft, onDismiss, onComplete }: { draft: { id: string; kind: CashboxKind; shift: ShiftStatus }; onDismiss: () => void; onComplete: () => void }) {
  const { user, activeTenant } = useAuth(), navigation = useAppNavigation(), fields = useFormErrors();
  const [live, setLive] = useState(draft.shift), [uzs, setUzs] = useState(draft.kind === 'open' ? typed(draft.shift.values.suggested_opening_cash_uzs) : '');
  // No dollars expected in (or left in) the drawer: nothing to count in USD unless the cashier asks for it.
  const noDollars = Number(draft.kind === 'close' ? draft.shift.values.expected_cash_usd : draft.kind === 'open' ? draft.shift.values.suggested_opening_cash_usd : 1) === 0;
  const [usd, setUsd] = useState(draft.kind === 'open' ? typed(draft.shift.values.suggested_opening_cash_usd) : noDollars ? '0' : ''), [countUsd, setCountUsd] = useState(!noDollars);
  const difference = draft.kind === 'close' ? shiftDifference(live.values, uzs, usd) : null;
  const [sum, setSum] = useState(''), [currency, setCurrency] = useState<'UZS' | 'USD'>('UZS'), [reason, setReason] = useState(''), [note, setNote] = useState('');
  // Cashbook dates use the same Asia/Tashkent business day as the backend.
  const [date, setDate] = useState(() => new Date(Date.now() + 5 * 60 * 60 * 1000).toISOString().slice(0, 10));
  const [busy, setBusy] = useState(false), [locked, setLocked] = useState(false), [error, setError] = useState(''), [accepted, setAccepted] = useState<CashboxAcceptedButUnrecorded | null>(null);
  const submitting = useRef(false), done = useRef(false), frozen = useRef<object | null>(null);
  const operation = 'cashbox:' + draft.kind + ':' + draft.id;
  const submit = async () => {
    if (submitting.current || done.current || !user || !activeTenant) return;
    submitting.current = true; setBusy(true); setError(''); fields.clear();
    const scope = captureAuthScope(user.id, activeTenant.id);
    try {
      assertAuthScope(scope);
      if (accepted) {
        await confirmFinancialIdentity(operation, user.id, activeTenant.id, accepted.key, accepted.result);
        assertAuthScope(scope); done.current = true; onComplete(); return;
      }
      let payload = frozen.current;
      if (!payload) {
        const errors: Record<string, string> = {};
        if (draft.kind === 'open' || draft.kind === 'close') {
          try { money(uzs); } catch { errors.actual_cash_uzs = 'UZS summasini to‘g‘ri kiriting.'; }
          try { money(usd); } catch { errors.actual_cash_usd = 'USD summasini to‘g‘ri kiriting.'; }
        } else {
          try { if (parseMoneyMinor(sum) <= 0) throw Error(); } catch { errors.amount = 'Musbat summani to‘g‘ri kiriting.'; }
          if (!reason.trim()) errors.reason = 'Kirim manbasi yoki xarajat turini yozing.';
          if (!isIsoDate(date)) errors.date = 'Haqiqiy sana kiriting: YYYY-MM-DD.';
        }
        if (Object.keys(errors).length) throw formError(errors);
        const current = parseShift(await request(statusPath)); assertAuthScope(scope);
        if (current.id !== live.id || current.open !== live.open || draft.kind === 'open' && current.lastReportId !== live.lastReportId) throw Error('Smena o‘zgargan. Oynani yopib, kassa holatini yangilang.');
        if (draft.kind === 'close' && ['uzs', 'usd'].some(code => current.values['expected_cash_' + code] !== live.values['expected_cash_' + code])) {
          setLive(current); throw Error('Kassa yig‘indisi o‘zgardi. Yangilangan kutilgan naqdni solishtirib, yana tasdiqlang.');
        }
        payload = draft.kind === 'open' ? { opening_cash_uzs: money(uzs), opening_cash_usd: money(usd), expected_report_id: live.lastReportId }
          : draft.kind === 'close' ? { shift_id: live.id, expected_cash_uzs: live.values.expected_cash_uzs, expected_cash_usd: live.values.expected_cash_usd, actual_cash_uzs: money(uzs), actual_cash_usd: money(usd), discrepancy_reason: reason.trim(), staff_notes: note.trim() }
          : { amount: money(sum), currency, [draft.kind === 'income' ? 'source' : 'category']: reason.trim(), date, note: note.trim(), expected_shift_id: live.id };
        frozen.current = payload; setLocked(true);
      }
      await submitCashbox(operation, payload, user, activeTenant);
      assertAuthScope(scope); done.current = true; onComplete();
    } catch (failure) {
      try { assertAuthScope(scope); } catch { return; }
      if (failure instanceof CashboxAcceptedButUnrecorded) setAccepted(failure);
      else {
        try {
          const intent = await getFinancialIntent(operation, user.id, activeTenant.id);
          assertAuthScope(scope);
          if (!intent || intent.status === 'rejected') { frozen.current = null; setLocked(false); }
        } catch { /* Unknown local storage outcome retains the immutable draft. */ }
      }
      fields.capture(failure); setError(failureDetails(failure).message || 'Kassa amali tasdiqlanmadi.');
    } finally { submitting.current = false; setBusy(false); }
  };
  const disabled = busy || locked, counting = draft.kind === 'open' || draft.kind === 'close';
  const { colors } = useTheme(), tone = useCashTone();
  const label = (code: 'UZS' | 'USD') => (draft.kind === 'open' ? 'Boshlang‘ich naqd' : 'Sanalgan naqd') + (code === 'UZS' ? ', so‘m' : ', dollar');
  const suggested = draft.kind === 'open' && Number(live.values.suggested_opening_cash_uzs) > 0;
  return <BottomSheet visible title={titles[draft.kind]} scrollable onClose={() => { if (!busy) onDismiss(); }}><View style={styles.form}>
    {accepted ? <Banner kind="info" text="Amal serverda saqlandi. Quyidagi tugma faqat qurilmadagi tasdiqni saqlaydi." /> : <>
      {draft.kind === 'close' && <View style={[styles.expected, { backgroundColor: tone.tint, borderColor: tone.edge }]}>
        <Text style={[styles.expectedLabel, { color: colors.textSecondary }]}>Kassada bo‘lishi kerak</Text>
        <Text style={[styles.expectedValue, { color: colors.text }]} numberOfLines={1} adjustsFontSizeToFit>{som(live.values.expected_cash_uzs)}{noDollars ? '' : ' · ' + dollars(live.values.expected_cash_usd)}</Text>
        <Text style={{ color: colors.textSecondary, fontSize: 13 }}>Pulni sanab, quyida kiriting.</Text>
      </View>}
      {suggested && <Banner kind="info" text={`Oxirgi smena yopilganda kassada ${som(live.values.suggested_opening_cash_uzs)} qolgan. Pul shuncha bo‘lsa, o‘zgartirmang.`} />}
      {counting ? <>
        {Boolean(fields.errors.expected_cash_uzs || fields.errors.expected_cash_usd) && <Notice error>{fields.errors.expected_cash_uzs || fields.errors.expected_cash_usd}</Notice>}
        <Input label={label('UZS')} value={uzs} keyboardType="decimal-pad" editable={!disabled} style={styles.amount} containerStyle={styles.field} error={fields.errors.actual_cash_uzs || fields.errors.opening_cash_uzs} onChangeText={value => { setUzs(value); fields.clear('actual_cash_uzs'); fields.clear('opening_cash_uzs'); }} />
        {!countUsd && !disabled ? <Button title="Dollar naqd ham bor" variant="ghost" size="sm" style={styles.addDollar} icon={<Plus size={16} color={colors.primaryAction} />} onPress={() => { setUsd(''); setCountUsd(true); }} /> : null}
        {countUsd && <Input label={label('USD')} value={usd} keyboardType="decimal-pad" editable={!disabled} style={styles.amount} containerStyle={styles.field} error={fields.errors.actual_cash_usd || fields.errors.opening_cash_usd} onChangeText={value => { setUsd(value); fields.clear('actual_cash_usd'); fields.clear('opening_cash_usd'); }} />}
        {difference ? <Banner kind={difference.even ? 'success' : difference.short ? 'error' : 'warning'} text={difference.text} /> : null}
      </> : <>
        <Input label="Kassa summasi" value={sum} keyboardType="decimal-pad" editable={!disabled} style={styles.amount} containerStyle={styles.field} suffix={currency === 'USD' ? '$' : 'so‘m'} error={fields.errors.amount} onChangeText={value => { setSum(value); fields.clear('amount'); }} />
        <Segmented role="radio" value={currency} options={currencies} onChange={setCurrency} disabled={disabled} />
      </>}
      {draft.kind !== 'open' && (draft.kind !== 'close' || Boolean(difference && !difference.even) || Boolean(reason)) && <Input label={draft.kind === 'close' ? 'Farq sababi (ixtiyoriy)' : draft.kind === 'income' ? 'Kirim manbasi' : 'Xarajat turi'} value={reason} editable={!disabled} containerStyle={styles.field} maxLength={draft.kind === 'close' ? 2000 : 255} error={fields.errors.reason || fields.errors.source || fields.errors.category || fields.errors.discrepancy_reason} onChangeText={value => { setReason(value); ['reason', 'source', 'category', 'discrepancy_reason'].forEach(fields.clear); }} />}
      {(draft.kind === 'income' || draft.kind === 'expense') && user && activeTenant && <CashboxCategories kind={draft.kind} user={user.id} tenant={activeTenant.id} value={reason} disabled={disabled} onSelect={value => { setReason(value); fields.clear('reason'); fields.clear('source'); fields.clear('category'); }} />}
      {!counting && <Input label="Kassa sanasi" placeholder="YYYY-MM-DD" value={date} maxLength={10} editable={!disabled} containerStyle={styles.field} error={fields.errors.date} onChangeText={value => { setDate(value); fields.clear('date'); }} />}
      {draft.kind !== 'open' && <Input label="Izoh (ixtiyoriy)" value={note} editable={!disabled} maxLength={2000} containerStyle={styles.field} error={fields.errors.note || fields.errors.staff_notes} onChangeText={value => { setNote(value); fields.clear('note'); fields.clear('staff_notes'); }} />}
    </>}
    {locked && !accepted && <Banner kind="warning" text="Server javobi kelmadi. «Asl amalni tekshirish» natijani so‘raydi; amal ikki marta yozilmaydi." />}
    {error ? <Banner kind="error" text={error} /> : null}
    <Button title={accepted ? 'Mahalliy tasdiqni saqlash' : locked ? 'Asl amalni tekshirish' : titles[draft.kind] + 'ni tasdiqlash'} size="lg" loading={busy} onPress={submit} />
    {locked && <Button title="Amallar jurnalini ochish" variant="secondary" disabled={busy} onPress={() => { onDismiss(); navigation.navigate('Sync'); }} />}
  </View></BottomSheet>;
}

const styles = StyleSheet.create({
  list: { padding: 16, paddingBottom: 32, gap: 10 },
  header: { gap: 16, paddingBottom: 2 },
  entriesHead: { gap: 12, marginTop: 4 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sectionTitle: { fontSize: 18, fontWeight: '700' },
  form: { gap: 14 },
  field: { marginBottom: 0 },
  // minWidth: a browser's <input> keeps its own width and would push the unit out of the box.
  amount: { fontSize: 22, fontWeight: '700', minWidth: 0 },
  addDollar: { alignSelf: 'flex-start', paddingHorizontal: 4, marginTop: -6 },
  expected: { borderWidth: 1, borderRadius: 16, padding: 14, gap: 3 },
  expectedLabel: { fontSize: 13, fontWeight: '600' },
  expectedValue: { fontSize: 24, fontWeight: '800' },
});
