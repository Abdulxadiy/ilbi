import { inheritedMinimum } from '../../utils/lowStock';

/** The optional «Eng kam qoldiq» of a category, on both the new and the edit form. */
export default function CategoryMinimumField({ id, value, onChange, categories, parentId, compact = false }) {
  const inherited = inheritedMinimum(categories, parentId);
  const empty = String(value ?? '').trim() === '';
  return (
    <div>
      <label htmlFor={id} style={{ display: 'block', fontSize: compact ? 12 : 13, fontWeight: 600, marginBottom: compact ? 4 : 6 }}>
        Eng kam qoldiq (ixtiyoriy)
      </label>
      <input id={id} data-api-field="min_quantity"
        type="number"
        inputMode="decimal"
        min="0"
        step="any"
        placeholder={inherited ? `Ota kategoriyadagidek: ${inherited}` : 'Masalan: 10'}
        value={value ?? ''}
        onChange={(event) => onChange(event.target.value)}
        className="input-field"
        aria-describedby={`${id}-hint`}
      />
      <span id={`${id}-hint`} style={{ fontSize: compact ? 10.5 : 11, color: 'var(--text-muted)', marginTop: 4, display: 'block', lineHeight: 1.45 }}>
        {empty && inherited
          ? `Bo‘sh qolsa, ota kategoriyaning chegarasi (${inherited}) amal qiladi.`
          : 'Qoldiq shu songa yetganda tovar qizil bo‘lib ajralib turadi va kam qolgan tovarlar xabariga tushadi. Sotuv tugaguncha davom etadi.'}
      </span>
    </div>
  );
}
