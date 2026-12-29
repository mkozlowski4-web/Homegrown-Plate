/* Bing Webmaster Tools figures, saved to D1 once a day next to Google's (tables gsc_days and gsc_status, site 'bing:<domain>').
   Uses the owner's Bing API key, pasted once on the dashboard and kept encrypted in the settings table. Read only: nothing is ever sent to Bing except questions.
   Bing gives daily totals, and searches and pages by week. Its totals have no position (saved as 0). */
import { readSecret, saveSecret } from './gsc.mjs';
import { countedWrite, UPSERT } from './search-history.mjs';

const API = 'https://ssl.bing.com/webmaster/api.svc/json/';
const HOUR = 3600000, NAME = 'bing_key';
export const BING_SITES = ['homegrownplate.co.uk', 'pubtally.co.uk'];

async function ask(key, method, siteUrl) {
  const q = new URLSearchParams({ apikey: key, ...(siteUrl ? { siteUrl } : {}) });
  let res;
  /* The key is in the address, so never let the address into an error or a log. */
  try { res = await fetch(API + method + '?' + q); } catch { throw new Error('Bing did not answer'); }
  if (!res.ok) throw Object.assign(new Error('Bing answered ' + res.status), { refused: res.status === 400 || res.status === 401 || res.status === 403 });
  return res.text();
}
/* { 'homegrownplate.co.uk': 'https://homegrownplate.co.uk/' }: the address Bing knows each of our sites by */
async function sitesFor(key) {
  const out = {};
  for (const s of JSON.parse(await ask(key, 'GetUserSites')).d || []) {
    const host = String(s.Url || '').replace(/^[a-z]+:\/\//i, '').replace(/^www\./, '').replace(/[/:].*$/, '').toLowerCase();
    if (BING_SITES.includes(host) && s.IsVerified !== false && !out[host]) out[host] = s.Url;
  }
  return out;
}

/* Dashboard: save the key once Bing has accepted it. */
export async function connectBing(env, raw) {
  const key = String(raw || '').trim();
  if (!/^[A-Za-z0-9]{20,64}$/.test(key)) return { status: 400, error: 'That does not look like a Bing API key. It is a long run of letters and numbers.' };
  if (!env.GOOGLE_CLIENT_SECRET) return { status: 503, error: 'The site cannot store the key safely yet.' };
  let sites;
  try { sites = await sitesFor(key); } catch (e) { return { status: e.refused ? 400 : 502, error: e.refused ? 'Bing did not accept that key. Please copy it again.' : 'Bing did not answer just now. Please try again in a few minutes.' }; }
  if (!Object.keys(sites).length) return { status: 400, error: 'Bing accepted the key, but that Bing account does not have your websites in it.' };
  await saveSecret(env, NAME, key);
  await env.DB.prepare("DELETE FROM gsc_status WHERE site LIKE 'bing:%'").run();
  return { body: { ok: true, sites: Object.keys(sites) } };
}
export async function forgetBing(env) {
  await env.DB.batch([env.DB.prepare('DELETE FROM settings WHERE key = ?').bind(NAME), env.DB.prepare("DELETE FROM gsc_status WHERE site LIKE 'bing:%'")]);
}
export async function bingStatus(env) {
  const row = await env.DB.prepare('SELECT updated_at FROM settings WHERE key = ?').bind(NAME).first();
  const sites = (await env.DB.prepare("SELECT site, saved_at AS savedAt, error FROM gsc_status WHERE site LIKE 'bing:%' ORDER BY site").all()).results || [];
  for (const s of sites) {
    Object.assign(s, await env.DB.prepare("SELECT COALESCE(SUM(clicks), 0) AS clicks, COALESCE(SUM(impressions), 0) AS impressions FROM gsc_days WHERE site = ? AND kind = 'total' AND day >= date('now', '-28 days')").bind(s.site).first());
    s.site = s.site.slice(5);
  }
  return { connected: !!row, sites };
}

const insert = (nameField, positionField) => `INSERT INTO gsc_days (site, kind, day, name, clicks, impressions, position)
  SELECT ?1, ?2, date(CAST(substr(json_extract(value, '$.Date'), 7, 13) AS INTEGER) / 1000, 'unixepoch'), ${nameField ? "COALESCE(json_extract(value, '$." + nameField + "'), '')" : "''"},
    json_extract(value, '$.Clicks'), json_extract(value, '$.Impressions'), ${positionField ? "MAX(COALESCE(json_extract(value, '$." + positionField + "'), 0), 0)" : '0'}
  FROM json_each(?3, '$.d') WHERE json_extract(value, '$.Impressions') > 0 ${UPSERT}`;

/* One site per run, once a day. Returns null when there is nothing to do. */
export async function saveBing(env, now = Date.now()) {
  const key = await readSecret(env, NAME);
  if (!key) return null;
  const rows = (await env.DB.prepare("SELECT site, saved_at, tried_at, error FROM gsc_status WHERE site LIKE 'bing:%'").all()).results || [];
  const domain = BING_SITES.find((d) => {
    const r = rows.find((x) => x.site === 'bing:' + d);
    return !r || (r.error ? r.tried_at < now - 6 * HOUR : r.saved_at < now - 20 * HOUR);
  });
  if (!domain) return null;
  const site = 'bing:' + domain;
  try {
    if (key.invalid) throw new Error('the Bing key needs adding again on the dashboard');
    const url = (await sitesFor(key))[domain];
    if (!url) throw new Error('this site is not in the Bing Webmaster Tools account');
    for (const [kind, method, name, pos] of [['total', 'GetRankAndTrafficStats'], ['query', 'GetQueryStats', 'Query', 'AvgImpressionPosition'], ['page', 'GetPageStats', 'Query', 'AvgImpressionPosition']]) {
      await countedWrite(env, now, env.DB.prepare(insert(name, pos)).bind(site, kind, await ask(key, method, url)));
    }
    /* Newest crawl figures (pages in Bing's index, crawl errors and so on) */
    let crawl = '{"d":[]}'; try { crawl = await ask(key, 'GetCrawlStats', url); } catch { /* optional */ }
    await env.DB.prepare(`INSERT INTO gsc_status (site, saved_at, tried_at, error, sitemaps) VALUES (?1, ?2, ?2, NULL, (SELECT value FROM json_each(?3, '$.d') ORDER BY json_extract(value, '$.Date') DESC LIMIT 1))
      ON CONFLICT(site) DO UPDATE SET saved_at = ?2, tried_at = ?2, error = NULL, sitemaps = COALESCE(excluded.sitemaps, sitemaps)`).bind(site, now, crawl).run();
    return { site };
  } catch (e) {
    const why = e.refused ? 'Bing refused the key: add it again on the dashboard' : String((e && e.message) || 'failed').slice(0, 200);
    console.error('bing figures', site, why);
    await env.DB.prepare('INSERT INTO gsc_status (site, tried_at, error) VALUES (?1, ?2, ?3) ON CONFLICT(site) DO UPDATE SET tried_at = ?2, error = ?3').bind(site, now, why).run();
    return { site, error: why };
  }
}
