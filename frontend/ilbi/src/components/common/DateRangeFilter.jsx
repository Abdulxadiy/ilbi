import { useId, useState } from 'react';
import { CalendarDays } from 'lucide-react';
import CustomDatePicker from './CustomDatePicker';
import { RANGE_PRESETS, presetOf, presetRange, rangeLabel, rangeProblem } from '../../utils/dateRange.js';
import { shopDayKey } from '../../utils/displayFormat.js';
import './DateRangeFilter.css';

/**
 * One date filter for every page: preset pills (Bugun, Kecha, 7 kun, Shu oy, O‘tgan oy, Shu yil),
 * an optional "Barcha vaqt", and "Sana tanlash" with two calendars for any from–to range.
 *
 * `value` is `{ dateFrom, dateTo }` as shop-day keys ("" for an open end when `allowAll`).
 * `onChange(range, { preset })` only ever receives a range the server will accept; while a
 * hand-picked range is incomplete or wrong it stays here, with the reason shown under the
 * calendars. `preset` names the pill that was chosen ("all", a preset's value, or "custom"), so a
 * page can remember "Bugun" as today rather than as a fixed day. A page that keeps it may pass it
 * back as the `preset` prop: two pills can cover the same days (on the 7th "7 kun" is "Shu oy",
 * on the 1st "Bugun" is "Shu oy"), and the one that was chosen is the one that stays marked.
 */
export default function DateRangeFilter({
  value,
  preset: chosenPreset = '',
  onChange,
  maxDays = 0,
  allowAll = false,
  allowFuture = false,
  presets = RANGE_PRESETS,
  label = 'Davr',
  compact = false,
  showLabel = true,
}) {
  const id = useId();
  const today = shopDayKey();
  const [draft, setDraft] = useState(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [clicked, setClicked] = useState('');
  const current = draft || value || { dateFrom: '', dateTo: '' };
  const everything = allowAll && !current.dateFrom && !current.dateTo;
  const covers = key => {
    if (!presets.some(option => option.value === key)) return false;
    const range = presetRange(key, today);
    return range.dateFrom === current.dateFrom && range.dateTo === current.dateTo;
  };
  const remembered = [chosenPreset, clicked].find(key => key && covers(key));
  const preset = everything ? '' : remembered || presetOf(current.dateFrom, current.dateTo, today, presets);
  const showCustom = customOpen || draft !== null || (!everything && !preset);
  const problem = draft ? rangeProblem(draft.dateFrom, draft.dateTo, { maxDays, optional: allowAll }) : '';

  const choose = (range, chosen) => {
    setDraft(null);
    setCustomOpen(false);
    setClicked(chosen);
    onChange(range, { preset: chosen });
  };

  const pickEnd = (end, picked) => {
    const next = { ...current, [end]: typeof picked === 'string' ? picked : '' };
    if (rangeProblem(next.dateFrom, next.dateTo, { maxDays, optional: allowAll })) {
      setDraft(next);
      return;
    }
    setDraft(null);
    setClicked('custom');
    onChange(next, { preset: 'custom' });
  };

  const pill = (key, text, active, onClick) => (
    <button key={key} type="button" className={`date-range-pill${active ? ' is-active' : ''}`}
      aria-pressed={active} onClick={onClick}>
      {text}
    </button>
  );

  return (
    <div className={`date-range-filter${compact ? ' is-compact' : ''}`} data-testid="date-range-filter">
      <div className="date-range-pills" role="group" aria-label={label}>
        {allowAll && pill('all', 'Barcha vaqt', everything && !showCustom, () => choose({ dateFrom: '', dateTo: '' }, 'all'))}
        {presets.map(option => pill(option.value, option.label, preset === option.value && !showCustom,
          () => choose(presetRange(option.value, today), option.value)))}
        {pill('custom', <><CalendarDays size={14} aria-hidden="true" /> Sana tanlash</>, showCustom,
          () => setCustomOpen(open => !open))}
      </div>
      {showCustom && (
        <div className="date-range-custom">
          <div className="date-range-field">
            <span id={`${id}-from`} className="date-range-end" data-end="from">Dan</span>
            <CustomDatePicker size="sm" value={current.dateFrom} aria-labelledby={`${id}-from`}
              max={(current.dateTo || (allowFuture ? undefined : today)) || undefined} clearable={allowAll}
              placeholder="Boshlanish sanasi" onChange={picked => pickEnd('dateFrom', picked)} />
          </div>
          <div className="date-range-field">
            <span id={`${id}-to`} className="date-range-end" data-end="to">Gacha</span>
            <CustomDatePicker size="sm" value={current.dateTo} aria-labelledby={`${id}-to`}
              min={current.dateFrom || undefined} max={allowFuture ? undefined : today} clearable={allowAll}
              placeholder="Tugash sanasi" onChange={picked => pickEnd('dateTo', picked)} />
          </div>
        </div>
      )}
      {showLabel && !problem && (
        <div className="date-range-caption" aria-live="polite">{rangeLabel(current.dateFrom, current.dateTo)}</div>
      )}
      {problem && <div className="date-range-problem" role="alert">{problem}</div>}
    </div>
  );
}
