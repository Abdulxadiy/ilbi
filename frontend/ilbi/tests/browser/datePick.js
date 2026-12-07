// Picks a day on a CustomDatePicker the way a person does: open the calendar, page through the
// months with its arrows, click the day. Works for any picker whose trigger matches `trigger`.
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function pickDay(browser, trigger, dayKey) {
  const js = JSON.stringify;
  await browser.evaluate(`(() => {
    const node = document.querySelector(${js(trigger)});
    if (!node) throw Error('Missing date picker: ' + ${js(trigger)});
    node.click();
  })()`);
  for (let step = 0; step < 80; step += 1) {
    const state = await browser.evaluate(`(() => {
      const grid = document.querySelector('.custom-datepicker-wrapper [data-month]');
      if (!grid) return 'closed';
      const day = grid.querySelector('[data-day=' + ${js(js(dayKey))} + ']');
      if (day) {
        if (day.disabled) return 'disabled';
        day.click();
        return 'done';
      }
      return grid.dataset.month < ${js(dayKey.slice(0, 7))} ? 'Keyingi oy' : 'Oldingi oy';
    })()`);
    if (state === 'done') return;
    if (state === 'disabled') throw Error(`The calendar does not allow ${dayKey}`);
    if (state !== 'closed') {
      await browser.evaluate(`document.querySelector('.custom-datepicker-wrapper button[title=' + ${js(js(state))} + ']').click()`);
    }
    await delay(25);
  }
  throw Error(`Could not reach ${dayKey} on the calendar`);
}

/** The trigger of the "Dan" or "Gacha" calendar of the shared date range filter. */
export function rangeEnd(end, scope = '[data-testid="date-range-filter"]') {
  return `${scope} .date-range-end[data-end="${end}"] + .custom-datepicker-wrapper [role="button"]`;
}
