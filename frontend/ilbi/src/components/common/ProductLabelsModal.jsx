import { useEffect, useMemo, useRef, useState } from 'react';
import Modal from './Modal';
import { catalogApi, pricesApi } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import {
  LABEL_SIZES, MAX_LABELS, labelDocument, labelsPerSheet, oldPriceFromHistory, printLabelDocument, sizeKeyOf,
} from '../../utils/productLabels';
import { Printer, Sparkles, Info, Trash2 } from 'lucide-react';
import CustomSelect from './CustomSelect';
import VariantSearchBox from '../inventory/documents/VariantSearchBox';

const fieldLabel = { display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)', marginBottom: 6 };
const checkLabel = on => ({
  display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer', userSelect: 'none',
  color: on ? 'var(--text-primary)' : 'var(--text-muted)',
});
const box = { accentColor: 'var(--primary)', width: 16, height: 16, cursor: 'pointer' };
const titleOf = variant => [variant.product_name, variant.name && variant.name !== 'Standart' && variant.name !== variant.product_name ? variant.name : '']
  .filter(Boolean).join(' / ') || variant.name || '';

function GenerateButton({ line, canGenerate, busy, onGenerate, compact = false }) {
  const { barcode } = line.variant;
  if (barcode && /^\d{12,13}$/.test(barcode)) return null;
  if (compact && barcode) return null;
  if (!canGenerate) return <span style={{ fontSize: 12, color: 'var(--accent-rose)' }}>Shtrix-kodni yaratish uchun do‘kon egasiga murojaat qiling</span>;
  return (
    <button type="button" className="btn btn-primary" onClick={() => onGenerate(line)} disabled={Boolean(busy)}
      style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, padding: compact ? '4px 8px' : undefined }}>
      <Sparkles size={14} />
      <span>{busy === line.key ? 'Kutilmoqda…' : (!barcode ? 'Raqamli shtrix-kod yaratish' : 'Raqamli EAN-13 kodiga o‘tkazish')}</span>
    </button>
  );
}

let lineKeys = 0;
const makeLine = (variant, copies = 1) => ({ key: ++lineKeys, variant, copies: String(copies), oldPrice: '' });

/**
 * Barcode labels for one product or many (F-18): ready roll sizes, A4 sheets, the old price
 * crossed out after a price drop. `variant` opens it for one product; `lines`
 * ([{ variant, copies }]) for several, e.g. an intake document's lines.
 */
export default function ProductLabelsModal({ variant: initialVariant, lines: initialLines, canGenerate, onClose, onChanged }) {
  const toast = useToast();
  const [lines, setLines] = useState(() => (initialLines || (initialVariant ? [{ variant: initialVariant, copies: 1 }] : []))
    .map(line => makeLine(line.variant, line.copies)));
  const [busy, setBusy] = useState(0);
  const [options, setOptions] = useState({ format: 'a4', width: 50, height: 30, showName: true, showPrice: true, showOldPrice: false });
  const update = (field, value) => setOptions(prev => ({ ...prev, [field]: value }));
  const setLine = (key, patch) => setLines(prev => prev.map(line => line.key === key ? { ...line, ...patch } : line));
  const asked = useRef(new Set());
  const several = lines.length > 1 || !initialVariant;

  // The old price comes from the latest price change, when it lowered the price. It is
  // asked once per product and only when the person wants it on the label.
  useEffect(() => {
    if (!options.showOldPrice) return undefined;
    const controller = new AbortController();
    for (const line of lines) {
      if (asked.current.has(line.variant.id)) continue;
      asked.current.add(line.variant.id);
      pricesApi.history({ variant: line.variant.id, page_size: 1 }, { signal: controller.signal })
        .then(data => {
          const old = oldPriceFromHistory(data?.results ?? data);
          if (old) setLines(prev => prev.map(row => row.variant.id === line.variant.id && !row.oldPrice ? { ...row, oldPrice: old } : row));
        })
        .catch(() => asked.current.delete(line.variant.id));
    }
    return () => controller.abort();
  }, [options.showOldPrice, lines]);

  const printLines = lines.map(line => ({ variant: line.variant, copies: Number(line.copies), oldPrice: line.oldPrice }));
  const total = printLines.reduce((sum, line) => sum + (Number.isFinite(line.copies) ? line.copies : 0), 0);
  const perSheet = labelsPerSheet(options.width, options.height);

  const preview = useMemo(() => {
    const first = lines[0];
    if (!first) return { html: '', error: 'Yorliq uchun mahsulot qo‘shing.' };
    if (!first.variant.barcode) return { html: '', error: 'Bu mahsulotga hali shtrix-kod berilmagan.' };
    try { return { html: labelDocument([{ variant: first.variant, copies: 1, oldPrice: first.oldPrice }], options, { preview: true }), error: '' }; }
    catch (error) { return { html: '', error: error.message }; }
  }, [lines, options]);

  const problem = useMemo(() => {
    if (!lines.length) return 'Yorliq uchun mahsulot qo‘shing.';
    try { labelDocument(printLines, options); return ''; }
    catch (error) { return error.message; }
  }, [lines, options]); // eslint-disable-line react-hooks/exhaustive-deps

  const generate = async line => {
    if (busy) return;
    setBusy(line.key);
    try {
      const updated = await catalogApi.generateBarcode(line.variant.id, { force: true });
      setLine(line.key, { variant: updated });
      onChanged?.();
      toast.success('Yangi raqamli EAN-13 shtrix-kod yaratildi');
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(0);
    }
  };

  const add = variant => {
    if (lines.some(line => line.variant.id === variant.id)) { toast.info('Bu mahsulot ro‘yxatda bor.'); return; }
    setLines(prev => [...prev, makeLine(variant)]);
  };

  const print = () => {
    try { printLabelDocument(labelDocument(printLines, options)); }
    catch (error) { toast.error(error.message); }
  };

  const sizeKey = sizeKeyOf(options.width, options.height);
  const pickSize = key => {
    const size = LABEL_SIZES.find(item => item.key === key);
    if (size) setOptions(prev => ({ ...prev, width: size.width, height: size.height, showName: size.height < 23 ? false : prev.showName }));
  };

  const single = !several && lines[0];
  return (
    <Modal isOpen onClose={onClose} title={several ? 'Yorliqlarni chop etish' : 'Shtrix-kod yorlig‘ini chop etish'} maxWidth={several ? 820 : 680}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {single && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, padding: '12px 16px', borderRadius: 'var(--radius-md, 12px)', background: 'var(--bg-chip)', border: '1px solid var(--border-subtle)' }}>
            <div>
              <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-primary)' }}>{single.variant.product_name || single.variant.name}</div>
              <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 2 }}>Variant: <strong>{single.variant.name}</strong></div>
            </div>
            <GenerateButton line={single} canGenerate={canGenerate} busy={busy} onGenerate={generate} />
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 12, padding: 16, borderRadius: 'var(--radius-md, 12px)', background: 'var(--bg-surface)', border: '1px solid var(--border-subtle)' }}>
          <div>
            <label id="product-labels-modal-format-label" style={fieldLabel}>Qog‘oz formati</label>
            <CustomSelect aria-labelledby="product-labels-modal-format-label" data-api-field="format" value={options.format} onChange={val => update('format', val)}
              options={[{ value: 'a4', label: 'A4 varaq' }, { value: 'label', label: 'Yorliq printeri' }]} size="sm" fullWidth />
          </div>
          <div>
            <label id="product-labels-modal-size-label" style={fieldLabel}>O‘lcham</label>
            <CustomSelect aria-labelledby="product-labels-modal-size-label" data-testid="labels-size" value={sizeKey} onChange={pickSize}
              options={[...LABEL_SIZES.map(size => ({ value: size.key, label: `${size.width}×${size.height} mm` })), { value: 'custom', label: 'O‘zim kiritaman' }]} size="sm" fullWidth />
          </div>
          <div>
            <label htmlFor="product-labels-modal-width" style={fieldLabel}>Eni (mm)</label>
            <input id="product-labels-modal-width" data-api-field="width" className="input-field" type="number" min="30" max="190" value={options.width}
              onChange={e => update('width', e.target.value)} style={{ padding: '8px 10px', fontSize: 13 }} />
          </div>
          <div>
            <label htmlFor="product-labels-modal-height" style={fieldLabel}>Bo‘yi (mm)</label>
            <input id="product-labels-modal-height" data-api-field="height" className="input-field" type="number" min="20" max="100" value={options.height}
              onChange={e => update('height', e.target.value)} style={{ padding: '8px 10px', fontSize: 13 }} />
          </div>
          {single && (
            <div>
              <label htmlFor="product-labels-modal-copies" style={fieldLabel}>Nusxa soni</label>
              <input id="product-labels-modal-copies" data-api-field="copies" className="input-field" type="number" min="1" max="200" value={single.copies}
                onChange={e => setLine(single.key, { copies: e.target.value })} style={{ padding: '8px 10px', fontSize: 13 }} />
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}>
          <label style={checkLabel(options.showName)}>
            <input type="checkbox" checked={options.showName} onChange={e => update('showName', e.target.checked)} style={box} />
            <span>Mahsulot nomini chiqarish</span>
          </label>
          <label style={checkLabel(options.showPrice)}>
            <input type="checkbox" checked={options.showPrice} onChange={e => update('showPrice', e.target.checked)} style={box} />
            <span>Mahsulot narxini chiqarish</span>
          </label>
          <label style={checkLabel(options.showOldPrice && options.showPrice)}>
            <input type="checkbox" data-testid="labels-old-price" checked={options.showOldPrice} disabled={!options.showPrice}
              onChange={e => update('showOldPrice', e.target.checked)} style={box} />
            <span>Eski narxni ustidan chizib chiqarish</span>
          </label>
        </div>

        {single && options.showOldPrice && options.showPrice && (
          <div style={{ maxWidth: 220 }}>
            <label htmlFor="product-labels-modal-old" style={fieldLabel}>Eski narx</label>
            <input id="product-labels-modal-old" data-testid="labels-old-value" className="input-field" type="number" min="0" value={single.oldPrice}
              onChange={e => setLine(single.key, { oldPrice: e.target.value })} placeholder="Narx tushgan bo‘lsa" style={{ padding: '8px 10px', fontSize: 13 }} />
          </div>
        )}

        {several && (
          <div data-testid="labels-lines" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <VariantSearchBox onPick={add} showStock={false} />
            {lines.length > 0 && (
              <div style={{ border: '1px solid var(--border-subtle)', borderRadius: 'var(--radius-md, 12px)', overflow: 'auto', maxHeight: 260 }}>
                <table className="table" style={{ width: '100%', fontSize: 13 }}>
                  <thead><tr><th>Mahsulot</th><th>Shtrix-kod</th><th style={{ width: 90 }}>Nusxa</th>{options.showOldPrice && options.showPrice && <th style={{ width: 120 }}>Eski narx</th>}<th style={{ width: 40 }} /></tr></thead>
                  <tbody>
                    {lines.map(line => (
                      <tr key={line.key} data-testid={`labels-line-${line.variant.id}`}>
                        <td>{titleOf(line.variant)}</td>
                        <td>{line.variant.barcode
                          ? <span style={{ fontFamily: 'monospace' }}>{line.variant.barcode}</span>
                          : <GenerateButton line={line} canGenerate={canGenerate} busy={busy} onGenerate={generate} compact />}</td>
                        <td><input className="input-field" type="number" min="1" max="200" aria-label="Nusxa soni" value={line.copies}
                          onChange={e => setLine(line.key, { copies: e.target.value })} style={{ padding: '6px 8px', fontSize: 13 }} /></td>
                        {options.showOldPrice && options.showPrice && (
                          <td><input className="input-field" type="number" min="0" aria-label="Eski narx" value={line.oldPrice}
                            onChange={e => setLine(line.key, { oldPrice: e.target.value })} style={{ padding: '6px 8px', fontSize: 13 }} /></td>
                        )}
                        <td><button type="button" className="btn btn-secondary" aria-label="Ro‘yxatdan olib tashlash"
                          onClick={() => setLines(prev => prev.filter(row => row.key !== line.key))} style={{ padding: 6 }}><Trash2 size={14} /></button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-secondary)' }}>Yorliq namunasi{several && lines.length ? ' (birinchi mahsulot)' : ''}:</span>
          {preview.error ? (
            <div role="alert" style={{ padding: '24px 16px', textAlign: 'center', borderRadius: 'var(--radius-md, 12px)', background: 'rgba(var(--danger-rgb), 0.08)', border: '1px dashed rgba(var(--danger-rgb), 0.3)', color: 'var(--accent-rose)', fontSize: 13 }}>
              {preview.error}
            </div>
          ) : (
            <div style={{ borderRadius: 'var(--radius-md, 12px)', border: '1px solid var(--border-subtle)', background: 'var(--bg-chip, #f8fafc)', padding: 16, display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
              <div style={{ width: '100%', maxWidth: 380, aspectRatio: `${options.width || 50} / ${options.height || 30}`, borderRadius: 8, overflow: 'hidden', boxShadow: '0 4px 14px rgba(0, 0, 0, 0.08), 0 1px 3px rgba(0, 0, 0, 0.05)', background: '#ffffff' }}>
                <iframe title="Yorliq namunasi" sandbox="" srcDoc={preview.html} style={{ width: '100%', height: '100%', border: 'none', display: 'block' }} />
              </div>
            </div>
          )}
        </div>

        <div data-testid="labels-summary" style={{ fontSize: 12.5, color: problem && !preview.error ? 'var(--accent-rose)' : 'var(--text-secondary)' }}>
          {problem && !preview.error ? problem : `Jami ${total} ta yorliq${options.format === 'a4' && perSheet ? `, A4 varaqqa ${perSheet} tadan — ${Math.ceil(total / perSheet)} varaq` : ''}. Bir martada ko‘pi bilan ${MAX_LABELS} ta.`}
        </div>

        <div style={{ fontSize: 11.5, color: 'var(--text-muted)', lineHeight: 1.4, display: 'flex', alignItems: 'center', gap: 6 }}>
          <Info size={13} style={{ flexShrink: 0, opacity: 0.7 }} />
          <span>Chop etish dialogida masshtabni 100% qiling va brauzerning sahifa sarlavhasi hamda pastki yozuvlarini o‘chirib qo‘ying.</span>
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 4 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>Bekor qilish</button>
          <button type="button" className="btn btn-primary" data-testid="labels-print" disabled={Boolean(busy) || Boolean(problem)} onClick={print} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <Printer size={15} />
            <span>Chop Etish</span>
          </button>
        </div>
      </div>
    </Modal>
  );
}
