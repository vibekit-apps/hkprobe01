// friends, the server side: invites, requests, friendships. (How to use it: the top of client.js here.)
//
//   const friends = require('./features/friends/server');
//   friends.of(req)     // the account ids whose things this person may see: their own first, then each
//                       // friend's. [] when nobody is signed in. For the server only: never send them to a page.
//
// Saved in lib/data/friends/, one file per record: people/ (a person's random public id, name and code),
// pairs/ (everything between two people, one record that both see) and invites/. accounts/, codes/ and
// names/ only point at people. Every change is made inside store.oneAtATime, so of two people who take the
// last use of an invite one gets it, and a block and a yes at the same moment never end half and half.
'use strict';

const crypto = require('crypto');
const guard = require('./guard.js');

// The starter's own accounts, where it has them. With the sign-in switch they come through ctx.userFor.
let libAuth = null;
try { libAuth = require('../../lib/auth'); } catch (err) { if (!err || err.code !== 'MODULE_NOT_FOUND') console.error('[features] friends: lib/auth.js did not load, so nobody can be known here:', err && err.message); }

const DAY = 864e5;
const WEEK = 7 * DAY; // how long an invite is good, and how long after a no, a remove or a block the other one cannot ask
const ASK_LASTS = 30 * DAY;
const CAPS = { friends: 200, asking: 50, asked: 100, asksADay: 20, invites: 10, uses: 100 };
const ID = /^[a-f0-9]{16}$/;
const INVITE = /^[a-f0-9]{24}$/;
const LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // no 0, O, 1 or I, which look alike

const { fail } = guard;
const hex = (bytes) => crypto.randomBytes(bytes).toString('hex');
const sha = (text) => crypto.createHash('sha256').update(String(text)).digest('hex');
/** A name fit to show: one line, no invisible marks that turn the text around, 60 characters at most. */
const tidy = (name) => Array.from(String(name || '').normalize('NFC').replace(/[\p{Cc}\p{Zl}\p{Zp}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, ' ').replace(/\s+/g, ' ').trim()).slice(0, 60).join('').trim();
const plain = (name) => tidy(name).normalize('NFKC').toLowerCase();
const recent = (at, span) => Date.now() - (at || 0) < span;

function make(ctx) {
  const { store, json } = ctx;
  const [accounts, people, codes, names, pairs, invites] = ['accounts', 'people', 'codes', 'names', 'pairs', 'invites'].map((f) => guard.records(store, 'friends', f));
  const signInAccounts = guard.records(store, 'sign-in', 'accounts');

  // ── Who ─────────────────────────────────────────────────────────────
  const source = () => (typeof ctx.userFor === 'function' ? ctx : libAuth && typeof libAuth.userFor === 'function' ? libAuth : null);
  const signedIn = (req) => { const from = source(); const user = from && from.userFor(req); return user && user.id ? user : null; };
  /** (person) => is their account still there? A list that cannot be read now throws: nobody is taken for deleted by mistake.
   *  .shown(person): and not blocked by the app's owner. A blocked account is in nobody's list, and is back when it is let in again. */
  const looker = () => {
    let users = null;
    let ids = null;
    const list = () => { users = users || store.read('users', [], { strict: true }); return users; };
    const there = (p) => {
      if (typeof ctx.userFor === 'function') { const a = p.account && signInAccounts.read(p.account); return !p.account || (!!a && a.id === p.user); }
      ids = ids || new Set(list().map((u) => u.id));
      return ids.has(p.user);
    };
    const out = (p) => typeof ctx.userFor !== 'function' && !!libAuth && typeof libAuth.isBlocked === 'function' && libAuth.isBlocked(p.user, list());
    return Object.assign(there, { shown: (p) => there(p) && !out(p) });
  };
  const find = (user) => { const held = accounts.read(sha(user.id)); return held && people.read(held.id); };
  /** Move a person from one name to another in the by-name records. */
  const rename = (p, to) => {
    for (const [name, on] of [[p.name, false], [to, true]]) {
      if (!name) continue;
      const file = sha(plain(name));
      const ids = ((names.read(file) || {}).ids || []).filter((id) => id !== p.id);
      if (on) ids.push(p.id);
      if (ids.length) names.write(file, { ids }); else names.remove(file);
    }
    p.name = to;
  };
  /** This account's person: made the first time they open Friends, and kept to the account's own name. In a look nothing is made. */
  const person = (user) => {
    const had = find(user);
    const account = user.email ? sha(String(user.email).trim().toLowerCase()) : null;
    const nameOf = (p) => tidy(user.name) || (p && p.own) || '';
    if (had && had.name === nameOf(had) && had.account === account) return had;
    if (store.isReadOnly()) return had || { id: null, name: nameOf(null), code: null, near: [], invites: [], sent: [] };
    return store.oneAtATime(() => {
      let p = find(user);
      const isNew = !p;
      if (isNew) {
        p = { id: hex(8), user: user.id, name: '', own: '', code: '', near: [], invites: [], sent: [] };
        do p.code = Array.from(crypto.randomBytes(8), (b) => LETTERS[b & 31]).join(''); while (!codes.create(p.code, { id: p.id }));
      }
      p.account = account;
      if (p.name !== nameOf(p)) rename(p, nameOf(p));
      people.write(p.id, p);
      if (isNew) accounts.write(sha(user.id), { id: p.id });
      return p;
    });
  };

  // ── Two people ──────────────────────────────────────────────────────
  // friends: since when, or 0. ask: { by, at } or null. blocked, ended: { <who did it>: when }.
  const pairOf = (a, b) => [a, b].sort().join('_');
  const between = (a, b) => pairs.read(pairOf(a.id, b.id)) || { friends: 0, ask: null, blocked: {}, ended: {} };
  const asker = (link) => (link.ask && recent(link.ask.at, ASK_LASTS) ? link.ask.by : null);
  /** What `mine` sees of it. Someone who was blocked sees what they would see with no block at all. */
  const seen = (link, mine) => (link.blocked[mine] ? 'blocked' : link.friends ? 'friends' : asker(link) === mine ? 'waiting' : asker(link) ? 'asks' : null);
  /** Everyone this person has something with now: [{ p, link, how }]. Deleted accounts are not there. */
  const around = (x, who = looker()) => x.near.map((id) => ({ p: people.read(id), link: pairs.read(pairOf(x.id, id)) }))
    .filter(({ p, link }) => p && link && seen(link, x.id) && who.shown(p)).map((e) => ({ ...e, how: seen(e.link, x.id) }));

  /** Take away what is left of a deleted account. */
  const forget = (p) => { rename(p, ''); codes.remove(p.code); accounts.remove(sha(p.user)); for (const c of p.invites) invites.remove(c); people.remove(p.id); };
  const save = (a, b, link) => {
    const isThere = looker();
    for (const [x, other] of [[a, b], [b, a]]) {
      if (x.near.includes(other.id)) continue;
      x.near = x.near.filter((id) => { // a good moment to drop what is over
        const [p, l] = [people.read(id), pairs.read(pairOf(x.id, id))];
        const there = p && isThere(p);
        if (there && l && (l.friends || asker(l) || Object.keys(l.blocked).length || Object.values(l.ended).some((at) => recent(at, WEEK)))) return true;
        if (l) pairs.remove(pairOf(x.id, id));
        if (p && !there) forget(p);
        return false;
      });
      x.near.push(other.id);
      people.write(x.id, x);
    }
    pairs.write(pairOf(a.id, b.id), link);
  };
  const count = (x, how) => around(x).filter((e) => e.how === how).length;
  const roomFor = (x, p) => {
    if (count(x, 'friends') >= CAPS.friends) throw fail(409, 'Your friends list is full. Remove someone first.');
    if (count(p, 'friends') >= CAPS.friends) throw fail(409, 'Their friends list is full.');
  };
  const befriend = (a, b, link) => save(a, b, { ...link, friends: Date.now(), ask: null, ended: {} });

  // ── Invites ─────────────────────────────────────────────────────────
  const live = (inv) => !!inv && inv.until > Date.now() && inv.used.length < inv.uses;
  const card = (inv) => ({ code: inv.code, until: inv.until, uses: inv.uses, left: inv.uses - inv.used.length });
  const opened = (code) => {
    const inv = INVITE.test(String(code)) ? invites.read(code) : null;
    const maker = inv && people.read(inv.by);
    return maker && looker().shown(maker) ? { inv, maker } : {};
  };
  /** What an invite is to this person. Withdrawn, old, used up, made before they were removed, blocked, or used by them
   *  and then ended by them (a late second yes would undo that): all one answer. */
  const verdict = ({ inv, maker }, x) => {
    if (!inv) return 'gone';
    if (!x || !x.id) return live(inv) ? 'open' : 'gone';
    if (x.id === maker.id) return 'mine';
    const link = between(x, maker);
    if (link.friends) return 'friends';
    if (inv.used.includes(x.id) && inv.at <= (link.ended[x.id] || 0)) return 'gone';
    if (link.blocked[maker.id] || inv.at <= (link.ended[maker.id] || 0) || !(inv.until > Date.now()) || !(live(inv) || inv.used.includes(x.id))) return 'gone';
    return link.blocked[x.id] ? 'blocked' : 'open';
  };

  // ── The routes ──────────────────────────────────────────────────────
  const view = (x, user) => {
    const all = around(x);
    const of = (how, at) => all.filter((e) => e.how === how).map(({ p, link }) => ({ id: p.id, name: p.name, at: at(link) })).sort((a, b) => a.at - b.at);
    return {
      signedIn: true, accounts: true,
      me: { id: x.id, name: x.name, code: x.code, named: !!tidy(user.name) },
      friends: of('friends', (l) => l.friends), asks: of('asks', (l) => l.ask.at), waiting: of('waiting', (l) => l.ask.at), blocked: of('blocked', (l) => l.blocked[x.id]),
      invites: x.invites.map((c) => invites.read(c)).filter(live).map(card),
    };
  };
  /** One change by the signed-in person, in one turn. The answer carries everything the page shows. */
  const change = (run) => guard.answer(json, async (req, res) => {
    const now = () => { const user = signedIn(req); if (!user) throw fail(401, 'Sign in to see your friends.'); return user; };
    now();
    const body = await guard.readSmall(req, 1024);
    json(res, store.oneAtATime(() => { // asked again in here: they may have been blocked or have left while the body came in
      const user = now(), { id } = person(user);
      guard.limit(`friends|${id}`, 60, 60 * 1000);
      const said = run(people.read(id), body, user);
      return { ...view(people.read(id), user), ...said };
    }), 200, guard.PRIVATE);
  });
  /** The other person of a change, by public id. Only someone this person already sees. */
  const other = (x, id) => {
    const p = ID.test(String(id)) && x.near.includes(id) ? people.read(id) : null;
    if (!p || !looker().shown(p)) throw fail(404, 'That person is no longer in your list.');
    return { p, link: between(x, p) };
  };
  const needName = (x) => { if (!x.name) throw fail(400, 'Type your name first, so your friends know who you are.'); };

  const routes = {
    'GET /api/friends/list': guard.answer(json, async (req, res) => {
      const user = signedIn(req);
      json(res, user ? view(person(user), user) : { signedIn: false, accounts: !!source() }, 200, guard.PRIVATE);
    }),

    // Opened by anyone who has the link, signed in or not: who invites, and nothing else.
    'GET /api/friends/open': guard.answer(json, async (req, res) => {
      guard.limit(`friends-open|${guard.clientKey(req)}`, 60, 60 * 1000);
      const user = signedIn(req);
      const found = opened(new URL(req.url, 'http://x').searchParams.get('code'));
      const x = user && person(user);
      const state = verdict(found, x);
      json(res, { state, signedIn: !!user, accounts: !!source(), needsName: !!x && !x.name, ...(state === 'gone' ? {} : { name: found.maker.name }) }, 200, guard.PRIVATE);
    }),

    'POST /api/friends/name': change((x, body, user) => {
      const name = tidy(body.name);
      if (!name) throw fail(400, 'Type your name first, so your friends know who you are.');
      x.own = name;
      if (!tidy(user.name)) rename(x, name);
      people.write(x.id, x);
    }),

    'POST /api/friends/invite': change((x, body) => {
      needName(x);
      const uses = body.uses === undefined ? 10 : body.uses;
      if (!Number.isInteger(uses) || uses < 1 || uses > CAPS.uses) throw fail(400, `An invite is good for 1 to ${CAPS.uses} people`);
      const mine = x.invites.map((c) => invites.read(c)).filter((inv) => { if (inv && inv.until <= Date.now()) invites.remove(inv.code); return inv && inv.until > Date.now(); });
      // Nobody used the last one yet: the same link again, so a second press or a lost answer leaves one link, not two.
      let inv = mine.find((i) => i.uses === uses && !i.used.length && recent(i.at, DAY));
      if (!inv) {
        if (mine.filter(live).length >= CAPS.invites) throw fail(409, 'You have as many open invites as you can have. Withdraw one first.');
        inv = { code: hex(12), by: x.id, at: Date.now(), until: Date.now() + WEEK, uses, used: [] };
        invites.write(inv.code, inv);
        x.invites = [...mine.map((i) => i.code), inv.code];
        people.write(x.id, x);
      }
      return { invite: card(inv) };
    }),

    'POST /api/friends/withdraw': change((x, body) => {
      if (!x.invites.includes(body.code)) return; // gone already, or never theirs
      invites.remove(body.code);
      x.invites = x.invites.filter((c) => c !== body.code);
      people.write(x.id, x);
    }),

    'POST /api/friends/accept': change((x, body) => {
      const { inv, maker } = opened(body.code);
      const state = verdict({ inv, maker }, x);
      if (state === 'mine') throw fail(409, 'This is your own invite. Send it to a friend.');
      if (state === 'blocked') throw fail(409, 'You blocked this person. Unblock them first.');
      if (state === 'gone') throw fail(410, 'This invite no longer works. Ask your friend for a new one.');
      if (state === 'open') {
        needName(x);
        roomFor(x, maker);
        if (!inv.used.includes(x.id)) invites.write(inv.code, { ...inv, used: [...inv.used, x.id] });
        befriend(x, maker, between(x, maker));
      }
      return { friend: { id: maker.id, name: maker.name } };
    }),

    // By exact name or by code. A wrong guess counts for the day too, so nobody can try out names.
    'POST /api/friends/ask': change((x, body) => {
      needName(x);
      const text = typeof body.who === 'string' ? tidy(body.who) : '';
      if (!text) throw fail(400, 'Type a name or a code first.');
      const isThere = looker().shown;
      const code = text.toUpperCase().replace(/[^0-9A-Z]/g, '');
      const hit = code.length === 8 && codes.read(code);
      const all = (hit ? [hit.id] : (names.read(sha(plain(text))) || { ids: [] }).ids).map((id) => people.read(id)).filter((p) => p && isThere(p));
      const found = all.filter((p) => p.id !== x.id);
      if (!found.length && all.length) throw fail(400, 'That is you.');
      const p = found.length === 1 ? found[0] : null;
      const link = p && between(x, p);
      if (link && link.blocked[x.id]) throw fail(409, 'You blocked this person. Unblock them first.');
      const how = link && seen(link, x.id);
      if (how === 'friends' || how === 'waiting') return { asked: how }; // the same press again
      if (how === 'asks') { roomFor(x, p); befriend(x, p, link); return { asked: 'friends' }; } // both asked: that is a yes from both
      x.sent = x.sent.filter((at) => recent(at, DAY));
      if (x.sent.length >= CAPS.asksADay) throw fail(409, 'You have asked as often as you can today. Try again tomorrow.');
      x.sent.push(Date.now());
      people.write(x.id, x);
      if (found.length > 1) throw fail(409, 'More than one person here has that name. Ask your friend for their code.');
      if (!p) throw fail(404, 'Nobody here has that exact name or code. Your friend finds their code on this page.');
      if (recent(link.ended[p.id], WEEK)) throw fail(409, 'You cannot ask this person right now. Try again in a week.');
      if (count(x, 'waiting') >= CAPS.asking) throw fail(409, 'You have too many requests waiting. Take one back first.');
      if (p.near.filter((id) => asker(pairs.read(pairOf(p.id, id)) || {}) === id).length >= CAPS.asked) throw fail(409, 'This person has too many requests right now. Try again later.');
      save(x, p, { ...link, ask: { by: x.id, at: Date.now() } });
      return { asked: 'waiting' };
    }),

    'POST /api/friends/answer': change((x, body) => {
      const { p, link } = other(x, body.id);
      const how = seen(link, x.id);
      if (body.yes === true && how !== 'friends') {
        if (how !== 'asks') throw fail(410, 'That request is no longer there.');
        roomFor(x, p);
        befriend(x, p, link);
      } else if (body.yes === false && how === 'asks') save(x, p, { ...link, ask: null, ended: { ...link.ended, [x.id]: Date.now() } });
    }),

    // A friend is removed; a request of one's own is taken back.
    'POST /api/friends/remove': change((x, body) => {
      const { p, link } = other(x, body.id);
      const how = seen(link, x.id);
      if (how === 'friends') save(x, p, { ...link, friends: 0, ended: { ...link.ended, [x.id]: Date.now() } });
      if (how === 'waiting') save(x, p, { ...link, ask: null });
    }),

    // A block ends everything between the two. The other one is told nothing: they can ask, and it stays unanswered.
    'POST /api/friends/block': change((x, body) => {
      const { p, link } = other(x, body.id);
      const { [x.id]: was, ...blocked } = link.blocked;
      if (body.on === false) { if (was) save(x, p, { ...link, blocked }); return; }
      if (was) return;
      if (!seen(link, x.id)) throw fail(404, 'That person is no longer in your list.');
      save(x, p, { friends: 0, ask: asker(link) === p.id ? link.ask : null, blocked: { ...blocked, [x.id]: Date.now() }, ended: { ...link.ended, [x.id]: Date.now() } });
    }),
  };

  const of = (req) => {
    const user = signedIn(req);
    const x = user && find(user);
    return user ? [user.id, ...(x ? around(x).filter((e) => e.how === 'friends').map((e) => e.p.user) : [])] : [];
  };
  return { routes, of };
}

let made = null;
const routes = (ctx) => { made = make(ctx); return made.routes; };
/** The account ids whose things the person asking may see: their own first, then each friend's. */
const of = (req) => {
  if (!made) throw new Error('friends.of(): the friends flag is off. Turn it on in features/flags.json');
  return made.of(req);
};

module.exports = { routes, of };
