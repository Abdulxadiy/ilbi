import { safeDisplayText, sensitiveField } from '../security/presentation';
export class ApiError extends Error {
  constructor(message: string, public status = 0, public data: any = null, public retryAfterMs = 0, public code = 'API_ERROR') { super(safeDisplayText(message)); this.name = 'ApiError'; }
}
/**
 * Reads what a catch block received without trusting its type. The API client throws ApiError, but
 * other code and the tests attach status/code/data to plain Errors, so each field is checked on its own.
 * A missing field reads like ApiError's own default: '' for text, 0 for numbers.
 */
export type FailureDetails = { message: string; status: number; code: string; data?: ApiError['data']; retryAfterMs: number };
export function failureDetails(error: unknown): FailureDetails {
  if (!error || typeof error !== 'object') return { message: '', status: 0, code: '', retryAfterMs: 0 };
  const value = error as Record<string, unknown>;
  return {
    message: typeof value.message === 'string' ? value.message : '',
    status: typeof value.status === 'number' ? value.status : 0,
    code: typeof value.code === 'string' ? value.code : '',
    data: value.data,
    retryAfterMs: typeof value.retryAfterMs === 'number' ? value.retryAfterMs : 0,
  };
}
export function errorMessage(data: any, fallback = 'So‘rov bajarilmadi'): string {
  if (typeof data === 'string') return safeDisplayText(data, fallback);
  if (typeof data?.detail === 'string') return safeDisplayText(data.detail, fallback);
  if (typeof data?.message === 'string') return safeDisplayText(data.message, fallback);
  if (typeof data?.error?.message === 'string') return safeDisplayText(data.error.message, fallback);
  if (typeof data?.error === 'string') return safeDisplayText(data.error, fallback);
  if (data && typeof data === 'object') {
    const values = Object.entries(data).filter(([key, value]) => !sensitiveField(key) && Array.isArray(value)).flatMap(([, value]) => (value as unknown[]).filter(item => typeof item === 'string'));
    if (values.length) return safeDisplayText(values.join(' '), fallback);
  }
  return fallback;
}
