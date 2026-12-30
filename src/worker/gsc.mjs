/* The owner's read-only connection to Google Search Console, and the encrypted settings it is kept in.
   The owner taps "Connect Google Search" on the dashboard and allows access with the Google account that owns the Search Console
   property. The refresh token is kept encrypted in the settings table. It uses the same Google sign-in client as Continue with
   Google (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET). search-history.mjs uses it to save figures every day. */

const b64url = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

let ownerCache = { token: '', exp: 0 };

/* ---- the owner's own connection ---- */
async function aesKey(env) {
  const raw = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('gsc-refresh:' + env.GOOGLE_CLIENT_SECRET));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
/* Small secrets in the settings table, always encrypted. Also used for the Bing key (bing.mjs). */
export async function saveSecret(env, name, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aesKey(env), new TextEncoder().encode(value));
  await env.DB.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .bind(name, b64url(iv) + '.' + b64url(ct), Date.now()).run();
}
/* The text, null if there is none, or { invalid: true } if it can no longer be read. */
export async function readSecret(env, name) {
  if (!env.GOOGLE_CLIENT_SECRET) return null;
  let row = null;
  try { row = await env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(name).first(); } catch { return null; }
  if (!row) return null;
  try {
    const [iv, ct] = row.value.split('.').map((p) => Uint8Array.from(atob(p.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((p.length + 3) % 4)), (c) => c.charCodeAt(0)));
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await aesKey(env), ct));
  } catch { return { invalid: true }; }
}
export async function saveSearchToken(env, refresh, access, expiresIn) {
  await saveSecret(env, 'gsc_refresh', refresh);
  ownerCache = access ? { token: access, exp: Math.floor(Date.now() / 1000) + (expiresIn || 3600) } : { token: '', exp: 0 };
  /* Forget any earlier failure, so figures are fetched at the next run. */
  await env.DB.prepare("UPDATE gsc_status SET error = NULL WHERE site LIKE 'sc-domain:%'").run();
}
export async function forgetSearchToken(env) {
  const refresh = await ownerRefresh(env);
  await env.DB.prepare("DELETE FROM settings WHERE key = 'gsc_refresh'").run();
  ownerCache = { token: '', exp: 0 };
  if (refresh) { try { await fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(refresh), { method: 'POST' }); } catch { /* best effort */ } }
}
async function ownerRefresh(env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return null;
  return readSecret(env, 'gsc_refresh');
}
async function ownerAccess(env, refresh) {
  const now = Math.floor(Date.now() / 1000);
  if (ownerCache.token && ownerCache.exp - 120 > now) return ownerCache.token;
  const res = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET }) });
  if (!res.ok) throw Object.assign(new Error('token'), { kind: 'token', status: res.status });
  const j = await res.json();
  ownerCache = { token: j.access_token, exp: now + (j.expires_in || 3600) };
  return ownerCache.token;
}
/* A Google access token from the owner's connection, or null if there is none (used by search-history.mjs). */
export async function searchToken(env) {
  const refresh = await ownerRefresh(env);
  if (refresh && refresh.invalid) throw Object.assign(new Error('token'), { kind: 'token' });
  return refresh ? ownerAccess(env, refresh) : null;
}
