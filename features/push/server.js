// push, the server side: notices on a person's phone or computer, also while the app is closed, by the browsers' own
// standard (Web Push). No service to sign up for: the app makes its own keys. How a page uses it: the top of client.js.
//
//   GET  /sw.js            the site's one worker: worker.js, behind offline's when that switch is on too, else behind the
//                          app's own public/sw.js if there is one. This only wins when "push" stands after "offline" in flags.json
//   GET  /api/push/key     { key, for, device }   the app's public key, which a browser asks for; the names of whoever asks, whose
//                          notices this browser may show; and what a visitor there is called. The page notes them for the worker first
//   POST /api/push/on      { endpoint, keys: { p256dh, auth }, chose?, look? }   this browser wants notices: they go to the person who
//                          asks now, and to nobody else any more. Sent again at each look of whoever turned them on, and of nobody else.
//                          `chose`: when they did, by that browser's clock. 409 when it was turned on or off there since. `look`: true
//                          when nobody pressed "Turn on" just now. A look takes no other browser's place: 409 when there is no room
//   POST /api/push/off     { endpoint, chose? }   no more notices there, unless they were turned on since
//   POST /api/push/here    { endpoint }   for worker.js, before it shows a notice: 404 when notices are not on in this browser any more,
//                          as after a sign-out. Who has them on is not said
//   POST /api/push/test    { endpoint, title?, text? }   one notice to this browser, to try it
//
// From the app's own server code, when something happened:
//
//   const push = require('./features/push/server');
//   push.send(order.userId, { title: 'Your order is ready', text: 'Pick it up until 6 PM', link: `/#order/${order.id}`, tag: `order-${order.id}` });
//   push.send('owner', { title: 'New order', text: `${order.name}, ${order.total}`, link: '/owner.html' });
//
//   who    the id of an account, 'owner' for the app's owner, or what push.who(req) gave: a lasting name for whoever
//          asks, to be kept with a thing of theirs (in an app with no accounts it is this browser's own)
//   title  at most 80 characters, `text` at most 200; more is cut off. Shown on a locked screen, so nothing secret
//   link   a page of this app, starting with "/". Anything else opens the start page
//   tag    a name for what it is about: a later notice with the same one takes the place of the earlier
//   still  if you like: () => true or false, asked again just before each try. One can wait a quarter of an hour for a
//          busy push service, and meanwhile the person may have switched this kind off, or read what it is about. It may
//          give a whole notice instead of true: that one is sent, so a number in it is the one of that moment
//
// send() comes back at once and never throws: true when it was taken up, false when not (no title, or the agent is only
// looking). It says nothing about whether that person has notices on. Fine inside store.oneAtATime. Tell no more than the
// person could see in the app, never tell somebody about what they did themselves, and never about somebody they blocked.
//
// Limits: 30 notices an hour for one person, 1000 for the whole app, 5000 browsers in all, and 10 of one person: turning them on
// in one more takes the place of the one seen longest ago, and there they show as off at its next look. One the push service is too busy for is tried three times more in a quarter of an hour, and lost if the app restarts
// meanwhile. A device that is off gets it when it is back within a day.
//
// Whose a browser is: the signed-in account, else the page's X-VK-Device key, as in reminders. Signing out takes it off, and
// deleting the account does; both are seen by themselves where the starter keeps the accounts (lib/auth.js), a sign-out with the
// sign-in switch too, and nothing is sent to an account the owner blocked. An app with people of its own hands the loader `userFor`, and calls
// push.forget(user.id) when one is deleted. A sign-in that was ended is over for good. One that only ran out is not a sign-out: notices go on
// until the app is opened there again, or, for a member, until a later sign-in clears the old one away (it ran out after half a year).
//
// Saved in lib/data/push/: state/keys (the app's own, the private one never leaves this server), state/hour, a file for each browser, and
// one in off/ for each of the 5000 turned off last: when that was, by a hash of the address.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const path = require('path');
const guard = require('./guard');
const crypt = require('./crypt');
const loader = require('../loader');

const MINE = 10;            // browsers of one person
const ALL = 5000;           // browsers in all
const HOUR_ONE = 30;        // notices an hour for one person
const HOUR_ALL = 1000;      // and for everybody together
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const AGAIN = [30000, 2 * MINUTE, 10 * MINUTE]; // before each new try
const AT_ONCE = 8;          // notices on their way at the same time
const WAITING = 2000;       // and waiting for that
const PATIENCE = 10000;     // ms for a push service to answer
const DEVICE_KEY = /^[A-Za-z0-9_-]{16,64}$/;

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 32);
const OWNER = sha('owner');
const { fail } = guard;
const notHere = () => fail(401, 'Your sign-in ended. Sign in again.');
const notOn = (status) => fail(status, 'Notices are not on here. Turn them on first.');

let app = null; // the loader's ctx, once the feature is on
const folder = (name) => guard.records(app.store, 'push', name);
/** Read, change and save with no other copy of the app in between. `fn` must not await. */
const turn = (fn) => (typeof app.store.oneAtATime === 'function' ? app.store.oneAtATime(fn) : fn());
const looking = () => typeof app.store.isReadOnly === 'function' && app.store.isReadOnly();

const said = new Map();
/** A line in the log, the same one at most once an hour. Never with an address, a name, a key or an error's own text. */
function log(line) {
  if (Date.now() - (said.get(line) || 0) < HOUR) return;
  if (said.size > 50) said.clear();
  said.set(line, Date.now());
  console.error(`[features] push: ${line}`);
}

// ── Who is asking (as in reminders) ─────────────────────────────────────────
let libAuth = null;
try {
  libAuth = require('../../lib/auth');
} catch (err) {
  if (!err || err.code !== 'MODULE_NOT_FOUND') console.error('[features] push: lib/auth.js did not load, notices go by device key:', err && err.message);
}
const head = (req, name) => String((req && req.headers && req.headers[name]) || '');
function userFor(req) {
  if (typeof app.userFor === 'function') return app.userFor(req);
  return libAuth && typeof libAuth.userFor === 'function' ? libAuth.userFor(req) : null;
}

/** { who, owner, user, device }: whose this browser is, and what a visitor there is called. An owner may be a member of the app as well, and is told as both. */
function personOf(req) {
  const o = app.owner;
  const owner = Boolean(o && typeof o.isOwner === 'function' && typeof o.sameOrigin === 'function' && o.isOwner(req) && o.sameOrigin(req));
  const user = userFor(req);
  // Signed out, or the account deleted: refused, never taken for a visitor.
  if (!user && !owner && (app.userFor || (libAuth && libAuth.userFor)) && /^Bearer\s+\S/i.test(head(req, 'authorization'))) throw notHere();
  const key = head(req, 'x-vk-device');
  const device = DEVICE_KEY.test(key) ? sha(`d:${key}`) : '';
  const who = user && user.id ? sha(`u:${user.id}`) : device || (owner ? OWNER : null);
  if (!who) throw fail(400, 'Reload the page and try again.');
  return { who, owner, user, device };
}

const list = (name) => { const rows = app.store.read(name, [], { strict: true }); if (!Array.isArray(rows)) throw new Error('not a list'); return rows; }; // words: no, for the log
/** What is saved of a sign-in: in the starter's own list, or in the sign-in switch's file for it. Nothing once it was ended. */
const entry = (s) => (s.key ? guard.records(app.store, 'sign-in', 'sessions', s.key).read(s.hash) : list(s.list).find((is) => is && is.hash === s.hash));
/** The sign-in this request came with, when it is saved here: [{ list, hash }], from the sign-in switch with its account's `key`. */
function signIn(name, token) {
  if (!token) return [];
  const its = name === 'sessions' && /^[0-9a-f]{128}$/i.test(token) ? token.toLowerCase() : ''; // the sign-in switch's: its key, then the secret
  const hash = crypto.createHash('sha256').update(its || token).digest('hex');
  const s = its ? { list: 'sign-in', key: its.slice(0, 64), hash } : { list: name, hash };
  const is = entry(s);
  return is && is.expiresAt > Date.now() ? [s] : [];
}
/** Still the same person, looked at within the turn that saves. The id of their account comes back when the starter's own list has it, else ''. */
function here(me, req) {
  const now = userFor(req);
  if (me.owner && !app.owner.isOwner(req)) throw notHere();
  if (me.user ? !(now && String(now.id) === String(me.user.id)) : Boolean(now)) throw notHere();
  return me.user && list('users').some((u) => u && String(u.id) === String(me.user.id)) ? String(me.user.id) : '';
}
const signIns = (me, req) => [
  ...(me.user ? signIn('sessions', (/^Bearer\s+(\S+)$/i.exec(head(req, 'authorization')) || [])[1]) : []),
  ...(me.owner ? signIn('owner-sessions', (/(?:^|;\s*)__Host-vk_owner=([^;\s]+)/.exec(head(req, 'cookie')) || [])[1]) : []),
];

// ── The browsers ────────────────────────────────────────────────────────────
// A file each, named <o|p><a|v>-<who>-<id>: o is told what the owner is told, a is an account the starter keeps, id is a hash of the address.
const all = () => folder('browsers').names();
const idIn = (name) => name.slice(36);
const whoIn = (name) => name.slice(3, 35);
const theirs = (names, to) => names.filter((n) => (to.owner ? n.startsWith('o') : whoIn(n) === to.who));
const remove = (names) => turn(() => { for (const name of names) folder('browsers').remove(name); });

/** When somebody chose what a page asks for. A page from before this was sent does not say: then it counts as it comes. */
const chosen = (b) => (Number.isSafeInteger(b.chose) && b.chose >= 0 ? b.chose : undefined);
/** Is something later than that known of this browser? What one tab sent can arrive after what was chosen in another one since. */
const late = (id, chose) => chose !== undefined && ((folder('off').read(id) || { chose: -1 }).chose >= chose || all().some((n) => idIn(n) === id && (folder('browsers').read(n) || {}).chose > chose));

function drop(id, chose) {
  if (late(id, chose)) return;
  for (const n of all()) if (idIn(n) === id) folder('browsers').remove(n);
  if (chose === undefined) return;
  folder('off').write(id, { chose });
  const old = folder('off').names().length - ALL;
  if (old > 0) for (const n of folder('off').oldest(old)) folder('off').remove(n);
}

function keep(req, me, url, keys, chose, look) {
  const id = sha(url.href);
  const row = (acct) => ({ endpoint: url.href, ...keys, acct, by: signIns(me, req), chose });
  const nameFor = (acct) => `${me.owner ? 'o' : 'p'}${acct ? 'a' : 'v'}-${me.who}-${id}`;
  const before = all().filter((n) => idIn(n) === id);
  if (before.length === 1) { // a page that was opened again: nothing to save, but once a day that it was seen
    const acct = here(me, req);
    const was = before[0] === nameFor(acct) && folder('browsers').read(before[0]);
    if (was && Date.now() - was.at < DAY && JSON.stringify({ ...was, at: 0 }) === JSON.stringify({ ...row(acct), at: 0 })) return;
  }
  if (!before.length) guard.limit(`push-new|${guard.clientKey(req)}`, 20, HOUR);
  turn(() => {
    const acct = here(me, req);
    if (late(id, chose)) throw notOn(409);
    const name = nameFor(acct);
    const others = all();
    for (const n of others) if (idIn(n) === id && n !== name) folder('browsers').remove(n); // whoever had it before has it no more
    const lists = [{ who: me.who }, ...(me.owner ? [{ owner: true }] : [])];
    // Only a press takes another browser's place. If a look did, two of them would throw each other out at each look, without end.
    if (look && lists.some((to) => theirs(others, to).filter((n) => idIn(n) !== id).length >= MINE)) throw notOn(409);
    if (others.length >= ALL && !others.some((n) => idIn(n) === id)) {
      const [last] = look ? [] : folder('browsers').oldest(1);
      const was = last && folder('browsers').read(last);
      if (!was || Date.now() - was.at < 30 * DAY) throw fail(409, 'This app cannot send notices to more devices right now.');
      folder('browsers').remove(last);
    }
    folder('browsers').write(name, { ...row(acct), at: Date.now() });
    folder('off').remove(id);
    for (const to of lists) {
      const mine = theirs(all(), to);
      if (mine.length <= MINE) continue;
      const seen = mine.filter((n) => n !== name).map((n) => ({ n, at: (folder('browsers').read(n) || { at: 0 }).at })).sort((a, b) => b.at - a.at);
      for (const { n } of seen.slice(MINE - 1)) folder('browsers').remove(n);
    }
  });
}

/** 'yes', 'gone' when the account was deleted or signed out there, 'wait' while the owner blocks it. A list that cannot be read throws. */
function standing(row) {
  if (row.acct) {
    const users = list('users');
    if (!users.some((u) => u && String(u.id) === row.acct)) return 'gone';
    if (libAuth && typeof libAuth.isBlocked === 'function' && libAuth.isBlocked(row.acct, users)) return 'wait';
  }
  // By its entry, never by its date: once an ended sign-in would have run out as well, nothing else tells the two apart.
  return (row.by || []).every((s) => entry(s)) ? 'yes' : 'gone';
}

/** The owner's sign-in lasts a week only, and the next one clears it away. */
const ranOut = (s) => { const is = s.list === 'owner-sessions' && entry(s); return Boolean(is) && is.expiresAt <= Date.now(); };
/**
 * At the start and each minute. An owner's sign-in that ran out is taken off the row while its entry is still there, so that nobody takes
 * its going for a sign-out. Accounts that are deleted take their browsers with them, also when nothing is sent.
 */
function tidy() {
  try {
    const old = () => all().filter((n) => n[0] === 'o').map((n) => [n, folder('browsers').read(n)]).filter(([, row]) => row && (row.by || []).some(ranOut));
    if (old().length) turn(() => { for (const [n, row] of old()) folder('browsers').write(n, { ...row, by: row.by.filter((s) => !ranOut(s)) }); });
    const gone = () => {
      const known = new Set(list('users').map((u) => u && sha(`u:${u.id}`)));
      return all().filter((n) => n[1] === 'a' && !known.has(whoIn(n)));
    };
    if (all().some((n) => n[1] === 'a') && gone().length) turn(() => { for (const n of gone()) folder('browsers').remove(n); });
  } catch { log('the saved browsers could not be looked through; tried again in a minute'); } // words: no, a line in the log
}
/** For an app with people of its own: this account was deleted. */
function forget(userId) {
  if (app && userId) remove(theirs(all(), { who: sha(`u:${userId}`) }));
}

/** The app's own key pair, made the first time somebody asks. Null while the agent looks and there is none. */
let pair = null;
function keys() {
  pair = pair || folder('state').read('keys');
  if (!pair && !looking()) pair = turn(() => folder('state').read('keys') || folder('state').write('keys', crypt.makeKeys()));
  return pair;
}

// ── Sending ─────────────────────────────────────────────────────────────────
const line = []; // what is still to go: { to, what } for a person, { to, what, id, tries } for one of their browsers
let busy = 0;

const plain = (value, most) => {
  const text = Array.from(String(value === undefined || value === null ? '' : value).replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim());
  return text.length > most ? `${text.slice(0, most - 1).join('').trimEnd()}\u2026` : text.join('');
};
function inside(link) {
  const at = String(link || '/');
  if (!/^\/(?![/\\])[^\s\\\u0000-\u001f]{0,500}$/.test(at)) return '/';
  try { const url = new URL(at, 'https://app.invalid'); return url.origin === 'https://app.invalid' && !url.pathname.startsWith('//') ? url.pathname + url.search + url.hash : '/'; } catch { return '/'; }
}
const noticeOf = ({ title, text, link, tag }) => ({ title: plain(title, 80), text: plain(text, 200), link: inside(link), ...(tag ? { tag: plain(tag, 100) } : {}) });

function personNamed(who) {
  if (who === 'owner') return { owner: true };
  if (who && typeof who === 'object') return who.headers ? { who: personOf(who).who } : null;
  const name = String(who === undefined || who === null ? '' : who);
  const own = /^d:([0-9a-f]{32})$/.exec(name);
  return own ? { who: own[1] } : name ? { who: sha(`u:${name}`) } : null;
}
/** A lasting name for whoever asks: their account's id, else this browser's own, else 'owner'. For send(), later. */
function who(req) {
  const me = personOf(req);
  return me.user ? String(me.user.id) : me.who === OWNER ? 'owner' : `d:${me.who}`;
}

function send(to, notice) {
  try {
    const what = noticeOf(notice || {});
    const person = app && !looking() ? personNamed(to) : null;
    if (!person || !what.title) return false;
    return enter({ to: person, what, still: typeof notice.still === 'function' ? notice.still : null });
  } catch { return false; } // somebody who is signed out, a list that cannot be read
}
function enter(job) {
  if (line.length >= WAITING) { log('too many notices at once: some were left out'); return false; } // words: no, a line in the log
  line.push(job);
  setImmediate(work); // never in here: this may be somebody's request, or a turn of the store
  return true;
}
function work() {
  while (busy < AT_ONCE && line.length) {
    const job = line.shift();
    busy += 1;
    go(job).catch(() => later(job)).finally(() => { busy -= 1; setImmediate(work); });
  }
}
function later(job, after) {
  const tries = (job.tries || 0) + 1;
  if (tries > AGAIN.length) return log('a push service did not take a notice after four tries: it was left out'); // words: no, a line in the log
  const wait = Math.max(AGAIN[tries - 1], Math.min(HOUR, (after || 0) * 1000));
  setTimeout(() => enter({ ...job, tries }), wait).unref();
}

const nameOf = (to) => (to.owner ? OWNER : to.who);
/** One more for this person, and for all, in this hour: false when that is too many. */
function count(to) {
  const hour = Math.floor(Date.now() / HOUR);
  const key = nameOf(to);
  return turn(() => {
    const was = folder('state').read('hour');
    const now = was && was.hour === hour ? was : { hour, all: 0, each: {} };
    if (now.all >= HOUR_ALL) { log('the app reached its notices for this hour: the rest is left out'); return false; } // words: no, a line in the log
    if ((now.each[key] || 0) >= HOUR_ONE) return false;
    folder('state').write('hour', { hour, all: now.all + 1, each: { ...now.each, [key]: (now.each[key] || 0) + 1 } });
    return true;
  });
}

async function go(job) {
  const mine = theirs(all(), job.to).filter((n) => !job.id || idIn(n) === job.id);
  if (!mine.length) return;
  if (!job.counted) {
    if (!count(job.to)) return;
    for (const n of mine) enter({ ...job, id: idIn(n), counted: true });
    return;
  }
  // Read again at each try: somebody else may have the browser by now, or nobody.
  const row = folder('browsers').read(mine[0]);
  if (!row) return;
  const is = standing(row);
  if (is === 'gone') turn(() => { const now = folder('browsers').read(mine[0]); if (now && standing(now) === 'gone') folder('browsers').remove(mine[0]); });
  const now = is === 'yes' && (job.still ? job.still() : true);
  if (!now) return;
  const what = typeof now === 'object' ? noticeOf(now) : job.what;
  if (!what.title) return;
  // It says whom it is for: it can lie at the push service for a day, and the browser be somebody else's when it comes out.
  const { status, after } = await post(row, { ...what, for: nameOf(job.to) });
  if (status === 404 || status === 410) remove(all().filter((n) => idIn(n) === job.id)); // that browser is no more
  else if (!status || status === 429 || status >= 500) later(job, after);
  else if (status < 200 || status > 299) log(`a push service refused a notice (${status})`); // words: no, a line in the log
}

/** Hand one to its push service. Its status, or 0 when nothing came back. A redirect is an answer like any other: it is not followed. */
function post(row, what) {
  const url = crypt.allowed(row.endpoint);
  if (!url) return Promise.resolve({ status: 410 });
  const home = /^https:\/\/[^/\s]+/.exec(process.env.VIBEKIT_APP_URL || '');
  const body = crypt.lock(JSON.stringify(what), row);
  const headers = {
    Authorization: crypt.vapid(url, keys(), home ? home[0] : 'https://vibekit.bot'),
    'Content-Type': 'application/octet-stream', 'Content-Encoding': 'aes128gcm', 'Content-Length': body.length,
    TTL: String(DAY / 1000), Urgency: 'normal',
    ...(what.tag ? { Topic: sha(what.tag) } : {}),
  };
  return new Promise((resolve) => {
    let timer = 0;
    const done = (answer) => { clearTimeout(timer); resolve(answer); };
    const req = https.request(url, { method: 'POST', headers, agent: false }, (res) => {
      done({ status: res.statusCode, after: Number(res.headers['retry-after']) || 0 });
      res.on('error', () => {});
      res.destroy(); // its body says nothing we need
    });
    req.on('error', () => done({ status: 0 }));
    timer = setTimeout(() => { done({ status: 0 }); req.destroy(); }, PATIENCE);
    req.end(body);
  });
}

// ── The worker and the routes ───────────────────────────────────────────────
/** The site's one worker: ours, behind whichever would be there without this switch. Read once, at the start. */
function workerText() {
  const text = (...at) => { try { return fs.readFileSync(path.join(__dirname, ...at), 'utf8'); } catch (err) { if (err.code === 'ENOENT') return ''; throw err; } };
  const on = loader.flagsOn(loader.readFlagsFile(path.join(__dirname, '..', 'flags.json')) || Buffer.from('{}')) || [];
  const both = on.includes('offline');
  if (both && on.indexOf('offline') > on.indexOf('push')) console.error('[features] push: "push" must stand after "offline" in features/flags.json. As it is now, no notice is shown.');
  const base = both ? text('..', 'offline', 'worker.js') : text('..', '..', 'public', 'sw.js');
  return Buffer.from(base ? `${base}\n${text('worker.js')}` : text('worker.js'));
}

let timer = null;
function routes(ctx) {
  app = ctx;
  if (!timer) { tidy(); timer = setInterval(tidy, MINUTE); timer.unref(); }
  const { json } = ctx;
  const worker = workerText();
  const post_ = (what, most, ms, handler) => guard.answer(json, async (req, res) => {
    guard.limit(`push-${what}|${guard.clientKey(req)}`, most, ms);
    const b = await guard.readSmall(req, 2048);
    const url = crypt.allowed(b.endpoint);
    if (!url) throw fail(400, 'Notices do not work in this browser.');
    let more;
    try { more = handler(req, url, b); } catch (err) {
      if (err.status) throw err;
      console.error(`POST /api/push/${what} failed:`, err.message); // as the starter logs it: its own answer, "Server error", has no other language
      throw fail(500, 'That did not work. Try again in a moment.');
    }
    json(res, { ok: true, ...more }, 200, guard.PRIVATE);
  });
  return {
    'GET /sw.js': (req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Content-Length': worker.length, 'Cache-Control': 'no-store' });
      res.end(worker);
    },
    'GET /api/push/key': guard.answer(json, (req, res) => {
      guard.limit(`push-key|${guard.clientKey(req)}`, 120, MINUTE);
      const me = personOf(req);
      const own = keys();
      json(res, { key: own ? own.public : null, for: me.owner ? [me.who, OWNER] : [me.who], device: me.device }, 200, guard.PRIVATE);
    }),
    'POST /api/push/on': post_('on', 60, MINUTE, (req, url, b) => {
      const its = crypt.browserKeys(b.keys);
      if (!its) throw fail(400, 'Notices do not work in this browser.');
      keep(req, personOf(req), url, its, chosen(b), b.look === true);
    }),
    // Whoever knows the address is that browser: it is asked for after a sign-out too, when nobody is signed in any more.
    'POST /api/push/off': post_('off', 60, MINUTE, (req, url, b) => turn(() => drop(sha(url.href), chosen(b)))),
    'POST /api/push/here': post_('here', 600, MINUTE, (req, url) => {
      const id = sha(url.href);
      const n = all().find((one) => idIn(one) === id);
      const row = n && folder('browsers').read(n);
      if (!row || standing(row) !== 'yes') throw notOn(404);
    }),
    'POST /api/push/test': post_('test', 5, 10 * MINUTE, (req, url, b) => {
      const to = { who: personOf(req).who };
      const id = sha(url.href);
      if (!theirs(all(), to).some((n) => idIn(n) === id)) throw notOn(409);
      enter({ to, id, what: noticeOf({ title: b.title || guard.t(req, 'It works'), text: b.text || guard.t(req, 'Notices come to this device.') }) });
    }),
  };
}

module.exports = { routes, send, who, forget };
