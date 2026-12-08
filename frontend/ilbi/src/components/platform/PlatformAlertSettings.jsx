import IlbiLoader from '../common/IlbiLoader';
import React, { useEffect, useState } from 'react';
import { Activity, DatabaseBackup, ExternalLink, Send, Save, ShieldCheck, Lock } from 'lucide-react';
import { platformApi } from '../../api/platform';
import { useToast } from '../../context/ToastContext';
import CustomSelect from '../common/CustomSelect';
import { backupStatus } from './backupStatus';

// What each platform message is about, shown under its switch.
const HINTS = {
  errors: 'Saytda 500 xatosi yoki fon vazifasi yiqilganda. Bir xil xato 30 daqiqada bir marta keladi.',
  health: 'Baza, Redis, navbat, sayt, SSL yoki disk muammosi va u tuzalgani.',
  backups: 'Kechki zaxira olinmaganda, serverdan tashqariga ko‘chirilmaganda yoki 26 soat yangilanmaganda, u tuzalganda va oylik tiklash sinovi natijasi.',
  releases: 'Serverda yangi versiya ishga tushganda.',
  security: 'Admin hisobiga yangi qurilmadan kirilganda va hisob bloklanganda.',
  reviews: 'Sotuvchi profili tekshiruvga yuborilganda.',
  daily_summary: 'Har kuni: do‘konlar, cheklar soni, xatolar, disk, SSL va zaxira holati.',
};
const FIELDS = ['target', 'group_chat_id', 'errors', 'health', 'backups', 'releases', 'security', 'reviews', 'daily_summary', 'daily_summary_time'];
const pick = value => JSON.stringify(Object.fromEntries(FIELDS.map(key => [key, value[key]])));
const TARGETS = [{ value: 'personal', label: 'Mening shaxsiy Telegramimga' }, { value: 'group', label: 'Admin guruhiga' }, { value: 'both', label: 'Shaxsiy chat va admin guruhiga' }];

function BackupStatus({ backup }) {
  const status = backupStatus(backup);
  return <div className={`admin-note admin-backup admin-backup-${status.tone}`} data-testid="platform-backup-status" data-search-anchor="platform-backup" data-tone={status.tone}>
    <DatabaseBackup size={18} />
    <div>
      <span className="admin-muted">Zaxira nusxa holati</span>
      <strong>{status.title}</strong>
      <ul>{status.lines.map(line => <li key={line.text} className={`admin-backup-line admin-backup-${line.tone}`}>{line.text}</li>)}</ul>
      {status.runUrl && <a className="admin-link" href={status.runUrl} target="_blank" rel="noreferrer">GitHub’dagi jurnal <ExternalLink size={12} /></a>}
    </div>
  </div>;
}

export default function PlatformAlertSettings() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [saved, setSaved] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const dirty = data ? pick(data) !== saved : false;
  const accept = value => { setData(value); setSaved(pick(value)); };
  useEffect(() => {
    let cancelled = false;
    platformApi.alertSettings().then(value => { if (!cancelled) accept(value); }).catch(err => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, []);
  const change = values => setData(current => ({ ...current, ...values }));
  async function save(event) {
    event.preventDefault(); setBusy(true); setError('');
    try { accept(await platformApi.saveAlertSettings(JSON.parse(pick(data)))); toast.success('Platforma xabarlari saqlandi.'); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  async function test() {
    setBusy(true); setError('');
    try { const response = await platformApi.testAlerts(); toast.success(response.detail); }
    catch (err) { setError(err.message); } finally { setBusy(false); }
  }
  const chosen = data ? data.kinds.filter(kind => data[kind.key]).length : 0;
  return <section className="glass-card admin-card admin-form" aria-labelledby="platform-alerts-title" data-testid="platform-alerts" data-search-anchor="platform-alerts">
    <div className="admin-heading"><span className="admin-icon"><Activity size={22} /></span><div><h3 id="platform-alerts-title">Platforma xabarlari</h3><div className="admin-muted">Faqat administrator uchun: platforma holati, xatoliklar va admin ishlari. Do‘kon hisobotlari bu yerga kelmaydi.</div></div></div>
    {!data ? <div role={error ? 'alert' : 'status'}>{error || <IlbiLoader label="Sozlamalar yuklanmoqda..." />}</div> : <form className="admin-form" onSubmit={save}>
      <fieldset className="admin-kinds">
        <legend>Qaysi xabarlar kelsin? <span className="admin-muted">{chosen} / {data.kinds.length} yoqilgan</span></legend>
        {data.kinds.map(kind => <label className="admin-check" key={kind.key}><input type="checkbox" data-api-field={kind.key} checked={data[kind.key]} onChange={event => change({ [kind.key]: event.target.checked })} /><span><strong>{kind.label}</strong><div className="admin-muted">{HINTS[kind.key]}</div></span></label>)}
      </fieldset>
      <div className="admin-grid">
        <label className="admin-field">Qayerga yuborilsin?<CustomSelect data-api-field="target" fullWidth aria-label="Platforma xabarlari manzili" value={data.target} onChange={target => change({ target })} options={TARGETS} /></label>
        {data.target !== 'personal' && <label className="admin-field">Admin guruhi chat ID si<input data-api-field="group_chat_id" className="input-field" inputMode="text" placeholder="-1001234567890" pattern="-[1-9][0-9]*" required value={data.group_chat_id} onChange={event => change({ group_chat_id: event.target.value })} /><span className="admin-muted">Do‘kon guruhini emas, faqat adminlar guruhini yozing.</span></label>}
        <label className="admin-field" data-search-anchor="platform-alerts-daily">Kunlik hisobot vaqti<input data-api-field="daily_summary_time" className="input-field" type="time" required disabled={!data.daily_summary} value={data.daily_summary_time} onChange={event => change({ daily_summary_time: event.target.value })} /><span className="admin-muted">Toshkent vaqti bilan.</span></label>
      </div>
      <BackupStatus backup={data.backup} />
      {data.target !== 'group' && <div className="admin-note"><ShieldCheck size={18} /><span>{data.personal_linked ? 'Shaxsiy Telegramingiz ulangan.' : 'Shaxsiy Telegram ulanmagan. Botga /start yuborib, o‘z raqamingizni ulashing.'}</span></div>}
      {!data.saved && <div className="admin-note" data-testid="platform-alerts-defaults"><Activity size={18} /><span>Hali saqlanmagan: hamma xabarlar shaxsiy Telegramingizga boradi.</span></div>}
      {!data.bot_configured && <div className="admin-error">Telegram bot serverda sozlanmagan. Avval bot sozlamasini tekshiring.</div>}
      <div className="admin-note"><Lock size={18} /><span>Xabarlarda faqat platforma ma’lumoti bo‘ladi: xato turi va joyi, sonlar, holat. Mijoz, tovar, pul ma’lumotlari va parollar yuborilmaydi.</span></div>
      {error && <div className="admin-error" role="alert">{error}</div>}
      <div className="admin-actions"><button type="button" className="btn btn-secondary" disabled={busy || dirty} onClick={test}><Send size={15} />Sinov xabari</button><button className="btn btn-primary" disabled={busy || !dirty}><Save size={15} />{busy ? 'Kutilmoqda...' : 'Sozlamalarni saqlash'}</button></div>
    </form>}
  </section>;
}
