// goals: a target, progress toward it and days in a row, kept for each person.
// The page side and how to use it: ./client.js. Starting goals and settings: ./setup.js.
//
// From the app's own server code ("a finished workout adds 1"), after the flag is on:
//
//   await require('./features/goals/server').add(user.id, 'workouts', 1, `workout-${workout.id}`);
//
// The first argument is the signed-in person's id, or the request itself (also right for a
// visitor with no account). The last is that action's own id: sending it again adds nothing.
// It uses the time zone the person's page last sent; pass { timeZone } when the app knows better.
//
//   GET  /api/goals/list                     -> { me, today, weekStart, max, goals }
//   POST /api/goals/save    { id, title, unit, target, per, days, by, op, rev }   no rev = new
//   POST /api/goals/remove  { id, rev, total }   the goal's own, as the person saw them
//   POST /api/goals/add     { id, amount, op, day, at, offset }   or   { id, undo: op }
// A write may carry `list`, the `me` it was made for: for another list it is a 401.
//
// A goal: { id, title, unit, target, per: 'day' | 'week' | 'once', days, by }. `days` are the
// weekdays a daily goal is for (0 Sunday .. 6 Saturday, [] = all), `by` a once goal's date.
// Once its target is changed it also keeps `targets`, [day number it began, target], so a day or
// week with nothing logged yet is judged by the target it had then, not by today's.
//
// A day is the person's own date when it was tapped (the tap says which, so one sent late or from
// another zone keeps it); a logged day never moves, whatever the clocks do. Flying west shows a date
// twice and it is one day. Flying east can jump a date: after the clock jumps 6 hours or more, one
// empty date does not end a run.
//
// Progress is a list of additions [id, amount, day, time made]; a minus is kept as asked, and totals
// come from replaying them in the order made (replay, below). Two days past LATE_DAYS they become day totals.
//
// Saved one file per person, lib/data/goals/{accounts,devices}/<hash>.json. Who that is: as
// favorites (the signed-in account, else the device key the page sends).
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const guard = require('./guard');
const setup = require('./setup');

const MAX_GOALS = 30;      // goals one person keeps
const MAX_TITLE = 60;
const MAX_UNIT = 20;
const MAX_NUMBER = 1e6;    // the largest target or single amount
const MAX_DAYS = 400;      // daily totals kept for a goal; older ones are folded into its runs
const LATE_DAYS = 60;      // a tap dated further back than this is refused; older additions become day totals
const MAX_ADDS = 5000;     // additions of the last LATE_DAYS a goal keeps one by one
const MAX_OPS = 1000;      // action ids a person's list remembers, so one sent again adds nothing
const MAX_DEVICES = 5000;  // lists of visitors with no account. An account's list is never dropped
const STALE = 180 * 864e5; // at that limit, only a list with no visit for this long makes room
const MAX_BODY = 2048;
const JUMP = 360;          // minutes the clock jumped forward that excuse one empty date
const WEEK_START = setup.weekStartsOn === 0 ? 0 : 1;
const PER = ['day', 'week', 'once'];
const ID = /^[A-Za-z0-9_-]{1,40}$/;
const OP = /^[A-Za-z0-9_.:-]{1,80}$/;
const DEVICE_KEY = /^[A-Za-z0-9_-]{16,64}$/;

let libAuth = null;
try {
  libAuth = require('../../lib/auth');
} catch (err) {
  if (!err || err.code !== 'MODULE_NOT_FOUND') console.error('[features] goals: lib/auth.js did not load, goals go by device key:', err && err.message);
}

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 32);
const cents = (n) => Math.round(n * 100) / 100;
const dayNum = (key) => Date.parse(`${key}T00:00:00Z`) / 864e5;
const dayKey = (n) => new Date(n * 864e5).toISOString().slice(0, 10);
const weekday = (n) => (n + 4) % 7; // day 0, 1970-01-01, was a Thursday
const periodOf = (g, n) => (g.per === 'week' ? Math.floor((n + 4 - WEEK_START) / 7) : g.per === 'once' ? 0 : n);
const conflict = (message, goal) => Object.assign(guard.fail(409, message), { goal });

// replay: begin (client.js and server.js hold these lines alike; a test compares them)
const byTap = (a, b) => a[3] - b[3] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
/**
 * Each day's total: what `days` and `past` already hold, then `adds` [id, amount, day, time] in the
 * order tapped. A minus takes from the latest days of its own day, week or goal, and stops at nothing.
 */
const replay = (days, past, adds, period, once) => {
  for (const [, amount, day] of [...adds].sort(byTap)) {
    if (amount > 0) { days[day] = cents((days[day] || 0) + amount); continue; }
    let left = -amount;
    for (const key of Object.keys(days).sort().reverse()) {
      if (period(key) !== period(day)) continue;
      const take = Math.min(left, days[key]);
      days[key] = cents(days[key] - take);
      left = cents(left - take);
    }
    if (once) past = cents(Math.max(0, past - left));
  }
  return { days, past };
};
// replay: end

const clocks = new Map(); // zone -> its formatter
/** The zone, when this server knows it, else ''. */
function zoneOf(zone) {
  if (typeof zone !== 'string' || !zone || zone.length > 60) return '';
  if (!clocks.has(zone)) {
    let format;
    try { format = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch { return ''; }
    if (clocks.size > 200) clocks.clear();
    clocks.set(zone, format);
  }
  return zone;
}
/** What a clock in that zone showed at `ms`: the date, and minutes ahead of UTC. */
function clockIn(zone, ms) {
  const p = {};
  for (const part of clocks.get(zoneOf(zone) || zoneOf('UTC')).formatToParts(ms)) p[part.type] = Number(part.value);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  return { day: dayKey(Math.floor(wall / 864e5)), offset: Math.round((wall - Math.floor(ms / 60000) * 60000) / 60000) };
}

const line = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim() : null);
const amountOf = (v) => (typeof v === 'number' && Math.abs(v) <= MAX_NUMBER ? cents(v) : 0);
const realDay = (v) => typeof v === 'string' && /^2\d{3}-\d\d-\d\d$/.test(v) && Number.isFinite(dayNum(v)) && dayKey(dayNum(v)) === v;

/** A goal's own fields, checked; throws a 400 saying what is wrong. */
function fieldsOf(body) {
  const title = line(body.title);
  const unit = line(body.unit === undefined ? '' : body.unit);
  const target = amountOf(body.target);
  if (!title || title.length > MAX_TITLE) throw guard.fail(400, `Give the goal a name, up to ${MAX_TITLE} characters`);
  if (unit === null || unit.length > MAX_UNIT) throw guard.fail(400, `The unit can be up to ${MAX_UNIT} characters`);
  if (!(target > 0)) throw guard.fail(400, 'The target is a number above 0, up to a million');
  if (!PER.includes(body.per)) throw guard.fail(400, 'Choose how often');
  let days = [];
  if (body.per === 'day' && body.days !== undefined && body.days !== null) {
    if (!Array.isArray(body.days) || body.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) throw guard.fail(400, 'Choose days of the week');
    days = [...new Set(body.days)].sort();
    if (days.length === 7) days = [];
  }
  if (body.per === 'once' && !realDay(body.by)) throw guard.fail(400, 'Choose the date');
  return { title, unit, target, per: body.per, days, by: body.per === 'once' ? body.by : '' };
}
const sameFields = (g, fields) => Object.keys(fields).every((k) => String(g[k]) === String(fields[k]));
const newGoal = (id, fields, rev) => ({ ...fields, id, rev, op: '', was: [], log: {}, adds: [], past: null, said: [] });

// The app's starting goals. A wrong one is logged and left out, so a slip never stops the app.
const STARTING = [];
for (const s of Array.isArray(setup.goals) ? setup.goals : []) {
  try {
    if (!s || !ID.test(String(s.id)) || STARTING.some((g) => g.id === s.id)) throw new Error('it needs an id of its own');
    STARTING.push({ id: s.id, ...fieldsOf(s) });
  } catch (err) {
    console.error(`[features] goals: a starting goal in setup.js was left out (${err.message})`);
  }
}

// ---- totals ----
/** Each day's total: what was folded into it (g.log), then `adds` replayed. */
function totals(g, adds = g.adds) {
  const days = {};
  for (const [key, e] of Object.entries(g.log)) days[key] = e[0];
  return replay(days, (g.past && g.past.total) || 0, adds, (key) => periodOf(g, dayNum(key)), g.per === 'once');
}
/** What the period `p` is judged by: the target its logged days keep, else the last that had begun
 * by then, else the oldest known. */
function targetOf(g, p) {
  const logged = Object.keys(g.log).find((key) => periodOf(g, dayNum(key)) === p);
  if (logged) return g.log[logged][1];
  const had = g.targets || [];
  return ([...had].reverse().find((t) => periodOf(g, t[0]) <= p) || had[0] || [0, g.target])[1];
}
const totalOf = ({ days, past }) => cents(Object.values(days).reduce((sum, n) => sum + n, past));
/** Progress in the period `p` (a once goal counts everything). */
const sumIn = (g, t, p) => (g.per === 'once' ? totalOf(t)
  : cents(Object.keys(t.days).reduce((sum, key) => (periodOf(g, dayNum(key)) === p ? sum + t.days[key] : sum), 0)));

// ---- runs ----
/** The days (weeks, or the whole of a once goal) with progress: number -> { sum, target, offset }. */
function periods(g, { days } = totals(g)) {
  const map = new Map();
  for (const key of Object.keys(days).sort()) {
    if (!days[key]) continue;
    const [, target, offset] = g.log[key];
    const p = periodOf(g, dayNum(key));
    map.set(p, { sum: cents(days[key] + (map.has(p) ? map.get(p).sum : 0)), target, offset });
  }
  return map;
}
/** Was day `n` a day off, by the days chosen at that time (g.was holds earlier choices)? */
function dayOff(g, n) {
  const days = (g.was.find((w) => n < w[0]) || [0, g.days])[1];
  return days.length > 0 && !days.includes(weekday(n));
}
/** Walk up to `to`: the run and the best run. `open` (today, this week) cannot end a run yet. */
function runs(g, map, to, open, offset) {
  const s = { upTo: null, run: 0, best: 0, forgiven: -1e9, total: 0, offset: null, ...g.past };
  const logged = [...map.keys()];
  let next = 0;
  let excused = false;
  for (let p = s.upTo !== null ? s.upTo + 1 : logged.length ? logged[0] : open; p <= to; p += 1) {
    while (next < logged.length && logged[next] <= p) next += 1;
    const e = map.get(p);
    if (e) { s.offset = e.offset; excused = false; }
    if (e && e.sum >= e.target) { s.run += 1; s.best = Math.max(s.best, s.run); continue; }
    if (p >= open || !s.run) continue;
    if (g.per === 'day') {
      if (dayOff(g, p)) continue;
      const after = next < logged.length ? map.get(logged[next]).offset : offset;
      if (!excused && s.offset !== null && after - s.offset >= JUMP) { excused = true; continue; }
      if (setup.forgive === true && p - s.forgiven >= 7) { s.forgiven = p; continue; }
    }
    s.run = 0;
  }
  return s;
}
/** Old additions become their day's total, from the first tapped up to the first that is not old yet,
 * so replay keeps its order. Past MAX_DAYS of totals the oldest are folded into the runs. */
function fold(g, today) {
  const late = dayKey(today - LATE_DAYS - 2); // 2 more: a tap can still come from before one dated earlier elsewhere
  const stop = g.adds.findIndex((a) => a[2] >= late);
  const old = g.adds.slice(0, stop < 0 ? g.adds.length : stop);
  if (old.length) {
    const t = totals(g, old);
    for (const [key, e] of Object.entries(g.log)) e[0] = t.days[key] || 0;
    if (g.past) g.past.total = t.past;
    g.adds = g.adds.slice(old.length);
  }
  const keys = Object.keys(g.log).sort();
  if (keys.length <= MAX_DAYS) return;
  const cut = periodOf(g, dayNum(keys[keys.length - MAX_DAYS - 1]));
  const past = g.per === 'once' ? { total: 0, ...g.past } : { ...runs(g, periods(g), cut, cut + 1, 0), upTo: cut };
  for (const key of g.per === 'once' ? keys.slice(0, -MAX_DAYS) : keys.filter((k) => periodOf(g, dayNum(k)) <= cut)) {
    past.total = cents((past.total || 0) + g.log[key][0]);
    delete g.log[key];
  }
  g.past = past;
}

/** A goal as the page gets it, seen at `now` (clockIn). */
function view(g, now) {
  const today = dayNum(now.day);
  const t = totals(g);
  const map = periods(g, t);
  const open = periodOf(g, today);
  const value = sumIn(g, t, open);
  const s = g.per === 'once' ? { run: 0, best: 0 } : runs(g, map, Math.max(open, ...map.keys()), open, now.offset);
  const week = [];
  for (let n = today - 6; n <= today; n += 1) {
    const amount = t.days[dayKey(n)] || 0;
    week.push({ day: dayKey(n), amount, met: g.per === 'day' && amount > 0 && amount >= g.log[dayKey(n)][1], off: g.per === 'day' && dayOff(g, n), target: targetOf(g, periodOf(g, n)) });
  }
  // What Undo takes back: the latest made of those counted in the number on the card.
  const last = [...g.adds].reverse().find((a) => periodOf(g, dayNum(a[2])) === open);
  // What the page replays with its own waiting taps: two weeks of a day or week goal, all of a once goal.
  const near = (day) => g.per === 'once' || dayNum(day) >= today - 13;
  const tally = {
    days: Object.fromEntries(Object.entries(g.log).filter(([day, e]) => e[0] && near(day)).map(([day, e]) => [day, e[0]])),
    past: (g.past && g.past.total) || 0,
    adds: g.adds.filter((a) => near(a[2])),
  };
  return {
    id: g.id, title: g.title, unit: g.unit, target: g.target, per: g.per, days: g.days, by: g.by, rev: g.rev,
    value, total: totalOf(t), met: value >= targetOf(g, open), run: s.run, best: s.best, week,
    last: last ? { op: last[0], amount: last[1], day: last[2] } : null,
    tally,
    left: g.per === 'once' ? dayNum(g.by) - today : null,
  };
}

// ---- one person's file ----
function personFile(ctx, userId, device) {
  const folder = userId ? 'accounts' : 'devices';
  const name = sha(String(userId || device));
  const file = path.join(guard.DATA_DIR, 'goals', folder, `${name}.json`);
  return { lists: guard.records(ctx.store, 'goals', folder), name, file, device: !userId, me: folder[0] + name.slice(0, 16) };
}
/** Whose file a request is about, or null when it names nobody. */
function who(ctx, req) {
  const user = typeof ctx.userFor === 'function' ? ctx.userFor(req) : libAuth && libAuth.userFor ? libAuth.userFor(req) : null;
  if (user && user.id) return personFile(ctx, user.id);
  const device = String(req.headers['x-vk-device'] || '');
  return DEVICE_KEY.test(device) ? personFile(ctx, '', device) : null;
}

// A saved file is checked field by field before anything is shown or written over it.
const num = Number.isFinite;
const text = (v) => typeof v === 'string';
const isObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const every = (v, ok) => Array.isArray(v) && v.every(ok);
const row = (v, ...checks) => Array.isArray(v) && v.length === checks.length && checks.every((ok, i) => ok(v[i]));
const isDays = (v) => every(v, (d) => Number.isInteger(d) && d >= 0 && d <= 6);
const positive = (v) => num(v) && v > 0;
function isGoal(g) {
  return isObject(g) && [g.id, g.title, g.unit, g.rev, g.op, g.by].every(text) && positive(g.target) && PER.includes(g.per)
    && (g.per !== 'once' || realDay(g.by)) && isDays(g.days) && every(g.was, (w) => row(w, num, isDays))
    && (g.targets === undefined || every(g.targets, (t) => row(t, num, positive)))
    && isObject(g.log) && Object.entries(g.log).every(([day, e]) => realDay(day) && row(e, (n) => num(n) && n >= 0, positive, num))
    && every(g.adds, (a) => row(a, text, num, (day) => realDay(day) && Object.hasOwn(g.log, day), num))
    && every(g.said, (s) => row(s, num, text))
    && (g.past === null || (isObject(g.past) && num(g.past.total) && (g.past.offset === undefined || g.past.offset === null || num(g.past.offset))
      && (g.per === 'once' || [g.past.upTo, g.past.run, g.past.best, g.past.forgiven].every(num))));
}
const isList = (d) => isObject(d) && text(d.zone) && every(d.goals, isGoal) && every(d.gone, text) && every(d.ops, (o) => row(o, text, text, num));
/** This person's goals. A file that is not whole is refused and left exactly as it is. */
function load(mine) {
  let data = mine.lists.read(mine.name);
  const isNew = data === null && !fs.existsSync(mine.file);
  if (isNew) data = { zone: '', goals: [], gone: [], ops: [] };
  if (!isList(data)) {
    console.error(`[features] goals: ${mine.name}.json is not whole (left in place)`);
    throw guard.fail(503, 'Your goals cannot be read right now. Nothing was changed.');
  }
  for (const s of STARTING) {
    if (data.goals.length < MAX_GOALS && !data.gone.includes(s.id) && !data.goals.some((g) => g.id === s.id)) data.goals.push(newGoal(s.id, s, 'start'));
  }
  return { data, isNew };
}
/** At the limit, the one long-unvisited list that gives up its place to a new one, or a plain no. */
function roomFor(mine) {
  if (mine.lists.names().length < MAX_DEVICES) return '';
  const [old] = mine.lists.oldest(1);
  if (old && Date.now() - fs.statSync(path.join(path.dirname(mine.file), `${old}.json`)).mtimeMs > STALE) return old;
  throw guard.fail(409, 'There is no room for another visitor’s goals right now.');
}
/** Read, change and save one person's file, with no other save in between. `req`: who asks for it, when a request does. */
function change(ctx, mine, zone, fn, req) {
  return ctx.store.oneAtATime(() => {
    // Asked again in the turn itself: signed out or deleted just before, in the other copy of the app too, nothing is saved.
    const now = req ? who(ctx, req) : mine;
    if (!now || now.file !== mine.file) throw guard.fail(401, 'This device could not be recognised. Reload the page and try again.');
    const { data, isNew } = load(mine);
    if (zone) data.zone = zone;
    const out = fn(data, data.zone || 'UTC');
    const old = isNew && mine.device ? roomFor(mine) : '';
    mine.lists.write(mine.name, data);
    if (old) mine.lists.remove(old); // only once the new one is kept
    return { data, out };
  });
}

// ---- the writes ----
function saveGoal(data, zone, body) {
  const id = String(body.id || '');
  const op = String(body.op || '');
  if (!ID.test(id) || !OP.test(op)) throw guard.fail(400, 'That could not be read');
  const fields = fieldsOf(body);
  const g = data.goals.find((x) => x.id === id);
  if (body.rev === undefined || body.rev === null) {
    if (g && sameFields(g, fields)) return; // sent again after a lost answer
    if (g) throw conflict('That goal is already saved, with other details.', g);
    if (data.gone.includes(id)) throw conflict('That goal was removed.');
    if (data.goals.length >= MAX_GOALS) throw conflict(`You have ${MAX_GOALS} goals, the most this app keeps.`);
    data.goals.push({ ...newGoal(id, fields, crypto.randomBytes(8).toString('hex')), op });
    return;
  }
  if (!g) throw conflict('That goal was removed.');
  if (g.op === op && sameFields(g, fields)) return; // the answer was lost, the save was not
  if (g.rev !== body.rev) throw conflict('This goal was changed somewhere else.', g);
  if (fields.per !== g.per) throw guard.fail(400, 'How often cannot change. Add a new goal instead.');
  const today = dayNum(clockIn(zone, Date.now()).day);
  if (String(fields.days) !== String(g.days)) g.was = [...g.was, [today, g.days]].slice(-20);
  if (fields.target !== g.target) {
    // One a period, and of those begun before any tap still to come could be dated, only the newest.
    const had = (g.targets || [[0, g.target]]).filter((t) => periodOf(g, t[0]) < periodOf(g, today));
    const old = had.filter((t) => t[0] < today - LATE_DAYS - 2).length;
    g.targets = [...had.slice(Math.max(0, old - 1)), [today, fields.target]];
  }
  // A higher target is a new one to reach, so reaching it is said again.
  if (fields.target > g.target) g.said = g.said.filter((s) => s[0] < periodOf(g, today));
  Object.assign(g, fields, { rev: crypto.randomBytes(8).toString('hex'), op });
  // Today, or this week (or one logged ahead of it, further east), is judged by the new target;
  // days gone by keep theirs.
  for (const [key, e] of Object.entries(g.log)) if (periodOf(g, dayNum(key)) >= periodOf(g, today)) e[1] = g.target;
}

function removeGoal(data, body) {
  const id = String(body.id || '');
  const g = data.goals.find((x) => x.id === id);
  if (!g) {
    if (data.gone.includes(id)) return;
    throw conflict('That goal is not there.');
  }
  if (g.rev !== body.rev) throw conflict('This goal was changed somewhere else.', g);
  if (body.total !== totalOf(totals(g))) throw conflict('Progress was added since. Check it, then remove the goal again.', g);
  data.goals = data.goals.filter((x) => x !== g);
  data.gone = [...data.gone.filter((x, i) => i >= data.gone.length - 200 || STARTING.some((s) => s.id === x)), id];
}

/** Add an amount (a minus takes off), or take back one earlier addition. */
function addTo(data, zone, body) {
  const g = data.goals.find((x) => x.id === body.id);
  if (!g) throw data.gone.includes(body.id) ? guard.fail(409, 'That goal was removed.') : guard.fail(404, 'There is no goal with that id');
  const undo = body.undo !== undefined && body.undo !== null;
  const given = undo ? body.undo : body.op;
  if (typeof given !== 'string' || !OP.test(given)) throw guard.fail(400, 'That could not be read');
  const op = undo ? `~${body.undo}` : String(body.op); // ~ is in no op an app can send
  const amount = undo ? 0 : amountOf(body.amount);
  if (!undo && !amount) throw guard.fail(400, 'Give an amount, up to a million');
  const had = data.ops.find((o) => o[0] === g.id && o[1] === op);
  const counted = had ? had[2] : (g.adds.find((a) => a[0] === op) || [])[1];
  if (counted !== undefined) {
    if (!undo && counted !== amount) throw conflict('That was already added, with another amount.', g);
    return { g, reached: g.said.some((s) => s[1] === op) };
  }
  const today = Math.floor(Date.now() / 864e5); // the server's own date
  let reached = false;
  if (undo) {
    const i = g.adds.findIndex((a) => a[0] === body.undo);
    if (i < 0) throw conflict('There is nothing to undo.', g);
    const period = (a) => periodOf(g, dayNum(a[2]));
    if (g.adds.slice(i + 1).some((a) => period(a) === period(g.adds[i]))) throw conflict('Something newer was added since.', g);
    g.adds.splice(i, 1);
  } else {
    // A tap says its own date, time and clock. add() from the app's code says none: it is now.
    const now = clockIn(zone, Date.now());
    const day = body.day === undefined ? now.day : body.day;
    const at = num(body.at) ? body.at : Date.now();
    const offset = num(body.offset) ? body.offset : now.offset;
    if (!realDay(day)) throw guard.fail(400, 'That could not be read');
    // 410 for both: the page says it even for a tap the app's code made.
    if (dayNum(day) < today - LATE_DAYS) throw guard.fail(410, `That was entered more than ${LATE_DAYS} days ago, so it was not added.`);
    if (dayNum(day) > today + 1) throw guard.fail(410, 'That is dated after today, so it was not added. Check the date on this device.');
    fold(g, today); // first, so additions past LATE_DAYS do not count toward the limit below
    if (g.adds.length >= MAX_ADDS) throw guard.fail(409, `This goal has ${MAX_ADDS} additions in ${LATE_DAYS} days, the most it keeps.`);
    const period = periodOf(g, dayNum(day));
    const before = sumIn(g, totals(g), period);
    const was = g.log[day];
    // A day or week keeps the target it had, however late this arrives (an edit changes the
    // current one's). A day's offset is its first's: it tells a flight east from a missed day.
    const target = targetOf(g, period);
    g.log[day] = [was ? was[0] : 0, target, was ? was[2] : offset];
    g.adds.push([op, amount, day, at]);
    g.adds.sort(byTap);
    const after = sumIn(g, totals(g), period);
    if (after > MAX_NUMBER * 1000) throw guard.fail(400, 'That is more than can be kept');
    // Said once for a day or week, however often it is undone and reached again.
    reached = before < target && after >= target && !g.said.some((s) => s[0] === period);
    if (reached) g.said = [...g.said, [period, op]].slice(-LATE_DAYS - 2); // as many days as a tap can be for
  }
  data.ops = [...data.ops, [g.id, op, amount]].slice(-MAX_OPS);
  fold(g, today);
  return { g, reached };
}

let appAdd = null; // set by routes(ctx)
/** For the app's own code (top of this file). Resolves to { reached, goal }. */
async function add(from, id, amount, op, { timeZone } = {}) {
  if (!appAdd) throw new Error('goals is switched off (features/flags.json)');
  return appAdd(from, { id, amount, op: op === undefined || op === null ? undefined : String(op) }, timeZone);
}

function routes(ctx) {
  const { json } = ctx;
  const list = (mine, data, zone, extra) => {
    const now = clockIn(zone || data.zone, Date.now());
    return { me: mine.me, today: now.day, weekStart: WEEK_START, max: MAX_GOALS, goals: data.goals.map((g) => view(g, now)), ...extra };
  };
  const write = (fn) => guard.answer(json, async (req, res) => {
    guard.limit(`goals|${guard.clientKey(req)}`, 120, 60 * 1000);
    const body = await guard.readSmall(req, MAX_BODY);
    const mine = who(ctx, req);
    if (!mine) throw guard.fail(400, 'This device could not be recognised. Reload the page and try again.');
    // Made for a member who is no longer signed in, or the other way round: it waits on the page.
    if (body.list !== undefined && !mine.me.startsWith(String(body.list))) throw guard.fail(401, 'Sign in to save this.');
    const zone = zoneOf(req.headers['x-vk-zone']);
    try {
      const { data, out } = change(ctx, mine, zone, (d, z) => fn(d, z, body), req);
      json(res, list(mine, data, zone, out && out.reached ? { reached: true } : {}), 200, guard.PRIVATE);
    } catch (err) {
      if (!err || !err.goal) throw err;
      json(res, { error: err.message, goal: view(err.goal, clockIn(zone, Date.now())) }, 409, guard.PRIVATE);
    }
  });
  appAdd = (from, body, timeZone) => {
    const mine = from && from.headers ? who(ctx, from) : from ? personFile(ctx, String(from)) : null;
    if (!mine) throw guard.fail(400, 'add() needs the signed-in person’s id, or the request');
    const zone = zoneOf(timeZone) || zoneOf(from.headers && from.headers['x-vk-zone']);
    const { data, out } = change(ctx, mine, zone, (d, z) => addTo(d, z, body), from.headers && from);
    return { reached: out.reached, goal: view(out.g, clockIn(data.zone, Date.now())) };
  };
  return {
    'GET /api/goals/list': guard.answer(json, (req, res) => {
      const mine = who(ctx, req);
      if (!mine) return json(res, { me: '', goals: [] }, 200, guard.PRIVATE);
      const zone = zoneOf(req.headers['x-vk-zone']);
      let { data, isNew } = load(mine);
      const saves = !(ctx.store.isReadOnly && ctx.store.isReadOnly()); // a look saves nothing
      // The zone is kept for add() above, which has no page to ask.
      if (saves && zone && !(isNew && mine.device) && data.zone !== zone) data = change(ctx, mine, zone, () => null, req).data;
      // A read is a visit too, noted once a day: it says which visitors' lists have gone quiet.
      else if (saves && !isNew && mine.device && Date.now() - fs.statSync(mine.file).mtimeMs > 864e5) fs.utimesSync(mine.file, new Date(Date.now()), new Date(Date.now()));
      json(res, list(mine, data, zone), 200, guard.PRIVATE);
    }),
    'POST /api/goals/save': write(saveGoal),
    'POST /api/goals/remove': write((data, zone, body) => removeGoal(data, body)),
    'POST /api/goals/add': write(addTo),
  };
}

module.exports = { routes, add, whole: isList };
