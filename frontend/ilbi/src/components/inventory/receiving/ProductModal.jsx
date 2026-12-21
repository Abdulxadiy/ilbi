import { useEffect, useRef, useState } from 'react';
import { IdCard, Plus, RefreshCw, ScanBarcode, Settings, Trash2 } from 'lucide-react';
import { cardsApi, catalogApi } from '../../../api/client';
import { useToast } from '../../../context/ToastContext';
import { localStore } from '../../../utils/brandStorage.js';
import { BARCODE_RE, MAX_EXTRA_BARCODES } from '../../../utils/variantCard';
import CustomSelect from '../../common/CustomSelect';
import Modal from '../../common/Modal';

const UNITS = [
  { value: 'dona', label: 'dona' },
  { value: 'kg', label: 'kg' },
  { value: 'litr', label: 'litr' },
  { value: 'metr', label: 'metr' },
];
const EMPTY = { name: '', categoryId: '', unit: 'dona', code: '', codes: [], mxik: '', article: '' };
const lastCategoryKey = tenantId => `ilbi_qabul_kategoriya:${tenantId || 'shop'}`;
const extraFieldsKey = 'ilbi_qabul_yangi_tovar_maydonlari';

function categoryLabel(category, categories) {
  const parent = category.parent ? categories.find(item => item.id === category.parent) : null;
  return `${parent ? `${parent.name} › ` : ''}${category.name} (${category.currency || 'UZS'})`;
}

function formFromVariant(variant) {
  return {
    ...EMPTY,
    name: variant.product_name || '',
    categoryId: variant.category_id ? String(variant.category_id) : '',
    unit: variant.unit || 'dona',
    codes: [variant.barcode, ...(variant.card?.extra_barcodes || [])].filter(Boolean),
    mxik: variant.mxik || '',
    article: variant.card?.article || '',
  };
}

const sameList = (left, right) => left.length === right.length && left.every((item, index) => item === right[index]);

/**
 * The goods card from the delivery, in one window:
 * - «Yangi mahsulot» (no ``variantId``): name, category, unit and as many barcodes as the goods
 *   carry (scanned one after another, or a free in-store code); the prices are typed in the sheet
 *   and set when the delivery is saved.
 * - «Mahsulot» (``variantId`` of a row): the same fields of a product already in the shop, edited
 *   in place. The unit is shown only: goods with movements keep theirs (the server refuses).
 */
function ProductForm({ tenantId, variantId, canEdit, onClose, onCreated, onSaved, onOpenCard }) {
  const toast = useToast();
  const editing = Boolean(variantId);
  const [form, setForm] = useState(() => (editing ? null : { ...EMPTY, categoryId: localStore.getItem(lastCategoryKey(tenantId)) || '' }));
  const [original, setOriginal] = useState(null);
  const [categories, setCategories] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [extra, setExtra] = useState(() => localStore.getItem(extraFieldsKey) === '1');
  const codeRef = useRef(null);
  const set = (field, value) => setForm(current => ({ ...current, [field]: value }));

  useEffect(() => {
    let active = true;
    catalogApi.getCategories()
      .then(rows => { if (active) setCategories(Array.isArray(rows) ? rows : rows?.results || []); })
      .catch(() => { if (active) setCategories([]); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!variantId) return undefined;
    let active = true;
    catalogApi.getVariants({ ids: variantId })
      .then(data => {
        if (!active) return;
        const variant = (Array.isArray(data) ? data : data?.results || [])[0];
        if (!variant) { setError('Tovar topilmadi: u arxivga olingan yoki o‘chirilgan bo‘lishi mumkin.'); return; }
        setOriginal(variant);
        setForm(formFromVariant(variant));
        if (variant.mxik || variant.card?.article) setExtra(true);
      })
      .catch(problem => { if (active) setError(problem.message || 'Tovarni o‘qib bo‘lmadi.'); });
    return () => { active = false; };
  }, [variantId]);

  const addCode = (value = form.code) => {
    const code = String(value || '').trim();
    if (!code) return;
    if (!BARCODE_RE.test(code)) { setError(`«${code}» shtrix-kod bo‘la olmaydi: faqat harf, raqam va - . _ / + belgilari.`); return; }
    setError('');
    setForm(current => (current.codes.includes(code)
      ? { ...current, code: '' }
      : { ...current, code: '', codes: [...current.codes, code].slice(0, MAX_EXTRA_BARCODES + 1) }));
    codeRef.current?.focus();
  };
  const newCode = async () => {
    setBusy('code');
    try {
      const { barcode } = await catalogApi.newBarcode();
      addCode(barcode);
    } catch (problem) {
      toast.error(problem.message || 'Shtrix-kod yaratilmadi.');
    } finally { setBusy(''); }
  };
  const toggleExtra = () => {
    setExtra(current => {
      localStore.setItem(extraFieldsKey, current ? '0' : '1');
      return !current;
    });
  };

  const saveExisting = async codes => {
    const name = form.name.trim();
    const main = codes[0] || null;
    const extras = codes.slice(1);
    const oldExtras = original.card?.extra_barcodes || [];
    const mxik = form.mxik.trim();
    const article = form.article.trim();
    const product = { variant_id: original.id };
    if (name !== original.product_name) product.name = name;
    if (form.categoryId !== String(original.category_id || '')) product.category_id = Number(form.categoryId);
    if ((main || '') !== (original.barcode || '')) product.barcode = main;
    if (extra && mxik !== (original.mxik || '')) product.mxik = mxik || null;
    const card = {};
    if (!sameList(extras, oldExtras)) card.extra_barcodes = extras;
    if (extra && article !== (original.card?.article || '')) card.article = article;
    const saveProduct = () => (Object.keys(product).length > 1 ? catalogApi.updateProduct(original.product, product) : null);
    const saveCard = () => (Object.keys(card).length ? cardsApi.update(original.id, card) : null);
    // An extra barcode that becomes the main one leaves the extra list first, or the two clash.
    if (main && oldExtras.includes(main)) { await saveCard(); await saveProduct(); } else { await saveProduct(); await saveCard(); }
    toast.success(`«${name}» saqlandi.`);
    onSaved({
      id: original.id, product_name: name, barcode: main || '', category_id: Number(form.categoryId),
      mxik: extra ? mxik : original.mxik || '', article: extra ? article : original.card?.article || '',
    });
  };

  const submit = async event => {
    event.preventDefault();
    if (!form || !canEdit) return;
    const pending = form.code.trim();
    const codes = pending && !form.codes.includes(pending) ? [...form.codes, pending] : form.codes;
    if (!form.name.trim()) { setError('Mahsulot nomini yozing.'); return; }
    if (!form.categoryId) { setError('Kategoriyani tanlang.'); return; }
    const bad = codes.find(code => !BARCODE_RE.test(code));
    if (bad) { setError(`«${bad}» shtrix-kod bo‘la olmaydi.`); return; }
    setBusy('save');
    setError('');
    if (editing) {
      try {
        await saveExisting(codes);
      } catch (problem) {
        const data = problem.data && typeof problem.data === 'object' ? problem.data : {};
        const field = ['barcode', 'name', 'category_id', 'mxik', 'extra_barcodes', 'article'].find(key => data[key]);
        setError(field ? String(data[field]) : problem.message || 'Saqlab bo‘lmadi.');
      } finally { setBusy(''); }
      return;
    }
    try {
      // Prices start at 0: the sheet's prices are set on the card when the delivery is saved.
      const product = await catalogApi.createProduct({
        name: form.name.trim(),
        category_id: Number(form.categoryId),
        unit: form.unit,
        variant_name: 'Standart',
        barcode: codes[0] || undefined,
        mxik: extra && form.mxik.trim() ? form.mxik.trim() : null,
        price_partner: 0,
        price_recommended: 0,
      });
      localStore.setItem(lastCategoryKey(tenantId), String(form.categoryId));
      let variant = product.variants?.[0];
      if (!variant) throw new Error('Mahsulot yaratildi, lekin javobda varianti yo‘q. Qidiruvdan qo‘shing.');
      variant = { ...variant, product_name: variant.product_name || product.name };
      const more = codes.slice(1);
      const article = extra ? form.article.trim() : '';
      if (more.length || article) {
        try {
          const card = await cardsApi.update(variant.id, { ...(more.length ? { extra_barcodes: more } : {}), ...(article ? { article } : {}) });
          variant = { ...variant, card };
        } catch (problem) {
          toast.error(`Mahsulot yaratildi, lekin qo‘shimcha shtrix-kodlar saqlanmadi: ${problem.message}`);
        }
      }
      toast.success(`«${product.name}» yaratildi va qabulga qo‘shildi.`);
      onCreated(variant);
    } catch (problem) {
      const data = problem.data && typeof problem.data === 'object' ? problem.data : {};
      const field = ['barcode', 'name', 'category_id', 'mxik'].find(key => data[key]);
      setError(field ? String(data[field]) : problem.message || 'Mahsulot yaratilmadi.');
    } finally { setBusy(''); }
  };

  const options = (categories || []).map(category => ({ value: String(category.id), label: categoryLabel(category, categories) }));
  if (!form) {
    return (
      <div data-testid="receiving-product-edit">
        {error ? <p role="alert" style={{ color: 'var(--accent-rose)', margin: 0 }}>{error}</p> : <p style={{ color: 'var(--text-muted)', margin: 0 }}>Yuklanmoqda…</p>}
        <div className="receiving-modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onClose}>Yopish</button>
        </div>
      </div>
    );
  }
  return (
    <form onSubmit={submit} data-testid={editing ? 'receiving-product-edit' : 'receiving-new-product'}>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 16, marginTop: -8, marginBottom: 8 }}>
        {editing && onOpenCard && (
          <button type="button" className="receiving-link-btn" onClick={onOpenCard}
            title="Qadoq, mavsum, o‘tkazma narxi, markirovka, tarozi">
            <IdCard size={15} /> Tovar kartasi
          </button>
        )}
        <button type="button" className="receiving-link-btn" onClick={toggleExtra} aria-pressed={extra}
          title="Qo‘shimcha maydonlar: MXIK va artikul">
          <Settings size={15} /> {extra ? 'Qo‘shimcha maydonlarni yashirish' : 'Qo‘shimcha maydonlar'}
        </button>
      </div>
      {editing && !canEdit && (
        <p className="receiving-hint" style={{ margin: '0 0 12px' }}>Tahrirlash uchun «Mahsulotni tahrirlash» ruxsati kerak.</p>
      )}
      <fieldset disabled={!canEdit || busy === 'save'} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
      <div className="receiving-product-form">
        <div className="column">
          <label className="receiving-field">
            <span>Mahsulot nomi <b className="required">*</b></span>
            <input className="input-field" value={form.name} maxLength={200} autoFocus aria-label="Mahsulot nomi"
              onChange={event => set('name', event.target.value)} />
          </label>
          <div className="receiving-field">
            <span>Kategoriya <b className="required">*</b></span>
            {categories && !categories.length ? (
              <small style={{ color: 'var(--text-muted)' }}>Kategoriya yo‘q. Avval «Katalog» sahifasida kategoriya yarating.</small>
            ) : (
              <CustomSelect value={form.categoryId} onChange={value => set('categoryId', String(value || ''))} options={options}
                placeholder={categories ? 'Kategoriyani tanlang' : 'Yuklanmoqda…'} aria-label="Kategoriya" fullWidth searchable />
            )}
          </div>
          <div className="receiving-field">
            <span>O‘lchov birligi</span>
            <CustomSelect value={form.unit} onChange={value => set('unit', String(value))} options={UNITS} aria-label="O‘lchov birligi"
              fullWidth searchable={false} disabled={editing}
              title={editing ? 'Bor tovarning o‘lchov birligi Katalogda o‘zgartiriladi' : undefined} />
          </div>
          {extra && (
            <>
              <label className="receiving-field">
                <span>MXIK (IKPU) kodi</span>
                <input className="input-field" value={form.mxik} maxLength={32} inputMode="numeric" aria-label="MXIK kodi"
                  onChange={event => set('mxik', event.target.value)} />
              </label>
              <label className="receiving-field">
                <span>Artikul</span>
                <input className="input-field" value={form.article} maxLength={64} aria-label="Artikul"
                  onChange={event => set('article', event.target.value)} />
              </label>
            </>
          )}
        </div>
        <div className="column">
          <div className="receiving-field">
            <span>Shtrix-kod</span>
            <div className="receiving-addon">
              <input ref={codeRef} className="input-field" value={form.code} maxLength={64} placeholder="Shtrix-kodni skanerlang yoki kiriting"
                aria-label="Shtrix-kod" onChange={event => set('code', event.target.value)}
                onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); addCode(); } }} />
              <button type="button" className="receiving-icon-btn" style={{ border: 0, borderRadius: 0, height: 'auto' }}
                onClick={() => addCode()} aria-label="Shtrix-kodni ro‘yxatga qo‘shish" title="Ro‘yxatga qo‘shish">
                <Plus size={18} />
              </button>
            </div>
          </div>
          <div className="receiving-codes">
            <header>
              <span>{form.codes.length ? `Shtrix-kodlar: ${form.codes.length}` : 'Shtrix-kodlar yo‘q'}</span>
              <button type="button" className="receiving-link-btn" onClick={newCode} disabled={busy === 'code'}>
                <RefreshCw size={15} /> Ichki shtrix-kod yaratish
              </button>
            </header>
            <ul aria-label="Mahsulot shtrix-kodlari">
              {form.codes.map((code, index) => (
                <li key={code}>
                  <span>{code}{index === 0 ? <small style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-sans)' }}> · asosiy</small> : null}</span>
                  <button type="button" className="receiving-icon-btn small" data-tone="danger" aria-label={`${code} shtrix-kodini olib tashlash`}
                    onClick={() => set('codes', form.codes.filter(item => item !== code))}>
                    <Trash2 size={14} />
                  </button>
                </li>
              ))}
            </ul>
            <footer><ScanBarcode size={13} style={{ verticalAlign: -2 }} /> Bir nechta shtrix-kodni ketma-ket skanerlash mumkin</footer>
          </div>
        </div>
      </div>
      </fieldset>
      {error && <p role="alert" style={{ color: 'var(--accent-rose)', margin: '12px 0 0' }}>{error}</p>}
      <div className="receiving-modal-actions">
        <button type="button" className="btn btn-secondary" onClick={onClose}>Bekor qilish</button>
        <button type="submit" className="btn btn-primary" disabled={busy === 'save' || !canEdit}>{busy === 'save' ? 'Saqlanmoqda…' : 'Saqlash'}</button>
      </div>
    </form>
  );
}

/** «Yangi mahsulot» from the sheet's «+», or «Mahsulot» (edit in place) from a row's ✎. */
export default function ProductModal({ isOpen, tenantId, variantId = null, canEdit = true, onClose, onCreated, onSaved, onOpenCard }) {
  return (
    <Modal isOpen={isOpen} onClose={onClose} title={variantId ? 'Mahsulot' : 'Yangi mahsulot'} maxWidth={860}>
      {isOpen && (
        <ProductForm key={variantId || 'new'} tenantId={tenantId} variantId={variantId} canEdit={canEdit} onClose={onClose}
          onCreated={onCreated} onSaved={onSaved} onOpenCard={onOpenCard} />
      )}
    </Modal>
  );
}
