import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Users, Store, Headphones, ShieldCheck, RefreshCw, Sliders, FileClock, Receipt, Activity, DatabaseBackup,
  MonitorSmartphone, AlertTriangle, CheckCircle2, CircleDashed, XCircle, History, BookOpen, ArrowRight,
} from 'lucide-react';
import { platformApi } from '../api/platform';
import { backupStatus } from '../components/platform/backupStatus';
import '../components/platform/platform-admin.css';
import { formatDate, formatDateTime } from '../utils/displayFormat';

// Every place the administrator manages something from. A new platform function gets a row here.
const AREAS = [
  { to: '/accounts', icon: Users, title: 'Hisoblar va kirish', note: 'Login, Telegram, bloklash, kirishlarni yopish' },
  { to: '/tenants', icon: Store, title: 'Do‘konlar', note: 'Yaratish, tahrirlash, muzlatish' },
  { to: '/seller-profiles/review', icon: ShieldCheck, title: 'Sotuvchi tekshiruvi', note: 'YTT va MChJ profillarini tasdiqlash' },
  { to: '/employees', icon: Users, title: 'Xodimlar', note: 'Istalgan do‘kon jamoasi va ruxsatlari' },
  { to: '/support', icon: Headphones, title: 'Yordam: murojaatlar', note: 'Kelgan murojaatlarga javob berish' },
  { to: '/services', icon: Sliders, title: 'Xizmatlar va sozlamalar', note: 'Telegram xabarlari, zaxira holati, do‘kon sozlamalari' },
  { to: '/history', icon: History, title: 'Tarix', note: 'Barcha do‘konlardagi amallar' },
  { to: '/audit', icon: FileClock, title: 'Audit jurnali', note: 'Kim, qachon, nimani o‘zgartirdi' },
  { to: '/docs', icon: BookOpen, title: 'Qo‘llanma va hujjatlar', note: 'Qo‘llanmalarni o‘qish va tahrirlash' },
];

const number = value => (value === null || value === undefined ? '—' : value);

function CheckRow({ check }) {
  const Icon = check.ok === true ? CheckCircle2 : check.ok === false ? XCircle : CircleDashed;
  const tone = check.ok === true ? 'ok' : check.ok === false ? 'bad' : 'idle';
  return <li className={`centre-check centre-${tone}`} data-check={check.name}>
    <Icon size={16} aria-hidden="true" />
    <span>{check.label}</span>
    <span className="admin-muted">{check.ok === null ? 'bu serverda tekshirilmaydi' : check.detail || (check.ok ? 'joyida' : 'muammo')}</span>
  </li>;
}

export default function PlatformDashboard() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let cancelled = false;
    platformApi.centre().then(value => { if (!cancelled) { setData(value); setError(''); } }).catch(err => { if (!cancelled) setError(err.message); });
    return () => { cancelled = true; };
  }, [refresh]);
  const counts = data?.counts || {}, sessions = data?.sessions || {}, day = data?.last_24_hours || {};
  const tiles = [
    { icon: Store, title: 'Do‘konlar', count: counts.tenants, note: `${number(counts.active_tenants)} ta faol · ${number(counts.paused_tenants)} ta to‘xtatilgan · 24 soatda ${number(counts.new_tenants)} ta yangi`, to: '/tenants' },
    { icon: Users, title: 'Hisoblar', count: counts.accounts, note: `${number(counts.blocked_accounts)} ta bloklangan`, to: '/accounts' },
    { icon: Receipt, title: 'Cheklar (24 soat)', count: counts.receipts, note: 'Barcha do‘konlar bo‘yicha soni', to: '/history' },
    { icon: Headphones, title: 'Kutayotgan murojaatlar', count: counts.support_waiting, note: `${number(counts.support_active)} ta muloqot davom etmoqda`, to: '/support' },
    { icon: ShieldCheck, title: 'Sotuvchi tekshiruvi', count: counts.seller_pending, note: 'Ko‘rib chiqilishi kerak', to: '/seller-profiles/review' },
  ];
  const backup = data ? backupStatus(data.backup) : null;
  const health = data?.health;
  return <div className="admin-page" data-control-centre>
    <header className="glass-card admin-card admin-heading">
      <span className="admin-icon"><ShieldCheck size={24} /></span>
      <div style={{ flex: 1 }}>
        <h2>Platforma boshqaruvi</h2>
        <div className="admin-muted">Server holati, xavfsizlik, kutayotgan ishlar va barcha boshqaruv bo‘limlari.{data && <> Versiya: <strong>v{data.version}</strong>.</>}</div>
      </div>
      <button className="btn btn-secondary" onClick={() => setRefresh(value => value + 1)}><RefreshCw size={16} />Yangilash</button>
    </header>
    {error && <div className="admin-error" role="alert">{error}</div>}

    {data && <section className={`glass-card admin-card admin-form centre-attention ${data.attention.length ? 'has-items' : ''}`} data-attention data-search-anchor="centre-attention" aria-live="polite">
      <div className="admin-heading">{data.attention.length ? <AlertTriangle size={18} color="var(--accent-amber)" /> : <CheckCircle2 size={18} color="var(--accent-emerald)" />}<h3>{data.attention.length ? `E’tibor talab qiladi: ${data.attention.length} ta` : 'Hammasi joyida: e’tibor talab qiladigan ish yo‘q'}</h3></div>
      {data.attention.map(row => {
        const body = <><div><strong>{row.title}</strong>{row.detail && <div className="admin-muted">{row.detail}</div>}</div>{row.to && <ArrowRight size={16} />}</>;
        return row.to
          ? <Link key={row.key} to={row.to} className={`admin-note centre-item centre-${row.level}`} data-attention-item={row.key}>{body}</Link>
          : <div key={row.key} className={`admin-note centre-item centre-${row.level}`} data-attention-item={row.key}>{body}</div>;
      })}
    </section>}

    <div className="admin-grid">{tiles.map(({ icon: Icon, title, count, note, to }) => <Link to={to} key={title} className="glass-card admin-card admin-stat"><div className="admin-heading"><Icon size={18} color="var(--primary)" /><span>{title}</span></div><strong>{count ?? '—'}</strong><span className="admin-muted">{note}</span></Link>)}</div>

    <div className="centre-columns">
      <section className="glass-card admin-card admin-form" data-centre-health data-search-anchor="centre-health">
        <div className="admin-heading"><Activity size={18} color="var(--primary)" /><h3>Server holati</h3></div>
        {health?.checks.length ? <>
          <ul className="centre-checks">{health.checks.map(check => <CheckRow key={check.name} check={check} />)}</ul>
          <div className="admin-muted">Oxirgi tekshiruv: {formatDateTime(health.at)}. Har 5 daqiqada o‘zi takrorlanadi, muammo chiqsa Telegramga xabar keladi.</div>
        </> : <div className="admin-muted">{data ? 'Tekshiruv natijasi hali yo‘q. Fon vazifalari ishlayotgan bo‘lsa, 5 daqiqa ichida paydo bo‘ladi; chiqmasa, Celery ishlamayapti.' : 'Yuklanmoqda…'}</div>}
        <div className="centre-day">
          <span><strong>{number(day.errors)}</strong> server xatosi</span>
          <span><strong>{number(day.task_failures)}</strong> yiqilgan fon vazifasi</span>
          <span><strong>{number(day.telegram_failures)}</strong> yetkazilmagan Telegram xabari</span>
          <span className="admin-muted">so‘nggi 24 soatda</span>
        </div>
        <div className="admin-muted">Telegram bot: {data ? data.telegram_configured ? 'sozlangan' : 'sozlanmagan — server sozlamasini tekshiring' : 'tekshirilmoqda…'}</div>
      </section>

      <section className="glass-card admin-card admin-form" data-centre-backup data-search-anchor="centre-backup">
        <div className="admin-heading"><DatabaseBackup size={18} color="var(--primary)" /><h3>Zaxira nusxa</h3><Link className="admin-link" to="/services" style={{ marginLeft: 'auto' }}>Sozlamalar →</Link></div>
        {backup ? <div className={`admin-backup-line admin-backup-${backup.tone}`}><strong>{backup.title}</strong></div> : <div className="admin-muted">Yuklanmoqda…</div>}
        {backup?.lines.map(line => <div key={line.text} className={`admin-backup-line admin-backup-${line.tone}`} style={{ fontSize: 13, lineHeight: 1.6 }}>{line.text}</div>)}
      </section>

      <section className="glass-card admin-card admin-form" data-centre-security data-search-anchor="centre-security">
        <div className="admin-heading"><MonitorSmartphone size={18} color="var(--primary)" /><h3>Kirishlar va xavfsizlik</h3><Link className="admin-link" to="/accounts" style={{ marginLeft: 'auto' }}>Hisoblar →</Link></div>
        <div className="centre-day">
          <span><strong>{number(sessions.web)}</strong> brauzer</span>
          <span><strong>{number(sessions.app)}</strong> mobil ilova</span>
          <span><strong>{number(sessions.desktop)}</strong> kompyuter ilovasi</span>
          <span className="admin-muted">hozir ochiq kirishlar</span>
        </div>
        <ul className="centre-facts">
          <li>Administrator kirishlari: <strong>{number(sessions.administrators)}</strong></li>
          <li>24 soatda yangi kirishlar: <strong>{number(sessions.opened_24h)}</strong></li>
          <li>Harakatsizlik sababli yopilgan: <strong>{number(sessions.idle_ended_24h)}</strong></li>
          <li>Administrator yopgan: <strong>{number(sessions.ended_by_admin_24h)}</strong></li>
        </ul>
        {data && <div className="admin-note"><ShieldCheck size={16} /><span>Brauzerda harakatsiz kirish foydalanuvchida <strong>{data.policy.web_idle_minutes} daqiqa</strong>, administratorda <strong>{data.policy.admin_idle_minutes} daqiqa</strong>dan keyin yopiladi. Brauzer tokenni saqlamaydi. Biror hisobni hamma qurilmadan chiqarish: “Hisoblar va kirish” → “Kirishlar”.</span></div>}
      </section>
    </div>

    <section className="glass-card admin-card admin-form" data-centre-areas data-search-anchor="centre-areas">
      <div className="admin-heading"><Sliders size={18} color="var(--primary)" /><h3>Boshqaruv bo‘limlari</h3></div>
      <div className="centre-areas">{AREAS.map(({ to, icon: Icon, title, note }) => <Link key={to} to={to} className="centre-area"><Icon size={18} /><span><strong>{title}</strong><span className="admin-muted">{note}</span></span></Link>)}</div>
    </section>

    <section className="glass-card admin-card admin-form" data-search-anchor="centre-activity">
      <div className="admin-heading"><h3>So‘nggi amallar</h3><Link className="admin-link" to="/audit" style={{ marginLeft: 'auto' }}>Barcha yozuvlar →</Link></div>
      {data?.activity.map(row => <div key={row.id} className="admin-note" style={{ justifyContent: 'space-between' }}><div><strong>{row.action}</strong><div className="admin-muted">{row.actor} · {row.description}</div></div><span className="admin-muted" style={{ flexShrink: 0 }}>{formatDate(row.created_at)}</span></div>)}
      {data && !data.activity.length && <div className="admin-empty">Hali audit yozuvi yo‘q.</div>}
    </section>
  </div>;
}
