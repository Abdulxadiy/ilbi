// Synthetic staff-pay API for tests/payroll.browser.mjs («Xodimlar oyligi» and «Mening oyligim»).
// Installed after installAuthFixture: it answers /api/v1/payroll/ and hands the rest on. Like the
// server it counts a month's pay from the term in force (fixed pay over the days covered, daily
// rate times worked days, a percent of the person's own sales), keeps money in a signed ledger
// (+ the shop owes more), books the pay when a month is closed (in order, oldest first) and
// carries what is left into the next month. October is closed; November and December are open.
// No real API is called.
export function installPayrollFixture() {
  const role = sessionStorage.getItem('payrollQA.role') || 'owner';
  if (role !== 'owner') {
    // "accountant" sees the shop's pay; "payer" only gives pay; "seller" sees only their own.
    const permissions = {
      accountant: ['payroll.view_payroll', 'sales.view_sale'],
      payer: ['payroll.pay_salary', 'sales.view_sale'],
    }[role] || ['sales.create_sale', 'sales.view_sale'];
    const tenant = { id: 7, name: 'Birinchi do‘kon', is_owner: false, permissions };
    Object.assign(window.authQA.user, { role: 'staff', first_name: 'Dilshod', last_name: 'Karimov', tenants: [tenant], permissions });
    localStorage.setItem('ilbi_user', JSON.stringify(window.authQA.user));
  }
  const owner = role === 'owner';
  const payer = owner || role === 'payer';
  const NAMES = ['Yanvar', 'Fevral', 'Mart', 'Aprel', 'May', 'Iyun', 'Iyul', 'Avgust', 'Sentabr', 'Oktabr', 'Noyabr', 'Dekabr'];
  const monthName = key => `${NAMES[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
  const daysIn = key => new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)), 0).getDate();
  const lastDay = key => `${key}-${String(daysIn(key)).padStart(2, '0')}`;
  const fixed = value => (Math.round(Number(value) * 100) / 100).toFixed(2);
  const group = value => Math.round(Number(value)).toLocaleString('en-US').replace(/,/g, ' ');

  const people = [
    { employee_id: 51, name: 'Dilshod Karimov', position: 'Sotuvchi', is_active: true, left_on: null },
    { employee_id: 52, name: 'Madina Yusupova', position: 'Kassir', is_active: true, left_on: null },
    { employee_id: 53, name: 'Jasur Aliyev', position: 'Omborchi', is_active: true, left_on: null },
    { employee_id: 54, name: 'Sardor Rahimov', position: 'Yuk tashuvchi', is_active: false, left_on: '2026-11-20' },
  ];
  let nextTerm = 70;
  const term = (employee_id, starts_on, values) => ({
    id: nextTerm++, employee_id, starts_on, currency: 'UZS', monthly_amount: '0.00', daily_rate: '0.00', percent: '0.00',
    percent_base: 'sales', note: '', created_at: `${starts_on}T05:00:00Z`, ...values,
  });
  const terms = [
    term(51, '2026-10-01', { monthly_amount: '3000000.00', percent: '2.00' }),
    term(52, '2026-10-01', { daily_rate: '150000.00' }),
    term(54, '2026-10-01', { monthly_amount: '2500000.00' }),
  ];
  // What the till counted: worked days and the person's own sales per month.
  const worked = { 51: { '2026-11': 24, '2026-12': 16 }, 52: { '2026-11': 22, '2026-12': 15 }, 53: { '2026-12': 14 }, 54: { '2026-11': 16 } };
  const sales = { 51: { '2026-11': 41500000, '2026-12': 23800000 } };
  const typed = {};
  const months = { '2026-10': 'closed', '2026-11': 'open', '2026-12': 'open' };
  const closedBy = { '2026-10': { by: 'Sessiya Sinov', at: '2026-11-01T06:10:00Z' } };
  let nextEntry = 300;
  const entry = (employee_id, month, kind, amount, extra = {}) => ({
    id: nextEntry++, employee_id, month, kind, currency: 'UZS', amount: fixed(amount), method: '', note: '',
    from_till: false, created_by: 'Sessiya Sinov', occurred_at: `${month}-28T10:00:00Z`, ...extra,
  });
  const entries = [
    entry(51, '2026-10', 'accrual', 3640000, { occurred_at: '2026-11-01T06:10:00Z' }),
    entry(52, '2026-10', 'accrual', 3450000, { occurred_at: '2026-11-01T06:10:00Z' }),
    entry(54, '2026-10', 'accrual', 2500000, { occurred_at: '2026-11-01T06:10:00Z' }),
    entry(51, '2026-10', 'payout', -3640000, { method: 'cash', from_till: true, occurred_at: '2026-11-02T09:00:00Z' }),
    entry(52, '2026-10', 'payout', -3000000, { method: 'card', occurred_at: '2026-11-02T09:05:00Z' }),
    entry(54, '2026-10', 'payout', -2500000, { method: 'cash', from_till: true, occurred_at: '2026-11-02T09:10:00Z' }),
    entry(51, '2026-11', 'advance', -1000000, { method: 'cash', from_till: true, occurred_at: '2026-11-15T12:00:00Z' }),
    entry(52, '2026-11', 'bonus', 200000, { note: 'Bayram savdosi', occurred_at: '2026-11-25T12:00:00Z' }),
    entry(52, '2026-11', 'fine', -50000, { note: 'Kechikish', occurred_at: '2026-11-26T12:00:00Z' }),
  ];
  const kindLabel = { accrual: 'Oylik hisoblandi', bonus: 'Bonus', fine: 'Jarima / ushlab qolish', advance: 'Avans', payout: 'Oylik to‘landi', opening: 'Boshlang‘ich qoldiq', correction: 'Tuzatish' };
  const methodLabel = { cash: 'Kassadan naqd', card: 'Karta', bank: 'Bank o‘tkazmasi', other: 'Boshqa' };
  const qa = window.payrollQA = { requests: [], terms, entries, months, role, lines: {} };

  const termText = row => {
    const parts = [];
    if (Number(row.monthly_amount)) parts.push(`oyiga ${group(row.monthly_amount)}`);
    if (Number(row.daily_rate)) parts.push(`kuniga ${group(row.daily_rate)}`);
    if (Number(row.percent)) parts.push(`${Number(row.percent)}% ${row.percent_base === 'profit' ? 'yalpi foydadan' : 'savdodan'}`);
    return parts.length ? `${parts.join(', ')} ${row.currency}` : 'Oylik to‘xtatilgan';
  };
  const lockedUntil = () => {
    const closed = Object.keys(months).filter(key => months[key] === 'closed').sort().at(-1);
    return closed ? lastDay(closed) : null;
  };
  const renderTerm = row => ({ ...row, text: termText(row), locked: Boolean(lockedUntil() && row.starts_on <= lockedUntil()) });
  const person = id => people.find(row => row.employee_id === Number(id));
  const termIn = (id, key) => terms.filter(row => row.employee_id === id && row.starts_on <= lastDay(key)).sort((a, b) => a.starts_on.localeCompare(b.starts_on)).at(-1);

  // One person's pay for an open month, from the term in force at the month's end.
  const line = (id, key) => {
    const current = termIn(id, key);
    const someone = person(id);
    if (!current || (someone.left_on && someone.left_on < `${key}-01`)) return null;
    const calendar = daysIn(key);
    const from = current.starts_on > `${key}-01` ? current.starts_on : `${key}-01`;
    const to = someone.left_on && someone.left_on < lastDay(key) ? someone.left_on : lastDay(key);
    const covered = Number(to.slice(8)) - Number(from.slice(8)) + 1;
    const counted = worked[id]?.[key] || 0;
    const days = typed[`${id}:${key}`] ?? counted;
    const monthly = Math.round(Number(current.monthly_amount) * covered / calendar);
    const daily = Number(current.daily_rate) * days;
    const base = Number(current.percent) ? (sales[id]?.[key] || 0) : 0;
    const percent = Math.round(base * Number(current.percent) / 100);
    return {
      currency: current.currency, calendar_days: calendar, covered_days: covered, worked_days: days, worked_days_counted: counted,
      worked_days_typed: typed[`${id}:${key}`] !== undefined, monthly_part: fixed(monthly), daily_part: fixed(daily),
      percent_base_amount: fixed(base), percent_part: fixed(percent), accrued: fixed(monthly + daily + percent),
      terms: [{ id: current.id, starts_on: current.starts_on, from, to, text: termText(current) }],
    };
  };
  const MONEY = ['opening', 'accrued', 'bonuses', 'fines', 'corrections', 'advances', 'payouts', 'paid', 'to_pay'];
  const sheet = (key, only) => {
    const closed = months[key] === 'closed';
    const rows = [];
    for (const someone of people.filter(row => !only || row.employee_id === only)) {
      const id = someone.employee_id;
      const mine = entries.filter(row => row.employee_id === id);
      const before = mine.filter(row => row.month < key), within = mine.filter(row => row.month === key);
      const sum = (list, kinds) => list.filter(row => !kinds || kinds.includes(row.kind)).reduce((total, row) => total + Number(row.amount), 0);
      const counted = closed ? null : line(id, key);
      const money = {
        opening: sum(before), accrued: sum(within, ['accrual']) + (counted ? Number(counted.accrued) : 0),
        bonuses: sum(within, ['bonus']), fines: -sum(within, ['fine']), corrections: sum(within, ['opening', 'correction']),
        advances: -sum(within, ['advance']), payouts: -sum(within, ['payout']),
      };
      money.paid = money.advances + money.payouts;
      money.to_pay = money.opening + money.accrued + money.bonuses - money.fines + money.corrections - money.paid;
      const shown = counted || within.length || money.opening;
      if (!shown) continue;
      // A closed month shows the line kept when it was closed.
      const shownLine = closed ? qa.lines[`${id}:${key}`] || null : counted;
      rows.push({ ...someone, currency: 'UZS', line: shownLine, ...Object.fromEntries(MONEY.map(name => [name, fixed(money[name])])) });
    }
    const totals = {};
    for (const row of rows) {
      const bucket = totals[row.currency] ||= Object.fromEntries(MONEY.map(name => [name, 0]));
      for (const name of MONEY) bucket[name] += Number(row[name]);
    }
    return {
      month: key, month_name: monthName(key), status: months[key], rows,
      closed_at: closedBy[key]?.at || null, closed_by: closedBy[key]?.by || null, can_close_from: lastDay(key),
      totals: Object.fromEntries(Object.entries(totals).map(([currency, bucket]) => [currency, Object.fromEntries(MONEY.map(name => [name, fixed(bucket[name])]))])),
    };
  };
  const monthList = () => Object.keys(months).sort().reverse().map(key => ({ month: key, month_name: monthName(key), status: months[key] }));
  const nextToClose = () => Object.keys(months).sort().find(key => months[key] === 'open') || null;
  const balances = id => {
    const total = entries.filter(row => row.employee_id === id).reduce((sum, row) => sum + Number(row.amount), 0);
    return total ? { UZS: fixed(total) } : {};
  };
  const renderEntry = row => ({
    ...row, month_name: monthName(row.month), employee_name: person(row.employee_id).name, kind_label: kindLabel[row.kind],
    method_label: methodLabel[row.method] || '',
  });
  const fullSheet = key => ({
    ...sheet(key), months: monthList(), next_to_close: nextToClose(), today: '2026-12-19',
    can_manage: owner, owner_side: owner, can_pay: payer, can_pay_cash: payer,
  });

  const previous = window.fetch;
  window.fetch = async (input, options = {}) => {
    const url = new URL(input, location.origin);
    const path = url.pathname, method = options.method || 'GET';
    if (!path.startsWith('/api/v1/payroll/')) return previous(input, options);
    const body = typeof options.body === 'string' ? JSON.parse(options.body) : null;
    qa.requests.push({ method, path, query: url.search, body });
    const json = (value, status = 200) => new Response(value === null ? null : JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
    const fail = (detail, status = 400) => json(typeof detail === 'string' ? { detail } : detail, status);
    const key = url.searchParams.get('month') || '2026-12';
    const staffOnly = !owner && !['accountant', 'payer'].includes(role);
    if (staffOnly && path !== '/api/v1/payroll/me/') return fail('Ruxsat yo‘q.', 403);
    const paying = /\/payments\/$/.test(path);
    if (method !== 'GET' && !(owner || (payer && paying))) return fail('Ruxsat yo‘q.', 403);
    let match;

    if (path === '/api/v1/payroll/sheet/' && method === 'GET') return json(fullSheet(key));
    if ((match = path.match(/^\/api\/v1\/payroll\/months\/(\d{4}-\d{2})\/close\/$/)) && method === 'POST') {
      const month = match[1];
      if (nextToClose() !== month) return fail(`Avval ${monthName(nextToClose())}ni yoping.`);
      for (const someone of people) {
        const counted = line(someone.employee_id, month);
        if (!counted || !Number(counted.accrued)) continue;
        qa.lines[`${someone.employee_id}:${month}`] = counted;
        entries.push(entry(someone.employee_id, month, 'accrual', counted.accrued, { occurred_at: '2026-12-19T05:00:00Z' }));
      }
      months[month] = 'closed';
      closedBy[month] = { by: 'Sessiya Sinov', at: '2026-12-19T05:00:00Z' };
      return json(sheet(month));
    }
    if (path === '/api/v1/payroll/employees/' && method === 'GET') {
      const today = '2026-12-19';
      const results = people.map(someone => {
        const mine = terms.filter(row => row.employee_id === someone.employee_id).sort((a, b) => a.starts_on.localeCompare(b.starts_on));
        const current = mine.filter(row => row.starts_on <= today).at(-1);
        const upcoming = mine.find(row => row.starts_on > today);
        return {
          ...someone, term: current ? renderTerm(current) : null, next_term: upcoming ? renderTerm(upcoming) : null,
          balances: balances(someone.employee_id),
        };
      }).filter(row => row.is_active || row.term || Object.keys(row.balances).length);
      results.sort((a, b) => Number(!a.is_active) - Number(!b.is_active) || a.name.localeCompare(b.name));
      return json({ results, owner_side: owner, can_manage: owner, locked_until: lockedUntil(), today });
    }
    if ((match = path.match(/^\/api\/v1\/payroll\/employees\/(\d+)\/$/)) && method === 'GET') {
      const someone = person(match[1]);
      const id = someone.employee_id;
      return json({
        ...someone, terms: terms.filter(row => row.employee_id === id).sort((a, b) => b.starts_on.localeCompare(a.starts_on)).map(renderTerm),
        entries: entries.filter(row => row.employee_id === id).sort((a, b) => b.month.localeCompare(a.month) || b.occurred_at.localeCompare(a.occurred_at)).map(renderEntry),
        balances: balances(id), locked_until: lockedUntil(),
      });
    }
    if ((match = path.match(/^\/api\/v1\/payroll\/employees\/(\d+)\/terms\/$/)) && method === 'POST') {
      const id = Number(match[1]);
      if (lockedUntil() && body.starts_on <= lockedUntil()) return fail({ starts_on: ['Bu sana yopilgan oyga tushadi.'] });
      const row = term(id, body.starts_on, {
        currency: body.currency, monthly_amount: fixed(body.monthly_amount), daily_rate: fixed(body.daily_rate),
        percent: fixed(body.percent), percent_base: body.percent_base, note: body.note || '',
      });
      const same = terms.findIndex(old => old.employee_id === id && old.starts_on === body.starts_on);
      if (same >= 0) terms.splice(same, 1, row); else terms.push(row);
      return json(renderTerm(row), 201);
    }
    if ((match = path.match(/^\/api\/v1\/payroll\/terms\/(\d+)\/$/)) && method === 'DELETE') {
      const index = terms.findIndex(row => row.id === Number(match[1]));
      terms.splice(index, 1);
      return json(null, 204);
    }
    if ((match = path.match(/^\/api\/v1\/payroll\/employees\/(\d+)\/days\/$/)) && method === 'POST') {
      if (body.days === null) delete typed[`${match[1]}:${body.month}`];
      else typed[`${match[1]}:${body.month}`] = body.days;
      return json(sheet(body.month));
    }
    if ((match = path.match(/^\/api\/v1\/payroll\/employees\/(\d+)\/(adjustments|payments|corrections)\/$/)) && method === 'POST') {
      const id = Number(match[1]);
      const repeat = entries.find(row => row.request_key && row.request_key === body.request_key);
      if (repeat) return json({ ...renderEntry(repeat), balances: balances(id) }, 201);
      if (['fine', 'opening', 'correction'].includes(body.kind) && (body.note || '').trim().length < 3) return fail({ note: ['Sababini yozing.'] });
      if (body.kind !== 'payout' && months[body.month] !== 'open') return fail({ month: ['Bu oy yopilgan.'] });
      const sign = ['fine', 'advance', 'payout'].includes(body.kind) ? -1 : 1;
      const row = entry(id, body.month, body.kind, sign * Number(body.amount), {
        currency: body.currency, method: body.method || '', note: body.note || '', from_till: body.method === 'cash',
        occurred_at: '2026-12-19T05:30:00Z', request_key: body.request_key,
      });
      entries.push(row);
      return json({ ...renderEntry(row), balances: balances(id) }, 201);
    }
    if (path === '/api/v1/payroll/entries/' && method === 'GET') {
      const kind = url.searchParams.get('kind');
      const employee = Number(url.searchParams.get('employee')) || null;
      const rows = entries
        .filter(row => !employee || row.employee_id === employee)
        .filter(row => !kind || (kind === 'paid' ? ['advance', 'payout'].includes(row.kind) : row.kind === kind))
        .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at) || b.id - a.id)
        .map(renderEntry);
      return json({ count: rows.length, next: null, previous: null, results: rows });
    }
    if (path === '/api/v1/payroll/me/' && method === 'GET') {
      if (owner) return json({ is_owner: true, terms: [], rows: [], entries: [], balances: {} });
      const id = 51;
      return json({
        is_owner: false, name: person(id).name, month: key, month_name: monthName(key), status: months[key],
        terms: terms.filter(row => row.employee_id === id).map(renderTerm), rows: sheet(key, id).rows,
        entries: entries.filter(row => row.employee_id === id).sort((a, b) => b.occurred_at.localeCompare(a.occurred_at)).map(renderEntry),
        balances: balances(id), months: monthList(),
      });
    }
    return fail(`Unexpected ${method} ${path}`, 404);
  };
}
