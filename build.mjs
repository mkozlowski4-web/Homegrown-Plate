/* Homegrown Plate static site generator.
   Reads the data in src/data, writes a real HTML page for every section, crop,
   garden size and recipe into dist/, plus sitemap.xml, robots.txt and a 404 page.
   No dependencies: run with `node build.mjs` (or `npm run build`). */
import { readFileSync, writeFileSync, mkdirSync, rmSync, cpSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PLANTS } from './src/data/plants.mjs';
import { HERBS } from './src/data/plants/herbs.mjs';
import { MORE_HERBS } from './src/data/plants/more-herbs.mjs';
import { FRUIT } from './src/data/plants/fruit.mjs';
import { MORE_FRUIT } from './src/data/plants/more-fruit.mjs';
import { SIZES } from './src/data/sizes.mjs';
import { RECIPES } from './src/data/recipes.mjs';
import { CARE } from './src/data/care.mjs';
import { STORAGE } from './src/data/storage.mjs';
import { ZONES, AREA_ZONE } from './src/data/zones.mjs';
import { WEEKEND_JOBS } from './src/data/weekend-jobs.mjs';
import { GLOSSARY } from './src/data/glossary.mjs';
import { PICKS, WHY, SOIL, BUY, YEAR } from './src/data/beginners.mjs';
import { KIDS_NOTES, PROJECTS as KID_PROJECTS, RECIPES as KID_RECIPES } from './src/data/kids.mjs';
import { PESTS, PEST_KINDS, pestForLabel } from './src/data/pests.mjs';
import { RECIPE_CATEGORIES, RECIPE_CATEGORY_OF } from './src/data/recipe-categories.mjs';
import { CUISINES, RECIPE_CUISINE_OF, DIETS, HEALTH, recipeDiets, recipeHealth, usesParmesan } from './src/data/recipe-tags.mjs';
import { HOWTO, HARVEST } from './src/data/guide.mjs';
import { MONTHS, CALENDAR } from './src/data/calendar.mjs';
import { TIMINGS, TYPE_TIMINGS } from './src/data/timings.mjs';
import { GROUP_CALENDAR } from './src/data/group-calendar.mjs';
import { illustration } from './src/illustrations.mjs';
import { QUICK_ANSWERS, RELATED_LINKS } from './src/data/seo-links.mjs';
import { RELATED_CROPS } from './src/data/related-crops.mjs';
import { GUIDES } from './src/data/guides.mjs';
import { recipeNutrition, fmtNutrient, NUTRIENTS } from './src/data/nutrition.mjs';
import { SHOPS, shopsFor } from './src/data/affiliates.mjs';
import { PLANT_SOIL } from './src/data/soil.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const DIST = join(ROOT, 'dist');
const SITE = (process.env.SITE_URL || 'https://homegrownplate.co.uk').replace(/\/$/, '');
const SITE_NAME = 'Homegrown Plate';

/* ---------- helpers ---------- */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plantMap = new Map(PLANTS.map((p) => [p.id, p]));
/* Kids mode shows only fruit and veg that are not rated Hard: herbs, edible flowers and herb-like leaves are hidden. */
const KID_HIDE = new Set([...HERBS, ...MORE_HERBS].map((p) => p.id).concat(['chives', 'sorrel']).concat(PLANTS.filter((p) => p.difficulty === 'Hard').map((p) => p.id)));
const kh = (p) => (KID_HIDE.has(p.id) ? ' kid-hide' : '');
const sizeMap = new Map(SIZES.map((s) => [s.id, s]));

/* ---------- variety types: each has its own months; the crop's calendar is the crop's own months plus all of its types' ---------- */
const typeSlug = (name) => {
  const t = name.toLowerCase().replace(/\(.*?\)/g, ' ').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return t.length <= 32 ? t : t.slice(0, 32).replace(/-[^-]*$/, '');
};
const orBits = (a, b) => [...a].map((x, k) => (x === '1' || b[k] === '1' ? '1' : '0')).join('');
const typeErrors = [];
for (const p of PLANTS) {
  if (!p.groups || !p.groups.length) continue;
  const gc = GROUP_CALENDAR[p.id];
  for (const g of p.groups) {
    g.slug = typeSlug(g.name);
    const cal = gc && gc[g.slug];
    if (!cal) { typeErrors.push(`No months in group-calendar.mjs for ${p.id} / ${g.name} (expected key "${g.slug}")`); continue; }
    for (const k of ['i', 'o', 'h']) if (!/^[01]{12}$/.test(cal[k])) typeErrors.push(`Bad ${k} months for ${p.id} / ${g.slug}`);
    g.cal = cal;
    if (CALENDAR[p.id]) for (const k of ['i', 'o', 'h']) CALENDAR[p.id][k] = orBits(CALENDAR[p.id][k], cal[k]);
  }
  /* Short label for lists, e.g. "autumn-planted sets" */
  for (const g of p.groups) g.short = g.name.replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
}
for (const p of PLANTS) if (!TIMINGS[p.id]) typeErrors.push(`No timings in timings.mjs for ${p.id} (needed for planting dates in My Garden)`);
for (const k of Object.keys(TYPE_TIMINGS)) { const [c, t] = k.split('--'); const pl = PLANTS.find((x) => x.id === c); if (!pl || !(pl.groups || []).some((g) => g.slug === t)) typeErrors.push(`timings.mjs TYPE_TIMINGS has unknown type ${k}`); }
if (typeErrors.length) { console.error(typeErrors.join('\n')); process.exit(1); }
/* Which of a crop's types are active for a calendar key in a month (empty if the crop has no types) */
const typesIn = (p, k, m) => (p.groups || []).filter((g) => g.cal && g.cal[k][m] === '1');
/* For lists: which types are in season for these keys this month, only when that is not all of them */
const typesNow = (p, keys, m) => {
  if (!p.groups || p.groups.length < 2) return [];
  const on = p.groups.filter((g) => g.cal && keys.some((k) => g.cal[k][m] === '1'));
  return on.length && on.length < p.groups.length ? on : [];
};
const lowerFirst = (t) => t.charAt(0).toLowerCase() + t.slice(1);
const typeLabel = (ts) => ts.map((g) => lowerFirst(g.short)).join(', ');
const typeHref = (p, ts) => `/plants/${p.id}/${ts.length ? `#type-${ts[0].slug}` : ''}`;


const lower = (s) => s.toLowerCase();
/* Crop page <title>, worded the way people search: "When to plant garlic in the UK and how to grow it".
   Crops started from seed use "sow"; crops started from cloves, sets, plants or tubers use "plant". */
const KEEP_CAPITAL = /^(Brussels|French|Florence|Swiss|Jerusalem|Chinese)\b/;
/* How each crop reads in a search ("when to plant apple trees", "when to sow carrots"); crops not listed keep their own name. */
const SEARCH_NAME = {
  apple: 'apple trees', apricot: 'apricot trees', aubergine: 'aubergines', bay: 'bay trees', blackberry: 'blackberries',
  blackcurrant: 'blackcurrants', blueberry: 'blueberries', 'borlotti-bean': 'borlotti beans', 'broad-bean': 'broad beans',
  cabbage: 'cabbages', carrot: 'carrots', cauliflower: 'cauliflowers', cherry: 'cherry trees', chilli: 'chilli peppers',
  cobnut: 'cobnuts and hazelnuts', courgette: 'courgettes', cucumber: 'cucumbers', elderberry: 'elder', fig: 'fig trees',
  'french-bean': 'French beans', gherkin: 'gherkins', 'globe-artichoke': 'globe artichokes', gooseberry: 'gooseberries',
  grape: 'grapes', 'jerusalem-artichoke': 'Jerusalem artichokes', leek: 'leeks', loganberry: 'loganberries and tayberries',
  marrow: 'marrows', melon: 'melons', nasturtium: 'nasturtiums', onion: 'onions', parsnip: 'parsnips', 'patty-pan': 'patty pan squash',
  pea: 'peas', peach: 'peach trees', pear: 'pear trees', plum: 'plum trees', potato: 'potatoes', pumpkin: 'pumpkins',
  quince: 'quince trees', radish: 'radishes', raspberry: 'raspberries', redcurrant: 'redcurrants', bean: 'runner beans',
  shallot: 'shallots', 'spring-onion': 'spring onions', strawberry: 'strawberries', swede: 'swedes', 'sweet-pepper': 'sweet peppers',
  'sweet-potato': 'sweet potatoes', tomatillo: 'tomatillos', tomato: 'tomatoes', turnip: 'turnips', viola: 'violas and pansies',
  whitecurrant: 'whitecurrants', 'hardy-kiwi': 'hardy kiwi', 'butternut-squash': 'butternut squash', lavender: 'lavender',
};
const titleName = (p) => SEARCH_NAME[p.id] || (KEEP_CAPITAL.test(p.name) ? p.name : lowerFirst(p.name));
const isPlural = (n) => /s$/.test(n) && !/(asparagus|ss)$/.test(n);
/* Short enough for Google to show in full (about 60 characters with " | Homegrown Plate"): "Garlic: when to plant and how to grow (UK)". */
/* Other common names, e.g. courgette (zucchini). Shown beside the name on the crop page and plant guide, and matched by searches. */
const akaText = (p) => (p.aka && p.aka.length ? p.aka.join(', ') : '');
const akaHtml = (p) => (akaText(p) ? ` <span class="aka">(${esc(akaText(p))})</span>` : '');
const plantPageTitle = (p) => {
  const n = titleName(p); const cap = `${n.charAt(0).toUpperCase()}${n.slice(1)}`; const rest = `: when to ${p.sowTitle ? 'plant' : 'sow'} and how to grow (UK)`;
  /* Add the best-known other name too when the title stays short enough for Google to show in full. */
  const withAka = p.aka && p.aka.length ? `${cap} (${p.aka[0]})${rest}` : '';
  return withAka && withAka.length <= 60 ? withAka : `${cap}${rest}`;
};
/* Leave off " | Homegrown Plate" when it would push a title past 65 characters. */
const withinTitle = (t) => ({ title: t, fullTitle: `${t} | Homegrown Plate`.length > 65 });
/* Pest titles: the first of these that fits in about 60 characters, keeping the other name in brackets where possible. */
const pestPageTitle = (name) => {
  const short = name.replace(/\s*\(.*\)$/, '');
  const tries = [`${name}: how to spot, prevent and treat`, `${name}: spot, prevent and treat`, `${short}: how to spot, prevent and treat`, `${short}: spot, prevent and treat`];
  return tries.find((t) => t.length <= 60) || tries[tries.length - 1];
};
const recipePageTitle = (t) => (/\brecipe\b/i.test(t) ? t : /\s\(.*\)$/.test(t) ? t.replace(/\s(\(.*\))$/, ' recipe $1') : `${t} recipe`);
/* "2" -> "serves 2"; "makes 1 jar" stays as is */
const servesText = (v) => (/^\d/.test(String(v)) ? `serves ${v}` : String(v));
const joinAnd = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);
const jsonLd = (obj) => `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`;

/* Quick answer for a plant page: when to sow or plant, the best soil, and when to harvest. Built from the calendar and soil.mjs.
   Hand-written answers in seo-links.mjs win. */
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function monthWords(bits) {
  const on = [...bits].map((c) => c === '1');
  if (!on.some(Boolean)) return '';
  if (on.every(Boolean)) return 'all year round';
  const start = on.findIndex((v) => !v);
  const runs = []; let cur = null;
  for (let k = 1; k <= 12; k++) {
    const m = (start + k) % 12;
    if (on[m]) { if (!cur) { cur = { from: m, to: m }; runs.push(cur); } else cur.to = m; } else cur = null;
  }
  runs.sort((a, b) => a.from - b.from);
  return joinAnd(runs.map((r) => (r.from === r.to ? `in ${LONG_MONTHS[r.from]}` : `from ${LONG_MONTHS[r.from]} to ${LONG_MONTHS[r.to]}`)));
}
const ORDINAL = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth'];
function plantQuick(p, cal) {
  const soil = PLANT_SOIL[p.id];
  if (!soil) throw new Error(`soil.mjs has no soil for crop "${p.id}"`);
  const name = titleName(p);
  const ins = monthWords(cal.i), outs = monthWords(cal.o), harv = monthWords(cal.h);
  /* The calendar's outdoor months mean planting out for most crops sown indoors, but sowing straight outside for some, and both for others. */
  const DIRECT = new Set(['lettuce', 'pea', 'calendula', 'nasturtium', 'sorrel', 'swiss-chard', 'parsley']);
  const BOTH = new Set(['bean', 'borlotti-bean', 'french-bean', 'courgette', 'pumpkin', 'edamame']);
  const SPECIAL = {
    potato: () => `Chit seed potatoes indoors ${ins}, then plant them ${outs} in ${soil}.`,
    onion: () => `Plant onion sets ${outs}, or sow seed indoors ${ins}, in ${soil}.`,
    viola: () => `Sow violas and pansies from February to June, or from July to August for winter flowers, in ${soil}.`,
    'globe-artichoke': () => `Sow globe artichokes indoors ${ins}, or plant young plants or offsets ${outs}, in ${soil}.`,
    'sweet-potato': () => `Start sweet potato slips indoors ${ins}, then plant them out ${outs} in ${soil}.`,
    watercress: () => `Sow watercress ${outs} in ${soil}.`,
  };
  let first;
  if (SPECIAL[p.id]) first = SPECIAL[p.id]();
  else if (ins && outs && DIRECT.has(p.id)) first = `Sow ${name} outside ${outs}, or indoors ${ins}, in ${soil}.`;
  else if (ins && outs) first = `Sow ${name} indoors ${ins}, then plant out${BOTH.has(p.id) ? ' or sow outside' : ''} ${outs}, in ${soil}.`;
  else if (ins) first = `Sow ${name} indoors ${ins}, in ${soil}.`;
  else first = `${p.sowTitle ? 'Plant' : 'Sow'} ${name} ${outs} in ${soil}.`;
  const harvestFact = (p.facts.find(([l]) => l === 'Time to harvest') || [])[1] || '';
  const yr = harvestFact.match(/year (\d)(?:–(\d))?/);
  const when = yr && +yr[1] > 1 ? `, starting in the ${ORDINAL[+yr[1]]}${yr[2] ? ` to ${ORDINAL[+yr[2]]}` : ''} year` : '';
  const second = harv ? `Harvest ${harv}${when}.` : '';
  return `${first} ${second}`.trim();
}

/* Turn a 12-character 0/1 string into "Mar–Jun, Oct" (runs may wrap past December). */
function monthRanges(bits) {
  const on = [...bits].map((c) => c === '1');
  if (!on.some(Boolean)) return null;
  if (on.every(Boolean)) return 'All year';
  const start = on.findIndex((v) => !v);
  const runs = [];
  let cur = null;
  for (let k = 1; k <= 12; k++) {
    const m = (start + k) % 12;
    if (on[m]) {
      if (!cur) { cur = { from: m, to: m }; runs.push(cur); } else cur.to = m;
    } else cur = null;
  }
  runs.sort((a, b) => a.from - b.from);
  return runs.map((r) => (r.from === r.to ? MONTHS[r.from] : `${MONTHS[r.from]}–${MONTHS[r.to]}`)).join(', ');
}

/* "25 min" -> "PT25M" for recipe structured data */
/* Minutes to an ISO 8601 duration for structured data: 95 -> "PT1H35M", 4320 -> "P3D". */
function isoDuration(mins) {
  if (mins == null) return null;
  const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
  const t = `${h ? `${h}H` : ''}${m ? `${m}M` : ''}`;
  if (!d && !t) return 'PT0M';
  return `P${d ? `${d}D` : ''}${t ? `T${t}` : ''}`;
}
/* "1 hr 15 min" -> 75; "3 days" -> 4320. Returns null if no time is found. */
function minutesIn(text) {
  const t = String(text).toLowerCase();
  if (/overnight/.test(t)) return 12 * 60;
  if (/chilling/.test(t)) return 2 * 60; // recipes say "chill for at least 2 hours"
  if (/freezing/.test(t)) return 6 * 60; // "freeze for at least 6 hours"
  const unit = { w: 10080, d: 1440, h: 60, m: 1 };
  let total = 0, found = false;
  for (const [, n, u] of t.matchAll(/(\d+)\s*(weeks?|days?|hours?|hrs?|hr|minutes?|mins?|min)\b/g)) { total += Number(n) * unit[u[0]]; found = true; }
  return found ? total : null;
}
/* Prep, cook and total time for a recipe. The recipe card gives one hands-on time ("1 hr 15 min"), sometimes plus waiting
   ("+ overnight"). Cooking time is the heat steps added up from the method (roast, simmer, boil, bake and so on, using the
   longer figure of a range like 8–10 minutes); the rest of the hands-on time is prep. Waiting only counts towards the total. */
const COOK_STEP = /\b(bake|baked|roast|simmer|boil|fry|fried|cook|steam|grill|toast|blanch|stew|poach|saut[eé]|caramelis|reduce|bubble|heat|griddle|char|wilt|melt|brown)/i;
const WAIT_STEP = /\b(leave|chill|cool|rest|soak|marinate|stand|infuse|steep|freeze|drain|drip|dry)\b/i;
function recipeTimes(r) {
  const [handsOn, waiting] = String(r.time).split('+');
  const active = minutesIn(handsOn);
  if (active == null) return null;
  let cook = 0;
  for (const step of r.steps) {
    for (const sentence of step.split(/(?<=\.)\s+/)) {
      if (!COOK_STEP.test(sentence) || WAIT_STEP.test(sentence.split(/\d/)[0].slice(-25))) continue;
      for (const [, a, b, u] of sentence.matchAll(/(\d+)(?:\s*[–-]\s*(\d+))?\s*(hours?|hrs?|minutes?|mins?)\b/gi)) cook += Number(b || a) * (/^h/i.test(u) ? 60 : 1);
    }
  }
  cook = Math.min(cook, Math.max(active - 5, 0)); // always leave at least 5 minutes for prep
  const wait = waiting ? minutesIn(waiting) || 0 : 0;
  return { prep: active - cook, cook, total: active + wait };
}

/* ---------- plant taxonomy ---------- */
const SUN_LEVELS = [
  { id: 'full', label: 'Full sun', hint: '6+ hours of direct sun', icon: '☀️' },
  { id: 'partial', label: 'Partial shade', hint: '3–6 hours of direct sun', icon: '⛅' },
  { id: 'shade', label: 'Shade', hint: 'under 3 hours of direct sun', icon: '☁️' },
];
const sunLevel = new Map(SUN_LEVELS.map((s) => [s.id, s]));
const MIN_SECTION_WORDS = 60;
const wordCount = (s) => String(s).trim().split(/\s+/).filter(Boolean).length;
const sectionWords = (sec) => [...sec.p, ...sec.tips].reduce((n, t) => n + wordCount(t), 0);
const SECTION_KEYS = ['sow', 'grow', 'harvest', 'use'];

/* Recommended crops for a garden size: the curated list first, then every other crop that suits it. */
function cropsForSize(s) {
  const curated = s.grow.map((id) => plantMap.get(id)).filter((p) => p && p.sizes.includes(s.id));
  const rest = PLANTS.filter((p) => p.sizes.includes(s.id) && !s.grow.includes(p.id));
  return [...curated, ...rest];
}

/* ---------- data checks: fail the build on typos ---------- */
function validate() {
  const errors = [];
  const warnings = [];
  const soft = (msg) => errors.push(msg);
  const dupes = (arr, label) => {
    const seen = new Set();
    for (const x of arr) {
      if (seen.has(x.id)) errors.push(`Duplicate ${label} id: ${x.id}`);
      seen.add(x.id);
      if (!/^[a-z0-9-]+$/.test(x.id)) errors.push(`Invalid ${label} id (use lowercase letters, numbers, hyphens): ${x.id}`);
    }
  };
  dupes(PLANTS, 'plant'); dupes(SIZES, 'size'); dupes(RECIPES, 'recipe');

  const words = [];
  for (const p of PLANTS) {
    for (const s of p.sizes) if (!sizeMap.has(s)) errors.push(`Plant ${p.id} lists unknown size "${s}"`);
    if (!CALENDAR[p.id]) soft(`Plant ${p.id} has no entry in calendar.mjs`);
    if (!p.latin) errors.push(`Plant ${p.id} has no latin name`);
    if (!p.sunText) errors.push(`Plant ${p.id} has no sunText`);
    if (!Array.isArray(p.sun) || !p.sun.length || p.sun.some((x) => !sunLevel.has(x))) errors.push(`Plant ${p.id} needs sun: a list of full / partial / shade`);
    if (!p.facts || !p.facts.length) errors.push(`Plant ${p.id} has no facts`);
    else if (!p.facts.some(([l]) => l === 'Sow')) errors.push(`Plant ${p.id} needs a short 'Sow' fact (used on the plant cards)`);
    if (!p.info || !p.info.length) errors.push(`Plant ${p.id} has no info paragraphs`);
    if (!p.varieties || !p.varieties.length) errors.push(`Plant ${p.id} has no varieties`);
    if (p.aka !== undefined && (!Array.isArray(p.aka) || !p.aka.length || p.aka.some((a) => typeof a !== 'string' || !a.trim()))) errors.push(`Plant ${p.id}: aka must be a list of other names`);
    for (const g of p.groups || []) {
      if (!g.name || !g.when || !g.note || !g.varieties || !g.varieties.length) errors.push(`Plant ${p.id}: each variety group needs name, when, note and varieties`);
    }
    if (!p.pests || !p.pests.length) errors.push(`Plant ${p.id} has no pests list`);
    let total = (p.info || []).reduce((n, t) => n + wordCount(t), 0);
    for (const k of SECTION_KEYS) {
      const sec = p[k];
      if (!sec || !sec.p || !sec.p.length || !sec.tips || !sec.tips.length) { errors.push(`Plant ${p.id} is missing section "${k}" (needs p and tips)`); continue; }
      const w = sectionWords(sec);
      total += w;
      if (w < MIN_SECTION_WORDS) errors.push(`Plant ${p.id} section "${k}" is too short (${w} words, minimum ${MIN_SECTION_WORDS})`);
    }
    words.push([p.id, total]);
  }
  for (const [id, c] of Object.entries(CALENDAR)) {
    if (!plantMap.has(id)) soft(`calendar.mjs has entry for unknown plant "${id}"`);
    for (const k of ['i', 'o', 'h']) if (!/^[01]{12}$/.test(c[k] || '')) errors.push(`Calendar ${id}.${k} must be 12 characters of 0/1`);
  }
  for (const s of SIZES) {
    for (const id of s.grow) {
      const p = plantMap.get(id);
      if (!p) soft(`Size ${s.id} recommends unknown plant "${id}"`);
      else if (!p.sizes.includes(s.id)) errors.push(`Size ${s.id} recommends ${id}, but ${id} does not list ${s.id} in its sizes`);
    }
  }
  dupes(PESTS, 'pest');
  for (const e of PESTS) {
    if (!pestKind.has(e.kind)) errors.push(`Pest ${e.id} has unknown kind "${e.kind}"`);
    for (const f of ['summary', 'spot', 'when']) if (!e[f] || e[f].length < (f === 'when' ? 8 : 20)) errors.push(`Pest ${e.id} is missing ${f}`);
    for (const f of ['prevent', 'control']) if (!Array.isArray(e[f]) || e[f].length < 2) errors.push(`Pest ${e.id} needs at least two ${f} points`);
    for (const c of e.crops || []) if (!plantMap.has(c)) errors.push(`Pest ${e.id} lists unknown crop "${c}"`);
    if (pestCrops.get(e.id).size === 0) soft(`Pest ${e.id} is not linked to any crop`);
  }
  for (const [size, bySun] of Object.entries(PICKS)) {
    for (const [sun, ids] of Object.entries(bySun)) {
      for (const id of ids) {
        const p = plantMap.get(id);
        if (!p) { errors.push(`Beginner pick ${id} is not a crop`); continue; }
        if (p.difficulty !== 'Easy') errors.push(`Beginner pick ${id} is not rated Easy`);
        if (!p.sizes.includes(size)) errors.push(`Beginner pick ${id} does not suit a ${size} garden`);
        if (!p.sun.includes(sun)) errors.push(`Beginner pick ${id} does not suit ${sun}`);
        if (!WHY[id]) errors.push(`Beginner pick ${id} needs a line in WHY`);
      }
    }
  }
  for (const p of PLANTS) {
    const st = STORAGE[p.id];
    if (!st || st.length < 3) { errors.push(`Storage for ${p.id} needs at least 3 methods`); continue; }
    st.forEach(([m, how, keeps], k) => { if (!m || !how || how.length < 24 || !keeps) errors.push(`Storage method ${k + 1} for ${p.id} is incomplete`); });
  }
  for (const id of Object.keys(STORAGE)) if (!plantMap.has(id)) errors.push(`Storage entry for unknown crop ${id}`);
  for (const [id, tasks] of Object.entries(CARE)) {
    if (!plantMap.has(id)) { errors.push(`Care data for unknown plant "${id}"`); continue; }
    tasks.forEach(([spec, text], k) => { if (!careBits(spec)) errors.push(`Care task ${k + 1} for ${id} has bad months "${spec}"`); if (!text || text.length < 25) errors.push(`Care task ${k + 1} for ${id} is too short`); });
  }
  for (const r of RECIPES) if (!RECIPE_CATEGORY_OF.has(r.id)) errors.push(`Recipe ${r.id} has no category in recipe-categories.mjs`);
  for (const r of RECIPES) if (!RECIPE_CUISINE_OF.has(r.id)) errors.push(`Recipe ${r.id} has no cuisine in recipe-tags.mjs`);
  for (const r of RECIPES) for (const id of r.uses) if (!plantMap.has(id)) soft(`Recipe ${r.id} uses unknown plant "${id}"`);

  warnings.forEach((w) => console.warn(`warning: ${w}`));
  if (errors.length) {
    console.error(errors.map((e) => `error: ${e}`).join('\n'));
    process.exit(1);
  }
  if (words.length) {
    const sorted = [...words].sort((a, b) => a[1] - b[1]);
    const avg = Math.round(words.reduce((n, w) => n + w[1], 0) / words.length);
    console.log(`Plant content: ${words.length} crops, average ${avg} words each (shortest: ${sorted[0][0]} ${sorted[0][1]}, longest: ${sorted[sorted.length - 1][0]} ${sorted[sorted.length - 1][1]})`);
  }
}

/* ---------- output ---------- */
const pages = [];      // indexable pages, for the sitemap
const pageHash = new Map(); // path -> fingerprint of the page's own content (not the shared header/footer)
let assetVersion = {}; // content hashes for cache-busting

function outFile(urlPath, html) {
  const rel = urlPath.endsWith('/') ? `${urlPath}index.html` : urlPath;
  const file = join(DIST, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
}

const NAV = [
  ['Home', '/', 'home'],
  ['Beginners', '/beginners/', 'beginners'],
  ['Garden Sizes', '/sizes/', 'sizes'],
  ['Plant Guide', '/plants/', 'plants'],
  ['Planting Calendar', '/calendar/', 'calendar'],
  ['Harvesting', '/harvest/', 'harvest'],
  ['Preserving', '/preserving/', 'preserving'],
  ['Recipes', '/recipes/', 'recipes'],
  ['Pests & Diseases', '/pests/', 'pests'],
  ['This Weekend', '/this-weekend/', 'weekend'],
  ['My Garden', '/my-garden/', 'garden'],
];

/* The Homegrown Plate book on Amazon (the paperback page links to the Kindle edition too). */
const BOOK_URL = 'https://www.amazon.co.uk/dp/B0HSW7NK62';

/* Site ownership tags for search engines and affiliate networks. Only added to the home page. */
const VERIFICATION_TAGS = [
  '<meta name="fo-verify" content="9802a8cf-5857-475b-be4a-7821a8d791c7" />', // FlexOffers
];
/* Keep descriptions within 160 characters without a trailing "...": cut back to the last full sentence or clause and finish it with a full stop. */
const trimDesc = (s) => {
  if (s.length <= 160) return s;
  const cut = s.slice(0, 160);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '), cut.lastIndexOf(': '));
  if (end >= 70) return cut.slice(0, end).replace(/[,;:.\s]+$/, '') + '.';
  return cut.slice(0, cut.lastIndexOf(' ')).replace(/[,;:.\s]+$/, '').replace(/\s+(and|or|the|a|an|to|with|of|in|for|from|on|at|by)$/i, '') + '.';
};
/* First wording that fits in a search result; falls back to trimming the last one. */
const firstFit = (options, max = 160) => trimDesc(options.filter(Boolean).find((o) => o.length <= max) || options.filter(Boolean).pop());
/* Crop name inside a sentence: lower case except names such as Brussels sprouts, French beans or Swiss chard. */
const cropInText = (p) => (KEEP_CAPITAL.test(p.name) ? p.name : lowerFirst(p.name));
/* Share links: WhatsApp, Facebook, Pinterest, email and copy link, plus the phone's own share menu where it has one (site.js). */
const SHARE_PAGES = /^\/(plants|pests|recipes|guides|sizes|weekend-jobs|what-to-sow|what-to-preserve)\/[^/]+\/$|^\/(beginners|kids|calendar|preserving|howto|this-weekend|printable-sowing-calendar)\/$/;
const SHARE_ICONS = {
  whatsapp: '<path d="M4 20l1.3-3.9A8 8 0 1 1 8 19z"/><path d="M9 9.5c.3 2 2.3 4.2 4.6 4.8l1.2-1.2 1.7.8c-.2 1.1-1.2 1.8-2.3 1.6C11 15 8.6 12.6 8.1 10.2c-.2-1 .5-2 1.6-2.2l.8 1.7z"/>',
  facebook: '<path d="M14 8h2.5V4.5H14c-2.2 0-3.5 1.5-3.5 3.7V10H8v3.5h2.5V21H14v-7.5h2.5L17 10h-3V8.6c0-.4.3-.6.6-.6z"/>',
  pinterest: '<circle cx="12" cy="12" r="9"/><path d="M11 8.5c2.5-.8 5 .6 4.6 3.2-.3 2-1.9 3-3.2 2.6-1-.3-1.2-1.3-1.2-1.3M11.6 10.5 9.5 20"/>',
  email: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 6 8.5 7 8.5-7"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  share: '<path d="M12 3v12"/><path d="m7 8 5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>',
};
function shareBar({ path, title, image }) {
  const url = `${SITE}${path}`;
  const u = encodeURIComponent(url);
  const t = encodeURIComponent(title);
  const what = path.startsWith('/recipes/') ? 'recipe' : path.startsWith('/plants/') || path.startsWith('/guides/') || path.startsWith('/pests/') ? 'guide' : 'page';
  const icon = (k) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SHARE_ICONS[k]}</svg>`;
  const link = (k, label, href) => `<a class="share-btn share-${k}" href="${esc(href)}" target="_blank" rel="noopener">${icon(k)}<span>${label}</span></a>`;
  return `\n<aside class="share-bar" aria-label="Share this ${what}" data-share-url="${esc(url)}" data-share-title="${esc(title)}"><h2>Share this ${what}</h2><div class="share-links">`
    + `<button type="button" class="share-btn share-native" data-share-native hidden>${icon('share')}<span>Share</span></button>`
    + link('whatsapp', 'WhatsApp', `https://wa.me/?text=${t}%20${u}`)
    + link('facebook', 'Facebook', `https://www.facebook.com/sharer/sharer.php?u=${u}`)
    + link('pinterest', 'Pinterest', `https://www.pinterest.com/pin/create/button/?url=${u}&description=${t}${image ? `&media=${encodeURIComponent(SITE + image)}` : ''}`)
    + `<a class="share-btn share-email" href="${esc(`mailto:?subject=${t}&body=${t}%0A${u}`)}">${icon('email')}<span>Email</span></a>`
    + `<button type="button" class="share-btn share-copy" data-share-copy hidden>${icon('link')}<span>Copy link</span></button>`
    + `</div></aside>`;
}

function layout({ title, description, path, body, section, ld = [], noindex = false, fullTitle = false, image = '', updated = '' }) {
  if (!noindex && SHARE_PAGES.test(path)) {
    const bar = shareBar({ path, title, image });
    /* Recipes: just under the photo (or under the intro when there is no photo); everything else: at the end. */
    if (/^\/recipes\/[^/]+\/$/.test(path)) {
      const top = bar.replace('class="share-bar"', 'class="share-bar share-top"');
      body = /<img class="recipe-photo"[^>]*>/.test(body) ? body.replace(/(<img class="recipe-photo"[^>]*>)/, `$1${top}`) : body.replace('<h2>Ingredients</h2>', `${top.trim()}\n<h2>Ingredients</h2>`);
    } else body += bar;
  }
  /* Cooking mode script on recipe pages (added here so a script update does not change the pages' sitemap dates). */
  if (/^\/recipes\/[^/]+\/$/.test(path) && body.includes('data-cook-start')) body += `\n<script src="/assets/cook.js?v=${assetVersion['cook.js']}" defer></script>`;
  description = trimDesc(description);
  /* One-line quick answer under the heading, and a "Related" box at the end, for pages listed in seo-links.mjs. */
  if (QUICK_ANSWERS[path]) {
    const qa = `<p class="quick-answer"><strong>Quick answer:</strong> ${esc(QUICK_ANSWERS[path])}</p>`;
    body = /<p class="latin">.*?<\/p>/.test(body) ? body.replace(/(<p class="latin">.*?<\/p>)/, `$1\n    ${qa}`) : body.replace('</h1>', `</h1>\n${qa}`);
  }
  if (updated) body += `\n<p class="muted small-note page-updated">Updated <time datetime="${updated}">${longDate(updated)}</time></p>`;
  const related = (RELATED_LINKS[path] || []).filter(([, href]) => href !== path);
  if (related.length) body += `\n<aside class="related-links" aria-label="Related pages"><h2>Related</h2><ul>${related.map(([text, href]) => `<li><a href="${href}">${esc(text)}</a></li>`).join('')}</ul></aside>`;
  const pageTitle = fullTitle ? title : `${title} | ${SITE_NAME}`;
  const url = `${SITE}${path}`;
  const SHORT = { 'Plant Guide': 'Grow', 'Recipes': 'Cook', 'Preserving': 'Keep', 'Planting Calendar': 'Calendar' };
  const PRIMARY_NAV = ['plants', 'recipes', 'preserving', 'calendar', 'garden'];
  const nav = PRIMARY_NAV.map((k) => NAV.find(([, , key]) => key === k)).map(([label, href, key]) => `<a${key === 'garden' ? ' class="nav-cta"' : ''} href="${href}"${key === section ? ' aria-current="page"' : ''}>${SHORT[label] || label}</a>`).join('\n      ');
  return `<!DOCTYPE html>
<html lang="en-GB">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(pageTitle)}</title>
<meta name="description" content="${esc(description)}">
${path === '/' ? VERIFICATION_TAGS.join('\n') : ''}
${noindex ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${url}">`}
<meta name="theme-color" content="#2d6a4f">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${SITE_NAME}">
<meta property="og:title" content="${esc(pageTitle)}">
<meta property="og:description" content="${esc(description)}">
${noindex ? '' : `<meta property="og:url" content="${url}">\n`}<meta property="og:locale" content="en_GB">
${image ? `<meta property="og:image" content="${SITE}${image}">\n<meta name="twitter:card" content="summary_large_image">` : '<meta name="twitter:card" content="summary">'}
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<meta name="theme-color" content="#2d6a4f">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Homegrown Plate">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<script src="/assets/theme.js?v=${assetVersion['theme.js']}"></script>
<link rel="preload" href="/assets/fonts/inter-regular.woff" as="font" type="font/woff" crossorigin>
<link rel="stylesheet" href="/assets/style.css?v=${assetVersion['style.css']}">
${ld.map(jsonLd).join('\n')}
</head>
<body data-zones="/assets/zones.json?v=${zonesData().ver}">
<a class="skip" href="#main">Skip to content</a>
<header class="site-header">
  <div class="wrap header-bar">
    <a class="brand" href="/" aria-label="Homegrown Plate, home"><img class="brand-mark" src="/favicon.svg" width="44" height="44" alt=""><span class="brand-text"><span class="brand-name">Homegrown <span>Plate</span></span><small class="brand-tag">Grow it. Cook it. Keep it.</small></span></a>
    <div class="prefs" data-prefs>
      <button type="button" class="prefs-btn" id="prefsBtn" aria-expanded="false" aria-controls="prefsPanel" hidden><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg><span class="prefs-label" data-prefs-label>Set your area</span><span class="prefs-dot" hidden></span></button>
      <div class="prefs-panel" id="prefsPanel" role="dialog" aria-labelledby="prefsTitle" hidden>
        <h2 id="prefsTitle">Your area and garden</h2>
        <p class="muted small-note">Dates, crop lists and suggestions across the site follow these. They are saved in this browser only.</p>
        <label for="prefsZone">Where you grow</label>
        <select id="prefsZone" data-prefs-zone><option value="">Not set (central England dates)</option>${ZONES.map((zn) => `<option value="${zn.id}" data-off="${zn.off}" data-short="${esc(zn.short)}">${esc(zn.name)}</option>`).join('')}</select>
        <form class="prefs-pc" data-prefs-pc><label for="prefsPc">Or use your postcode</label><span class="prefs-pc-row"><input type="text" id="prefsPc" inputmode="text" autocomplete="postal-code" maxlength="8" placeholder="For example BA20"><button type="submit" class="btn">Find</button></span></form>
        <p class="muted small-note" data-prefs-msg aria-live="polite">Only the first letters of your postcode are used.</p>
        <label for="prefsSize">Garden size</label>
        <select id="prefsSize" data-prefs-size><option value="">Any size</option>${SIZES.map((z) => `<option value="${z.id}">${esc(z.short)}</option>`).join('')}</select>
        <p class="prefs-actions"><button type="button" class="btn" data-prefs-done>Done</button><button type="button" class="link-btn" data-prefs-clear>Clear both</button></p>
      </div>
    </div>
    <a class="acct-link" href="/account/" aria-label="Account: sign in or create an account" title="Account"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7"/></svg><span class="acct-dot" hidden></span></a>
    <button type="button" class="kids-pill" data-kids-toggle aria-pressed="false" title="Switch kids mode on or off" hidden><span class="kp-icon" aria-hidden="true">🧒</span><span class="kids-switch-label">Kids mode</span><span class="kp-track" aria-hidden="true"><span class="knob"></span></span></button>
    <button type="button" class="nav-toggle" id="navToggle" aria-expanded="false" aria-controls="siteNav" hidden><span class="burger" aria-hidden="true"></span>Menu</button>
    <nav class="site-nav" id="siteNav" aria-label="Main">
      <a class="nav-home" href="/"${section === 'home' ? ' aria-current="page"' : ''}>Home</a>
      <a class="nav-acct" href="/account/"${section === 'account' ? ' aria-current="page"' : ''}>Account</a>
      ${nav}
      <button type="button" class="nav-kids" data-kids-toggle aria-pressed="false" hidden><span class="kp-icon" aria-hidden="true">🧒</span><span class="kids-switch-label">Kids mode</span><span class="kp-track" aria-hidden="true"><span class="knob"></span></span></button>
    </nav>
  </div>
</header>

<main class="wrap" id="main" tabindex="-1">
${body}
</main>

<footer class="site-footer">
  <div class="wrap foot-grid">
    <div class="foot-about"><strong class="foot-brand">Homegrown Plate</strong><p>Growing your own food in any size of garden. Always check local frost dates and sowing times for your area.</p>
      <button type="button" class="foot-kids" data-kids-toggle aria-pressed="false" hidden><span class="kp-icon" aria-hidden="true">🧒</span><span class="kids-switch-label">Kids mode</span></button>
      <div class="foot-social" aria-label="Follow Homegrown Plate">
        <a href="https://www.instagram.com/homegrown.plate/" rel="me noopener" target="_blank" aria-label="Homegrown Plate on Instagram"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="5" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="17.3" cy="6.7" r="1.2" fill="currentColor"/></svg></a>
        <a href="https://www.facebook.com/profile.php?id=61596073060128" rel="me noopener" target="_blank" aria-label="Homegrown Plate on Facebook"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M13.5 21v-7.5h2.6l.4-3h-3V8.6c0-.9.3-1.5 1.5-1.5h1.6V4.4c-.3 0-1.2-.1-2.3-.1-2.3 0-3.8 1.4-3.8 3.9v2.3H7.9v3h2.6V21z"/></svg></a>
        <a href="https://uk.pinterest.com/homegrownplate/" rel="me noopener" target="_blank" aria-label="Homegrown Plate on Pinterest"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M12 2.5a9.5 9.5 0 0 0-3.5 18.3c-.1-.8-.2-2 0-2.9l1.2-5s-.3-.6-.3-1.5c0-1.4.8-2.4 1.8-2.4.9 0 1.3.6 1.3 1.4 0 .9-.5 2.1-.8 3.3-.2 1 .5 1.8 1.5 1.8 1.8 0 3.1-1.9 3.1-4.6 0-2.4-1.7-4.1-4.2-4.1-2.9 0-4.5 2.1-4.5 4.4 0 .9.3 1.8.8 2.3.1.1.1.2.1.3l-.3 1.2c0 .2-.2.2-.4.1-1.3-.6-2.1-2.5-2.1-4 0-3.2 2.4-6.2 6.8-6.2 3.6 0 6.3 2.5 6.3 5.9 0 3.5-2.2 6.4-5.3 6.4-1 0-2-.5-2.3-1.2l-.6 2.4c-.2.9-.9 2-1.3 2.7A9.5 9.5 0 1 0 12 2.5z"/></svg></a>
      </div></div>
    <nav class="foot-col" aria-label="Grow"><strong>Grow</strong><a href="/plants/">Plant guide</a><a href="/calendar/">Planting calendar</a><a href="/printable-sowing-calendar/">Printable calendar</a><a href="/this-weekend/">This weekend</a><a href="/what-to-sow/">What to sow</a><a href="/sizes/">Garden sizes</a><a href="/pests/">Pests and diseases</a><a href="/harvest/">Harvesting</a><a href="/guides/">Seasonal guides</a></nav>
    <nav class="foot-col" aria-label="Cook and keep"><strong>Cook and keep</strong><a href="/recipes/">Recipes</a><a href="/preserving/">Preserving</a><a href="/what-to-preserve/">What to preserve</a><a href="/kids/">Growing with kids</a></nav>
    <nav class="foot-col" aria-label="Start here"><strong>Start here</strong><a href="/beginners/">Beginner&rsquo;s guide</a><a href="/howto/">Grow in 7 steps</a><a href="/glossary/">Gardening words</a><a href="/kit/">Essential kit</a><a href="/install/">Get the app</a></nav>
    <nav class="foot-col" aria-label="Site"><strong>Site</strong><a href="/about/">About</a><a href="/contact/">Contact</a><a href="/account/">Account</a><a href="/membership/">Membership</a><a href="/privacy/">Privacy</a><a href="/affiliate-disclosure/">Affiliate disclosure</a></nav>
  </div>
</footer>
<script src="/assets/site.js?v=${assetVersion['site.js']}" defer></script>
</body>
</html>
`;
}

function addPage({ path, ...opts }) {
  const { ld = [], crumbs } = opts;
  const allLd = [...ld];
  /* The page's fingerprint covers what a reader sees: its title, description and the words and image descriptions in its body.
     The quick answer and Related box count too. Markup-only changes (class names, layout, hidden search data, asset versions) and the "Updated" date below never change it. */
  const hash = createHash('sha1').update(JSON.stringify([opts.title, opts.description, readableText(opts.body), QUICK_ANSWERS[path] || '', (RELATED_LINKS[path] || []).map(([t, h]) => `${t} ${h}`)])).digest('hex').slice(0, 12);
  if (opts.article) {
    const updated = pageUpdated(path, hash);
    allLd.push({
      '@context': 'https://schema.org', '@type': 'Article',
      headline: opts.title.slice(0, 110), description: trimDesc(opts.description),
      dateModified: updated, mainEntityOfPage: `${SITE}${path}`,
      ...(opts.image ? { image: [`${SITE}${opts.image}`] } : {}),
      author: { '@type': 'Person', name: 'Mark Kozlowski', url: `${SITE}/about/` },
      publisher: { '@type': 'Organization', name: SITE_NAME, url: `${SITE}/`, logo: { '@type': 'ImageObject', url: `${SITE}/icons/icon-512.png` } },
    });
    opts = { ...opts, updated };
  }
  if (crumbs) {
    allLd.push({
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: crumbs.map(([name, href], i) => ({ '@type': 'ListItem', position: i + 1, name, item: `${SITE}${href}` })),
    });
  }
  outFile(path, layout({ ...opts, path, ld: allLd }));
  pages.push(path);
  if (!opts.noindex) pageHash.set(path, hash);
}
/* The words a reader sees in a chunk of page HTML: tags removed (an image counts as its alt text), spacing tidied. */
function readableText(html) {
  return String(html)
    .replace(/<img\b[^>]*?\balt="([^"]*)"[^>]*>/gi, ' $1 ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
/* Day a page's content last changed, from the saved sitemap dates; today if it has changed since they were saved. */
let savedDates;
const REHASH = process.argv.includes('--rehash-dates');
function pageUpdated(path, hash) {
  savedDates ??= existsSync(join(ROOT, 'src/data/page-dates.json')) ? JSON.parse(readFileSync(join(ROOT, 'src/data/page-dates.json'), 'utf8')) : {};
  const old = savedDates[path];
  return old && (old.h === hash || REHASH) ? old.d : new Date().toISOString().slice(0, 10);
}
const longDate = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

const emoji = (e) => `<span class="emoji" aria-hidden="true">${e}</span>`;
const plantLink = (p) => `<a href="/plants/${p.id}/" class="tag tag-link${kh(p)}">${esc(p.name)}</a>`;


/* ---------- plant images: drop-in photos, otherwise a drawn illustration ---------- */
const PHOTO_DIR = join(ROOT, 'src/photos');
const photoMeta = existsSync(join(PHOTO_DIR, 'photos.json')) ? JSON.parse(readFileSync(join(PHOTO_DIR, 'photos.json'), 'utf8')) : {};
let sharp = null;
try { sharp = (await import('sharp')).default; } catch { /* optional: photos are copied as-is without it */ }
const PHOTOS = new Map();
for (const p of PLANTS) {
  const ext = ['jpg', 'jpeg', 'png', 'webp'].find((e) => existsSync(join(PHOTO_DIR, `${p.id}.${e}`)));
  if (ext) PHOTOS.set(p.id, { file: join(PHOTO_DIR, `${p.id}.${ext}`), ext, alt: photoMeta[p.id]?.alt || `${p.name} growing`, credit: photoMeta[p.id]?.credit || '', creditUrl: photoMeta[p.id]?.creditUrl || '', more: photoMeta[p.id]?.more || [], tall: !!photoMeta[p.id]?.tall });
}
/* Optional step photos on a recipe: photos: [{ file, alt, caption }] in src/photos/recipes/steps/. */
function recipeStepPhotos(r) {
  if (!r.photos?.length) return '';
  for (const ph of r.photos) if (!existsSync(join(PHOTO_DIR, 'recipes/steps', ph.file))) throw new Error(`Recipe ${r.id} names a photo that is not in src/photos/recipes/steps/: ${ph.file}`);
  return `<div class="plant-gallery guide-photos${r.photos.length === 1 ? ' single' : ''}">${r.photos.map((ph) => `<figure><img src="/img/recipe-steps/${ph.file}" alt="${esc(ph.alt)}" width="720" height="960" loading="lazy" decoding="async"><figcaption>${esc(ph.caption)}</figcaption></figure>`).join('')}</div>\n`;
}
async function writePlantImages() {
  mkdirSync(join(DIST, 'img/plants'), { recursive: true });
  for (const p of PLANTS) writeFileSync(join(DIST, 'img/plants', `${p.id}.svg`), illustration(p.id));
  /* Step-by-step photos used inside guides (src/photos/guides/), copied as-is. */
  if (existsSync(join(PHOTO_DIR, 'guides'))) cpSync(join(PHOTO_DIR, 'guides'), join(DIST, 'img/guides'), { recursive: true });
  /* Step photos used on recipe pages (src/photos/recipes/steps/), copied as-is. */
  if (existsSync(join(PHOTO_DIR, 'recipes/steps'))) cpSync(join(PHOTO_DIR, 'recipes/steps'), join(DIST, 'img/recipe-steps'), { recursive: true });
  if (!PHOTOS.size) return;
  mkdirSync(join(DIST, 'img/photos'), { recursive: true });
  for (const [id, ph] of PHOTOS) {
    for (const m of ph.more) {
      cpSync(join(PHOTO_DIR, 'more', m.file), join(DIST, 'img/photos', m.file));
      m.src = `/img/photos/${m.file}`;
    }
    if (sharp) {
      for (const w of [480, 960]) await sharp(ph.file).rotate().resize({ width: w, withoutEnlargement: true }).webp({ quality: 78 }).toFile(join(DIST, 'img/photos', `${id}-${w}.webp`));
      ph.src = `/img/photos/${id}-960.webp`; ph.small = `/img/photos/${id}-480.webp`;
      ph.srcset = `/img/photos/${id}-480.webp 480w, /img/photos/${id}-960.webp 960w`;
    } else {
      cpSync(ph.file, join(DIST, 'img/photos', `${id}.${ph.ext}`));
      ph.src = ph.small = `/img/photos/${id}.${ph.ext}`; ph.srcset = '';
      const thumb = join(PHOTO_DIR, `${id}-thumb.${ph.ext}`);
      if (existsSync(thumb)) { cpSync(thumb, join(DIST, 'img/photos', `${id}-thumb.${ph.ext}`)); ph.small = `/img/photos/${id}-thumb.${ph.ext}`; }
    }
  }
}
/* Small image for cards and lists: the photo if there is one, else the illustration. */
function plantImg(p, size = 'small') {
  const ph = PHOTOS.get(p.id);
  const px = size === 'large' ? 160 : 72;
  if (ph) return `<img class="pimg photo ${size}${size === 'large' && ph.tall ? ' tall' : ''}" src="${size === 'large' ? ph.src : ph.small}" width="${size === 'large' && ph.tall ? 150 : px}" height="${size === 'large' && ph.tall ? 200 : px}" alt="${size === 'large' ? esc(ph.alt) : ''}" loading="${size === 'large' ? 'eager' : 'lazy'}" decoding="async">`;
  return `<img class="pimg ${size}" src="/img/plants/${p.id}.svg" width="${px}" height="${px}" alt="" loading="${size === 'large' ? 'eager' : 'lazy'}" decoding="async">`;
}
const galleryHtml = (p) => { const ph = PHOTOS.get(p.id); if (!ph || !ph.more.length) return ''; return `<div class="plant-gallery">${ph.more.map((m) => `<figure><img src="${m.src}" alt="${esc(m.alt)}" loading="lazy" decoding="async"><figcaption>${esc(m.caption)} <span class="muted">${esc(ph.credit)}</span></figcaption></figure>`).join('')}</div>`; };
const MONTH_LETTERS = 'JFMAMJJASOND';
function growCard(p, cal) {
  const rows = [['Sow or start indoors', cal.i, 'i'], ['Sow or plant outside', cal.o, 'o'], ['Harvest', cal.h, 'h']].filter(([, bits]) => bits.includes('1'));
  const cells = (bits) => [...bits].map((b, k) => `<i${b === '1' ? ' class="on"' : ''} data-m="${k}"></i>`).join('');
  const ph = PHOTOS.get(p.id);
  const harvestTime = p.facts.find(([l]) => l === 'Time to harvest');
  const creditHtml = ph ? (ph.creditUrl ? `<a href="${esc(ph.creditUrl)}" rel="noopener">${esc(ph.credit)}</a>` : esc(ph.credit)) : '';
  /* Crops with extra photos (photos.json "more") get a swipeable slideshow at the top: main photo first, then the rest. */
  const slideshow = ph && ph.more.length ? (() => {
    const n = ph.more.length + 1;
    const slides = [`<div class="pt-slide" data-cap="${esc(ph.credit)}">${plantImg(p, 'large').replace(' tall', '')}</div>`]
      .concat(ph.more.map((m, i) => `<div class="pt-slide" data-cap="${esc([m.caption, ph.credit].filter(Boolean).join(' '))}"><img class="pimg photo large" src="${m.src}" width="160" height="160" alt="${esc(m.alt)}" loading="lazy" decoding="async"></div>`));
    const dots = Array.from({ length: n }, (_, i) => `<button type="button" class="pt-dot"${i === 0 ? ' aria-current="true"' : ''} aria-label="Photo ${i + 1} of ${n}"></button>`).join('');
    return `<figure class="pt-media pt-slides" aria-label="${esc(p.name)} photos, ${n} in total">
    <div class="pt-frame"><div class="pt-track" tabindex="0">${slides.join('')}</div>
    <button type="button" class="pt-arrow pt-prev" aria-label="Previous photo" hidden>&#8249;</button><button type="button" class="pt-arrow pt-next" aria-label="Next photo">&#8250;</button></div>
    <div class="pt-dots">${dots}</div>
    <figcaption aria-live="polite">${creditHtml}</figcaption></figure>`;
  })() : '';
  const media = slideshow || (ph
    ? `<figure class="gc-media">${plantImg(p, 'large')}${ph.credit ? `<figcaption>${ph.creditUrl ? `<a href="${esc(ph.creditUrl)}" rel="noopener">${esc(ph.credit)}</a>` : esc(ph.credit)}</figcaption>` : ''}</figure>`
    : `<div class="gc-media">${plantImg(p, 'large')}</div>`);
  const chips = [`${p.sun.map((id) => `${sunLevel.get(id).icon} ${esc(sunLevel.get(id).label)}`).join(', ')}`, `${esc(p.difficulty)}`, harvestTime ? esc(harvestTime[1]) : ''].filter(Boolean).map((c) => `<span class="chip">${c}</span>`).join('');
  return `<section class="plant-top" aria-label="${esc(p.name)} at a glance">
  ${media.replace('class="gc-media"', 'class="pt-media"')}
  <div class="pt-body">
    <nav class="crumb" aria-label="Breadcrumb"><a href="/plants/">Plant Guide</a> <span aria-hidden="true">/</span> ${esc(p.name)}</nav>
    <h1>${esc(p.name)}${akaHtml(p)}</h1>
    <p class="latin">${esc(p.latin)}</p>
    <p class="pt-chips">${chips}</p>
    <div class="pt-cal">
      <div class="mbar" data-i="${cal.i}" data-o="${cal.o}" data-h="${cal.h}">
        <div class="mrow mhead"><span class="mlabel"></span><span class="mcells" aria-hidden="true">${[...MONTH_LETTERS].map((c, k) => `<b data-m="${k}">${c}</b>`).join('')}</span></div>
        ${rows.map(([label, bits, cls]) => `<div class="mrow m-${cls}" data-row="${cls}"><span class="mlabel">${label}</span><span class="mcells" aria-hidden="true">${cells(bits)}</span><span class="sr-only">${esc(monthRanges(bits))}</span></div>`).join('\n        ')}
      </div>
      ${p.groups && p.groups.length > 1 ? `<div class="mtypes" aria-label="Timings by type">
        <p class="mtypes-head">By type <span class="mtypes-key"><i class="k-s"></i>sow or plant <i class="k-h"></i>harvest</span></p>
        ${p.groups.map((g) => { const sow = orBits(g.cal.i, g.cal.o); return `<a class="mtype" href="#type-${g.slug}" data-ti="${g.cal.i}" data-to="${g.cal.o}" data-th="${g.cal.h}"><span class="mlabel">${esc(g.short)}</span><span class="mcells" aria-hidden="true">${[...sow].map((b, k) => `<i class="${b === '1' ? 's' : ''}${g.cal.h[k] === '1' ? ' h' : ''}" data-m="${k}"></i>`).join('')}</span><span class="sr-only">${monthRanges(sow) ? `Sow or plant ${esc(monthRanges(sow))}. ` : ''}${monthRanges(g.cal.h) ? `Harvest ${esc(monthRanges(g.cal.h))}.` : ''}</span></a>`; }).join('\n        ')}
      </div>` : ''}
      ${regionBar()}
    </div>
    <p class="garden-add-row"><button type="button" class="btn-garden" data-garden-add="${p.id}" data-name="${esc(p.name)}" hidden>+ Add ${esc(p.name)} to my garden</button> <a class="garden-link" href="/my-garden/" hidden>Open my garden</a></p>
    <p class="pt-sizes muted">Suits: ${p.sizes.map((id) => esc(sizeMap.get(id).short)).join(', ')}.</p>
  </div>
</section>`;
}



/* Which crops each pest or problem affects, found from the plants' "Watch out for" labels. */
const pestCrops = new Map(PESTS.map((p) => [p.id, new Set(p.crops || [])]));
for (const p of PLANTS) for (const label of p.pests) { const e = pestForLabel(label); if (e) pestCrops.get(e.id).add(p.id); }
const pestMap = new Map(PESTS.map((p) => [p.id, p]));
const pestKind = new Map(PEST_KINDS.map((k) => [k.id, k]));

/* Care tasks: expand "4-8", "11-2" or "4,9" into a 12-character 0/1 string. */
function careBits(spec) {
  const bits = Array(12).fill('0');
  for (const part of String(spec).split(',')) {
    const m = part.trim().match(/^(\d{1,2})(?:-(\d{1,2}))?$/);
    if (!m) return null;
    const from = Number(m[1]); const to = m[2] ? Number(m[2]) : from;
    if (from < 1 || from > 12 || to < 1 || to > 12) return null;
    for (let k = from; ; k = (k % 12) + 1) { bits[k - 1] = '1'; if (k === to) break; }
  }
  return bits.join('');
}
const careFor = (id) => (CARE[id] || []).map(([spec, text]) => [careBits(spec), text]);

/* ---------- pages ---------- */
const FULL_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function buildHome() {
  const rank = { Easy: 0, Medium: 1, Hard: 2 };
  const byEase = [...PLANTS].sort((x, y) => rank[x.difficulty] - rank[y.difficulty] || x.name.localeCompare(y.name, 'en-GB'));
  const nowMonth = new Date().getMonth();
  const HERB_IDS = new Set([...HERBS, ...MORE_HERBS].map((p) => p.id).concat(['chives', 'sorrel']));
  const common = new Set(SIZES.flatMap((z) => z.grow));
  const sizeAttr = (p) => p.sizes.join(' ');
  const sowNote = (p, m) => (CALENDAR[p.id].o[m] === '1' ? 'Sow or plant outside' : 'Sow indoors');
  const sowLi = (p, m) => { const ts = typesNow(p, ['i', 'o'], m); const where = ts.length ? (ts.some((g) => g.cal.o[m] === '1') ? 'plant outside' : 'sow indoors') : ''; return `<li class="mf-li${kh(p)}" data-sizes="${sizeAttr(p)}"><a class="mf-item" href="${typeHref(p, ts)}">${plantImg(p)}<span><strong>${esc(p.name)}</strong><span>${ts.length ? `${esc(typeLabel(ts).charAt(0).toUpperCase() + typeLabel(ts).slice(1))} &middot; ${where}` : sowNote(p, m)}</span></span></a></li>`; };
  const monthPanels = FULL_MONTHS.map((name, m) => {
    const sow = byEase.filter((p) => CALENDAR[p.id].i[m] === '1' || CALENDAR[p.id].o[m] === '1')
      .sort((x, y) => (PHOTOS.has(y.id) - PHOTOS.has(x.id)) || (common.has(y.id) - common.has(x.id)) || rank[x.difficulty] - rank[y.difficulty] || x.name.localeCompare(y.name, 'en-GB'));
    const harvestIds = new Set(PLANTS.filter((p) => CALENDAR[p.id].h[m] === '1').map((p) => p.id));
    const cook = RECIPES.map((r) => ({ r, hit: r.uses.filter((u) => harvestIds.has(u)).length, pop: r.uses.filter((u) => harvestIds.has(u) && common.has(u)).length }))
      .filter((x) => x.hit > 0)
      .sort((x, y) => y.pop - x.pop || y.hit - x.hit || x.r.title.localeCompare(y.r.title, 'en-GB'))
      .slice(0, 3).map((x) => x.r);
    const keep = PLANTS.filter((p) => harvestIds.has(p.id) && !HERB_IDS.has(p.id) && STORAGE[p.id] && STORAGE[p.id].length)
      .sort((x, y) => (PHOTOS.has(y.id) - PHOTOS.has(x.id)) || (common.has(y.id) - common.has(x.id)) || x.name.localeCompare(y.name, 'en-GB'))
      .slice(0, 3);
    const keepWay = (p) => STORAGE[p.id].find(([w]) => /cool store|leave in the ground|cure/i.test(w)) || STORAGE[p.id][0];
    const cookCards = cook.map((r) => `<li><a class="mf-recipe" href="/recipes/${r.id}/"><strong>${esc(r.title)}</strong><span>Uses ${esc(joinAnd(r.uses.slice(0, 3).map((u) => lower(plantMap.get(u).name))))}</span></a></li>`).join('');
    const keepCards = keep.map((p) => { const [way, , keeps] = keepWay(p); return `<li class="${kh(p).trim()}"><a class="mf-item" href="/plants/${p.id}/#usage-and-storage">${plantImg(p)}<span><strong>${esc(p.name)}</strong><span>${esc(way)} &middot; ${esc(keeps)}</span></span></a></li>`; }).join('');
    return `<div class="month-panel" data-month-panel="${m}" data-month-label="${name}"${m === nowMonth ? '' : ' hidden'}>
    <div class="mf-grid">
      <details class="mf-col" data-mf-col open>
        <summary class="mf-sum"><h3 class="mf-step"><span class="mf-num" aria-hidden="true">1</span>Plant now</h3><svg class="mf-chev" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></summary>
        <div class="mf-body">
        <ul class="mf-list" data-mf-sow>${sow.map((p) => sowLi(p, m)).join('')}</ul>
        <p class="mf-empty muted" data-mf-empty${sow.length ? ' hidden' : ''}>Nothing to sow this month. A good time to plan and tidy.</p>
        <a class="mf-more" href="/what-to-sow/${monthSlug(m)}/">All <span data-mf-count>${sow.length}</span> to sow in ${name} &rarr;</a>
        </div>
      </details>
      <details class="mf-col" data-mf-col open>
        <summary class="mf-sum"><h3 class="mf-step"><span class="mf-num" aria-hidden="true">2</span>Cook what&rsquo;s ready</h3><svg class="mf-chev" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></summary>
        <div class="mf-body">
        <ul class="mf-list">${cookCards}</ul>
        ${cook.length ? '' : '<p class="mf-empty muted">Little to pick this month. Try a recipe from the store cupboard.</p>'}
        <a class="mf-more" href="/recipes/">All ${RECIPES.length} recipes &rarr;</a>
        </div>
      </details>
      <details class="mf-col" data-mf-col open>
        <summary class="mf-sum"><h3 class="mf-step"><span class="mf-num" aria-hidden="true">3</span>Keep the surplus</h3><svg class="mf-chev" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></summary>
        <div class="mf-body">
        <ul class="mf-list">${keepCards}</ul>
        ${keep.length ? '' : '<p class="mf-empty muted">Use up what you stored earlier in the year.</p>'}
        <a class="mf-more" href="/what-to-preserve/${monthSlug(m)}/">What to preserve in ${name} &rarr;</a>
        </div>
      </details>
    </div>
  </div>`;
  }).join('\n  ');

  const heroPhotos = ['tomato', 'strawberry', 'courgette', 'potato'].map((id) => { const p = plantMap.get(id); const ph = PHOTOS.get(id); return p && ph ? `<a href="/plants/${id}/" tabindex="-1"><img src="${ph.small}" width="240" height="240" alt="" loading="eager" decoding="async"><span>${esc(p.name)}</span></a>` : ''; }).join('\n  ');
  const popular = ['tomato', 'potato', 'strawberry', 'courgette', 'bean', 'carrot', 'garlic', 'broad-bean'].map((id) => plantMap.get(id)).filter(Boolean);
  const popImg = (p) => { const ph = PHOTOS.get(p.id); return ph ? `<img src="${ph.small}" width="480" height="360" alt="" loading="lazy" decoding="async">` : `<img class="pop-ill" src="/img/plants/${p.id}.svg" width="480" height="360" alt="" loading="lazy">`; };
  const popularCards = popular.map((p) => `<a href="/plants/${p.id}/" class="pop-card2${kh(p)}">${popImg(p)}<strong>${esc(p.name)}</strong><span>${esc(p.difficulty)} &middot; from ${esc(lower(sizeMap.get(minSize(p)).short))}</span></a>`).join('\n  ');
  const featuredRecipes = ['summer-pudding', 'pizza-margherita', 'butternut-squash-soup', 'apple-blackberry-crumble'].map((id) => RECIPES.find((r) => r.id === id)).filter(Boolean);
  const recipeCards = featuredRecipes.map((r) => `<a href="/recipes/${r.id}/" class="card card-link">
    <h3>${esc(r.title)}</h3>
    <p class="muted card-meta">${esc(r.time)} &middot; ${esc(servesText(r.serves))}</p>
    <p class="card-tags">${r.uses.slice(0, 3).map((u) => { const p = plantMap.get(u); return `<span class="tag${kh(p)}">${esc(p.name)}</span>`; }).join('')}</p>
  </a>`).join('\n  ');
  const easyCount = PLANTS.filter((p) => p.difficulty === 'Easy').length;

  const tomatoPhoto = PHOTOS.get('tomato');
  const heroPhoto = tomatoPhoto ? `<div class="hero-photo"><img src="${tomatoPhoto.src}" width="560" height="440" alt="${esc(tomatoPhoto.alt)}" fetchpriority="high" decoding="async"></div>` : '';
  const startImg = (id) => { const ph = PHOTOS.get(id); return ph ? `<img src="${ph.src}" width="400" height="220" alt="" loading="lazy" decoding="async">` : `<img src="/img/plants/${id}.svg" width="400" height="220" alt="" loading="lazy">`; };
  const kidsCards = KID_PROJECTS.map((k) => `<a class="kid-mini" href="/kids/#${k.id}"><span class="kid-emoji" aria-hidden="true">${k.emoji}</span><strong>${esc(k.title)}</strong><span>${esc(k.wait)}</span></a>`).join('\n    ');
  const kidsHomeBlock = `<section class="kids-home" aria-label="Kids mode">
  <div class="kids-hero">
    <p class="kids-sparkle" aria-hidden="true">🌱 ☀️ 🐛 🌻 🍓</p>
    <p class="kids-title">Let’s grow something amazing!</p>
    <p>Plant a seed, watch it grow, and then eat what you grew. Pick a project and get your hands dirty!</p>
    <p class="kids-actions"><a class="btn-big" href="/kids/#projects">Pick a project</a> <a class="btn-big alt" href="/kids/#recipes">Yummy recipes</a></p>
  </div>
  <div class="kid-mini-grid">
    ${kidsCards}
  </div>
  <p class="muted small-note">Grown-ups: these projects need a helper. Read the <a href="/kids/#grownups">safety notes</a>.</p>
</section>`;
  const sizeOpts = SIZES.map((z) => `<option value="${z.id}"${z.id === 'small' ? ' selected' : ''}>${esc(lower(z.short))}</option>`).join('');
  const zoneOpts = ZONES.map((zn) => `<option value="${zn.id}" data-off="${zn.off}">${esc(zn.short.replace(/^(South|Central|Northern)\b/, (w) => w.toLowerCase()))}</option>`).join('');
  const tabBtn = (k, label) => `<button type="button" role="tab" class="mf-tab" data-mf-tab="${k}" aria-selected="${k === 0}">${label}</button>`;
  const g = gardenData();
  const body = `
${kidsHomeBlock}
<section class="hero hero3">
 <div class="hero-copy">
  <h1>Grow your own food, whatever your space.</h1>
  <p class="hero-sub">What to plant, cook and store this month, timed for UK gardens.</p>
  <form class="hero-find" action="/plants/" method="get" role="search">
    <label class="sr-only" for="heroSearch">Search the plant guide</label>
    <input type="search" id="heroSearch" name="q" placeholder="Search ${PLANTS.length} crops" autocomplete="off">
    <button type="submit" class="btn">Search</button>
  </form>
 </div>
 ${heroPhoto ? heroPhoto.replace('</div>', `<p class="hero-stat"><strong>${PLANTS.length}</strong><span>crops &middot; ${RECIPES.length} recipes<br>timed for the UK</span></p></div>`) : ''}
</section>

<a class="start-link" href="/beginners/"><span><strong>New to growing?</strong><span>Start with ${easyCount} easy crops and a 7-step guide</span></span><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg></a>

<section class="book-banner" aria-labelledby="bookTitle">
  <div class="book-cover" aria-hidden="true"><span class="bc-leaf">&#127793;</span><span class="bc-title">Homegrown<br>Plate</span><span class="bc-sub">Grow &middot; Cook &middot; Store</span></div>
  <div class="book-copy">
    <p class="book-kicker">The Homegrown Plate book</p>
    <h2 id="bookTitle">Grow it, cook it, keep it, in one book</h2>
    <p>Easy guides to 20 popular crops plus chillies and herbs, with three recipes for each and simple storage tips. Out now in paperback and on Kindle, and a lovely gift for anyone who grows.</p>
    <a class="btn book-btn" href="${BOOK_URL}" target="_blank" rel="noopener">Get the book on Amazon</a>
  </div>
</section>

<section class="month-flow" data-month-flow data-garden="/assets/garden-data.json?v=${g.ver}" data-tab="0" aria-labelledby="mfTitle">
 <div class="wrap-inner">
  <div class="mf-head">
    <div>
      <p class="mf-for"><span data-mf-for>For a small garden, with typical dates for central England</span> <button type="button" class="link-btn mf-change" data-open-prefs>Change</button></p>
      <h2 id="mfTitle">Your <span data-mf-month>${FULL_MONTHS[nowMonth]}</span></h2>
    </div>
    <div class="mf-nav">
      <button type="button" class="mf-arrow" data-mf-prev aria-label="Previous month" hidden><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg></button>
      <button type="button" class="mf-arrow" data-mf-next aria-label="Next month" hidden><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg></button>
    </div>
  </div>
  <div class="mf-tabs" role="tablist" aria-label="This month">${tabBtn(0, 'Plant')}${tabBtn(1, 'Cook')}${tabBtn(2, 'Keep')}</div>
  ${monthPanels}
 </div>
</section>

<section class="popular">
<div class="sec-head"><h2>Popular crops</h2><a href="/plants/">Browse all ${PLANTS.length} &rarr;</a></div>
<div class="pop-grid2">
  ${popularCards}
</div>
</section>
`;
  addPage({
    path: '/', section: 'home', fullTitle: true, body,
    title: `${SITE_NAME}: grow your own food in any size of garden`,
    description: `Grow your own food on a balcony, patio or allotment. UK sowing and harvesting guides, a planting calendar, storage tips and ${RECIPES.length} recipes for ${PLANTS.length} crops.`,
    ld: [{ '@context': 'https://schema.org', '@type': 'WebSite', name: SITE_NAME, url: `${SITE}/`, potentialAction: { '@type': 'SearchAction', target: `${SITE}/plants/?q={search_term_string}`, 'query-input': 'required name=search_term_string' } }],
  });
}

let gardenMemo = null;
function gardenData() {
  if (gardenMemo) return gardenMemo;
  const data = {
    plants: PLANTS.flatMap((p) => {
      const base = { k: KID_HIDE.has(p.id) ? 1 : 0, id: p.id, n: p.name, q: lower(`${p.name} ${akaText(p)}`), e: p.emoji, d: p.difficulty, i: CALENDAR[p.id].i, o: CALENDAR[p.id].o, h: CALENDAR[p.id].h, img: PHOTOS.get(p.id)?.small || `/img/plants/${p.id}.svg`, s: p.sizes, c: careFor(p.id), tm: TIMINGS[p.id] };
      if (p.groups && p.groups.length > 1) base.t = p.groups.map((g) => ({ s: g.slug, n: g.short, i: g.cal.i, o: g.cal.o, h: g.cal.h }));
      /* Each type can also be added on its own, as "<crop>--<type>" */
      const types = p.groups && p.groups.length > 1 ? p.groups.map((g) => ({ ...base, t: undefined, id: `${p.id}--${g.slug}`, b: p.id, v: 1, n: `${p.name}: ${lowerFirst(g.short)}`, i: g.cal.i, o: g.cal.o, h: g.cal.h, a: `type-${g.slug}`, tm: { ...TIMINGS[p.id], ...TYPE_TIMINGS[`${p.id}--${g.slug}`] } })) : [];
      return [base, ...types];
    }),
    recipes: RECIPES.map((r) => ({ id: r.id, t: r.title, m: r.time, u: r.uses })),
    wk: WEEKEND_JOBS.map((jobs) => jobs.map(([tag, text, half = 0]) => [tag, text, half])), /* general UK jobs by month: [tag, text, half] */
  };
  const json = JSON.stringify(data);
  gardenMemo = { json, ver: createHash('sha1').update(json).digest('hex').slice(0, 8) };
  return gardenMemo;
}
let zonesMemo = null;
function zonesData() {
  if (zonesMemo) return zonesMemo;
  const json = JSON.stringify({ zones: ZONES.map(({ id, short, name, off }) => ({ id, short, name, off })), areas: AREA_ZONE });
  zonesMemo = { json, ver: createHash('sha1').update(json).digest('hex').slice(0, 8) };
  return zonesMemo;
}
/* "Your location" bar. The site script unhides it and applies regional timings; without JavaScript the default dates stay. */
function regionBar(id = 'regionBar') {
  const g = gardenData(); const z = zonesData();
  return `<section class="region-bar" id="${id}" data-region-bar data-zones="/assets/zones.json?v=${z.ver}" data-garden="/assets/garden-data.json?v=${g.ver}" aria-label="Adjust dates for your location" hidden>
  <p class="region-status" aria-live="polite"><strong>Dates for your area.</strong> <span data-region-text>Showing typical dates for central England.</span> <button type="button" class="chip chip-reset" data-region-clear hidden>Reset</button></p>
  <details class="region-more" data-region-more><summary>Enter your postcode or choose a region</summary>
  <form class="region-form" data-region-form>
    <label for="${id}-pc">Your postcode</label>
    <input type="text" id="${id}-pc" inputmode="text" autocomplete="postal-code" maxlength="8" placeholder="For example EX4 or SW1A 1AA" data-region-pc>
    <button type="submit" class="btn">Adjust dates</button>
  </form>
  <p class="muted small-note" data-region-msg>Only the first letters of your postcode are used, and they are saved in this browser only. Nothing is sent anywhere.</p>
  <div class="region-manual">
    <label for="${id}-zone">Or choose your region</label><br>
    <select id="${id}-zone" data-region-zone>
      <option value="">Choose a region</option>
      ${ZONES.map((zn) => `<option value="${zn.id}" data-off="${zn.off}">${esc(zn.name)}</option>`).join('\n      ')}
    </select>
  </div>
  </details>
</section>`;
}

function buildMyGarden() {
  const { json, ver } = gardenData();
  writeFileSync(join(DIST, 'assets', 'garden-data.json'), json);
  writeFileSync(join(DIST, 'assets', 'zones.json'), zonesData().json);
  const pin = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>';
  const body = `
<h1>My Garden</h1>
<p class="lead">What to do this week for the crops you grow.</p>
<noscript><p class="empty">My Garden needs JavaScript. You can still browse the <a href="/calendar/">planting calendar</a> and the <a href="/plants/">plant guide</a>.</p></noscript>
<div id="myGarden" class="g-app" data-src="/assets/garden-data.json?v=${ver}" data-zones="/assets/zones.json?v=${zonesData().ver}" hidden>
  <div class="g-setup">
    <span class="g-setup-text">${pin}<span id="gSetupText">Typical dates for central England</span></span>
    <button type="button" class="link-btn g-setup-change" id="gSetupChange" data-open-prefs aria-label="Change your area and garden size">Change</button>
  </div>
  <div class="tabs g-tabs" role="tablist" aria-label="My Garden">
    <button type="button" role="tab" class="tab" id="tab-coming" aria-controls="panel-coming" data-tab="coming">Coming up</button>
    <button type="button" role="tab" class="tab" id="tab-crops" aria-controls="panel-crops" data-tab="crops">My crops <span class="count" id="gTabCount"></span></button>
  </div>

  <div role="tabpanel" id="panel-coming" aria-labelledby="tab-coming" data-tabpanel="coming" hidden>
    <section class="g-section" id="gWeek" aria-labelledby="gWeekTitle">
      <div class="g-head"><h2 id="gWeekTitle">This week</h2><span class="muted" id="gWeekRange"></span></div>
      <ul class="g-jobs" id="gWeekJobs"></ul>
      <div class="g-nocrops" id="gNoCrops" hidden><p>Add the crops you grow and their jobs will show here, with dates for your area.</p><button type="button" class="btn-small" data-go-tab="crops">Add your crops</button></div>
    </section>
    <section class="g-best" id="gBest" aria-label="Best days for these jobs">
      <div class="wk-personal card" id="wkPersonal" data-garden="/assets/garden-data.json?v=${ver}" data-title="Best days for these jobs" hidden aria-live="polite"></div>
      <div class="g-locked" id="wkCta" data-locked hidden></div>
      <div id="wkGeneric" data-compact data-keep-hidden hidden>
${wkSections()}
      </div>
    </section>
    <section class="g-section" id="gMonth" aria-labelledby="gMonthTitle">
      <h2 id="gMonthTitle"></h2>
      <ul class="g-jobs" id="gJobs"></ul>
      <p class="muted" id="gMonthEmpty" hidden></p>
      <div class="g-month-nav">
        <button type="button" class="g-month-btn" id="gPrev"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg><span id="gPrevName"></span></button>
        <button type="button" class="g-month-btn" id="gNext"><span id="gNextName"></span><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg></button>
      </div>
      <p class="g-month-lock" id="gMonthLock" role="status" hidden>Looking ahead to other months comes with a free account, and your garden is then saved on every device. <a href="/account/#create">Create a free account</a></p>
      <p class="g-today-row"><button type="button" class="link-btn" id="gToday" hidden>Back to this month</button></p>
      <p><a href="/my-year-plan/">See your year plan</a></p>
      <p class="muted small-note">Tick jobs off as you go. Dates follow typical conditions for your area, so go by your weather and how the plants look too.</p>
    </section>
    <section class="g-section" aria-labelledby="gRecipeTitle">
      <h2 id="gRecipeTitle">Cook what you&rsquo;re picking</h2>
      <div class="grid g-recipes" id="gRecipes"></div>
    </section>
  </div>

  <div role="tabpanel" id="panel-crops" aria-labelledby="tab-crops" data-tabpanel="crops" hidden>
    <section class="starter" id="gStarter" aria-labelledby="gStarterTitle" hidden>
      <div class="starter-head">
        <h2 id="gStarterTitle">New here? Start with 5 easy crops</h2>
        <p class="starter-line">Picked for a <label class="sr-only" for="gStarterSize">Garden size</label><select id="gStarterSize">${SIZES.map((z) => `<option value="${z.id}"${z.id === 'small' ? ' selected' : ''}>${esc(lower(z.short))}</option>`).join('')}</select> and easy to grow. You can add or remove crops any time.</p>
      </div>
      <ul class="starter-list" id="gStarterList"></ul>
      <p class="starter-actions"><button type="button" class="btn" id="gStarterAdd">Add these 5 crops</button><span class="muted">or search for your own below</span></p>
    </section>
    <p class="starter-done" id="gStarterDone" role="status" hidden></p>
    <div class="g-crops-layout">
      <div class="g-crops-col">
        <ul class="g-crops" id="gSelected"></ul>
        <button type="button" class="chip chip-reset" id="gClear" hidden>Clear my garden</button>
      </div>
      <section class="card g-add" aria-labelledby="gPickTitle">
        <div class="g-add-head"><h2 id="gPickTitle">Add a crop</h2><span class="muted" id="gFreeText"></span></div>
        <p class="g-full-note" id="gFreeNote" hidden></p>
        <label class="sr-only" for="gSearch">Search crops to add</label>
        <input type="search" id="gSearch" placeholder="Search ${PLANTS.length} crops, for example tomato" autocomplete="off">
        <p class="muted small-note" id="gHint">Popular crops:</p>
        <ul class="garden-results" id="gResults"></ul>
      </section>
    </div>
  </div>
  <p class="muted acct-saved" data-acct-saved hidden>&#10003; Your garden is saved to your account. <a href="/account/">Account</a></p>
</div>
<script src="/assets/weekend.js?v=${assetVersion['weekend.js']}" defer></script>`;
  addPage({
    path: '/my-garden/', section: 'garden', body, title: 'My Garden: jobs for your own crops, week by week',
    description: 'Add the crops you grow and get a checklist of what to sow, plant and harvest each month, plus recipes for what is ready. Free to start, no sign-up needed.',
    crumbs: [['Home', '/'], ['My Garden', '/my-garden/']],
  });
}

function buildSizes() {
  const body = `
<h1>Garden Sizes</h1>
<p class="lead">Whatever space you have, there is something you can grow. Choose your garden size for tailored advice.</p>
<div class="grid">
  ${SIZES.map((s) => `<div class="card size-card ${s.cls}">
    <h3>${esc(s.title)}</h3>
    <p class="muted">${esc(s.desc)}</p>
    <p><strong>Good crops:</strong><br>${s.grow.slice(0, 6).map((id) => plantLink(plantMap.get(id))).join('')}</p>
    <p class="card-meta muted">${cropsForSize(s).length} crops suit this space</p>
    <a href="/sizes/${s.id}/">Full guide &rarr;</a>
  </div>`).join('\n  ')}
</div>`;
  addPage({
    path: '/sizes/', section: 'sizes', body, title: 'Garden Sizes: what to grow in your space',
    description: 'Find out what to grow on a balcony, in a small garden, a medium garden or an allotment, with tips and crop recommendations for each.',
    crumbs: [['Home', '/'], ['Garden Sizes', '/sizes/']],
  });

  for (const s of SIZES) {
    const crops = cropsForSize(s);
    const detail = `
<a class="back" href="/sizes/">&larr; All garden sizes</a>
<h1>${esc(s.title)}</h1>
<p class="lead">${esc(s.desc)}</p>
<h2>Top tips for this space</h2>
<ul class="tips">${s.tips.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
<h2>Recommended crops (${crops.length})</h2>
<p><a href="/plants/?size=${s.id}">Filter the Plant Guide for this garden size &rarr;</a></p>
<div class="grid">
  ${crops.map((p) => `<div class="card${kh(p)}">${plantImg(p)}<h3>${esc(p.name)}</h3><span class="tag">${esc(p.difficulty)}</span><span class="tag warm">${esc(sunLevel.get(minSun(p)).label)}</span><span class="tag blue">${esc(sizeMap.get(minSize(p)).short)}</span><p class="muted card-note">${esc(p.facts.find(([l]) => l === 'Sow')?.[1] || p.sunText)}</p><a href="/plants/${p.id}/">Grow ${esc(p.name)} &rarr;</a></div>`).join('\n  ')}
</div>`;
    addPage({
      path: `/sizes/${s.id}/`, section: 'sizes', body: detail,
      title: `${s.title}: what to grow`,
      description: `${s.desc} ${crops.length} recommended crops with tips for this space.`,
      crumbs: [['Home', '/'], ['Garden Sizes', '/sizes/'], [s.title, `/sizes/${s.id}/`]],
    });
  }
}

const paras = (arr) => arr.map((t) => `<p>${esc(t)}</p>`).join('\n');
const tipsList = (arr, heading = 'Top tips') =>
  arr && arr.length ? `<h3>${heading}</h3>\n<ul class="tips">${arr.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : '';
const factRows = (rows) => `<div class="info-row">\n  ${rows.map(([l, v]) => `<div>${esc(l)}</div><div>${esc(v)}</div>`).join('\n  ')}\n</div>`;
const accordion = (id, title, inner, open = false) => `<details class="acc" id="${id}"${open ? ' open' : ''}>
  <summary>${esc(title)}</summary>
  <div class="acc-body">
${inner}
  </div>
</details>`;
const chip = (group, value, label, pressed = false) =>
  `<button type="button" class="chip" data-filter="${group}" data-value="${value}" aria-pressed="${pressed}">${label}</button>`;

/* Tiles show the minimum a crop needs: the shadiest level it tolerates and the smallest garden it suits. */
const minSun = (p) => [...SUN_LEVELS].reverse().find((s) => p.sun.includes(s.id)).id;
const minSize = (p) => SIZES.find((s) => p.sizes.includes(s.id)).id;
const DIFFICULTIES = [['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']];

function careSection(p) {
  const tasks = careFor(p.id);
  if (!tasks.length) return '';
  const rows = tasks.map(([bits, text]) => `<li data-bits="${bits}"><span class="care-when">${esc(monthRanges(bits))}</span> ${esc(text)}</li>`).join('\n  ');
  return accordion('care-h', 'Care through the year', `<ul class="care-ul">
  ${rows}
</ul>`);
}


/* Meta description that is specific to each crop: when to sow and harvest, and how hard it is. */
function plantDescription(p, cal) {
  const MONTH = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|Late|Early|Mid|All year)/;
  const sowFact = p.facts.find(([l]) => l === 'Sow')?.[1].replace(/\.$/, '').trim();
  /* Turn the "Sow" fact into a sentence that starts with the right verb: "Sow Mar–May.", "Plant crowns Mar–Apr." */
  const sowSentence = (t) => {
    if (!t) return '';
    t = t.replace(/;\s*seed /g, ', or sow seed ');
    const planting = t.match(/^(.+?), planting (.+)$/);
    if (planting) return `Plant ${planting[2]} ${planting[1]}.`;
    if (MONTH.test(t)) return `Sow ${t.replace(/^All year/, 'all year')}.`;
    if (/^(Fresh )?seed /i.test(t)) return `Sow ${lowerFirst(t)}.`;
    return `${t.charAt(0).toUpperCase()}${t.slice(1)}.`;
  };
  const sowFull = sowSentence(sowFact);
  const sowShort = sowSentence(sowFact && sowFact.split(/;|, or /)[0]);
  const h = monthRanges(cal.h);
  const harvest = !h ? '' : h === 'All year' ? 'Harvest all year round.' : `Harvest ${h}.`;
  const sun = p.sunText ? `Grows ${/^A /.test(p.sunText) ? 'on' : 'in'} ${lowerFirst(p.sunText).replace(/;\s*/g, ', ')}${/[.!]$/.test(p.sunText) ? '' : '.'}` : '';
  /* Shorter sun note for long descriptions; kept whole when it changes with the season ("full sun in spring, partial shade in summer"). */
  const sunShort = sun && (/ in (spring|summer|autumn|winter)\b/.test(sun) ? sun : `${sun.split(/[,;(]/)[0].replace(/[.\s]+$/, '')}.`);
  const lead = `How to grow ${titleName(p)} in the UK.`;
  const diff = `${p.difficulty} to grow.`;
  const join = (...xs) => xs.filter(Boolean).join(' ');
  return firstFit([
    join(lead, sowFull, harvest, diff, sun),
    join(lead, sowFull, harvest, diff, sunShort),
    join(lead, sowShort, harvest, diff, sun),
    join(lead, sowShort, harvest, diff, sunShort),
    join(lead, sowShort, harvest, diff),
    join(lead, sowShort, harvest),
  ]);
}
/* "Where to buy" box on crop pages with an affiliate shop (see src/data/affiliates.mjs). */
function buyBox(p) {
  const links = shopsFor(p.id);
  if (!links.length) return '';
  return `<aside class="buy-box" aria-label="Where to buy ${esc(lower(p.name))}">
<h2 class="buy-head">Buy ${esc(lower(p.name))} ${links.some(({ shop }) => shop.sells === 'seeds') ? 'seeds and plants' : 'plants'}</h2>
${links.map(({ shop, href }) => `<p>${esc(shop.blurb)}</p>
<p><a class="btn buy-btn" href="${esc(href)}" rel="sponsored nofollow noopener" target="_blank">Shop for ${esc(lower(p.name))} at ${esc(shop.name)}</a></p>`).join('\n')}
<p class="muted small-note">${links.length > 1 ? 'These are affiliate links' : 'This is an affiliate link'}: if you buy, we may earn a small commission at no extra cost to you. <a href="/affiliate-disclosure/">How this works</a>.</p>
</aside>`;
}

function buildPlants() {
  const FRUIT_IDS = new Set([...FRUIT, ...MORE_FRUIT].map((p) => p.id));
  const HERB_SET = new Set([...HERBS, ...MORE_HERBS].map((p) => p.id));
  const KINDS = [['veg', 'Vegetables'], ['fruit', 'Fruit'], ['herbs', 'Herbs and edible flowers']];
  const kindOf = (p) => (FRUIT_IDS.has(p.id) ? 'fruit' : HERB_SET.has(p.id) ? 'herbs' : 'veg');
  const card = (p) => `<a href="/plants/${p.id}/" class="card card-link${kh(p)}" data-plant data-sizes="${p.sizes.join(' ')}" data-sun="${p.sun.join(' ')}" data-diff="${esc(lower(p.difficulty))}" data-search="${esc(lower(`${p.name} ${akaText(p)} ${p.latin} ${(p.groups || []).map((g) => g.name).join(' ')}`))}">
    ${plantImg(p)}
    <h3>${esc(p.name)}${akaHtml(p)}</h3>
    <span class="tag">${esc(p.difficulty)}</span>
    <span class="tag warm">${esc(sunLevel.get(minSun(p)).label)}</span><span class="tag blue">${esc(sizeMap.get(minSize(p)).short)}</span>${p.groups && p.groups.length ? `<span class="badge-types">${p.groups.length} types</span>` : ''}
    <p class="muted card-note">${esc(p.facts.find(([l]) => l === 'Sow')?.[1] || p.sunText)}</p>
  </a>`;
  const groups = KINDS.map(([k, label]) => { const list = PLANTS.filter((p) => kindOf(p) === k); return `<section class="pg-group" data-pg-group aria-labelledby="pg-${k}">
  <h2 id="pg-${k}" class="pg-head">${label} <span class="pg-count" data-pg-count>${list.length}</span></h2>
  <div class="grid pg-grid">
  ${list.map(card).join('\n  ')}
  </div>
</section>`; }).join('\n');
  const sunChips = [chip('sun', 'any', 'Any sunlight', true), ...SUN_LEVELS.map((s) => chip('sun', s.id, `<span aria-hidden="true">${s.icon}</span> ${s.label}`))].join('\n      ');
  const sizeChips = [chip('size', 'any', 'Any size', true), ...SIZES.map((s) => chip('size', s.id, esc(s.short)))].join('\n      ');
  const diffChips = [chip('diff', 'any', 'Any difficulty', true), ...DIFFICULTIES.map(([id, label]) => chip('diff', id, label))].join('\n      ');
  const body = `
<h1>Plant Guide</h1>
<p class="lead">${PLANTS.length} crops for UK gardens, with advice on sowing, growing, harvesting and storing. Tell us your sunlight, space and experience to narrow the list.</p>
<div class="filter-panel pg-filters" id="plantFilters" hidden>
  <div class="pg-bar">
    <div class="filter-search"><label class="sr-only" for="plantSearch">Search crops by name</label><input type="search" id="plantSearch" placeholder="Search crops"></div>
    <button type="button" class="pg-filter-btn" id="pgFilterBtn" aria-expanded="false" aria-controls="pgFilterBody"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>Filters<span class="pg-badge" id="pgBadge" hidden></span></button>
  </div>
  <div class="pg-filter-body" id="pgFilterBody">
  <fieldset class="chip-group">
    <legend>Sunlight</legend>
      ${sunChips}
  </fieldset>
  <fieldset class="chip-group">
    <legend>Garden size</legend>
      ${sizeChips}
  </fieldset>
  <fieldset class="chip-group">
    <legend>Difficulty</legend>
      ${diffChips}
  </fieldset>
  <p class="muted small-note">${SUN_LEVELS.map((s) => `${s.label}: ${s.hint}`).join('. ')}. Many crops cope with more than one level, so they appear under each.</p>
  <p class="pg-done-row"><button type="button" class="btn pg-done" id="pgDone">Show crops</button></p>
  </div>
  <p class="filter-status pg-status"><span id="plantCount" aria-live="polite"></span> <button type="button" class="pg-clear" id="plantReset" hidden>Clear filters</button></p>
  <nav class="pg-jump" aria-label="Jump to a group">${KINDS.map(([k, label]) => `<a href="#pg-${k}">${label.split(' ')[0]}</a>`).join('')}</nav>
</div>
<div id="plantGrid">
${groups}
</div>
<div class="empty" id="plantEmpty" hidden>No crops match those filters. Try a different sunlight, garden size or difficulty.</div>`;
  addPage({
    path: '/plants/', section: 'plants', body, title: `Plant Guide: ${PLANTS.length} crops to grow in the UK`,
    description: `Detailed sowing, growing, harvesting and storage advice for ${PLANTS.length} crops that grow well in the UK. Filter by sunlight, garden size and difficulty.`,
    crumbs: [['Home', '/'], ['Plant Guide', '/plants/']],
  });

  /* Every crop gets exactly three related crops (src/data/related-crops.mjs). */
  for (const p of PLANTS) {
    const ids = RELATED_CROPS[p.id];
    if (!ids || ids.length !== 3) throw new Error(`related-crops.mjs: ${p.id} needs exactly 3 related crops`);
    for (const id of ids) if (!plantMap.has(id) || id === p.id) throw new Error(`related-crops.mjs: ${p.id} lists bad crop "${id}"`);
  }
  for (const id of Object.keys(RELATED_CROPS)) if (!plantMap.has(id)) throw new Error(`related-crops.mjs: unknown crop "${id}"`);
  const relImg = (c) => { const ph = PHOTOS.get(c.id); return ph ? `<img src="${ph.small}" width="480" height="360" alt="" loading="lazy" decoding="async">` : `<img class="pop-ill" src="/img/plants/${c.id}.svg" width="480" height="360" alt="" loading="lazy">`; };
  const relatedCrops = (p) => `<section class="related-crops${RELATED_CROPS[p.id].every((id) => KID_HIDE.has(id)) ? ' kid-hide' : ''}" aria-labelledby="also-grow"><h2 id="also-grow">You might also grow</h2><div class="related-crops-grid">${RELATED_CROPS[p.id].map((id) => plantMap.get(id)).map((c) => `<a href="/plants/${c.id}/" class="pop-card2${kh(c)}">${relImg(c)}<strong>${esc(c.name)}</strong><span>${esc(c.difficulty)} &middot; from ${esc(lower(sizeMap.get(minSize(c)).short))}</span></a>`).join('')}</div></section>`;

  for (const p of PLANTS) {
    const related = RECIPES.filter((r) => r.uses.includes(p.id));
    const cal = CALENDAR[p.id];

    const infoBody = [
      factRows([['Sunlight', p.sunText], ...p.facts.filter(([l]) => l !== 'Sow')]),
      paras(p.info),
      p.groups && p.groups.length
        ? `<h3>Types and varieties</h3>\n<p>${esc(p.groupsIntro || 'This crop is grown in different groups, which are sown and harvested at different times. Choose one or more to spread the harvest.')}</p>\n<div class="vgroups">${p.groups.map((g) => `<div class="vgroup" id="type-${g.slug}"><h4>${esc(g.name)}</h4><p class="vwhen">${esc(g.when)}</p><p>${esc(g.note)}</p><p>${g.varieties.map((v) => `<span class="tag">${esc(v)}</span>`).join('')}</p><button type="button" class="btn-type" data-garden-add="${p.id}--${g.slug}" data-name="${esc(g.short)}" hidden>+ Add this type</button></div>`).join('')}</div>`
        : `<h3>Varieties to try</h3>\n<p>${p.varieties.map((v) => `<span class="tag">${esc(v)}</span>`).join('')}</p>`,
    ].join('\n');
    /* Fruit planted bare-root in winter (and rhubarb crowns) points to the step-by-step bare-root guide. Strawberry runners go in late summer, so they are left out. */
    const bareRoot = p.id === 'rhubarb' || (FRUIT_IDS.has(p.id) && p.id !== 'strawberry' && /bare[- ]root/i.test(p.sow.p.join(' ')));
    const bareRootNote = bareRoot ? `<p>New to bare-root planting? Follow our step-by-step guide to <a href="/guides/planting-bare-root-fruit-trees-and-canes/">planting bare-root fruit trees, canes and bushes</a>.</p>` : '';
    const sowBody = [paras(p.sow.p), bareRootNote, tipsList(p.sow.tips)].filter(Boolean).join('\n');
    const growBody = [paras(p.grow.p), tipsList(p.grow.tips), `<h3>Watch out for</h3>\n<p>${p.pests.map((x) => { const e = pestForLabel(x); return e ? `<a class="tag red tag-link" href="/pests/${e.id}/">${esc(x)}</a>` : `<span class="tag red">${esc(x)}</span>`; }).join('')}</p>\n<p class="muted small-note">Tap a problem to see how to spot it and what to do. See all <a href="/pests/">pests and diseases</a>.</p>`].filter(Boolean).join('\n');
    const harvestBody = [paras(p.harvest.p), tipsList(p.harvest.tips)].filter(Boolean).join('\n');
    const storeBody = `<h3>Storing a surplus</h3>
<p>Too much ready at once? These are the main ways to keep ${esc(lower(p.name))} for later.</p>
<ul class="store-ul">
${STORAGE[p.id].map(([m, how, keeps]) => `<li><strong>${esc(m)}</strong> ${esc(how)} <span class="keeps">Good for: ${esc(keeps)}.</span></li>`).join('\n')}
</ul>
<p class="muted small-note">Storage times are a guide. Use clean jars and containers, and follow tested guidance for bottling or canning low-acid foods. If in doubt, throw it out.</p>`;
    const useBody = [paras(p.use.p), tipsList(p.use.tips), storeBody].join('\n');

    const toc = [['info', 'About'], ['how-to-sow', p.sowTitle || 'How to sow'], ['how-to-grow', 'How to grow'], ['how-to-harvest', 'How to harvest'], ['usage-and-storage', 'Use and storage'], ...(careFor(p.id).length ? [['care-h', 'Care through the year']] : []), ...(related.length ? [['cook', `Cook with ${lower(p.name)}`]] : []), ['also-grow', 'You might also grow']];
    const body2 = `
${growCard(p, cal)}
<div class="plant-body">
<nav class="plant-toc" aria-label="On this page"><strong>On this page</strong>${toc.map(([id, label]) => `<a href="#${id}">${esc(label)}</a>`).join('')}</nav>
<div class="plant-main">
<p class="acc-controls"><span class="acc-hint">Tap a section to open it</span><button type="button" class="acc-all" id="accToggle" hidden>Expand all</button></p>
${accordion('info', 'Info', infoBody, true)}
${buyBox(p)}
${accordion('how-to-sow', p.sowTitle || 'How to sow', sowBody + galleryHtml(p))}
${accordion('how-to-grow', 'How to grow', growBody)}
${accordion('how-to-harvest', 'How to harvest', harvestBody)}
${accordion('usage-and-storage', 'Usage and storage', useBody)}
${careSection(p)}
<p class="muted small-note">Timings are typical for the UK and vary with region, frost dates and variety. See the <a href="/calendar/">planting calendar</a> for every crop at a glance.</p>
${related.length ? accordion('cook', `Cook with ${lower(p.name)}`, `<ul class="cook-list">${related.map((r) => `<li><a href="/recipes/${r.id}/"><strong>${esc(r.title)}</strong><span>${esc(r.time)} &middot; ${esc(servesText(r.serves))}</span></a></li>`).join('')}</ul>`) : ''}
${relatedCrops(p)}
</div>
</div>`;
    QUICK_ANSWERS[`/plants/${p.id}/`] ||= plantQuick(p, cal);
    addPage({
      path: `/plants/${p.id}/`, section: 'plants', body: glossify(body2), ...withinTitle(plantPageTitle(p)), article: true,
      description: plantDescription(p, cal),
      crumbs: [['Home', '/'], ['Plant Guide', '/plants/'], [p.name, `/plants/${p.id}/`]],
      image: PHOTOS.get(p.id)?.src || '',
    });
  }
}

function buildPests() {
  const crops = (id) => [...pestCrops.get(id)].map((c) => plantMap.get(c)).filter(Boolean).sort((x, y) => x.name.localeCompare(y.name, 'en-GB'));
  const cards = PESTS.map((e) => {
    const n = pestCrops.get(e.id).size;
    return `<a href="/pests/${e.id}/" class="card card-link" data-pest data-kind="${e.kind}" data-search="${esc(lower(`${e.name} ${e.summary}`))}">
    <span class="tag ${e.kind === 'pest' ? 'red' : e.kind === 'disease' ? 'warm' : e.kind === 'wildlife' ? 'blue' : ''}">${esc(pestKind.get(e.kind).one)}</span>
    <h3>${esc(e.name)}</h3>
    <p class="muted card-note">${esc(e.summary)}</p>
    <p class="muted small-note">Affects ${n} ${n === 1 ? 'crop' : 'crops'}</p>
  </a>`;
  }).join('\n  ');
  const kindChips = [chip('kind', 'any', 'All', true), ...PEST_KINDS.map((k) => chip('kind', k.id, esc(k.label)))].join('\n      ');
  const body = `
<h1>Pests, Diseases and Problems</h1>
<p class="lead">${PESTS.length} common garden problems and how to deal with them, starting with the gentlest methods. Each crop's page links to the problems that affect it.</p>
<div class="filter-panel" id="pestFilters" hidden>
  <div class="filter-search"><label for="pestSearch">Search by name</label><input type="search" id="pestSearch" placeholder="For example: aphids, blight, slugs"></div>
  <fieldset class="chip-group">
    <legend>Type</legend>
      ${kindChips}
  </fieldset>
  <p class="filter-status"><span id="pestCount" aria-live="polite"></span> <button type="button" class="chip chip-reset" id="pestReset" hidden>Clear filters</button></p>
</div>
<div class="grid">
  ${cards}
</div>
<div class="empty" id="pestEmpty" hidden>No problems match that search. Try a different word or type.</div>
<p class="muted small-note">Advice here favours prevention, barriers, hand-picking and natural predators. If you choose to use a product, make sure it is approved for use in UK home gardens, follow the label exactly, and avoid spraying open flowers so bees are not harmed.</p>`;
  addPage({
    path: '/pests/', section: 'pests', body, title: 'Garden Pests, Diseases and Problems',
    description: `How to spot and deal with ${PESTS.length} common UK garden pests, diseases and growing problems, from aphids and slugs to blight, clubroot and bolting.`,
    crumbs: [['Home', '/'], ['Pests & Diseases', '/pests/']],
  });
  for (const e of PESTS) {
    const affected = crops(e.id);
    const list = (items) => `<ul class="tips">${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
    const body2 = `
<a class="back" href="/pests/">&larr; Pests and diseases</a>
<h1>${esc(e.name)}</h1>
<p><span class="tag ${e.kind === 'pest' ? 'red' : e.kind === 'disease' ? 'warm' : e.kind === 'wildlife' ? 'blue' : ''}">${esc(pestKind.get(e.kind).one)}</span> <span class="muted">${esc(e.summary)}</span></p>
<h2>What to look for</h2>
<p>${esc(e.spot)}</p>
<p><strong>When:</strong> ${esc(e.when)}</p>
<h2>How to prevent it</h2>
${list(e.prevent)}
<h2>How to deal with it</h2>
${list(e.control)}
${affected.length ? `<h2>Crops it affects</h2>
<p class="card-tags">${affected.map(plantLink).join('')}</p>` : ''}
<p class="muted small-note">If you choose to use any treatment, use only products approved for UK home gardens, follow the label and avoid spraying open flowers. See all <a href="/pests/">pests and diseases</a>.</p>`;
    addPage({
      path: `/pests/${e.id}/`, section: 'pests', body: body2, ...withinTitle(pestPageTitle(e.name)), article: true,
      description: firstFit([
        `${e.summary} How to spot, prevent and treat ${lowerFirst(e.name)} in a UK garden.`,
        `${e.summary} How to spot, prevent and treat ${lowerFirst(e.name).replace(/\s*\(.*\)$/, '')} in a UK garden.`,
        `${e.summary} How to spot, prevent and treat ${lowerFirst(e.name).replace(/\s*\(.*\)$/, '')}.`,
        `${e.summary} How to spot, prevent and treat it.`,
        e.summary,
      ]),
      crumbs: [['Home', '/'], ['Pests & Diseases', '/pests/'], [e.name, `/pests/${e.id}/`]],
    });
  }
}


/* "Grow it yourself" panel on each recipe, built from the calendar and storage data. */
function recipeGrowBlock(r, crops) {
  const when = (bits) => monthRanges(bits);
  const rows = crops.map((p) => {
    const c = CALENDAR[p.id];
    const sow = [c.i.includes('1') ? `indoors ${when(c.i)}` : '', c.o.includes('1') ? `outside ${when(c.o)}` : ''].filter(Boolean).join(', ');
    const h = when(c.h);
    return `<li class="${KID_HIDE.has(p.id) ? 'kid-hide' : ''}"><a href="/plants/${p.id}/"><strong>${esc(p.name)}</strong></a>: ${sow ? `sow ${sow}` : 'plant when the soil is workable'}${h ? `; harvest ${h}` : ''}. ${esc(p.difficulty)} to grow. <a href="/plants/${p.id}/#how-to-sow">How to sow ${esc(lower(p.name))}</a></li>`;
  }).join('\n');
  let together = '';
  if (crops.length > 1) {
    const both = [...Array(12).keys()].map((m) => (crops.every((p) => CALENDAR[p.id].h[m] === '1') ? '1' : '0')).join('');
    const span = when(both);
    together = span
      ? `<p>The home-grown ingredients here are all ready to pick at the same time in ${esc(span)}, so that is the easiest time to cook it fresh.</p>`
      : '<p>These crops are not all ready at the same time. Freeze, dry or store one of them so you can make this when the others are in season.</p>';
  }
  const keep = crops.filter((p) => STORAGE[p.id] && STORAGE[p.id].length).map((p) => {
    const [method, how, keeps] = STORAGE[p.id][0];
    return `<li class="${KID_HIDE.has(p.id) ? 'kid-hide' : ''}"><a href="/plants/${p.id}/#usage-and-storage"><strong>${esc(p.name)}</strong></a>: ${esc(lower(method))}. ${esc(how)} Good for: ${esc(keeps)}.</li>`;
  }).join('\n');
  return `<h2>Grow it yourself</h2>
<ul>
${rows}
</ul>
${together}${keep ? `\n<h3>Too much to use at once?</h3>\n<ul class="store-ul">\n${keep}\n</ul>\n<p class="muted small-note">Timings are typical for the UK and vary by region. Storage times are a guide.</p>` : ''}`;
}
/* Recipe pictures for Google and link previews: a dish photo in src/photos/recipes/<id>.jpg (png, webp)
   if there is one, otherwise the card made by tools/make-recipe-cards.mjs. */
const RECIPE_PHOTO_DIR = join(ROOT, 'src/photos/recipes');
function recipeImage(r) {
  mkdirSync(join(DIST, 'img/recipes'), { recursive: true });
  const ext = ['jpg', 'jpeg', 'png', 'webp'].find((e) => existsSync(join(RECIPE_PHOTO_DIR, `${r.id}.${e}`)));
  if (ext) {
    cpSync(join(RECIPE_PHOTO_DIR, `${r.id}.${ext}`), join(DIST, 'img/recipes', `${r.id}.${ext}`));
    return { src: `/img/recipes/${r.id}.${ext}`, photo: true, alt: photoMeta[`recipe:${r.id}`]?.alt || r.title };
  }
  const card = join(RECIPE_PHOTO_DIR, 'cards', `${r.id}.png`);
  if (!existsSync(card)) { console.log(`Note: recipe ${r.id} has no picture. Run "node tools/make-recipe-cards.mjs".`); return null; }
  cpSync(card, join(DIST, 'img/recipes', `${r.id}.png`));
  return { src: `/img/recipes/${r.id}.png`, photo: false };
}

function buildRecipes() {
  const withRecipes = PLANTS.filter((p) => RECIPES.some((r) => r.uses.includes(p.id)));
  const cards = RECIPES.map((r) => {
    const cat = RECIPE_CATEGORY_OF.get(r.id);
    const diets = recipeDiets(r);
    const health = recipeHealth(r, recipeNutrition(r).values, cat);
    return `<a href="/recipes/${r.id}/" class="card card-link" data-recipe data-uses="${r.uses.join(' ')}" data-cat="${cat}" data-cuisine="${RECIPE_CUISINE_OF.get(r.id)}" data-diet="${diets.join(' ')}" data-health="${health.join(' ')}"${usesParmesan(r) ? ' data-parmesan' : ''}>
    <h3>${esc(r.title)}</h3>
    <p class="muted card-meta">${esc(r.time)} &middot; ${esc(servesText(r.serves))}</p>
    <p class="card-tags">${r.uses.map((u) => { const p = plantMap.get(u); return `<span class="tag${kh(p)}">${esc(p.name)}</span>`; }).join('')}</p>
  </a>`;
  }).join('\n  ');
  const select = (id, label, anyLabel, opts) => `<div class="filter-search"><label for="${id}">${label}</label>
    <select id="${id}">
      <option value="all">${anyLabel}</option>
      ${opts.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('\n      ')}
    </select>
  </div>`;
  const body = `
<h1>Garden Recipes</h1>
<p class="lead">Every recipe is built around crops you can grow yourself.</p>
<div class="filter-panel recipe-filters" id="recipeFilters" hidden>
  ${select('recipeCat', 'Type of dish', 'All dishes', RECIPE_CATEGORIES.map((c) => [c.id, c.label]))}
  ${select('recipeFilter', 'Crop', 'All crops', withRecipes.map((p) => [p.id, p.name]))}
  ${select('recipeCuisine', 'Cuisine', 'All cuisines', CUISINES.map((c) => [c.id, c.label]))}
  ${select('recipeDiet', 'Diet', 'Any diet', DIETS.map((d) => [d.id, d.label]))}
  ${select('recipeHealth', 'Healthy choices', 'Any', HEALTH.map((h) => [h.id, h.label]))}
  <p class="filter-note muted" id="recipeNote" hidden>Parmesan is made with animal rennet. Use a vegetarian hard cheese in recipes that call for it.</p>
  <p class="filter-note muted" id="recipeHealthNote" hidden>${HEALTH.map((h) => `<span data-health-note="${h.id}" hidden>${esc(h.note)} </span>`).join('')}Based on the rough nutrition guide on each recipe.</p>
  <p class="filter-actions"><button type="button" class="link-btn" id="recipeReset" hidden>Clear filters</button></p>
  <p class="filter-status"><span id="recipeCount" aria-live="polite"></span></p>
</div>
<div class="grid">
  ${cards}
</div>
<div class="empty" id="recipeEmpty" hidden>No recipes match those filters. Try clearing one of them.</div>`;
  addPage({
    path: '/recipes/', section: 'recipes', body, title: 'Garden Recipes',
    description: `${RECIPES.length} simple recipes built around crops you can grow yourself, from tomato salad to courgette fritters and fresh pesto.`,
    crumbs: [['Home', '/'], ['Recipes', '/recipes/']],
  });

  for (const r of RECIPES) {
    const crops = r.uses.map((id) => plantMap.get(id));
    const nutri = recipeNutrition(r);
    if (nutri.unread.length) console.warn(`Nutrition: recipe ${r.id} has lines it cannot work out: ${nutri.unread.join('; ')}`);
    const body2 = `
<a class="back" href="/recipes/">&larr; All recipes</a>
<h1>${esc(r.title)}</h1>
<p class="muted">${esc(r.time)} &middot; ${esc(servesText(r.serves))}</p>
<p>Crops from your garden in this recipe: ${crops.map(plantLink).join('')}</p>
<p class="cook-start" hidden><button type="button" class="cook-start-btn" data-cook-start><span aria-hidden="true">&#127859;</span> Cooking mode</button> <span class="muted">One step at a time, with a timer. Keeps your screen on.</span></p>
<h2>Ingredients</h2>
<ul class="recipe-ingredients" data-serves="${esc(r.serves)}">
  ${r.ingredients.map(([key, label, qty]) => {
    const grown = plantMap.has(key);
    return `<li class="${grown ? 'ing-have' : 'ing-need'}"><span class="ing-qty">${esc(qty)}</span> ${esc(label)}${grown ? ' <span aria-hidden="true">&#127807;</span><span class="sr-only">(grown in the garden)</span>' : ''}</li>`;
  }).join('\n  ')}
</ul>
<p class="muted small-note">Green items are crops you can grow yourself.</p>
<h2>Method</h2>
<div class="recipe-steps"><ol>${r.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol></div>
${recipeStepPhotos(r)}${r.tips && r.tips.length ? `<h2>Tips</h2>\n${tipsList(r.tips)}` : ''}
${nutritionBlock(r, nutri)}
${recipeGrowBlock(r, crops)}`;
    const cropNames = crops.map(cropInText);
    const intro = `${r.title}: ready in ${r.time}, ${servesText(r.serves)}.`;
    const description = firstFit([
      cropNames.length ? `${intro} Made with home-grown ${joinAnd(cropNames)}.` : intro,
      cropNames.length > 2 ? `${intro} Made with home-grown ${cropNames.slice(0, 2).join(', ')} and more.` : '',
      cropNames.length ? `${intro} Made with home-grown ${cropNames[0]}.` : '',
      intro,
    ]);
    const recipeLd = {
      '@context': 'https://schema.org', '@type': 'Recipe', name: r.title, description,
      recipeYield: r.serves,
      recipeIngredient: r.ingredients.map(([, label, qty]) => `${qty} ${label}`),
      recipeInstructions: r.steps.map((text) => ({ '@type': 'HowToStep', text })),
      url: `${SITE}/recipes/${r.id}/`,
    };
    const times = recipeTimes(r);
    if (times) Object.assign(recipeLd, { prepTime: isoDuration(times.prep), cookTime: isoDuration(times.cook), totalTime: isoDuration(times.total) });
    else console.warn(`Recipe ${r.id} has a time Google cannot read: "${r.time}"`);
    const nLd = nutritionLd(nutri);
    if (nLd) recipeLd.nutrition = nLd;
    const cat = RECIPE_CATEGORIES.find((c) => c.id === RECIPE_CATEGORY_OF.get(r.id));
    if (cat) recipeLd.recipeCategory = cat.label;
    recipeLd.recipeCuisine = 'British';
    recipeLd.keywords = [...crops.map((p) => lower(p.name)), 'home grown', 'seasonal', 'grow your own'].join(', ');
    recipeLd.author = { '@type': 'Organization', name: 'Homegrown Plate', url: `${SITE}/` };
    const img = recipeImage(r);
    if (img) recipeLd.image = [`${SITE}${img.src}`];
    addPage({
      path: `/recipes/${r.id}/`, section: 'recipes', body: img?.photo ? body2.replace('</h1>', `</h1>\n<img class="recipe-photo" src="${img.src}" alt="${esc(img.alt)}" width="1200" height="900" loading="eager" decoding="async">`) : body2,
      title: recipePageTitle(r.title), description, image: img?.src || '',
      ld: [recipeLd],
      crumbs: [['Home', '/'], ['Recipes', '/recipes/'], [r.title, `/recipes/${r.id}/`]],
    });
  }
}

/* Nutrition guide per portion for a recipe page (worked out in src/data/nutrition.mjs) */
function nutritionBlock(r, n) {
  if (!n?.values) return '';
  const per = n.portion === '1 serving' ? `Per serving (the recipe serves ${r.serves})`
    : /^1 serving/.test(n.portion) ? `Per serving, based on ${Math.round(n.portions)} servings`
    : `Per portion: ${n.portion}`;
  const cells = NUTRIENTS.map(([k, label]) => `<div><dt>${label}</dt><dd>${fmtNutrient(k, n.values[k])}</dd></div>`).join('');
  return `<h2>Nutrition</h2>
<div class="nutrition">
<p class="nutrition-per">${esc(per)}</p>
<dl class="nutrition-grid">${cells}</dl>
<p class="muted small-note">A rough guide worked out from typical values for each ingredient, so it will vary with the exact ingredients and amounts you use. It leaves out salt and pepper added to taste, optional extras and anything served on the side.</p>
</div>`;
}

function nutritionLd(n) {
  if (!n?.values) return null;
  const v = n.values, g = (k) => fmtNutrient(k, v[k]);
  return {
    '@type': 'NutritionInformation',
    servingSize: n.portion === '1 serving' || /^1 serving/.test(n.portion) ? '1 serving' : n.portion,
    calories: g('kcal').replace('kcal', 'calories'),
    fatContent: g('fat'), saturatedFatContent: g('saturates'), carbohydrateContent: g('carbs'), sugarContent: g('sugars'),
    fiberContent: g('fibre'), proteinContent: g('protein'), sodiumContent: `${Math.round(v.salt / 2.5 * 1000)} mg`,
  };
}

function buildCalendar() {
  const head = MONTHS.map((m, i) => `<th scope="col" data-month="${i}">${m}</th>`).join('');
  const rows = PLANTS.map((p) => {
    const c = CALENDAR[p.id];
    const cells = MONTHS.map((_, m) => {
      const bits = [
        c.i[m] === '1' ? '<span class="bar ind"></span><span class="sr-only">Sow indoors</span>' : '',
        c.o[m] === '1' ? '<span class="bar out"></span><span class="sr-only">Sow or plant outside</span>' : '',
        c.h[m] === '1' ? '<span class="bar har"></span><span class="sr-only">Harvest</span>' : '',
      ].join('');
      return `<td>${bits}</td>`;
    }).join('');
    const cellsFor = (g) => MONTHS.map((_, m) => `<td>${[g.i[m] === '1' ? '<span class="bar ind"></span><span class="sr-only">Sow indoors</span>' : '', g.o[m] === '1' ? '<span class="bar out"></span><span class="sr-only">Sow or plant outside</span>' : '', g.h[m] === '1' ? '<span class="bar har"></span><span class="sr-only">Harvest</span>' : ''].join('')}</td>`).join('');
    const typeRows = p.groups && p.groups.length > 1 ? p.groups.map((g) => `<tr class="cal-type${KID_HIDE.has(p.id) ? ' kid-hide' : ''}" data-calrow data-id="${p.id}" data-add="${p.id}--${g.slug}" data-i="${g.cal.i}" data-o="${g.cal.o}" data-h="${g.cal.h}" data-sizes="${p.sizes.join(' ')}"><th scope="row"><a href="/plants/${p.id}/#type-${g.slug}">${esc(g.short)}</a></th>${cellsFor(g.cal)}</tr>`).join('') : '';
    return `<tr class="${KID_HIDE.has(p.id) ? 'kid-hide' : ''}${typeRows ? ' has-types' : ''}" data-calrow data-id="${p.id}" data-i="${c.i}" data-o="${c.o}" data-h="${c.h}" data-sizes="${p.sizes.join(' ')}"><th scope="row"><a href="/plants/${p.id}/">${esc(p.name)}</a></th>${cells}</tr>${typeRows}`;
  }).join('\n      ');
  const body = `
<h1>Planting Calendar</h1>
<p class="lead">When to plant indoors, plant or sow outside, and harvest, month by month. Based on typical UK timings, and you can enter your postcode to adjust them for your area. The current month is highlighted.</p>
${regionBar()}
<div class="legend">
  <span><i class="sw-ind"></i>Plant indoors</span>
  <span><i class="sw-out"></i>Sow or plant outside</span>
  <span><i class="sw-har"></i>Harvest</span>
</div>
<div class="filters" id="calFilters" hidden>
  <div><label class="check"><input type="checkbox" id="calMine"> Show only crops in my garden</label> <a class="garden-link" href="/my-garden/">Open my garden</a><br><label class="check"><input type="checkbox" id="calTypes"> Show each variety type on its own row</label></div>
  <div><label for="calSize">Garden size</label>
    <select id="calSize">
      <option value="all">All garden sizes</option>
      ${SIZES.map((s) => `<option value="${s.id}">${esc(s.title)}</option>`).join('\n      ')}
    </select>
  </div>
</div>
<p class="empty" id="calEmpty" hidden>No crops to show. Add crops with the + button beside each name, or clear the filters.</p>
<div class="cal-wrap">
  <table class="cal">
    <caption class="sr-only">UK planting calendar by month</caption>
    <thead><tr><th scope="col">Crop</th>${head}</tr></thead>
    <tbody>
      ${rows}
    </tbody>
  </table>
</div>
<p class="muted small-note">Timings vary by region, frost dates and variety. Check the <a href="/plants/">Plant Guide</a> for details on each crop. Prefer a list? See <a href="/what-to-sow/">what to sow each month</a> and <a href="/what-to-preserve/">what to preserve each month</a>. Want one for the shed wall? Get the <a href="/printable-sowing-calendar/">free printable sowing calendar</a>.</p>`;
  addPage({
    path: '/calendar/', section: 'calendar', body, title: 'UK Planting Calendar: when to sow, plant and harvest',
    description: `Month-by-month UK guide to when to sow indoors, sow or plant outside and harvest ${PLANTS.length} crops.`,
    crumbs: [['Home', '/'], ['Planting Calendar', '/calendar/']],
  });
}

/* Free printable sowing calendar: two A4 landscape sheets of popular crops, made from the same calendar data.
   The PDF and Pinterest image in static/downloads/ are made from this page with tools/make-printable.mjs. */
const PRINT_SHEETS = [
  { title: 'Vegetables', groups: [
    ['Peas and beans', ['broad-bean', 'pea', 'bean', 'french-bean']],
    ['Onion family', ['onion', 'shallot', 'garlic', 'leek']],
    ['Roots and potatoes', ['potato', 'carrot', 'beetroot', 'parsnip', 'radish', 'turnip', 'swede']],
    ['Cabbage family', ['cabbage', 'kale', 'sprouting-broccoli', 'calabrese', 'cauliflower', 'brussels-sprouts']],
    ['Summer crops', ['tomato', 'chilli', 'sweet-pepper', 'cucumber', 'courgette', 'pumpkin', 'butternut-squash', 'sweetcorn']],
  ] },
  { title: 'Salads, herbs and fruit', groups: [
    ['Salads and leaves', ['lettuce', 'rocket', 'spinach', 'swiss-chard', 'spring-onion', 'pak-choi', 'lambs-lettuce']],
    ['Herbs', ['basil', 'parsley', 'coriander', 'chives', 'mint', 'thyme', 'rosemary', 'dill']],
    ['Fruit', ['strawberry', 'raspberry', 'rhubarb', 'blackcurrant', 'gooseberry', 'blueberry', 'apple']],
  ] },
];
const PRINT_PDF = '/downloads/uk-sowing-calendar-homegrown-plate.pdf';
const PLAN_YEAR = 2027; /* year in the year plan page's text; the page itself moves to the next year each October */
const PRINT_PIN = '/downloads/uk-sowing-calendar-pin.png';

function buildPrintable() {
  const cropCount = PRINT_SHEETS.flatMap((s) => s.groups.flatMap(([, ids]) => ids)).length;
  const legend = `<div class="legend ps-legend">
  <span><i class="sw-ind"></i>Sow indoors</span>
  <span><i class="sw-out"></i>Sow or plant outside</span>
  <span><i class="sw-har"></i>Harvest</span>
</div>`;
  const sheet = (s, k) => {
    const rows = s.groups.map(([label, ids]) => `<tr class="ps-group"><th scope="rowgroup" colspan="14">${esc(label)}</th></tr>
      ${ids.map((id) => {
        const p = plantMap.get(id); const c = CALENDAR[id];
        if (!p || !c) throw new Error(`Printable calendar: unknown crop ${id}`);
        const cells = MONTHS.map((_, m) => `<td>${c.i[m] === '1' ? '<span class="bar ind"></span>' : ''}${c.o[m] === '1' ? '<span class="bar out"></span>' : ''}${c.h[m] === '1' ? '<span class="bar har"></span>' : ''}</td>`).join('');
        return `<tr><td class="ps-tick"><span aria-hidden="true"></span></td><th scope="row"><a href="/plants/${p.id}/">${esc(p.name)}</a></th>${cells}</tr>`;
      }).join('\n      ')}`).join('\n      ');
    return `<section class="ps-sheet" aria-labelledby="ps-${k}">
  <header class="ps-head"><div><p class="ps-brand">Homegrown Plate</p><h2 id="ps-${k}">UK sowing calendar 2027: ${esc(s.title.toLowerCase())}</h2></div>${legend}</header>
  <div class="cal-wrap ps-wrap">
    <table class="cal ps-cal">
      <thead><tr><th scope="col" class="ps-tick"><span class="sr-only">Growing it</span>&#10003;</th><th scope="col">Crop</th>${MONTHS.map((m) => `<th scope="col">${m}</th>`).join('')}</tr></thead>
      <tbody>
      ${rows}
      </tbody>
    </table>
  </div>
  <p class="ps-foot">Tick the crops you are growing. Dates are typical for central England: about 2 weeks later in northern England, 4 weeks later in Scotland, and 2 to 4 weeks earlier in London and the mild south-west. More crops and dates for your area at homegrownplate.co.uk</p>
</section>`;
  };
  const body = `
<div class="ps-intro">
<h1>Free printable UK sowing calendar 2027</h1>
<p class="lead">A free two-page calendar for 2027 of when to sow, plant out and harvest ${cropCount} of the most popular vegetables, salads, herbs and fruit in the UK. Print it, stick it in the shed or on the fridge, and tick off what you are growing.</p>
<p class="ps-actions"><a class="btn" href="${PRINT_PDF}" download>Download the PDF (A4)</a> <button type="button" class="btn ps-ghost" data-print>Print this page</button></p>
<p class="muted small-note">The PDF is two A4 pages in landscape. To save paper, print in black and white: the bars stay in the same order (sow indoors on top, harvest at the bottom).</p>
<section class="yp-offer" aria-labelledby="ypOffer">
  <h2 id="ypOffer">Want one with just your crops?</h2>
  <p>Pick what you&rsquo;re growing and we&rsquo;ll make a plan for your garden, with dates for your area.</p>
  <div class="yp-offer-months" aria-hidden="true"><div><strong>Feb</strong>Sow onions, tomatoes</div><div><strong>Mar</strong>Plant potatoes, onions</div><div><strong>Apr</strong>Sow carrots, courgettes</div></div>
  <a class="btn" href="/my-year-plan/">Make my own plan</a>
  <p class="muted small-note">Free to try. Takes about a minute.</p>
</section>
<h2>How to use it</h2>
<p>Each row is a crop and each column is a month. A blue bar means sow seeds indoors, on a windowsill or in a greenhouse. A green bar means sow seeds outside, or plant out young plants. An orange bar means you can usually pick it that month.</p>
<p>The dates suit most of England and Wales. If you are further north, start a little later. Further south, you can start a little earlier. For all ${PLANTS.length} crops, and dates adjusted for your postcode, use the <a href="/calendar/">full planting calendar</a>, or see <a href="/what-to-sow/">what to sow this month</a>.</p>
</div>
<div class="print-sheets">
${PRINT_SHEETS.map(sheet).join('\n')}
</div>
<div class="ps-intro">
<h2>Free to share</h2>
<p>You are welcome to print copies for your allotment society, school garden or gardening club. If you share it online, please link to this page rather than the PDF, so people always get the latest version.</p>
<p class="ps-pin"><img src="${PRINT_PIN}" width="500" height="750" alt="Preview of the free printable UK sowing calendar from Homegrown Plate" loading="lazy" decoding="async"></p>
</div>`;
  addPage({
    path: '/printable-sowing-calendar/', section: 'calendar', body, image: PRINT_PIN, article: true,
    title: 'Free printable UK sowing calendar 2027 (A4 PDF)',
    description: `Free printable UK sowing calendar for 2027: when to sow, plant out and harvest ${cropCount} popular vegetables, salads, herbs and fruit, month by month. Two A4 pages.`,
    crumbs: [['Home', '/'], ['Planting Calendar', '/calendar/'], ['Printable calendar', '/printable-sowing-calendar/']],
  });
}

/* My year plan: pick crops, see this month's jobs, and (members) print the whole year. Filled in by year-plan.js. */
function buildYearPlan() {
  const body = `
<h1 id="ypTitle">What are you growing in ${PLAN_YEAR}?</h1>
<p class="lead" id="ypLead">Pick your crops and get a month-by-month growing plan, with dates for your part of the UK.</p>
<noscript><p class="empty">The year plan needs JavaScript. You can still print the <a href="/printable-sowing-calendar/">free sowing calendar</a>.</p></noscript>
<div id="yearPlan" class="yp" data-src="/assets/garden-data.json?v=${gardenData().ver}" hidden>
  <div class="g-setup"><span class="g-setup-text" id="ypArea">Dates for central England</span><button type="button" class="link-btn g-setup-change" id="ypChange" data-open-prefs aria-label="Change your area">Change</button></div>
  <section id="ypPick" hidden>
    <label class="yp-label" for="ypSearch">Find a crop</label>
    <input type="search" id="ypSearch" placeholder="Search ${PLANTS.length} crops, for example beetroot" autocomplete="off">
    <div class="yp-bar"><h2 id="ypGridTitle">Popular crops</h2><span class="muted" id="ypCount" aria-live="polite"></span></div>
    <div class="yp-grid" id="ypGrid" role="group" aria-labelledby="ypGridTitle"></div>
    <p class="yp-note" id="ypNote" role="status" hidden></p>
    <button type="button" class="btn yp-wide" id="ypGo">See my plan</button>
    <p class="muted small-note" id="ypNeed">You&rsquo;ll need a free account, so we can save your crops. Already have one? You can sign in on the next page.</p>
  </section>
  <section id="ypPlan" hidden>
    <p class="yp-edit"><button type="button" class="link-btn" id="ypEdit">Change my crops</button></p>
    <div id="ypMember" hidden>
      <button type="button" class="btn yp-wide" id="ypPrint">Print my plan</button>
      <p class="muted small-note" id="ypPrintNote"></p>
      <div class="yp-paper" id="ypPaper"></div>
    </div>
    <section class="g-section" id="ypFirst" aria-labelledby="ypMonth">
      <h2 id="ypMonth"></h2>
      <ul class="g-jobs" id="ypJobs"></ul>
      <p class="muted" id="ypJobsNone" hidden>Nothing to do for your crops this month.</p>
    </section>
    <section class="yp-join" id="ypFree" aria-labelledby="ypJoinTitle" hidden>
      <h2 id="ypJoinTitle">Print your whole year on one page</h2>
      <div class="yp-mini" id="ypMini" aria-hidden="true"></div>
      <p>What to sow, plant and harvest for your crops, month by month, ready for the shed or the fridge. Members also get:</p>
      <ul><li>As many crops as you like</li><li>The best days for this week&rsquo;s jobs, picked from your local forecast</li></ul>
      <button type="button" class="btn yp-wide" id="ypJoin">Join for ${MEMBER_PRICE}</button>
      <p class="acct-error" id="ypJoinErr" role="alert"></p>
      <p class="small-note">Renews each year. Cancel any time and keep it until the end of the year you&rsquo;ve paid for. <a href="/membership/">More about membership</a></p>
      <p class="small-note">Not ready to join? You can still look up each month&rsquo;s jobs in <a href="/my-garden/">My Garden</a> for free.</p>
    </section>
    <div class="yp-list-wrap"><h2>The whole year</h2><div class="yp-list" id="ypList"></div></div>
  </section>
</div>
<script src="/assets/year-plan.js?v=${assetVersion['year-plan.js']}" defer></script>`;
  addPage({
    path: '/my-year-plan/', section: 'garden', body, title: `Make your own UK growing plan for ${PLAN_YEAR}`,
    description: 'Pick the crops you grow and get a month-by-month plan of what to sow, plant and harvest, with dates for your part of the UK. Free to try.',
    crumbs: [['Home', '/'], ['My Garden', '/my-garden/'], ['Year plan', '/my-year-plan/']],
  });
}

function buildGuides() {
  const how = `
<h1>How to Grow</h1>
<p class="lead">A simple seven-step process that works in any garden. Brand new to this? Start with our <a href="/beginners/">beginner’s guide</a>.</p>
${HOWTO.map((s, i) => `<div class="step"><div class="num">${i + 1}</div><div><h3>${esc(s.title.replace(/^\d+\.\s*/, ''))}</h3><p>${esc(s.body)}</p></div></div>`).join('\n')}`;
  addPage({
    path: '/howto/', section: 'howto', body: how, title: 'How to Grow Your Own Food: 7 Simple Steps',
    description: 'A simple seven-step guide to growing your own food in any garden: planning, soil, sowing, watering, feeding, pest control and record keeping.',
    crumbs: [['Home', '/'], ['How-To', '/howto/']],
  });

  const harvest = `
<h1>Harvesting</h1>
<p class="lead">Pick at the right time, handle with care, and make the most of every crop. Have a glut? See <a href="/preserving/">ways to preserve and store every crop</a>.</p>
<div class="grid">
  ${HARVEST.map((h) => `<div class="card"><h3>${esc(h.title)}</h3><p class="muted card-note-flat">${esc(h.body)}</p></div>`).join('\n  ')}
</div>`;
  addPage({
    path: '/harvest/', section: 'harvest', body: harvest, title: 'Harvesting Tips',
    description: 'When and how to pick home-grown crops, how to tell they are ripe, and how to store and preserve the surplus.',
    crumbs: [['Home', '/'], ['Harvesting', '/harvest/']],
  });
}

/* ---------- seasonal guides: /guides/ ---------- */
/* Guide text: escape it, then turn [text](/path/) into links and **words** into bold. Links are checked after the build. */
const guideLinks = new Set();
function guideText(t) {
  return esc(t)
    .replace(/\[([^\]]+)\]\((\/[^)\s]*)\)/g, (_, text, href) => { guideLinks.add(href); return `<a href="${href}">${text}</a>`; })
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}
/* Each guide also gets linked from the pages of the crops it covers, through the Related box. */
for (const g of GUIDES) {
  for (const id of g.crops) (RELATED_LINKS[`/plants/${id}/`] ||= []).push([g.h1, `/guides/${g.slug}/`]);
  for (const r of g.sections.flatMap((x) => x.recipes || [])) (RELATED_LINKS[`/recipes/${r}/`] ||= []).push([g.h1, `/guides/${g.slug}/`]);
}
function buildArticles() {
  const recipeMap = new Map(RECIPES.map((r) => [r.id, r]));
  for (const g of GUIDES) {
    const sec = (x) => {
      const out = [`<h2>${esc(x.h)}</h2>`];
      for (const t of x.p || []) out.push(`<p>${guideText(t)}</p>`);
      if (x.list) out.push(`<ul class="tips">${x.list.map((t) => `<li>${guideText(t)}</li>`).join('')}</ul>`);
      if (x.steps) out.push(`<ol class="guide-steps">${x.steps.map((t) => `<li>${guideText(t)}</li>`).join('')}</ol>`);
      if (x.table) out.push(`<div class="guide-table-wrap"><table class="guide-table"><thead><tr>${x.table.head.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${x.table.rows.map((r) => `<tr>${r.map((c, i) => (i ? `<td>${guideText(c)}</td>` : `<th scope="row">${guideText(c)}</th>`)).join('')}</tr>`).join('')}</tbody></table></div>`);
      for (const t of x.after || []) out.push(`<p>${guideText(t)}</p>`);
      if (x.photos) {
        for (const ph of x.photos) if (!existsSync(join(PHOTO_DIR, 'guides', ph.file))) throw new Error(`Guide ${g.slug} names a photo that is not in src/photos/guides/: ${ph.file}`);
        out.push(`<div class="plant-gallery guide-photos${x.photos.length === 1 ? ' single' : ''}">${x.photos.map((ph) => `<figure><img src="/img/guides/${ph.file}" alt="${esc(ph.alt)}"${ph.wide ? ' class="wide"' : ' width="720" height="960"'} loading="lazy" decoding="async"><figcaption>${esc(ph.caption)}</figcaption></figure>`).join('')}</div>`);
      }
      if (x.recipes) {
        const rs = x.recipes.map((id) => { const r = recipeMap.get(id); if (!r) throw new Error(`Guide ${g.slug} names a recipe that does not exist: ${id}`); return r; });
        out.push(`<ul class="cook-list">${rs.map((r) => { guideLinks.add(`/recipes/${r.id}/`); return `<li><a href="/recipes/${r.id}/"><strong>${esc(r.title)}</strong><span>${esc(r.time)} &middot; ${esc(servesText(r.serves))}</span></a></li>`; }).join('')}</ul>`);
      }
      return out.join('\n');
    };
    const crops = g.crops.map((id) => { const p = plantMap.get(id); if (!p) throw new Error(`Guide ${g.slug} names a crop that does not exist: ${id}`); return p; });
    const body = `
<a class="back" href="/guides/">&larr; All guides</a>
<article class="guide">
<h1>${esc(g.h1)}</h1>
<p class="lead">${guideText(g.lead)}</p>
${g.sections.map(sec).join('\n')}
<h2>Crops in this guide</h2>
<p class="card-tags">${crops.map(plantLink).join('')}</p>
</article>`;
    QUICK_ANSWERS[`/guides/${g.slug}/`] ||= g.quick;
    addPage({
      path: `/guides/${g.slug}/`, section: 'guides', body: glossify(body), ...withinTitle(g.title), article: true,
      description: g.description, image: PHOTOS.get(g.image)?.src || '',
      crumbs: [['Home', '/'], ['Guides', '/guides/'], [g.h1, `/guides/${g.slug}/`]],
    });
  }
  const list = GUIDES.map((g) => `<a href="/guides/${g.slug}/" class="card card-link">${plantImg(plantMap.get(g.image))}<h3>${esc(g.h1)}</h3><p class="muted card-note">${esc(g.description)}</p></a>`).join('\n  ');
  addPage({
    path: '/guides/', section: 'guides', title: 'Seasonal growing guides',
    description: 'In-depth guides for UK home growers: storing veg over winter, growing your own Christmas dinner, garlic in pots and more.',
    body: `
<h1>Seasonal guides</h1>
<p class="lead">Longer guides that bring together advice from across the site. For single crops, see the <a href="/plants/">plant guide</a>.</p>
<div class="grid">
  ${list}
</div>`,
    crumbs: [['Home', '/'], ['Guides', '/guides/']],
  });
}

/* ---------- preserving: every storage method, grouped by type ---------- */
const STORE_GROUPS = [
  ['freeze', 'Freezing', 'Freeze raw, blanched or cooked crops in portions.', /freez/i],
  ['dry', 'Drying', 'Dry herbs, fruit, seeds and beans for the cupboard.', /^dry|dried|dehydr|^(coriander|fennel) seed|^seeds$|^flakes|^lovage salt|^herb blends/i],
  ['pickle', 'Pickling and fermenting', 'Vinegar pickles, brines, sauerkraut and kimchi-style ferments.', /pickl|ferment|^salt|brine/i],
  ['preserves', 'Jams, chutneys and bottling', 'Sweet and savoury preserves, jellies and bottled fruit.', /jam|jelly|chutney|relish|compote|membrillo|quince cheese|marmalade|bottle|preserve/i],
  ['drinks', 'Cordials, syrups and infusions', 'Cordials, juices, liqueurs, and herbs steeped in vinegar, oil, honey or sugar.', /cordial|syrup|juice|perry|wine|liqueur|infus|vinegar|candy|honey|sugar|steep|oil|butter|sachet|pesto|paste/i],
  ['cooked', 'Cooked dishes to keep', 'Soups, sauces and ready meals made from a glut.', /soup|sauce|coulis|cook|braise|roast|stuffed|blend|make a|make into|salsa|sorbet|marinat/i],
  ['cool', 'Cool storing and curing', 'Crops that keep for months in a shed, garage or cool room.', /cool store|cure|ripen|heel|store in|room temp|store the|dry and store/i],
  ['fridge', 'Fridge', 'Short-term storage for the week ahead.', /fridge/i],
  ['fresh', 'Leave in the ground or pick fresh', 'Crops that store best on the plant, or that you can grow on demand.', /.*/],
];
function buildPreserving() {
  const groups = STORE_GROUPS.map(([id, title, blurb]) => ({ id, title, blurb, items: [] }));
  for (const p of PLANTS) {
    for (const [method, how, keeps] of STORAGE[p.id]) {
      const g = groups[STORE_GROUPS.findIndex((x) => x[3].test(method))];
      g.items.push({ p, method, how, keeps });
    }
  }
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const jump = groups.map((g) => `<a class="chip" href="#${g.id}">${esc(g.title)} (${g.items.length})</a>`).join('\n  ');
  const sections = groups.map((g) => {
    g.items.sort((a, b) => a.p.name.localeCompare(b.p.name));
    const lis = g.items.map(({ p, method, how, keeps }) => `<li class="${KID_HIDE.has(p.id) ? 'kid-hide' : ''}" data-store data-search="${esc((p.name + ' ' + method + ' ' + how).toLowerCase())}"><a href="/plants/${p.id}/#usage-and-storage"><strong>${esc(p.name)}</strong></a> <span class="muted">${esc(method)}.</span> ${esc(how)} <span class="keeps">Good for: ${esc(keeps)}.</span></li>`).join('\n');
    return `<section class="store-group" id="${g.id}" data-store-group>
<h2>${esc(g.title)}</h2>
<p class="muted">${esc(g.blurb)}</p>
<ul class="store-ul">
${lis}
</ul>
</section>`;
  }).join('\n');
  const body = `
<h1>Preserving and Storing Your Harvest</h1>
<p class="lead">Too much ready at once? Find a way to keep it. ${total} storage ideas across ${PLANTS.length} crops, grouped by method. Each links back to the crop's page.</p>
<div class="filter-panel" id="storeFilters" hidden>
  <div class="filter-search"><label for="storeSearch">Search for a crop or method</label><input type="search" id="storeSearch" placeholder="For example: runner beans, chutney, freeze"></div>
  <p class="filter-status"><span id="storeCount" aria-live="polite"></span> <button type="button" class="chip chip-reset" id="storeReset" hidden>Clear search</button></p>
</div>
<nav class="chip-group jump" aria-label="Jump to a method">
  ${jump}
</nav>
${sections}
<div class="empty" id="storeEmpty" hidden>Nothing matches that search. Try a crop name such as tomato, or a method such as pickle.</div>
<p class="muted small-note">Storage times are a guide. Use clean jars and containers, and follow tested guidance for bottling or canning low-acid foods. If in doubt, throw it out.</p>`;
  addPage({
    path: '/preserving/', section: 'preserving', body, title: 'Preserving and Storing Your Harvest',
    description: `${total} ways to freeze, dry, pickle, ferment, jar and store the surplus from ${PLANTS.length} home-grown crops, grouped by method.`,
    crumbs: [['Home', '/'], ['Preserving', '/preserving/']],
  });
}

/* ---------- glossary links: the first use of each hard word on a plant page links to its plain-English meaning ---------- */
const GLOSS_AUTO = GLOSSARY.filter((g) => g.re).map((g) => ({ ...g, rx: new RegExp(g.re, g.re.includes('pH') || g.re.includes('F1') ? '' : 'i') }));
const GLOSS_SKIP = new Set(['a', 'button', 'summary', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'script', 'style', 'label', 'option', 'select', 'figcaption', 'dt', 'title']);
function glossify(html) {
  const seen = new Set();
  let skipName = null; let skipDepth = 0;
  return html.split(/(<[^>]+>)/).map((part) => {
    if (part.startsWith('<')) {
      const m = part.match(/^<(\/?)([a-z0-9]+)([^>]*)>/i);
      if (!m) return part;
      const closing = m[1] === '/'; const name = m[2].toLowerCase();
      if (skipName) { if (name === skipName) skipDepth += closing ? -1 : 1; if (skipDepth <= 0) skipName = null; return part; }
      if (!closing && (GLOSS_SKIP.has(name) || (name === 'span' && /class="[^"]*\b(?:tag|care-when|mlabel|keeps|count)\b/.test(m[3])) || (name === 'p' && /class="[^"]*\blatin\b/.test(m[3])))) {
        if (!part.endsWith('/>')) { skipName = name; skipDepth = 1; }
      }
      return part;
    }
    if (skipName || !part.trim()) return part;
    const hits = [];
    for (const g of GLOSS_AUTO) {
      if (seen.has(g.id)) continue;
      const mm = g.rx.exec(part);
      if (mm) hits.push({ start: mm.index, end: mm.index + mm[0].length, g });
    }
    if (!hits.length) return part;
    hits.sort((x, y) => x.start - y.start);
    let out = ''; let pos = 0;
    for (const h of hits) {
      if (h.start < pos) continue;
      seen.add(h.g.id);
      out += part.slice(pos, h.start) + `<a class="gloss" href="/glossary/#${h.g.id}" title="${esc(h.g.plain)}">${part.slice(h.start, h.end)}</a>`;
      pos = h.end;
    }
    return out + part.slice(pos);
  }).join('');
}


/* ---------- month by month: what to sow and what to preserve ---------- */
const SOW_NOTES = [
  'Mostly planning time. Order seed, chit potatoes and start the slowest crops, such as chillies and onions, on a bright windowsill or in a heated propagator.',
  'Still cold outside, so most sowing is indoors. Prepare beds when the soil is workable and plant bare-root fruit if the ground is not frozen or waterlogged.',
  'The sowing year starts properly. Soil is still cold, so use cloches or fleece for outdoor sowings and keep tender crops indoors.',
  'Soil is warming up. Sow hardy crops outside and keep sowing indoors, but protect everything tender from late frosts.',
  'Frosts fade, and tender crops can go out once the risk has passed in your area. Harden plants off for a week or two first.',
  'Peak planting for tender crops, plus successional sowings of salads and roots to keep the harvest going.',
  'Sow quick crops for autumn and winter. Keep watering and feeding, and pick little and often to keep plants cropping.',
  'A key month for sowing winter salads and hardy greens, and for planting out spring cabbage and overwintering onions.',
  'Last sowings of hardy crops, then plant garlic and onion sets as the soil is still warm. Clear spent crops and tidy beds.',
  'Garlic and broad beans can go in, and bare-root fruit planting begins. Protect remaining crops from the first frosts.',
  'Quiet outdoors. Plant bare-root fruit and garlic if the soil allows, and sow a few crops under cover.',
  'Rest and plan. Check stored crops, clean tools and pots, and order seed for next year. If the ground is not frozen or waterlogged, it is a good month for <a href="/guides/planting-bare-root-fruit-trees-and-canes/">planting bare-root fruit trees and canes</a>.',
];
const PRES_NOTES = [
  'Eat or process what you stored in autumn first, and check for soft or sprouting crops. Little is fresh, so this is a time to use the freezer and the larder.',
  'Keep checking stored roots, apples and onions. Use the soft ones first and turn the preserves you made last summer into meals.',
  'Little to harvest outside, so use the larder. Check stored crops weekly and use up anything starting to sprout.',
  'The first spring crops arrive, with rhubarb and the earliest leaves. Freeze or cook rhubarb while it is young and tender.',
  'Early crops such as asparagus, radishes and salad leaves are best eaten fresh. Rhubarb and herbs can be frozen or dried.',
  'Strawberries, broad beans and peas are ready, and a glut can be frozen, made into jam or cooked and bottled.',
  'The busiest month for gluts. Freeze beans, peas and berries within hours of picking, and make jams, chutneys and pickles.',
  'Peak harvest, so preserve little and often. Tomatoes, courgettes, beans, plums and soft fruit all store well made into sauces, freezer packs and chutneys.',
  'Apples, pears, squash and the main potato and onion crops. Cure and store onions and squash, and make chutneys and juice from windfalls.',
  'Final harvests before frost. Lift root crops for store, wrap and store the best apples, and pick green tomatoes to ripen indoors.',
  'Check stored crops regularly and pickle or freeze the last of the root and brassica harvest.',
  'Most of the preserving is done. Use the larder and freezer, and keep an eye on stored fruit and veg.',
];
const n = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;
const monthSlug = (m) => FULL_MONTHS[m].toLowerCase();
const monthNav = (base, cur) => `<nav class="chips" aria-label="Choose a month">${FULL_MONTHS.map((n, m) => `<a class="chip${m === cur ? ' on' : ''}" href="/${base}/${monthSlug(m)}/"${m === cur ? ' aria-current="page"' : ''}>${n.slice(0, 3)}</a>`).join('\n')}</nav>`;
const tagList = (items) => items.map(plantLink).join('');

/* ---------- garden jobs this weekend ---------- */
const WK_TAGS = { dry: 'Needs a dry day', wet: 'Fine in damp weather', indoor: 'Indoors or under cover', frost: 'Only if frost is forecast', any: 'Any weather' };
const wkItems = (m, withHalf = true) => WEEKEND_JOBS[m].map(([tag, text, half = 0]) =>
  `<li data-tag="${tag}" data-half="${half}">${esc(text)}${withHalf && half ? ` <span class="muted">(${half === 1 ? 'first half of the month' : 'second half of the month'})</span>` : ''} <span class="wk-tag wk-${tag}">${WK_TAGS[tag]}</span></li>`).join('\n');

const wkSections = () => FULL_MONTHS.map((name, m) => `<section data-wk-month="${m}" hidden>
  <h2>Jobs for a ${name} weekend</h2>
  <ul class="wk-list">
${wkItems(m)}
  </ul>
  <p class="wk-more"><a href="/weekend-jobs/${monthSlug(m)}/">All ${name} weekend jobs</a> &middot; <a href="/what-to-sow/${monthSlug(m)}/">What to sow in ${name}</a> &middot; <a href="/what-to-preserve/${monthSlug(m)}/">What to preserve in ${name}</a></p>
</section>`).join('\n');

/* Compact "this weekend" panel for the home page; weekend.js fills it in (UK jobs, or the signed-in plan). */
function weekendPanel() {
  const g = gardenData();
  return `<section class="card wk-home" id="weekendHome" aria-labelledby="wkHomeTitle">
  <h2 id="wkHomeTitle">Garden jobs this week</h2>
  <div class="wk-personal" id="wkPersonal" data-garden="/assets/garden-data.json?v=${g.ver}" hidden aria-live="polite"></div>
  <div class="callout wk-cta" id="wkCta" hidden></div>
  <div id="wkGeneric" data-compact>
${wkSections()}
  </div>
  <p><a class="btn-small" href="/this-weekend/">See the full plan</a></p>
</section>
<script src="/assets/weekend.js?v=${assetVersion['weekend.js']}" defer></script>`;
}

function buildWeekend() {
  for (const [m, jobs] of WEEKEND_JOBS.entries()) if (jobs.length < 6) throw new Error(`Weekend jobs for ${FULL_MONTHS[m]} are too thin`);
  const g = gardenData();
  const monthLinks = `<p class="chips-label muted">Jobs for each month:</p>${monthNav('weekend-jobs', -1)}`;
  const sections = wkSections();

  const body = `
<h1>Allotment and garden jobs this weekend</h1>
<p class="lead">What to do in the garden this weekend, for the time of year in the UK. <a href="/membership/">Members</a> get a plan for the whole week ahead, with jobs for their own crops, the forecast for their area and the best days to do each one.</p>
${regionBar('wkRegion')}
<noscript><p class="empty">This page needs JavaScript to pick the right month. Choose a month below instead.</p></noscript>
<section class="card wk-personal" id="wkPersonal" data-garden="/assets/garden-data.json?v=${g.ver}" hidden aria-live="polite"></section>
<div class="callout wk-cta" id="wkCta" hidden></div>
<div id="wkGeneric">
${sections}
</div>
${monthLinks}
<p class="muted small-note">General advice for typical UK conditions. Adjust for your local frost dates and soil, and check the forecast before sowing or planting out.</p>
<script src="/assets/weekend.js?v=${assetVersion['weekend.js']}" defer></script>`;
  addPage({
    path: '/this-weekend/', section: 'weekend', body, title: 'Allotment and garden jobs this weekend (UK)',
    description: 'What to do on your UK allotment or garden this weekend: sowing, planting, harvesting and tidying jobs, with a week-ahead plan and forecast for members.',
    crumbs: [['Home', '/'], ['This weekend', '/this-weekend/']],
  });
  for (const [m, name] of FULL_MONTHS.entries()) {
    const prev = (m + 11) % 12, next = (m + 1) % 12;
    const page = `
<h1>${name} allotment and garden jobs</h1>
<p class="lead">${esc(name)} jobs for the vegetable patch, fruit, herbs and greenhouse in a typical UK garden. Pick the ones that suit your weather and your plot.</p>
${monthNav('weekend-jobs', m)}
<ul class="wk-list">
${wkItems(m)}
</ul>
<p>Looking for sowing dates? See <a href="/what-to-sow/${monthSlug(m)}/">what to sow in ${name}</a> and <a href="/what-to-preserve/${monthSlug(m)}/">what to preserve in ${name}</a>.</p>
<p><a class="btn" href="/this-weekend/">Jobs for this weekend, with a plan for your garden</a></p>
<p><a href="/weekend-jobs/${monthSlug(prev)}/">&larr; ${FULL_MONTHS[prev]}</a> &middot; <a href="/weekend-jobs/${monthSlug(next)}/">${FULL_MONTHS[next]} &rarr;</a></p>`;
    addPage({
      path: `/weekend-jobs/${monthSlug(m)}/`, section: 'weekend', body: page, title: `${name} allotment and garden jobs (UK)`,
      description: `${name} allotment and garden jobs: ${WEEKEND_JOBS[m].slice(0, 3).map(([, t]) => t.replace(/\.$/, '').replace(/^./, (c) => c.toLowerCase())).join('; ')}.`,
      crumbs: [['Home', '/'], ['This weekend', '/this-weekend/'], [name, `/weekend-jobs/${monthSlug(m)}/`]],
    });
  }
}

/* Crops most people search for, used to lead month page descriptions with names searchers recognise. */
const POPULAR = ['garlic', 'onion', 'broad-bean', 'potato', 'tomato', 'pea', 'strawberry', 'lettuce', 'carrot', 'raspberry', 'apple', 'courgette',
  'bean', 'french-bean', 'beetroot', 'spinach', 'kale', 'leek', 'chilli', 'cabbage', 'radish', 'parsnip', 'brussels-sprouts', 'rhubarb', 'spring-onion', 'cucumber'];
const popularFirst = (list, k = 3) => [...list].sort((a, b) => {
  const ia = POPULAR.indexOf(a.id), ib = POPULAR.indexOf(b.id);
  return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a.name.localeCompare(b.name, 'en-GB');
}).slice(0, k).map((p) => plural(p.name));
function plural(name) {
  if (/ and /.test(name)) return name.split(' and ').map(plural).join(' and ');
  const n = name.toLowerCase().replace(/^french /, 'French ');
  if (/[^s]s$|^(microgreens|watercress|land cress)$/.test(n)) return n;
  if (/^(garlic|lettuce|spinach|kale|rhubarb|beetroot|chard|rocket|sweetcorn|asparagus|celery|celeriac|squash|brussels sprouts)$/.test(n)) return n;
  if (/(o|ch|sh|x|s)$/.test(n)) return n + 'es';
  if (/[^aeiou]y$/.test(n)) return n.slice(0, -1) + 'ies';
  if (/lli$/.test(n)) return n + 'es';
  return n + 's';
}
const andList = (xs) => xs.length > 1 ? xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1] : xs.join('');

/* Quick answers and links in from related pages for every What to sow, What to preserve and pest page.
   Hand-written entries in seo-links.mjs win. Each page gets links from 3 related pages: crop pages for the month pages
   (crops sown, or in season, that month) and similar problems for the pest pages. Links are spread out so no page
   gets more than a few of these. */
function addMonthAndPestSeo() {
  const byName = [...PLANTS].sort((a, b) => a.name.localeCompare(b.name, 'en-GB'));
  const has = (p, k, m) => CALENDAR[p.id][k][m] === '1';
  const popRank = (p) => { const i = POPULAR.indexOf(p.id); return i < 0 ? 999 : i; };
  const byPop = (list) => [...list].sort((a, b) => popRank(a) - popRank(b) || (PHOTOS.has(b.id) - PHOTOS.has(a.id)) || a.name.localeCompare(b.name, 'en-GB'));
  const top3 = (list) => andList(popularFirst(list));
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  const load = new Map(); /* page -> how many of these links it already carries */
  const targets = []; /* [target path, link text, ranked source paths, most links per source page] */

  FULL_MONTHS.forEach((name, m) => {
    const indoors = byName.filter((p) => has(p, 'i', m));
    const outside = byName.filter((p) => has(p, 'o', m));
    const harvest = byName.filter((p) => has(p, 'h', m));
    const sowPath = `/what-to-sow/${monthSlug(m)}/`;
    const some = (list, what, where) => (list.length > 3 ? `${list.length} ${what} ${where}, such as ${top3(list)}` : `${top3(list)} ${where}`);
    const first = outside.length
      ? `In ${name} in the UK you can sow or plant ${some(outside, 'crops', 'outside')}${indoors.length ? `, and start ${some(indoors, 'more', 'indoors')}` : ''}.`
      : `In ${name} in the UK it is too cold to sow much outside, but you can start ${some(indoors, 'crops', 'indoors')}.`;
    const second = harvest.length ? `Ready to harvest now: ${harvest.length > 3 ? `${harvest.length} crops, such as ${top3(harvest)}` : top3(harvest)}.` : 'Little is ready to harvest yet.';
    QUICK_ANSWERS[sowPath] ||= `${first} ${second}`;
    targets.push([sowPath, `What to sow and plant in ${name}`, byPop([...outside, ...indoors.filter((p) => !outside.includes(p))]).map((p) => `/plants/${p.id}/`), 2]);

    const presPath = `/what-to-preserve/${monthSlug(m)}/`;
    const soon = byName.filter((p) => has(p, 'h', (m + 1) % 12) && !has(p, 'h', m));
    /* The best way to keep a crop for later: the first proper storage method, not the fridge or a picking tip. */
    const KEEP = /freez|store|dry|pickl|jam|jelly|chutney|cure|bottl|leave|clamp|heel|syrup|cordial|preserve|oil|vinegar|sauce|ferment|juice/i;
    const keepWay = (p) => (STORAGE[p.id] || []).find(([w]) => KEEP.test(w) && !/^fridge/i.test(w));
    const keepers = byPop(harvest.filter(keepWay)).slice(0, 3).map((p) => {
      const [way, , keeps] = keepWay(p);
      return `${plural(p.name)}, ${lower(way)} (${/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/.test(keeps) ? keeps : lowerFirst(keeps)})`;
    });
    QUICK_ANSWERS[presPath] ||= harvest.length
      ? `In ${name}, ${harvest.length} crops are in season in the UK, including ${top3(harvest)}. Good ways to keep them: ${keepers.join('; ')}.`
      : `Very little is harvested in the UK in ${name}, so use up the crops you have stored. ${soon.length ? `Coming soon: ${top3(soon)}.` : ''}`.trim();
    targets.push([presPath, `What's in season in ${name} and how to store it`, byPop(harvest).map((p) => `/plants/${p.id}/`), 2]);
  });

  const PLURAL = /\band\b|s$/;
  const SINGULAR = new Set(['pea-bean-weevil', 'blight', 'root-rot', 'scab']);
  const VERB = { rust: 'shows as', 'leaf-spot': 'shows as' };
  for (const e of PESTS) {
    const path = `/pests/${e.id}/`;
    const bare = e.name.replace(/\s*\(.*\)$/, '');
    const fragment = /^(an? )/i.test(e.summary) || /^\S+( \S+){0,5} (that|whose|caused by)\b/i.test(e.summary);
    const verb = VERB[e.id] || (!SINGULAR.has(e.id) && PLURAL.test(bare) && !/(ss|is|us)$/.test(bare) ? 'are' : 'is');
    /* "Flea beetle is tiny jumping beetles" reads badly, so a singular name before a plural description gets a colon instead. */
    const first = !fragment ? e.summary : verb === 'is' && !/^an? /i.test(e.summary) && !VERB[e.id] ? `${e.name}: ${lowerFirst(e.summary)}` : `${e.name} ${verb} ${lowerFirst(e.summary)}`;
    const second = /nothing to spray|tolerate/i.test(e.control[0]) ? e.prevent[0] : e.control[0];
    QUICK_ANSWERS[path] ||= `${first} ${second}`;
    const mine = pestCrops.get(e.id);
    const score = (o) => { const theirs = pestCrops.get(o.id); const shared = [...mine].filter((c) => theirs.has(c)).length; const all = new Set([...mine, ...theirs]).size || 1; return shared / all + (o.kind === e.kind ? 0.2 : 0); };
    const ranked = PESTS.filter((o) => o.id !== e.id).map((o) => [o, score(o)]).sort((a, b) => b[1] - a[1] || a[0].name.localeCompare(b[0].name, 'en-GB')).map(([o]) => `/pests/${o.id}/`);
    targets.push([path, pestPageTitle(e.name), ranked, 4]);
  }

  /* Three rounds: each page takes its best related page that still has room, so the links are shared out evenly. */
  for (let round = 0; round < 3; round++) {
    for (const [path, text, sources, most] of targets) {
      const src = sources.find((s) => (load.get(s) || 0) < most && !(RELATED_LINKS[s] || []).some(([, h]) => h === path))
        || sources.find((s) => !(RELATED_LINKS[s] || []).some(([, h]) => h === path));
      if (!src) continue;
      (RELATED_LINKS[src] ||= []).push([cap(text), path]);
      load.set(src, (load.get(src) || 0) + 1);
    }
  }
}

function buildMonthly() {
  const byName = [...PLANTS].sort((a, b) => a.name.localeCompare(b.name, 'en-GB'));
  const has = (p, k, m) => CALENDAR[p.id][k][m] === '1';

  /* What to sow in <month> */
  FULL_MONTHS.forEach((name, m) => {
    const indoors = byName.filter((p) => has(p, 'i', m));
    const outside = byName.filter((p) => has(p, 'o', m));
    const harvest = byName.filter((p) => has(p, 'h', m));
    const prev = (m + 11) % 12, next = (m + 1) % 12;
    const typedTag = (p, k) => { const ts = typesNow(p, [k], m); return `<a href="${typeHref(p, ts)}" class="tag tag-link${kh(p)}">${esc(p.name)}${ts.length ? ` <span class="tag-type">(${esc(typeLabel(ts))})</span>` : ''}</a>`; };
    const section = (title, items, empty, k) => `<h2>${title} <span class="count">(${items.length})</span></h2>\n${items.length ? `<p class="card-tags">${items.map((p) => typedTag(p, k)).join('')}</p>` : `<p class="muted">${empty}</p>`}`;
    const body = `
<h1>What to sow and plant in ${name}</h1>
<p class="lead">${SOW_NOTES[m]}</p>
<p>In the UK in ${name}, ${indoors.length ? `${n(indoors.length, 'crop')} can be sown indoors` : 'there is little to sow indoors'}${outside.length ? `, ${outside.length} can be sown or planted outside` : ''} and ${harvest.length} ${harvest.length === 1 ? 'is' : 'are'} ready to harvest. Timings are typical for the UK and shift with your region, so <a href="/calendar/">enter your postcode on the planting calendar</a> to adjust them.</p>
${monthNav('what-to-sow', m)}
${section('Sow or start indoors', indoors, `Nothing needs sowing indoors in ${name}.`, 'i')}
${section('Sow or plant outside', outside, `Nothing to sow or plant outside in ${name}.`, 'o')}
${section('Ready to harvest', harvest, `Nothing is ready to harvest in ${name}. See what to <a href="/what-to-preserve/${monthSlug(m)}/">preserve in ${name}</a>.`, 'h')}
<p class="muted small-note">Tap any crop for full sowing, growing and harvesting advice.</p>
<p><a href="/what-to-sow/${monthSlug(prev)}/">&larr; ${FULL_MONTHS[prev]}</a> &middot; <a href="/what-to-sow/${monthSlug(next)}/">${FULL_MONTHS[next]} &rarr;</a> &middot; <a href="/what-to-preserve/${monthSlug(m)}/">What to preserve in ${name}</a> &middot; <a href="/calendar/">Full planting calendar</a></p>`;
    addPage({
      path: `/what-to-sow/${monthSlug(m)}/`, section: 'calendar', body, ...withinTitle(`What to sow and plant in ${name} (UK)`),
      description: `What to plant in ${name} in the UK${outside.length || indoors.length ? `, including ${andList(popularFirst(outside.length ? outside : indoors))}` : ''}: ${outside.length} crops to sow or plant outside, ${indoors.length} to start indoors and ${harvest.length} to harvest.`,
      crumbs: [['Home', '/'], ['What to sow', '/what-to-sow/'], [name, `/what-to-sow/${monthSlug(m)}/`]],
    });
  });

  addPage({
    path: '/what-to-sow/', section: 'calendar', title: 'What to sow and plant each month (UK)',
    description: 'A month-by-month guide to what to sow, plant and harvest in the UK, with the crops to start indoors and outside each month.',
    crumbs: [['Home', '/'], ['What to sow', '/what-to-sow/']],
    body: `
<h1>What to sow and plant each month</h1>
<p class="lead">Pick a month to see what to sow indoors, what to sow or plant outside, and what is ready to harvest in the UK.</p>
<p><a class="btn" href="/what-to-sow/${monthSlug(new Date().getMonth())}/" data-this-month="what-to-sow">What to sow this month</a></p>
<div class="grid">${FULL_MONTHS.map((n, m) => {
      const sow = byName.filter((p) => has(p, 'i', m) || has(p, 'o', m)).length;
      return `<a href="/what-to-sow/${monthSlug(m)}/" class="card card-link"><h3>${n}</h3><p class="muted">${sow} crops to sow or plant, ${byName.filter((p) => has(p, 'h', m)).length} to harvest</p></a>`;
    }).join('')}</div>
<p class="muted small-note">Looking for something to do with a glut? See <a href="/what-to-preserve/">what to preserve each month</a> or the <a href="/calendar/">full planting calendar</a>.</p>`,
  });

  /* What to preserve in <month> */
  FULL_MONTHS.forEach((name, m) => {
    const next = (m + 1) % 12, prevM = (m + 11) % 12;
    const inSeason = byName.filter((p) => has(p, 'h', m));
    const soon = byName.filter((p) => has(p, 'h', next) && !has(p, 'h', m));
    const item = (p) => {
      const ways = STORAGE[p.id].slice(0, 3);
      return `<li class="${KID_HIDE.has(p.id) ? 'kid-hide' : ''}"><a href="/plants/${p.id}/#usage-and-storage"><strong>${esc(p.name)}</strong></a>: ${ways.map(([mt, how, keeps]) => `<span>${esc(mt.toLowerCase())}</span> (${esc(keeps)})`).join(', ')}</li>`;
    };
    const body = `
<h1>What to preserve and store in ${name}</h1>
<p class="lead">${PRES_NOTES[m]}</p>
<p>${inSeason.length ? `${n(inSeason.length, 'crop')} ${inSeason.length === 1 ? 'is' : 'are'} in season in the UK in ${name}. Here is how to keep each one for later.` : `Very little is harvested in the UK in ${name}, so this is a good month to use up what you have stored.`} Storage times are a guide. Use clean jars and containers, and follow tested guidance for bottling or canning low-acid foods.</p>
${monthNav('what-to-preserve', m)}
${inSeason.length ? `<h2>In season now <span class="count">(${inSeason.length})</span></h2>\n<ul class="store-ul">\n${inSeason.map(item).join('\n')}\n</ul>` : ''}
${soon.length ? `<h2>Coming in ${FULL_MONTHS[next]} <span class="count">(${soon.length})</span></h2>\n<p class="muted">Get jars, freezer bags and space ready for these.</p>\n<p class="card-tags">${tagList(soon)}</p>` : ''}
<p><a href="/what-to-preserve/${monthSlug(prevM)}/">&larr; ${FULL_MONTHS[prevM]}</a> &middot; <a href="/what-to-preserve/${monthSlug(next)}/">${FULL_MONTHS[next]} &rarr;</a> &middot; <a href="/what-to-sow/${monthSlug(m)}/">What to sow in ${name}</a> &middot; <a href="/preserving/">All preserving methods</a></p>`;
    addPage({
      path: `/what-to-preserve/${monthSlug(m)}/`, section: 'preserving', body, ...withinTitle(`What's in season in ${name} and how to store it`),
      description: `${inSeason.length ? `In season in the UK in ${name}: ${inSeason.length > 3 ? `${popularFirst(inSeason).join(', ')} and ${inSeason.length - 3} more` : andList(popularFirst(inSeason))}, with the best way to freeze, dry, pickle or store each one` : `Little is in season in the UK in ${name}. How to use your stored harvest`}.`,
      crumbs: [['Home', '/'], ['What to preserve', '/what-to-preserve/'], [name, `/what-to-preserve/${monthSlug(m)}/`]],
    });
  });

  addPage({
    path: '/what-to-preserve/', section: 'preserving', title: 'What to preserve and store each month (UK)',
    description: 'Month by month, which home-grown crops to freeze, dry, pickle or store in the UK, with the best way to keep each one.',
    crumbs: [['Home', '/'], ['What to preserve', '/what-to-preserve/']],
    body: `
<h1>What to preserve each month</h1>
<p class="lead">Pick a month to see which crops are in season and the best ways to keep them, from freezing to chutney.</p>
<p><a class="btn" href="/what-to-preserve/${monthSlug(new Date().getMonth())}/" data-this-month="what-to-preserve">What to preserve this month</a></p>
<div class="grid">${FULL_MONTHS.map((n, m) => `<a href="/what-to-preserve/${monthSlug(m)}/" class="card card-link"><h3>${n}</h3><p class="muted">${byName.filter((p) => has(p, 'h', m)).length} crops in season</p></a>`).join('')}</div>
<p class="muted small-note">See every method in one place on the <a href="/preserving/">preserving page</a>, or <a href="/what-to-sow/">what to sow each month</a>.</p>`,
  });
}

function buildGlossary() {
  const sorted = [...GLOSSARY].sort((a, b) => a.name.localeCompare(b.name, 'en-GB'));
  const body = `
<h1>Gardening Words Explained</h1>
<p class="lead">Plain-English meanings for the gardening words used on this site. On each plant page, the first time one of these words appears, you can tap it to come here.</p>
<dl class="glossary">
${sorted.map((g) => `<div class="gloss-item" id="${g.id}"><dt>${esc(g.name)}</dt><dd>${esc(g.plain)}</dd></div>`).join('\n')}
</dl>
<p class="muted small-note">Is a word missing or still confusing? Tell us and we will add it.</p>`;
  addPage({
    path: '/glossary/', section: 'glossary', body, title: 'Gardening Words Explained: a plain-English glossary',
    description: `Simple meanings for ${GLOSSARY.length} gardening words, from mulch and fleece to hardy, bolting and brassica.`,
    crumbs: [['Home', '/'], ['Glossary', '/glossary/']],
  });
}

function buildBeginners() {
  const sunInfo = { full: ['☀️', 'Full sun', '6 or more hours of direct sun'], partial: ['⛅', 'Partial shade', '3 to 6 hours of sun, or bright shade'], shade: ['☁️', 'Shade', 'Less than 3 hours of direct sun'] };
  const orBits = (a, b) => [...a].map((c, k) => (c === '1' || b[k] === '1' ? '1' : '0')).join('');
  const cropCard = (id) => {
    const p = plantMap.get(id); const c = CALENDAR[p.id];
    return `<a class="beg-crop card-link" href="/plants/${p.id}/">${plantImg(p)}<span class="beg-body"><strong>${esc(p.name)}</strong><span class="beg-why">${esc(WHY[id])}</span><span class="beg-when">Sow or plant: ${esc(monthRanges(orBits(c.i, c.o)) || 'see page')}</span></span></a>`;
  };
  const sizeSections = SIZES.map((sz) => `<section class="beg-size" data-bsize="${sz.id}">
  <h3>${esc(sz.title)}</h3>
  <div class="beg-suns">
    ${Object.keys(sunInfo).map((sun) => `<div class="beg-sun" data-bsun="${sun}">
      <h4>${sunInfo[sun][0]} ${sunInfo[sun][1]} <span class="muted small-note">(${sunInfo[sun][2]})</span></h4>
      <div class="beg-crops">${PICKS[sz.id][sun].map(cropCard).join('')}</div>
      <p class="beg-add-row" data-add-row hidden><button type="button" class="btn-garden" data-add-crops="${PICKS[sz.id][sun].join(',')}">+ Add these ${PICKS[sz.id][sun].length} to my garden</button> <span class="beg-added" data-add-msg aria-live="polite"></span></p>
    </div>`).join('\n    ')}
  </div>
</section>`).join('\n');
  const stepList = (steps) => `<ol class="soil-steps">${steps.map(([h, t]) => `<li><strong>${esc(h)}.</strong> ${esc(t)}</li>`).join('')}</ol>`;
  const soilAcc = Object.entries(SOIL).map(([id, v]) => accordion(`soil-${id}`, v.title, `${stepList(v.steps)}<p class="callout"><strong>Tip:</strong> ${esc(v.tip)}</p>`, id === 'ground')).join('\n');
  const li = (items) => `<ul class="tips">${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
  const buyBody = `
<h3>Everyone needs</h3>
<ul class="buy-list">${BUY.essentials.map(([n, t]) => `<li><strong>${esc(n)}.</strong> ${esc(t)}</li>`).join('')}</ul>
<h3>Then add, for your garden size</h3>
<div class="grid buy-grid">${SIZES.map((sz) => `<div class="card"><h4>${esc(sz.short)}</h4>${li(BUY.bySize[sz.id])}</div>`).join('')}</div>
<div class="grid buy-grid">
  <div class="card"><h4>Buy later, if you need it</h4>${li(BUY.later)}</div>
  <div class="card"><h4>Skip for now</h4>${li(BUY.skip)}</div>
</div>
<h3>A rough first-year budget</h3>
<table class="budget"><tbody>${BUY.budget.map(([a, b]) => `<tr><th scope="row">${esc(a)}</th><td>${esc(b)}</td></tr>`).join('')}</tbody></table>
<p class="muted small-note">These are rough guides only and prices vary. You can spend much less by sharing seeds, reusing pots and making your own compost.</p>`;
  const yearBody = `<ol class="year-list">${YEAR.map(([w, t]) => `<li><strong>${esc(w)}</strong><span>${esc(t)}</span></li>`).join('')}</ol>`;
  const body = `
<h1>Beginner’s Guide to Growing Your Own</h1>
<p class="lead">Never grown anything before? This guide shows you what to grow for your garden size and light, how to get your soil ready, and exactly what to buy. Start small and you will be eating your own food within weeks.</p>
<nav class="chip-group jump" aria-label="On this page">
  <a class="chip" href="#crops">1. Choose your crops</a>
  <a class="chip" href="#soil">2. Prepare your soil</a>
  <a class="chip" href="#buy">3. What to buy</a>
  <a class="chip" href="#year">4. Your first year</a>
</nav>
<div class="grid grid-3 rules">
  <div class="card"><h3>Start small</h3><p class="muted">Pick 3 to 5 crops, not 20. A small, well-looked-after patch beats a big, neglected one.</p></div>
  <div class="card"><h3>Water steadily</h3><p class="muted">Most beginner failures are from too little water in dry spells. Soak well, less often.</p></div>
  <div class="card"><h3>Pick often</h3><p class="muted">Regular picking keeps beans, courgettes and salad leaves producing for longer.</p></div>
</div>

<h2 id="crops">1. Choose your crops</h2>
<p>Every crop below is rated <strong>Easy</strong>, and is chosen because it forgives mistakes and gives you something to eat quickly. Pick your garden size and the sunlight your space gets. Not sure? See our <a href="/sizes/">garden sizes guide</a>.</p>
<div class="filter-panel" id="begFilters" hidden>
  <fieldset class="chip-group"><legend>Garden size</legend>
    ${chip('bsize', 'all', 'All sizes', true)}
    ${SIZES.map((sz) => chip('bsize', sz.id, esc(sz.short))).join('\n    ')}
  </fieldset>
  <fieldset class="chip-group"><legend>Sunlight</legend>
    ${chip('bsun', 'all', 'Any sunlight', true)}
    ${Object.entries(sunInfo).map(([id, v]) => chip('bsun', id, `${v[0]} ${v[1]}`)).join('\n    ')}
  </fieldset>
</div>
${sizeSections}
<p class="callout"><strong>Next:</strong> found a few you like? <a href="/my-garden/">Add them to My Garden</a> and we will tell you what to sow, plant and harvest each month.</p>

<h2 id="soil">2. Prepare your soil</h2>
<p>Good soil is the biggest thing you can do to help your crops. Choose the way you will be growing.</p>
${soilAcc}

<h2 id="buy">3. What to buy</h2>
${buyBody}

<h2 id="year">4. Your first year</h2>
${yearBody}
<p>Want the basics in seven short steps? Read <a href="/howto/">how to grow your own food</a>. Check the <a href="/calendar/">planting calendar</a> and enter your postcode to see dates for your area. Stuck on a word? See <a href="/glossary/">gardening words explained</a>, and <a href="/pests/">pests and diseases</a> if something goes wrong.</p>`;
  addPage({
    path: '/beginners/', section: 'beginners', body: glossify(body), title: 'Beginner’s Guide: what to grow, how to prepare soil and what to buy',
    description: 'A first-time grower’s guide to the easiest crops for your garden size and sunlight, how to prepare soil for planting, and a simple shopping list.',
    crumbs: [['Home', '/'], ['Beginner’s Guide', '/beginners/']],
  });
}

function buildKids() {
  for (const k of KID_PROJECTS) if (k.crop && !plantMap.has(k.crop)) throw new Error(`Kids project ${k.id} links to unknown crop ${k.crop}`);
  for (const r of KID_RECIPES) for (const u of r.uses) if (!plantMap.has(u)) throw new Error(`Kids recipe ${r.id} uses unknown crop ${u}`);
  const projects = KID_PROJECTS.map((k, n) => `<article class="kid-project" id="${k.id}">
  <header><span class="kid-emoji" aria-hidden="true">${k.emoji}</span><div><h3>${esc(k.title)}</h3><p class="muted">${esc(k.blurb)}</p></div></header>
  <p class="kid-facts"><span class="kid-badge">⏱ ${esc(k.wait)}</span> <span class="kid-badge">📅 ${esc(k.start)}</span> <span class="kid-badge">⭐ ${esc(k.level)}</span></p>
  <h4>You will need</h4>
  <ul class="kid-need">${k.need.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
  <h4>Let’s go!</h4>
  <ol class="kid-steps">${k.steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>
  <p class="kid-fact"><strong>Did you know?</strong> ${esc(k.fact)}</p>
  <p class="kid-adult"><strong>Grown-up helper:</strong> ${esc(k.adult)}</p>
  ${k.crop ? `<p><a href="/plants/${k.crop}/">More about growing ${esc(lower(plantMap.get(k.crop).name))} &rarr;</a></p>` : ''}
</article>`).join('\n');
  const recipes = KID_RECIPES.map((r) => `<article class="kid-project kid-recipe" id="${r.id}">
  <header><span class="kid-emoji" aria-hidden="true">${r.emoji}</span><div><h3>${esc(r.title)}</h3><p class="muted">Great with: ${esc(r.made)}</p></div></header>
  <p class="kid-facts"><span class="kid-badge">🍽 ${esc(r.serves)}</span> <span class="kid-badge">⏱ ${esc(r.time)}</span></p>
  <h4>You will need</h4>
  <ul class="kid-need">${r.ingredients.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
  <h4>Let’s cook!</h4>
  <ol class="kid-steps">${r.steps.map((x) => (x.startsWith('👩‍🍳') ? `<li class="adult-job"><span class="adult-tag">Grown-up job</span> ${esc(x.replace('👩‍🍳', '').trim())}</li>` : `<li>${esc(x)}</li>`)).join('')}</ol>
  <p class="muted small-note">Uses: ${r.uses.map((u) => `<a href="/plants/${u}/">${esc(plantMap.get(u).name)}</a>`).join(', ')}</p>
</article>`).join('\n');
  const body = `
<h1>Growing Food with Kids</h1>
<p class="lead">Six easy projects to grow your own food, and six recipes to cook it. Written for children aged about 6 to 10, with a grown-up helper.</p>
<nav class="chip-group jump" aria-label="On this page">
  <a class="chip" href="#grownups">For grown-ups</a>
  <a class="chip" href="#projects">Grow projects</a>
  <a class="chip" href="#recipes">Recipes</a>
</nav>
<section class="callout kids-notes" id="grownups">
  <h2>For grown-ups</h2>
  <ul class="tips">${KIDS_NOTES.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
</section>
<h2 id="projects">Grow it!</h2>
<p>Start with the cress, which is ready in a week. Then pick a project for the time of year.</p>
<div class="kid-list">
${projects}
</div>
<h2 id="recipes">Cook it!</h2>
<p>When your crops are ready, turn them into something yummy. A grown-up does the jobs marked <span class="adult-tag">Grown-up job</span>.</p>
<div class="kid-list">
${recipes}
</div>
<p class="callout"><strong>Ready for more?</strong> Try the <a href="/beginners/">beginner’s guide</a> to pick crops for your garden, or <a href="/my-garden/">build your own garden</a>.</p>`;
  addPage({
    path: '/kids/', section: 'kids', body, title: 'Growing Food with Kids: easy projects and recipes',
    description: 'Six simple grow-your-own projects for children, from cress heads to a potato treasure bucket, plus six child-friendly recipes to cook what you grow.',
    crumbs: [['Home', '/'], ['Growing with Kids', '/kids/']],
  });
}

function buildInstall() {
  const body = `
<h1>Get the Homegrown Plate app</h1>
<p class="lead">Add Homegrown Plate to your phone, tablet or computer. It opens full screen like an app, loads faster, and the pages you have visited still work when you have no signal in the garden.</p>
<div class="callout" data-install-box hidden>
  <p><strong>Ready to install.</strong> One tap and it is on your home screen.</p>
  <p><button type="button" class="btn-big" data-install-btn>Install the app</button></p>
</div>
<p class="muted" data-installed hidden>You are already using the installed app. Nothing more to do.</p>
<h2>How to install</h2>
<div class="grid">
  <div class="card"><h3>iPhone or iPad</h3><ol><li>Open this site in <strong>Safari</strong>.</li><li>Tap the <strong>Share</strong> button (the square with an arrow).</li><li>Choose <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</li></ol></div>
  <div class="card"><h3>Android</h3><ol><li>Open this site in <strong>Chrome</strong>.</li><li>Tap the install button above, or the <strong>three dots</strong> menu.</li><li>Choose <strong>Install app</strong> (or <strong>Add to Home screen</strong>).</li></ol></div>
  <div class="card"><h3>Computer</h3><ol><li>Open this site in <strong>Chrome</strong> or <strong>Edge</strong>.</li><li>Click the install icon at the right of the address bar, or use the browser menu.</li><li>Choose <strong>Install</strong>.</li></ol></div>
</div>
<h2>What you get</h2>
<ul>
  <li>Quick links on the app icon to My Garden, the Planting Calendar and Growing with Kids.</li>
  <li>Pages you have already opened work offline. Your garden is saved on your device.</li>
  <li>No account and no cost. It is the same site, just easier to reach.</li>
</ul>`;
  addPage({
    path: '/install/', section: '', body, title: 'Get the Homegrown Plate app',
    description: 'Install Homegrown Plate on your phone, tablet or computer for quick access and offline use in the garden.',
    crumbs: [['Home', '/'], ['Get the app', '/install/']],
  });
}

const MEMBER_PRICE = '£12 a year';

/* Free vs member: what each kind of visitor gets. site.js fills in the join / manage buttons. */
function buildMembership() {
  const yes = '<span class="mem-yes" aria-label="Yes">&#10003;</span>', no = '<span class="mem-no" aria-label="No">&ndash;</span>';
  const rows = [
    ['Every plant guide, recipe, calendar and preserving guide', yes, yes, yes],
    ['Dates adjusted for your area', yes, yes, yes],
    ['Crops in My Garden', 'Up to 5', 'Up to 8', '<strong>As many as you like</strong>'],
    ['Jobs for your own crops and area', 'This month', 'Any month, so you can plan ahead', 'Any month, so you can plan ahead'],
    ['Your garden on every device', no, yes, yes],
    ['Your year plan: what to sow, plant and harvest for your crops, on one page to print', no, no, yes],
    ['Week-ahead plan: jobs for your crops with the forecast for your area and the best day for each one', no, no, yes],
  ];
  const body = `
<h1>Membership</h1>
<p class="lead">Everything on Homegrown Plate is free to read, and My Garden shows this month&rsquo;s jobs for your own crops. A free account lets you plan ahead month by month and keeps your garden on every device. Membership adds a year plan to print, a plan for the week ahead, built around the weather, and room for every crop you grow.</p>
<div class="mem-actions card" data-member-actions data-price="${MEMBER_PRICE}" aria-live="polite"><p class="muted">Loading&hellip;</p></div>
<div class="table-wrap"><table class="mem-table">
  <thead><tr><th scope="col"><span class="sr-only">Feature</span></th><th scope="col">No account</th><th scope="col">Free account</th><th scope="col">Member<br><span class="mem-price">${MEMBER_PRICE}</span></th></tr></thead>
  <tbody>
${rows.map((r) => `    <tr><th scope="row">${r[0]}</th><td>${r[1]}</td><td>${r[2]}</td><td>${r[3]}</td></tr>`).join('\n')}
  </tbody>
</table></div>
<h2>The week-ahead plan</h2>
<p>Each week, members get one list of jobs: what to sow, plant, harvest and look after for the crops in their garden, plus the general jobs for the time of year. Next to each job are the days in the coming week when the weather suits it, for example the driest, calmest days for planting out, or a wet day for sowing indoors. It warns you when frost, strong wind or heavy rain is on the way, and tells you when the rain will do your watering for you.</p>
<h2>Your year plan</h2>
<p>Print what to sow, plant and harvest for your own crops, month by month, with dates for your area. It fits on one A4 page for most gardens, ready for the shed or the fridge. <a href="/my-year-plan/">Try it with your crops</a>.</p>
<h2>How membership works</h2>
<ul>
  <li>Membership costs ${MEMBER_PRICE} and renews each year. You can cancel any time from <a href="/account/">your account</a>, and you stay a member until the end of the year you paid for.</li>
  <li>Card payments are handled by Stripe. Your card details never reach this site.</li>
  <li>Changed your mind? Email <a href="mailto:hello@homegrownplate.co.uk">hello@homegrownplate.co.uk</a> within 14 days of paying for a full refund.</li>
  <li>Been given a code? Enter it on <a href="/account/">your account page</a> for member access for the time it gives. If you then join, your first payment is only taken when the code time runs out.</li>
  <li>If your membership ends, you keep every crop already in your garden. You just cannot add more than 8 until you remove some or join again.</li>
</ul>`;
  addPage({
    path: '/membership/', section: 'account', body, title: 'Membership: free and member features',
    description: `What you get with no account, a free account and membership (${MEMBER_PRICE}): crop limits, monthly plans for your garden, a year plan to print and a week-ahead plan with the weather forecast.`,
    crumbs: [['Home', '/'], ['Membership', '/membership/']],
  });
}

const CONTACT_EMAIL = 'hello@homegrownplate.co.uk'; /* forwarded to the owner's inbox with Cloudflare Email Routing */

function buildAccount() {
  const field = (id, label, type, ac, extra = '') => `<p class="acct-field"><label for="${id}">${label}</label><input id="${id}" name="${id}" type="${type}" autocomplete="${ac}" ${extra}></p>`;
  const body = `
<h1>Your account</h1>
<noscript><p class="empty">Accounts need JavaScript. You can still use the whole site without one.</p></noscript>
<div id="acct" hidden>
  <section id="acctOut">
    <p class="yp-note" data-next-note hidden>Nearly there. Create a free account, or sign in, and we&rsquo;ll take you to your growing plan.</p>
    <p class="lead">Save your garden to a free account and it follows you: the same crops, ticked-off jobs and area on your phone, tablet and computer, even after you clear your browser. You do not need an account to use the site.</p>
    <div class="acct-google" data-google hidden>
      <a class="btn-google" href="/api/auth/google">Continue with Google</a>
      <p class="acct-error" role="alert" data-google-error></p>
      <p class="acct-or"><span>or use your email address</span></p>
    </div>
    <div class="acct-tabs" role="tablist" aria-label="Account">
      <button type="button" class="chip" role="tab" id="tabIn" aria-selected="true" aria-controls="formIn">Sign in</button>
      <button type="button" class="chip" role="tab" id="tabUp" aria-selected="false" aria-controls="formUp">Create account</button>
    </div>
    <form id="formIn" class="card acct-form" novalidate>
      <h2>Sign in</h2>
      ${field('inEmail', 'Email address', 'email', 'username', 'required maxlength="254"')}
      ${field('inPass', 'Password', 'password', 'current-password', 'required maxlength="128"')}
      <p class="acct-error" role="alert" data-error></p>
      <button class="btn-big" type="submit">Sign in</button>
    </form>
    <form id="formUp" class="card acct-form" novalidate hidden>
      <h2>Create account</h2>
      ${field('upEmail', 'Email address', 'email', 'username', 'required maxlength="254"')}
      ${field('upPass', 'Choose a password', 'password', 'new-password', 'required minlength="10" maxlength="128" aria-describedby="upHelp"')}
      <p class="muted small-note" id="upHelp">At least 10 characters. A few random words works well. <strong>Keep it safe:</strong> we cannot reset a forgotten password yet.</p>
      <p class="muted small-note">We save your email, a scrambled version of your password, your garden and your choice about emails. Nothing else, and we never sell it. See the <a href="/privacy/">privacy page</a>.</p>
      <label class="check acct-news" for="upNews"><input type="checkbox" id="upNews"> <span>Email me growing tips and news from Homegrown Plate. You can stop these at any time.</span></label>
      <p class="acct-error" role="alert" data-error></p>
      <button class="btn-big" type="submit">Create my account</button>
    </form>
  </section>
  <section id="acctIn" hidden>
    <p class="lead">Signed in as <strong id="acctEmail"></strong>. <span id="acctStatus" class="muted">Your garden is saved to your account.</span></p>
    <div class="card" id="acctMember"><h2>Membership</h2><div data-member-actions data-price="${MEMBER_PRICE}" aria-live="polite"></div><p class="muted small-note"><a href="/membership/">Compare free and member features</a></p></div>
    <div class="card"><h2>Your garden</h2><p>Changes you make on any device are saved automatically and appear on your other devices next time you open the site.</p><p><a class="btn-small" href="/my-garden/">Go to My Garden</a></p><p data-admin-link hidden><a class="btn-small" href="/admin/">Open the visitor dashboard</a></p></div>
    <div class="card"><h2>Emails</h2>
      <label class="check acct-news" for="acctNews"><input type="checkbox" id="acctNews" disabled> <span>Email me growing tips and news from Homegrown Plate. You can stop these at any time.</span></label>
      <p class="muted small-note" id="acctNewsMsg" role="status"></p>
    </div>
    <div class="card"><h2>Look after your account</h2>
      <p><button type="button" class="chip" id="acctOutBtn">Sign out</button> <a class="chip" href="/api/export" download>Download my data</a></p>
      <details><summary data-pw-summary>Change password</summary>
        <form id="formPw" class="acct-form" novalidate>
          <p class="muted small-note" data-pw-google hidden>You sign in with Google. You can also set a password, so you can sign in with your email address too.</p>
          <div data-pw-current>${field('pwCur', 'Current password', 'password', 'current-password', 'required maxlength="128"')}</div>
          ${field('pwNew', 'New password (10+ characters)', 'password', 'new-password', 'required minlength="10" maxlength="128"')}
          <p class="acct-error" role="alert" data-error></p>
          <button class="chip" type="submit" data-pw-button>Change password</button>
        </form>
        <p class="muted small-note">Changing it signs you out on your other devices.</p>
      </details>
      <details><summary>Delete my account</summary>
        <form id="formDel" class="acct-form" novalidate>
          <p>This permanently deletes your email, password (if you have one) and saved garden from our servers, and stops any membership payments. The garden on this device stays. It cannot be undone.</p>
          <div data-del-pass>${field('delPass', 'Your password', 'password', 'current-password', 'required maxlength="128"')}</div>
          <div data-del-confirm hidden>${field('delConfirm', 'Type your email address to confirm', 'email', 'off', 'maxlength="254"')}</div>
          <p class="acct-error" role="alert" data-error></p>
          <button class="chip chip-danger" type="submit">Delete everything</button>
        </form>
      </details>
    </div>
  </section>
</div>`;
  addPage({
    path: '/account/', section: 'account', body, title: 'Your account: save your garden on every device',
    description: 'Create a free Homegrown Plate account to keep your garden, ticked-off jobs and area on all your devices.',
    crumbs: [['Home', '/'], ['Account', '/account/']],
  });
}

function buildPrivacy() {
  const body = `
<h1>Privacy</h1>
<p class="lead">Homegrown Plate is a small independent gardening site for the UK. This page explains in plain words what we keep and why.</p>
<h2>Who runs this site</h2>
<p>Homegrown Plate is run by Mark Kozlowski, a sole trader based in the UK, who is responsible for the personal data described on this page (the "data controller"). Homegrown Plate is registered with the Information Commissioner's Office (ICO), the UK's data protection regulator. For any question about your data, email <a href="mailto:hello@homegrownplate.co.uk">hello@homegrownplate.co.uk</a>.</p>
<h2>If you just browse</h2>
<p>You do not need an account. Your garden, area, ticked-off jobs and kids mode setting are kept only in your own browser, and nothing about them is sent to us.</p>
<h2>If you create an account</h2>
<p>We keep:</p>
<ul>
  <li>your <strong>email address</strong>, to recognise you when you sign in;</li>
  <li>a <strong>scrambled copy of your password</strong>, if you chose one (we cannot read your password);</li>
  <li>if you sign in with Google, the <strong>account number Google gives us</strong> for you, so we recognise you next time. Google tells us your email address and confirms it is yours. We do not ask for your name, photo, contacts or anything else, and Google does not see your garden;</li>
  <li>your <strong>garden</strong>: the crops you added, jobs you ticked off, your region and the first letters of your postcode (never your full postcode), and whether kids mode is on;</li>
  <li>if you asked for growing tips and news by email, the <strong>date you said yes</strong>;</li>
  <li>a small sign-in record on each device so you stay signed in for up to 30 days, and short-lived technical records (such as failed sign-in attempts) to block password guessing.</li>
</ul>
<p>We use this to give you your saved garden, and to email you only as described below. We do not sell it, share it for advertising, or use it to profile you. The site sets no advertising or tracking cookies; the only cookie is the sign-in cookie, which exists only if you sign in.</p>
<h2>When we email you</h2>
<ul>
  <li><strong>About your account or membership:</strong> we may email you when there is something you need to know, such as a problem with a payment or a change to what your membership includes.</li>
  <li><strong>To ask for your views:</strong> now and then we may email to ask what you think of the site or your membership. You never have to reply, and you can tell us not to ask again. We do this because it helps us make the site better (our "legitimate interests").</li>
  <li><strong>Growing tips and news:</strong> only if you tick the box to say yes (your "consent"). You can stop at any time on <a href="/account/">your account page</a> or from any of these emails.</li>
</ul>
<p>To stop any email that is not essential, write to <a href="mailto:hello@homegrownplate.co.uk">hello@homegrownplate.co.uk</a>.</p>
<h2>Weather forecasts</h2>
<p>If you are signed in, the weekend jobs page asks our server for the forecast for your region (one of six, such as the Midlands or central Scotland). Our server gets it from MET Norway, using a fixed city for each region, so MET Norway never receives your location, postcode or any detail about you. Forecasts are kept for a few hours to avoid repeat requests.</p>
<h2>Counting visits</h2>
<p>We count how many people visit and which pages and features they use, so we can see what is useful. This is done without cookies and without storing anything on your device. We do not save your IP address or browser details. Each visit is given a short anonymous code that is made from your connection and browser together with a random value that is thrown away every day, so we cannot recognise you from one day to the next or build a profile of you. We also keep your rough country, the type of device (phone, tablet or computer), and the website that sent you here, if any. If your browser sends a Do Not Track or Global Privacy Control signal, we do not count you at all.</p>
<h2>If you become a member</h2>
<p>Membership payments are taken by <a href="https://stripe.com/gb/privacy">Stripe</a>, who handle your card details. We never see or store them. We keep a reference to your Stripe customer and membership, and the date your membership runs to, so we know you are a member. Stripe keeps payment records as the law requires.</p>
<h2>Where it is kept</h2>
<p>Account data is stored with Cloudflare, who also host this site, in a database set up in their European region.</p>
<h2>Your choices</h2>
<ul>
  <li><strong>See your data:</strong> sign in and choose <a href="/account/">Download my data</a>.</li>
  <li><strong>Delete your data:</strong> sign in and choose Delete my account. Everything we hold about you is removed straight away.</li>
  <li><strong>Stop emails:</strong> untick tips and news on <a href="/account/">your account page</a>, or email us.</li>
  <li><strong>Change your mind:</strong> you can stop using an account at any time and keep using the site without one.</li>
  <li><strong>Complain:</strong> if you are unhappy with how we handle your data, please tell us first so we can put it right. You also have the right to complain to the <a href="https://ico.org.uk/make-a-complaint/">ICO</a>.</li>
</ul>
${CONTACT_EMAIL ? `<p>Questions about your data? Email <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>.</p>` : ''}
<p class="muted small-note">If you are unhappy with how your data is handled you can also complain to the Information Commissioner's Office (ico.org.uk).</p>`;
  addPage({
    path: '/privacy/', section: '', body, title: 'Privacy: what Homegrown Plate keeps and why',
    description: 'What Homegrown Plate stores if you create an account, why, and how to download or delete it.',
    crumbs: [['Home', '/'], ['Privacy', '/privacy/']],
  });
}

function buildAbout() {
  const mail = `<a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>`;
  addPage({
    path: '/about/', section: '', title: 'About Homegrown Plate',
    description: 'Homegrown Plate is a free UK guide to growing, cooking and storing your own food, for every size of garden.',
    crumbs: [['Home', '/'], ['About', '/about/']],
    body: `
<h1>About Homegrown Plate</h1>
<p class="lead">Homegrown Plate is a free UK guide to growing your own food, cooking it and keeping it, whether you have a windowsill or an allotment.</p>
<h2>Why I made it</h2>
<p>I'm Mark. My dad has always had an allotment, and watching him grow food is where my love of homegrown food comes from. I had my own allotment for a number of years, until I moved away from the area. Now I grow in a small garden with four raised beds and a greenhouse, and I'm hoping to pass the same love on to my two young sons.</p>
<p>I built Homegrown Plate because the part between planting and eating seems to be missing. Plenty of places tell you how to sow and grow. Far fewer tell you what to do with the crop once it arrives, or how to keep it. From my own experience, not knowing the end uses led to a lot of wasted homegrown food, and I'd love to see that stop. So every crop here covers the whole journey: sowing, growing, harvesting, cooking and storing.</p>
<p>The site is still growing, and where I can I'm adding my own photos from the beds and greenhouse. If something doesn't match what you've found in your own garden, please tell me.</p>
<h2>What you will find here</h2>
<ul>
  <li><a href="/plants/">${PLANTS.length} crops</a> with plain-English advice on sowing, growing, harvesting and storing, written for UK conditions.</li>
  <li>A <a href="/calendar/">planting calendar</a> and <a href="/my-garden/">My Garden</a>, which adjust dates for your part of the country.</li>
  <li><a href="/recipes/">${RECIPES.length} recipes</a> for the things you grow, plus ideas for <a href="/preserving/">preserving a surplus</a>.</li>
  <li>A <a href="/beginners/">beginner's guide</a>, and a <a href="/kids/">section for growing with children</a>.</li>
</ul>
<h2>How to use it</h2>
<p>Sowing and harvest times are typical for the UK and are adjusted for your area using the first letters of your postcode. They are a good guide, not a guarantee: always check your own frost dates, soil and weather. The guidance is general. For specific plant health problems or food safety questions, check with a trusted source such as the RHS or your local garden centre.</p>
<h2>Free to use</h2>
<p>You never need an account to use the site. An optional free <a href="/account/">account</a> saves your garden across devices. The site earns a small commission from some shop links, which never changes what we recommend. Read the <a href="/affiliate-disclosure/">affiliate disclosure</a> and the <a href="/privacy/">privacy page</a>.</p>
<h2>Get in touch</h2>
<p>Spotted a mistake, or have a crop or recipe you would like to see? Email ${mail}. See the <a href="/contact/">contact page</a>.</p>`,
  });

  addPage({
    path: '/contact/', section: '', title: 'Contact Homegrown Plate',
    description: 'How to contact Homegrown Plate about corrections, suggestions, your data or working together.',
    crumbs: [['Home', '/'], ['Contact', '/contact/']],
    body: `
<h1>Contact</h1>
<p class="lead">Email ${mail}. A real person reads it, and we aim to reply within a few days.</p>
<h2>Good reasons to write</h2>
<ul>
  <li><strong>Corrections.</strong> If something on a crop or recipe page looks wrong, please tell us which page and what you think it should say.</li>
  <li><strong>Suggestions.</strong> A crop, recipe or storage method you would like to see.</li>
  <li><strong>Your data.</strong> You can download or delete everything we hold yourself from your <a href="/account/">account page</a>. If you cannot get in, email us from the address you signed up with.</li>
  <li><strong>Working together.</strong> Garden and kitchen brands are welcome to get in touch. See the <a href="/affiliate-disclosure/">affiliate disclosure</a> for how we handle links and sponsorship.</li>
</ul>
<p class="muted small-note">We cannot give personal advice on plant diseases or medical or food-allergy questions.</p>`,
  });

  addPage({
    path: '/affiliate-disclosure/', section: '', title: 'Affiliate disclosure',
    description: 'How Homegrown Plate may earn money from links, and how that never affects what it recommends.',
    crumbs: [['Home', '/'], ['Affiliate disclosure', '/affiliate-disclosure/']],
    body: `
<h1>Affiliate disclosure</h1>
<p class="lead">Homegrown Plate is free to use. This page explains how the site may earn money, so you can judge our advice with the full picture.</p>
<h2>Affiliate links</h2>
<ul>
  <li>Some crop pages have a link to a shop selling that plant. These are <strong>affiliate links</strong>: if you buy through one, we may earn a small commission <strong>at no extra cost to you</strong>.</li>
  <li>We are part of the Awin affiliate network. Shops we currently link to: ${SHOPS.filter((x) => x.live).map((x) => esc(x.name)).join(', ')}.</li>
  <li>Pages with affiliate links say so clearly next to the links.</li>
  <li>Commission never decides what we recommend. We suggest what is useful for the job, and we will not recommend something just because it pays.</li>
  <li>Growing advice and recipes stay free and complete without buying anything.</li>
</ul>
<h2>Sponsored content</h2>
<p>If we are ever paid or given products to feature something, we will label it clearly as sponsored.</p>
<h2>Questions</h2>
<p>Email <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>.</p>`,
  });

  const kit = (items) => `<ul class="kit-list">${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;
  addPage({
    path: '/kit/', section: '', title: 'Essential gardening kit for every garden size',
    description: 'A simple checklist of the basic tools, compost and supplies you need to start growing food, for balconies, small, medium and large gardens.',
    crumbs: [['Home', '/'], ['Essential kit', '/kit/']],
    body: `
<h1>Essential kit for growing your own food</h1>
<p class="lead">You do not need much to start. Here is a simple checklist, then the extras that suit each size of garden. Buy a few good basics rather than a big set.</p>
<h2>The basics, for everyone</h2>
<div class="grid">
${BUY.essentials.map(([a, b]) => `  <div class="card"><h3>${esc(a)}</h3><p class="muted">${esc(b)}</p></div>`).join('\n')}
</div>
<h2>Add these for your garden size</h2>
<div class="grid">
${['balcony', 'small', 'medium', 'large'].map((id) => { const sz = sizeMap.get(id); return `  <div class="card"><h3>${esc(sz.title)}</h3>${kit(BUY.bySize[id])}<p class="muted small-note">Typical start-up cost: ${esc(BUY.budget.find(([n]) => n.toLowerCase().startsWith(sz.short.toLowerCase().split(' ')[0]))?.[1] || 'varies')}</p><a href="/sizes/${id}/">Crops for this size &rarr;</a></div>`; }).join('\n')}
</div>
<h2>Nice to have later</h2>
${kit(BUY.later)}
<h2>Best left out at first</h2>
${kit(BUY.skip)}
<p>New to this? Start with the <a href="/beginners/">beginner's guide</a>.</p>`,
  });
}

function buildAdmin() {
  const body = `
<h1>Dashboard</h1>
<noscript><p class="empty">The dashboard needs JavaScript.</p></noscript>
<div id="dash">
  <div class="dash-by" role="group" aria-label="Show figures by">
    <span class="dash-by-label">Show by</span>
    <button type="button" data-by="day" aria-pressed="true">Day</button>
    <button type="button" data-by="week" aria-pressed="false">Week</button>
    <button type="button" data-by="month" aria-pressed="false">Month</button>
    <button type="button" data-by="year" aria-pressed="false">Year</button>
  </div>
  <div class="dash-tabs" role="tablist" aria-label="Dashboard">
    ${[['visitors', 'Visitors'], ['accounts', 'Accounts'], ['members', 'Paying members'], ['search', 'Search']].map(([id, name], i) => `<button type="button" role="tab" id="tabbtn-${id}" data-tab="${id}" aria-controls="tab-${id}" aria-selected="${i === 0}">${name}</button>`).join('')}
  </div>
  <div role="tabpanel" id="tab-visitors" aria-labelledby="tabbtn-visitors">
    <div class="dash-day" role="group" aria-label="Which visits">
      <button type="button" data-day="" aria-pressed="true">Overview</button>
      <button type="button" data-day="today" aria-pressed="false">Today</button>
      <button type="button" data-day="yesterday" aria-pressed="false">Yesterday</button>
      <label>Pick a day <input type="date" id="dayPick"></label>
    </div>
    <div data-figures></div></div>
  <div role="tabpanel" id="tab-members" aria-labelledby="tabbtn-members" hidden><div data-figures></div></div>
  <div role="tabpanel" id="tab-search" aria-labelledby="tabbtn-search" hidden><div data-figures></div></div>
  <div role="tabpanel" id="tab-accounts" aria-labelledby="tabbtn-accounts" hidden><div data-figures></div>
<details class="card dash-card dash-fold" id="codes" hidden>
  <summary><h2>Access codes</h2></summary>
  <p class="muted small-note">Give people member access for a set number of days. They enter the code on their account page, or you can send them the link. Each account can use a code once.</p>
  <form id="codeNew" class="code-new" novalidate>
    <p class="acct-field"><label for="cnDays">Days of access</label><input id="cnDays" type="number" min="1" max="730" value="30" required></p>
    <p class="acct-field"><label for="cnUses">How many people can use it</label><input id="cnUses" type="number" min="1" placeholder="No limit"></p>
    <p class="acct-field"><label for="cnBy">Last day to use it (optional)</label><input id="cnBy" type="date"></p>
    <p class="acct-field"><label for="cnCode">Code (optional)</label><input id="cnCode" type="text" maxlength="32" placeholder="Made up for you" autocomplete="off"></p>
    <p class="acct-field"><label for="cnNote">Note to yourself (optional)</label><input id="cnNote" type="text" maxlength="120" placeholder="For example: allotment society"></p>
    <p><button class="btn" type="submit">Make code</button></p>
    <p class="acct-error" role="alert" data-error></p>
  </form>
  <div id="codeList" aria-live="polite"></div>
</details>
  </div>
</div>
<script src="/assets/admin.js?v=${assetVersion['admin.js']}" defer></script>`;
  outFile('/admin/', layout({ path: '/admin/', section: '', body, noindex: true, title: 'Dashboard', description: 'Site analytics for the owner.' }));
}

function buildOffline() {
  const body = `
<h1>You are offline</h1>
<p class="lead">This page has not been saved on your device yet, and there is no signal right now. Pages you have visited before still work.</p>
<div class="grid">
  <div class="card"><h3>My Garden</h3><a href="/my-garden/">Open My Garden &rarr;</a></div>
  <div class="card"><h3>Planting Calendar</h3><a href="/calendar/">Open the calendar &rarr;</a></div>
  <div class="card"><h3>Home</h3><a href="/">Back to the home page &rarr;</a></div>
</div>`;
  outFile('/offline/', layout({ path: '/offline/', section: '', body, noindex: true, title: 'You are offline', description: 'You are offline.' }));
}

/* Service worker: precaches the shell, serves pages network-first (falling back to the saved copy, then the offline page)
   and everything else stale-while-revalidate. The cache name changes whenever the shell files change. */
function buildServiceWorker() {
  const shell = ['/', '/offline/', '/my-garden/', '/calendar/', '/favicon.svg',
    ...['style.css', 'site.js', 'theme.js'].map((f) => `/assets/${f}?v=${assetVersion[f]}`)];
  const version = createHash('sha1').update(shell.join('|')).digest('hex').slice(0, 8);
  writeFileSync(join(DIST, 'sw.js'), `/* Homegrown Plate service worker (generated by build.mjs) */
const CACHE = 'hp-${version}';
const SHELL = ${JSON.stringify(shell)};
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('hp-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin || r.headers.has('range') || u.pathname === '/sw.js' || u.pathname.startsWith('/api/')) return;
  if (r.mode === 'navigate') {
    e.respondWith(fetch(r).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(r, copy)); } return res; })
      .catch(() => caches.match(r).then((m) => m || caches.match('/offline/'))));
    return;
  }
  e.respondWith(caches.open(CACHE).then((c) => c.match(r).then((hit) => {
    const net = fetch(r).then((res) => { if (res.ok) c.put(r, res.clone()); return res; }).catch(() => hit);
    return hit || net;
  })));
});
`);
}

function build404() {
  const body = `
<h1>Page not found</h1>
<p class="lead">Sorry, we could not find that page. It may have moved, or the link may be wrong.</p>
<div class="grid">
  ${NAV.map(([label, href]) => `<div class="card"><h3>${label}</h3><a href="${href}">Go to ${label} &rarr;</a></div>`).join('\n  ')}
</div>`;
  outFile('/404.html', layout({
    path: '/404.html', section: '', body, noindex: true, title: 'Page not found',
    description: 'This page could not be found.',
  }));
}

/* Sitemap dates: src/data/page-dates.json remembers each page's fingerprint and the day it last changed,
   so a page's <lastmod> only moves when its own content does. "npm run dates" updates the file; the "Save page dates" GitHub action does this after every push to main. */
const DATES_FILE = join(ROOT, 'src/data/page-dates.json');
function buildSupportFiles() {
  const today = new Date().toISOString().slice(0, 10);
  const saved = existsSync(DATES_FILE) ? JSON.parse(readFileSync(DATES_FILE, 'utf8')) : {};
  const next = {}; let changed = 0;
  for (const p of pages) {
    const h = pageHash.get(p), old = saved[p];
    /* --rehash-dates: keep every saved date but store fingerprints made the current way (only needed if the fingerprint method changes). */
    if (old && (old.h === h || REHASH)) next[p] = { h, d: old.d }; else { next[p] = { h, d: today }; changed++; }
  }
  const urls = pages.map((p) => `  <url><loc>${SITE}${p}</loc><lastmod>${next[p].d}</lastmod></url>`).join('\n');
  if (process.argv.includes('--update-dates') || REHASH) { writeFileSync(DATES_FILE, '{\n' + Object.keys(next).sort().map((k) => `  ${JSON.stringify(k)}: ${JSON.stringify(next[k])}`).join(',\n') + '\n}\n'); console.log(`Sitemap dates saved: ${changed} page${changed === 1 ? '' : 's'} changed.`); }
  else if (changed) console.log(`Note: ${changed} page${changed === 1 ? '' : 's'} changed since the saved sitemap dates (dated today). The "Save page dates" GitHub action saves them after each push to main (or run "npm run dates").`);
  writeFileSync(join(DIST, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
  writeFileSync(join(DIST, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${SITE}/sitemap.xml\n`);
}

/* ---------- run ---------- */
validate();
rmSync(DIST, { recursive: true, force: true });
mkdirSync(join(DIST, 'assets'), { recursive: true });

for (const f of ['style.css', 'site.js', 'theme.js', 'admin.js', 'weekend.js', 'year-plan.js', 'cook.js']) {
  const buf = readFileSync(join(ROOT, 'src/assets', f));
  assetVersion[f] = createHash('sha1').update(buf).digest('hex').slice(0, 8);
  writeFileSync(join(DIST, 'assets', f), buf);
}
cpSync(join(ROOT, 'src/assets/favicon.svg'), join(DIST, 'favicon.svg'));
cpSync(join(ROOT, 'src/assets/fonts'), join(DIST, 'assets/fonts'), { recursive: true });
cpSync(join(ROOT, 'static'), DIST, { recursive: true });

await writePlantImages();
addMonthAndPestSeo();
buildHome();
buildSizes();
buildPlants();
buildRecipes();
buildPests();
buildPreserving();
buildMonthly();
buildWeekend();
buildGlossary();
buildBeginners();
buildKids();
buildInstall();
buildAccount();
buildMembership();
buildPrivacy();
buildAbout();
buildAdmin();
buildMyGarden();
buildCalendar();
buildPrintable();
buildYearPlan();
buildGuides();
buildArticles();
build404();
buildOffline();
buildSupportFiles();
buildServiceWorker();

/* Every page named in seo-links.mjs must exist, so a renamed page never leaves a dead link. */
{
  const missing = [...Object.keys(QUICK_ANSWERS), ...Object.keys(RELATED_LINKS), ...Object.values(RELATED_LINKS).flat().map(([, href]) => href)]
    .concat([...guideLinks])
    .filter((path) => !existsSync(join(DIST, path.split('#')[0], 'index.html')));
  if (missing.length) { console.error(`seo-links.mjs or guides.mjs names pages that do not exist: ${[...new Set(missing)].join(', ')}`); process.exit(1); }
}
console.log(`Built ${pages.length} pages + 404 into dist/ (site URL: ${SITE})`);
