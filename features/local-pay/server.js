// local-pay: the owner's own ways to be paid (bank transfer, wallet, their own QR picture, cash).
// The app never takes, holds or moves money, and only the owner's "Received" marks an order paid.
// No receipt picture: receipts are easily faked and hold bank details, so the owner checks their
// own bank or wallet. How to use it: ./client.js. Currency and limits: ./setup.js.
//
//   GET  /api/local-pay/mine                  -> { orders }               this person's, no details
//   GET  /api/local-pay/order?code=           -> { order, setUp, ways, version, changed }
//   GET  /api/local-pay/picture?code=&picture=
//   POST /api/local-pay/said    { code, seen, note, way, version }        "I have paid"
//   POST /api/local-pay/cash    { code, seen, way }
// The owner only:
//   GET  /api/local-pay/setup                 -> { version, at, ways, earlier }
//   POST /api/local-pay/setup   { base, ways }
//   POST /api/local-pay/code-picture          { data }  base64 of a PNG or JPEG -> { picture }
//   GET  /api/local-pay/owner-picture?picture=
//   GET  /api/local-pay/all                   -> { orders, totals }       no details
//   POST /api/local-pay/decide  { code, status: 'received' | 'not-received', seen }
//
// Saved under lib/data/local-pay/. Each file is made once and never rewritten, so two copies of
// the app can never undo each other: ways/<version>, pictures/<hash of bytes>, codes/<code>,
// orders/<hash of the app's id>, mine/<who>-<order>, events/<order>/<n>. `seen` is how many events
// the page had: a press made from an old page is refused instead of undoing what came after.
// An order belongs to the account that started it, or to the device key when nobody was signed in.
// Only when the app is full are orders removed: ones nobody pressed that ran out over 30 days ago.
// Their one event, `removed`, and their code stay, so nothing is pressed on them later and neither their
// id nor their code is ever another order's.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const guard = require('./guard');
const setup = require('./setup');
const { orders: readOrders, known, read, eventsOf, wrote, REMOVED, stateOf, isOrder } = require('./find');

const MAX_ORDERS = 20000;   // orders kept; when full, long-expired unpressed ones make room
const STALE = 30 * 86400000; // how long after running out such an order can be removed
const MAX_VERSIONS = 1000;  // saves of the owner's ways
const MAX_PICTURES = 200;
const MAX_PICTURE = 400 * 1024;
const MAX_LISTED = 200;     // orders in the owner's list; the totals count all
const MAX_BODY = 2048;
const LETTERS = '34679ACDEFGHJKMNPRTWXY'; // none reads as another: no 0 O Q, 1 I L, 2 Z, 5 S, 8 B, U V
const CODE = new RegExp(`^[${LETTERS}]{6}$`);
const HASH = /^[0-9a-f]{32}$/;
const WAY_ID = /^[0-9a-f]{8}$/;
const DEVICE_KEY = /^[A-Za-z0-9_-]{16,64}$/;
const SHOWN = ['open', 'said', 'cash', 'not-received']; // the states in which the buyer is given the details
const FROM = { // what each press may follow
  said: ['open', 'expired', 'cash', 'not-received'],
  cash: ['open', 'not-received'],
  received: ['open', 'expired', 'said', 'cash', 'not-received'],
  'not-received': ['said', 'cash', 'received'],
};

const { currency, hours, maxOpen } = setup;
const wrong = (what) => { throw new Error(`features/local-pay/setup.js: ${what}`); };
if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) wrong('currency must be three capital letters, like USD, JPY or KWD');
if (!(typeof hours === 'number' && hours > 0 && hours <= 2160)) wrong('hours must be a number above 0, at most 2160');
if (!Number.isInteger(maxOpen) || maxOpen < 1 || maxOpen > 100) wrong('maxOpen must be a whole number from 1 to 100');
const DIGITS = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;

let libAuth = null;
try {
  libAuth = require('../../lib/auth');
} catch (err) {
  if (!err || err.code !== 'MODULE_NOT_FOUND') console.error('[features] local-pay: lib/auth.js did not load, orders go by device key:', err && err.message);
}

const is = (re, value) => typeof value === 'string' && re.test(value);
const sha = (data) => crypto.createHash('sha256').update(data).digest('hex').slice(0, 32);

/**
 * Who this request is, as hashes: the account when signed in, then the device key. Either one owns
 * an order, so one started signed out is still there after signing in. A new order is saved under
 * the first. Empty when the request names nobody.
 */
function idsOf(ctx, req) {
  const find = ctx.shopperFor || ctx.userFor || (libAuth && libAuth.userFor); // a store's shopper, the sign-in feature's account, else the starter's
  const user = typeof find === 'function' ? find(req) : null;
  const device = String(req.headers['x-vk-device'] || '');
  const ids = user && user.id ? [sha(`u:${user.id}`)] : [];
  if (DEVICE_KEY.test(device)) ids.push(sha(`d:${device}`));
  return ids;
}

const folder = (store, ...names) => guard.records(store, 'local-pay', ...names);
const numbered = (names) => names.filter((n) => /^\d+$/.test(n)).map(Number);

/** A file that is there but is not what was saved is a "try again", never "none". */
function damaged(what) {
  console.error(`[features] local-pay: ${what} is damaged and was left as it is`);
  return guard.fail(503, 'Unavailable for a moment: try again shortly');
}

/** The newest version of the owner's ways; n 0 before the first save. */
function waysNow(store) {
  const recs = folder(store, 'ways');
  const n = Math.max(0, ...numbered(recs.names()));
  if (!n) return { n: 0, at: 0, ways: [] };
  const v = recs.read(String(n));
  if (!v || v.n !== n || !Array.isArray(v.ways)) throw damaged(`ways/${n}`);
  return v;
}

/** What cannot be read just now, and may be the next time: a "try again" too, and nothing is kept of it. */
function passing(key, err) {
  console.error(`[features] local-pay: order ${key} cannot be read right now:`, err.message);
  return Object.assign(guard.fail(503, 'Unavailable for a moment: try again shortly'), { passing: true });
}

// Orders and events are never rewritten, so each is read from the disk once: `readOrders` and eventsOf() (./find.js).
function orderAt(store, key) {
  const had = readOrders.get(key);
  if (had) return had;
  let o;
  try {
    o = read('orders', `${key}.json`);
    if (o === undefined) {
      if (!folder(store, 'orders').names().includes(key)) return null;
      o = read('orders', `${key}.json`); // another copy may have made it between the two looks
      if (o === undefined) throw new Error('it is not there');
    }
  } catch (err) {
    throw passing(key, err);
  }
  if (!isOrder(o, key)) throw damaged(`orders/${key}`);
  readOrders.set(key, o);
  return o;
}

function orderByCode(store, code) {
  const entry = is(CODE, code) ? folder(store, 'codes').read(code) : null;
  const o = entry && is(HASH, entry.key) ? orderAt(store, entry.key) : null;
  if (!o || o.code !== code) return null; // a code claimed for an order that lost a race names no order
  const { last } = latest(o.key);
  return last && last.kind === REMOVED ? null : o; // removed by another copy, which this one's memory missed
}

/** How many events an order has, and the newest one. */
function latest(key) {
  try {
    const events = eventsOf(key);
    return { n: events.length, last: events[events.length - 1] || null };
  } catch (err) {
    if (err.damaged) throw damaged(`an event of ${key}`);
    throw passing(key, err);
  }
}

const EVENTS = path.join(guard.DATA_DIR, 'local-pay', 'events'); // where guard.records keeps them

/** The orders that may have an event, from one look at the folder, so the others cost no look each. */
function withEvents() {
  try {
    return new Set(fs.readdirSync(EVENTS));
  } catch (err) {
    if (err && err.code === 'ENOENT') return new Set();
    throw err;
  }
}

const unreadable = new Set(); // damaged orders found by a walk

/**
 * For a walk over every order: the order and its events, or null for one that cannot be read, so
 * one bad file never stops the rest. A damaged one is said once, and not tried again until the app restarts.
 */
function walked(store, key, pressed) {
  if (unreadable.has(key)) return null;
  try {
    const o = orderAt(store, key);
    return o && { o, events: pressed.has(key) || known.has(key) ? latest(key) : { n: 0, last: null } };
  } catch (err) {
    if (err.status !== 503) throw err;
    if (err.passing) return null;
    unreadable.add(key);
    console.error(`[features] local-pay: order ${key} cannot be read and is skipped`);
    return null;
  }
}

/** Write event `n` of an order, unless another copy of the app has made that one. */
function writeEvent(store, key, n, event) {
  if (!folder(store, 'events', key).create(String(n), event)) return false;
  wrote(key, n, event);
  return true;
}

/**
 * Remove the orders with no event at all that ran out more than STALE ago. Event 0 can be made only
 * once, so of this and a press in another copy just one counts: a pressed order always stays.
 */
function makeRoom(store) {
  const pressed = withEvents();
  for (const key of folder(store, 'orders').names()) {
    const found = walked(store, key, pressed);
    if (!found || Date.now() - found.o.ends <= STALE) continue;
    const { o, events } = found;
    if (events.n ? events.last.kind !== REMOVED : !writeEvent(store, key, 0, { kind: REMOVED, at: Date.now(), ends: o.ends })) continue;
    // The order goes last: a stop in between leaves it to be removed again.
    folder(store, 'mine').remove(`${o.who}-${key}`);
    folder(store, 'orders').remove(key);
    readOrders.delete(key);
  }
}

/** What the buyer, the owner and the app's code see of an order: never the owner's details. */
function view(store, o, { n, last } = latest(o.key)) {
  const e = last || {};
  return { code: o.code, amount: o.amount, currency: o.currency, digits: o.digits, about: o.about, made: o.made, ends: o.ends, state: stateOf(o, last), seen: n, at: e.at || o.made, note: e.note || '', late: !!e.late };
}

/** The same, plus which way they used and whether it has changed since they looked. */
function ownerView(store, o, now, events = latest(o.key)) {
  const e = events.last || {};
  const way = now.ways.find((w) => w.id === e.way);
  const older = !!e.version && (e.way ? !way || way.since > e.version : e.version < now.n);
  return { ...view(store, o, events), way: e.way || '', older };
}

// A "<who>-<order>" entry counts only when that order is <who>'s.
const minesOf = (store, ids) => folder(store, 'mine').names().filter((name) => ids.includes(name.slice(0, 32)))
  .map((name) => [name.slice(0, 32), orderAt(store, name.slice(33))]).filter(([who, o]) => o && o.who === who).map(([, o]) => o);

/** Write `kind` as the order's next event. True when this call wrote it, false when it already stands. */
function move(store, o, kind, seen, extra) {
  for (;;) {
    const { n, last } = latest(o.key);
    const now = stateOf(o, last);
    if (now === kind || (now === 'received' && (kind === 'said' || kind === 'cash'))) return false;
    if (seen !== n || (last && last.kind === REMOVED) || !FROM[kind].includes(now)) throw guard.fail(409, 'This order changed. Look at it again.');
    const late = now === 'expired' || !!(last && last.late);
    // Only one copy can make event n; the loser looks again.
    if (writeEvent(store, o.key, n, { ...last, ...extra, late, kind, at: Date.now() })) return true;
  }
}

// ── For the app's own server code ───────────────────────────────────────────
let kept = null; // set by routes(ctx)
const started = () => { if (!kept) throw new Error('local-pay is switched off (features/flags.json)'); return kept; };

function claimCode(store, key) {
  for (let tries = 0; tries < 20; tries++) {
    const code = Array.from({ length: 6 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('');
    if (folder(store, 'codes').create(code, { key })) return code;
  }
  throw guard.fail(503, 'Unavailable for a moment: try again shortly');
}

/** Start (or find again) the order `id` for the person making this request. */
function open(req, { id, amount, about = '' } = {}) {
  const ctx = started();
  const name = typeof id === 'string' || Number.isSafeInteger(id) ? String(id) : '';
  if (!name || name.length > 120) throw guard.fail(400, 'open() needs your own order id, up to 120 characters');
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 1e12) throw guard.fail(400, 'open() needs amount as a whole number of the smallest unit, above 0 (1250 is 12.50 USD)');
  if (typeof about !== 'string' || about.length > 120) throw guard.fail(400, 'open(): about is one line of up to 120 characters');
  const ids = req && req.headers ? idsOf(ctx, req) : [];
  if (!ids.length) throw guard.fail(400, 'This device could not be recognized. Send vkLocalPay.headers() with the request.');
  const key = sha(name);
  const orders = folder(ctx.store, 'orders');
  let o = orderAt(ctx.store, key);
  const { n, last } = latest(key);
  if (o ? last && last.kind === REMOVED : n) throw guard.fail(409, 'That order ran out and was removed: use a new id.');
  if (!o) {
    guard.limit(`local-pay-open|${guard.clientKey(req)}`, 30, 10 * 60 * 1000);
    if (orders.names().length >= MAX_ORDERS) {
      makeRoom(ctx.store);
      if (orders.names().length >= MAX_ORDERS) {
        console.error(`[features] local-pay: ${MAX_ORDERS} orders are kept and none is old enough to remove: a new one was refused`);
        throw guard.fail(503, 'This app is taking no more orders for now.');
      }
    }
    const waiting = minesOf(ctx.store, ids).filter((x) => stateOf(x, latest(x.key).last) === 'open');
    if (waiting.length >= maxOpen) throw guard.fail(409, `You have ${maxOpen} orders waiting to be paid. Finish one first.`);
    const code = claimCode(ctx.store, key);
    const who = ids[0];
    folder(ctx.store, 'mine').create(`${who}-${key}`, {}); // before the order, so a crash between never hides one
    const made = Date.now();
    const fresh = { id: name, key, code, who, amount, currency, digits: DIGITS, about: about.trim(), made, ends: made + hours * 3600000 };
    // Once it is saved nothing more is read: failing then would say it was not opened.
    if (orders.create(key, fresh)) return { id: name, ...view(ctx.store, fresh, { n: 0, last: null }) };
    o = orderAt(ctx.store, key);
  }
  if (!ids.includes(o.who)) throw guard.fail(409, 'That order was started by someone else.');
  if (o.amount !== amount || o.currency !== currency) throw guard.fail(409, 'That order id already has another amount. Nothing was changed: use a new id.');
  return { id: o.id, ...view(ctx.store, o) };
}

/** Where the payment of order `id` stands, or null when none was opened. (With the switch off too: ./find.js.) */
function state(id) {
  const { store } = started();
  const key = sha(String(id));
  const o = orderAt(store, key);
  const { last } = latest(key);
  if (!o && last && last.kind !== REMOVED) throw passing(key, new Error('it is not there, and what was pressed on it is')); // as ./find.js
  return o ? stateOf(o, last) : last ? 'expired' : null;
}
// Not async on purpose: `if (paid(id))` without an await must never be true by accident.
const paid = (id) => state(id) === 'received';

/** Whether the owner has said how to pay them: an app with another way to pay offers this one only then. */
const ready = () => waysNow(started().store).ways.length > 0;

/** An amount as people write it (12.5) in the smallest unit, the way open() takes it. */
const units = (amount) => Math.round(Number(amount) * 10 ** DIGITS);

// ── The owner's ways to pay ─────────────────────────────────────────────────
function line(value, max, what) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw guard.fail(400, `${what} must be text`);
  const text = value.replace(/\s+/g, ' ').trim();
  if (text.length > max) throw guard.fail(400, `${what} is too long (${max} characters at most)`);
  return text;
}

function cleanWay(store, w) {
  if (!w || typeof w !== 'object') throw guard.fail(400, 'That could not be read');
  const way = { id: is(WAY_ID, w.id) ? w.id : crypto.randomBytes(4).toString('hex'), kind: w.kind === 'cash' ? 'cash' : 'pay', name: line(w.name, 40, 'The name'), lines: [], note: line(w.note, 300, 'The note'), picture: '' };
  if (!way.name) throw guard.fail(400, 'Give each way a name');
  if (way.kind === 'cash') return way;
  if (w.lines !== undefined && (!Array.isArray(w.lines) || w.lines.length > 6)) throw guard.fail(400, 'Up to 6 lines for each way');
  way.lines = (w.lines || []).map((l) => [line(l && l[0], 30, 'A label'), line(l && l[1], 100, 'A value')]).filter((l) => l[0] || l[1]);
  if (way.lines.some((l) => !l[1])) throw guard.fail(400, 'Fill in the value beside each label');
  if (w.picture) {
    if (!is(HASH, w.picture) || !folder(store, 'pictures').names().includes(w.picture)) throw guard.fail(400, 'Choose the picture again');
    way.picture = w.picture;
  }
  if (!way.lines.length && !way.note && !way.picture) throw guard.fail(400, 'Say how to pay: add a line, a note or your QR picture');
  return way;
}

const content = (ways) => JSON.stringify(ways.map((w) => [w.id, w.kind, w.name, w.lines, w.note, w.picture]));

function saveWays(store, body) {
  const cur = waysNow(store);
  if (!Array.isArray(body.ways) || body.ways.length > 5) throw guard.fail(400, 'Up to 5 ways to pay');
  const ways = body.ways.map((w) => cleanWay(store, w));
  if (new Set(ways.map((w) => w.id)).size !== ways.length) throw guard.fail(400, 'That could not be read');
  if (content(ways) === content(cur.ways)) return cur; // saved already: an answer that got lost
  const changed = () => guard.fail(409, 'These changed somewhere else.');
  if (body.base !== cur.n) throw changed();
  const n = cur.n + 1;
  if (n > MAX_VERSIONS) throw guard.fail(409, 'These have been changed too many times to save again.');
  // `since`: the version in which each way last changed.
  const next = { n, at: Date.now(), ways: ways.map((w) => {
    const old = cur.ways.find((x) => x.id === w.id);
    return { ...w, since: old && content([old]) === content([w]) ? old.since : n };
  }) };
  if (!folder(store, 'ways').create(String(n), next)) throw changed();
  return next;
}

/** The type a picture's first bytes say it is, never what the sender called it. */
function typeOf(bytes) {
  if (bytes.length > 8 && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') return 'image/png';
  if (bytes.length > 3 && bytes.subarray(0, 3).toString('hex') === 'ffd8ff') return 'image/jpeg';
  return null;
}

function sendPicture(store, res, id) {
  const p = HASH.test(id) ? folder(store, 'pictures').read(id) : null;
  if (!p) throw guard.fail(404, 'That picture was not found');
  const bytes = Buffer.from(String(p.data), 'base64');
  const type = typeOf(bytes);
  if (!type) throw damaged(`pictures/${id}`);
  res.writeHead(200, { ...guard.PRIVATE, 'Content-Type': type, 'Content-Length': bytes.length, 'X-Content-Type-Options': 'nosniff' });
  res.end(bytes);
}

/** Email the owner, without their payment details. Never holds up or undoes the press. */
async function tell(o, note) {
  const url = process.env.VIBEKIT_EMAIL_URL;
  const token = process.env.VIBEKIT_AI_TOKEN;
  if (!url || !token) return;
  const esc = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const sum = new Intl.NumberFormat('en-US', { style: 'currency', currency: o.currency, minimumFractionDigits: o.digits, maximumFractionDigits: o.digits }).format(o.amount / 10 ** o.digits);
  const rows = [`Order ${o.code}: ${sum}`, o.about, note && `Their note: ${note}`, 'They say they paid. Check your own bank or wallet before you press Received.'].filter(Boolean);
  const app = process.env.VIBEKIT_APP_URL;
  const html = rows.map((r) => `<p>${esc(r)}</p>`).join('') + (app ? `<p><a href="${esc(app)}">Open the app to answer</a></p>` : '');
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: 'owner', subject: `Payment to check: order ${o.code}`, html }),
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) console.error(`[features] local-pay: the owner's email was not sent (answered ${res.status}); the order is saved`);
  } catch (err) {
    console.error(`[features] local-pay: the owner's email was not sent (${(err && err.name) || 'error'}); the order is saved`);
  }
}

function routes(ctx) {
  kept = ctx;
  ctx.orders?.paymentsFrom?.(module.exports); // an app with an order book of its own offers these ways at checkout
  const { json, ownerOnly } = ctx;
  const send = (res, body) => json(res, body, 200, guard.PRIVATE);
  const query = (req, name) => new URL(req.url, 'http://x').searchParams.get(name) || '';
  // The owner's routes count apart (`whose`): customers on the same Wi-Fi never use up theirs.
  const get = (fn, whose = '') => guard.answer(json, (req, res) => {
    guard.limit(`local-pay-read${whose}|${guard.clientKey(req)}`, 240, 60 * 1000);
    return fn(req, res);
  });
  const post = (max, fn, whose = '') => guard.answer(json, async (req, res) => {
    guard.limit(`local-pay${whose}|${guard.clientKey(req)}`, 60, 10 * 60 * 1000);
    return fn(req, res, await guard.readSmall(req, max));
  });
  // This person's own order. Anyone else's is "not found".
  const own = (req, code) => {
    const ids = idsOf(ctx, req);
    const o = ids.length ? orderByCode(ctx.store, code) : null;
    if (!o || !ids.includes(o.who)) throw guard.fail(404, 'That order was not found');
    return o;
  };
  const press = (kind) => post(MAX_BODY, (req, res, body) => {
    const o = own(req, body.code);
    const now = waysNow(ctx.store);
    if (kind === 'cash' && !now.ways.some((w) => w.kind === 'cash')) throw guard.fail(409, 'Cash is not offered');
    const note = kind === 'said' ? line(body.note, 80, 'The note') : '';
    const version = Number.isInteger(body.version) && body.version > 0 && body.version <= now.n ? body.version : 0;
    const wrote = move(ctx.store, o, kind, body.seen, { note, version, way: is(WAY_ID, body.way) ? body.way : '' });
    if (wrote && kind === 'said') tell(o, note);
    send(res, { order: view(ctx.store, o) });
  });
  const setupOf = (now) => {
    const earlier = [];
    for (let n = now.n - 1; n > 0 && earlier.length < 10; n--) {
      const v = folder(ctx.store, 'ways').read(String(n));
      if (v && Array.isArray(v.ways)) earlier.push({ at: v.at, ways: v.ways.map((w) => ({ name: w.name, lines: w.lines, note: w.note })) });
    }
    return { version: now.n, at: now.at, ways: now.ways, earlier };
  };

  return {
    'GET /api/local-pay/mine': get((req, res) => {
      const orders = minesOf(ctx.store, idsOf(ctx, req)).map((o) => view(ctx.store, o));
      const live = (o) => (SHOWN.includes(o.state) ? 0 : 1);
      orders.sort((a, b) => live(a) - live(b) || b.made - a.made);
      send(res, { orders: orders.slice(0, 20) });
    }),

    'GET /api/local-pay/order': get((req, res) => {
      const o = own(req, query(req, 'code'));
      const order = view(ctx.store, o);
      const now = waysNow(ctx.store);
      const give = SHOWN.includes(order.state);
      send(res, {
        order, setUp: now.ways.length > 0, version: now.n,
        ways: give ? now.ways.map(({ since, ...w }) => w) : [],
        changed: give && now.n > 1 && now.at > o.made ? now.at : 0,
      });
    }),

    'GET /api/local-pay/picture': get((req, res) => {
      const o = own(req, query(req, 'code'));
      const id = query(req, 'picture');
      if (!SHOWN.includes(view(ctx.store, o).state) || !waysNow(ctx.store).ways.some((w) => w.picture === id)) throw guard.fail(404, 'That picture was not found');
      sendPicture(ctx.store, res, id);
    }),

    'POST /api/local-pay/said': press('said'),
    'POST /api/local-pay/cash': press('cash'),

    'GET /api/local-pay/setup': ownerOnly(get((req, res) => send(res, setupOf(waysNow(ctx.store))), '-owner')),

    'POST /api/local-pay/setup': ownerOnly(post(32 * 1024, (req, res, body) => send(res, setupOf(saveWays(ctx.store, body))), '-owner')),

    'POST /api/local-pay/code-picture': ownerOnly(post(600 * 1024, (req, res, body) => {
      const bytes = Buffer.from(typeof body.data === 'string' ? body.data : '', 'base64');
      if (bytes.length > MAX_PICTURE) throw guard.fail(413, 'That picture is too big');
      if (!typeOf(bytes)) throw guard.fail(400, 'That is not a PNG or JPEG picture');
      const id = sha(bytes);
      const pictures = folder(ctx.store, 'pictures');
      if (!pictures.names().includes(id) && pictures.names().length >= MAX_PICTURES) throw guard.fail(409, 'No more pictures can be kept');
      pictures.create(id, { data: bytes.toString('base64') });
      send(res, { picture: id });
    }, '-owner')),

    'GET /api/local-pay/owner-picture': ownerOnly(get((req, res) => sendPicture(ctx.store, res, query(req, 'picture')), '-owner')),

    'GET /api/local-pay/all': ownerOnly(get((req, res) => {
      const now = waysNow(ctx.store);
      const names = folder(ctx.store, 'orders').names();
      const pressed = withEvents();
      const orders = names.map((key) => walked(ctx.store, key, pressed)).filter(Boolean).map(({ o, events }) => ownerView(ctx.store, o, now, events));
      const totals = new Map();
      for (const o of orders) {
        const t = totals.get(o.currency) || { currency: o.currency, digits: o.digits, waiting: 0, received: 0 };
        if (o.state === 'said' || o.state === 'cash') t.waiting += o.amount;
        if (o.state === 'received') t.received += o.amount;
        totals.set(o.currency, t);
      }
      // Who has waited longest comes first; the rest newest first.
      const rank = ['said', 'cash', 'not-received', 'open', 'received', 'expired'];
      orders.sort((a, b) => rank.indexOf(a.state) - rank.indexOf(b.state) || (a.state === 'said' || a.state === 'cash' ? a.at - b.at : b.made - a.made));
      send(res, { orders: orders.slice(0, MAX_LISTED), totals: [...totals.values()] });
    }, '-owner')),

    'POST /api/local-pay/decide': ownerOnly(post(MAX_BODY, (req, res, body) => {
      if (body.status !== 'received' && body.status !== 'not-received') throw guard.fail(400, 'Choose Received or Not received');
      const o = orderByCode(ctx.store, body.code);
      if (!o) throw guard.fail(404, 'That order was not found');
      const came = body.status === 'received';
      const put = came ? ctx.orders?.paymentComes?.(o.id) : undefined; // first: the app may be stopped right after the move
      try {
        move(ctx.store, o, body.status, body.seen);
      } catch (err) {
        if (came) ctx.orders?.paymentNotSaved?.(o.id, put);
        throw err;
      }
      ctx.orders?.[came ? 'paymentCame' : 'paymentFailed']?.(o.id); // for an app with an order book of its own
      send(res, { order: ownerView(ctx.store, o, waysNow(ctx.store)) });
    }, '-owner')),
  };
}

module.exports = { routes, open, paid, state, ready, units };
