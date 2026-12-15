import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { request } from '../../api/client';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Notice } from '../../components/ui/Page';
import { formatMoney } from '../../domain/money';
import { useApiAction } from '../../hooks/useApiAction';
import { useTheme } from '../../theme/ThemeContext';
import type { Category } from './categories';

interface Preview {
  from: string; to: string; rate: string; variants: number; in_stock: number;
  stock_value: string; stock_value_after: string;
  examples: { name: string; price: string; price_after: string }[];
  blockers: { reason: string; count: number; examples: string[] }[];
}

function parsePreview(raw: unknown): Preview {
  const value = raw as Partial<Preview> | null;
  if (!value || !Number.isInteger(value.variants) || typeof value.to !== 'string') throw Error('Hisob natijasi tasdiqlanmadi.');
  return { ...value, examples: Array.isArray(value.examples) ? value.examples.slice(0, 3) : [], blockers: Array.isArray(value.blockers) ? value.blockers : [] } as Preview;
}

const money = (value: string, currency: string) => `${formatMoney(value)} ${currency === 'USD' ? '$' : 'so‘m'}`;

/** Moves a top-level category with all its goods to the other currency at a rate (owner or deputy). */
export function CurrencyConversionPanel({ category, onDone }: { category: Category; onDone: () => void }) {
  const { colors } = useTheme();
  const target = category.currency === 'USD' ? 'UZS' : 'USD';
  const [rate, setRate] = useState(''), [reason, setReason] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null), [confirming, setConfirming] = useState(false);
  const check = useApiAction(), convert = useApiAction();
  const busy = check.busy || convert.busy;
  const blocked = Boolean(preview?.blockers.length);
  const cleanRate = rate.replace(/[\s ]/g, '').replace(',', '.');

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
    if (result !== undefined) onDone();
  };

  return <View style={[styles.box, { borderColor: colors.border, backgroundColor: colors.surfaceSecondary }]}>
    <Text style={[styles.title, { color: colors.text }]}>Valyutani almashtirish: {category.currency} → {target}</Text>
    <Text style={{ color: colors.textSecondary, fontSize: 13 }}>Barcha tovarlarning narxi, tannarxi va ombor qiymati siz yozgan kurs bilan qayta hisoblanadi.</Text>
    <Input label="Kurs: 1 USD = ? so‘m" value={rate} keyboardType="decimal-pad" placeholder="Masalan: 12 050" editable={!busy} onChangeText={value => { setRate(value); setPreview(null); setConfirming(false); }} />
    <Input label="Sabab (ixtiyoriy)" value={reason} maxLength={255} editable={!busy} onChangeText={setReason} />
    <Button title="Hisoblab ko‘rish" variant="secondary" loading={check.busy} disabled={!cleanRate || convert.busy} onPress={() => { void runPreview(); }} />
    {check.error ? <Notice error>{check.error}</Notice> : null}
    {preview ? <View style={styles.preview}>
      <Text style={{ color: colors.text }}>Tovarlar: {preview.variants} ta, qoldig‘i bor: {preview.in_stock} ta</Text>
      <Text style={{ color: colors.text }}>Ombor qiymati: {money(preview.stock_value, preview.from)} → {money(preview.stock_value_after, preview.to)}</Text>
      {preview.examples.map(row => <Text key={row.name} style={{ color: colors.textSecondary }}>{row.name}: {money(row.price, preview.from)} → {money(row.price_after, preview.to)}</Text>)}
      {blocked ? <Notice error>{'O‘tkazib bo‘lmaydi:\n' + preview.blockers.map(row => `${row.count} ta ${row.reason}: ${row.examples.join(', ')}`).join('\n')}</Notice> : null}
      {!blocked && preview.variants > 0 && !confirming ? <Button title={`${preview.variants} ta tovarni ${preview.to} ga o‘tkazish`} onPress={() => setConfirming(true)} /> : null}
      {confirming ? <>
        <Notice error>{`«${category.name}» dagi ${preview.variants} ta tovar ${preview.to} ga o‘tadi (1 USD = ${formatMoney(preview.rate)} so‘m). Davom etasizmi?`}</Notice>
        <Button title="Ha, o‘tkazish" loading={convert.busy} onPress={() => { void runConvert(); }} />
        <Button title="Bekor qilish" variant="secondary" disabled={convert.busy} onPress={() => setConfirming(false)} />
      </> : null}
      {convert.error ? <Notice error>{convert.error}</Notice> : null}
    </View> : null}
  </View>;
}

const styles = StyleSheet.create({
  box: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 10 },
  title: { fontSize: 15, fontWeight: '700' },
  preview: { gap: 6 },
});
