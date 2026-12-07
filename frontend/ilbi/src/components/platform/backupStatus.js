// The "Zaxira nusxa holati" block on the administrator's "Platforma xabarlari" card. The server
// sends what the nightly backup workflow last reported (GET platform/alerts/settings/ → backup);
// this turns it into a headline and short lines, each with a tone: ok, warning, error or muted.
import { formatDateTime, formatNumber } from '../../utils/displayFormat.js';

const HOUR = 3600 * 1000;
const OFFSITE = {
  ok: { tone: 'ok', text: 'Serverdan tashqari nusxa: bor' },
  missing: { tone: 'warning', text: 'Serverdan tashqari nusxa sozlanmagan: server diski buzilsa, zaxira ham yo‘qoladi. Sozlash tartibi: ops/README.md, “Kunlik zaxira”.' },
};

/** "52,0 MB": one decimal, written like every other number on the site. */
export function sizeText(value) {
  if (value === null || value === undefined) return '—';
  for (const [unit, size] of [['GB', 1024 ** 3], ['MB', 1024 ** 2], ['KB', 1024]]) {
    if (value >= size) return `${formatNumber(value / size, 1, 1)} ${unit}`;
  }
  return `${value} B`;
}

function hoursSince(at, now) {
  const time = Date.parse(at);
  return Number.isFinite(time) ? Math.max(0, Math.floor((now - time) / HOUR)) : null;
}

function drillLine(drill) {
  if (!drill) return { tone: 'muted', text: 'Tiklash sinovi hali o‘tkazilmagan: u har oyning boshida (2-sanasi, 04:17) o‘zi ishlaydi.' };
  if (drill.status === 'ok') return { tone: 'ok', text: `Tiklash sinovi: ${formatDateTime(drill.at)}, o‘tdi (${drill.tables} ta jadval, ${drill.seconds} soniya).` };
  return { tone: 'error', text: `Tiklash sinovi o‘tmadi (${formatDateTime(drill.at)}): ${drill.detail || 'sababini GitHub’dagi jurnaldan ko‘ring.'}` };
}

export function backupStatus(backup, now = Date.now()) {
  const last = backup?.last;
  const drill = drillLine(backup?.drill);
  if (!last) {
    return {
      tone: 'muted',
      title: 'Hali zaxira natijasi kelmagan',
      lines: [{ tone: 'muted', text: 'Kechki zaxira har kuni 03:37 da (Toshkent vaqti) GitHub orqali ishlaydi. Birinchi natija shundan keyin shu yerda ko‘rinadi.' }, drill],
      runUrl: null,
    };
  }
  const lines = [];
  let tone = 'ok';
  let title;
  if (last.status === 'ok') {
    title = `Oxirgi zaxira: ${formatDateTime(last.at)}, ${sizeText(last.bytes)}`;
    const hours = hoursSince(last.at, now);
    if (hours !== null && hours > (backup.stale_hours || 26)) {
      tone = 'error';
      lines.push({ tone: 'error', text: `${hours} soatdan beri yangi zaxira yo‘q. GitHub’dagi “Kunlik zaxira” ishini tekshiring.` });
    }
    const offsite = last.offsite === 'failed'
      ? { tone: 'error', text: `Serverdan tashqariga ko‘chirilmadi: ${last.offsite_detail || 'sababini GitHub’dagi jurnaldan ko‘ring.'}` }
      : OFFSITE[last.offsite];
    if (offsite) {
      lines.push(offsite);
      if (offsite.tone === 'error') tone = 'error';
      else if (offsite.tone === 'warning' && tone === 'ok') tone = 'warning';
    }
    const parts = [];
    if (Number.isInteger(last.kept)) parts.push(`serverda ${last.kept} ta nusxa saqlanmoqda`);
    if (Number.isInteger(last.disk_free) && last.disk_total > 0) parts.push(`diskda ${Math.round((last.disk_free / last.disk_total) * 100)}% bo‘sh`);
    if (parts.length) lines.push({ tone: 'muted', text: parts.join(', ').replace(/^./, letter => letter.toUpperCase()) + '.' });
  } else {
    tone = 'error';
    title = `Oxirgi urinish xato: ${formatDateTime(last.at)}`;
    const reason = last.status === 'busy' ? 'server 30 daqiqadan ortiq band bo‘ldi (deploy yoki boshqa zaxira).' : (last.detail || 'sababini GitHub’dagi jurnaldan ko‘ring.');
    lines.push({ tone: 'error', text: `Sabab: ${reason}` });
    lines.push({ tone: 'muted', text: backup.last_ok ? `Oxirgi muvaffaqiyatli zaxira: ${formatDateTime(backup.last_ok.at)}, ${sizeText(backup.last_ok.bytes)}.` : 'Muvaffaqiyatli zaxira hali yo‘q.' });
  }
  lines.push(drill);
  if (drill.tone === 'error') tone = 'error';
  return { tone, title, lines, runUrl: last.run_url || null };
}
