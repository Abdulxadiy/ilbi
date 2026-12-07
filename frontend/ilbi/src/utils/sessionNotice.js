import { sessionStore } from './brandStorage.js';

// Why the last sign-in ended without the person asking; the login page shows it once.
const KEY = 'ilbi_signed_out_notice';
const TEXT = {
  idle: 'Uzoq vaqt harakat bo‘lmagani uchun xavfsizlik maqsadida tizimdan chiqarildingiz. Davom etish uchun qayta kiring.',
};

export function leaveSignedOutNotice(reason) {
  if (TEXT[reason]) sessionStore.setItem(KEY, reason);
}

export function takeSignedOutNotice() {
  const reason = sessionStore.getItem(KEY);
  if (reason) sessionStore.removeItem(KEY);
  return TEXT[reason] || '';
}
