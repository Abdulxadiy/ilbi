import React, { useState } from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { DateRangeFilter } from '../src/components/ui/DateRangeFilter';
import {
  choiceOf, dashboardQuery, dayLabel, monthTitle, monthWeeks, pickDay, presetOf, presetRange, rangeDays, rangeFileName, rangeLabel,
  rangeOfChoice, rangeParams, rangeProblem, shiftDayKey, shiftMonth, shopToday, type DayRange, type RangeChoice,
} from '../src/domain/dateRange';
import { ThemeProvider } from '../src/theme/ThemeContext';

const TODAY = '2026-12-06';

describe('date ranges on the phone (the web’s rules)', () => {
  test('presets count from the Tashkent day, across month and year ends', () => {
    expect(shopToday(Date.UTC(2026, 11, 5, 19, 30))).toBe('2026-12-06');
    expect(presetRange('today', TODAY)).toEqual({ dateFrom: TODAY, dateTo: TODAY });
    expect(presetRange('yesterday', '2026-01-01')).toEqual({ dateFrom: '2025-12-31', dateTo: '2025-12-31' });
    expect(presetRange('week', TODAY)).toEqual({ dateFrom: '2026-11-30', dateTo: TODAY });
    expect(presetRange('month', TODAY)).toEqual({ dateFrom: '2026-12-01', dateTo: TODAY });
    expect(presetRange('last_month', '2028-03-31')).toEqual({ dateFrom: '2028-02-01', dateTo: '2028-02-29' });
    expect(presetRange('year', TODAY)).toEqual({ dateFrom: '2026-01-01', dateTo: TODAY });
    expect(shiftDayKey('2028-02-28', 1)).toBe('2028-02-29');
    expect(presetOf({ dateFrom: '2026-12-01', dateTo: TODAY }, TODAY)).toBe('month');
    expect(presetOf({ dateFrom: '2026-12-02', dateTo: TODAY }, TODAY)).toBe('');
    expect(rangeDays({ dateFrom: '2026-12-01', dateTo: TODAY })).toBe(6);
  });

  test('ranges are checked, named and sent like the web’s', () => {
    expect(rangeProblem({ dateFrom: '', dateTo: '' }, { optional: true })).toBe('');
    expect(rangeProblem({ dateFrom: '', dateTo: '' })).toBe('Ikkala sanani ham tanlang.');
    expect(rangeProblem({ dateFrom: '2026-02-30', dateTo: '2026-03-01' })).toBe('Sanani kalendardan tanlang.');
    expect(rangeProblem({ dateFrom: '2026-12-06', dateTo: '2026-12-01' })).toMatch(/keyin bo‘lmasin/);
    expect(rangeProblem({ dateFrom: '2025-01-01', dateTo: TODAY }, { maxDays: 366 })).toBe('Oraliq ko‘pi bilan 366 kun bo‘lishi mumkin.');
    expect(dayLabel(TODAY)).toBe('06.12.2026');
    expect(rangeLabel({ dateFrom: '2026-12-01', dateTo: TODAY })).toBe('01.12.2026 – 06.12.2026');
    expect(rangeLabel({ dateFrom: TODAY, dateTo: TODAY })).toBe('06.12.2026');
    expect(rangeLabel({ dateFrom: '', dateTo: '' })).toBe('Barcha vaqt');
    expect(rangeParams({ dateFrom: '2026-12-01', dateTo: '' })).toEqual({ date_from: '2026-12-01' });
    expect(rangeFileName('ilbi-savdolar', { dateFrom: '2026-12-01', dateTo: '2026-12-31' })).toBe('ilbi-savdolar-2026-12-01-2026-12-31.xlsx');
    expect(rangeFileName('ilbi-savdolar', { dateFrom: '', dateTo: '' }, 'tovarlar')).toBe('ilbi-savdolar-tovarlar.xlsx');
    // The dashboard keeps its own periods (they compare with the right previous period) and takes any other days as custom.
    expect(dashboardQuery(presetRange('week', TODAY), TODAY)).toBe('period=this_week');
    expect(dashboardQuery(presetRange('year', TODAY), TODAY)).toBe('period=this_year');
    expect(dashboardQuery(presetRange('last_month', TODAY), TODAY)).toBe('period=custom&start_date=2026-11-01&end_date=2026-11-30');
    // On the 7th the last seven days are this month so far: the pressed chip decides.
    const seventh = '2026-12-07';
    expect(presetRange('week', seventh)).toEqual(presetRange('month', seventh));
    expect(dashboardQuery(presetRange('month', seventh), seventh, 'month')).toBe('period=this_month');
    expect(dashboardQuery(presetRange('week', seventh), seventh, 'week')).toBe('period=this_week');
    expect(dashboardQuery(presetRange('month', seventh), seventh)).toBe('period=this_week');
    expect(dashboardQuery(presetRange('month', seventh), seventh, 'last_month')).toBe('period=this_week');
    expect(rangeOfChoice('month', { dateFrom: '', dateTo: '' }, '2027-01-02')).toEqual({ dateFrom: '2027-01-01', dateTo: '2027-01-02' });
    expect(rangeOfChoice('custom', { dateFrom: '2026-12-06', dateTo: '2026-12-01' }, TODAY)).toEqual({ dateFrom: '', dateTo: '' });
    expect(choiceOf({ dateFrom: '2026-11-01', dateTo: '2026-11-30' }, TODAY)).toBe('last_month');
    expect(choiceOf({ dateFrom: '2026-11-03', dateTo: '2026-11-18' }, TODAY)).toBe('custom');
  });

  test('the calendar month starts on Monday and two taps pick the days', () => {
    expect(monthTitle('2026-12')).toBe('Dekabr 2026');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-12', 12)).toBe('2027-12');
    const weeks = monthWeeks('2026-12');
    expect(weeks[0]).toEqual([null, '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
    expect(weeks.flat().filter(Boolean)).toHaveLength(31);
    expect(monthWeeks('2026-02').every(week => week.length === 7)).toBe(true);
    let range: DayRange = { dateFrom: '', dateTo: '' };
    range = pickDay(range, '2026-12-03'); expect(range).toEqual({ dateFrom: '2026-12-03', dateTo: '' });
    range = pickDay(range, '2026-12-01'); expect(range).toEqual({ dateFrom: '2026-12-01', dateTo: '' });
    range = pickDay(range, '2026-12-04'); expect(range).toEqual({ dateFrom: '2026-12-01', dateTo: '2026-12-04' });
    range = pickDay(range, '2026-12-05'); expect(range).toEqual({ dateFrom: '2026-12-05', dateTo: '' });
    expect(pickDay(range, '2026-12-05')).toEqual({ dateFrom: '2026-12-05', dateTo: '2026-12-05' });
  });
});

function Harness({ onChange, allowAll = false, maxDays = 0, compact = false }: { onChange: (range: DayRange, choice: RangeChoice) => void; allowAll?: boolean; maxDays?: number; compact?: boolean }) {
  const [state, setState] = useState<{ range: DayRange; choice: RangeChoice }>({ range: presetRange('month', TODAY), choice: 'month' });
  return <DateRangeFilter label="Davr" value={state.range} choice={state.choice} allowAll={allowAll} maxDays={maxDays} today={TODAY} testID="range" compact={compact}
    onChange={(range, choice) => { setState({ range, choice }); onChange(range, choice); }} />;
}

describe('the phone’s date filter', () => {
  test('the compact row is one line of chips: the calendar first, then the ready periods', async () => {
    const onChange = jest.fn();
    const screen = await render(<ThemeProvider><Harness onChange={onChange} allowAll compact /></ThemeProvider>);
    // No heading and no wide field: the label lives on in what the chips announce.
    expect(screen.queryByText('Davr')).toBeNull();
    expect(screen.queryByText('01.12.2026 – 06.12.2026 · 6 kun')).toBeNull();
    const calendar = () => screen.getByLabelText('Davr: kalendardan tanlash');
    expect(calendar().props.accessibilityValue.text).toBe('01.12.2026 – 06.12.2026 · 6 kun');
    expect(screen.getByLabelText('Davr: Shu oy').props.accessibilityState.checked).toBe(true);
    await fireEvent.press(screen.getByLabelText('Davr: Bugun'));
    expect(onChange).toHaveBeenLastCalledWith({ dateFrom: TODAY, dateTo: TODAY }, 'today');
    await fireEvent.press(calendar());
    await fireEvent.press(screen.getByLabelText('02.12.2026'));
    await fireEvent.press(screen.getByLabelText('04.12.2026'));
    await fireEvent.press(screen.getByLabelText('Tanlangan kunlarni qo‘llash'));
    expect(onChange).toHaveBeenLastCalledWith({ dateFrom: '2026-12-02', dateTo: '2026-12-04' }, 'custom');
    // Picked days show on the calendar chip itself.
    expect(calendar().props.accessibilityState.selected).toBe(true);
    expect(screen.getByText('02.12.2026 – 04.12.2026')).toBeTruthy();
  });

  test('a ready period is one tap, and the calendar picks any days', async () => {
    const onChange = jest.fn();
    const screen = await render(<ThemeProvider><Harness onChange={onChange} allowAll /></ThemeProvider>);
    const field = () => screen.getByLabelText('Davr: kalendardan tanlash');
    expect(field().props.accessibilityValue.text).toBe('01.12.2026 – 06.12.2026 · 6 kun');
    expect(screen.getByLabelText('Davr: Shu oy').props.accessibilityState.checked).toBe(true);
    await fireEvent.press(screen.getByLabelText('Davr: 7 kun'));
    expect(onChange).toHaveBeenLastCalledWith({ dateFrom: '2026-11-30', dateTo: TODAY }, 'week');
    await fireEvent.press(screen.getByLabelText('Davr: Barcha vaqt'));
    expect(onChange).toHaveBeenLastCalledWith({ dateFrom: '', dateTo: '' }, 'all');
    expect(field().props.accessibilityValue.text).toBe('Barcha vaqt');

    await fireEvent.press(screen.getByLabelText('Davr: kalendardan tanlash'));
    expect(screen.getByText('Dekabr 2026')).toBeTruthy();
    // Days after the shop's today cannot be picked, nor months after this one.
    expect(screen.getByLabelText('07.12.2026').props.accessibilityState.disabled).toBe(true);
    expect(screen.getByLabelText('Keyingi oy').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByLabelText('Oldingi oy'));
    expect(screen.getByText('Noyabr 2026')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('18.11.2026'));
    expect(screen.getByTestId('date-range-hint').props.children).toMatch(/18\.11\.2026 dan/);
    expect(screen.getByLabelText('Tanlangan kunlarni qo‘llash').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByLabelText('03.11.2026'));
    await fireEvent.press(screen.getByLabelText('18.11.2026'));
    expect(screen.getByTestId('date-range-hint').props.children).toBe('03.11.2026 – 18.11.2026 · 16 kun');
    await fireEvent.press(screen.getByLabelText('Tanlangan kunlarni qo‘llash'));
    expect(onChange).toHaveBeenLastCalledWith({ dateFrom: '2026-11-03', dateTo: '2026-11-18' }, 'custom');
    expect(screen.queryByText('Noyabr 2026')).toBeNull();
    expect(field().props.accessibilityState.selected).toBe(true);
    expect(field().props.accessibilityValue.text).toBe('03.11.2026 – 18.11.2026 · 16 kun');
    expect(screen.getByLabelText('Davr: 7 kun').props.accessibilityState.checked).toBe(false);
  });

  test('days the calendar matches to a preset become that preset, and a long range is refused', async () => {
    const onChange = jest.fn();
    const screen = await render(<ThemeProvider><Harness onChange={onChange} maxDays={366} /></ThemeProvider>);
    expect(screen.queryByLabelText('Davr: Barcha vaqt')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Davr: kalendardan tanlash'));
    await fireEvent.press(screen.getByLabelText('Oldingi oy'));
    await fireEvent.press(screen.getByLabelText('01.11.2026'));
    await fireEvent.press(screen.getByLabelText('30.11.2026'));
    await fireEvent.press(screen.getByLabelText('Tanlangan kunlarni qo‘llash'));
    expect(onChange).toHaveBeenLastCalledWith({ dateFrom: '2026-11-01', dateTo: '2026-11-30' }, 'last_month');
    expect(screen.getByLabelText('Davr: O‘tgan oy').props.accessibilityState.checked).toBe(true);

    await fireEvent.press(screen.getByLabelText('Davr: kalendardan tanlash'));
    await fireEvent.press(screen.getByLabelText('Oldingi yil'));
    expect(screen.getByText('Noyabr 2025')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('03.11.2025'));
    await fireEvent.press(screen.getByLabelText('Keyingi yil'));
    // A year on from November 2025 is November 2026.
    expect(screen.getByText('Noyabr 2026')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('30.11.2026'));
    expect(screen.getByText('Oraliq ko‘pi bilan 366 kun bo‘lishi mumkin.')).toBeTruthy();
    expect(screen.getByLabelText('Tanlangan kunlarni qo‘llash').props.accessibilityState.disabled).toBe(true);
    await fireEvent.press(screen.getByText('Bekor qilish'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Davr: kalendardan tanlash').props.accessibilityValue.text).toBe('01.11.2026 – 30.11.2026 · 30 kun');
    expect(screen.getByLabelText('Davr: kalendardan tanlash').props.accessibilityState.selected).toBe(false);
  });
});
