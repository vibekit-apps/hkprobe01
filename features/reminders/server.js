// reminders: a person is told something at a time they picked, once or again and
// again: on the phone (the app's owner only), by email, in their own calendar, and
// always in the app itself. (The page side: features/reminders/client.js. The words
// of the emails, their pages and the errors: words.js, in other languages words/<code>.json. The times: clock.js.)
//
//   GET  /api/reminders/list               -> { reminders, ways }   this person's, soonest first
//   POST /api/reminders/add     { text, time, zone, repeat?, date?, days?, day?, phone?, email?, link?, for?, owner?, key?, at?, paused? }
//        for: the app's own lasting name for the thing it is about, 1 to 80 characters. It is kept through every
//        change and given back in the list, so a button finds its reminder whatever the words are by then
//        owner: true or false, whether the page that asks was drawn for the owner. When that is no longer who asks (the
//        owner's sign-in ended), it answers 409 and keeps nothing: what the owner's page says is never left for a visitor
//        key: a random 16 to 64 letters; the same one again is the same reminder, never a second,
//        and what was done to it meanwhile (moved, paused) stays unless something else is typed now.
//        A first email that could not go is then tried again, to the address as it is by now.
//        at: when the page asked, in ms. An asking older than the last one that came changes nothing.
//        paused: true sets it and pauses it in one go
//        After a remove the same key answers 410 for a day: a second asking on its way brings nothing back
//        -> { reminder, ways, note? }              note: it is saved, but the first email to its address could not go: why, in words
//   POST /api/reminders/change  { id, ...any of those, rev? }
//   POST /api/reminders/pause   { id, on }
//   POST /api/reminders/done    { id, at? }        what is due has been seen; a one-time one is then gone
//   POST /api/reminders/later   { id, minutes? }   tell me again in an hour, or 5 to 10080 minutes
//        -> { reminder, ways }                     reminder is null when it is gone
//   POST /api/reminders/remove  { id, rev? }       -> { ok, ways }
//        rev: the reminder's own, as last read: one changed since is left alone, with a 409
//        ways.ringing: the phone may still ring for something that was changed, as VibeKit
//        could not be told yet; it is tried again every few seconds
//   POST /api/reminders/email   { email }          -> { ways }   this person's address; sends the first email
//   GET  /api/reminders/calendar?k=<key>           the .ics file; a reminder's `calendar` is this address
//   GET, POST /api/reminders/yes?k=<key> and /stop?k=<key>   what the links in an email open
//
// repeat is 'once' (needs date), 'daily', 'weekly' (needs days, 0 Sunday to 6) or
// 'monthly' (needs day; the 31st is a short month's last day). `email` is true for
// the address this person already gave, or an address.
//
// From the app's own server code, for a thing the app keeps (a habit, an order):
//
//   const reminders = require('./features/reminders/server');
//   // A habit has a time: its person is told every day. Call it on every save: one reminder per name.
//   reminders.set(`habit-${habit.id}`, { to: req, text: habit.name, repeat: 'daily', time: habit.time, zone: habit.zone, phone: true });
//   reminders.cancel(`habit-${habit.id}`);                      // the habit was deleted
//   reminders.get(`habit-${habit.id}`, { to: req });            // as it is now: null when there is none, { gone: true } when they took it away
//   // Something happened: the owner is told now, on the phone and by email.
//   reminders.set(`order-${order.id}`, { to: 'owner', text: `New order from ${order.name}`, when: Date.now(), phone: true, email: true });
//   // One name for all of them ('new-orders') keeps the list short. Setting it anew takes back a ring that has not gone
//   // out yet, and that takes 40 seconds: leave a minute and a half between two, or a busy hour never rings.
//   reminders.done('new-orders', { to: 'owner' });              // dealt with in the app, as when they tick it off: it goes, one that repeats waits for its next time (a paused one stays)
//
//   // People set reminders that open an order, and an order can be deleted: false once it is gone. None is saved or
//   // moved for it then, nothing goes out for one there is, and ticking that one off takes it away.
//   reminders.only((link) => !link.startsWith('/#/order/') || orders.has(link.slice(9)));
//   // Asked again each time, so what comes back (a member let in again) is reminded of again. (link, who) for an app
//   // where not everybody may open it: `who` is the first 32 letters of sha256(`u:${user.id}`). It answers at once,
//   // yes or no: one that has to wait (async) counts as a mistake, and nothing is saved or sent on it.
//   // 'wait' is a third answer, for what is there but off for now (a match that is postponed): its reminder is kept and
//   // can be changed, nothing goes out, and its person's list says that it waits. It goes on when the answer is true.
//   reminders.only((link) => { const m = matchOf(link); return m && m.off ? 'wait' : Boolean(m); });
//   // Whenever the app has changed or deleted such a thing: a ring already set for it is taken back now, and not only at
//   // the next round (20 seconds). Wait for it before you answer; it never fails, and takes 4 seconds at the most (10 while
//   // another copy of the app keeps the store busy). False when the phone did not say yes in that time: a ring may still
//   // come, and the rounds go on taking it back.
//   const quiet = await reminders.look();
//
// `to` is the request of the person to tell, or 'owner'. `when` (a Date, ms or ISO
// time) stands in for date, time and zone; with no `zone` beside it, each page shows it on its own
// clock, and the email, which comes at that time, leaves it out. set() answers the reminder, or null when
// there is nothing to do: its time is past, this feature is off, no more fit, or the
// person took that same reminder away (set() with other words or another time brings it
// back: ask get() first when it should stay away). A wrong value throws an error with a message
// fit to show. The same set() again leaves what its person did to it (moved, paused). And of
// one with `when`, the next by the same name stays paused, and without the phone or the email
// if its person turned that off, until the app asks for other ways than it did.
// Phone for somebody who is not the owner is left out; an email waits until its
// person gave an address and said yes.
//
// An account that is deleted takes its reminders and its address with it: nothing is sent to it from the next round
// on (20 seconds), and while the owner blocks it everything waits. That is seen by itself for accounts the starter
// keeps (lib/auth.js); an app with people of its own calls reminders.forget(user.id) when it deletes one. It throws when
// something is left, once the rest is gone: call it again later. `unread` on the error: only an address file that cannot
// be read, which may be theirs.
//
// Whose: the signed-in account when the app has accounts, else a random device key
// the page sends as `X-VK-Device`, as in favorites. An app with accounts whose
// reminders stay with the browser all the same hands the loader
// `remindersBy: 'browser'` in server.js, beside `userFor`. What the owner made as
// the owner shows on every device of theirs, and only while they are signed in as it.
//
// Emails go out while the app is awake. What it slept through goes out on waking,
// saying when it was for: the last time of each reminder, up to three days late.
// Anything older is not emailed; it stays due in the app until its person ticks it off.
// An address that has not said yes yet gets one email that asks, and one more only
// when somebody asks again by hand; then nothing for a month.
//
// Saved under lib/data/reminders/, a file each:
//   items/<o|p>-<who>-<id>   a reminder: o when the owner made it, and whose it is (a hash)
//   sent/<id>-<time>         one email's turn: made once, so two copies of the app never both send it
//   rings/<id>-<rev>-<time>  a ring set on the owner's phone
//   mail/<pair>, people/<who>, addr/<hash>   who said yes to emails, whose address, and who said stop
//   state/phone, state/mail  how long to wait, and what was sent today
'use strict';

const crypto = require('crypto');
const guard = require('./guard');
const clock = require('./clock');
const { WRONG, why, firstEmail, dueEmail, page } = require('./words');

// ── What may be changed ─────────────────────────────────────────────────────
const MAX_MINE = 50;       // reminders one person may keep
const MAX_ALL = 1000;      // and all of them together
const SHARE = 0.5;         // how much of the app's daily emails may be reminders; the rest is for the app
const MAX_PER_ADDRESS = 8; // emails to one address a day
const MAX_FIRST = 2;       // emails that ask one address for its yes, in a month
const LATE_DAYS = 3;       // an email later than this is not sent any more
// ─────────────────────────────────────────────────────────────────────────────

const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const LATE = LATE_DAYS * DAY;
const MONTH = 30 * DAY;
const EVERY = 20000;       // how often what is due is looked for
const RINGS = 7;           // rings kept set ahead for one reminder
const ROOM = 30;           // rings the platform keeps waiting for one app
const EXTRA_ROOM = 20;     // of those, how many may be a second or later ring of the same reminder
const MAX_PAIRS = 3000;
const MAX_BODY = 2048;
const DEVICE_KEY = /^[A-Za-z0-9_-]{16,64}$/;
const ID = /^[A-Za-z0-9_-]{20}$/;
const EMAIL = /^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/; // what the platform takes as an address
const REPEATS = ['once', 'daily', 'weekly', 'monthly'];

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 32);
const random = (bytes) => crypto.randomBytes(bytes).toString('base64url');
const OWNER = sha('owner');
const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const same = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const no = (status, key) => WRONG[key](status);

let app = null; // the loader's ctx, once the feature is on
const folder = (name) => guard.records(app.store, 'reminders', name);
/** Read, change and save with no other copy of the app in between. `fn` must not await. */
const turn = (fn) => (typeof app.store.oneAtATime === 'function' ? app.store.oneAtATime(fn) : fn());

const said = new Map();
/** A line in the log, the same one at most once an hour. Never with an address or an error's own text. */
function log(line) {
  if (Date.now() - (said.get(line) || 0) < HOUR) return;
  if (said.size > 50) said.clear();
  said.set(line, Date.now());
  console.error(`[features] reminders: ${line}`);
}

// ── Who is asking ───────────────────────────────────────────────────────────
// The starter's own accounts, if it still has them (the mobile starter's lib/auth.js).
let libAuth = null;
try {
  libAuth = require('../../lib/auth');
} catch (err) {
  if (!err || err.code !== 'MODULE_NOT_FOUND') console.error('[features] reminders: lib/auth.js did not load, reminders go by device key:', err && err.message);
}

/** The app keeps reminders by browser, also for somebody who is signed in. */
const byBrowser = () => app.remindersBy === 'browser';
function userFor(req) {
  if (byBrowser()) return null;
  if (typeof app.userFor === 'function') return app.userFor(req);
  if (libAuth && typeof libAuth.userFor === 'function') return libAuth.userFor(req);
  return null;
}
/** Does this request carry a sign-in, in an app where reminders go by account? */
const signed = (req) => Boolean(!byBrowser() && (app.userFor || (libAuth && libAuth.userFor)) && /^Bearer\s+\S/i.test((req && req.headers && req.headers.authorization) || ''));

/** { who, owner, mail, user }: `who` keeps the reminders and `mail` the address; an owner has one for all devices. */
function personOf(req) {
  if (req === 'owner') return { who: OWNER, owner: true, mail: OWNER, user: null };
  const o = app.owner;
  const owner = Boolean(o && typeof o.isOwner === 'function' && typeof o.sameOrigin === 'function' && o.isOwner(req) && o.sameOrigin(req));
  const user = userFor(req);
  // Signed out, or the account deleted, also while the request was still coming in: refused, never taken for this browser's own.
  if (!user && !owner && signed(req)) throw no(401, 'noDevice');
  const device = String((req && req.headers && req.headers['x-vk-device']) || '');
  const who = user && user.id ? sha(`u:${user.id}`) : DEVICE_KEY.test(device) ? sha(`d:${device}`) : owner ? OWNER : null;
  if (!who) throw no(400, 'noDevice');
  return { who, owner, mail: owner ? OWNER : who, user };
}

/** The id of this person's account when the starter's own list has it, to know later that it was deleted. The owner's reminders are the app's, not an account's. */
const acctOf = (me) => (!me.owner && me.user && app.store.read('users', [], { strict: true }).some((u) => String(u.id) === String(me.user.id)) ? String(me.user.id) : undefined);

/**
 * Note whose account this is, in the turn that saves something for it: false when this person has gone. The accounts
 * first and then who is signed in: one deleted in between, by the other copy of the app too, is signed in no more, so
 * nothing is kept for an account that is gone without the id it is cleared away by.
 */
function here(me, req) {
  me.acct = acctOf(me);
  if (me.owner) return req === 'owner' || Boolean(app.owner.isOwner(req)); // signed out since, in the other copy of the app too: nothing more is kept as theirs
  if (me.acct) return true;
  const is = userFor(req); // a visitor too: the app may look here whether what this browser keeps is on its way into an account, begun by the other copy of the app
  return me.user ? Boolean(is && String(is.id) === String(me.user.id)) : !is;
}
/** In every turn that changes something for a person: refused once they are not here any more. `sets`: it puts words or an address of theirs in the app. */
const must = (me, req, sets) => { if (!here(me, req)) throw me.owner && sets ? no(409, 'switched') : no(401, 'noDevice'); };

/** (row) => true while its account is there, or it has none; false once that is deleted; null while the owner blocks it, or nothing says who is here:
 * the list cannot be read, or is missing. An app whose last account was deleted has a list with nobody in it. */
function standing() {
  const isId = (v) => (typeof v === 'string' && v.trim() !== '') || Number.isFinite(v);
  let users;
  const known = new Map();
  const look = (id) => {
    if (users === undefined) users = kept('users', () => app.store.read('users', null, { strict: true }));
    if (!Array.isArray(users) || !users.every((u) => u && isId(u.id))) { log('the list of accounts is missing or not whole, so the reminders of accounts wait'); return null; } // words: no, a line in the log
    if (!users.some((u) => String(u.id) === id)) return false;
    const may = libAuth && typeof libAuth.isBlocked === 'function' ? kept('blocked', () => (libAuth.isBlocked(id, users) ? 'no' : 'yes')) : 'yes';
    return may === 'yes' ? true : null;
  };
  return (row) => {
    if (!row.acct || row.own) return true;
    if (!known.has(row.acct)) known.set(row.acct, look(row.acct));
    return known.get(row.acct);
  };
}

/**
 * An account was deleted: its reminders, and every address it gave, go. Who said stop is still known, by a hash.
 * What cannot go now does not keep the rest: all that can goes, and then this throws. The record in `people` goes last, and
 * only then: the hourly clean-up finds them by it, so nothing else ever takes an account's away.
 */
function forget(id) {
  if (!app || !id) return;
  const who = sha(`u:${id}`);
  let failed = null;
  const go = (fn) => { try { fn(); } catch (err) { if (!failed || failed.unread) failed = err; } };
  turn(() => {
    go(() => { for (const name of folder('items').names()) if (name.startsWith(`p-${who}-`)) go(() => folder('items').remove(name)); });
    go(() => {
      for (const pair of folder('mail').names()) {
        go(() => {
          const p = kept(pair, () => folder('mail').read(pair) || {});
          if (!p) throw Object.assign(new Error('an address of the reminders cannot be read, and may be theirs'), { unread: true }); // words: no, for the log: every caller here catches it
          if (p.to && sha(`${who}|${p.to.toLowerCase()}`) === pair) folder('mail').remove(pair);
        });
      }
    });
    if (!failed) go(() => folder('people').remove(who));
  });
  if (failed) throw failed;
}

// ── The reminders ───────────────────────────────────────────────────────────
const nameOf = (item) => `${item.own ? 'o' : 'p'}-${item.who}-${item.id}`;
/** The owner's are the owner's alone: signed out, the device they were made on does not show them. */
const mineIn = (names, me) => names.filter((n) => (n.startsWith('o-') ? me.owner : n.slice(2, 34) === me.who));

/** This person's own reminder with this id, or a 404: somebody else's is never looked at. */
function find(me, id, goneToo) {
  const good = typeof id === 'string' && ID.test(id);
  const name = good ? mineIn(folder('items').names(), me).find((n) => n.slice(35) === id) : null;
  const item = name ? folder('items').read(name) : null;
  if (goneToo && (item ? item.off : good && folder('gone').read(id))) return null; // taken away before
  if (!item || item.off) throw no(404, 'notYours');
  return item;
}

let opens = () => true; // only(): the app's word on whether what a person's reminder opens is still there. (link, who): `who` as in the file's name

/** Is what this reminder opens still there for its person? True, false, or 'wait'. What the app's own code set is the app's to take back. */
function there(item) {
  if (!item.link || item.thing) return true;
  const yes = opens(item.link, item.who);
  if (!yes || typeof yes.then !== 'function') return yes === 'wait' ? yes : Boolean(yes);
  Promise.resolve(yes).catch(() => {}); // a promise is no yes, whatever it says later
  throw Object.assign(new Error('reminders.only(): the check has to answer at once, true or false, not with a promise'), { code: 'only-waits' }); // words: no, for who writes the code
}
const mustBeThere = (item) => { if (!there(item)) throw no(410, 'linkGone'); };
/** The same in a round, where nobody is asking: an answer that fails holds this one reminder and nobody else's. */
function mayGo(item) {
  try { return there(item) === true; } catch (err) { log(`only() failed, so a reminder waits (${(err && err.code) || (err && err.name) || 'error'})`); return false; } // words: no, for the log
}

/** Kept, but quiet for now: the app says 'wait'. */
function waiting(item) {
  try { return there(item) === 'wait'; } catch { return false; }
}

/** What its person has as `rev`: moved by all that is done to it. The phone's own (`item.rev`) stays through Done and Later, as a ring still to come does. */
const markOf = (item) => item.mark || item.rev;
const moved = (item) => Math.max(Date.now(), markOf(item) + 1);
/** Called in the turn that saves: nothing is done to a reminder other than the one that was read, if that is said. */
function sameAs(rev, item) {
  if (rev !== undefined && rev !== markOf(item)) throw no(409, 'changed');
}

/** Called in the turn that saves, so a thing deleted while the reminder was on its way is seen. */
function store(item) {
  mustBeThere(item);
  item.mark = moved({ rev: 0, ...item });
  item.rev = Math.max(Date.now(), (item.rev || 0) + 1); // a phone key is never used twice, even by a thing cancelled and set again
  item.changes = (item.changes || 0) + 1;
  return folder('items').write(nameOf(item), item);
}

/** The moments due and not dealt with, each { ms, tag }: its last time, and a "later" that has come. */
function dues(item, now) {
  if (item.paused || item.off) return [];
  const out = [];
  const last = clock.last(item, now);
  if (last > Math.max(item.since, item.done || 0)) out.push({ ms: last, tag: '' });
  if (item.later && item.later <= now) out.push({ ms: item.later, tag: `l${item.laters}-` });
  return out;
}

/** The next moments, soonest first, the same way. */
function ahead(item, now, count) {
  if (item.paused || item.off) return [];
  const out = clock.next(item, Math.max(now, item.since), count).map((ms) => ({ ms, tag: '' }));
  if (item.later > now) out.push({ ms: item.later, tag: `l${item.laters}-` });
  return out.sort((a, b) => a.ms - b.ms).slice(0, count);
}

/** What its person chose for the app's next one by this name too: it is paused, or a way is turned off (see `less` in set()). */
const chosen = (item) => Boolean(item.thing && (item.paused || item.less));
/** A one-time reminder whose time has come, with no "later" ahead. */
const over = (item, now) => item.repeat === 'once' && !(item.later > now) && clock.last(item, now) > 0;
const minuteOf = (x) => `${x.tag}${Math.floor(x.ms / MINUTE).toString(36)}`;
const letterOf = (item, x) => `${item.id}-${minuteOf(x)}`; // no revision: a change after an email went never sends it again
const ringOf = (item, x) => `${item.id}-${item.rev.toString(36)}-${minuteOf(x)}`;
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
/** The moment the app set it for, when it named no time zone: nobody's clock is known then, so none is written out here. Else 0. */
const momentIn = (item) => (item.moment && Number.isFinite(item.ms) ? item.ms : 0);
const home = () => String(process.env.VIBEKIT_APP_URL || '').replace(/\/+$/, '');

/** What its person sees of a reminder; `req` is theirs, for the language of what is wrong with it: a request, or null for the app's own. */
function view(item, now, req) {
  const waits = waiting(item); // then no calendar gets it either: it would go off there all the same
  const due = waits ? 0 : Math.max(0, ...dues(item, now).map((x) => x.ms));
  const soon = ahead(item, now, 1)[0];
  const st = item.phone && item.own ? folder('state').read('phone') || {} : {};
  let wrong = '';
  if (waits) wrong = 'waits';
  else if (item.phone && !item.paused && (st.none || !phoneSet())) wrong = 'phoneNone';
  else if (item.phone && st.full && soon && !(folder('rings').read(ringOf(item, soon)) || {}).set) wrong = 'phoneFull';
  return {
    id: item.id, rev: markOf(item), for: item.for || '', text: item.text, link: item.link, repeat: item.repeat, time: item.time, date: item.date, days: item.days, day: item.day, zone: item.zone, moment: iso(momentIn(item)),
    phone: item.phone, email: item.email, paused: item.paused, waits, next: iso(soon && soon.ms), due: iso(due), trouble: wrong && why(req, no(0, wrong)),
    calendar: waits ? '' : `/api/reminders/calendar?k=${item.id}.${item.secret}`,
    google: waits ? '' : clock.google(item, { text: item.text, url: home() ? home() + (item.link || '/') : '', now }),
  };
}

const oneLine = (text) => (typeof text === 'string' ? text.replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim() : '');

/** { for: the app's lasting name for the thing }, checked, or {} when `b` has none. Only ever a mark on this person's own reminder: whose it is comes from personOf. */
function nameIn(b) {
  if (b.for === undefined || b.for === null) return {};
  if (typeof b.for !== 'string' || !b.for.trim() || [...b.for].length > 80) throw no(400, 'badFor');
  return { for: b.for };
}

/** The part of `b` that says what, when and how often, checked; `was` is the reminder being changed. */
function ruleOf(b, was, now) {
  const has = (k) => b[k] !== undefined && b[k] !== null;
  const text = has('text') ? oneLine(b.text) : was ? was.text : '';
  if (!text) throw no(400, 'needText');
  if ([...text].length > 200) throw no(400, 'longText');
  const link = has('link') ? String(b.link) : was ? was.link : '';
  if (link && (!/^\/(?![/\\])[^\s\\]*$/.test(link) || link.length > 300)) throw no(400, 'badLink');
  const zone = has('zone') ? b.zone : was ? was.zone : '';
  if (!clock.isZone(zone)) throw no(400, 'needZone');
  const repeat = has('repeat') ? b.repeat : was ? was.repeat : 'once';
  if (!REPEATS.includes(repeat)) throw no(400, 'needRepeat');
  const time = has('time') ? b.time : was ? was.time : '';
  if (typeof time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw no(400, 'needTime');
  const out = { text, link, repeat, time, zone, date: '', days: [], day: 0 };
  const date = has('date') ? b.date : was ? was.date : '';
  if (date && !clock.isDate(date)) throw no(400, 'needDate');
  if (repeat === 'once') {
    if (!date) throw no(400, 'needDate');
    if (date.slice(0, 4) > Number(day(now).slice(0, 4)) + 5) throw no(400, 'far');
  }
  // A repeating one keeps a first day only when it is given one.
  if (repeat === 'once' || has('date') || (was && was.repeat === repeat)) out.date = date || '';
  if (repeat === 'weekly') {
    const days = has('days') ? b.days : was ? was.days : [];
    if (!Array.isArray(days) || !days.length || days.length > 7 || days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw no(400, 'needDays');
    out.days = [...new Set(days)].sort();
  }
  if (repeat === 'monthly') {
    out.day = has('day') ? b.day : was && was.day ? was.day : date ? Number(date.slice(8, 10)) : 0;
    if (!Number.isInteger(out.day) || out.day < 1 || out.day > 31) throw no(400, 'needDate');
  }
  return out;
}

function room(me) {
  const names = folder('items').names();
  const mine = names.filter((n) => n.slice(2, 34) === me.who);
  if (mine.length >= MAX_MINE && mine.filter((n) => !(folder('items').read(n) || {}).off).length >= MAX_MINE) throw no(409, 'mineFull');
  if (names.length >= MAX_ALL) throw no(503, 'allFull');
}

// ── Emails: who said yes ────────────────────────────────────────────────────
const phoneSet = () => Boolean(process.env.VIBEKIT_REMINDERS_URL && process.env.VIBEKIT_AI_TOKEN);
const mailSet = () => Boolean(process.env.VIBEKIT_EMAIL_URL && process.env.VIBEKIT_AI_TOKEN && home());
const addrOf = (to) => sha(`a:${to.toLowerCase()}`);
const linkOf = (p, what) => `/api/reminders/${what}?k=${p.id}.${p.secret}`;

/** This person's address as { id, to, secret, state, at }, or null. */
function pairOf(mailKey) {
  const mine = folder('people').read(mailKey);
  return mine ? folder('mail').read(mine.pair) : null;
}

/** The first email to this address could not go, so it is still to be asked. */
const unsent = (p) => Boolean(p && p.state === 'waiting' && p.unsent);

/** 'none', 'waiting' (for the yes in the first email), 'yes' or 'stopped'. The owner's own address needs no yes. */
function mailState(me, p = pairOf(me.mail)) {
  if (!p) return me.owner ? 'yes' : 'none';
  if (unsent(p)) return 'none'; // the page asks for it again, filled in
  // Another person's stop is not told to somebody who only typed the address.
  return p.state === 'yes' && (folder('addr').read(addrOf(p.to)) || {}).stopped ? 'stopped' : p.state;
}

function waysOf(me) {
  const p = pairOf(me.mail);
  const known = me.user && typeof me.user.email === 'string' && EMAIL.test(me.user.email) ? me.user.email : '';
  return {
    app: true, calendar: true, owner: me.owner,
    phone: me.owner && phoneSet() && !(folder('state').read('phone') || {}).none,
    ringing: me.owner && phoneSet() && stillRinging(),
    email: { on: mailSet(), state: mailSet() ? mailState(me, p) : 'none', address: p && p.to !== 'owner' ? p.to : '', suggest: p ? '' : known },
  };
}

/** Today's tally, new each day (UTC, as the platform counts). */
function today(now) {
  const s = folder('state').read('mail') || {};
  return s.day === day(now) ? s : { day: day(now), n: 0, firsts: 0, all: 0, limit: s.limit || 10, until: s.until || 0, slow: s.slow || 0 };
}

/** Has the app's share of emails gone for today, or is it waiting? A first email may use half of it. */
function usedUp(s, now, first) {
  const most = Math.max(2, Math.floor(s.limit * SHARE));
  return s.until > now || s.n >= most || s.all >= s.limit * 0.8 || (first && s.firsts >= Math.ceil(most / 2));
}

/** Count one email to this address: '' when it may go, else 'today' (the app's share is used) or 'address'. `first`: how many that ask for a yes it may have had by then. */
function spend(to, first = 0) {
  return turn(() => {
    const now = Date.now();
    const s = today(now);
    if (usedUp(s, now, first)) return 'today';
    const old = folder('addr').read(addrOf(to)) || {};
    const n = old.day === day(now) ? old.n : 0;
    const asked = now - (old.asked || 0) < MONTH ? old.firsts || 0 : 0;
    if (n >= MAX_PER_ADDRESS || (first && asked >= first)) return 'address';
    folder('addr').write(addrOf(to), { ...old, day: day(now), n: n + 1, ...(first ? { firsts: asked + 1, asked: asked ? old.asked : now } : {}) });
    folder('state').write('mail', { ...s, n: s.n + 1, firsts: s.firsts + (first ? 1 : 0) });
    return '';
  });
}

/** One call to the platform: { status, data }; status 0 when it is not known what became of it, -1 when it never left. */
async function call(method, url, body, ms = 15000) {
  try {
    const res = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${process.env.VIBEKIT_AI_TOKEN}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(ms),
    });
    return { status: res.status, data: (await res.json().catch(() => null)) || {} };
  } catch (err) {
    return { status: ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN'].includes(err && err.cause && err.cause.code) ? -1 : 0, data: {} };
  }
}

/**
 * Send one email. 'sent'; 'wait' when it certainly did not go and may later; 'refused', or 'lost' when it may have gone: not tried again.
 * `still()`: may this address have it, asked again before a second try; 'off' when it may not any more.
 */
async function send(to, { subject, plain, html }, still) {
  const url = process.env.VIBEKIT_EMAIL_URL;
  let r = await call('POST', url, { to, subject, html });
  if (r.status === 400) { // the subject holds what somebody typed, which mail rules can refuse
    if (!still()) return 'off';
    r = await call('POST', url, { to, subject: plain, html });
  }
  const { status, data } = r;
  if (status >= 200 && status < 300) {
    turn(() => {
      const s = today(Date.now());
      folder('state').write('mail', { ...s, slow: 0, limit: Number(data.dailyLimit) > 0 ? Number(data.dailyLimit) : s.limit, all: Number(data.sent) >= 0 ? Number(data.sent) : s.all });
    });
    return 'sent';
  }
  if (![429, 401, 403, -1].includes(status)) {
    // A 5xx or no answer: it may have gone out, and a second one is worse than none.
    log(status === 400 ? 'an email was refused (answered 400); it is not tried again' : `an email may not have been sent (${status ? `answered ${status}` : 'no answer'}); it is not tried again`); // words: no, for the log
    return status === 400 ? 'refused' : 'lost';
  }
  turn(() => {
    const now = Date.now();
    const s = today(now);
    const tomorrow = Date.parse(`${day(now)}T00:00:00Z`) + DAY;
    const reset = Date.parse(data.resetsAt);
    let until = now + (status === -1 ? MINUTE : HOUR);
    // The day's or the month's limit says when it ends. One that does not is the limit
    // per minute: a short wait, and if that was not enough, until tomorrow.
    if (status === 429) until = reset > now ? reset : s.slow ? tomorrow : now + 5 * MINUTE;
    folder('state').write('mail', { ...s, until, slow: status === 429 ? s.slow + 1 : 0 });
  });
  if (status !== -1) log(status === 429 ? 'the app\'s email limit is reached; reminders by email wait' : `emails are refused for now (answered ${status}); reminders by email wait`); // words: no, for the log
  return 'wait';
}

/**
 * Take `to` as this person's address, in a turn. It gets one first email, and one more when its person asks for that
 * (`again`: the button for it, never a reminder that is saved), until the button in it is pressed. `given`: the app's
 * own code named it (see set). What comes back goes to letter(), after the turn.
 */
function take(me, to, again, given) {
  if (!mailSet()) throw no(503, 'noEmail');
  const id = sha(`${me.mail}|${to.toLowerCase()}`);
  const now = Date.now();
  const old = folder('mail').read(id);
  if (!old && folder('mail').names().length >= MAX_PAIRS) throw no(503, 'allFull');
  const pair = old || { id, to, secret: random(24), state: 'waiting', at: now, asked: 0 };
  if (to === 'owner' && pair.state !== 'yes') Object.assign(pair, { state: 'yes', at: old ? now : 0 }); // their own choice, made as the owner
  if (to === 'owner') unstop(to);
  const stopped = (folder('addr').read(addrOf(to)) || {}).stopped || 0;
  // Asked again: a first email that got lost is sent once more, not to somebody who said stop this month.
  const sending = pair.state === 'waiting' && (!pair.asked || (again && now - pair.asked > 10 * MINUTE)) && !(now - stopped < MONTH);
  if (sending) Object.assign(pair, { asked: now, unsent: undefined });
  folder('mail').write(id, pair);
  folder('people').write(me.mail, { pair: id, given: given || (folder('people').read(me.mail) || {}).given, acct: me.acct });
  return { ...pair, sending };
}

/** Send the first email to an address that was just taken; it throws why it could not go. `most`: how many of these one address may have had in a month, whoever typed it. */
async function letter(me, p, most = MAX_FIRST) {
  if (!p || !p.sending) return;
  const { id, to } = p;
  const stopped = () => Date.now() - ((folder('addr').read(addrOf(to)) || {}).stopped || 0) < MONTH;
  const still = () => { const is = pairOf(me.mail); return Boolean(is && is.id === id && is.state === 'waiting') && !stopped() && standing()(me) === true; };
  const over = still() ? spend(to, most) : 'off';
  const went = over === 'off' ? over : over ? 'wait' : await send(to, firstEmail({ yes: home() + linkOf(p, 'yes'), stop: home() + linkOf(p, 'stop') }), still);
  if (went === 'sent' || over === 'address' || (went === 'off' && stopped())) return; // enough was sent to this address today, or it said stop: the same answer, whoever asks
  turn(() => {
    const now = folder('mail').read(id);
    if (now) folder('mail').write(id, went === 'lost' ? now : { ...now, asked: 0, unsent: true });
    const a = !over && went !== 'lost' && folder('addr').read(addrOf(to)); // it did not go, so it was not one of the month's two
    if (a && a.firsts) folder('addr').write(addrOf(to), { ...a, firsts: a.firsts - 1 });
  });
  if (went === 'off') return;
  throw went === 'wait' ? no(429, 'emailFull') : went === 'refused' ? no(400, 'badEmail') : no(502, 'emailFailed');
}

function unstop(to) {
  const a = folder('addr').read(addrOf(to));
  if (a && (a.stopped || a.firsts)) folder('addr').write(addrOf(to), { ...a, stopped: 0, firsts: 0 });
}

/** Which ways a reminder uses, from `b`: [{ phone, email }, the address to take for it, if any]. `quiet`: leave out what cannot be used. */
function waysIn(me, b, was, quiet) {
  let ask = '';
  const out = { phone: was ? was.phone : false, email: was ? was.email : false };
  if (b.phone !== undefined) {
    const can = waysOf(me).phone;
    if (b.phone && !can && !quiet) throw me.owner ? no(400, 'phoneNone') : no(403, 'phoneOwner');
    out.phone = Boolean(b.phone) && can;
  }
  if (b.email !== undefined) {
    const to = typeof b.email === 'string' ? b.email.trim() : '';
    out.email = Boolean(b.email);
    if (!out.email) return [out];
    if (to && (!EMAIL.test(to) || to.length > 254)) throw no(400, 'badEmail');
    if (!mailSet()) { if (quiet) return [{ ...out, email: false }]; throw no(503, 'noEmail'); }
    const p = pairOf(me.mail);
    if (to) ask = to;
    else if (me.owner && (!p || (p.to === 'owner' && !quiet))) ask = 'owner'; // the app's own code never undoes the owner's stop
    else if (!p) { if (quiet) return [{ ...out, email: false }]; throw no(400, 'needEmail'); }
    else if (unsent(p)) ask = p.to;
  }
  return [out, ask];
}

// ── What goes out ───────────────────────────────────────────────────────────
const broken = new Map();
/** What `fn` reads, or null when that file cannot be read: it is left alone for an hour and stops nobody else's (guard.js said so in the log). */
function kept(key, fn) {
  if (broken.get(key) > Date.now()) return null;
  try { return fn(); } catch { broken.set(key, Date.now() + HOUR); return null; }
}

/** One thing of a clean-up. Trouble with it holds up nothing else, and the next one tries it again. */
function tidied(fn) {
  try { fn(); } catch { log('something that is over, or of a deleted account, could not be cleared away yet'); } // words: no, a line in the log
}

/** Every reminder there is, read a few at a time so a long list never holds up a visitor. */
async function everything() {
  const items = folder('items');
  const out = [];
  for (const [i, name] of items.names().entries()) {
    if (i % 40 === 39) await new Promise((done) => setImmediate(done));
    const item = kept(name, () => items.read(name));
    if (item && nameOf(item) === name) out.push(item);
  }
  return out;
}

/** The ones something may be sent for now. What is left of a deleted account goes first. */
function present(all) {
  const at = standing();
  for (const id of new Set(all.filter((item) => at(item) === false).map((item) => item.acct))) tidied(() => forget(id));
  return all.filter((item) => at(item) === true);
}

/** Where this reminder's emails go right now, when that address said yes and not stop; else null. */
function addressOf(item) {
  const whose = item.own ? OWNER : item.who;
  return kept(whose, () => { const p = pairOf(whose); return p && mailState({ owner: item.own }, p) === 'yes' ? p : null; });
}

/** The emails that are due, one per address with everything in it. */
async function mailRound(all, now) {
  if (!mailSet() || usedUp(today(now), now)) return;
  const sent = new Set(folder('sent').names());
  const letters = new Map();
  for (const item of all) {
    if (!item.email) continue;
    const list = dues(item, now).filter((x) => x.ms > now - LATE && !sent.has(letterOf(item, x)));
    const p = list.length && mayGo(item) ? addressOf(item) : null;
    if (!p) continue;
    for (const x of list) if (x.ms > p.at) letters.set(p.id, { p, list: [...((letters.get(p.id) || {}).list || []), { item, x }] });
  }
  for (const { p, list } of [...letters.values()].slice(0, 4)) { // the platform takes 20 a minute from the whole app
    const may = (at) => ({ item, x }) => {
      const is = folder('items').read(nameOf(item)); // it may have been changed, paused or done since, and what it opens deleted
      const to = addressOf(item);                    // and its person may have said stop, given another address, or left
      return Boolean(is && is.rev === item.rev && at(is) === true && dues(is, now).some((y) => y.ms === x.ms) && to && to.id === p.id && x.ms > to.at && mayGo(is));
    };
    const mine = turn(() => list.filter(may(standing())).filter((one) => folder('sent').create(letterOf(one.item, one.x), { at: now })));
    if (!mine.length) continue;
    const over = spend(p.to);
    const went = over === 'today' ? 'wait' : over ? '' : await send(p.to, dueEmail({
      list: mine.sort((a, b) => a.x.ms - b.x.ms).map(({ item, x }) => ({ text: item.text, ms: x.ms, zone: momentIn(item) ? '' : item.zone, link: item.link })),
      home: home(), stop: home() + linkOf(p, 'stop'),
    }), () => mine.every(may(standing())));
    if (went !== 'wait' && went !== 'off') continue;
    for (const { item, x } of mine) folder('sent').remove(letterOf(item, x)); // it did not go: its turn is free again
    if (went === 'wait') return;
    soon(); // what is still right in it goes in the next round
  }
}

const ringUrl = () => process.env.VIBEKIT_REMINDERS_URL.replace(/\/+$/, '');
const rung = (ring) => ring.due <= Date.now();
const fresh = (ring) => ring.due > Date.now() - 5 * MINUTE; // after that it has rung, and there is nothing to take back
/** A ring as it was noted. One an older copy of this file noted does not say which time it is for: its name does, to the minute. */
const ringNoted = (key) => { const ring = folder('rings').read(key); return ring && { at: parseInt(key.slice(key.lastIndexOf('-') + 1), 36) * MINUTE, ...ring }; };
/** What is noted of a ring now. `known` counts when the note cannot be read. */
const noteOf = (key, known) => { try { return ringNoted(key); } catch { return known; } };
/**
 * Decide on what is noted of a ring now, and save it, with no other copy of the app in between: both ask for rings and
 * take them back, and an answer may be older than what the other one noted.
 */
const noting = (key, known, fn) => turn(() => fn(noteOf(key, known), folder('rings')));
/** May an asking of this time still be on its way to the phone, with no answer so far? One that was refused is not: 1. */
const underway = (asked) => !(asked < Date.now() - 2 * MINUTE);
/** Is this ring for a time that was dealt with since: marked done, or put off? */
const dealtWith = (ring, item) => !ring.later && item.done >= ring.at;
/** Does this ring still say what its reminder says? */
const wanted = (ring, item) => Boolean(item && item.own && item.phone && !item.paused && !item.off && item.rev === ring.rev && (!ring.later || ring.later === item.later) && (rung(ring) || !dealtWith(ring, item)) && mayGo(item));

/** A ring's reminder as it is saved now, or null. */
function itemOf(ring, names = folder('items').names()) {
  const name = names.find((n) => n.slice(35) === ring.id);
  return name ? kept(name, () => folder('items').read(name)) : null;
}
/** Is there something of this ring to take back? Asked in the turn that notes the taking back: until then its reminder may want it again. */
const unwanted = (ring, names) => Boolean(ring && !ring.gone && fresh(ring) && !wanted(ring, itemOf(ring, names)));
/** Is a ring still to come that its reminder no longer asks for? The platform has not said it is taken back. */
function stillRinging() {
  let names; // listed once, and only when there is a ring to come
  return folder('rings').names().some((key) => {
    const ring = kept(key, () => ringNoted(key));
    return Boolean(ring && !ring.gone && !rung(ring) && !wanted(ring, itemOf(ring, names ||= folder('items').names())));
  });
}

const notYet = (err) => { log(`a ring could not be taken back yet (${(err && err.code) || (err && err.name) || 'error'})`); return false; }; // words: no, for the log
const tried = (fn) => { try { return fn(); } catch (err) { return notYet(err); } };
// It is not known whether the phone has it. When its reminder wants it again, the next round asks whether it is there.
const unclear = (key, is) => { if (is && !is.gone) folder('rings').write(key, { ...is, set: false, unclear: true }); };
/** The platform answered `r` to the taking back of this ring, as it was noted before that. */
function answered(key, ring, r) {
  const rings = folder('rings');
  const is = noteOf(key, ring); // the answer to its asking, or to another taking back, may have come meanwhile
  const took = r.status >= 200 && r.status < 300; // it was still waiting, so it never rings
  if (!is || (is.gone && !took)) return true;
  if (r.status !== 404 && !took) { unclear(key, is); return false; }
  // Not there yet is not never there: one just asked for, with no answer so far, may still arrive. It stays noted, also
  // over a restart, and is taken back again in ten seconds, until it can no longer be on its way.
  if (r.status === 404 && !rung(is) && (is.asking !== ring.asking || (!ring.set && underway(is.asked)))) {
    if (!is.asked) rings.write(key, { ...is, asked: Date.now() });
    again = Math.min(again, Date.now() + 10000);
    return 'later';
  }
  // One whose time has come is remembered for an hour: that moment never rings again. Unless it was still
  // waiting, and so taken back in time: then it did not ring.
  if (rung(is)) rings.write(key, { ...is, gone: true, ...(took ? { set: false, rang: false } : { set: Boolean(ring.set || is.set) }), unclear: undefined }); else rings.remove(key);
  return true;
}
/**
 * Take back the rings `pick()` lists, as [name, note]. For each: true when it went; false when the platform did not say
 * so, and then it is asked again in the next round, whatever else is waiting; 'later' when it may still arrive.
 * One turn before the asking and one after it, however many there are, so this takes no longer for ten than for one.
 */
async function takeBack(pick, ms) {
  // From here it is not known whether the phone has them, also when the app stops before the answer. One whose time has
  // come rang, unless the answer says otherwise.
  const all = turn(() => pick().map(([key, ring]) => ({ key, ring, went: tried(() => { const is = noteOf(key, ring); if (is && !rung(is)) unclear(key, is); return true; }) })));
  await Promise.all(all.map(async (one) => { if (one.went) one.said = await call('DELETE', `${ringUrl()}/${one.key}`, undefined, ms); }));
  const went = () => all.map(({ key, ring, said }) => Boolean(said) && tried(() => answered(key, ring, said)));
  return !all.length ? [] : tried(() => turn(went)) || all.map(() => false);
}
/** Take back this ring, if its reminder does not want it by then. `known` counts when its note cannot be read. False when it may still ring. */
async function drop(key, known) {
  try {
    const went = await takeBack(() => { const ring = noteOf(key, known); return unwanted(ring) ? [[key, ring]] : []; });
    return !went.length || went[0];
  } catch (err) { return notYet(err); }
}

/**
 * Take back what still rings and is not wanted any more, of the rings whose name `mine` picks: whether each went. What
 * fails here the next round does. Listed in the turn: what the other copy of the app is about to ask for is on the list,
 * or that copy sees what was changed before this. One that cannot be read may ring.
 */
async function quiet(mine) {
  let unread = 0;
  const went = await takeBack(() => {
    const names = folder('items').names();
    return folder('rings').names().filter(mine).map((key) => [key, kept(key, () => ringNoted(key))]).filter(([key, ring]) => {
      if (!ring && broken.get(key) > Date.now()) unread += 1;
      return unwanted(ring, names);
    });
  }, 4000);
  return [...went, ...Array(unread).fill(false)];
}

/** This reminder was changed: its old rings are taken back before its person is told so. */
async function hush(item) {
  if (!phoneSet() || !item.own) return;
  try { await quiet((key) => key.startsWith(`${item.id}-`)); } catch (err) { notYet(err); } // the change is saved: the rounds go on
}

/** The app changed or deleted what a reminder may open (see `only`): the same for every ring, and the rest in a round now. False when one may still ring. */
async function look() {
  soon();
  if (!app || !phoneSet()) return true;
  try {
    const taken = await quiet(() => true);
    if (taken.length) soon(); // meanwhile the app may have put back what it opens: then it needs a ring again
    return taken.every((went) => went === true);
  } catch (err) { return notYet(err); }
}

/** Keep the owner's phone rings as the reminders say: the next few of each, set one at a time. */
async function phoneRound(all, now) {
  const rings = folder('rings');
  const st = folder('state').read('phone') || {};
  const own = all.filter((i) => i.own && i.phone && !i.paused && !i.off && mayGo(i));
  const names = rings.names();
  if (!phoneSet() || (!own.length && !names.length)) return;
  const wait = (ms, more = {}) => { again = Math.min(again, now + ms); folder('state').write('phone', { fails: (st.fails || 0) + 1, wait: now + ms, full: Boolean(st.full), ...more }); };

  // The ones no longer wanted go first: that makes room. A wait is about setting new ones and never holds these up.
  // Each reminder is read anew when its ring's turn comes: the ones before it took their time.
  const waiting = new Set();
  const told = new Set(); // the moments the phone was already told about, by whichever words
  const momentOf = (key, ring) => `${ring.id}-${key.slice(`${ring.id}-${ring.rev.toString(36)}-`.length)}`;
  const unsure = []; // old words whose time came before the platform said it had them
  let stuck = false;
  for (const key of names) {
    const ring = kept(key, () => ringNoted(key));
    if (!ring) continue;
    if (ring.due < now - HOUR) { turn(() => rings.remove(key)); continue; }
    if (rung(ring) && ring.set) told.add(momentOf(key, ring));
    else if (rung(ring) && ring.rang === undefined && ring.due > now - 11 * MINUTE && !wanted(ring, itemOf(ring))) unsure.push(key);
    if (ring.gone || !fresh(ring)) continue;
    if (unwanted(ring) && !stuck) stuck = !(await drop(key, ring));
    const is = noteOf(key, ring); // still there when its reminder wanted it after all
    if (is && is.set && !is.gone && !rung(is)) waiting.add(key);
  }
  if (stuck || st.none || st.wait > now) return;

  // Asked for once more, by the same name and with the same words, the platform says whether it had such a ring:
  // one it had is not rung again with the new words, and one it never had is refused, as its time is past.
  for (const key of unsure) {
    const ring = ringNoted(key);
    if (!ring || ring.rang === false) continue; // it was taken back in time, just now
    const r = await call('POST', ringUrl(), { key, body: ring.text, due_at: iso(ring.due) });
    const had = r.status >= 200 && r.status < 300;
    const never = noting(key, ring, (is) => {
      if (is && is.rang === false) return true; // the same, while this was asked
      if (had && (r.data.reminder || {}).status !== 'cancelled') { rings.write(key, { ...(is || ring), set: true, gone: true }); return false; }
      if (had || r.status === 400) rings.write(key, { ...(is || ring), gone: true, rang: false });
      return had || r.status === 400;
    });
    if (!never) told.add(momentOf(key, ring)); // it rang, or that is not known yet: then the next round asks again
  }

  const want = [];
  for (const item of own) {
    // One just missed (set for this very minute, or the app was starting) still rings.
    const late = dues(item, now).filter((x) => x.ms > now - 10 * MINUTE && x.ms > item.rev - MINUTE);
    const list = [...late, ...ahead(item, now, RINGS).filter((x) => x.ms < now + 360 * DAY)];
    list.forEach((x, turnNo) => want.push({ item, x, turnNo, key: ringOf(item, x) }));
  }
  want.sort((a, b) => a.turnNo - b.turnNo || a.x.ms - b.x.ms);
  const nextRound = new Set(); // reminders that are not what they were when this round began
  // Its ring was taken back before it rang, and it may be wanted again by now. A name taken back never rings: the next
  // round sets new ones. Up by one only, so a moment just missed is still one after the reminder was set.
  const newNames = (item) => {
    nextRound.add(item.id);
    turn(() => { const is = folder('items').read(nameOf(item)); if (is && is.rev === item.rev) folder('items').write(nameOf(is), { ...is, mark: markOf(is), rev: is.rev + 1 }); });
    soon();
  };
  for (const { item, x, turnNo, key } of want) {
    if (nextRound.has(item.id)) continue;
    const old = kept(key, () => ringNoted(key));
    if (told.has(letterOf(item, x))) continue;
    if (old && old.gone && old.rang === false) { newNames(item); continue; }
    if (old && (old.set || old.gone)) continue;
    if (waiting.size >= (turnNo ? EXTRA_ROOM : ROOM)) { if (!turnNo && !st.full) folder('state').write('phone', { ...st, full: true }); continue; }
    let ring = { ...(old || { id: item.id, rev: item.rev, text: item.text, due: Math.max(x.ms, Date.now() + 40000), later: x.tag ? x.ms : 0 }), at: x.ms };
    // Read anew before each asking: while the ones before it were set, it may have been changed or marked done, or what it opens deleted.
    const still = () => { const is = kept(nameOf(item), () => folder('items').read(nameOf(item))); return wanted(ring, is) && !dealtWith(ring, is); };
    const later = () => { nextRound.add(item.id); soon(); };
    // Noted before it is asked for, and when, so one asked for is never forgotten. Null when it is not wanted any more, or
    // the other copy of the app has its answer by now, or has taken it back.
    // Both copies of the app may ask for the same ring. When one asking is refused, the other may still be on its way: a note
    // knows the last one by its mark, and this one the time of the one before it.
    let mine = null;
    let before;
    const othersAsked = (is) => (mine && is.asking === mine ? before : is.asked);
    const ask = () => noting(key, null, (is) => {
      if (!still() || (is && (is.set || is.gone))) return null;
      before = is ? othersAsked(is) : 1;
      rings.write(key, ring = { ...ring, asked: Date.now(), asking: mine = random(6), unclear: undefined });
      return ring;
    }) && call('POST', ringUrl(), { key, body: item.text, due_at: iso(ring.due) });
    let r = await ask();
    if (!r) { later(); continue; }
    if (r.status === 400 && ring.due < Date.now() + 30000) { // held up until its time was too near: nothing has this key yet, so it may ring a little later
      if (!still()) { noting(key, ring, (is) => { if (is && !is.set && !is.gone) { if (underway(othersAsked(is))) rings.write(key, { ...is, asked: othersAsked(is) }); else rings.remove(key); } }); later(); continue; }
      ring = { ...ring, due: Date.now() + 40000 };
      r = await ask();
      if (!r) { later(); continue; }
    }
    const went = r.status >= 200 && r.status < 300;
    // One the platform refused is not on its way, unless an asking before this one still is.
    const refused = r.status >= 400 && r.status < 500 && r.status !== 409;
    // On what is noted now: a pause, a delete or look() may have taken this very ring back before the answer to its asking came.
    const next = noting(key, ring, (is) => {
      // Taken back for sure: whatever the answer says is older than that.
      if (!is || is.rang === false) return newNames;
      if (went && (r.data.reminder || {}).status === 'cancelled') {
        if (is.gone) rings.write(key, { ...is, set: false, rang: false }); else rings.remove(key);
        return newNames;
      }
      // Its time came, and the taking back found nothing yet: it arrived after that, so it rings.
      if (went && is.gone) { rings.write(key, { ...is, set: true }); return later; }
      // Whether it was taken back is not known: the next round asks by the same name.
      if (went && is.unclear) return later;
      // With no yes it may be there all the same, and somebody may have taken it back meanwhile: noted, it is never forgotten.
      if (went) rings.write(key, { ...is, due: ring.due, set: true });
      else if (refused) rings.write(key, { ...is, asked: othersAsked(is), ...(r.status === 400 && !is.set && !underway(othersAsked(is)) ? { gone: true } : {}) });
      return null;
    });
    if (next) { next(item); continue; }
    if (went) {
      waiting.add(key);
      if (st.fails || st.full || st.wait) { folder('state').write('phone', {}); st.fails = 0; st.full = false; st.wait = 0; }
      const is = folder('items').read(nameOf(item)); // changed while the platform was asked: this ring is an old one
      if (!wanted(ring, is) && !(await drop(key, { ...ring, set: true }))) return;
      continue;
    }
    const code = r.data.code;
    const fails = st.fails || 0;
    if (code === 'no_owner_phone') { folder('state').write('phone', { none: true }); return; }
    if (code === 'too_many_reminders') return wait(r.status === 429 ? HOUR : 10 * MINUTE, { full: true });
    if (r.status === 409) return wait(Math.min(5000 * 2 ** fails, 10 * MINUTE)); // busy, or this one is still being set
    if (r.status === 503) return wait(Math.min(Math.max(Number(r.data.retry_after) || 60, 5), 86400) * 1000);
    if (r.status === 400) { log('the phone refused a reminder (answered 400); it still shows in the app'); continue; } // words: no, for the log
    if (r.status > 0 && r.status < 500) log(`phone reminders are refused for now (answered ${r.status}); they still show in the app`); // words: no, for the log
    return wait(Math.min(MINUTE * 2 ** fails, HOUR)); // the same key again is safe: it is one ring however often it is asked for
  }
}

/** Once an hour: what nobody can need any more. */
async function sweep(now) {
  // Every folder here is walked by this: one that cannot be listed, or one thing in it, holds up nothing else.
  const each = async (name, fn) => {
    let names = [];
    tidied(() => { names = folder(name).names(); });
    for (const [i, n] of names.entries()) {
      if (i % 40 === 39) await new Promise((done) => setImmediate(done));
      tidied(() => fn(n));
    }
  };
  const clear = (name, old) => each(name, (n) => {
    const f = folder(name);
    const is = () => old(kept(n, () => f.read(n)) || {});
    if (is()) turn(() => { if (is()) f.remove(n); });
  });
  await each('sent', (n) => { if (parseInt(n.split('-').pop(), 36) * MINUTE < now - LATE - DAY) folder('sent').remove(n); });
  // One that waits may be moved to a new day once there is one, and one the app set may be set again and do as its
  // person chose: they stay for a year.
  await clear('items', (i) => i.id && over(i, now) && clock.last(i, now) < now - (waiting(i) || chosen(i) ? 365 : 30) * DAY);
  const at = standing(); // an address can outlive its last reminder
  await each('people', (n) => { const p = kept(n, () => folder('people').read(n)); if (p && at(p) === false) forget(p.acct); });
  await clear('mail', (p) => p.state === 'waiting' && Math.max(p.at, p.asked) < now - 14 * DAY);
  // Only a visitor's. An account's stays as long as the account, also with its last address gone: forget() finds by it
  // every address they ever gave, one they changed since too.
  await clear('people', (p) => p.pair && !p.acct && !folder('mail').names().includes(p.pair));
  await clear('addr', (a) => a.day && !a.stopped && a.day < day(now - (a.firsts ? MONTH : DAY)));
}

let busy = null;
let more = false; // asked for again while one was going
let again = 0;
let swept = 0;
/** Send what is due now, and set what is coming. One round at a time. */
function check() {
  if (!app) return Promise.resolve();
  if (busy) more = true;
  else {
    const failed = (err) => log(`a round did not finish (${(err && err.code) || (err && err.name) || 'error'})`); // words: no, for the log
    const round = async () => {
      const all = present(await everything());
      await mailRound(all, Date.now());
      await phoneRound(all, Date.now());
    };
    // A round that cannot go on never keeps the clean-up: what a deleted account left goes there.
    busy = round().catch(failed)
      .then(() => (Date.now() - swept > HOUR ? sweep(swept = Date.now()) : null)).catch(failed)
      .finally(() => { busy = null; if (more) { more = false; soon(); } });
  }
  return busy;
}
const beat = () => { if (Date.now() >= again) { again = Date.now() + EVERY; check(); } };
/** Something changed: look now rather than at the next round. */
const soon = () => { again = 0; setTimeout(beat, 200).unref(); };

// ── From the app's own code ─────────────────────────────────────────────────
const thingId = (thing, who) => Buffer.from(sha(`t:${thing}`), 'hex').toString('base64url').slice(0, 10) + (who ? Buffer.from(sha(`w:${who}|${thing}`), 'hex').toString('base64url').slice(0, 10) : '');

/** Is there room for one more of the app's own? The oldest that are over make way, last those that keep a choice: a full list never stops the app's own work. */
function makeRoom(me, now) {
  const items = folder('items');
  const mine = items.names().filter((n) => n.slice(2, 34) === me.who);
  if (mine.length >= MAX_MINE) {
    const past = mine.map((n) => items.read(n)).filter((i) => i && i.thing && over(i, now)).sort((a, b) => chosen(a) - chosen(b) || clock.last(a, now) - clock.last(b, now));
    for (const i of past.slice(0, mine.length - MAX_MINE + 1)) items.remove(nameOf(i));
  }
  try { room(me); return true; } catch (err) { log('a reminder was not kept: there are too many'); return false; } // words: no, for the log
}

/**
 * What to ask when the app sets a reminder with `email` (true, or the address it knows): [address or true, its mark], or none.
 * The app's address counts while its person has none, and when the app names another one than before. One its person typed
 * stays, also while it waits for their yes, and is asked again when its first email never went out.
 */
function addressFor(me, email) {
  const given = typeof email === 'string' ? sha(email.trim().toLowerCase()) : undefined;
  const p = pairOf(me.mail);
  if (!p) return [email, given];
  const had = folder('people').read(me.mail);
  if (given && had.given !== given) {
    if (had.given) return [email, given];
    turn(() => folder('people').write(me.mail, { ...folder('people').read(me.mail), given })); // they typed one before the app named any
  }
  return p.state === 'waiting' && !p.asked ? [p.to, given] : [];
}

function set(thing, { to, when, phone, email, ...b } = {}) {
  if (!app) return null;
  if (!thing || !to) throw new Error('reminders.set(name, { to: req or \'owner\', text, ... })'); // words: no, for who writes the code
  const me = personOf(to);
  const now = Date.now();
  let ms;
  const moment = when !== undefined && !clock.isZone(b.zone);
  if (when !== undefined) {
    ms = when instanceof Date ? when.getTime() : typeof when === 'number' ? when : Date.parse(when);
    if (!Number.isFinite(ms)) throw no(400, 'needTime');
    const zone = moment ? 'UTC' : b.zone;
    const w = clock.wall(zone, ms);
    b = { ...b, repeat: 'once', zone, date: w.date, time: `${String(Math.floor(w.min / 60)).padStart(2, '0')}:${String(w.min % 60).padStart(2, '0')}` };
  }
  b.text = [...oneLine(b.text)].slice(0, 200).join('');
  const rule = { ...ruleOf(b, null, now), ...(ms === undefined ? {} : { ms }) };
  if (me.owner) me.who = OWNER; // whichever device it came from
  const id = thingId(thing, me.who);
  const can = waysOf(me);
  const next = { ...rule, phone: Boolean(phone) && can.phone, email: Boolean(email) && can.email.on };
  if (typeof email === 'string' && !EMAIL.test(email.trim())) throw no(400, 'badEmail');
  if (rule.repeat === 'once' && !clock.next(rule, now - MINUTE).length) { // past: it goes, and what its person chose for the next one stays
    turn(() => { const old = folder('items').read(nameOf({ own: me.owner, who: me.who, id })); if (old) leave(old); });
    soon();
    return null;
  }
  const asked = sha(JSON.stringify(ms === undefined ? rule : { ...rule, ms: 0, date: '', time: '' }));
  const wayed = sha(JSON.stringify([Boolean(phone), email || false]));
  const item = turn(() => {
    if (!here(me, to)) return null;
    const old = folder('items').read(nameOf({ own: me.owner, who: me.who, id }));
    // Asked for the same thing as last time: what its person did since (moved it, paused it, took it away) stays.
    if (old && old.asked === asked && (old.off || old.wayed === wayed) && (ms === undefined || Math.abs(old.when - ms) < MINUTE)) return old;
    if (!old && !makeRoom(me, now)) return null;
    // A new moment is a new notice, and nobody was asked how to be told of it: what they turned off on the last one stays off.
    const less = (ms !== undefined && old && old.wayed === wayed && old.less) || undefined;
    if (less) { next.phone &&= !less.phone; next.email &&= !less.email; }
    return store({ ...(old || { id, who: me.who, own: me.owner, acct: me.acct, secret: random(16), made: now, paused: false }), off: false, ...next, less, ms, moment, since: ms === undefined ? now : Math.min(now, ms - 1), done: 0, later: 0, laters: (old && old.laters) || 0, thing: true, asked, wayed, when: ms });
  });
  // Its address is asked in the background; what goes wrong there is told in the app (ways.email).
  if (item && item.email && !item.off) {
    const [use, given] = addressFor(me, email);
    const ask = async () => { const [, to] = waysIn(me, { email: use }, null, true); if (to) await letter(me, turn(() => take(me, to, false, given)), 1); };
    if (use) ask().then(soon, (err) => { if (!err || !err.status) log('an address could not be asked'); }); // words: no, for the log
  }
  soon();
  return !item || item.off ? null : view(item, now, to === 'owner' ? null : to);
}

function get(thing, { to } = {}) {
  if (!app || !thing || !to) return null;
  const me = personOf(to);
  const who = me.owner ? OWNER : me.who;
  const item = folder('items').read(nameOf({ own: me.owner, who, id: thingId(thing, who) }));
  return !item || item.off === 'done' ? null : item.off ? { gone: true } : view(item, Date.now(), to === 'owner' ? null : to);
}

/** One-time and dealt with, so it leaves. Of one that keeps its person's choice only that stays, for the app's next one by its name. */
const leave = (item) => { if (chosen(item)) store({ ...item, off: 'done', text: '', link: '' }); else folder('items').remove(nameOf(item)); };

/** What it told of was dealt with in the app itself. */
function done(thing, { to } = {}) {
  if (!app || !thing || !to) return;
  const me = personOf(to);
  const who = me.owner ? OWNER : me.who;
  turn(() => {
    const item = folder('items').read(nameOf({ own: me.owner, who, id: thingId(thing, who) }));
    if (!item || item.off || item.paused) return;
    if (item.repeat === 'once') leave(item); else folder('items').write(nameOf(item), { ...item, done: Date.now(), later: 0, mark: moved(item) });
  });
  soon();
}

function cancel(thing, { to } = {}) {
  if (!app) return;
  const me = to ? personOf(to) : null;
  const id = thingId(thing, me ? (me.owner ? OWNER : me.who) : '');
  turn(() => { for (const name of folder('items').names()) if (name.slice(35).startsWith(id)) folder('items').remove(name); });
  soon();
}

// ── The routes ──────────────────────────────────────────────────────────────
let timer = null;

function routes(ctx) {
  app = ctx;
  if (!timer) { timer = setInterval(beat, 5000); timer.unref(); }
  ctx.orders?.noticesFrom?.(module.exports); // an app with an order book of its own tells its owner of each order
  const { json } = ctx;
  const limited = (req, what, max, ms) => guard.limit(`rem-${what}|${guard.clientKey(req)}`, max, ms);
  const post = (handler) => guard.answer(json, async (req, res) => {
    limited(req, 'write', 40, MINUTE);
    const b = await guard.readSmall(req, MAX_BODY);
    return handler(personOf(req), b, req, res);
  });
  const reply = async (req, res, me, item, status = 200, note) => { if (item) await hush(item); soon(); json(res, { reminder: item ? view(item, Date.now(), req) : null, ways: waysOf(me), ...(note ? { note } : {}) }, status, guard.PRIVATE); };
  /** The first email for a reminder that is saved. It stays saved whatever comes of that: why it could not go is told beside it. */
  const noteOf = async (req, me, first) => { try { await letter(me, first); return ''; } catch (err) { if (!err || !err.status) throw err; return why(req, err); } };
  /** Change one of this person's reminders, as it is saved right now. */
  const edit = (me, req, id, fn) => turn(() => { must(me, req); const item = find(me, id); return fn(item) || folder('items').write(nameOf(item), item); });
  /** What pausing changes, and starting again: that one begins now, with nothing left over from before. */
  const pausing = (on) => ({ paused: on, ...(on ? {} : { since: Date.now(), done: 0, later: 0 }) });
  const past = (rule, since) => rule.repeat === 'once' && !clock.next(rule, since).length;

  /** The two pages: opened with GET they only show, and their button (POST) does it. */
  const link = (what) => async (req, res) => {
    const html = (show, p, status = 200) => {
      const body = page(show, p ? { yes: linkOf(p, 'yes'), stop: linkOf(p, 'stop') } : {});
      res.writeHead(status, { ...guard.PRIVATE, 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Referrer-Policy': 'same-origin', 'X-Robots-Tag': 'noindex' });
      res.end(body);
    };
    limited(req, 'link', 60, MINUTE);
    const [id, secret] = String(new URL(req.url, 'http://x').searchParams.get('k') || '').split('.');
    const p = /^[0-9a-f]{32}$/.test(id || '') ? folder('mail').read(id) : null;
    if (!p || !same(p.secret, secret)) return html('gone', null, 404);
    const stopped = () => p.state === 'stopped' || Boolean((folder('addr').read(addrOf(p.to)) || {}).stopped);
    if (req.method === 'GET') return html(what === 'yes' ? (p.state === 'yes' && !stopped() ? 'on' : p.state === 'stopped' ? 'off' : 'yes') : stopped() ? 'off' : 'stop', p);
    req.resume();
    turn(() => {
      folder('mail').write(id, { ...folder('mail').read(id), state: what === 'yes' ? 'yes' : 'stopped', at: Date.now() });
      if (what === 'yes') unstop(p.to);
      else folder('addr').write(addrOf(p.to), { day: day(Date.now()), n: 0, firsts: 0, ...folder('addr').read(addrOf(p.to)), stopped: Date.now() });
    });
    // Back to the page itself, so reloading it does not send the button again.
    res.writeHead(303, { ...guard.PRIVATE, Location: linkOf(p, what), 'Content-Length': 0 });
    res.end();
  };

  return {
    'GET /api/reminders/list': guard.answer(json, (req, res) => {
      limited(req, 'list', 120, MINUTE);
      const me = personOf(req);
      const now = Date.now();
      const at = (r) => Date.parse(r.due || r.next || '9999-12-31');
      // In a turn too: what a visitor's browser keeps can be on its way into an account, begun by the other copy of the app since they were looked at.
      const answer = turn(() => {
        must(me, req);
        const mine = mineIn(folder('items').names(), me).map((n) => folder('items').read(n)).filter((i) => i && !i.off);
        return { reminders: mine.map((i) => view(i, now, req)).sort((a, b) => at(a) - at(b)), ways: waysOf(me) };
      });
      json(res, answer, 200, guard.PRIVATE);
    }),

    'POST /api/reminders/add': post(async (me, b, req, res) => {
      limited(req, 'add', 60, HOUR);
      if (typeof b.owner === 'boolean' && b.owner !== me.owner) throw no(409, 'switched');
      const now = Date.now();
      const rule = ruleOf(b, null, now);
      const name = nameIn(b);
      const typed = sha(JSON.stringify([rule, Boolean(b.phone), typeof b.email === 'string' ? b.email.trim() : Boolean(b.email)]));
      const asked = b.paused === undefined ? {} : { asked: Boolean(b.paused) };
      // Asked again with the same key, as after an answer that got lost: that same reminder. Typed the same, it stays
      // as it is by now (moved, paused, done for today); typed anew, it is what was typed last, by the page's own
      // clock: one that was overtaken on its way changes nothing. `paused` is no part of what was typed: one that asks
      // for another `paused` than the last one to say it changes that, and nothing else.
      const named = b.key !== undefined && b.key !== null;
      if (named && !(typeof b.key === 'string' && DEVICE_KEY.test(b.key))) throw no(400, 'badKey'); // else each asking would make one more
      const id = named ? Buffer.from(sha(`k:${me.who}|${b.key}`), 'hex').toString('base64url').slice(0, 20) : random(15);
      const had = () => folder('items').read(nameOf({ own: me.owner, who: me.who, id }));
      const at = Number.isSafeInteger(b.at) ? b.at : 0;
      // All of it in one turn, before anything is sent: an asking that was overtaken leaves the address alone too,
      // and an account that is deleted while the first email is on its way finds everything here to delete.
      const { item, first } = turn(() => {
        must(me, req, true);
        if (folder('gone').read(id)) throw no(410, 'wasRemoved'); // it was set, and taken away since: a late second asking does not bring it back
        const old = had();
        const was = old && old.at || 0;
        if (old && (old.typed === typed || at < was)) {
          const more = { ...(name.for && !old.for ? { ...name, mark: moved(old) } : {}), ...(at > was ? { at } : {}) }; // a name, if it has none yet (a change its person can see), and when it was asked last
          const turned = at >= was && b.paused !== undefined && old.asked !== asked.asked;
          const next = { ...old, ...more, ...(turned ? asked : {}) };
          const item = turned && old.paused !== asked.asked ? store({ ...next, ...pausing(asked.asked) }) : turned || Object.keys(more).length ? folder('items').write(nameOf(old), next) : old;
          const p = old.email && at >= was && mailSet() ? pairOf(me.mail) : null;
          return { first: unsent(p) && take(me, p.to, false), item };
        }
        if (past(rule, now)) throw no(400, 'past');
        mustBeThere({ who: me.who, ...rule }); // before the address: a refused one changes nothing about where the others go
        if (!old) room(me);
        if (typeof b.email === 'string') limited(req, 'email', 10, HOUR);
        const [ways, to] = waysIn(me, b, null, false);
        const first = to && take(me, to, false);
        return { first, item: store({ ...(old || { id, who: me.who, own: me.owner, secret: random(16), made: now, paused: false }), ...(b.paused === undefined ? {} : { paused: asked.asked }), ...asked, acct: me.acct, typed, at, ...rule, ...name, ...ways, since: now, done: 0, later: 0, laters: 0 }) };
      });
      return reply(req, res, me, item, 201, await noteOf(req, me, first));
    }),

    'POST /api/reminders/change': post(async (me, b, req, res) => {
      const now = Date.now();
      const name = nameIn(b);
      const timed = ['time', 'zone', 'repeat', 'date', 'days', 'day'].some((k) => b[k] !== undefined);
      const { item, first } = turn(() => { // the address and the reminder in one, as in add
        must(me, req, true);
        const is = find(me, b.id);
        sameAs(b.rev, is);
        const rule = ruleOf(b, is, now);
        if (timed && past(rule, now)) throw no(400, 'past');
        mustBeThere({ ...is, ...rule }); // as in add
        if (typeof b.email === 'string') limited(req, 'email', 10, HOUR);
        const [ways, to] = waysIn(me, b, is, false);
        const first = to && take(me, to, false);
        const old = nameOf(is);
        // A way turned off here, on one the app set for a moment: see set().
        const less = Object.fromEntries(['phone', 'email'].filter((w) => is.when && !ways[w] && (is[w] || (is.less && is.less[w]))).map((w) => [w, true]));
        const next = { ...is, ...rule, ...name, ...ways, less: less.phone || less.email ? less : undefined, own: me.owner, acct: me.acct || is.acct, ...(timed ? { ms: undefined, since: now, done: 0, later: 0 } : {}) };
        store(next);
        if (nameOf(next) !== old) folder('items').remove(old); // the owner took over one made before they signed in; only once theirs is saved
        return { first, item: next };
      });
      return reply(req, res, me, item, 200, await noteOf(req, me, first));
    }),

    'POST /api/reminders/pause': post((me, b, req, res) => {
      const on = b.on !== false;
      const item = edit(me, req, b.id, (is) => (is.paused === on ? is : store({ ...is, ...pausing(on) })));
      return reply(req, res, me, item);
    }),

    'POST /api/reminders/remove': post(async (me, b, req, res) => {
      const item = turn(() => {
        must(me, req);
        const is = find(me, b.id, true);
        if (!is) return null; // asked again, as after an answer that got lost: the same answer
        sameAs(b.rev, is);
        const gone = folder('gone');
        // One the app made is remembered as taken away, so the app's next set() does not bring it back. Any other for a
        // day, by its id only: the same add may still be on its way a second time. That is written down before it goes:
        // stopped in between, it is still there to be deleted, and once gone it never comes back.
        if (is.thing) store({ ...is, off: true }); else { gone.write(is.id, { at: Date.now() }); folder('items').remove(nameOf(is)); }
        for (const id of gone.names()) if (Date.now() - (kept(id, () => gone.read(id)) || { at: Infinity }).at > 24 * HOUR) gone.remove(id);
        return is;
      });
      if (item) await hush(item);
      soon();
      json(res, { ok: true, ways: waysOf(me) }, 200, guard.PRIVATE);
    }),

    'POST /api/reminders/done': post(async (me, b, req, res) => {
      const now = Date.now();
      const seen = Math.min(now, Date.parse(b.at) || now); // a page left open does not tick off what came later
      const item = edit(me, req, b.id, (is) => {
        if (!dues(is, now).some((x) => x.ms <= seen)) return is;
        const next = { ...is, done: Math.max(is.done || 0, seen), later: is.later && is.later <= seen ? 0 : is.later };
        if ((is.repeat === 'once' && !next.later) || !there(is)) { leave(is); return { gone: is }; }
        return folder('items').write(nameOf(is), { ...next, mark: moved(is) });
      });
      if (item.gone) await hush(item.gone); // it leaves, and so does a ring still to come
      return reply(req, res, me, item.gone ? null : item);
    }),

    'POST /api/reminders/later': post((me, b, req, res) => {
      const now = Date.now();
      const minutes = b.minutes === undefined ? 60 : b.minutes;
      if (!Number.isInteger(minutes) || minutes < 5 || minutes > 10080) throw no(400, 'needTime');
      const item = edit(me, req, b.id, (is) => {
        if (!dues(is, now).length) return is;
        mustBeThere(is);
        return folder('items').write(nameOf(is), { ...is, done: now, later: now + minutes * MINUTE, laters: (is.laters || 0) + 1, mark: moved(is) });
      });
      return reply(req, res, me, item);
    }),

    'POST /api/reminders/email': post(async (me, b, req, res) => {
      limited(req, 'email', 10, HOUR);
      const to = typeof b.email === 'string' ? b.email.trim() : me.owner && b.email === true ? 'owner' : '';
      if (to !== 'owner' && (!EMAIL.test(to) || to.length > 254)) throw no(400, 'badEmail');
      if (to === 'owner' && !me.owner) throw no(400, 'badEmail');
      await letter(me, turn(() => { must(me, req, true); return take(me, to, true); }));
      json(res, { ways: waysOf(me) }, 200, guard.PRIVATE);
    }),

    'GET /api/reminders/calendar': guard.answer(json, (req, res) => {
      limited(req, 'link', 60, MINUTE);
      const [id, secret] = String(new URL(req.url, 'http://x').searchParams.get('k') || '').split('.');
      const name = ID.test(id || '') ? folder('items').names().find((n) => n.slice(35) === id) : null;
      const item = name ? folder('items').read(name) : null;
      const open = item && !item.off && same(item.secret, secret) && there(item);
      if (!open) throw no(404, 'notYours'); // a calendar keeps what it is given: none once what it opens is gone
      if (open === 'wait') throw no(409, 'waits'); // nor while it is off
      const host = home() ? new URL(home()).host : 'app';
      const body = clock.ics(item, { uid: `${item.id}@${host}`, text: item.text, url: home() ? home() + (item.link || '/') : '', now: Date.now(), rev: item.changes || 1 });
      res.writeHead(200, { ...guard.PRIVATE, 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Content-Disposition': 'inline; filename="reminder.ics"' });
      res.end(body);
    }),

    'GET /api/reminders/yes': guard.answer(json, link('yes')),
    'POST /api/reminders/yes': guard.answer(json, link('yes')),
    'GET /api/reminders/stop': guard.answer(json, link('stop')),
    'POST /api/reminders/stop': guard.answer(json, link('stop')),
  };
}

module.exports = { routes, set, get, done, cancel, forget, check, look, only: (fn) => { opens = fn; } };
