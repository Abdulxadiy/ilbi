// Product card (F-28, F-14) and label scales (F-07): pure helpers shared by the catalog,
// the till, the intake editor and the settings page. The server checks everything again.

export const SEASONS = [
  { value: '', label: 'Butun yil' },
  { value: 'bahor', label: 'Bahor' },
  { value: 'yoz', label: 'Yoz' },
  { value: 'kuz', label: 'Kuz' },
  { value: 'qish', label: 'Qish' },
];

export const MAX_EXTRA_BARCODES = 20;
export const BARCODE_RE = /^[0-9A-Za-z\-._/+]{1,64}$/;

export function trimNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  return String(Math.round(number * 1000) / 1000);
}

const positive = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
};

// The card's transfer price as a number, or null when the card names none.
export function transferPriceOf(variant) {
  const raw = variant?.card?.price_transfer;
  if (raw === null || raw === undefined || raw === '') return null;
  const number = Number(raw);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

// Kilograms a scale barcode carried (the server's ?lookup= answer), or null.
export function scaleQuantityOf(variant) {
  return positive(variant?.scale_quantity);
}

// a + b to the gram, without binary-float crumbs (0.1 + 0.2).
export function addQuantity(a, b) {
  return Math.round(((Number(a) || 0) + (Number(b) || 0)) * 1000) / 1000;
}

// "quti × 12" for a card with a pack, else ''.
export function packLabel(card) {
  const size = positive(card?.pack_size);
  if (!card?.pack_name || !size) return '';
  return `${card.pack_name} × ${trimNumber(size)}`;
}

// How many units `packs` packs hold, to the gram; null when either is missing.
export function packQuantity(packs, card) {
  const count = positive(packs);
  const size = positive(card?.pack_size);
  if (!count || !size) return null;
  return Math.round(count * size * 1000) / 1000;
}

// One code per line (or comma), trimmed, no repeats, in the order typed.
export function parseBarcodeList(text) {
  const seen = new Set();
  const result = [];
  for (const part of String(text || '').split(/[\n,;]+/)) {
    const code = part.trim();
    if (code && !seen.has(code)) {
      seen.add(code);
      result.push(code);
    }
  }
  return result;
}

export function formFromCard(card) {
  return {
    article: card?.article || '',
    season: card?.season || '',
    is_marked: Boolean(card?.is_marked),
    is_weighted: Boolean(card?.is_weighted),
    plu: card?.plu ? String(card.plu) : '',
    pack_name: card?.pack_name || '',
    pack_size: card?.pack_size ? trimNumber(card.pack_size) : '',
    price_transfer: card?.price_transfer !== null && card?.price_transfer !== undefined && card?.price_transfer !== ''
      ? trimNumber(card.price_transfer) : '',
    barcodes: (card?.extra_barcodes || []).join('\n'),
  };
}

// What is wrong with the form for this variant; [] when it can be sent.
export function cardProblems(form, variant) {
  const problems = [];
  const codes = parseBarcodeList(form.barcodes);
  if (codes.length > MAX_EXTRA_BARCODES) problems.push(`Ko‘pi bilan ${MAX_EXTRA_BARCODES} ta qo‘shimcha shtrix-kod.`);
  const bad = codes.find((code) => !BARCODE_RE.test(code));
  if (bad) problems.push(`«${bad}» shtrix-kod bo‘la olmaydi: faqat harf, raqam va - . _ / + belgilari.`);
  if (variant?.barcode && codes.includes(variant.barcode)) problems.push('Asosiy shtrix-kod qo‘shimchalar ro‘yxatiga yozilmaydi.');
  if (form.is_weighted) {
    if (variant?.unit && variant.unit !== 'kg') problems.push('Tarozida tortiladigan tovarning birligi kilogramm bo‘lishi kerak.');
    const plu = Number(form.plu);
    if (!Number.isInteger(plu) || plu < 1 || plu > 999999) problems.push('PLU 1 dan 999999 gacha butun son.');
  }
  const packName = form.pack_name.trim();
  const packSize = form.pack_size === '' ? null : Number(form.pack_size);
  if (Boolean(packName) !== (packSize !== null)) problems.push('Qadoq uchun nomi va ichidagi sonini birga kiriting.');
  if (packSize !== null && !(packSize > 0)) problems.push('Qadoqdagi son noldan katta bo‘lsin.');
  if (packSize !== null && (variant?.unit || 'dona') === 'dona' && !Number.isInteger(packSize)) {
    problems.push('Dona tovarning qadog‘ida butun son bo‘ladi.');
  }
  if (form.price_transfer !== '' && !(Number(form.price_transfer) >= 0)) problems.push('O‘tkazma narxi manfiy bo‘lmaydi.');
  return problems;
}

export function cardPayload(form) {
  return {
    article: form.article.trim(),
    season: form.season,
    is_marked: Boolean(form.is_marked),
    is_weighted: Boolean(form.is_weighted),
    plu: form.is_weighted && form.plu !== '' ? Number(form.plu) : null,
    pack_name: form.pack_name.trim(),
    pack_size: form.pack_size === '' ? null : String(form.pack_size),
    price_transfer: form.price_transfer === '' ? null : String(form.price_transfer),
    extra_barcodes: parseBarcodeList(form.barcodes),
  };
}

// --- label scales ---

export function ean13Check(digits12) {
  let total = 0;
  for (let index = 0; index < 12; index += 1) total += Number(digits12[index]) * (index % 2 ? 3 : 1);
  return (10 - (total % 10)) % 10;
}

// "20, 21" → ['20', '21']; null when a part is not two digits.
export function parsePrefixes(text) {
  const parts = String(text || '').split(/[\s,;]+/).filter(Boolean);
  if (parts.some((part) => !/^\d{2}$/.test(part))) return null;
  return [...new Set(parts)];
}

// The EAN-13 a scale prints for `grams` of `plu`, or '' when it cannot be built.
export function scaleBarcode(prefix, codeLength, plu, grams = 1000) {
  const length = Number(codeLength);
  if (!/^\d{2}$/.test(String(prefix)) || ![4, 5, 6].includes(length)) return '';
  const pluText = String(plu);
  const gramsText = String(grams);
  if (!/^\d+$/.test(pluText) || pluText.length > length || gramsText.length > 10 - length) return '';
  const body = `${prefix}${pluText.padStart(length, '0')}${gramsText.padStart(10 - length, '0')}`;
  return body + ean13Check(body);
}
