import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const pages = new URL('../src/pages/', import.meta.url);
const ACTION_HEADINGS = new Set(['Amallar', 'Amal', 'Qaror & Faktura']);

function tablesOf(source) {
  const tables = [];
  for (const match of source.matchAll(/<table\b[^>]*>/g)) {
    const head = source.slice(match.index, source.indexOf('</thead>', match.index));
    const headings = [...head.matchAll(/<th\b[^>]*>([^<{]*)<\/th>/g)].map(found => found[1].trim());
    tables.push({ tag: match[0], last: headings.at(-1) });
  }
  return tables;
}

test('every table that ends with an actions column keeps that column in view', () => {
  const pinned = [];
  for (const name of readdirSync(pages).filter(file => file.endsWith('.jsx'))) {
    for (const table of tablesOf(readFileSync(new URL(name, pages), 'utf8'))) {
      if (!ACTION_HEADINGS.has(table.last)) continue;
      assert.match(table.tag, /className="(?:[^"]* )?table-actions"/, `${name}: the table ending with "${table.last}" must carry table-actions`);
      pinned.push(name);
    }
  }
  // Sales, debts, the two admin shop lists, accounts, stock, staff, shifts, B2B and seller reviews.
  assert.equal(pinned.length, 12);
});

test('a table without an actions column is not pinned', () => {
  for (const name of readdirSync(pages).filter(file => file.endsWith('.jsx'))) {
    for (const table of tablesOf(readFileSync(new URL(name, pages), 'utf8'))) {
      if (ACTION_HEADINGS.has(table.last)) continue;
      assert.doesNotMatch(table.tag, /table-actions/, `${name}: "${table.last}" is not an actions column`);
    }
  }
});
