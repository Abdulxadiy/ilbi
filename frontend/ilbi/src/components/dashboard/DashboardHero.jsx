import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, BarChart3, CreditCard, Package, ShoppingCart } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth';
import { useOwnerRights } from '../../hooks/useOwnerRights';
import { getNavigation } from '../layout/navigation';
import { RANGE_PRESETS } from '../../utils/dateRange';
import { formatNumber } from '../../utils/displayFormat';
import IlbiLoader from '../common/IlbiLoader';

const ACTIONS = [
  { to: '/pos', label: 'Yangi savdo', hint: 'Kassani ochish', icon: ShoppingCart },
  { to: '/catalog', label: 'Mahsulotlar', hint: 'Katalog va narxlar', icon: Package },
  { to: '/debts', label: 'Nasiyalar', hint: 'Qarz va to‘lovlar', icon: CreditCard },
  { to: '/reports', label: 'Hisobotlar', hint: 'Kunma-kun natija', icon: BarChart3 },
];

const amount = (value) => Number(value || 0);

/**
 * The first thing on the work desk: the chosen period's takings in one purple card (how much,
 * how many receipts, how it was paid) and the four places people go next. Every figure comes
 * from the same dashboard answer the cards below use.
 */
export default function DashboardHero({ kpi, chart, range, loading }) {
  const { user, isAdmin } = useAuth();
  const { actsAsOwner, isDeputy } = useOwnerRights();
  const allowed = new Set(getNavigation({ user, isOwner: actsAsOwner, isAdmin, isDeputy }).map((item) => item.to));
  const actions = ACTIONS.filter((action) => allowed.has(action.to));
  const periodLabel = RANGE_PRESETS.find((preset) => preset.value === range?.preset)?.label || 'Tanlangan davr';
  const cash = amount(kpi.cash_revenue_uzs);
  const card = amount(kpi.card_revenue_uzs);
  const debt = amount(kpi.debt_sales_uzs);
  const split = cash + card + debt;
  const parts = [
    { key: 'cash', label: 'Naqd', value: cash },
    { key: 'card', label: 'Karta', value: card },
    { key: 'debt', label: 'Nasiya', value: debt },
  ];
  const days = Array.isArray(chart) ? chart.slice(-14) : [];
  const peak = Math.max(1, ...days.map((row) => amount(row.total_sales_uzs || row.revenue_uzs)));

  return (
    <section className="dashboard-hero" aria-label="Davr natijasi va tezkor amallar">
      <div className="dashboard-hero-card">
        <div className="dashboard-hero-top">
          <span className="dashboard-hero-period">{periodLabel}</span>
          <span className="dashboard-hero-receipts">
            {formatNumber(kpi.sales_count || 0)} ta chek
          </span>
        </div>
        <p className="dashboard-hero-label">Haqiqiy tushum</p>
        <div className="dashboard-hero-amount">
          {loading ? (
            <IlbiLoader size={34} label="Statistika yuklanmoqda..." />
          ) : (
            <>
              {formatNumber(Math.round(amount(kpi.real_revenue_uzs ?? kpi.total_revenue_uzs)))}
              <small>so‘m</small>
            </>
          )}
        </div>
        <p className="dashboard-hero-meta">
          O‘rtacha chek {formatNumber(Math.round(amount(kpi.average_check_uzs)))} so‘m · Sof foyda{' '}
          {formatNumber(Math.round(amount(kpi.net_profit_uzs)))} so‘m
        </p>
        <div className="dashboard-hero-split" role="img" aria-label={parts.map((part) => `${part.label} ${formatNumber(Math.round(part.value))} so‘m`).join(', ')}>
          {split > 0 ? (
            parts.map((part) => part.value > 0 && (
              <i key={part.key} className={`is-${part.key}`} style={{ flexGrow: part.value }} />
            ))
          ) : (
            <i className="is-empty" />
          )}
        </div>
        <ul className="dashboard-hero-legend">
          {parts.map((part) => (
            <li key={part.key}>
              <span className={`dot is-${part.key}`} aria-hidden="true" />
              {part.label}
              <b>{formatNumber(Math.round(part.value))}</b>
            </li>
          ))}
        </ul>
        {days.length >= 3 && (
          <div className="dashboard-hero-bars" aria-hidden="true">
            {days.map((row) => (
              <i key={row.date} style={{ height: `${Math.max(6, (amount(row.total_sales_uzs || row.revenue_uzs) / peak) * 100)}%` }} />
            ))}
          </div>
        )}
      </div>
      {actions.length > 0 && (
        <nav className="dashboard-actions" aria-label="Tezkor amallar">
          {actions.map((action) => {
            const Icon = action.icon;
            return (
              <Link key={action.to} to={action.to} className={`dashboard-action${action.to === '/pos' ? ' is-main' : ''}`}>
                <span className="dashboard-action-icon">
                  <Icon size={20} />
                </span>
                <span className="dashboard-action-text">
                  <strong>{action.label}</strong>
                  <small>{action.hint}</small>
                </span>
                <ArrowUpRight size={16} className="dashboard-action-arrow" aria-hidden="true" />
              </Link>
            );
          })}
        </nav>
      )}
    </section>
  );
}
