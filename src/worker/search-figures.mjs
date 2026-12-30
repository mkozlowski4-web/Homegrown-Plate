/* Google and Bing figures for the owner dashboard (GET /api/admin/search), read from what search-history.mjs and bing.mjs save each day. */
import { periods, sumUp, mondayOf, byOf } from './periods.mjs';
import { SITES } from './search-history.mjs';
import { dayOf } from './analytics.mjs';

const GOOGLE = 'sc-domain:homegrownplate.co.uk', BING = 'bing:homegrownplate.co.uk';
const round1 = (n) => Math.round(n * 10) / 10;

async function figures(env, site, by) {
  const all = async (sql, ...args) => (await env.DB.prepare(sql).bind(...args).all()).results || [];
  const [edge] = await all("SELECT MIN(day) AS first, MAX(day) AS last FROM gsc_days WHERE site = ? AND kind = 'total'", site);
  if (!edge || !edge.last) return { periods: [], totals: null, queries: [], pages: [] };
  /* Figures run a few days behind, so the last period shown is the last one with any. */
  const p = periods(by, edge.last, by === 'day' ? null : edge.first), google = site === GOOGLE;
  const top = (kind, from) => all(`SELECT name, SUM(clicks) AS clicks, SUM(impressions) AS impressions, ROUND(SUM(position * impressions) / NULLIF(SUM(CASE WHEN position > 0 THEN impressions END), 0), 1) AS position
    FROM gsc_days WHERE site = ? AND kind = ? AND day >= ? GROUP BY name ORDER BY clicks DESC, impressions DESC LIMIT 15`, site, kind, from);
  const [daily, spots, queries, pages] = await Promise.all([
    all("SELECT day, clicks, impressions FROM gsc_days WHERE site = ? AND kind = 'total' AND day >= ?", site, p.from),
    /* Bing's totals have no position, so it is worked out from its pages, which come once a week. */
    all('SELECT day, SUM(position * impressions) AS weighted, SUM(impressions) AS seen FROM gsc_days WHERE site = ? AND kind = ? AND day >= ? AND position > 0 GROUP BY day', site, google ? 'total' : 'page', p.from),
    top('query', google ? mondayOf(p.from) : p.from), top('page', p.from),
  ]);
  const where = sumUp(p, spots, ['weighted', 'seen']);
  const list = sumUp(p, daily, ['clicks', 'impressions']).map((r, i) => ({ ...r, position: where[i].seen ? round1(where[i].weighted / where[i].seen) : null }));
  const sum = (rows, f) => rows.reduce((a, r) => a + r[f], 0);
  const clicks = sum(list, 'clicks'), impressions = sum(list, 'impressions'), seen = sum(where, 'seen');
  return {
    from: p.from < edge.first ? edge.first : p.from, to: edge.last, periods: list, queries,
    pages: pages.map((r) => ({ ...r, name: r.name.replace(/^https?:\/\/[^/]+/, '') || '/' })),
    totals: { clicks, impressions, rate: impressions ? round1(100 * clicks / impressions) : 0, position: seen ? round1(sum(where, 'weighted') / seen) : null },
  };
}

export async function searchFigures(env, byRaw) {
  const by = byOf(byRaw);
  const keys = new Set(((await env.DB.prepare("SELECT key FROM settings WHERE key IN ('gsc_refresh', 'bing_key')").all()).results || []).map((r) => r.key));
  const status = new Map(((await env.DB.prepare('SELECT site, saved_at, back_to, error FROM gsc_status WHERE site IN (?, ?)').bind(GOOGLE, BING).all()).results || []).map((r) => [r.site, r]));
  const one = async (site, key) => {
    const s = status.get(site) || {};
    return { connected: keys.has(key), savedAt: s.saved_at || null, error: s.error || null, ...(await figures(env, site, by)) };
  };
  const [google, bing] = await Promise.all([one(GOOGLE, 'gsc_refresh'), one(BING, 'bing_key')]);
  google.canConnect = !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
  const start = SITES.find((s) => s.site === GOOGLE).start, back = status.get(GOOGLE)?.back_to;
  google.filling = !!back && back > start;
  return { by, today: dayOf(), google, bing };
}
