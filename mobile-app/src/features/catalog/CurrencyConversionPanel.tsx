import { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { ArrowRight, Calculator, RefreshCw } from 'lucide-react-native';
import { request } from '../../api/client';
import { Banner } from '../../components/ui/Banner';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { formatMoney } from '../../domain/money';
import { useApiAction } from '../../hooks/useApiAction';
import { useTheme } from '../../theme/ThemeContext';
import { useTone } from '../../theme/tone';
import type { Category } from './categories';

interface Preview {
  from: string; to: string; rate: string; variants: number; in_stock: number;
  /** Only for those who may see the asl narx (platform v2.2.0). */
  stock_value?: string; stock_value_after?: string;
  examples: { name: string; price: string; price_after: string }[];
  blockers: { reason: string; count: number; examples: string[] }[];
}

export type ConversionDone = { category: Category; to: 'UZS' | 'USD'; variants: number };

function parsePreview(raw: unknown): Preview {
  const value = raw as Partial<Preview> | null;
  if (!value || !Number.isInteger(value.variants) || typeof value.to !== 'string') throw Error('Hisob natijasi tasdiqlanmadi.');
  return { ...value, examples: Array.isArray(value.examples) ? value.examples.slice(0, 3) : [], blockers: Array.isArray(value.blockers) ? value.blockers : [] } as Preview;
}

export const currencyName = (currency: string) => currency === 'USD' ? 'Dollar' : 'So‘m';
const money = (value: string, currency: string) => `${formatMoney(value)} ${currency === 'USD' ? '$' : 'so‘m'}`;

/** Moves a top-level category with all its goods to the other currency at a rate (owner or deputy). */
export function CurrencyConversionPanel({ category, onDone, shopRate = null }: { category: Category; onDone: (done: ConversionDone) => void; shopRate?: string | null }) {
  const { colors } = useTheme(), tone = useTone();
  const target = category.currency === 'USD' ? 'UZS' : 'USD';
  const [rate, setRate] = useState(''), [reason, setReason] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null), [confirming, setConfirming] = useState(false);
  const check = useApiAction(), convert = useApiAction();
  const busy = check.busy || convert.busy;
  const blocked = Boolean(preview?.blockers.length);
  const cleanRate = rate.replace(/[\s ]/g, '').replace(',', '.');
  const changeRate = (value: string) => { setRate(value); setPreview(null); setConfirming(false); };

  const runPreview = async () => {
    setConfirming(false);
    const query = new URLSearchParams({ currency: target, rate: cleanRate });
    const result = await check.run(() => request(`/catalog/currency-conversion/${category.id}/?${query}`));
    setPreview(result === undefined ? null : parsePreview(result));
  };
  const runConvert = async () => {
    if (!preview) return;
    const result = await convert.run(() => request(`/catalog/currency-conversion/${category.id}/`, {
      method: 'POST',
      body: JSON.stringify({ currency: target, rate: preview.rate, expected_variants: preview.variants, reason: reason.trim() }),
    }));
    if (result !== undefined) onDone({ category, to: target, variants: preview.variants });
  };

  return <View style={styles.wrap}>
    <View style={[styles.direction, { backgroundColor: tone.tint, borderColor: tone.edge }]} accessible accessibilityLabel={`${category.name}: ${currencyName(category.currency)}dan ${currencyName(target).toLowerCase()}ga`}>
      <View style={[styles.side, { backgroundColor: colors.surface, borderColor: colors.border }]}><Text style={[styles.sideCode, { color: colors.textSecondary }]}>Hozir</Text><Text style={[styles.sideName, { color: colors.text }]}>{currencyName(category.currency)}</Text></View>
      <ArrowRight size={20} color={colors.primaryAction} />
      <View style={[styles.side, { backgroundColor: colors.primaryAction, borderColor: colors.primaryAction }]}><Text style={[styles.sideCode, { color: colors.primaryActionText, opacity: 0.8 }]}>Keyin</Text><Text style={[styles.sideName, { color: colors.primaryActionText }]}>{currencyName(target)}</Text></View>
    </View>
    <Text style={[styles.lead, { color: colors.textSecondary }]}>Barcha tovarlarning narxlari, asl narxi va ombor qiymati siz yozgan kurs bilan qayta hisoblanadi. Ichki kategoriyalar ham birga o‘tadi.</Text>
    <Input label="Kurs: 1 $ = ? so‘m" value={rate} keyboardType="decimal-pad" placeholder="Masalan: 12 050" suffix="so‘m" editable={!busy} onChangeText={changeRate} />
    {shopRate ? <TouchableOpacity accessibilityRole="button" accessibilityLabel={'Do‘kon kursini qo‘yish: ' + formatMoney(shopRate) + ' so‘m'} disabled={busy} onPress={() => changeRate(shopRate)}
      style={[styles.rateChip, { backgroundColor: tone.tint, borderColor: tone.edge }]}>
      <RefreshCw size={14} color={colors.primaryAction} />
      <Text style={[styles.rateChipText, { color: colors.primaryAction }]}>Do‘kon kursi: {formatMoney(shopRate)} so‘m</Text>
    </TouchableOpacity> : null}
    <Input label="Sabab (ixtiyoriy)" value={reason} maxLength={255} editable={!busy} onChangeText={setReason} />
    <Button title="Hisoblab ko‘rish" variant="secondary" icon={<Calculator size={16} color={colors.text} />} loading={check.busy} disabled={!cleanRate || convert.busy} onPress={() => { void runPreview(); }} />
    {check.error ? <Banner kind="error" text={check.error} /> : null}
    {preview ? <View testID="currency-preview" style={[styles.result, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Row label="Tovarlar" value={`${preview.variants} ta`} />
      <Row label="Qoldig‘i bor" value={`${preview.in_stock} ta`} />
      {preview.stock_value != null && preview.stock_value_after != null ? <Row label="Ombor qiymati (asl narxda)" value={money(preview.stock_value, preview.from)} after={money(preview.stock_value_after, preview.to)} /> : null}
      {preview.examples.length ? <Text style={[styles.overline, { color: colors.textTertiary }]}>NARXLAR</Text> : null}
      {preview.examples.map(row => <Row key={row.name} label={row.name} value={money(row.price, preview.from)} after={money(row.price_after, preview.to)} />)}
    </View> : null}
    {preview && blocked ? <>
      <Banner kind="error" text={'O‘tkazib bo‘lmaydi: ' + preview.blockers.map(row => `${row.count} ta ${row.reason}` + (row.examples.length ? ': ' + row.examples.join(', ') : '')).join('; ') + '.'} />
      <Text style={[styles.lead, { color: colors.textSecondary }]}>Bu tovarlarning eski cheklari va hujjatlari shu valyutadagi narxga bog‘langan, shuning uchun server ularni o‘tkazmaydi. Yangi tovarlar uchun dollar kategoriya oching.</Text>
    </> : null}
    {preview && !blocked && preview.variants === 0 ? <Banner kind="info" text="Bu kategoriyada tovar yo‘q: o‘tkazadigan narsa yo‘q." /> : null}
    {preview && !blocked && preview.variants > 0 && !confirming ? <Button title={`${preview.variants} ta tovarni ${currencyName(preview.to).toLowerCase()}ga o‘tkazish`} onPress={() => setConfirming(true)} /> : null}
    {confirming && preview ? <>
      <Banner kind="warning" text={`«${category.name}» dagi ${preview.variants} ta tovar ${currencyName(preview.to).toLowerCase()}ga o‘tadi (1 $ = ${formatMoney(preview.rate)} so‘m). Davom etasizmi?`} />
      <Button title="Ha, o‘tkazish" loading={convert.busy} onPress={() => { void runConvert(); }} />
      <Button title="Bekor qilish" variant="secondary" disabled={convert.busy} onPress={() => setConfirming(false)} />
    </> : null}
    {convert.error ? <Banner kind="error" text={convert.error} /> : null}
  </View>;
}

function Row({ label, value, after }: { label: string; value: string; after?: string }) {
  const { colors } = useTheme();
  return <View style={styles.row} accessible accessibilityLabel={after ? `${label}: ${value}, keyin ${after}` : `${label}: ${value}`}>
    <Text style={[styles.rowLabel, { color: colors.textSecondary }]} numberOfLines={2}>{label}</Text>
    <View style={styles.rowValues}>
      <Text style={[after ? styles.rowBefore : styles.rowValue, { color: after ? colors.textTertiary : colors.text }]}>{value}</Text>
      {after ? <Text style={[styles.rowValue, { color: colors.text }]}>→ {after}</Text> : null}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  wrap: { gap: 12 },
  direction: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, borderWidth: 1, borderRadius: 16, padding: 12 },
  side: { flex: 1, borderWidth: 1, borderRadius: 12, paddingVertical: 10, alignItems: 'center' },
  sideCode: { fontSize: 12, fontWeight: '700' },
  sideName: { fontSize: 16, fontWeight: '800', marginTop: 2 },
  lead: { fontSize: 13, lineHeight: 19 },
  rateChip: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7, marginTop: -4 },
  rateChipText: { fontSize: 13, fontWeight: '700' },
  result: { borderWidth: 1, borderRadius: 16, padding: 14, gap: 10 },
  overline: { fontSize: 11, fontWeight: '800', letterSpacing: 0.8, marginTop: 4 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  rowLabel: { flex: 1, fontSize: 14 },
  rowValues: { alignItems: 'flex-end', flexShrink: 0, maxWidth: '62%' },
  rowBefore: { fontSize: 12 },
  rowValue: { fontSize: 14, fontWeight: '700' },
});
