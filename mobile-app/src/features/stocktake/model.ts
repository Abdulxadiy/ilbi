import * as Crypto from 'expo-crypto';
import { request } from '../../api/client';
import { failureDetails } from '../../api/errors';
import { formError } from '../../api/validation';
import { quantityMilli } from '../../domain/quantity';
import { positiveId } from '../reports/model';

/** A stocktake ("inventarizatsiya") open for counting, as the server lists it to counters. */
export type OpenStocktake = { id: number; display_number: string; scope_label: string; note: string; lines_count: number; completion_pending: boolean; created_by_name: string; created_at: string };
/** One counted product. The system's figures come only to those who may see stock. */
export type CountLine = {
  id: number; product_variant: number; product_name: string; variant_name: string; sku: string; barcode: string | null; unit: string;
  quantity: string; counted_by: number | null; counted_by_name: string; counted_at: string | null; note: string;
  expected_quantity?: string; difference?: string;
};

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const record = (value: unknown, what: string) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(`Server ${what}ni tasdiqlamadi.`);
  return value as Record<string, unknown>;
};
const decimalText = (value: unknown, field: string) => {
  if (typeof value !== 'string' || !/^-?\d+(\.\d+)?$/.test(value)) throw Error(`Server ${field} qiymatini tasdiqlamadi.`);
  return value;
};

export function parseOpenStocktake(input: unknown): OpenStocktake {
  const value = record(input, 'inventarizatsiya');
  return {
    id: positiveId(value.id), display_number: text(value.display_number) || `#${value.id}`, scope_label: text(value.scope_label) || 'Barcha tovarlar',
    note: text(value.note), lines_count: Number.isInteger(value.lines_count) ? Number(value.lines_count) : 0, completion_pending: value.completion_pending === true,
    created_by_name: text(value.created_by_name), created_at: text(value.created_at),
  };
}

export function parseCountLine(input: unknown): CountLine {
  const value = record(input, 'sanoq qatori');
  const line: CountLine = {
    id: positiveId(value.id), product_variant: positiveId(value.product_variant), product_name: text(value.product_name), variant_name: text(value.variant_name),
    sku: text(value.sku), barcode: typeof value.barcode === 'string' ? value.barcode : null, unit: text(value.unit) || 'dona',
    quantity: decimalText(value.quantity, 'miqdor'), counted_by: Number.isSafeInteger(value.counted_by) ? Number(value.counted_by) : null,
    counted_by_name: text(value.counted_by_name), counted_at: typeof value.counted_at === 'string' ? value.counted_at : null, note: text(value.note),
  };
  // Blind counters never receive these; when they come, they are checked like the rest.
  if (value.expected_quantity != null) line.expected_quantity = decimalText(value.expected_quantity, 'kutilgan miqdor');
  if (value.difference != null) line.difference = decimalText(value.difference, 'farq');
  return line;
}

/**
 * A counted quantity as the server takes it: zero or more, at most three decimals, and whole
 * for goods counted in pieces. Errors are field errors on `quantity`.
 */
export function countQuantity(value: unknown, unit = 'dona'): string {
  let units: bigint;
  try { units = quantityMilli(String(value ?? '').replace(/\s/g, ''), true); }
  catch { throw formError({ quantity: 'Sanalgan miqdorni 0 yoki musbat son bilan, ko‘pi bilan 3 kasr xonasi bilan yozing.' }); }
  if (units > 99999999999n) throw formError({ quantity: 'Miqdor juda katta.' });
  if (unit === 'dona' && units % 1000n !== 0n) throw formError({ quantity: '“Dona” tovar soni butun bo‘lishi kerak.' });
  return `${units / 1000n}.${(units % 1000n).toString().padStart(3, '0')}`;
}

/** "1 250,5 kg" with the device's grouping; "0 dona" for nothing found. */
export function quantityText(value: string, unit = '') {
  const negative = value.trim().startsWith('-');
  const units = quantityMilli(value.trim().replace(/^-/, ''), true);
  const shown = (Number(units) / 1000).toLocaleString('ru-RU', { maximumFractionDigits: 3 });
  return `${negative && units ? '-' : ''}${shown}${unit ? ` ${unit}` : ''}`;
}

/** "+2", "-0,25" or "0". */
export function differenceText(value: string) {
  const shown = quantityText(value);
  return shown === '0' || shown.startsWith('-') ? shown : `+${shown}`;
}

export const lineName = (line: Pick<CountLine, 'product_name' | 'variant_name'>) => line.variant_name ? `${line.product_name} / ${line.variant_name}` : line.product_name;

/** Quantity minus one piece (never below zero), for the "−1" button. */
export function minusOne(quantity: string): string {
  const units = quantityMilli(quantity, true);
  const next = units >= 1000n ? units - 1000n : 0n;
  return `${next / 1000n}.${(next % 1000n).toString().padStart(3, '0')}`;
}

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
type Count = { product_variant_id: number; quantity: string; mode: 'add' | 'set' } | { barcode: string; quantity: string; mode: 'add' | 'set' };

/**
 * Sends one count. A count whose answer is lost on the network is sent once more with the same
 * operation key, so the server writes it once; any answer from the server is final.
 */
export async function sendCount(documentId: number, count: Count, retryDelayMs = 800): Promise<CountLine> {
  const body = { ...count, idempotency_key: Crypto.randomUUID() };
  const endpoint = `/inventory/documents/${positiveId(documentId)}/counts/`;
  try {
    return parseCountLine(await request(endpoint, { method: 'POST', body }));
  } catch (error) {
    const failure = failureDetails(error);
    if (failure.status !== 0 || !['NETWORK', 'TIMEOUT'].includes(failure.code)) throw error;
    await pause(retryDelayMs);
    return parseCountLine(await request(endpoint, { method: 'POST', body }));
  }
}

export async function removeCount(documentId: number, lineId: number) {
  await request(`/inventory/documents/${positiveId(documentId)}/counts/${positiveId(lineId)}/`, { method: 'DELETE' });
}
