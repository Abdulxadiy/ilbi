import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Camera, Search } from 'lucide-react';
import { catalogApi } from '../../../api/client';
import { useTenant } from '../../../context/TenantContext';
import { useToast } from '../../../context/ToastContext';
import { useDebouncedValue, usePaginatedList } from '../../../hooks/usePaginatedList';
import CameraBarcodeScanner from '../../common/CameraBarcodeScanner';

/**
 * Find a product by name, SKU, code or barcode. A hand scanner types the code and
 * presses Enter: an exact code match is added at once, otherwise the first result.
 * `showStock={false}` hides the system's quantity (a blind stocktake count).
 */
export default function VariantSearchBox({
  onPick, disabled = false, autoFocus = false, showStock = true,
  placeholder = 'Tovar nomi, SKU yoki shtrix-kod (skaner bilan ham)', dropUp = false, className = '', ref = null,
}) {
  const { activeTenant } = useTenant();
  const toast = useToast();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(0);
  const [cameraOpen, setCameraOpen] = useState(false);
  const boxRef = useRef(null);
  const inputRef = useRef(null);
  const settled = useDebouncedValue(query.trim());
  const list = usePaginatedList(catalogApi.getVariants, { search: settled },
    { tenantId: activeTenant?.id, pageSize: 8, enabled: Boolean(settled) && !disabled });
  const results = settled ? list.items : [];

  useEffect(() => {
    const close = event => { if (boxRef.current && !boxRef.current.contains(event.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  useEffect(() => { if (autoFocus) inputRef.current?.focus(); }, [autoFocus]);
  // A parent may focus the box (the receiving sheet returns the cursor here after a row).
  useImperativeHandle(ref, () => ({ focus: () => inputRef.current?.focus() }), []);

  const choose = (variant, scanned) => {
    onPick(variant, { scanned });
    setOpen(false);
    setHighlighted(0);
    inputRef.current?.focus();
  };
  const pick = variant => { setQuery(''); choose(variant, false); };

  // The box is emptied when Enter is pressed, not when the answer comes: a scanner may
  // already be typing the next code by then.
  const resolve = async code => {
    const value = code.trim();
    if (!value) return;
    try {
      const exact = await catalogApi.getVariants({ lookup: value, page: 1, page_size: 1 });
      if (exact.results?.[0]) { choose(exact.results[0], true); return; }
      const rows = (await catalogApi.getVariants({ search: value, page: 1, page_size: 8 })).results || [];
      // One match is added at once; several stay in the list for the user to choose.
      if (rows.length === 1) { choose(rows[0], false); return; }
      setQuery(current => current || value);
      if (rows.length) { setOpen(true); setHighlighted(0); inputRef.current?.focus(); }
      else toast.info('Tovar topilmadi. Nomini yoki kodini aniqlashtiring.');
    } catch (error) {
      setQuery(current => current || value);
      toast.error(error.message);
    }
  };

  const onKeyDown = event => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
      setHighlighted(index => (results.length ? (index + 1) % results.length : 0));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlighted(index => (results.length ? (index - 1 + results.length) % results.length : 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      // A scanner types faster than the list refreshes: pick from the list only when it shows this text.
      if (open && settled === query.trim() && results[highlighted]) pick(results[highlighted]);
      else { const code = query; setQuery(''); resolve(code); }
    } else if (event.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div ref={boxRef} className={className || undefined} style={{ position: 'relative', display: 'flex', gap: 8, alignItems: 'stretch' }}>
      <div style={{ position: 'relative', flex: 1, minWidth: 0 }}>
        <Search size={16} aria-hidden="true" style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }} />
        <input
          ref={inputRef}
          className="input-field"
          style={{ paddingLeft: 36, width: '100%' }}
          value={query}
          disabled={disabled}
          placeholder={placeholder}
          aria-label="Tovar qidirish"
          role="combobox"
          aria-expanded={open && results.length > 0}
          aria-controls="document-variant-results"
          aria-activedescendant={open && results[highlighted] ? `document-variant-${results[highlighted].id}` : undefined}
          onChange={event => { setQuery(event.target.value); setOpen(true); setHighlighted(0); }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          data-testid="document-variant-search"
        />
        {open && results.length > 0 && (
          <ul
            id="document-variant-results"
            role="listbox"
            className="glass-card"
            style={{
              position: 'absolute', zIndex: 30, ...(dropUp ? { bottom: 'calc(100% + 6px)' } : { top: 'calc(100% + 6px)' }),
              left: 0, right: 0, margin: 0, padding: 6,
              listStyle: 'none', maxHeight: 340, overflowY: 'auto',
            }}
          >
            {results.map((variant, index) => (
              <li
                key={variant.id}
                id={`document-variant-${variant.id}`}
                role="option"
                aria-selected={index === highlighted}
                onMouseDown={event => { event.preventDefault(); pick(variant); }}
                onMouseEnter={() => setHighlighted(index)}
                style={{
                  padding: '8px 10px', borderRadius: 8, cursor: 'pointer', display: 'flex', justifyContent: 'space-between', gap: 12,
                  background: index === highlighted ? 'var(--bg-hover, rgba(59,130,246,0.1))' : 'transparent',
                }}
              >
                <span style={{ minWidth: 0 }}>
                  <strong style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {variant.product_name}{variant.name ? ` / ${variant.name}` : ''}
                  </strong>
                  <small style={{ color: 'var(--text-muted)' }}>
                    SKU {variant.sku}{variant.barcode ? ` · #${variant.barcode}` : ''}
                  </small>
                </span>
                {showStock && (
                  <small style={{ whiteSpace: 'nowrap', color: 'var(--text-secondary)' }}>
                    {variant.stock_quantity} {variant.unit}
                  </small>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      <button type="button" className="btn btn-secondary" disabled={disabled} onClick={() => setCameraOpen(true)}
        title="Kamera bilan shtrix-kodni o‘qish" aria-label="Kamera bilan shtrix-kodni o‘qish">
        <Camera size={16} />
      </button>
      <CameraBarcodeScanner
        isOpen={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onScan={code => resolve(code)}
        title="Hujjatga tovar qo‘shish"
      />
    </div>
  );
}
