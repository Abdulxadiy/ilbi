// Stock movements as people say them, not as the database spells them. The server's own
// labels say "tenant" and "transfer"; these match what the web prints (api/v1/exports.py).
//
// Bundle moves (F-12) are here too: value going from a bundle's components into the bundle, or
// back out of it. Nothing leaves the shop either way, so they never read as a write-off.

export const MOVEMENT_LABELS: Record<string, string> = {
  kirim: 'Kirim',
  sotuv: 'Sotuv',
  mijoz_qaytardi: 'Mijoz qaytardi',
  yetkazib_beruvchiga_qaytarish: 'Ta’minotchiga qaytarildi',
  isrofgarchilik: 'Hisobdan chiqarildi (isrof)',
  tuzatish: 'Tuzatish',
  sotuv_qaytdi: 'Sotuv bekor qilindi (qaytdi)',
  tenant_transfer_out: 'Boshqa do‘konga o‘tkazildi',
  tenant_transfer_in: 'Boshqa do‘kondan keldi',
  tenant_transfer_return_out: 'O‘tkazma qaytarildi (chiqim)',
  tenant_transfer_return_in: 'O‘tkazma qaytdi (kirim)',
  toplam_chiqim: 'To‘plamga ishlatildi',
  toplam_kirim: 'To‘plamdan olindi',
};

/**
 * What to show for a movement row. An unknown code (a newer server than this app) is shown as
 * it came, so the person still sees that something moved rather than a blank.
 */
export function movementLabel(row: { type?: unknown; type_label?: unknown } | null | undefined): string {
  if (!row) return '';
  const given = typeof row.type_label === 'string' ? row.type_label.trim() : '';
  const code = typeof row.type === 'string' ? row.type : '';
  // The server's own words first, so a kind added after this app was built still reads right.
  return given || MOVEMENT_LABELS[code] || code;
}
