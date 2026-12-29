/* Paid member figures for the owner dashboard (GET /api/admin/members).
   Joining, leaving and payment dates are read from Stripe each time, so nothing extra is stored about members.
   The owner's own account is left out of every figure. */
import { stripe, isMember } from './billing.mjs';
import { dayOf } from './analytics.mjs';

const DAY = 86400000;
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

export async function memberStats(env, daysRaw, now = Date.now()) {
  const days = [1, 7, 30, 90, 365].includes(Number(daysRaw)) ? Number(daysRaw) : 30;
  const from = dayOf(now - (days - 1) * DAY);
  const [usersRes, looked] = await Promise.all([
    env.DB.prepare("SELECT email, is_admin, plan, paid_until, gift_until, stripe_customer, stripe_sub FROM users WHERE stripe_customer IS NOT NULL OR plan = 'comp' OR gift_until > ?").bind(now).all(),
    env.DB.prepare("SELECT COUNT(DISTINCT day || vid) AS n FROM hits WHERE kind = 'view' AND path = '/membership/' AND day >= ?").bind(from).first(),
  ]);
  const users = usersRes.results || [];
  const others = users.filter((u) => !u.is_admin);
  const paidNow = (u) => !!u.stripe_sub && isMember({ paid_until: u.paid_until }, now);
  const base = { days, looked: looked?.n || 0, free: others.filter((u) => !paidNow(u) && isMember(u, now)).length };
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
  const inPeriod = (t) => t && dayOf(t) >= from;
  /* One row a month since the first member joined, at most the last 12. */
  const months = [];
  if (list.length) {
    const first = dayOf(list[list.length - 1].joined).slice(0, 7);
    let [y, m] = dayOf(now).slice(0, 7).split('-').map(Number);
    for (let i = 0; i < 12; i++) {
      const key = `${y}-${String(m).padStart(2, '0')}`;
      if (key < first) break;
      const mo = (t) => dayOf(t).slice(0, 7);
      const gone = (x) => x.status === 'left' && x.until;
      months.push({
        month: key,
        joined: list.filter((x) => mo(x.joined) === key).length,
        left: list.filter((x) => gone(x) && mo(x.until) === key).length,
        members: list.filter((x) => mo(x.joined) <= key && !(gone(x) && mo(x.until) <= key)).length,
      });
      if (--m === 0) { m = 12; y--; }
    }
  }
  return {
    ...base, stripe: true, members: live.length,
    renewing: live.filter((m) => m.status === 'renewing' || m.status === 'code').length,
    ending: live.filter((m) => m.status === 'ending').length,
    late: live.filter((m) => m.status === 'late').length,
    joined: list.filter((m) => inPeriod(m.joined)).length,
    left: list.filter((m) => m.status === 'left' && inPeriod(m.until)).length,
    taken: net(paid), takenPeriod: net(paid.filter((c) => inPeriod(c.created * 1000))),
    expected: live.filter((m) => m.status === 'renewing' || m.status === 'code').reduce((a, m) => a + m.yearly, 0),
    months, list: list.slice(0, 200).map(({ yearly, ...m }) => m),
  };
}
