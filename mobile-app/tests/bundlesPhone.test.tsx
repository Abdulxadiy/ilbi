// Bundles on the phone (F-12). The phone does not assemble bundles — that is a warehouse job
// done on the computer — but it shows the stock movements an assembly makes, so they must read
// as what they are and never as goods that left the shop.

import { MOVEMENT_LABELS, movementLabel } from '../src/features/inventory/movements';

describe('stock movements read as people say them', () => {
  it('names a bundle move for what it is, in both directions', () => {
    expect(movementLabel({ type: 'toplam_chiqim' })).toBe('To‘plamga ishlatildi');
    expect(movementLabel({ type: 'toplam_kirim' })).toBe('To‘plamdan olindi');
    // Neither reads as a write-off: nothing left the shop.
    expect(MOVEMENT_LABELS.toplam_chiqim).not.toMatch(/isrof|hisobdan/i);
    expect(MOVEMENT_LABELS.toplam_kirim).not.toMatch(/isrof|hisobdan/i);
  });

  it('takes the server’s own words when it sends them', () => {
    expect(movementLabel({ type: 'toplam_chiqim', type_label: 'Boshqacha nom' })).toBe('Boshqacha nom');
    // A kind this app has never heard of still reads right when the server names it.
    expect(movementLabel({ type: 'yangi_tur', type_label: 'Yangi harakat' })).toBe('Yangi harakat');
  });

  it('shows an unknown kind as it came rather than nothing', () => {
    expect(movementLabel({ type: 'yangi_tur' })).toBe('yangi_tur');
    expect(movementLabel({ type: 'yangi_tur', type_label: '   ' })).toBe('yangi_tur');
    expect(movementLabel(null)).toBe('');
    expect(movementLabel({})).toBe('');
  });

  it('keeps the plain kinds the shop sees every day', () => {
    expect(movementLabel({ type: 'kirim' })).toBe('Kirim');
    expect(movementLabel({ type: 'sotuv' })).toBe('Sotuv');
    expect(movementLabel({ type: 'isrofgarchilik' })).toBe('Hisobdan chiqarildi (isrof)');
    // The database spells transfers with "tenant"; a shopkeeper should not have to.
    expect(movementLabel({ type: 'tenant_transfer_out' })).toBe('Boshqa do‘konga o‘tkazildi');
    expect(Object.values(MOVEMENT_LABELS).every(label => !label.toLowerCase().includes('tenant'))).toBe(true);
  });
});
