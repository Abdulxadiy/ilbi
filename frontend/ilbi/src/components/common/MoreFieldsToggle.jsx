import { ChevronDown, MoreHorizontal } from 'lucide-react';

/**
 * «⋯ Qo‘shimcha»: rarely used fields of a form (MXIK, qadoq kodi, partiya…) stay folded
 * behind it, so the fields every shop fills in stand out. It names what it hides.
 */
export default function MoreFieldsToggle({ open, onToggle, label, hint, controls }) {
  return (
    <button
      type="button"
      className="more-fields-toggle"
      aria-expanded={open}
      aria-controls={controls}
      onClick={onToggle}
      title={open ? 'Yopish' : 'Ko‘rsatish'}
    >
      <MoreHorizontal size={16} aria-hidden="true" />
      <span className="more-fields-toggle-label">{label}</span>
      {hint && !open && <span className="more-fields-toggle-hint">{hint}</span>}
      <ChevronDown size={15} aria-hidden="true" className="more-fields-toggle-chevron" data-open={open ? 'true' : 'false'} />
    </button>
  );
}
