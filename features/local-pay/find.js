// Where the payment of an order stands, from what ./server.js saved. It reads and changes nothing, and works with
// the switch on or off, so an app's own order book can ask it at any time: what was received stays received.
// Such a book loads this file and never ./server.js, which an app loads only while the switch is on.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// Where ./guard.js keeps it all, asked as it asks. The guard loads the features' loader, and an app with this one off would restart for every publish.
const DATA_DIR = require('../../lib/records-dir');
const SAVED = path.join(DATA_DIR, 'local-pay');
const REMOVED = 'removed'; // the event of an order that made room; nothing follows it
const KINDS = ['said', 'cash', 'received', 'not-received', REMOVED];

// A file that is there but is not what was saved says nothing about its order. ./server.js asks the same.
const isOrder = (o, key) => !!o && o.key === key && Number.isSafeInteger(o.amount) && typeof o.code === 'string';
const isEvent = (e) => !!e && KINDS.includes(e.kind);

// Only an order nobody has pressed anything on runs out.
const stateOf = (o, last) => (last ? (last.kind === REMOVED ? 'expired' : last.kind) : Date.now() > o.ends ? 'expired' : 'open');

const keyOf = (id) => crypto.createHash('sha256').update(String(id)).digest('hex').slice(0, 32); // as sha() in ./server.js
const missing = (err) => !!err && err.code === 'ENOENT';

// What was read or written of a payment stays known while the app runs, here and in ./server.js: orders and events are never
// rewritten, so each is read once, and one whose file is missing for a moment is still what it was.
const orders = new Map(); // key -> order
const known = new Map(); // key -> its events, from number 0 on

/** What is saved there, whatever it is, or undefined when there is no such file. */
function read(...names) {
  let text;
  try { text = fs.readFileSync(path.join(SAVED, ...names), 'utf8'); } catch (err) { if (missing(err)) return undefined; throw err; }
  try { return JSON.parse(text); } catch { return null; } // there, and nothing that was saved
}

/** ./server.js has written this event. */
function wrote(key, n, event) {
  if (!known.has(key)) known.set(key, []);
  known.get(key)[n] = event;
}

/**
 * The events of an order, oldest first. They are numbered from 0 with none left out, so one that is neither there nor
 * known is a file that cannot be read now: it throws, and never tells the others as if they were all.
 */
function eventsOf(key) {
  let names = [];
  try { names = fs.readdirSync(path.join(SAVED, 'events', key)); } catch (err) { if (!missing(err)) throw err; }
  const count = Math.max(0, ...names.filter((name) => /^\d+\.json$/.test(name)).map((name) => parseInt(name, 10) + 1));
  for (let n = (known.get(key) || []).length; n < count; n++) {
    const event = read('events', key, `${n}.json`);
    if (event === undefined) throw new Error(`event ${n} of a payment is not there`);
    if (!isEvent(event)) throw Object.assign(new Error(`event ${n} of a payment is damaged`), { damaged: true });
    wrote(key, n, event);
  }
  return known.get(key) || [];
}

/** When its payment last came back after it had come to nothing, and each time it had until then, or undefined. */
function backAgain(o, events) {
  const gaps = [];
  events.forEach((e, i) => { if (e.kind !== 'not-received' && (i ? events[i - 1].kind === 'not-received' : e.at > o.ends)) gaps.push([i ? events[i - 1].at : o.ends, e.at]); });
  return gaps.length ? { at: gaps[gaps.length - 1][1], gaps } : undefined;
}

/**
 * The payment of the app's own order `id`: { code, state }, or null when none was opened. One that ran out and
 * was removed has no code. One that had ran out, or whose money had not come, and then was pressed on again says
 * so in `again`: { at, gaps }, when it last came back, and each time it had come to nothing until then: [from, until].
 * One that has come to nothing now says since when in `lost`.
 * Throws when it cannot be told, which is never the same as none. The error has the `again` that was known before, and is
 * `damaged` when a file is there and is not what was saved: that one stays so, where any other may be read the next time.
 */
function find(id) {
  const key = keyOf(id);
  const o = orders.has(key) ? orders.get(key) : read('orders', `${key}.json`);
  if (o !== undefined && !isOrder(o, key)) throw Object.assign(new Error('what is saved of its payment is damaged'), { damaged: true });
  if (o) orders.set(key, o);
  let events;
  try {
    events = eventsOf(key);
  } catch (err) {
    throw Object.assign(err, { again: o && backAgain(o, known.get(key) || []) });
  }
  const last = events[events.length - 1];
  if (!last && !o) return null;
  // One that made room is told so by its last event, which is written before the order goes. With any other, its order is a file that cannot be read now.
  if (last && !o && last.kind !== REMOVED) throw new Error('the order of a payment is not there, and what was pressed on it is');
  // Removed: what was read of the order before may still be here. It came to nothing when it ran out, and not when it was removed.
  if (last && last.kind === REMOVED) return { code: '', state: 'expired', lost: last.ends || last.at };
  const state = stateOf(o, last);
  const lost = last ? last.kind === 'not-received' && last.at : state === 'expired' && o.ends;
  const again = backAgain(o, events);
  return { code: o.code, state, ...(lost ? { lost } : {}), ...(again ? { again } : {}) };
}

/** What was pressed on the payment of the app's own order `id`, oldest first: { kind, at }. Throws when it cannot be told. */
const pressesOf = (id) => eventsOf(keyOf(id));

module.exports = { find, pressesOf, orders, known, read, eventsOf, wrote, stateOf, isOrder, REMOVED };
