// Synthetic product-card and scale API for tests/productCard.browser.mjs (F-28, F-14, F-07).
// Installed after installAuthFixture and installDiscountFixture: it answers the variant list and
// catalog/cards/ itself and hands the rest on. Like the server it refuses a barcode another
// product already answers to, a PLU twice, a scale flag on goods not sold in kilograms, and it
// reads a label scale's EAN-13 (prefix, PLU, grams, check digit) only after prefixes are set.
// State lives in sessionStorage, so a new page keeps it. No real API is ever called.
export function installProductCardFixture() {
  const stored = (key, fallback) => JSON.parse(sessionStorage.getItem(key) || 'null') ?? fallback;
  const keep = (key, value) => sessionStorage.setItem(key, JSON.stringify(value));
  const base = [
    { id: 71, product: 71, product_name: 'Pishloq', name: 'Standart', unit: 'kg', price_recommended: '80000', price_min: '75000', price_partner: '78000', barcode: '00071' },
    { id: 72, product: 72, product_name: 'Choy 100 g', name: 'Standart', unit: 'dona', price_recommended: '12000', price_min: '11000', price_partner: '11500', barcode: '00072' },
  ].map(row => ({ stock_quantity: '50', currency: 'UZS', category: 1, category_id: 1, category_name: 'Sinov', expired_batches: [], images: [], gallery_images: [], sku: `S${row.id}`, code: '', is_active: true, ...row }));
  const emptyCard = { article: '', season: '', is_marked: false, is_weighted: false, plu: null, pack_name: '', pack_size: null, price_transfer: null, extra_barcodes: [] };
  const qa = window.cardQA = {
    requests: [],
    get cards() { return stored('cardQA.cards', {}); },
    get scale() { return stored('cardQA.scale', { prefixes: [], code_length: 5 }); },
  };
  const cardOf = id => ({ ...emptyCard, ...(qa.cards[id] || {}) });
  const shown = card => (Object.values(card).some(value => (Array.isArray(value) ? value.length : value)) ? card : null);
  const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
  const check = digits => { let total = 0; for (let i = 0; i < 12; i += 1) total += Number(digits[i]) * (i % 2 ? 3 : 1); return (10 - (total % 10)) % 10; };
  const readScale = value => {
    const { prefixes, code_length: length } = qa.scale;
    if (!/^\d{13}$/.test(value) || !prefixes.includes(value.slice(0, 2)) || check(value) !== Number(value[12])) return null;
    const plu = Number(value.slice(2, 2 + length)), grams = Number(value.slice(2 + length, 12));
    return plu > 0 && grams > 0 ? { plu, kg: (grams / 1000).toFixed(3) } : null;
  };
  const row = (variant, scale = null) => ({ ...variant, card: shown(cardOf(variant.id)), scale_quantity: scale });
  const items = () => base.filter(variant => cardOf(variant.id).is_weighted).map(variant => ({
    variant: variant.id, plu: cardOf(variant.id).plu, name: variant.product_name, price: Number(variant.price_recommended).toFixed(2), currency: 'UZS', sample_barcode: '',
  }));
  const scaleBody = () => ({ ...qa.scale, can_manage: true, items: items() });

  const previous = window.fetch;
  window.fetch = async (input, options = {}) => {
    const url = new URL(input, location.origin);
    const path = url.pathname, method = options.method || 'GET';
    if (path !== '/api/v1/catalog/variants/' && !path.startsWith('/api/v1/catalog/cards/')) return previous(input, options);
    const body = typeof options.body === 'string' ? JSON.parse(options.body) : null;
    qa.requests.push({ method, path, query: url.search, body });
    let match;
    if (path === '/api/v1/catalog/variants/') {
      const ids = (url.searchParams.get('ids') || '').split(',').filter(Boolean).map(Number);
      const lookup = (url.searchParams.get('lookup') || '').trim();
      const search = (url.searchParams.get('search') || '').toLowerCase();
      let rows;
      if (lookup) {
        rows = base.filter(variant => variant.barcode === lookup || cardOf(variant.id).extra_barcodes.includes(lookup)).map(variant => row(variant));
        const scale = !rows.length && readScale(lookup);
        if (scale) {
          const weighed = base.find(variant => cardOf(variant.id).is_weighted && cardOf(variant.id).plu === scale.plu);
          rows = weighed ? [row(weighed, scale.kg)] : [];
        }
      } else {
        rows = base.filter(variant => (!ids.length || ids.includes(variant.id)) && (!search || variant.product_name.toLowerCase().includes(search))).map(variant => row(variant));
      }
      return json(ids.length ? rows : { count: rows.length, next: null, previous: null, results: rows });
    }
    if (path === '/api/v1/catalog/cards/scale/') {
      if (method === 'PATCH') {
        const prefixes = String(body.prefixes ?? qa.scale.prefixes.join(',')).split(/[\s,]+/).filter(Boolean);
        if (prefixes.some(part => !/^\d{2}$/.test(part))) return json({ detail: 'Tarozi prefiksi ikki raqamdan iborat bo‘ladi.' }, 400);
        keep('cardQA.scale', { prefixes, code_length: body.code_length ?? qa.scale.code_length });
      }
      return json(scaleBody());
    }
    if ((match = path.match(/^\/api\/v1\/catalog\/cards\/(\d+)\/$/))) {
      const id = Number(match[1]);
      const variant = base.find(item => item.id === id);
      if (method === 'PATCH') {
        const next = { ...cardOf(id), ...body };
        if (next.is_weighted && variant.unit !== 'kg') return json({ detail: 'Tarozida tortiladigan tovarning o‘lchov birligi kilogramm bo‘lishi kerak.' }, 400);
        if (!next.is_weighted) next.plu = null;
        for (const code of next.extra_barcodes) {
          const owner = base.find(other => other.id !== id && (other.barcode === code || cardOf(other.id).extra_barcodes.includes(code)));
          if (owner) return json({ detail: `«${code}» shtrix-kodi allaqachon «${owner.product_name}» tovarida bor.` }, 400);
        }
        if (next.plu && base.some(other => other.id !== id && cardOf(other.id).plu === next.plu)) return json({ detail: `PLU ${next.plu} band.` }, 400);
        if (next.pack_size !== null) next.pack_size = Number(next.pack_size).toFixed(3);
        if (next.price_transfer !== null) next.price_transfer = Number(next.price_transfer).toFixed(2);
        keep('cardQA.cards', { ...qa.cards, [id]: next });
      }
      return json(cardOf(id));
    }
    return previous(input, options);
  };
}
