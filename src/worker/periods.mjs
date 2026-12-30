/* Groups the dashboard's figures by day, week (starting Monday), month or year. Days are YYYY-MM-DD in UK time. */
import { dayOf } from './analytics.mjs';

const HOW_MANY = { day: 30, week: 12, month: 12, year: 5 };
const shift = (day, n) => new Date(Date.parse(day + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
export const mondayOf = (day) => shift(day, -((new Date(day + 'T12:00:00Z').getUTCDay() + 6) % 7));
export const byOf = (raw) => (Object.hasOwn(HOW_MANY, raw || '') ? raw : 'day');

/* The periods up to `last` (a day), oldest first, none before the period holding `first`.
   keyOf(day) says which one a day belongs to; keys sort in date order. */
export function periods(by, last = dayOf(), first = null) {
  const keyOf = { day: (d) => d, week: mondayOf, month: (d) => d.slice(0, 7), year: (d) => d.slice(0, 4) }[by];
  const startOf = { day: (k) => k, week: (k) => k, month: (k) => k + '-01', year: (k) => k + '-01-01' }[by];
  const keys = [keyOf(last)];
  while (keys.length < HOW_MANY[by]) {
    const before = keyOf(shift(startOf(keys[0]), -1));
    if (first && before < keyOf(first)) break;
    keys.unshift(before);
  }
  return { by, keys, keyOf, from: startOf(keys[0]) };
}
/* Adds up daily rows into periods: sumUp(p, rows, ['views']) gives [{ key, views }], with 0 where there is nothing. */
export function sumUp(p, rows, fields) {
  const out = new Map(p.keys.map((key) => [key, Object.fromEntries([['key', key], ...fields.map((f) => [f, 0])])]));
  for (const r of rows) { const o = out.get(p.keyOf(r.day)); if (o) for (const f of fields) o[f] += r[f] || 0; }
  return [...out.values()];
}
