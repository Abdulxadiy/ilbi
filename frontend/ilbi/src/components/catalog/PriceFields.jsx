import PriceInput from '../common/PriceInput';

const FIELDS = [
  { field: 'price_min', id: 'catalog-price-min', label: 'Ulgurji 2', hint: 'Eng arzon ulgurji · ixtiyoriy', secret: true },
  { field: 'price_partner', id: 'catalog-price-partner', label: 'Ulgurji 1', hint: 'Ulgurji narx', required: true },
  { field: 'price_recommended', id: 'catalog-price-recommended', label: 'Sotuv narxi', hint: 'Kassadagi oddiy narx', required: true },
];

/** A price kept as "0" is an unset Ulgurji 2: the box shows it empty. */
function priceInputValue(field, value) {
  if (value === null || value === undefined) return '';
  return field === 'price_min' && !(Number(value) > 0) ? '' : value;
}

/**
 * The owner's sale prices in a product form (v2.2.0): Ulgurji 2 (only for those who may see it,
 * left empty when not used), Ulgurji 1 and the Sotuv narxi. The fourth price, the asl narx, is
 * what the shop paid; it is entered with the intake.
 */
export default function PriceFields({ values, onChange, currency = 'UZS', showWholesale2 = false, idSuffix = '' }) {
  const fields = FIELDS.filter(item => showWholesale2 || !item.secret);
  return (
    <div style={{ display: 'grid', gridTemplateColumns: `repeat(${fields.length}, minmax(0, 1fr))`, gap: 12 }} data-testid="catalog-prices">
      {fields.map(item => (
        <div key={item.field}>
          <label htmlFor={item.id + idSuffix} style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
            {item.label} ({currency}) {item.required && <span style={{ color: 'var(--accent-rose)' }}>*</span>}
          </label>
          <PriceInput id={item.id + idSuffix} data-api-field={item.field}
            value={priceInputValue(item.field, values[item.field])}
            onChange={event => onChange(item.field, event.target.value)}
            className="input-field"
            required={Boolean(item.required)}
          />
          <span style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2, display: 'block' }}>{item.hint}</span>
        </div>
      ))}
    </div>
  );
}
