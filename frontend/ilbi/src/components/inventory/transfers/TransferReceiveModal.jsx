import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, FolderPlus, Minus, PackageCheck, Plus } from 'lucide-react';
import Modal from '../../common/Modal';
import CustomSelect from '../../common/CustomSelect';
import IlbiLoader from '../../common/IlbiLoader';
import { inventoryApi } from '../../../api/client';
import { Thumb } from './TransferComposer';
import {
  NEW_CATEGORY, categoryChoices, parseQuantity, quantityText, receiveBody, receiveProblems, receiveRows,
  receiveSummary, stepQuantity, variantTitle,
} from './transferModel.js';

const lineVariant = line => ({ product_name: line.product_name, name: line.variant_name });

/** "Qabul qilish": the receiving shop checks what arrived and decides where new goods go.
 * Goods it already has are added to them; for the rest it picks one of its categories or
 * names a new one (the sender's category name is offered first). */
export default function TransferReceiveModal({ transfer, onClose, onReceived, toast }) {
  const [plan, setPlan] = useState(null);
  const [rows, setRows] = useState({});
  const [failed, setFailed] = useState('');
  const [busy, setBusy] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const operation = useRef({ key: null, body: '' });
  const transferId = transfer?.id;

  useEffect(() => {
    if (!transferId) return undefined;
    const controller = new AbortController();
    inventoryApi.getTransferReceivePlan(transferId, { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        setPlan(data);
        setRows(receiveRows(data));
      })
      .catch(error => { if (!controller.signal.aborted) setFailed(error.message || 'Ma’lumot yuklanmadi'); });
    return () => controller.abort();
  }, [transferId]);

  const lines = useMemo(() => plan?.items || [], [plan]);
  const problems = receiveProblems(plan, rows);
  const summary = receiveSummary(plan, rows);
  const loose = lines.filter(line => !line.match);
  const currencies = new Set(loose.map(line => line.currency));
  const bulkChoices = currencies.size === 1 ? categoryChoices(plan?.categories, [...currencies][0]) : [];
  const edit = (id, patch) => setRows(current => ({ ...current, [id]: { ...current[id], ...patch } }));
  const setEveryCategory = value => setRows(current => {
    const next = { ...current };
    for (const line of loose) next[line.item_id] = { ...next[line.item_id], category: value };
    return next;
  });

  const submit = async event => {
    event.preventDefault();
    setShowErrors(true);
    if (Object.keys(problems).length) { toast.warning('Belgilangan qatorlarni to‘ldiring'); return; }
    const body = receiveBody(plan, rows);
    const fingerprint = JSON.stringify(body);
    // A retry of the same answers after a lost reply is applied once.
    if (operation.current.body !== fingerprint) operation.current = { key: crypto.randomUUID(), body: fingerprint };
    setBusy(true);
    try {
      const received = await inventoryApi.acceptTransfer(transferId, { ...body, idempotency_key: operation.current.key });
      toast.success(received?.status === 'discrepancy'
        ? `#${transferId} qabul qilindi, farq qayd etildi`
        : `#${transferId} qabul qilindi: tovar omboringizga qo‘shildi`);
      onReceived?.(received);
    } catch (error) {
      toast.error(error.message || 'Qabul qilinmadi');
    } finally {
      setBusy(false);
    }
  };

  const title = plan?.kind === 'return' ? `Qaytgan tovarni qabul qilish · #${transferId}` : `Qabul qilish · #${transferId}`;
  return (
    <Modal isOpen={Boolean(transfer)} onClose={() => !busy && onClose()} title={title} maxWidth={860}>
      {!plan ? (
        failed ? <p role="alert" style={{ color: 'var(--accent-rose)', margin: 0 }}>{failed}</p> : <IlbiLoader label="Yuklanmoqda…" />
      ) : (
        <form className="xfer-modal" onSubmit={submit}>
          <div className="xfer-modal-intro">
            <span className="xfer-chip xfer-chip--purple">{plan.source_tenant_name} dan</span>
            <span>{lines.length} xil tovar</span>
            {plan.note && <span>· Izoh: {plan.note}</span>}
          </div>

          {loose.length > 1 && bulkChoices.length > 0 && (
            <div className="xfer-bulk">
              <span id="xfer-bulk-label"><FolderPlus size={15} style={{ verticalAlign: '-3px', marginRight: 6 }} />Yangi tovarlarning hammasini bitta kategoriyaga:</span>
              <CustomSelect aria-labelledby="xfer-bulk-label" value="" placeholder="Kategoriyani tanlang" size="sm" fullWidth
                options={[...bulkChoices, { value: NEW_CATEGORY, label: '+ Yangi kategoriya' }]}
                onChange={setEveryCategory} />
            </div>
          )}

          <div className="xfer-receive-list">
            {lines.map(line => {
              const row = rows[line.item_id];
              if (!row) return null;
              const problem = showErrors ? problems[line.item_id] : '';
              const received = parseQuantity(row.received);
              const short = Number.isFinite(received) && received !== Number(line.quantity_sent);
              const choices = categoryChoices(plan.categories, line.currency);
              const label = variantTitle(lineVariant(line));
              return (
                <div key={line.item_id} className="xfer-receive-line" data-invalid={Boolean(problem)}>
                  <div className="xfer-receive-top">
                    <Thumb variant={lineVariant(line)} />
                    <span className="xfer-name">
                      <strong>{label}</strong>
                      <small>{[line.barcode, line.source_category_name && `Jo‘natuvchida: ${line.source_category_name}`].filter(Boolean).join(' · ') || 'Shtrix-kodsiz'}</small>
                    </span>
                    <span className="xfer-chip">Yuborildi {quantityText(line.quantity_sent)} {line.unit}</span>
                  </div>
                  <div className="xfer-receive-grid">
                    <span className="xfer-field-label">Keldi</span>
                    <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                      <div className="xfer-stepper">
                        <button type="button" aria-label="Bittaga kamaytirish" disabled={!(received > 0)}
                          onClick={() => edit(line.item_id, { received: stepQuantity(row.received, -1) })}><Minus size={15} /></button>
                        <input inputMode="decimal" aria-label={`${label}: kelgan miqdor`} value={row.received}
                          aria-invalid={Boolean(problem) && /miqdor|ko‘p|Dona/.test(problem)}
                          onChange={event => edit(line.item_id, { received: event.target.value })} />
                        <button type="button" aria-label="Bittaga ko‘paytirish" disabled={received >= Number(line.quantity_sent)}
                          onClick={() => edit(line.item_id, { received: stepQuantity(row.received, 1) })}><Plus size={15} /></button>
                      </div>
                      <span className="xfer-unit" style={{ marginLeft: 0 }}>{line.unit}</span>
                      {short && <span className="xfer-chip xfer-chip--amber">Farq: {quantityText(Number(line.quantity_sent) - received)} {line.unit}</span>}
                    </div>

                    {short && <>
                      <span className="xfer-field-label">Sababi</span>
                      <input className="xfer-input" aria-label={`${label}: farq sababi`} value={row.reason}
                        placeholder="Masalan: 1 dona singan keldi" maxLength={300}
                        onChange={event => edit(line.item_id, { reason: event.target.value })} />
                    </>}

                    {received > 0 && <>
                      <span className="xfer-field-label">Qayerga</span>
                      {line.match ? (
                        <div className="xfer-match">
                          <CheckCircle2 size={16} />
                          <span>Omborda bor: {variantTitle({ product_name: line.match.product_name, name: line.match.variant_name })}{line.match.category_name ? ` (${line.match.category_name})` : ''} — qoldig‘iga qo‘shiladi</span>
                        </div>
                      ) : (
                        <div className="xfer-place">
                          <CustomSelect aria-label={`${label}: kategoriya`} value={row.category} size="md" fullWidth
                            placeholder="Kategoriyani tanlang"
                            options={[...choices, { value: NEW_CATEGORY, label: '+ Yangi kategoriya' }]}
                            onChange={value => edit(line.item_id, { category: value })} />
                          {row.category === NEW_CATEGORY && (
                            <input className="xfer-input" aria-label={`${label}: yangi kategoriya nomi`} value={row.newName}
                              placeholder="Yangi kategoriya nomi" maxLength={150}
                              onChange={event => edit(line.item_id, { newName: event.target.value })} />
                          )}
                        </div>
                      )}
                    </>}
                  </div>
                  {problem && <div className="xfer-line-error" role="alert">{problem}</div>}
                </div>
              );
            })}
          </div>

          <div className="xfer-modal-foot">
            <div className="xfer-total">
              <strong>{summary.amount ? `Omborga qo‘shiladi: ${summary.amount}` : 'Hech narsa qo‘shilmaydi'}</strong>
              <span>
                {summary.newCards ? `${summary.newCards} ta yangi tovar kartasi ochiladi` : 'Hammasi mavjud tovarlarga qo‘shiladi'}
                {summary.newCategories ? ` · ${summary.newCategories} ta yangi kategoriya` : ''}
              </span>
            </div>
            <div className="xfer-modal-buttons">
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>Bekor qilish</button>
              <button type="submit" className="btn btn-primary xfer-receive-btn" disabled={busy}>
                <PackageCheck size={16} />{busy ? 'Qabul qilinmoqda…' : 'Qabul qilish'}
              </button>
            </div>
          </div>
        </form>
      )}
    </Modal>
  );
}
