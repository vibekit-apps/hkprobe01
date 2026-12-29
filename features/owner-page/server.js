// owner-page: one page only the app's owner can open, made from what the app declares here: lists
// to look after (orders, members, products) and the words, prices and pictures on the app's page.
// (The page itself: features/owner-page/client.js, which also says how it is styled.)
//
// 1. In server.js, above `const routes`. The owner sees and changes what is declared, nothing else:
//
//   const ownerPage = require('./features/owner-page/server');
//   const edit = (fn) => store.oneAtATime(() => store.write('orders', fn(store.read('orders'))));
//   ownerPage.section({
//     id: 'orders', title: 'Orders',
//     fields: [                                             // the first one names the row in the list
//       { name: 'customer', label: 'Customer', kind: 'text', required: true, max: 80 },
//       { name: 'total', label: 'Total', kind: 'money', currency: 'USD' },
//       { name: 'at', label: 'Placed', kind: 'date', readOnly: true },
//     ],
//     list: () => store.read('orders').reverse(),           // every row, each with an id, in the order to show
//     add: (values) => edit((rows) => [...rows, { id: crypto.randomUUID(), at: Date.now(), ...values }]),
//     change: (id, values) => edit((rows) => rows.map((r) => (r.id === id ? { ...r, ...values } : r))),
//     remove: (id) => edit((rows) => rows.filter((r) => r.id !== id)),
//     actions: [{ id: 'paid', label: 'Mark paid', when: (row) => !row.paid,   // confirm: 'Sure?' asks first
//       run: (id) => edit((rows) => rows.map((r) => (r.id === id ? { ...r, paid: true } : r))) }],
//   });
//   ownerPage.content({                                     // `value` = the same words as in the page
//     'hero.title': { label: 'Headline', kind: 'text', value: 'Fresh bread, every day' },
//     'price.loaf': { label: 'A loaf', kind: 'money', currency: 'USD', value: 4.5 },
//   });
//
//   ownerPage.read('price.loaf') in server code gives what the owner saved, else `value`. Charge that, not a copy.
//
// 2. In the page. The content is public: never declare a secret there.
//
//   <script src="/api/owner-page/content.js"></script>      in <head>: saved content is in place before it is drawn
//   <h1 data-vk-content="hero.title">Fresh bread, every day</h1>
//   <img data-vk-content="hero.photo" src="/bread.jpg">     a picture sets src, a link on an <a> sets href,
//                                                           a yesno shows or hides its element
//   <span data-vk="owner-page" data-link="Owner"></span>    a button for the owner. Everyone else gets data-link as a
//                                                           small link to the owner sign-in (footer or settings page);
//                                                           leave data-link out and they get nothing at all
//
// Leave out add, change or remove and that button is not there; actions too. `change` gets only the values that changed.
// Throw Object.assign(new Error('That size is sold out'), { status: 400 }) to tell the owner why not: only when nothing was done.
// A status of 500 or more, or any other error, means it may have been done: the owner is told to look before it is tried again.
// They may be async. When list, when and the change itself answer at once, as above, the look at the row and the change are one
// turn of store.oneAtATime: nothing else that saves that way comes between them. What has to wait (an email, a database) runs on
// until it is over, however long: until then the section takes no other change, from either copy of the app a deploy runs.
// Kinds: text, long, number, money, date ('YYYY-MM-DD'; readOnly also takes a time), yesno, choice (options: ['S', 'M'] or
// [{ value, label }]), image and link (https://... or /path, never http). Also: required, readOnly, min, max (the
// most characters, or the biggest number), and cents: true for money the app keeps in cents.
// Another language: write the labels in it, and ownerPage.words({ save: 'Speichern', ... }) for WORDS below.
//
// Every route but content.js answers only the owner, by the starter's own ownerOnly. A change carries the version of
// the row the owner was looking at, and is refused when the row has changed since. Content is saved in lib/data/owner-page/.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const guard = require('./guard');

const WORDS = {
  open: 'Owner page', title: 'Owner page', close: 'Close', content: 'Page content', add: 'Add', save: 'Save', saving: 'Saving…',
  saved: 'Saved', done: 'Done', remove: 'Delete', removeAsk: 'Delete “{name}”? This cannot be undone.', removed: 'Deleted', back: 'Back',
  cancel: 'Cancel', search: 'Search', count: '{count} in all', empty: 'Nothing here yet', none: 'Nothing matches that search', page: 'Page {page} of {pages}',
  before: 'Previous', after: 'Next', loading: 'Loading…', again: 'Try again', unsaved: 'You have changes that are not saved.', leave: 'Leave without saving',
  stay: 'Keep editing', same: 'Nothing was changed', yes: 'Yes', no: 'No', now: 'Saved there now: {value}', original: 'Put back the original', noPicture: 'No picture at that address',
  ended: 'Your owner sign-in has ended, so this was not done.', signIn: 'Sign in again', offline: 'No connection, so this may not be done yet. Try again: it is never done twice.',
  still: 'The app is still working on the last change here. Give it a moment, then try again: it is never done twice.', unsure: 'An earlier try may have gone through. Look at how it is now before you try again.',
  needed: 'Fill this in', tooLong: 'At most {max} characters', number: 'Enter a number', range: 'From {min} to {max}', least: 'At least {min}', most: 'At most {max}', date: 'Enter a real date',
  choice: 'Pick one from the list', address: 'Enter an address that starts with https://', wrong: 'That does not fit here', notHere: 'That cannot be done here', gone: 'This is no longer there. It may have been deleted.',
  changed: 'This was changed since you opened it, so nothing was saved. Here is how it is now. Check it and try again.', broke: 'The app could not do that. Look at the list to see if it was saved.', noList: 'The app could not load this.',
};

const PAGE = 20;               // rows on one page; a longer list also gets the search box
const MAX_BODY = 512 * 1024;
const WAIT_MS = 20 * 1000;     // how long the owner waits for one of the app's own functions
const TURN_MS = 10 * 1000;     // and for another change of the same section to be over
const KEPT = 400;              // the newest tries kept, so that trying again never does a thing twice
const FRESH_MS = 2000;         // saved content is read again after this (two copies of the app run during a deploy)
const BIG = 1e12;              // the limit of a number the app sets no limit for
const KINDS = ['text', 'long', 'number', 'money', 'date', 'yesno', 'choice', 'image', 'link'];
const FIELD_KEYS = ['name', 'label', 'kind', 'required', 'readOnly', 'min', 'max', 'options', 'currency', 'cents', 'value'];
const SECTION_KEYS = ['id', 'title', 'fields', 'list', 'add', 'change', 'remove', 'actions'];
const CONTENT_KEY = /^[A-Za-z0-9-]{1,40}(\.[A-Za-z0-9-]{1,40}){0,3}$/;
const CONTENT_JS = fs.readFileSync(path.join(__dirname, 'content.js'), 'utf8');
const JS = { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' };

const sections = new Map();
const isNumber = (f) => f.kind === 'number' || f.kind === 'money';
const tell = (word, vars = {}) => WORDS[word].replace(/\{(\w+)\}/g, (all, name) => (name in vars ? String(vars[name]) : all));
// A mistake in a declaration stops the app at boot with a sentence that names it.
const mistake = (what) => { throw new Error(`owner-page: ${what}`); };
const onlyKeys = (thing, allowed, where) => { for (const k of Object.keys(thing)) if (!allowed.includes(k)) mistake(`${where} has "${k}". It takes: ${allowed.join(', ')}`); };

// ── What the app declares ───────────────────────────────────────────────────
function field(spec, where) {
  if (!spec || typeof spec !== 'object') mistake(`${where} is not a field`);
  onlyKeys(spec, FIELD_KEYS, where);
  const f = { ...spec };
  if (!KINDS.includes(f.kind)) mistake(`${where} has the kind "${f.kind}". Use one of: ${KINDS.join(', ')}`);
  if (typeof f.label !== 'string' || !f.label.trim()) mistake(`${where} needs a label`);
  if (f.kind === 'choice') {
    f.options = (Array.isArray(f.options) ? f.options : []).map((o) => (o && typeof o === 'object' ? { value: String(o.value), label: String(o.label || o.value) } : { value: String(o), label: String(o) }));
    if (!f.options.length) mistake(`${where} needs options: a list to pick from`);
  }
  if (f.kind === 'money') {
    f.currency = f.currency || 'USD';
    try { f.digits = new Intl.NumberFormat('en', { style: 'currency', currency: f.currency }).resolvedOptions().maximumFractionDigits; } catch { mistake(`${where}: "${f.currency}" is not a currency, like "USD"`); }
  }
  for (const k of ['min', 'max']) if (f[k] !== undefined && !Number.isFinite(f[k])) mistake(`${where}: ${k} must be a number`);
  if (isNumber(f)) Object.assign(f, { min: f.min ?? (f.kind === 'money' ? 0 : -BIG), max: f.max ?? BIG });
  else f.max = f.max ?? (f.kind === 'long' ? 5000 : f.kind === 'text' ? 200 : 2000);
  return f;
}

/** Declare one list. See the top of this file. */
function section(spec) {
  const where = `section "${spec && spec.id}"`;
  if (!spec || !/^[a-z][a-z0-9-]{0,39}$/.test(spec.id || '') || spec.id === 'content') mistake(`${where} needs an id of a-z, 0-9 and "-" ("content" is taken)`);
  onlyKeys(spec, SECTION_KEYS, where);
  if (sections.has(spec.id)) mistake(`${where} is declared twice`);
  if (typeof spec.title !== 'string' || !spec.title.trim()) mistake(`${where} needs a title`);
  if (typeof spec.list !== 'function') mistake(`${where} needs list: a function that gives its rows`);
  for (const k of ['add', 'change', 'remove']) if (spec[k] !== undefined && typeof spec[k] !== 'function') mistake(`${where}: ${k} must be a function`);
  if (!Array.isArray(spec.fields) || !spec.fields.length) mistake(`${where} needs fields`);
  const fields = spec.fields.map((f) => field(f, `${where}, field "${f && f.name}"`));
  for (const f of fields) if (!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(f.name || '') || f.name === 'id' || fields.filter((o) => o.name === f.name).length > 1) mistake(`${where}: "${f.name}" cannot name a field, or names two`);
  const actions = spec.actions || [];
  for (const a of actions) if (a && actions.filter((o) => o && o.id === a.id).length > 1) mistake(`${where}: two actions have the id "${a.id}"`);
  for (const a of actions) if (!a || typeof a.id !== 'string' || typeof a.label !== 'string' || typeof a.run !== 'function' || (a.when !== undefined && typeof a.when !== 'function')) mistake(`${where}: an action needs an id, a label and run, and may have when and confirm`);
  sections.set(spec.id, { ...spec, fields, actions });
}

const declared = new Map(); // content key -> its field, `value` being the original
/** Declare the words, prices and pictures the owner may change on the app's own page. */
function content(keys) {
  for (const [key, spec] of Object.entries(keys || {})) {
    const where = `content "${key}"`;
    if (!CONTENT_KEY.test(key) || declared.has(key)) mistake(`${where} needs a name of its own, like "hero.title"`);
    const f = field({ ...spec, name: key }, where);
    if (f.value === undefined || (isNumber(f) && !Number.isFinite(f.value))) mistake(`${where} needs a value of its kind: what the page says now`);
    try { f.value = clean({ ...f, required: false }, shown(f, f.value)); } catch (err) { mistake(`${where}: its value does not fit (${err.message})`); }
    declared.set(key, f);
  }
}

/** Put the page's own words in another language: words({ save: 'Speichern' }). */
function words(given) {
  onlyKeys(given, Object.keys(WORDS), 'words');
  for (const k of Object.keys(given)) WORDS[k] = String(given[k]);
}

// ── Values ──────────────────────────────────────────────────────────────────
/** What the owner's page is sent for one value of a row. Money goes in its main unit. */
function shown(f, v) {
  if (f.kind === 'yesno') return v === true || v === 1;
  if (isNumber(f)) {
    const n = v === null || v === undefined || v === '' ? NaN : Number(v);
    return Number.isFinite(n) ? (f.cents ? n / 10 ** f.digits : n) : null;
  }
  if (v === null || v === undefined) return '';
  if (f.kind === 'date') {
    const at = typeof v === 'number' || v instanceof Date ? new Date(v) : null;
    const text = at ? (Number.isNaN(at.getTime()) ? '' : at.toISOString()) : String(v);
    return f.readOnly ? text : text.slice(0, 10);
  }
  if (Array.isArray(v)) return v.filter((x) => typeof x !== 'object').join(', ');
  return typeof v === 'object' ? '' : String(v);
}

/** https://somewhere, or a /path that is still on the app's own address once it is read as one. */
function address(v) {
  if (!/^(https:\/\/[^\s/\\]|\/(?![/\\]))\S*$/i.test(v) || !URL.canParse(v, 'https://a.example')) return false;
  const at = new URL(v, 'https://a.example');
  return v.startsWith('/') ? at.origin === 'https://a.example' : at.protocol === 'https:';
}

/** What the owner sent for one field, as the app keeps it. Throws a 400 that starts with the field's label. */
function clean(f, raw) {
  const say = (word, vars) => { throw guard.fail(400, `${f.label}: ${tell(word, vars)}`); };
  if (f.kind === 'yesno') return typeof raw === 'boolean' ? raw : say('wrong');
  if (isNumber(f)) {
    if (raw === null) return f.required ? say('needed') : null;
    if (typeof raw !== 'number' || !Number.isFinite(raw)) say('number');
    if (raw < f.min || raw > f.max) say(f.min > -BIG && f.max < BIG ? 'range' : raw < f.min ? 'least' : 'most', f);
    if (f.kind === 'number') return raw;
    const least = Math.round(raw * 10 ** f.digits);
    return f.cents ? least : least / 10 ** f.digits;
  }
  if (typeof raw !== 'string') say('wrong');
  let v = raw.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
  if (f.kind !== 'long') v = v.replace(/\s+/g, ' ');
  if (!v) return f.required ? say('needed') : '';
  if (v.length > f.max) say('tooLong', f);
  if (f.kind === 'date' && (!/^\d{4}-\d\d-\d\d$/.test(v) || Number.isNaN(Date.parse(v)) || new Date(v).toISOString().slice(0, 10) !== v)) say('date');
  if (f.kind === 'choice' && !f.options.some((o) => o.value === v)) say('choice');
  if ((f.kind === 'image' || f.kind === 'link') && !address(v)) say('address');
  return v;
}

/** The values of a save: only declared names that may be edited, each checked. */
function valuesFrom(s, given, adding) {
  if (!given || typeof given !== 'object' || Array.isArray(given)) throw guard.fail(400, tell('notHere'));
  const open = s.fields.filter((f) => !f.readOnly);
  const unknown = Object.keys(given).find((k) => !open.some((f) => f.name === k));
  if (unknown !== undefined) throw guard.fail(400, `${tell('notHere')}: ${unknown.slice(0, 40)}`);
  const out = {};
  for (const f of open) {
    if (Object.hasOwn(given, f.name)) out[f.name] = clean(f, given[f.name]);
    else if (adding) out[f.name] = clean(f, f.kind === 'yesno' ? false : isNumber(f) ? null : '');
  }
  return out;
}

// ── The app's own functions, called with care ───────────────────────────────
/**
 * A problem in one of them is logged, and only that call fails. An error with a status is the app's own words.
 * `unsure`: the change may have been made all the same. Only a refusal (4xx) says that nothing was done.
 */
function broke(s, what, err) {
  const reading = what === 'list' || what === 'when';
  const { status } = err || {};
  if (Number.isInteger(status) && status >= 400 && status < 500) return err;
  if (Number.isInteger(status) && status >= 500 && status < 600) return Object.assign(guard.fail(status, err.message), { unsure: !reading });
  console.error(`[features] owner-page: "${what}" of section "${s.id}" failed:`, (err && err.message) || err);
  return Object.assign(guard.fail(500, tell(reading ? 'noList' : 'broke')), { unsure: !reading });
}
/** What `work` gives, or the error `late` makes when that takes too long. The work itself goes on. */
function inTime(work, late) {
  let timer;
  return Promise.race([work, new Promise((_, no) => { timer = setTimeout(() => no(late()), WAIT_MS); })]).finally(() => clearTimeout(timer));
}
/** Run one that only reads. */
async function ask(s, what, fn) {
  try { return await inTime(fn(), () => new Error(`it took over ${WAIT_MS / 1000} seconds`)); } catch (err) { throw broke(s, what, err); }
}
/** The app's list, if it is one the page can use: with two rows of one id, a change could reach the wrong one. */
function usable(rows) {
  if (!Array.isArray(rows) || rows.some((r) => !r || (typeof r.id !== 'string' && typeof r.id !== 'number'))) throw new Error('it must give a list of rows, each with an id');
  const seen = new Set();
  for (const { id } of rows) if (seen.has(String(id))) throw new Error(`two rows have the id "${id}"`); else seen.add(String(id));
  return rows;
}
const rowsOf = (s) => ask(s, 'list', async () => usable(await s.list()));

/** A row as the owner's page gets it: declared fields only, and a version made from exactly what it shows. */
function view(s, row) {
  const values = {};
  for (const f of s.fields) values[f.name] = shown(f, row[f.name]);
  const version = crypto.createHash('sha256').update(JSON.stringify(values)).digest('hex').slice(0, 24);
  return { id: String(row.id), version, values };
}
const withActions = (s, row) => ask(s, 'when', async () => {
  const can = [];
  for (const a of s.actions) if (!a.when || await a.when(row)) can.push(a.id);
  return { ...view(s, row), can };
});

// ── A change: one at a time in a section, against the row as it is, and never twice ──
/** The row a change is about; refused when it is gone, or is not what the owner was looking at. */
function rowIn(s, rows, body) {
  const row = usable(rows).find((r) => String(r.id) === body.id);
  if (!row) throw guard.fail(404, tell('gone'));
  if (body.version !== view(s, row).version) throw guard.fail(409, tell('changed'));
  return row;
}
const waits = (v) => !!v && typeof v.then === 'function';
const locked = (fn) => (appStore.oneAtATime ? appStore.oneAtATime(fn) : fn());

/** Check the row and make the change. All of it is one turn of the store when the app's functions answer at once. */
async function make(s, body, { what, when, call }, begin) {
  let now = 'list'; // which of the app's functions is running, for the log
  const changed = () => guard.fail(409, tell('changed'));
  const go = (row) => { now = what; begin(); return call(row); };
  try {
    if (body.id === undefined) return await go();
    const step = locked(() => {
      const rows = s.list();
      if (waits(rows)) return { rows };
      const row = rowIn(s, rows, body);
      now = 'when';
      const may = !when || when(row);
      if (waits(may)) return { row, may };
      if (!may) throw changed();
      return { row, made: go(row) };
    });
    if ('made' in step) return await step.made;
    const row = step.row || rowIn(s, await step.rows, body);
    now = 'when';
    if (when && !(await (step.may || when(row)))) throw changed();
    return await go(row);
  } catch (err) {
    throw broke(s, now, err);
  }
}

const TURNS = path.join(guard.DATA_DIR, 'owner-page');
/**
 * This section's turn to change something. The disk gives it to one change at a time, whichever copy of
 * the app it is in, and takes it back when that change is over or its copy is gone. Returns what ends it.
 */
async function turnOf(s) {
  const { DatabaseSync } = require('node:sqlite');
  let lock;
  const until = Date.now() + TURN_MS;
  try {
    fs.mkdirSync(TURNS, { recursive: true });
    lock = new DatabaseSync(path.join(TURNS, `${s.id}.turn`)); // an empty file, only ever locked
    lock.exec('PRAGMA busy_timeout = 0');
    for (;;) {
      try { lock.exec('BEGIN IMMEDIATE'); return () => lock.close(); } catch (err) {
        if ((err.errcode & 255) !== 5) throw err; // 5: another change has it
        if (Date.now() > until) throw guard.fail(504, tell('still'));
      }
      await new Promise((r) => setTimeout(r, 40));
    }
  } catch (err) {
    if (lock) lock.close();
    if (err.status) throw err;
    console.error(`[features] owner-page: no turn to change section "${s.id}":`, err.message);
    throw guard.fail(503, 'Unavailable for a moment, so nothing was saved. Try again shortly.');
  }
}

const hash = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 40);
/** Run a change once. The page sends the same `once` again when it never heard how a try ended. */
async function oneTry(s, { once, ...body }, run) {
  if (once === undefined) return run(() => {});
  if (typeof once !== 'string' || !/^[A-Za-z0-9-]{16,64}$/.test(once)) throw guard.fail(400, tell('notHere'));
  const tries = guard.records(appStore, 'owner-page', 'tries');
  const name = hash(`${s.id} ${once}`);
  const what = hash(JSON.stringify(body));
  const before = tries.read(name);
  if (before) { if (before.done && before.what === what) return before.done; throw guard.fail(409, tell('unsure')); }
  let begun = false;
  try {
    const done = (await run(() => { tries.write(name, { what }); begun = true; })) || {};
    try { tries.write(name, { what, done }); } catch (err) { console.error('[features] owner-page: a finished change could not be noted:', err.message); }
    return done;
  } catch (err) {
    if (begun && !err.unsure) tries.remove(name); // the app said no: nothing was done
    throw err;
  } finally {
    if (begun) try { const all = tries.names().length; if (all > KEPT) for (const old of tries.oldest(all - KEPT)) tries.remove(old); } catch { /* the next one tidies up */ }
  }
}

const plain = (text) => String(text).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
function matches(s, row, wanted) {
  const text = plain(s.fields.map((f) => {
    const v = shown(f, row[f.name]);
    return f.kind === 'choice' ? (f.options.find((o) => o.value === v) || { label: v }).label : f.kind === 'yesno' ? '' : v ?? '';
  }).join('\n'));
  return wanted.every((w) => text.includes(w));
}

// ── The page's content ──────────────────────────────────────────────────────
let appStore = null;
let cached = null; // { at, all }
const file = () => guard.records(appStore, 'owner-page');
/** Every value the owner saved, by key. A file that is there but cannot be read is a 503, never "nothing saved". */
function saved() {
  if (!cached || Date.now() - cached.at > FRESH_MS) cached = { at: Date.now(), all: file().read('content') || {} };
  return cached.all;
}
const own = (f, all) => { // the saved value, if it is there and still of the declared kind
  const v = Object.hasOwn(all, f.name) ? all[f.name] : undefined;
  return typeof v === (f.kind === 'yesno' ? 'boolean' : isNumber(f) ? 'number' : 'string') ? v : undefined;
};

/** What the owner saved for a content key, else the declared value. */
function read(key) {
  const f = declared.get(key);
  if (!f) mistake(`content "${key}" is not declared`);
  return own(f, saved()) ?? f.value;
}

function saveContent(values) {
  const save = () => {
    const all = { ...file().read('content') };
    for (const [key, v] of Object.entries(values)) if (v === declared.get(key).value || v === null) delete all[key]; else all[key] = v;
    file().write('content', all);
  };
  cached = null;
  locked(save);
}

/** The content as one more section, with one row that is all of it. */
const contentSection = () => ({
  id: 'content', title: tell('content'), single: true, fields: [...declared.values()], actions: [], change: (id, values) => saveContent(values),
  list: () => { cached = null; return [{ id: 'content', ...Object.fromEntries([...declared.keys()].map((k) => [k, read(k)])) }]; },
});
/** These keys as they are now, for the page behind the owner's: what was saved, not what was typed. */
const contentNow = (keys) => Object.fromEntries(keys.map((k) => [k, declared.get(k)]).map(([k, f]) => [k, { kind: f.kind, value: shown(f, read(k)), currency: f.currency }]));

/** For everyone: what the owner saved, by key, with what the page needs to write it down. */
function publicContent() {
  const out = {};
  for (const f of declared.values()) {
    const v = own(f, saved());
    if (v !== undefined) out[f.name] = { kind: f.kind, value: shown(f, v), currency: f.currency };
  }
  return out;
}

// ── Routes ──────────────────────────────────────────────────────────────────
function sectionOf(id) {
  const s = id === 'content' && declared.size ? contentSection() : sections.get(id);
  if (!s) throw guard.fail(404, tell('notHere'));
  return s;
}

function routes(ctx) {
  const { json, ownerOnly } = ctx;
  appStore = ctx.store;
  const query = (req, name) => new URL(req.url, 'http://x').searchParams.get(name) || '';
  const forOwner = (handler) => ownerOnly(guard.answer(json, async (req, res) => json(res, await handler(req), 200, guard.PRIVATE)));
  const post = (handler) => forOwner(async (req) => {
    const body = await guard.readSmall(req, MAX_BODY);
    if (appStore.isReadOnly && appStore.isReadOnly()) throw guard.fail(403, 'Look only: nothing is saved while the agent is looking as the owner');
    const s = sectionOf(body.section);
    const job = handler(s, body);
    const over = await turnOf(s);
    const work = oneTry(s, body, async (begin) => { await make(s, body, job, begin); return job.now && { now: job.now() }; }).finally(over);
    return { ok: true, ...(await inTime(work, () => {
      console.error(`[features] owner-page: "${job.what}" of section "${s.id}" is taking over ${WAIT_MS / 1000} seconds. Nothing else changes there until it is over`);
      work.catch(() => {});
      return guard.fail(504, tell('still'));
    })) };
  });
  const allowed = (fn) => { if (!fn) throw guard.fail(400, tell('notHere')); };

  return {
    'GET /api/owner-page/content.js': (req, res) => {
      let now = {};
      try { now = publicContent(); } catch (err) { if (!err.status) throw err; /* logged: the page keeps its own words */ }
      res.writeHead(200, JS);
      res.end(`window.vkSavedContent=${JSON.stringify(now).replace(/</g, '\\u003c')};\n${CONTENT_JS}`);
    },

    'GET /api/owner-page/about': forOwner(() => ({
      words: WORDS,
      sections: [...sections.values(), ...(declared.size ? [contentSection()] : [])].map((s) => ({
        id: s.id, title: s.title, single: !!s.single, fields: s.fields.map((f) => (s.single ? { ...f, value: shown(f, f.value) } : f)),
        add: !!s.add, change: !!s.change, remove: !!s.remove, actions: s.actions.map(({ id, label, confirm }) => ({ id, label, confirm })),
      })),
    })),

    'GET /api/owner-page/rows': forOwner(async (req) => {
      const s = sectionOf(query(req, 'section'));
      const every = await rowsOf(s);
      const wanted = plain(query(req, 'find').slice(0, 100)).split(/\s+/).filter(Boolean);
      const found = wanted.length ? every.filter((r) => matches(s, r, wanted)) : every;
      const pages = Math.max(1, Math.ceil(found.length / PAGE));
      const page = Math.min(pages, Math.max(1, Math.floor(Number(query(req, 'page'))) || 1));
      const rows = [];
      for (const r of found.slice((page - 1) * PAGE, page * PAGE)) rows.push(await withActions(s, r));
      return { rows, page, pages, count: found.length, search: every.length > PAGE };
    }),

    'GET /api/owner-page/row': forOwner(async (req) => {
      const s = sectionOf(query(req, 'section'));
      const row = (await rowsOf(s)).find((r) => String(r.id) === query(req, 'id'));
      if (!row) throw guard.fail(404, tell('gone'));
      return withActions(s, row);
    }),

    'POST /api/owner-page/save': post((s, body) => {
      const adding = body.id === undefined;
      allowed(adding ? s.add : s.change);
      const values = valuesFrom(s, body.values, adding);
      if (adding) return { what: 'add', call: () => s.add(values) };
      return { what: 'change', call: (row) => s.change(row.id, values, row), now: s.single && (() => contentNow(Object.keys(values))) };
    }),

    'POST /api/owner-page/remove': post((s, body) => {
      allowed(s.remove);
      return { what: 'remove', call: (row) => s.remove(row.id, row) };
    }),

    'POST /api/owner-page/act': post((s, body) => {
      const action = s.actions.find((a) => a.id === body.action);
      allowed(action);
      return { what: `action ${action.id}`, when: action.when, call: (row) => action.run(row.id, row) };
    }),
  };
}

module.exports = { section, content, words, read, routes };
