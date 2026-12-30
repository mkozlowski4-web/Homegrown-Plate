/* Paid member figures for the owner dashboard (GET /api/admin/members).
   Joining, leaving and payment dates are read from Stripe each time, so nothing extra is stored about members.
   The owner's own account is left out of every figure. */
import { stripe, isMember } from './billing.mjs';
import { dayOf } from './analytics.mjs';
import { periods, sumUp, byOf } from './periods.mjs';

const LIVE = new Set(['active', 'trialing', 'past_due']);
const NEVER_STARTED = new Set(['incomplete', 'incomplete_expired']); /* checkout not finished: never a member */
const ms = (s) => (s ? s * 1000 : null);
const idOf = (x) => (typeof x === 'string' ? x : x?.id || null);

/* Stripe lists come 100 at a time. */
async function listAll(env, path, params, maxPages = 20) {
  const out = []; let after;
  for (let i = 0; i < maxPages; i++) {
    const q = new URLSearchParams({ ...params, limit: '100', ...(after ? { starting_after: after } : {}) });
    const page = await stripe(env, 'GET', `${path}?${q}`);
    out.push(...(page.data || []));
    if (!page.has_more || !page.data?.length) return out;
    after = page.data[page.data.length - 1].id;
  }
  return out;
}

const statusOf = (s) => {
  if (!LIVE.has(s.status)) return 'left';
  if (s.status === 'past_due') return 'late';
  if (s.cancel_at_period_end || s.cancel_at) return 'ending';
  return s.status === 'trialing' ? 'code' : 'renewing';
};

/* Free and member accounts (GET /api/admin/accounts). The owner's own account is left out. */
export async function accountStats(env, byRaw, now = Date.now()) {
  const users = (await env.DB.prepare('SELECT email, created_at, plan, paid_until, gift_until, stripe_sub, news_at, google_sub IS NOT NULL AS google FROM users WHERE is_admin = 0').all()).results || [];
  const by = byOf(byRaw), firstAt = users.length ? Math.min(...users.map((u) => u.created_at)) : now;
  const p = periods(by, dayOf(now), by === 'day' ? null : dayOf(firstAt));
  const rows = sumUp(p, users.map((u) => ({ day: dayOf(u.created_at), added: 1 })), ['added']);
  let total = users.filter((u) => p.keyOf(dayOf(u.created_at)) < p.keys[0]).length;
  for (const r of rows) { total += r.added; r.total = total; }
  const members = users.filter((u) => isMember(u, now)).length;
  return {
    by, today: dayOf(now), from: p.from, total: users.length, members, free: users.length - members, google: users.filter((u) => u.google).length, periods: rows,
    news: users.filter((u) => u.news_at).sort((a, b) => b.news_at - a.news_at).map((u) => ({ email: u.email, since: u.news_at })),
  };
}

export async function memberStats(env, byRaw, now = Date.now()) {
  const by = byOf(byRaw), today = dayOf(now);
  const [usersRes, lookedRes] = await Promise.all([
    env.DB.prepare("SELECT email, is_admin, plan, paid_until, gift_until, stripe_customer, stripe_sub FROM users WHERE stripe_customer IS NOT NULL OR plan = 'comp' OR gift_until > ?").bind(now).all(),
    env.DB.prepare("SELECT day, COUNT(DISTINCT vid) AS looked FROM hits WHERE kind = 'view' AND path = '/membership/' GROUP BY day").all(),
  ]);
  const users = usersRes.results || [];
  const others = users.filter((u) => !u.is_admin);
  const paidNow = (u) => !!u.stripe_sub && isMember({ paid_until: u.paid_until }, now);
  const looked = lookedRes.results || [];
  const base = { by, today, free: others.filter((u) => !paidNow(u) && isMember(u, now)).length };
  /* If Stripe cannot be read, the number of members is still known from the site's own records. */
  const fallback = (reason) => ({ ...base, stripe: false, reason, members: others.filter(paidNow).length });
  if (!env.STRIPE_SECRET_KEY || !env.STRIPE_PRICE) return fallback('off');

  let subs, charges;
  try {
    [subs, charges] = await Promise.all([
      listAll(env, 'subscriptions', { price: env.STRIPE_PRICE, status: 'all' }),
      listAll(env, 'charges', {}),
    ]);
  } catch (e) { console.error('member stats', e && e.message); return fallback('error'); }

  const byCustomer = new Map(users.filter((u) => u.stripe_customer).map((u) => [u.stripe_customer, u]));
  const list = subs.filter((s) => !NEVER_STARTED.has(s.status) && !byCustomer.get(idOf(s.customer))?.is_admin).map((s) => {
    const u = byCustomer.get(idOf(s.customer)), item = s.items?.data?.[0];
    const status = statusOf(s);
    return {
      email: u ? u.email : null, /* null: the account has been deleted */
      status, joined: ms(s.start_date || s.created),
      until: status === 'left' ? ms(s.ended_at || s.canceled_at) : ms(s.cancel_at || s.current_period_end || item?.current_period_end),
      yearly: (item?.price?.unit_amount || 0) * (item?.quantity || 1),
    };
  }).sort((a, b) => b.joined - a.joined);

  /* Only payments from members: the Stripe account may be used for other things too. */
  const customers = new Set(subs.map((s) => idOf(s.customer)).filter((c) => !byCustomer.get(c)?.is_admin));
  const paid = charges.filter((c) => c.paid && c.status === 'succeeded' && customers.has(idOf(c.customer)));
  const net = (rows) => rows.reduce((a, c) => a + c.amount - (c.amount_refunded || 0), 0);

  const live = list.filter((m) => m.status !== 'left');
  const first = [...looked.map((r) => r.day), ...list.map((m) => dayOf(m.joined))].sort()[0] || today;
  const p = periods(by, today, by === 'day' ? null : first);
  const gone = list.filter((m) => m.status === 'left' && m.until);
  const rows = sumUp(p, [
    ...looked, ...list.map((m) => ({ day: dayOf(m.joined), joined: 1 })), ...gone.map((m) => ({ day: dayOf(m.until), left: 1 })),
    ...paid.map((c) => ({ day: dayOf(c.created * 1000), taken: c.amount - (c.amount_refunded || 0) })),
  ], ['joined', 'left', 'taken', 'looked']);
  /* Members at the end of each period */
  for (const r of rows) r.members = list.filter((m) => p.keyOf(dayOf(m.joined)) <= r.key).length - gone.filter((m) => p.keyOf(dayOf(m.until)) <= r.key).length;
  return {
    ...base, stripe: true, members: live.length,
    renewing: live.filter((m) => m.status === 'renewing' || m.status === 'code').length,
    ending: live.filter((m) => m.status === 'ending').length,
    late: live.filter((m) => m.status === 'late').length,
    taken: net(paid),
    expected: live.filter((m) => m.status === 'renewing' || m.status === 'code').reduce((a, m) => a + m.yearly, 0),
    from: p.from, periods: rows, list: list.slice(0, 200).map(({ yearly, ...m }) => m),
  };
}
