/* Saves Google Search Console figures to D1 every day, for the weekly reports (this replaced Windsor.ai).
   Runs from the cron trigger in wrangler.jsonc, using the owner's read-only connection made on the dashboard (gsc.mjs).
   Each run does one small piece of work for one site: the last few days once a day, otherwise one older week until the start is reached,
   and then Bing's figures (bing.mjs) if a Bing key has been added.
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
const RECENT_DAYS = 9;       /* figures change for a few days before Google settles them, so recent days are saved again */
const MAX_TEXT = 1900000;    /* D1 takes values up to 2 MB */
const UK = [{ filters: [{ dimension: 'country', operator: 'equals', expression: 'gbr' }] }];
const KINDS = [
  ['total', []], ['total-gb', [], UK], ['device', ['device']], ['country', ['country']],
  ['query', ['query']], ['query-gb', ['query'], UK], ['page', ['page']], ['page-gb', ['page'], UK],
];
const shift = (day, n) => dayOf(Date.parse(day + 'T12:00:00Z') + n * DAY);

async function ask(token, site, body) {
  for (let rowLimit = 10000; ; rowLimit = Math.floor(rowLimit / 2)) {
    const res = await fetch(API + encodeURIComponent(site) + '/searchAnalytics/query', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, rowLimit }) });
    if (!res.ok) throw Object.assign(new Error('Google answered ' + res.status), { status: res.status });
    const text = await res.text();
    if (text.length < MAX_TEXT || rowLimit < 1000) return text;
  }
}

async function savePeriod(env, token, site, startDate, endDate) {
  for (const [kind, dims, filter] of KINDS) {
    const text = await ask(token, site, { startDate, endDate, dimensions: ['date', ...dims], ...(filter ? { dimensionFilterGroups: filter } : {}) });
    await env.DB.prepare(`INSERT OR REPLACE INTO gsc_days (site, kind, day, name, clicks, impressions, position)
      SELECT ?1, ?2, json_extract(value, '$.keys[0]'), COALESCE(json_extract(value, '$.keys[1]'), ''), json_extract(value, '$.clicks'), json_extract(value, '$.impressions'), ROUND(json_extract(value, '$.position'), 2)
      FROM json_each(?3, '$.rows') WHERE json_extract(value, '$.impressions') > 0`).bind(site, kind, text).run();
  }
}

async function sitemapsOf(token, site) {
  try {
    const res = await fetch(API + encodeURIComponent(site) + '/sitemaps', { headers: { Authorization: 'Bearer ' + token } });
    return res.ok ? (await res.text()).slice(0, 20000) : null;
  } catch { return null; }
}

export async function saveSearchHistory(env, now = Date.now()) {
  const rows = (await env.DB.prepare('SELECT site, saved_at, back_to, tried_at, error FROM gsc_status').all()).results || [];
  const state = new Map(rows.map((r) => [r.site, r]));
  const jobs = SITES.map((s) => {
    const r = state.get(s.site) || {};
    if (r.error && r.tried_at > now - 2 * HOUR) return null; /* leave a failing site alone for a while */
    if (!r.saved_at || r.saved_at < now - 20 * HOUR) return { ...s, r, recent: true };
    return r.back_to > s.start ? { ...s, r, recent: false } : null;
  }).filter(Boolean);
  const job = jobs.find((j) => j.recent) || jobs[0];
  if (!job) return saveBing(env, now);
  const { site, r } = job;
  try {
    const token = await searchToken(env);
    if (!token) throw new Error('Google Search is not connected on the dashboard');
    if (job.recent) {
      const from = dayOf(now - RECENT_DAYS * DAY);
      await savePeriod(env, token, site, from, dayOf(now - DAY));
      await env.DB.prepare(`INSERT INTO gsc_status (site, saved_at, back_to, tried_at, error, sitemaps) VALUES (?1, ?2, ?3, ?2, NULL, ?4)
        ON CONFLICT(site) DO UPDATE SET saved_at = ?2, tried_at = ?2, error = NULL, back_to = COALESCE(back_to, ?3), sitemaps = COALESCE(?4, sitemaps)`).bind(site, now, from, await sitemapsOf(token, site)).run();
    } else {
      const to = shift(r.back_to, -1), from = shift(r.back_to, -7);
      await savePeriod(env, token, site, from, to);
      await env.DB.prepare('UPDATE gsc_status SET back_to = ?, tried_at = ?, error = NULL WHERE site = ?').bind(from, now, site).run();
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
