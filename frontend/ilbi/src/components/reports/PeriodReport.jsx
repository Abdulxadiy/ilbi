import { formatMoney, formatNumber } from '../../utils/displayFormat';
import { dayDate, percentText, quantityText } from '../../utils/periodReport';
import { Figure, Panel, ReportNotes, ReportTable, ShareBar, SummaryCard } from './ReportParts';

const overviewRows = (report, key) => report.overview.find(section => section.key === key)?.rows || [];
const overviewValue = (report, section, key) => overviewRows(report, section).find(row => row.key === key)?.value;
const muted = { fontSize: 12, color: 'var(--text-muted)' };

/**
 * The period (monthly) report on screen: the figures of the first Excel sheet, the best-selling
 * goods, categories, payments, sellers and expenses. The Excel file has every product and expense.
 */
export default function PeriodReport({ report, loading }) {
  const { currency, totals } = report;
  const money = value => <Figure value={value} currency={currency} />;
  const count = value => <Figure value={value} count />;
  const average = overviewValue(report, 'sales', 'average');
  const margin = overviewValue(report, 'profit', 'margin');
  // Promotions (F-11) get their own column only when the period had some.
  const hasPromotions = Number(totals.promotion || 0) > 0;
  // The same for bonus points (F-10): a shop that gives none sees no extra column.
  const hasBonus = Number(totals.bonus || 0) > 0;
  const shown = report.products.length;
  const productsNote = report.products_count > shown
    ? `Eng ko‘p savdo bo‘lgan ${shown} tasi; jami ${report.products_count} ta. Hammasi Excel faylida.`
    : `${report.products_count} ta tovar sotilgan`;

  return (
    <div style={{ display: 'grid', gap: 16, opacity: loading ? 0.55 : 1, transition: 'opacity 120ms' }} aria-busy={loading}
      data-testid="period-report">
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
        <h3 style={{ margin: 0, fontSize: 17 }}>{report.title}</h3>
        <span style={{ color: 'var(--text-muted)', fontSize: 13 }}>
          {dayDate(report.date_from)} – {dayDate(report.date_to)} · {currency}
        </span>
      </div>

      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))' }}>
        <SummaryCard title="Savdo" value={totals.sales} currency={currency}
          note={`${formatNumber(totals.receipts, 0)} ta chek · o‘rtacha ${formatMoney(average, currency)}`} />
        <SummaryCard title="Yalpi foyda" value={totals.gross_profit} currency={currency} note={`Marja ${percentText(margin)}`} />
        <SummaryCard title="Xarajat, ish haqi va hisobdan chiqarish" value={Number(totals.expenses) + Number(totals.salaries || 0) + Number(totals.write_offs)} currency={currency}
          note={`Xarajat ${formatMoney(totals.expenses, currency)} · ish haqi ${formatMoney(totals.salaries || 0, currency)} · chiqarildi ${formatMoney(totals.write_offs, currency)}`} />
        <SummaryCard title="Sof foyda" value={totals.net_profit} currency={currency} tone="var(--success, #047857)"
          note="Yalpi foyda − xarajat − ish haqi − hisobdan chiqarildi" />
      </div>

      <Panel title="Tovarlar" note={productsNote} testId="period-products">
        <ReportTable minWidth={860} empty="Bu davrda sotuv bo‘lmagan." rows={report.products.map(row => ({ ...row, key: row.product_variant_id }))}
          columns={[
            { key: 'product', label: 'Tovar', wrap: true, render: row => (
              <>
                <strong>{row.product}</strong>{row.variant ? <span style={{ color: 'var(--text-secondary)' }}> · {row.variant}</span> : null}
                <div style={muted}>{row.category}{row.sku ? ` · ${row.sku}` : ''}</div>
              </>
            ) },
            { key: 'quantity', label: 'Sotildi', align: 'right', render: row => `${quantityText(row.quantity)} ${row.unit}` },
            { key: 'sales', label: 'Savdo', align: 'right', render: row => money(row.sales) },
            { key: 'discount', label: 'Chegirma', align: 'right', render: row => money(row.discount) },
            ...(hasPromotions ? [{ key: 'promotion', label: 'Aksiya', align: 'right', render: row => money(row.promotion) }] : []),
            { key: 'profit', label: 'Yalpi foyda', align: 'right', render: row => money(row.profit) },
            { key: 'margin', label: 'Marja', align: 'right', render: row => percentText(row.margin) },
            { key: 'share', label: 'Savdodagi ulushi', align: 'right', render: row => <ShareBar share={row.share} /> },
          ]} />
      </Panel>

      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 460px), 1fr))' }}>
        <Panel title="Kategoriyalar" testId="period-categories">
          <ReportTable empty="Bu davrda sotuv bo‘lmagan." totalsLabel="Jami"
            rows={report.categories.map(row => ({ ...row, key: row.category_id }))}
            columns={[
              { key: 'name', label: 'Kategoriya', wrap: true, render: row => <strong>{row.name}</strong> },
              { key: 'products', label: 'Tovarlar', align: 'right', render: row => count(row.products) },
              { key: 'sales', label: 'Savdo', align: 'right', render: row => money(row.sales), total: money(totals.sales) },
              { key: 'profit', label: 'Yalpi foyda', align: 'right', render: row => money(row.profit), total: money(totals.gross_profit) },
              { key: 'share', label: 'Ulushi', align: 'right', render: row => <ShareBar share={row.share} /> },
            ]} />
        </Panel>
        <Panel title="To‘lov turlari" note={`Qaytgan qarz: ${formatMoney(totals.debt_collected, currency)}`} testId="period-payments">
          <ReportTable empty="Bu davrda sotuv bo‘lmagan." totalsLabel="Jami" minWidth={420}
            rows={Number(totals.receipts) ? report.payments : []}
            columns={[
              { key: 'label', label: 'To‘lov turi', render: row => <strong>{row.label}</strong> },
              { key: 'receipts', label: 'Cheklar', align: 'right', render: row => count(row.receipts), total: count(totals.receipts) },
              { key: 'amount', label: 'Summa', align: 'right', render: row => money(row.amount), total: money(totals.sales) },
              { key: 'share', label: 'Ulushi', align: 'right', render: row => <ShareBar share={row.share} /> },
            ]} />
        </Panel>
      </div>

      <Panel title="Sotuvchilar" testId="period-sellers">
        <ReportTable minWidth={980} empty="Bu davrda sotuv bo‘lmagan." totalsLabel="Jami"
          rows={report.sellers.map(row => ({ ...row, key: row.user_id }))}
          columns={[
            { key: 'name', label: 'Sotuvchi', render: row => <strong>{row.name}</strong> },
            { key: 'receipts', label: 'Cheklar', align: 'right', render: row => count(row.receipts), total: count(totals.receipts) },
            { key: 'sales', label: 'Savdo', align: 'right', render: row => money(row.sales), total: money(totals.sales) },
            { key: 'average', label: 'O‘rtacha chek', align: 'right', render: row => money(row.average), total: money(average) },
            { key: 'cash', label: 'Naqd', align: 'right', render: row => money(row.cash), total: money(totals.cash) },
            { key: 'card', label: 'Karta', align: 'right', render: row => money(row.card), total: money(totals.card) },
            { key: 'debt', label: 'Nasiya', align: 'right', render: row => money(row.debt), total: money(totals.debt) },
            ...(hasBonus ? [{
              key: 'bonus', label: 'Bonus bilan', align: 'right', render: row => money(row.bonus), total: money(totals.bonus),
            }] : []),
            { key: 'discount', label: 'Chegirma', align: 'right', render: row => money(row.discount), total: money(totals.discount) },
            ...(hasPromotions ? [{
              key: 'promotion', label: 'Aksiya', align: 'right', render: row => money(row.promotion), total: money(totals.promotion),
            }] : []),
            { key: 'returned', label: 'Qaytarildi', align: 'right', render: row => money(row.returned), total: money(totals.returned) },
            { key: 'profit', label: 'Yalpi foyda', align: 'right', render: row => money(row.profit), total: money(totals.gross_profit) },
          ]} />
      </Panel>

      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 460px), 1fr))' }}>
        <Panel title="Xarajatlar turlari bo‘yicha" note="Har bir yozuv Excel faylida" testId="period-expenses">
          <ReportTable empty="Bu davrda xarajat yozilmagan." totalsLabel="Jami" minWidth={420}
            rows={report.expense_kinds.map(row => ({ ...row, key: row.category }))}
            columns={[
              { key: 'category', label: 'Turi', wrap: true, render: row => <strong>{row.category}</strong> },
              { key: 'count', label: 'Yozuvlar', align: 'right', render: row => count(row.count) },
              { key: 'amount', label: 'Summa', align: 'right', render: row => money(row.amount), total: money(totals.expenses) },
              { key: 'share', label: 'Ulushi', align: 'right', render: row => <ShareBar share={row.share} /> },
            ]} />
        </Panel>
        <Panel title="Ombor va ta’minotchilar" testId="period-stock">
          <ReportTable empty="" minWidth={420} rows={overviewRows(report, 'stock')}
            columns={[
              { key: 'label', label: 'Ko‘rsatkich', render: row => <strong>{row.label}</strong> },
              { key: 'value', label: currency, align: 'right', render: row => money(row.value) },
              { key: 'note', label: 'Izoh', wrap: true, render: row => <span style={muted}>{row.note}</span> },
            ]} />
        </Panel>
      </div>

      <ReportNotes notes={report.notes} />
    </div>
  );
}
