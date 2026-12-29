// calls, the server side: who may join a call, and the short set-up messages between the
// people in it. How to use it, canJoin included: the top of client.js.
//
//   GET  /api/calls/room?room=                             -> { name, people: [name], full }
//   POST /api/calls/room   {}                              -> { room }   a new room with a name nobody can guess
//   POST /api/calls/join   { room, name, was? }            -> { me, key, people, iceServers, relay }
//   POST /api/calls/turn   { room, me, key, after, seq, out } -> { people, mail }
//   POST /api/calls/leave  { room, me, key }               -> { ok }
//
// Sound and pictures go from browser to browser and never through here. Pages ask for a
// turn every second or few: that carries the messages, says who is still there, and keeps
// a sleeping app awake for as long as a call runs. Nobody holds a line open, because during a
// deploy two copies of the app run at once and share only the disk: whichever copy is
// asked reads the same room file.
//
// Saved in lib/data/calls/: rooms/<hash of the name>.json while someone is in the room
// (names, a hash of each person's key, messages not read yet), and key.json, which signs
// the names of made rooms. The relay's sign-in is never saved or logged: it goes in the
// answer to someone who was let in, and nowhere else.
'use strict';

const crypto = require('crypto');
const guard = require('./guard');

const MOST = 4;                    // people in one call: each sends to every other, more is too much for a phone
const GONE_MS = 40 * 1000;         // not heard from for this long: left
const BEAT_MS = 8 * 1000;          // how often canJoin is asked again, and "still here" written down
const ROOMS = 300;                 // rooms with people in them at once
const MINUTE = 60 * 1000;
const MAX_LETTER = 40 * 1024;      // one set-up message
const MAX_BOX = 200;               // messages waiting for one person
const ID = /^[0-9a-f]{16}$/;

let libAuth = null; // the starter's own accounts, if it still has them (the mobile starter's lib/auth.js)
try {
  libAuth = require('../../lib/auth');
} catch (err) {
  if (!err || err.code !== 'MODULE_NOT_FOUND') console.error('[features] calls: lib/auth.js did not load, so nobody counts as signed in:', err && err.message);
}

const sha = (text) => crypto.createHash('sha256').update(String(text)).digest('hex').slice(0, 32);
const roomsOf = (ctx) => guard.records(ctx.store, 'calls', 'rooms');
const ownOf = (ctx) => guard.records(ctx.store, 'calls');
const told = new Set();
const once = (line) => { if (!told.has(line)) { told.add(line); console.error(`[features] calls: ${line}`); } };

function roomName(value) {
  const room = typeof value === 'string' ? value.trim() : '';
  if (!room || room.length > 120 || /[\u0000-\u001f\u007f]/.test(room)) throw guard.fail(400, 'That call could not be found');
  return room;
}

// ── Who may join ────────────────────────────────────────────────────────────
/** Who is asking: { id, name, owner }, or null for a visitor who is not signed in. */
function who(ctx, req) {
  const user = typeof ctx.userFor === 'function' ? ctx.userFor(req) : libAuth && typeof libAuth.userFor === 'function' ? libAuth.userFor(req) : null;
  const owner = !!(ctx.owner && typeof ctx.owner.isOwner === 'function' && ctx.owner.isOwner(req) && (req.method === 'GET' || ctx.owner.sameOrigin(req)));
  if (user && user.id) return { id: String(user.id), name: user.name || '', owner };
  return owner ? { id: 'owner', name: '', owner } : null;
}
const accounts = (ctx) => typeof ctx.userFor === 'function' || !!(libAuth && typeof libAuth.userFor === 'function');

const sign = (key, start) => crypto.createHmac('sha256', key).update(start).digest('base64url').slice(0, 22);
/** Was this name made by POST /api/calls/room? Its second half is the first half, signed. */
function made(ctx, room) {
  const own = ownOf(ctx).read('key');
  if (!own || !/^[\w-]{44}$/.test(room)) return false;
  return crypto.timingSafeEqual(Buffer.from(sign(own.key, room.slice(0, 22))), Buffer.from(room.slice(22)));
}

/** Who is asking, and whether they may be in this room: yes, no, or a promise of that when the app's own check has to wait. */
function ask(ctx, req, room) {
  const person = who(ctx, req);
  const { canJoin } = module.exports;
  if (canJoin) return { person, may: canJoin(req, room, person) };
  if (accounts(ctx)) return { person, may: !!person };
  const may = made(ctx, room);
  if (!may) once('this app has no accounts, so a room with a name of its own is refused until canJoin says who may join (the top of features/calls/client.js)'); // words: no, for who writes the code
  return { person, may };
}
const refused = (ctx, person) => (person || !accounts(ctx) ? guard.fail(403, 'You cannot join this call') : guard.fail(401, 'Sign in to join this call'));
/** The person, if they may be in this room; else a 401 or 403. An error in the app's check lets nobody in. */
async function letIn(ctx, req, room) {
  const { person, may } = ask(ctx, req, room);
  if (!(await may)) throw refused(ctx, person);
  return person;
}

// ── The rooms ───────────────────────────────────────────────────────────────
const here = (r) => Object.entries((r && r.people) || {}).filter(([, p]) => Date.now() - p.at < GONE_MS);
/** This page's own place in the room, or a 410. */
function seatOf(r, body) {
  const seat = r && ID.test(body.me) && Object.hasOwn(r.people, body.me) ? r.people[body.me] : null;
  if (!seat || seat.key !== sha(body.key)) throw guard.fail(410, 'You are no longer in this call');
  return seat;
}
/** Save the room without the ones who left; with nobody in it, it is gone. */
function save(ctx, id, r) {
  r.people = Object.fromEntries(here(r));
  r.mail = r.mail.filter((m) => Object.hasOwn(r.people, m.to));
  if (Object.keys(r.people).length) roomsOf(ctx).write(id, r); else roomsOf(ctx).remove(id);
}
function leave(ctx, id, body) {
  ctx.store.oneAtATime(() => {
    const r = roomsOf(ctx).read(id);
    try { seatOf(r, body); } catch { return; } // already out
    delete r.people[body.me];
    save(ctx, id, r);
  });
}
/** Take away the rooms everybody left without saying so. */
function tidy(ctx) {
  const rooms = roomsOf(ctx);
  ctx.store.oneAtATime(() => { for (const id of rooms.names()) if (!here(rooms.read(id)).length) rooms.remove(id); });
  return rooms.names();
}
let tidying = null;
/** That, now and then, for as long as there are rooms. */
function tidyLater(ctx) {
  if (tidying) return;
  tidying = setTimeout(() => {
    tidying = null;
    try {
      if (tidy(ctx).length) tidyLater(ctx);
    } catch (err) {
      console.error('[features] calls: old rooms could not be taken away, trying again later:', err && err.message);
      tidyLater(ctx);
    }
  }, GONE_MS + 5000);
  tidying.unref();
}

/** The addresses that help two browsers find each other, fresh for each person let in. */
async function relay() {
  const { VIBEKIT_ICE_URL: url, VIBEKIT_AI_TOKEN: token } = process.env;
  if (!url || !token) {
    once('VIBEKIT_ICE_URL is not set here, so only people on the same network can call each other'); // words: no, for who runs the app
    return { iceServers: [], relay: false };
  }
  let why;
  try {
    const res = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(8000) });
    const data = await res.json().catch(() => null);
    if (res.ok && data && Array.isArray(data.iceServers)) return { iceServers: data.iceServers, relay: data.relay === true };
    why = `status ${res.status}`;
  } catch (err) {
    why = (err && err.cause && err.cause.code) || (err && err.name) || 'error'; // never the error's own text
  }
  console.error(`[features] calls: the relay list could not be fetched (${why})`);
  throw guard.fail(502, 'The call could not be set up. Try again in a moment.');
}

const cleanName = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 40) : '');

// The last place is never for one who is signed in and has all the others, on devices of their own: it waits for somebody else.
const isFull = (list, person) => list.length >= MOST || (Boolean(person) && list.length === MOST - 1 && list.every(([, p]) => p.who === sha(person.id)));

const isPromise = (v) => Boolean(v && typeof v.then === 'function');

function routes(ctx) {
  module.exports.madeHere = (room) => made(ctx, String(room));
  module.exports.alone = (room, id) => { const list = here(roomsOf(ctx).read(sha(room))); return list.length > 0 && list.every(([, p]) => p.who === sha(id)); };
  const say = (res, data) => ctx.json(res, data, 200, guard.PRIVATE);
  const slow = (req, what, most) => guard.limit(`calls-${what}|${guard.clientKey(req)}`, most, MINUTE);
  return {
    'GET /api/calls/room': guard.answer(ctx.json, async (req, res) => {
      slow(req, 'look', 60);
      const room = roomName(new URL(req.url, 'http://x').searchParams.get('room'));
      const person = await letIn(ctx, req, room);
      const list = here(roomsOf(ctx).read(sha(room)));
      say(res, { name: cleanName(person && person.name), people: list.map(([, p]) => p.name), full: isFull(list, person) });
    }),
    'POST /api/calls/room': guard.answer(ctx.json, async (req, res) => {
      slow(req, 'new', 10);
      if (!module.exports.canJoin && accounts(ctx) && !who(ctx, req)) throw guard.fail(401, 'Sign in to start a call');
      ownOf(ctx).create('key', { key: crypto.randomBytes(32).toString('hex') }); // only if there is none yet
      const start = crypto.randomBytes(16).toString('base64url');
      say(res, { room: start + sign(ownOf(ctx).read('key').key, start) });
    }),
    'POST /api/calls/join': guard.answer(ctx.json, async (req, res) => {
      slow(req, 'join', 30);
      const body = await guard.readSmall(req, 2048);
      const room = roomName(body.room);
      const person = await letIn(ctx, req, room);
      const id = sha(room);
      const me = crypto.randomBytes(8).toString('hex');
      const key = crypto.randomBytes(16).toString('hex');
      // The same page coming back takes its own place again, instead of finding the room full.
      const others = (r) => {
        const was = body.was && typeof body.was === 'object' ? body.was : {};
        let mine = '';
        try { seatOf(r, was); mine = was.me; } catch { /* a new page */ }
        const list = here(r).filter(([o]) => o !== mine);
        if (isFull(list, person)) throw guard.fail(409, 'This call is full');
        return { mine, list };
      };
      const back = others(roomsOf(ctx).read(id)).mine; // a full room asks the platform for nothing
      const servers = await relay();
      // Asked again after the wait: they may have signed out, or been taken out. Only now do they get a place, so nobody
      // else sees one that is never used, and it starts out just heard from.
      const same = (now) => { if ((now && now.id) !== (person && person.id)) throw guard.fail(403, 'You cannot join this call'); return now; };
      const second = ask(ctx, req, room);
      const waits = isPromise(second.may);
      if (!(await second.may)) throw refused(ctx, second.person);
      same(second.person);
      const { people, mine } = ctx.store.oneAtATime(() => {
        // And in the very turn that gives the place, as the other copy of the app may have saved a removal while this one
        // waited for its turn. A check that has to wait cannot be asked in here: a new page's is asked once more below.
        const last = waits ? { person: who(ctx, req), may: true } : ask(ctx, req, room);
        if (isPromise(last.may)) { // it answered at once until now: not known in time is no
          Promise.resolve(last.may).catch(() => {});
          throw guard.fail(503, 'The call could not be set up. Try again in a moment.');
        }
        if (!last.may) throw refused(ctx, last.person);
        const still = same(last.person);
        const rooms = roomsOf(ctx);
        let names = rooms.names();
        if (names.length >= ROOMS && !names.includes(id)) names = tidy(ctx); // rooms left over from before a restart do not count
        if (names.length >= ROOMS && !names.includes(id)) throw guard.fail(503, 'Too many calls at once. Try again in a few minutes.');
        // Made first, then read: a copy that looked before the room was there can remember it as missing.
        rooms.create(id, { n: 0, people: {}, mail: [] });
        const r = rooms.read(id);
        const { mine, list } = others(r);
        // Asked twice at once by a page that comes back: its place is changed for a new one, once. The other asks again later.
        if (back && !mine) throw guard.fail(503, 'The call could not be set up. Try again in a moment.');
        // Changed in this one turn, so nobody holds two or none. With a check that has to wait, the time of the last yes stays
        // too: one taken out just now is asked about at the beat they would have been, and is out then.
        const ok = waits && mine ? r.people[mine].ok : Date.now();
        delete r.people[mine];
        r.people[me] = { name: cleanName(still && still.name) || cleanName(body.name), who: still ? sha(still.id) : '', key: sha(key), at: Date.now(), ok, seq: 0 };
        save(ctx, id, r);
        return { people: list.map(([o, p]) => ({ id: o, name: p.name })), mine };
      });
      if (waits && !mine) {
        // Taken out while the place was being given: it is given back, and they are told nothing about who is in the call.
        try { same(await letIn(ctx, req, room)); } catch (err) { leave(ctx, id, { me, key }); throw err; }
      }
      tidyLater(ctx);
      say(res, { me, key, people, ...servers });
    }),
    'POST /api/calls/turn': guard.answer(ctx.json, async (req, res) => {
      slow(req, 'turn', 1200); // four people behind one address
      const body = await guard.readSmall(req, 256 * 1024);
      const room = roomName(body.room);
      const id = sha(room);
      const rooms = roomsOf(ctx);
      let r = rooms.read(id);
      let seat = seatOf(r, body);
      const after = Number.isSafeInteger(body.after) ? body.after : 0;
      const out = Array.isArray(body.out) ? body.out.slice(0, 60) : [];
      if (out.some((m) => !m || !ID.test(m.to) || typeof m.body !== 'string' || m.body.length > MAX_LETTER)) throw guard.fail(400, 'That could not be read');
      // `ok` is when they were last allowed in. `at`, when they were last heard, moves with every letter and would put the question off.
      const asked = Date.now();
      const due = asked - (seat.ok || 0) > BEAT_MS;
      if (due) {
        // Signed out, someone else now, or no longer allowed: out of the call within seconds.
        try {
          const person = await letIn(ctx, req, room);
          if ((person ? sha(person.id) : '') !== seat.who) throw guard.fail(403, 'You cannot join this call');
        } catch (err) {
          if (err && (err.status === 401 || err.status === 403)) leave(ctx, id, body); // anything else is a hiccup of the app's: asked again
          throw err;
        }
      }
      // `seq` numbers the page's messages: a turn sent again after a lost answer is not delivered twice.
      if (due || (out.length && body.seq > seat.seq)) {
        r = ctx.store.oneAtATime(() => {
          const now = rooms.read(id);
          seat = seatOf(now, body);
          seat.at = Date.now();
          if (due) seat.ok = asked;
          now.mail = now.mail.filter((m) => m.to !== body.me || m.n > after);
          if (Number.isSafeInteger(body.seq) && body.seq > seat.seq) {
            seat.seq = body.seq;
            for (const m of out) {
              if (now.mail.filter((x) => x.to === m.to).length >= MAX_BOX) throw guard.fail(429, 'Too many tries. Wait a moment and try again.');
              now.n += 1;
              now.mail.push({ n: now.n, to: m.to, from: body.me, body: m.body });
            }
          }
          save(ctx, id, now);
          return now;
        });
      }
      // In the order they joined: the later one calls the earlier ones.
      say(res, {
        people: here(r).map(([o, p]) => ({ id: o, name: p.name })),
        mail: r.mail.filter((m) => m.to === body.me && m.n > after).map(({ n, from, body: text }) => ({ n, from, body: text })),
      });
    }),
    'POST /api/calls/leave': guard.answer(ctx.json, async (req, res) => {
      slow(req, 'leave', 120);
      const body = await guard.readSmall(req, 2048);
      leave(ctx, sha(roomName(body.room)), body);
      say(res, { ok: true });
    }),
  };
}

// canJoin: the app's own check, set from its server.js (the top of client.js). madeHere(room): is this
// a name made by POST /api/calls/room? For use inside that check. alone(room, id): is the person with
// this account id in the call, and nobody else? For telling somebody that they are called.
module.exports = { routes, canJoin: null, madeHere: () => false, alone: () => false };
