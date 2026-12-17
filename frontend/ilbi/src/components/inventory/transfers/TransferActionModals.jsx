import { useRef, useState } from 'react';
import { CircleCheck, Undo2 } from 'lucide-react';
import Modal from '../../common/Modal';
import { inventoryApi } from '../../../api/client';
import { parseQuantity, quantityText, returnableLines } from './transferModel.js';

/** "Ortga qaytarish": goods that came from the other shop go back to it. Like any transfer,
 * they leave this shop now and reach the other one when it receives them. */
export function TransferReturnModal({ transfer, onClose, onDone, toast }) {
  const lines = returnableLines(transfer);
  const [amounts, setAmounts] = useState(() => Object.fromEntries(lines.map(row => [row.item.id, ''])));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const operation = useRef({ key: null, body: '' });

  const problems = {};
  for (const { item, available } of lines) {
    const typed = amounts[item.id];
    if (!String(typed ?? '').trim()) continue;
    const quantity = parseQuantity(typed);
    if (!Number.isFinite(quantity) || quantity < 0) problems[item.id] = 'Miqdorni to‘g‘ri yozing';
    else if (quantity > available) problems[item.id] = `Ko‘pi bilan ${quantityText(available)}`;
  }
  const chosen = lines
    .map(({ item }) => ({ original_item_id: item.id, quantity: parseQuantity(amounts[item.id]) }))
    .filter(row => Number.isFinite(row.quantity) && row.quantity > 0);

  const submit = async event => {
    event.preventDefault();
    if (Object.keys(problems).length) { toast.warning('Miqdorlarni tekshiring'); return; }
    if (!chosen.length) { toast.warning('Qaytariladigan miqdorni yozing'); return; }
    const body = { items: chosen.map(row => ({ ...row, quantity: String(row.quantity) })), note: note.trim() };
    const fingerprint = JSON.stringify(body);
    if (operation.current.body !== fingerprint) operation.current = { key: crypto.randomUUID(), body: fingerprint };
    setBusy(true);
    try {
      const sent = await inventoryApi.returnTransfer(transfer.id, { ...body, request_key: operation.current.key });
      toast.success(`Qaytarish #${sent?.id} jo‘natildi: ${transfer.source_tenant_name} qabul qilgach, uning omboriga qo‘shiladi`);
      onDone?.(sent);
    } catch (error) {
      toast.error(error.message || 'Qaytarish jo‘natilmadi');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal isOpen={Boolean(transfer)} onClose={() => !busy && onClose()} title={`Ortga qaytarish · #${transfer?.id}`} maxWidth={620}>
      <form className="xfer-modal" onSubmit={submit}>
        <p className="xfer-sub" style={{ margin: 0 }}>
          Tovar {transfer?.source_tenant_name} do‘koniga qaytadi: omboringizdan hozir chiqadi, u yerda qabul qilinganda qo‘shiladi.
        </p>
        <div className="xfer-receive-list">
          {lines.map(({ item, available }) => (
            <div key={item.id} className="xfer-receive-line" data-invalid={Boolean(problems[item.id])}>
              <div className="xfer-receive-top">
                <span className="xfer-name">
                  <strong>{item.destination_product_name || item.source_product_name}{item.destination_variant_name && !/^standart$/i.test(item.destination_variant_name) ? ` / ${item.destination_variant_name}` : ''}</strong>
                  <small>Qaytarish mumkin: {quantityText(available)} {item.unit || ''}</small>
                </span>
                <input className="xfer-input" style={{ width: 120 }} inputMode="decimal" placeholder="0"
                  aria-label={`${item.source_product_name}: qaytariladigan miqdor`}
                  value={amounts[item.id] ?? ''} aria-invalid={Boolean(problems[item.id])}
                  onChange={event => setAmounts(current => ({ ...current, [item.id]: event.target.value }))} />
                <button type="button" className="btn btn-secondary" style={{ padding: '8px 12px', fontSize: 12.5 }}
                  onClick={() => setAmounts(current => ({ ...current, [item.id]: String(available) }))}>Hammasi</button>
              </div>
              {problems[item.id] && <div className="xfer-line-error" role="alert">{problems[item.id]}</div>}
            </div>
          ))}
        </div>
        <input className="xfer-input" aria-label="Qaytarish izohi" placeholder="Izoh (ixtiyoriy): nega qaytarilyapti" maxLength={500}
          value={note} onChange={event => setNote(event.target.value)} />
        <div className="xfer-modal-foot">
          <div className="xfer-modal-buttons">
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>Bekor qilish</button>
            <button type="submit" className="btn btn-primary" disabled={busy}><Undo2 size={16} />{busy ? 'Jo‘natilmoqda…' : 'Ortga jo‘natish'}</button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

/** "Tafovutni yopish": the sending shop's owner records how a shortfall was settled. */
export function TransferCloseModal({ transfer, onClose, onDone, toast }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async event => {
    event.preventDefault();
    if (!reason.trim()) { toast.warning('Qanday hal bo‘lganini yozing'); return; }
    setBusy(true);
    try {
      await inventoryApi.closeTransferDiscrepancy(transfer.id, reason.trim());
      toast.success(`#${transfer.id} tafovuti yopildi`);
      onDone?.();
    } catch (error) {
      toast.error(error.message || 'Tafovut yopilmadi');
    } finally {
      setBusy(false);
    }
  };
  const short = (transfer?.items || []).filter(item => Number(item.quantity_received) !== Number(item.quantity_sent));
  return (
    <Modal isOpen={Boolean(transfer)} onClose={() => !busy && onClose()} title={`Tafovutni yopish · #${transfer?.id}`} maxWidth={560}>
      <form className="xfer-modal" onSubmit={submit}>
        <div className="xfer-item-goods">
          {short.map(item => (
            <div key={item.id} className="xfer-good">
              <span>{item.source_product_name}{item.discrepancy_reason ? ` — ${item.discrepancy_reason}` : ''}</span>
              <span>{quantityText(item.quantity_sent)} → {quantityText(item.quantity_received)} {item.unit || ''}</span>
            </div>
          ))}
        </div>
        <textarea className="xfer-input" style={{ height: 90, padding: 12, resize: 'vertical' }} aria-label="Qanday hal bo‘ldi"
          placeholder="Masalan: yetmagan 1 dona haydovchidan undirildi" value={reason} onChange={event => setReason(event.target.value)} />
        <div className="xfer-modal-foot">
          <div className="xfer-modal-buttons">
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>Bekor qilish</button>
            <button type="submit" className="btn btn-primary" disabled={busy}><CircleCheck size={16} />{busy ? 'Yopilmoqda…' : 'Tafovutni yopish'}</button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
