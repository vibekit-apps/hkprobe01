// levels, the server side: points, levels and badges for what people do in the app.
// The whole manual: the top of client.js. What earns what: rules.js.
//
//   const levels = require('./features/levels/server');       // from lib/: '../features/levels/server'
//   levels.give(req, 'lesson-done', lesson.id)   -> { added, why, points, level, up, badges: [{ id, name }] }
//   levels.of(req)                               -> { points, level, name, from, next, left, days } or null
//   levels.forget(user.id)                       their account was deleted: everything here goes too
//
// The first argument is the request (the person asking) or a person's id (a parent approves a
// child's chore: give(child.id, ...)). give() never throws and never holds up the app's own work:
// when nothing is added, `why` is 'again', 'limit', 'nobody' (not signed in), 'rule' or 'off'.
//
//   GET  /api/levels/mine                    -> { on, me, badges, ways, board }
//   POST /api/levels/me      { seen, zone }  -> { first }       the new level was shown; the person's time zone
//   POST /api/levels/board   { on, name }    -> { ok }          onto the board under this name, or off it
//   POST /api/levels/remove  { id }          -> { ok }          the owner takes a name off the board for good
//
// No route takes points. Points and levels never go down and a badge stays earned, also when a
// rule changes or goes. A day is the person's own; changing the time zone never opens a day twice.
//
// Saved in lib/data/levels/: people/<hash of the person's id>.json, one each, and board.json,
// the names of those who chose to be on the board.
'use strict';

const crypto = require('crypto');
const guard = require('./guard');

const MAX_PEOPLE = 20000;  // past it, someone new earns nothing (and the log says so)
const MAX_ONCE = 30000;    // acts with an id remembered for one person, so one sent again gives nothing; past it a new one gives nothing either
const MARK = 8;            // letters of an act's mark: 48 bits
const MAX_LEVEL = 100;
const MAX_POINTS = 1e12;
const BOARD_ROWS = 20;     // and the person's own row, wherever it is
const MAX_NAME = 30;
const MAX_BODY = 1024;
const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const FILE = /^[0-9a-f]{32}$/;

let libAuth = null; // the starter's own accounts, if it still has them
try {
  libAuth = require('../../lib/auth');
} catch (err) {
  if (!err || err.code !== 'MODULE_NOT_FOUND') console.error('[features] levels: lib/auth.js did not load:', err && err.message);
}

let ctx = null;      // set by routes(): without it the feature is off
let people = null;
let files = null;
let person = null;   // the app's own way to know who is asking, from rules.js
let boardOn = false;
let names = [];
let needs = [];      // needs[level] = the points it takes
const rules = new Map();
const badges = new Map();
const said = new Set();
const once = (key, ...words) => { if (!said.has(key)) { said.add(key); console.error('[features] levels:', ...words); } };

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const count = (n) => Number.isInteger(n) && n > 0;
const setup = {
  rule(id, r) {
    if (!ID.test(String(id)) || !r || !(r.points === 0 || count(r.points)) || r.points > 1e6) throw new Error(`rule "${id}": a name in small letters, digits and "-", and "points" as a whole number`);
    if (r.perDay !== undefined && !count(r.perDay)) throw new Error(`rule "${id}": "perDay" is how many times a day it counts`);
    rules.set(id, { points: r.points, perDay: r.perDay || 0, label: text(r.label, 120) });
  },
  badge(id, b) {
    if (!ID.test(String(id)) || !b || !text(b.name, 60)) throw new Error(`badge "${id}": an id in small letters, digits and "-", and a "name"`);
    if (typeof b.when !== 'function' && !(b.act && count(b.times))) throw new Error(`badge "${id}": "when" is a function, or "act" and "times" say what to do how often`);
    badges.set(id, { id, name: text(b.name, 60), how: text(b.how, 160), icon: text(b.icon, 12) || 'star', act: b.act, times: b.when ? 0 : b.times, when: b.when || ((c) => c[b.act] >= b.times) });
  },
  names(list) { names = list.map((n) => text(n, 40)); },
  curve(at) {
    const list = [0, 0];
    for (let n = 2; n <= MAX_LEVEL; n += 1) {
      const p = Math.round(at(n));
      if (!(p > list[n - 1])) throw new Error(`curve: level ${n} takes more points than level ${n - 1}`);
      list.push(p);
    }
    needs = list;
  },
  board(on) { boardOn = on === true; },
  person(fn) { person = fn; },
};
setup.curve((level) => 50 * level * (level - 1)); // 100 points for level 2, then 300, 600, 1000

/** Who that is: a person's id, or null when nobody is signed in. */
function personId(who) {
  if (!who || typeof who !== 'object') return who ? String(who) : null;
  if (person) {
    try { return String(person(who) || '') || null; } catch (err) { once('person', 'levels.person failed, so nobody is known:', err && err.message); return null; }
  }
  const find = typeof ctx.userFor === 'function' ? ctx.userFor : libAuth && libAuth.userFor;
  const user = find ? find(who) : null;
  return user && user.id ? String(user.id) : null;
}
const sha = (s) => crypto.createHash('sha256').update(s);
const fileOf = (id) => sha(id).digest('hex').slice(0, 32);
const whole = (n) => (Number.isSafeInteger(n) && n > 0 ? n : 0);
const plain = (o) => Object.assign(Object.create(null), o && typeof o === 'object' && !Array.isArray(o) ? o : null);
const zoneOf = (zone) => { try { return zone && typeof zone === 'string' && zone.length < 60 && new Intl.DateTimeFormat('en', { timeZone: zone }) ? zone : ''; } catch { return ''; } };
const dayIn = (zone) => new Date(Date.now()).toLocaleDateString('sv-SE', { timeZone: zone || 'UTC' }); // 2026-12-23
const levelAt = (points) => { let n = 1; while (n < MAX_LEVEL && needs[n + 1] <= points) n += 1; return n; };

/** What is saved for a person (or nothing yet), every field made safe. */
function recordOf(saved) {
  const r = plain(saved);
  const points = Math.min(whole(r.points), MAX_POINTS);
  return {
    points, level: Math.max(Math.min(whole(r.level), MAX_LEVEL), levelAt(points)), seen: whole(r.seen) || 1,
    days: whole(r.days), day: text(r.day, 10), zone: zoneOf(r.zone), today: plain(r.today), counts: plain(r.counts),
    badges: plain(r.badges), listed: r.listed === true, once: typeof r.once === 'string' ? r.once : ' ',
  };
}
const view = (r) => {
  const next = r.level < MAX_LEVEL ? needs[r.level + 1] : null;
  return { points: r.points, level: r.level, name: names[Math.min(r.level, names.length) - 1] || '', from: needs[r.level], next, left: next ? Math.max(0, next - r.points) : 0, days: r.days };
};

/** The badges this person has: those saved, and those whose test says so now. */
function earned(r) {
  const counts = Object.fromEntries([...rules.keys()].map((id) => [id, 0]));
  Object.assign(counts, r.counts);
  return [...badges.values()].filter((b) => {
    if (r.badges[b.id]) return true;
    try {
      const yes = b.when({ ...counts }, { points: r.points, level: r.level, days: r.days });
      if (yes && typeof yes.then === 'function') throw new Error('"when" cannot be async');
      return Boolean(yes);
    } catch (err) {
      once(`badge ${b.id}`, `the test of badge "${b.id}" failed, so nobody new earns it:`, err && err.message);
      return false;
    }
  });
}

/** Read one person, let `edit(record)` change it, save. `edit` gives back false when nothing changed. Inside the turn, so two at once cannot both count. */
function change(id, edit) {
  return ctx.store.oneAtATime(() => {
    const file = fileOf(id);
    const saved = people.read(file);
    const r = recordOf(saved);
    if (edit(r, file) === false) return r;
    if (!saved && people.names().length >= MAX_PEOPLE) throw guard.fail(409, 'There is no room for another person');
    people.write(file, r);
    return r;
  });
}
const boardNow = () => plain(files.read('board'));

function give(who, act, key) {
  const none = (why, r) => ({ added: 0, why, ...view(r || recordOf(null)), up: false, badges: [] });
  if (!ctx) return none('off');
  try {
    const rule = rules.get(act);
    if (!rule) once(`rule ${act}`, `rules.js has no rule "${act}", so it gives nothing`);
    if (!rule) return none('rule');
    const mark = key === undefined || key === null || key === '' ? '' : sha(`${act}\n${key}`).digest('base64url').slice(0, MARK);
    if (!mark && !rule.perDay) {
      once(`key ${act}`, `give(..., "${act}") needs the act's own id as its last argument, or "perDay" in its rule`);
      return none('rule');
    }
    const id = personId(who);
    if (!id) return none('nobody');
    if (ctx.store.isReadOnly()) return none('off', recordOf(people.read(fileOf(id)))); // a look saves nothing
    let result = null;
    change(id, (r, file) => {
      if (mark && r.once.includes(` ${mark} `)) { result = none('again', r); return false; }
      const day = dayIn(r.zone);
      if (day > r.day) Object.assign(r, { day, today: plain(null) }); // a day never comes back
      const done = r.today[act] || 0;
      if (mark && r.once.length > MAX_ONCE * (MARK + 1)) { once('acts', `someone has ${MAX_ONCE} acts with an id: a new one gives them nothing`); result = none('limit', r); return false; }
      // Remembered also when the day is full: the same act does not count tomorrow either.
      if (mark) r.once = `${r.once}${mark} `;
      if (rule.perDay && done >= rule.perDay) { result = none('limit', r); return Boolean(mark); }
      if (!Object.keys(r.today).length) r.days += 1;
      const before = r.level;
      const points = Math.min(r.points + rule.points, MAX_POINTS);
      const added = points - r.points;
      r.today[act] = done + 1;
      r.counts[act] = whole(r.counts[act]) + 1;
      Object.assign(r, { points, level: Math.max(before, levelAt(points)) });
      const fresh = earned(r).filter((b) => !r.badges[b.id]);
      for (const b of fresh) r.badges[b.id] = new Date(Date.now()).toISOString();
      if (r.listed) {
        const board = boardNow();
        if (board[file] && board[file].name) files.write('board', Object.assign(board, { [file]: { ...board[file], points, level: r.level, at: Date.now() } }));
      }
      result = { added, why: '', ...view(r), up: r.level > before, badges: fresh.map((b) => ({ id: b.id, name: b.name })) };
      return true;
    });
    return result;
  } catch (err) {
    console.error('[features] levels: nothing was counted:', err && err.message);
    return none('off');
  }
}
const of = (who) => { const id = ctx && personId(who); return id ? view(recordOf(people.read(fileOf(id)))) : null; };
function forget(who) {
  const id = ctx && personId(who);
  if (id) ctx.store.oneAtATime(() => {
    const { [fileOf(id)]: row, ...rest } = boardNow();
    if (row) files.write('board', rest);
    people.remove(fileOf(id));
  });
}

/** (row) => may others see it? Not once the account is deleted, nor while the app's owner blocks it. A list that cannot be read now throws. */
function shown() {
  if (person || typeof ctx.userFor === 'function' || !libAuth) return () => true; // the app's own people: it calls forget()
  let users = null;
  let ids = null;
  return (row) => {
    users = users || ctx.store.read('users', [], { strict: true });
    ids = ids || new Set(users.map((u) => String(u.id)));
    return ids.has(row.who) && !(typeof libAuth.isBlocked === 'function' && libAuth.isBlocked(row.who, users));
  };
}

/** The board as this person, or the owner, sees it. Nobody is on it who did not choose to be. */
function boardFor(id, owner) {
  if (!boardOn || (!id && !owner)) return null;
  const all = boardNow();
  const mine = id ? fileOf(id) : '';
  const may = shown();
  const rows = Object.entries(all).filter(([, p]) => p && p.name && may(p)).sort(([, a], [, b]) => b.points - a.points || a.at - b.at);
  const people20 = rows.map(([file, p], i) => ({ file, i, ...p })).filter((p) => p.i < BOARD_ROWS || p.file === mine)
    .map(({ file, name, points, level }) => ({ place: rows.findIndex(([, p]) => p.points === points) + 1, name, points, level, me: file === mine, ...(owner ? { id: file } : {}) }));
  const own = all[mine] || {};
  return { people: people20, name: own.name || '', gone: own.gone === true, canJoin: Boolean(id) };
}

function routes(given) {
  ctx = given;
  const { json, ownerOnly } = ctx;
  people = guard.records(ctx.store, 'levels', 'people');
  files = guard.records(ctx.store, 'levels');
  // Here and not at the top: rules.js may load the app's own files, which may load this one.
  try {
    require('./rules')(setup);
  } catch (err) {
    console.error('[features] levels: rules.js has a mistake:', err && err.message); // never the whole app
  }
  const post = (handler) => guard.answer(json, async (req, res) => {
    guard.limit(`levels|${guard.clientKey(req)}`, 60, 60 * 1000);
    if (req.headers.cookie && ctx.owner && !ctx.owner.sameOrigin(req)) throw guard.fail(403, 'Not from this app'); // a cookie comes along from any page, a token does not
    const body = await guard.readSmall(req, MAX_BODY);
    json(res, ctx.store.oneAtATime(() => { // who it is is asked in here: they may have been blocked while the body came in
      const id = personId(req);
      if (!id) throw guard.fail(401, 'Sign in first');
      return handler(body, id);
    }), 200, guard.PRIVATE);
  });
  return {
    'GET /api/levels/mine': guard.answer(json, (req, res) => {
      const id = personId(req);
      const r = recordOf(id ? people.read(fileOf(id)) : null);
      const has = new Set(earned(r).map((b) => b.id));
      json(res, {
        on: rules.size + badges.size > 0,
        me: id ? { ...view(r), seen: r.seen, zone: r.zone } : null,
        badges: [...badges.values()].map(({ id: name, times, act, ...b }) => ({
          id: name, name: b.name, how: b.how, icon: b.icon, earned: has.has(name), at: r.badges[name] || null,
          ...(times ? { now: Math.min(whole(r.counts[act]), times), of: times } : {}),
        })),
        ways: [...rules.values()].filter((x) => x.label && x.points),
        board: boardFor(id, Boolean(ctx.owner && ctx.owner.isOwner(req))),
      }, 200, guard.PRIVATE);
    }),

    'POST /api/levels/me': post((body, id) => {
      const zone = zoneOf(body.zone);
      let first = false;
      change(id, (r) => {
        const seen = Math.min(whole(body.seen), r.level);
        first = seen > r.seen;
        if (!first && (!zone || zone === r.zone)) return false;
        return Object.assign(r, { seen: Math.max(seen, r.seen), zone: zone || r.zone });
      });
      return { first }; // of two open pages, one shows the moment
    }),

    'POST /api/levels/board': post((body, id) => {
      if (!boardOn) throw guard.fail(404, 'This app has no board');
      const name = String(body.name || '').normalize('NFC').replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069\s]+/gu, ' ').trim();
      if (body.on === true && (!/[\p{L}\p{N}]/u.test(name) || [...name].length > MAX_NAME)) throw guard.fail(400, `Choose a name, up to ${MAX_NAME} characters`);
      change(id, (r, file) => {
        const { [file]: row, ...board } = boardNow();
        if (row && row.gone) throw guard.fail(403, 'The owner took this name off the board');
        if (body.on === true) board[file] = { who: id, name, points: r.points, level: r.level, at: Date.now() };
        files.write('board', board);
        r.listed = body.on === true;
      });
      return { ok: true };
    }),

    'POST /api/levels/remove': ownerOnly(guard.answer(json, async (req, res) => {
      const { id } = await guard.readSmall(req, MAX_BODY);
      ctx.store.oneAtATime(() => {
        const board = boardNow();
        if (!FILE.test(String(id)) || !board[id]) throw guard.fail(404, 'Not on the board');
        files.write('board', Object.assign(board, { [id]: { gone: true } }));
      });
      json(res, { ok: true }, 200, guard.PRIVATE);
    })),
  };
}

module.exports = { routes, give, of, forget };
