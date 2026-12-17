import { useEffect, useMemo, useRef, useState } from 'react';
import { Info, Minus, PackageSearch, Plus, ScanBarcode, Search, Send, Store, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { catalogApi, inventoryApi } from '../../../api/client';
import { useAccountDraft } from '../../../hooks/useAccountDraft';
import { useDebouncedValue } from '../../../hooks/usePaginatedList';
import {
  addToDraft, dispatchBody, draftProblems, quantityText, stepQuantity, unitTotals, variantTitle,
} from './transferModel.js';

const EMPTY_DRAFT = { destinationId: '', rows: [], note: '' };
const RESULT_LIMIT = 8;

export function Thumb({ variant }) {
  const [broken, setBroken] = useState(false);
  const letter = String(variant?.product_name || variant?.name || '?').trim().charAt(0).toLocaleUpperCase('uz');
  return (
    <span className="xfer-thumb" aria-hidden="true">
      {variant?.image && !broken ? <img src={variant.image} alt="" loading="lazy" onError={() => setBroken(true)} /> : letter}
    </span>
  );
}

/** "Boshqa filialga jo‘natish": pick the shop, find goods by name or barcode (a scanner's
 * Enter adds them), set the quantities, send. Only the goods travel; the receiving shop
 * decides their category when it receives them. The list survives a reload as a draft. */
export default function TransferComposer({ targets, loadingTargets, isOwner, toast, confirm, onSent }) {
  const [draft, setDraft, resetDraft] = useAccountDraft('transfer_draft', EMPTY_DRAFT);
  const rows = useMemo(() => (Array.isArray(draft?.rows) ? draft.rows : []), [draft]);
  const note = draft?.note || '';
  const chosenId = draft?.destinationId || '';
  const destinationId = targets.some(shop => String(shop.id) === String(chosenId))
    ? String(chosenId)
    : targets.length === 1 ? String(targets[0].id) : '';
  const update = patch => setDraft(current => ({ ...EMPTY_DRAFT, ...current, ...patch }));
  const setRows = change => setDraft(current => {
    const before = Array.isArray(current?.rows) ? current.rows : [];
    return { ...EMPTY_DRAFT, ...current, rows: typeof change === 'function' ? change(before) : change };
  });

  const [query, setQuery] = useState('');
  const [results, setResults] = useState({ query: '', items: [] });
  const [highlight, setHighlight] = useState(0);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const requestKey = useRef({ key: null, body: '' });
  const searchRef = useRef(null);
  const settled = useDebouncedValue(query.trim(), 220);

  useEffect(() => {
    if (!settled) return undefined;
    const controller = new AbortController();
    catalogApi.getVariants({ search: settled, in_stock: true, page: 1, page_size: RESULT_LIMIT }, { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        setResults({ query: settled, items: data.results || data || [] });
        setHighlight(0);
      })
      .catch(error => {
        if (controller.signal.aborted) return;
        setResults({ query: settled, items: [], error: error.message });
      });
    return () => controller.abort();
  }, [settled]);

  // The last list stays on screen while the next one is on its way; Enter only trusts a list
  // that belongs to what is typed now.
  const typed = query.trim();
  const visible = typed ? results.items : [];
  const fresh = Boolean(typed) && results.query === typed;
  const add = variant => {
    setRows(current => addToDraft(current, variant));
    setQuery('');
    setResults({ query: '', items: [] });
    setOpen(false);
    searchRef.current?.focus();
  };

  // A barcode scanner types the code and presses Enter before any list arrives: look the
  // code up exactly, so the goods are added straight away.
  const addTyped = async () => {
    if (!typed) return;
    if (fresh && visible.length) {
      add(visible[Math.min(highlight, visible.length - 1)]);
      return;
    }
    try {
      const data = await catalogApi.getVariants({ lookup: typed, in_stock: true, page: 1, page_size: 2 });
      const found = data.results || data || [];
      if (found.length === 1) add(found[0]);
      else setOpen(true);
    } catch (error) {
      toast.error(error.message || 'Tovar topilmadi');
    }
  };

  const onSearchKey = event => {
    if (event.key === 'ArrowDown' && visible.length) {
      event.preventDefault();
      setOpen(true);
      setHighlight(index => (index + 1) % visible.length);
    } else if (event.key === 'ArrowUp' && visible.length) {
      event.preventDefault();
      setHighlight(index => (index - 1 + visible.length) % visible.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      addTyped();
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  };

  const problems = draftProblems(rows);
  const total = unitTotals(rows, row => row.quantity, row => row.variant.unit);
  const target = targets.find(shop => String(shop.id) === destinationId);

  const send = async event => {
    event.preventDefault();
    setShowErrors(true);
    if (!target) { toast.warning('Qaysi filialga jo‘natishni tanlang'); return; }
    if (!rows.length) { toast.warning('Jo‘natiladigan tovarni qo‘shing'); searchRef.current?.focus(); return; }
    if (Object.keys(problems).length) { toast.warning('Miqdorlarni tekshiring'); return; }
    const confirmed = await confirm({
      title: `${target.name} filialiga jo‘natilsinmi?`,
      message: `${rows.length} xil tovar (${total}) omboringizdan hozir chiqadi va filial «Qabul qilish»ni bosgach uning omboriga qo‘shiladi.`,
      confirmText: 'Ha, jo‘natish', cancelText: 'Tekshirish', type: 'info',
    });
    if (!confirmed) return;
    const base = dispatchBody({ requestKey: '', destinationId, rows, note });
    const fingerprint = JSON.stringify(base);
    // The same list retried after a lost answer keeps its key, so it is sent only once.
    if (requestKey.current.body !== fingerprint) requestKey.current = { key: crypto.randomUUID(), body: fingerprint };
    setBusy(true);
    try {
      const transfer = await inventoryApi.createTransfer({ ...base, request_key: requestKey.current.key });
      requestKey.current = { key: null, body: '' };
      resetDraft();
      update({ destinationId });
      setShowErrors(false);
      toast.success(`#${transfer?.id} jo‘natildi: ${target.name} qabul qilgach, tovar uning omboriga qo‘shiladi`);
      onSent?.(transfer);
    } catch (error) {
      toast.error(error.message || 'Tovar jo‘natilmadi. Qayta urinib ko‘ring.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="xfer-card" onSubmit={send} aria-label="Boshqa filialga jo‘natish">
      <div className="xfer-card-head">
        <div>
          <h3 className="xfer-title"><span className="xfer-title-icon"><Send size={17} /></span>Boshqa filialga jo‘natish</h3>
          <p className="xfer-sub">Faqat tovar va miqdor. Qaysi kategoriyaga qo‘yishni qabul qiluvchi o‘zi tanlaydi.</p>
        </div>
      </div>

      <div className="xfer-step">
        <div className="xfer-step-label" id="xfer-shop-label"><span className="xfer-step-num">1</span>Qaysi filialga</div>
        {!loadingTargets && targets.length === 0 ? (
          <div className="xfer-empty">
            <Store size={26} />
            <strong style={{ color: 'var(--text-primary)' }}>Jo‘natish uchun boshqa do‘kon yo‘q</strong>
            <span>Tovar faqat o‘zingizning boshqa faol do‘koningizga o‘tadi. Boshqa sotuvchiga tovar B2B savdo orqali beriladi.</span>
            {isOwner && <Link to="/my-tenants" style={{ color: 'var(--primary)', fontWeight: 650 }}>Mening do‘konlarim →</Link>}
          </div>
        ) : (
          <div className="xfer-shops" role="radiogroup" aria-labelledby="xfer-shop-label">
            {targets.map(shop => (
              <button key={shop.id} type="button" role="radio" className="xfer-shop"
                aria-checked={String(shop.id) === destinationId}
                onClick={() => update({ destinationId: String(shop.id) })}>
                <span className="xfer-shop-icon"><Store size={16} /></span>
                <span className="xfer-shop-text">
                  <span className="xfer-shop-name">{shop.name}</span>
                  <span className="xfer-shop-meta">{shop.address || 'Filial'}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="xfer-step">
        <label className="xfer-step-label" htmlFor="xfer-search"><span className="xfer-step-num">2</span>Tovarlar</label>
        <div className="xfer-search">
          <div className="xfer-search-box">
            <Search size={18} />
            <input id="xfer-search" ref={searchRef} value={query} autoComplete="off"
              placeholder="Tovar nomi yoki shtrix-kod"
              role="combobox" aria-expanded={open && Boolean(typed)} aria-controls="xfer-results" aria-autocomplete="list"
              onChange={event => { setQuery(event.target.value); setOpen(true); }}
              onFocus={() => setOpen(true)}
              onBlur={() => setTimeout(() => setOpen(false), 150)}
              onKeyDown={onSearchKey} />
            <span className="xfer-kbd"><ScanBarcode size={12} style={{ verticalAlign: '-2px' }} /> Enter — qo‘shish</span>
          </div>
          {open && typed && (
            <div className="xfer-results" id="xfer-results" role="listbox" aria-label="Topilgan tovarlar">
              {visible.map((variant, index) => {
                const inList = rows.find(row => row.variant.id === variant.id);
                return (
                  <button key={variant.id} type="button" role="option" className="xfer-result"
                    aria-selected={index === highlight}
                    onMouseEnter={() => setHighlight(index)}
                    onMouseDown={event => event.preventDefault()}
                    onClick={() => add(variant)}>
                    <Thumb variant={variant} />
                    <span className="xfer-name">
                      <strong>{variantTitle(variant)}</strong>
                      <small>{[variant.barcode, variant.category_name].filter(Boolean).join(' · ') || 'Shtrix-kodsiz'}</small>
                    </span>
                    {inList && <span className="xfer-chip xfer-chip--purple">Ro‘yxatda {quantityText(inList.quantity)}</span>}
                    <span className="xfer-chip xfer-chip--green">{quantityText(variant.stock_quantity)} {variant.unit}</span>
                  </button>
                );
              })}
              {fresh && !visible.length && (
                <div className="xfer-result-empty">{results.error || 'Omborda bunday tovar topilmadi'}</div>
              )}
              {!fresh && !visible.length && <div className="xfer-result-empty">Qidirilmoqda…</div>}
            </div>
          )}
        </div>

        {rows.length === 0 ? (
          <div className="xfer-empty" style={open && typed ? { visibility: 'hidden' } : undefined}>
            <PackageSearch size={28} />
            <span>Tovarni nomi yoki shtrix-kodi bilan qidiring, skaner bilan ham bo‘ladi.</span>
          </div>
        ) : (
          <div className="xfer-lines" aria-label="Jo‘natiladigan tovarlar">
            {rows.map(row => {
              const problem = showErrors || row.quantity !== '' ? problems[row.variant.id] : '';
              return (
                <div key={row.variant.id} className="xfer-line" data-invalid={Boolean(problem)}>
                  <div className="xfer-line-main">
                    <Thumb variant={row.variant} />
                    <span className="xfer-name">
                      <strong>{variantTitle(row.variant)}</strong>
                      <small>Omborda {quantityText(row.variant.stock_quantity ?? 0)} {row.variant.unit}{row.variant.barcode ? ` · ${row.variant.barcode}` : ''}</small>
                    </span>
                  </div>
                  <div className="xfer-qty" style={{ display: 'flex', alignItems: 'center' }}>
                    <div className="xfer-stepper">
                      <button type="button" aria-label="Bittaga kamaytirish" disabled={!(Number(stepQuantity(row.quantity, 0)) > 1)}
                        onClick={() => setRows(current => current.map(item => item.variant.id === row.variant.id ? { ...item, quantity: stepQuantity(item.quantity, -1) } : item))}>
                        <Minus size={15} />
                      </button>
                      <input inputMode="decimal" aria-label={`${variantTitle(row.variant)} miqdori`} value={row.quantity}
                        aria-invalid={Boolean(problem)}
                        onChange={event => setRows(current => current.map(item => item.variant.id === row.variant.id ? { ...item, quantity: event.target.value } : item))} />
                      <button type="button" aria-label="Bittaga ko‘paytirish"
                        onClick={() => setRows(current => current.map(item => item.variant.id === row.variant.id ? { ...item, quantity: stepQuantity(item.quantity, 1) } : item))}>
                        <Plus size={15} />
                      </button>
                    </div>
                    <span className="xfer-unit">{row.variant.unit}</span>
                  </div>
                  <button type="button" className="xfer-icon-btn" aria-label={`${variantTitle(row.variant)} — ro‘yxatdan olib tashlash`}
                    onClick={() => setRows(current => current.filter(item => item.variant.id !== row.variant.id))}>
                    <X size={16} />
                  </button>
                  {problem && <div className="xfer-line-error" role="alert">{problem}</div>}
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="xfer-step">
        <label className="xfer-step-label" htmlFor="xfer-note"><span className="xfer-step-num">3</span>Izoh (ixtiyoriy)</label>
        <input id="xfer-note" className="xfer-input" maxLength={500} value={note}
          placeholder="Masalan: haydovchi Akmal olib boradi"
          onChange={event => update({ note: event.target.value })} />
      </div>

      <div className="xfer-footer">
        <div className="xfer-total">
          <strong>{rows.length ? `${rows.length} xil tovar · ${total || '—'}` : 'Ro‘yxat bo‘sh'}</strong>
          <span>{target ? `${target.name} filialiga` : 'Filialni tanlang'}</span>
        </div>
        <button type="submit" className="btn btn-primary xfer-send" disabled={busy || !targets.length}>
          <Send size={16} />{busy ? 'Jo‘natilmoqda…' : 'Jo‘natish'}
        </button>
      </div>
      <div className="xfer-note">
        <Info size={15} />
        <span>Tovar omboringizdan darhol chiqadi va «Yo‘lda» turadi. Filial «Qabul qilish»ni bosganda uning omboriga qo‘shiladi: filialda bor tovar o‘ziga qo‘shiladi, yangisi uchun filial kategoriya tanlaydi yoki yangisini ochadi.</span>
      </div>
    </form>
  );
}
