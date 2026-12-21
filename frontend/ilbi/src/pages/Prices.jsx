import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { catalogApi } from '../api/client';
import { useTenant } from '../context/TenantContext';
import { usePermission } from '../components/inventory/documents/usePermission';
import { categoryOptions } from '../components/inventory/stocktake/stocktakeModel';
import RevaluationView from '../components/prices/RevaluationView';
import PriceHistoryView from '../components/prices/PriceHistoryView';
import { PRICE_TABS, priceTabOf, WHOLESALE2_PERMISSION } from '../utils/prices';
import '../components/prices/Prices.css';

/**
 * Prices: revaluation of many products at once ("Mahsulotni tahrirlash") and the history of
 * every price change ("Mahsulotlarni ko‘rish"). What the shop paid is shown only with
 * "Asl narxni ko‘rish". The tab, a product and a saved batch live in the address, so a
 * product card and a finished revaluation can link here.
 */
export default function Prices() {
  const can = usePermission();
  const { activeTenant } = useTenant();
  const tenantId = activeTenant?.id ?? null;
  const [searchParams, setSearchParams] = useSearchParams();
  const canRevalue = can('catalog.change_product');
  const canView = can('catalog.view_product') || canRevalue;
  const showCost = can('catalog.view_cost_price');
  const showWholesale2 = can(WHOLESALE2_PERMISSION);
  const tabs = PRICE_TABS.filter(tab => (tab.key === 'revalue' ? canRevalue : canView));
  const asked = priceTabOf(searchParams.get('bolim'));
  const tab = tabs.find(item => item.key === asked.key) || tabs[0];
  const scope = { variant: searchParams.get('variant') || '', batch: searchParams.get('batch') || '' };
  const [currency, setCurrency] = useState('UZS');
  const [categories, setCategories] = useState([]);
  // Once opened, the revaluation table stays mounted (hidden on the history tab), so prices
  // typed but not saved yet survive a look at the history.
  const [revalueOpened, setRevalueOpened] = useState(tab?.key === 'revalue');
  if (tab?.key === 'revalue' && !revalueOpened) setRevalueOpened(true);

  useEffect(() => {
    if (!canView) return undefined;
    let current = true;
    catalogApi.getCategories()
      .then(rows => { if (current) setCategories(rows?.results || rows || []); })
      .catch(() => { if (current) setCategories([]); });
    return () => { current = false; };
  }, [canView, tenantId]);

  const categoryChoices = useCallback(
    wanted => categoryOptions(categories.filter(row => !wanted || !row.currency || row.currency === wanted)),
    [categories],
  );

  const show = (key, extra = {}) => setSearchParams(previous => {
    const query = new URLSearchParams(previous);
    const slug = PRICE_TABS.find(item => item.key === key)?.slug;
    if (slug) query.set('bolim', slug); else query.delete('bolim');
    if (key !== 'history') { query.delete('variant'); query.delete('batch'); }
    Object.entries(extra).forEach(([name, value]) => { if (value) query.set(name, value); else query.delete(name); });
    return query;
  }, { replace: true });

  if (!tab) {
    return (
      <div className="glass-card" role="alert" style={{ padding: 24 }}>
        Narxlarni ko‘rish uchun “Mahsulotlarni ko‘rish”, qayta baholash uchun “Mahsulotni tahrirlash” ruxsati kerak. Do‘kon egasidan so‘rang.
      </div>
    );
  }

  return (
    <div style={{ display: 'grid', gap: 16 }} data-testid="prices-page">
      <div className="glass-card" style={{ padding: 14, display: 'grid', gap: 10 }}>
        <div role="tablist" aria-label="Narxlar bo‘limi" className="price-tabs">
          {tabs.map(item => (
            <button key={item.key} type="button" role="tab" aria-selected={tab.key === item.key}
              className={tab.key === item.key ? 'btn btn-primary' : 'btn btn-secondary'} style={{ padding: '6px 14px' }}
              onClick={() => show(item.key)}>
              {item.label}
            </button>
          ))}
        </div>
        <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 13 }}>
          {tab.key === 'revalue'
            ? 'Narxlarni jadvalda yozing yoki belgilangan tovarlarga foiz, ustama yoki summa bilan birdan qo‘ying. Saqlanganda kassa yangi narxlarni darhol ishlatadi.'
            : 'Har bir narx o‘zgarishi: qachon, kim, qaysi hujjat bilan va eski narx qancha edi.'}
        </p>
      </div>
      {canRevalue && revalueOpened && (
        <div hidden={tab.key !== 'revalue'}>
          <RevaluationView key={tenantId ?? 'none'} tenantId={tenantId} categoryChoices={categoryChoices} currency={currency} setCurrency={setCurrency}
            showCost={showCost} showWholesale2={showWholesale2} onShowHistory={extra => show('history', extra)} />
        </div>
      )}
      {tab.key === 'history' && (
        <PriceHistoryView key={tenantId ?? 'none'} tenantId={tenantId} categoryChoices={categoryChoices} showCost={showCost} showWholesale2={showWholesale2} scope={scope}
          onScope={extra => show('history', extra)} />
      )}
    </div>
  );
}
