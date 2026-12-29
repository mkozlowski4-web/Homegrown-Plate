/* Saves Google Search Console figures to D1 every day, for the weekly reports (this replaced Windsor.ai).
   Runs from the cron trigger in wrangler.jsonc, using the owner's read-only connection made on the dashboard (gsc.mjs).
   Each run does one small piece of work for one site: the last few days once a day, then Bing's figures (bing.mjs) if a Bing key has been added,
   and otherwise one older week until the start is reached.
   Google's answer goes into D1 as it is and SQLite unpacks it, which keeps the Worker's own work tiny. */
import { searchToken } from './gsc.mjs';
import { dayOf } from './analytics.mjs';
import { saveBing } from './bing.mjs';

const API = 'https://www.googleapis.com/webmasters/v3/sites/';
/* Both sites belong to the owner's Google account. start: nothing older is worth asking for. */
export const SITES = [
  { site: 'sc-domain:homegrownplate.co.uk', start: '2026-10-26' },
  { site: 'sc-domain:pubtally.co.uk', start: '2026-10-26' },
];
const DAY = 86400000, HOUR = 3600000;
const SETTLE_DAYS = 6;       /* figures change for a few days before Google settles them, so recent days are saved again */
const MAX_TEXT = 1900000;    /* D1 takes values up to 2 MB */
/* Cloudflare's free plan allows 100,000 written rows a day across ALL of the owner's databases, and everything stops if it is passed.
   So this stops for the day once it has written this many. Unchanged rows are not written again. */
const DAILY_WRITES = 25000;
const UK = [{ filters: [{ dimension: 'country', operator: 'equals', expression: 'gbr' }] }];
const DAILY = [['total', []], ['total-gb', [], UK], ['device', ['device']], ['country', ['country']], ['page', ['page']], ['page-gb', ['page'], UK]];
/* Searches are saved by week (Monday to Sunday, day = the Monday) and only if seen at least twice: there are thousands of one-offs. */
const WEEKLY = [['query', ['query']], ['query-gb', ['query'], UK]];
const shift = (day, n) => dayOf(Date.parse(day + 'T12:00:00Z') + n * DAY);
const mondayOf = (day) => shift(day, -((new Date(day + 'T12:00:00Z').getUTCDay() + 6) % 7));

async function writtenToday(env, now) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'search_writes'").first();
  const [day, n] = String(row?.value || '').split(':');
  return day === new Date(now).toISOString().slice(0, 10) ? Number(n) || 0 : 0;
}
/* Runs a write and adds the rows it wrote to today's count. */
export async function countedWrite(env, now, statement) {
  const meta = (await statement.run()).meta || {};
  const n = meta.rows_written ?? meta.changes ?? 0;
  if (n) await env.DB.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('search_writes', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .bind(new Date(now).toISOString().slice(0, 10) + ':' + ((await writtenToday(env, now)) + n), now).run();
}
export const UPSERT = `ON CONFLICT(site, kind, day, name) DO UPDATE SET clicks = excluded.clicks, impressions = excluded.impressions, position = excluded.position
  WHERE clicks <> excluded.clicks OR impressions <> excluded.impressions OR position <> excluded.position`;

async function ask(token, site, body) {
  for (let rowLimit = 10000; ; rowLimit = Math.floor(rowLimit / 2)) {
    const res = await fetch(API + encodeURIComponent(site) + '/searchAnalytics/query', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, rowLimit }) });
    if (!res.ok) throw Object.assign(new Error('Google answered ' + res.status), { status: res.status });
    const text = await res.text();
    if (text.length < MAX_TEXT || rowLimit < 1000) return text;
  }
}
const figures = "json_extract(value, '$.clicks'), json_extract(value, '$.impressions'), ROUND(json_extract(value, '$.position'), 2)";
async function saveDays(env, now, token, site, startDate, endDate) {
  for (const [kind, dims, filter] of DAILY) {
    const text = await ask(token, site, { startDate, endDate, dimensions: ['date', ...dims], ...(filter ? { dimensionFilterGroups: filter } : {}) });
    await countedWrite(env, now, env.DB.prepare(`INSERT INTO gsc_days (site, kind, day, name, clicks, impressions, position)
      SELECT ?1, ?2, json_extract(value, '$.keys[0]'), COALESCE(json_extract(value, '$.keys[1]'), ''), ${figures}
      FROM json_each(?3, '$.rows') WHERE json_extract(value, '$.impressions') > 0 ${UPSERT}`).bind(site, kind, text));
  }
}
async function saveWeek(env, now, token, site, monday) {
  for (const [kind, dimensions, filter] of WEEKLY) {
    const text = await ask(token, site, { startDate: monday, endDate: shift(monday, 6), dimensions, ...(filter ? { dimensionFilterGroups: filter } : {}) });
    await countedWrite(env, now, env.DB.prepare(`INSERT INTO gsc_days (site, kind, day, name, clicks, impressions, position)
      SELECT ?1, ?2, ?4, json_extract(value, '$.keys[0]'), ${figures}
      FROM json_each(?3, '$.rows') WHERE json_extract(value, '$.impressions') > 1 OR json_extract(value, '$.clicks') > 0 ${UPSERT}`).bind(site, kind, text, monday));
  }
}

async function sitemapsOf(token, site) {
  try {
    const res = await fetch(API + encodeURIComponent(site) + '/sitemaps', { headers: { Authorization: 'Bearer ' + token } });
    return res.ok ? (await res.text()).slice(0, 20000) : null;
  } catch { return null; }
}

export async function saveSearchHistory(env, now = Date.now()) {
  if (await writtenToday(env, now) >= DAILY_WRITES) return null;
  const rows = (await env.DB.prepare('SELECT site, saved_at, back_to, tried_at, error FROM gsc_status').all()).results || [];
  const state = new Map(rows.map((r) => [r.site, r]));
  const jobs = SITES.map((s) => {
    const r = state.get(s.site) || {};
    if (r.error && r.tried_at > now - 2 * HOUR) return null; /* leave a failing site alone for a while */
    if (!r.saved_at || r.saved_at < now - 20 * HOUR) return { ...s, r, recent: true };
    return r.back_to > s.start ? { ...s, r, recent: false } : null;
  }).filter(Boolean);
  /* Recent days first, then whichever site has the most older weeks left, so both fill in together. */
  const job = jobs.find((j) => j.recent) || jobs.sort((a, b) => (a.r.back_to < b.r.back_to ? 1 : -1))[0];
  /* Bing's daily figures come before Google's older weeks. */
  if (!job || !job.recent) { const bing = await saveBing(env, now); if (bing) return bing; }
  if (!job) return null;
  const { site, r } = job;
  try {
    const token = await searchToken(env);
    if (!token) throw new Error('Google Search is not connected on the dashboard');
    if (job.recent) {
      /* First time: from the Monday of last week. After that: the last few days, or since it last worked. */
      const first = shift(mondayOf(dayOf(now)), -7);
      const from = r.back_to ? shift(dayOf(Math.min(now, r.saved_at || now)), -SETTLE_DAYS) : first;
      await saveDays(env, now, token, site, from, dayOf(now - DAY));
      for (let m = mondayOf(from); m <= dayOf(now - DAY); m = shift(m, 7)) await saveWeek(env, now, token, site, m);
      await env.DB.prepare(`INSERT INTO gsc_status (site, saved_at, back_to, tried_at, error, sitemaps) VALUES (?1, ?2, ?3, ?2, NULL, ?4)
        ON CONFLICT(site) DO UPDATE SET saved_at = ?2, tried_at = ?2, error = NULL, back_to = COALESCE(back_to, ?3), sitemaps = COALESCE(?4, sitemaps)`).bind(site, now, first, await sitemapsOf(token, site)).run();
    } else {
      const monday = shift(r.back_to, -7);
      await saveDays(env, now, token, site, monday, shift(monday, 6));
      await saveWeek(env, now, token, site, monday);
      await env.DB.prepare('UPDATE gsc_status SET back_to = ?, tried_at = ?, error = NULL WHERE site = ?').bind(monday, now, site).run();
    }
    return { site, recent: job.recent };
  } catch (e) {
    const why = e.kind === 'token' ? 'Google Search needs connecting again on the dashboard'
      : e.status === 403 || e.status === 404 ? 'the connected Google account cannot see this site in Search Console' : String((e && e.message) || 'failed').slice(0, 200);
    console.error('search history', site, why);
    await env.DB.prepare('INSERT INTO gsc_status (site, tried_at, error) VALUES (?1, ?2, ?3) ON CONFLICT(site) DO UPDATE SET tried_at = ?2, error = ?3').bind(site, now, why).run();
    return { site, error: why };
  }
}
