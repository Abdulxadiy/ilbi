import { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { CheckCircle2, CornerUpLeft, PackageSearch, Trash2 } from 'lucide-react-native';
import { Input } from '../../components/ui/Input';
import { Loading, Retry } from '../../components/ui/Page';
import { safeDisplayText } from '../../security/presentation';
import { useTheme } from '../../theme/ThemeContext';
import { useTone } from '../../theme/tone';
import { catalogPhoto, type CatalogVariant } from '../catalog/model';
import { CategoryPicker, GoodsSearch, GoodsThumb, QuantityStepper, ShopChoice, goodsTitle } from './TransferParts';
import {
  NEW_CATEGORY, categoryChoices, matchName, planLineName, quantityLabel, receiveChoice, receiveSummary, stepQuantity, unitTotals,
  type ReceivePlan, type ReceiveRow, type SendLine,
} from './transfers';

type Edit = (patch: Record<string, unknown>, field?: string) => void;

/** A goods line as the send form keeps it in the draft. */
export function sendLine(variant: CatalogVariant): SendLine & { image: string | null } {
  return { source_variant_id: variant.id, quantity: '1', name: goodsTitle(variant.product_name, variant.name), unit: variant.unit, stock: String(variant.stock_quantity), barcode: variant.barcode, image: catalogPhoto(variant) };
}

/**
 * Sending to a branch: the branch, the goods and how many. Nothing about categories: the
 * branch decides where the goods go when it receives them.
 */
export function TransferSendForm({ body, targets, destination, locked, errors, edit, onMessage }: {
  body: Record<string, unknown>; targets: { id: number; name: string }[]; destination: number | null; locked: boolean;
  errors: Record<string, string>; edit: Edit; onMessage: (text: string) => void;
}) {
  const { colors } = useTheme(), tone = useTone();
  const [searching, setSearching] = useState(false);
  const rows: (SendLine & { image?: string | null })[] = Array.isArray(body.items) ? body.items as SendLine[] : [];
  const branch = targets.find(target => target.id === destination)?.name;
  const add = (variant: CatalogVariant) => {
    const index = rows.findIndex(row => row.source_variant_id === variant.id);
    if (index >= 0) {
      edit({ items: rows.map((row, i) => i === index ? { ...row, quantity: stepQuantity(row.quantity, 1), stock: String(variant.stock_quantity) } : row) }, `items.${index}.quantity`);
      onMessage(`${goodsTitle(variant.product_name, variant.name)}: yana 1 ${variant.unit} qo‘shildi.`);
      return;
    }
    if (rows.length >= 100) { onMessage('Bitta o‘tkazmada 100 xilgacha tovar bo‘ladi.'); return; }
    edit({ items: [...rows, sendLine(variant)] }, 'items');
  };
  const change = (index: number, quantity: string) => edit({ items: rows.map((row, i) => i === index ? { ...row, quantity } : row) }, `items.${index}.quantity`);
  const remove = (index: number) => edit({ items: rows.filter((_, i) => i !== index) }, 'items');
  const total = unitTotals(rows.map(row => ({ quantity: row.quantity, unit: row.unit })));
  return <View style={{ gap: 18 }}>
    <ShopChoice targets={targets} value={destination} disabled={locked} error={errors.destination_tenant_id}
      onChange={id => edit({ destination_tenant_id: id }, 'destination_tenant_id')} />
    <View style={{ gap: 8 }}>
      <Text style={[styles.label, { color: colors.textSecondary }]}>Tovar qo‘shish</Text>
      <GoodsSearch onPick={add} picked={rows.map(row => row.source_variant_id)} disabled={locked} onMessage={onMessage} onOpenChange={setSearching} />
    </View>
    {rows.length ? <View style={{ gap: 10 }}>
      <Text accessibilityRole="header" style={[styles.heading, { color: colors.text }]}>Jo‘natiladi · {rows.length} xil{total ? ' · ' + total : ''}</Text>
      {rows.map((row, index) => <View key={row.source_variant_id || 'row-' + index} style={[styles.card, { backgroundColor: colors.surface, borderColor: errors[`items.${index}.quantity`] ? colors.danger : colors.border }]}>
        <View style={styles.lineTop}>
          <GoodsThumb name={row.name || ''} image={row.image} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={2} style={[styles.name, { color: colors.text }]}>{safeDisplayText(row.name, 'Tovar #' + row.source_variant_id)}</Text>
            <Text numberOfLines={1} style={{ color: colors.textSecondary, fontSize: 12 }}>
              {[row.barcode, row.stock != null && row.stock !== '' ? `Omborda: ${quantityLabel(row.stock)} ${row.unit || ''}`.trim() : ''].filter(Boolean).join(' · ')}
            </Text>
          </View>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel={`${row.name || 'Tovar'}ni ro‘yxatdan olib tashlash`} disabled={locked} onPress={() => remove(index)} hitSlop={8}
            style={[styles.remove, { backgroundColor: tone.outBg }]}><Trash2 size={16} color={tone.outText} /></TouchableOpacity>
        </View>
        <QuantityStepper label={`${row.name || 'Tovar'}: miqdor`} value={String(row.quantity ?? '')} unit={row.unit} disabled={locked}
          error={errors[`items.${index}.quantity`] || errors[`items.${index}.source_variant_id`]} onChange={value => change(index, value)} />
      </View>)}
    </View> : searching ? null : <View style={[styles.empty, { borderColor: colors.border }]}>
      <PackageSearch size={26} color={colors.textTertiary} />
      <Text style={{ color: colors.textSecondary, textAlign: 'center', lineHeight: 20 }}>Tovarni nomi bilan qidiring yoki shtrix-kodini skanerlang. Har bosishda 1 tadan qo‘shiladi.</Text>
    </View>}
    {errors.items ? <Text accessibilityRole="alert" style={{ color: colors.danger }}>{safeDisplayText(errors.items)}</Text> : null}
    <Input label="Izoh (ixtiyoriy)" value={String(body.note ?? '')} editable={!locked} maxLength={500} error={errors.note} onChangeText={value => edit({ note: value }, 'note')} />
    <View style={[styles.info, { backgroundColor: tone.tint }]}>
      <Text style={{ color: colors.textSecondary, lineHeight: 19 }}>
        Tovar «{safeDisplayText(branch, 'filial')}» qabul qilgach, uning omboriga qo‘shiladi. Qaysi kategoriyaga qo‘yishni qabul qiluvchi o‘zi tanlaydi.
      </Text>
    </View>
  </View>;
}

/**
 * Receiving: how much came, why less if less, and where new goods go. Goods the shop already
 * has (same barcode or name) are added to them; the rest go into a category the receiver picks
 * or creates here.
 */
export function TransferReceiveForm({ plan, loading, error, retry, body, locked, errors, edit }: {
  plan: ReceivePlan | null; loading: boolean; error: string; retry: () => void;
  body: Record<string, unknown>; locked: boolean; errors: Record<string, string>; edit: Edit;
}) {
  const { colors } = useTheme(), tone = useTone();
  if (error) return <Retry error={error} retry={retry} />;
  if (!plan || loading) return <Loading />;
  const rows: ReceiveRow[] = Array.isArray(body.items) ? body.items as ReceiveRow[] : [];
  const editRow = (index: number, patch: Partial<ReceiveRow>, field: string) => edit({ items: rows.map((row, i) => i === index ? { ...row, ...patch } : row) }, `items.${index}.${field}`);
  const open = plan.kind === 'internal' ? plan.items.filter(line => !line.match) : [];
  const setAll = (category: string) => edit({ items: rows.map(row => open.some(line => line.item_id === row.item_id) ? { ...row, category } : row) }, 'items');
  const shared = open.length > 1 && open.every(line => receiveChoice(line, rows.find(row => row.item_id === line.item_id)).category === receiveChoice(open[0], rows.find(row => row.item_id === open[0].item_id)).category)
    ? receiveChoice(open[0], rows.find(row => row.item_id === open[0].item_id)).category : '';
  return <View style={{ gap: 14 }}>
    <View style={[styles.info, { backgroundColor: tone.tint }]}>
      <Text style={{ color: colors.text, fontWeight: '700' }}>← {safeDisplayText(plan.source_tenant_name, '')} · #{plan.id}{plan.kind === 'return' ? ' · ortga qaytgan tovar' : ''}</Text>
      {plan.note ? <Text style={{ color: colors.textSecondary }}>Izoh: {safeDisplayText(plan.note, '')}</Text> : null}
      <Text style={{ color: colors.textSecondary, lineHeight: 19 }}>{plan.kind === 'return'
        ? 'Tovar o‘zingizning asl tovaringiz qoldig‘iga qaytadi.'
        : 'Omborda bor tovar qoldig‘iga qo‘shiladi. Yangi tovar uchun kategoriyani o‘zingiz tanlaysiz yoki yangisini yaratasiz.'}</Text>
    </View>
    {open.length > 1 ? <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Text style={[styles.name, { color: colors.text }]}>Hamma yangi tovar bitta kategoriyaga</Text>
      <CategoryPicker label="Hammasi uchun kategoriya" value={shared} disabled={locked} categories={categoryChoices(plan.categories, open[0].currency)} onChange={setAll} />
    </View> : null}
    {rows.map((row, index) => {
      const line = plan.items.find(item => item.item_id === row.item_id);
      if (!line) return null;
      const choice = receiveChoice(line, row), short = String(row.received_quantity ?? '') !== '' && Number(String(row.received_quantity).replace(',', '.')) < Number(line.quantity_sent);
      return <View key={row.item_id} style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <View style={styles.lineTop}>
          <GoodsThumb name={line.product_name} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={2} style={[styles.name, { color: colors.text }]}>{safeDisplayText(planLineName(line), '')}</Text>
            <Text numberOfLines={1} style={{ color: colors.textSecondary, fontSize: 12 }}>{[`Jo‘natildi: ${quantityLabel(line.quantity_sent)} ${line.unit}`, line.barcode].filter(Boolean).join(' · ')}</Text>
          </View>
        </View>
        <Text style={[styles.label, { color: colors.textSecondary }]}>Keldi</Text>
        <QuantityStepper label={`${planLineName(line)}: kelgan miqdor`} value={String(row.received_quantity ?? '')} unit={line.unit} disabled={locked}
          error={errors[`items.${index}.received_quantity`]} onChange={value => editRow(index, { received_quantity: value }, 'received_quantity')} />
        {short || errors[`items.${index}.discrepancy_reason`] ? <Input label="Kam keldi: sababi" value={String(row.discrepancy_reason ?? '')} editable={!locked} maxLength={500}
          error={errors[`items.${index}.discrepancy_reason`]} onChangeText={value => editRow(index, { discrepancy_reason: value }, 'discrepancy_reason')} /> : null}
        {line.match ? <View style={[styles.match, { backgroundColor: tone.inBg }]}>
          {plan.kind === 'return' ? <CornerUpLeft size={16} color={tone.inText} /> : <CheckCircle2 size={16} color={tone.inText} />}
          <Text style={{ flex: 1, color: tone.inText, fontWeight: '600' }}>
            {plan.kind === 'return' ? 'Asl tovarga qaytadi: ' : 'Omborda bor: '}{safeDisplayText(matchName(line), '')}{line.match.category_name ? ` (${safeDisplayText(line.match.category_name, '')})` : ''} — qoldig‘iga qo‘shiladi
          </Text>
        </View> : <>
          <CategoryPicker label="Qaysi kategoriyaga" value={choice.category} disabled={locked} categories={categoryChoices(plan.categories, line.currency)}
            error={errors[`items.${index}.destination_category_id`]} onChange={value => editRow(index, { category: value }, 'destination_category_id')} />
          {choice.category === NEW_CATEGORY ? <Input label="Yangi kategoriya nomi" value={choice.newName} editable={!locked} maxLength={150}
            error={errors[`items.${index}.new_category_name`]} onChangeText={value => editRow(index, { new_category_name: value }, 'new_category_name')} /> : null}
          {line.currency === 'USD' ? <Text style={{ color: colors.textSecondary, fontSize: 12 }}>Dollardagi tovar: faqat USD kategoriyalar ko‘rinadi.</Text> : null}
        </>}
      </View>;
    })}
    <Text style={[styles.summary, { color: colors.textSecondary }]}>{receiveSummary(plan, rows)}</Text>
  </View>;
}

const styles = StyleSheet.create({
  label: { fontSize: 13, fontWeight: '600' },
  heading: { fontSize: 16, fontWeight: '800' },
  card: { borderWidth: 1, borderRadius: 16, padding: 12, gap: 10 },
  lineTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  name: { fontSize: 15, fontWeight: '700' },
  remove: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  empty: { borderWidth: 1.5, borderStyle: 'dashed', borderRadius: 16, padding: 18, gap: 8, alignItems: 'center' },
  info: { borderRadius: 14, padding: 12, gap: 4 },
  match: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 8 },
  summary: { fontSize: 13, textAlign: 'center' },
});
