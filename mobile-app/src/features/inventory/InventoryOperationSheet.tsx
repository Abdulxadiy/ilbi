import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { captureAuthScope, assertAuthScope } from '../../api/client';
import { getFinancialIntent } from '../../api/financialIdentity';
import { BottomSheet } from '../../components/ui/BottomSheet';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { ApiPicker, pickLabel, type PickValue } from '../../components/ui/ApiPicker';
import { ChoiceField } from '../../components/ui/ChoiceField';
import { Notice } from '../../components/ui/Page';
import { useFormErrors } from '../../hooks/useFormErrors';
import { useScopedQuery } from '../../hooks/useScopedQuery';
import { formError } from '../../api/validation';
import { useAuth } from '../auth/AuthContext';
import { useTheme } from '../../theme/ThemeContext';
import { inventoryDraft, saveInventoryDraft, clearInventoryDraft, type InventoryDraft } from './drafts';
import { executeInventory, confirmAcceptedInventory, InventoryAcknowledgementError, inventoryCommand, type InventoryAction, type AcceptedInventory, inventoryDecimal } from './commands';
import { InventoryBatchPicker } from './InventoryBatchPicker';
import { parseReceivePlan, parseTransferOptions, plainQuantity, receiveItems, receiveProblems, sendProblems } from './transfers';
import { TransferReceiveForm, TransferSendForm } from './TransferForms';
import { failureDetails } from '../../api/errors';
import { showQuantity } from '../../domain/quantity';

export const inventoryLabels: Record<InventoryAction, string> = {
  intake: 'Tovar kirimi', 'batch-intake': 'Tezkor ko‘p qatorli kirim', adjust: 'Qoldiqni tuzatish',
  'customer-return': 'Mijozdan qaytish', 'supplier-return': 'Yetkazib beruvchiga qaytarish', 'write-off': 'Hisobdan chiqarish',
  dispatch: 'Filialga jo‘natish', receive: 'O‘tkazmani qabul qilish', return: 'O‘tkazmani ortga qaytarish', 'close-discrepancy': 'Tafovutni yopish',
};
const emptyLine = () => ({ product_variant_id: null, source_variant_id: null, quantity: '', cost_price: '', supplier: '', batch_code: '', expires_on: '', note: '' });
// A stock row's name as the product picker shows it ("Choy" or "Choy · 1 kg").
const stockName = (source: any) => [source?.product_name, source?.variant_name && String(source.variant_name).toLowerCase() !== 'standart' ? source.variant_name : ''].filter(Boolean).join(' · ');
// Sending one product from its stock card: it starts with one piece, and its stock is shown.
const dispatchLine = (source: any) => ({ source_variant_id: source.product_variant, quantity: '1', name: stockName(source), unit: source.unit || '', stock: source.quantity ?? null, barcode: source.barcode || null });
function initialBody(kind: InventoryAction, source: any) {
  const item = { ...emptyLine(), product_variant_id: source?.product_variant || null, name: source?.product_name || '' };
  if (kind === 'dispatch') return { items: source?.product_variant ? [dispatchLine(source)] : [], note: '', destination_tenant_id: null };
  if (kind === 'batch-intake') return { items: [item], supplier: '', faktura_number: '', note: '', destination_tenant_id: null };
  // Where new goods go is chosen while receiving, from the server's plan (see TransferReceiveForm).
  if (kind === 'receive') return { items: source.items.map((line: any) => ({ item_id: line.id, received_quantity: plainQuantity(line.quantity_sent), discrepancy_reason: '', name: line.source_product_name + ' · ' + line.source_variant_name })), transfer_kind: source.kind };
  if (kind === 'return') return { items: source.items.map((line: any) => ({ original_item_id: line.id, quantity: '0', name: line.source_product_name + ' · ' + line.source_variant_name, quantity_received: line.quantity_received, quantity_returned: line.quantity_returned, quantity_return_in_transit: line.quantity_return_in_transit })), note: '' };
  if (kind === 'close-discrepancy') return { reason: '' };
  return { ...item, direction: 'out', batch_id: null };
}

/** Draft and journal must both persist before a stock-changing POST. Closing never discards uncertain work. */
export function InventoryOperationSheet({ kind, source, onClose, onSaved }: { kind: InventoryAction; source?: any; onClose: () => void; onSaved: (message?: string) => void }) {
  const { user, activeTenant } = useAuth(), { colors } = useTheme();
  const target = ['receive', 'return', 'close-discrepancy'].includes(kind) ? source?.id : null;
  const [draft, setDraft] = useState<InventoryDraft | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false), [frozen, setFrozen] = useState(false);
  const [accepted, setAccepted] = useState<AcceptedInventory | null>(null), [done, setDone] = useState(false);
  const gate = useRef(false), mounted = useRef(true), form = useFormErrors();
  const choices = useScopedQuery(kind === 'dispatch' ? '/inventory/operations/transfer-options/' : null, parseTransferOptions);
  // What receiving will do: goods this shop has, and where new goods may go (server v2.1.12).
  const plan = useScopedQuery(kind === 'receive' && target ? `/inventory/transfers/${target}/receive-plan/` : null, parseReceivePlan);
  const [hint, setHint] = useState('');
  useEffect(() => {
    mounted.current = true; let active = true;
    if (user && activeTenant) {
      const scope = captureAuthScope();
      void inventoryDraft(kind, target, user.id, activeTenant.id, initialBody(kind, source)).then(async loaded => {
        assertAuthScope(scope);
        const old = await getFinancialIntent(`inventory:${kind}:${target || 'new'}:${loaded.id}`, user.id, activeTenant.id); assertAuthScope(scope);
        let value = loaded;
        // Sending one product from its card adds it to a transfer already being written. Empty
        // rows left by the older form are dropped: goods are now added from the search box.
        if (kind === 'dispatch' && !old && Array.isArray(value.body.items)) {
          const rows = (value.body.items as ({ source_variant_id?: number | null } | null)[]).filter(row => row?.source_variant_id);
          const adds = source?.product_variant && !rows.some(row => row?.source_variant_id === source.product_variant);
          if (adds || rows.length !== value.body.items.length) {
            value = { ...value, body: { ...value.body, items: (adds ? [...rows, dispatchLine(source)] : rows).slice(0, 100) } };
            await saveInventoryDraft(value); assertAuthScope(scope);
          }
        }
        if (active) { setDraft(value); setFrozen(old?.status === 'pending'); setDone(old?.status === 'confirmed'); }
      }).catch(failure => { if (active) setError(failure.message); });
    }
    return () => { active = false; mounted.current = false; };
  }, [activeTenant, kind, source, target, user]);
  const locked = busy || frozen || Boolean(accepted) || done;
  const body = draft?.body || {};
  // With one other shop it is the destination without a tap.
  const targets = choices.data?.targets || [];
  const destination: number | null = kind === 'dispatch' ? body.destination_tenant_id || (targets.length === 1 ? targets[0].id : null) : null;
  const destinationName = targets.find(item => item.id === destination)?.name || '';
  const edit = (patch: Record<string, any>, field?: string) => {
    if (locked || !draft) return;
    const next = { ...draft, body: { ...draft.body, ...patch } }, scope = captureAuthScope();
    form.clear(field); setError(''); setHint(''); setDraft(next);
    void saveInventoryDraft(next).catch(failure => {
      try { assertAuthScope(scope); if (mounted.current) setError(failure.message); } catch { /* Account changed. */ }
    });
  };
  const editRow = (index: number, patch: Record<string, any>, field: string) => edit({ items: body.items.map((row: any, i: number) => i === index ? { ...row, ...patch } : row) }, `items.${index}.${field}`);
  const finish = async (value: InventoryDraft) => {
    if (mounted.current) { setDone(true); setFrozen(true); setAccepted(null); }
    await clearInventoryDraft(value);
    const message = kind === 'dispatch' && destinationName ? `Tovar «${destinationName}» filialiga jo‘natildi. Filial qabul qilgach, uning omboriga qo‘shiladi.`
      : kind === 'receive' ? 'O‘tkazma qabul qilindi: tovar omborga qo‘shildi.' : undefined;
    if (mounted.current) { onSaved(message); onClose(); }
  };
  const submit = async () => {
    if (gate.current || !draft || !user || !activeTenant) return;
    gate.current = true; setBusy(true); setError(''); form.clear();
    const scope = captureAuthScope();
    try {
      if (done) { await finish(draft); return; }
      if (accepted) { await confirmAcceptedInventory(accepted); await finish(draft); return; }
      let raw = body;
      if (kind === 'dispatch') {
        const rows = Array.isArray(body.items) ? body.items : [];
        const problems = sendProblems(rows);
        if (!destination) problems.destination_tenant_id = 'Qaysi filialga jo‘natishni tanlang.';
        if (!rows.length) problems.items = 'Jo‘natish uchun kamida bitta tovar qo‘shing.';
        if (Object.keys(problems).length) throw formError(problems);
        raw = { ...body, destination_tenant_id: destination };
      }
      if (kind === 'return') {
        const normalized = body.items.map((row: any, index: number) => {
          const quantity = inventoryDecimal(row.quantity, 3, true, `items.${index}.quantity`);
          const units = (value: unknown) => BigInt(inventoryDecimal(value, 3, true).replace('.', ''));
          const available = units(row.quantity_received) - units(row.quantity_returned) - units(row.quantity_return_in_transit);
          if (units(quantity) > available) throw formError({ [`items.${index}.quantity`]: 'Qaytarish miqdori qabul qilingan mavjud qoldiqdan oshmasin.' });
          return { ...row, quantity };
        });
        raw = { ...body, items: normalized.filter((row: any) => row.quantity !== '0.000') };
      }
      if (kind === 'receive') {
        if (!plan.data) throw Error('Qabul rejasi yuklanmadi. Qayta urinib ko‘ring.');
        const problems = receiveProblems(plan.data, body.items);
        if (Object.keys(problems).length) throw formError(problems);
        raw = { ...body, items: receiveItems(plan.data, body.items) };
      }
      const command = inventoryCommand(kind, raw, target);
      await saveInventoryDraft(draft); assertAuthScope(scope);
      await executeInventory(command, draft.id, user, activeTenant); assertAuthScope(scope);
      await finish(draft);
    } catch (failure) {
      try {
        assertAuthScope(scope);
        if (!mounted.current) return;
        if (failure instanceof InventoryAcknowledgementError) { setAccepted(failure.accepted); setFrozen(true); }
        else {
          form.capture(failure);
          const old = await getFinancialIntent(`inventory:${kind}:${target || 'new'}:${draft.id}`, user.id, activeTenant.id); assertAuthScope(scope);
          if (mounted.current) setFrozen(old?.status === 'pending');
        }
        if (mounted.current) setError(failureDetails(failure).message || 'Ombor amali bajarilmadi.');
      } catch { /* A switched account must never receive a previous account's completion. */ }
    } finally { gate.current = false; if (mounted.current) setBusy(false); }
  };
  const close = async () => {
    if (gate.current) return;
    gate.current = true;
    try { if (draft && !done) await saveInventoryDraft(draft); onClose(); }
    catch (failure) { setError(failureDetails(failure).message); }
    finally { gate.current = false; }
  };
  const field = (label: string, name: string, keyboardType: 'default' | 'decimal-pad' = 'default') => <Input key={name} label={label} value={String(body[name] ?? '')} editable={!locked} keyboardType={keyboardType} error={form.errors[name]} onChangeText={value => edit({ [name]: value }, name)} />;
  const product = (row: any, index?: number) => {
    const name = 'product_variant_id', prefix = index == null ? '' : `items.${index}.`;
    return <ApiPicker label={index == null ? 'Tovar varianti' : `Tovar ${index + 1}`} endpoint="/catalog/variants/" disabled={locked} value={row[name] ? { id: row[name], name: row.name || '#' + row[name] } as PickValue : null} error={form.errors[prefix + name]} onChange={value => index == null ? edit({ [name]: value?.id || null, batch_id: null, name: value ? pickLabel(value).title : '' }, name) : editRow(index, { [name]: value?.id || null, name: value ? pickLabel(value).title : '' }, name)} />;
  };
  return <BottomSheet visible title={inventoryLabels[kind]} onClose={() => { void close(); }} scrollable>
    <View style={{ gap: 14 }}>
      {error ? <Notice error>{error}</Notice> : null}
      {frozen && !accepted && !done ? <Notice error>Server javobi kelmadi. Pastdagi tugma natijani so‘raydi; amal ikki marta yozilmaydi. Buni Sozlamalar → Amallar jurnalida ham qilish mumkin.</Notice> : null}
      {choices.error ? <><Notice error>{choices.error.message}</Notice><Button title="Transfer tanlovlarini qayta yuklash" variant="secondary" onPress={() => { void choices.reload(); }} /></> : null}
      {draft && !done && <>
        {kind === 'dispatch' && choices.data && !targets.length ? <Notice error>Boshqa filial yo‘q: tovar faqat shu egaga tegishli boshqa faol do‘konga o‘tadi.</Notice> : null}
        {hint ? <Notice>{hint}</Notice> : null}
        {kind === 'dispatch' && <TransferSendForm body={body} targets={targets} destination={destination} locked={locked} errors={form.errors} edit={edit} onMessage={setHint} />}
        {kind === 'receive' && <TransferReceiveForm plan={plan.data} loading={plan.loading} error={plan.error ? failureDetails(plan.error).message || 'Qabul rejasi yuklanmadi.' : ''} retry={() => { void plan.reload(); }}
          body={body} locked={locked} errors={form.errors} edit={edit} />}
        {kind === 'batch-intake' && <>
          {body.items.map((row: any, index: number) => <View key={index} style={{ gap: 10, padding: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 12 }}>
            {product(row, index)}
            <Input label={`Qator ${index + 1}: miqdor`} value={row.quantity} editable={!locked} keyboardType="decimal-pad" error={form.errors[`items.${index}.quantity`]} onChangeText={value => editRow(index, { quantity: value }, 'quantity')} />
            {kind === 'batch-intake' ? <>
              <Input label={`Qator ${index + 1}: asl narx`} value={row.cost_price} editable={!locked} keyboardType="decimal-pad" error={form.errors[`items.${index}.cost_price`]} onChangeText={value => editRow(index, { cost_price: value }, 'cost_price')} />
              <Input label={`Qator ${index + 1}: partiya kodi`} value={row.batch_code} editable={!locked} error={form.errors[`items.${index}.batch_code`]} onChangeText={value => editRow(index, { batch_code: value }, 'batch_code')} />
              <Input label={`Qator ${index + 1}: yaroqlilik (YYYY-MM-DD)`} value={row.expires_on} editable={!locked} error={form.errors[`items.${index}.expires_on`]} onChangeText={value => editRow(index, { expires_on: value }, 'expires_on')} />
            </> : null}
            {body.items.length > 1 && <Button title={`Qator ${index + 1}ni olib tashlash`} variant="ghost" disabled={locked} onPress={() => edit({ items: body.items.filter((_: any, i: number) => i !== index) }, 'items')} />}
          </View>)}
          {body.items.length < 100 && <Button title="Yana tovar qatori" variant="secondary" disabled={locked} onPress={() => edit({ items: [...body.items, emptyLine()] }, 'items')} />}
          {kind === 'batch-intake' && <>{field('Yetkazib beruvchi', 'supplier')}{field('Faktura raqami', 'faktura_number')}</>}
          {field('Izoh', 'note')}
        </>}
        {['intake', 'adjust', 'customer-return', 'supplier-return', 'write-off'].includes(kind) && <>
          {product(body)}{field('Miqdor', 'quantity', 'decimal-pad')}
          {kind !== 'intake' && <InventoryBatchPicker variantId={body.product_variant_id} value={body.batch_id || null} disabled={locked} error={form.errors.batch_id} onChange={value => edit({ batch_id: value }, 'batch_id')} />}
          {kind === 'intake' && <>{field('Asl narx', 'cost_price', 'decimal-pad')}{field('Yetkazib beruvchi', 'supplier')}{field('Partiya kodi', 'batch_code')}{field('Yaroqlilik (YYYY-MM-DD)', 'expires_on')}</>}
          {kind === 'adjust' && <ChoiceField label="Yo‘nalish" value={body.direction} options={[{ value: 'in', label: 'Kirim' }, { value: 'out', label: 'Chiqim' }]} disabled={locked} error={form.errors.direction} onChange={value => edit({ direction: value }, 'direction')} />}
          {field(kind === 'intake' ? 'Izoh' : 'Amal sababi', 'note')}
        </>}
        {kind === 'return' && body.items.map((row: any, index: number) => <View key={row.original_item_id} style={{ gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderColor: colors.border }}>
          <Text style={{ color: colors.text, fontWeight: '600' }}>{row.name}</Text>
          <Notice>Qabul: {showQuantity(row.quantity_received)} · qaytarilgan: {showQuantity(row.quantity_returned)} · yo‘lda: {showQuantity(row.quantity_return_in_transit)}</Notice>
          <Input label={`Qator ${index + 1}: qaytarish miqdori (0 = qaytarmaslik)`} value={row.quantity} editable={!locked} keyboardType="decimal-pad" error={form.errors[`items.${index}.quantity`]} onChangeText={value => editRow(index, { quantity: value }, 'quantity')} />
        </View>)}
        {kind === 'return' && field('Qaytarish sababi', 'note')}
        {kind === 'close-discrepancy' && <><Notice error>Tafovutni yopish tovarni ortga ko‘chirmaydi. Tovarni qaytarish uchun alohida «O‘tkazmani ortga qaytarish» amali bor.</Notice>{field('Tafovutni yopish sababi', 'reason')}</>}
        {form.errors.items ? <Notice error>{form.errors.items}</Notice> : null}
      </>}
      {done ? <Notice>Server amali tasdiqlandi. Qoralamani tozalashni yakunlang.</Notice> : null}
      <Button title={done ? 'Tasdiqlangan qoralamani yopish' : accepted ? 'Telefondagi tasdiqni yakunlash' : frozen ? 'Asl amal natijasini tekshirish' : kind === 'dispatch' ? 'Jo‘natish' : kind === 'receive' ? 'Qabul qilish' : 'Tasdiqlash va saqlash'}
        size={['dispatch', 'receive'].includes(kind) ? 'lg' : 'md'} loading={busy} disabled={!draft || (!accepted && !done && ((kind === 'dispatch' && !choices.data) || (kind === 'receive' && !plan.data)))} onPress={() => { void submit(); }} />
    </View>
  </BottomSheet>;
}
