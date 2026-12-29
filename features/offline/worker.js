// offline, the part that lives on the phone, served at /sw.js. The network is always asked first: what
// was saved is shown only when it fails, gives nothing for PATIENCE, or says that the app is AWAY. After every page load from the
// network it asks the app whether the switch is still on; if not, it deletes what it kept and goes.
// If the app's own public/sw.js handles pushes ('push', 'notificationclick'), copy those two handlers to
// the end of this file: while this switch is on, this file is the app's only worker. That one takes over again
// when the switch goes off, perhaps before this one heard of it, so it deletes the three below as it starts.
'use strict';

// Never kept: the owner's, who is signed in, who is in a call right now, and what the others in a room do (it is live, and it is theirs).
// Add the start of any address whose answer must not stay on a phone.
// This list decides, not Cache-Control: no-store. The starters send that with every person's own answers, and those are what this switch is for.
const NEVER = [/^\/vk-owner/, /^\/api\/owner/, /^\/api\/(offline|calls|rooms\/wait|auth|sign-?(in|up|out)|log-?(in|out)|sessions?|me)(\/|$)/i];
const PATIENCE = 8000;             // ms without an answer before the saved copy is shown
const LONGEST = 30000;             // ms, all in all, before the saved copy is shown, or a page with none says that there is no connection
const MOST = 300;                  // files and answers kept
const OLDEST = 30 * 864e5;         // ms one is kept
const LARGEST = 5 * 1024 * 1024;   // bytes
const HEARD = 60000;               // ms before the app is asked again who this is
const [FILES, ANSWERS, WORDS] = ['vk-offline-files', 'vk-offline-answers', 'vk-offline-words'];
const ALL = [FILES, ANSWERS, WORDS];
const MARK = '-shut';             // an empty cache of this name beside one of those: it is to be deleted, and is not to be read
const GONE = [401, 403, 404, 410];
const AWAY = [502, 503, 504];     // the hosting's word, or the app's, that the app cannot be reached now: as good as no connection
const KNOWN = /^(visitor|owner)$/;
const PLAIN = { lang: 'en', dir: 'ltr', title: 'No connection', text: 'This page was not opened on this device before, so there is no saved copy of it.', again: 'Try again', home: 'Go to the start page' };

let left = false;   // the switch is off: nothing is touched any more
let era = 0;        // goes up when saved copies are deleted, and when the owner signs in or out: what was asked for before that is not kept after it
let closed = 0;     // how many times the owner is signing in or out right now
const owed = new Set(); // what is to be deleted: until it is gone nothing in it is shown and nothing is put there. Tried again at every event, and by the next worker, which knows it by its MARK
const woke = Promise.all(ALL.map(async (name) => { if (await caches.has(name + MARK).catch(() => true)) owed.add(name); }));
const barred = (name) => owed.has(name) || (name === ANSWERS && closed > 0);
let heard = null;   // { at, answer, said }: what the app said since the last page load
let probe = 0;      // goes up each time the app is asked, or is to be asked anew: an answer to an older question counts for nothing
const anew = () => { heard = null; probe += 1; };
let sent = 0;       // how many requests went out: each gets its number
const newest = new Map(); // where something is kept -> the number of the request that last had a say there: one sent before it changes nothing
const refused = new Map(); // where something is kept -> the number of the request the app refused there: from that moment on it is not shown, however long the deleting takes
let quiet = 0;      // when the network last gave nothing for PATIENCE: right after that the next ones get a second
let line = woke;
const turn = (fn) => (line = line.then(() => fn(), () => fn())); // one change of the storage at a time
const stale = new Map(); // a page's id -> Map(address -> when what it shows from there was saved)

/** 'visitor', 'owner', 'off', or '' when the app said nothing: no connection, waking up, or in trouble. */
function ask() {
  if (!heard || Date.now() - heard.at > HEARD) {
    const mine = heard = { at: Date.now() };
    mine.answer = hear(probe += 1);
    mine.answer.then((said) => { mine.said = said; if (!said && heard === mine) heard = null; });
  }
  return heard.answer;
}
async function hear(mine) {
  let res;
  let said = null;
  try {
    res = await fetch('/api/offline/on', { cache: 'no-store' });
    const text = await res.text();
    try { said = JSON.parse(text); } catch { /* a page: not this module */ }
  } catch { return ''; }
  if (mine !== probe) return ask(); // a page was opened since, or somebody signed in or out: the switch may be on again
  if (res.status >= 500 || res.status === 429) return ''; // the waking page and its JSON are a 503; a 429 is only "too many at once"
  if (res.status === 200 && said && said.offline === true) {
    if (said.owner === false) return 'visitor';
    if (await caches.has(ANSWERS).catch(() => false)) await forget([ANSWERS]); // from before the owner signed in: not theirs
    return 'owner';
  }
  await leave().catch(() => {});
  return 'off';
}

/** Delete what is owed, one mark ahead of each: a phone that stops halfway, or would not delete, shows nothing of it later. */
async function clear() {
  await Promise.all([...owed].map(async (name) => {
    await caches.open(name + MARK).catch(() => {});
    try {
      await caches.delete(name);
      await caches.delete(name + MARK);
      owed.delete(name);
    } catch { /* the storage would not */ }
  }));
}
const drain = () => turn(clear);
/** Delete these. From the first moment on nothing in them is shown, however long the deleting takes. False when the storage would not. */
async function forget(names) {
  era += 1;
  for (const name of names) owed.add(name);
  await drain();
  return !names.some((name) => owed.has(name));
}
/** All of it goes, and what the app last said about this browser: a sign-in or sign-out is what makes a page ask for this. */
const wipe = () => { stale.clear(); anew(); return forget(ALL); };

/** The owner signs in or out, or changes something: sent on as it is. */
async function change(request) {
  era += 1;
  closed += 1;
  anew();
  try { return await fetch(request); } finally {
    anew();
    await forget([ANSWERS]);
    closed -= 1;
  }
}

async function leave() {
  if (left) return;
  left = true;
  if (!await wipe()) { // the storage would not: this worker stays, shows none of it, and asks and tries again at the next page load
    left = false;
    heard = heard || { at: Date.now(), answer: Promise.resolve('off'), said: 'off' };
    return;
  }
  if (!left) return; // a page said meanwhile that the switch is on
  // Fetch /sw.js again: the app's own one, if it has one, takes over from here. Signing off alone would not do: the
  // app registers the same address a moment later, and the browser would bring this worker back for it.
  const { registration } = self;
  await registration.update().catch(() => {});
  if (left && !registration.installing && !registration.waiting && !(self.serviceWorker && self.serviceWorker.state === 'redundant')) await registration.unregister();
}

/** Where an answer is kept: apart for each Authorization and x-* header, so for each person. */
async function place(request, url) {
  const own = [...request.headers].filter(([name]) => name === 'authorization' || name.startsWith('x-'));
  const sum = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(own)));
  const who = Array.from(new Uint8Array(sum), (b) => b.toString(16).padStart(2, '0')).join('');
  return `${url.origin}/vk-kept/${who}${url.pathname}${url.search}`;
}
const worth = (res) => res.status === 200 && res.type === 'basic' && !res.redirected
  && !/^text\/event-stream/i.test(res.headers.get('content-type') || '') && !(Number(res.headers.get('content-length')) > LARGEST);

/** The whole body, or null when it is too large. A connection lost halfway throws: half a file is never kept, nor shown. */
async function whole(res, piece = () => {}) {
  const reader = res.body.getReader();
  const parts = [];
  for (let size = 0; ;) {
    const { done, value } = await reader.read();
    if (done) return new Blob(parts);
    piece();
    size += value.length;
    if (size > LARGEST) { reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
}

/** A page or file as anybody gets it: no cookie goes along, and the browser's own copy is checked with the app first. */
async function anybodys(address, accept = '*/*') {
  const n = ++sent;
  const res = await fetch(address, { credentials: 'omit', cache: 'no-cache', headers: { accept } });
  if (!worth(res) && res.body) res.body.cancel().catch(() => {});
  return { n, res, body: worth(res) ? whole(res) : null };
}
/** The headers an answer is kept with. The rest is set by the clock or by how it traveled. */
const headers = (res) => JSON.stringify([...res.headers].filter(([name]) => !/^(date|age|vary|content-encoding|content-length|x-vk-saved)$/.test(name)));
async function same(one, two) {
  if (one.size !== two.size) return false;
  const [a, b] = (await Promise.all([one.arrayBuffer(), two.arrayBuffer()])).map((bytes) => new Uint8Array(bytes));
  return a.every((byte, i) => byte === b[i]);
}

/**
 * Save what came. Answers are apart for each person (place). Files are for whoever holds the phone, and nothing tells what a
 * cookie of one address did to this one: so what is saved is what anybody gets, asked for apart. Only when what came is, byte
 * for byte and header for header, what was saved that way before is nothing asked again.
 */
async function keep(key, personal, came, since) {
  const { n, res } = came;
  const body = came.body && await came.body;
  if (!body && (personal || !res.redirected) && res.type !== 'opaqueredirect') { // refused, gone, a stream or too large now; in trouble: the old one stays
    if (res.status === 200 || GONE.includes(res.status)) await drop(key, personal, n);
    return;
  }
  const known = await ask();
  if (!KNOWN.test(known) || (personal && known === 'owner')) return;
  const old = !personal && body && await saved(key, personal);
  if (old && headers(old) === headers(res) && await same(body, await old.blob())) await save(key, personal, { n, res: old, body }, since);
  else await save(key, personal, personal ? came : await anybodys(key, came.accept), since);
}

/** Is this request the newest that had a say about what is kept there? The one sent last decides, whichever is done last. */
function decides(key, n) {
  if (n < (newest.get(key) || 0)) return false;
  newest.set(key, n);
  return true;
}
/** Not there any more, or not for this visitor: from now on what was saved is not shown. */
function drop(key, personal, n) {
  if (n >= (newest.get(key) || 0) && n > (refused.get(key) || 0)) refused.set(key, n);
  return turn(async () => { if (decides(key, n)) await remove(personal ? ANSWERS : FILES, key, n); });
}
/** Is anything there now, it is from request n: only what was refused after that is still refused. */
const settled = (key, n) => { if (!(refused.get(key) > n)) refused.delete(key); };
/** Within a turn. When the storage would not delete this one, all beside it goes: that is marked, and tried until it works. */
async function remove(name, key, n) {
  try {
    if (await caches.has(name)) await (await caches.open(name)).delete(key);
    settled(key, n);
  } catch {
    owed.add(name);
    await clear();
  }
}

async function save(key, personal, { n, res, body: coming }, since) {
  const body = coming && await coming;
  if (!body) {
    if (res.status === 200 || GONE.includes(res.status) || res.type === 'opaqueredirect') await drop(key, personal, n); // too large by now, sent elsewhere, refused
    return;
  }
  const kept = new Headers(res.headers);
  for (const name of ['vary', 'content-encoding', 'content-length']) kept.delete(name);
  kept.set('x-vk-saved', String(Date.now()));
  const name = personal ? ANSWERS : FILES;
  await turn(async () => {
    if (left || since !== era || barred(name) || !decides(key, n)) return;
    const cache = await caches.open(name);
    const put = () => cache.put(key, new Response(body, { status: 200, headers: kept })).then(() => settled(key, n));
    try { await put(); } catch { // the storage is full: make room once, and rather nothing than an old copy beside new ones
      await sweep(MOST / 3).then(put).catch(() => remove(name, key, n));
    }
    const counts = await Promise.all([FILES, ANSWERS].map(async (name) => ((await caches.has(name)) ? (await (await caches.open(name)).keys()).length : 0)));
    if (counts[0] + counts[1] > MOST) await sweep(MOST * 0.9);
  });
}

/** Delete what is too old, then what is over `most`: answers and pictures first, the app's own pages, styles and scripts last. */
async function sweep(most) {
  const all = [];
  for (const name of [FILES, ANSWERS]) {
    if (!(await caches.has(name))) continue;
    const cache = await caches.open(name);
    all.push(...await Promise.all((await cache.keys()).map(async (key) => {
      const { headers } = (await cache.match(key)) || new Response();
      return { cache, key, at: Number(headers.get('x-vk-saved')), app: name === FILES && /html|css|script|font/.test(headers.get('content-type')) };
    })));
  }
  all.sort((a, b) => b.app - a.app || b.at - a.at);
  for (const [i, { cache, key, at }] of all.entries()) if (i >= most || Date.now() - at > OLDEST) await cache.delete(key);
}

/** What is kept there, when it may be shown. */
async function saved(key, personal) {
  const name = personal ? ANSWERS : FILES;
  await woke;
  const hit = await caches.match(key, { cacheName: name }).catch(() => null);
  return hit && !barred(name) && !refused.has(key) && Date.now() - Number(hit.headers.get('x-vk-saved')) < OLDEST ? hit : null;
}

/** Tell a page what it shows from the saved copies: when that was saved (the oldest answer, else the page itself), 0 for nothing. */
async function tell(id) {
  const client = await self.clients.get(id);
  const from = stale.get(id) || new Map();
  const answers = [...from].filter(([key]) => key).map(([, at]) => at);
  if (client) client.postMessage({ vkOffline: true, at: answers.length ? Math.min(...answers) : from.get('') || 0 });
}

/** The page for an address that was never opened on this phone. */
async function nothing(url) {
  await woke;
  const hit = await caches.match('/vk-kept/words', { cacheName: WORDS }).catch(() => null);
  const w = { ...PLAIN, ...(hit && !barred(WORDS) ? await hit.json() : {}) };
  for (const name of Object.keys(w)) w[name] = String(w[name]).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return new Response(`<!doctype html><html lang="${w.lang}" dir="${w.dir}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>${w.title}</title>
<style>:root{color-scheme:light dark}body{margin:0;min-height:100dvh;display:grid;place-content:center;justify-items:center;gap:1rem;box-sizing:border-box;padding:1.5rem;font:1rem/1.5 system-ui,sans-serif;text-align:center}h1{margin:0;font-size:1.375rem}p{margin:0;max-width:26rem}a,button{box-sizing:border-box;min-height:2.75rem;padding:.625rem 1.25rem;font:inherit;color:inherit}button{border:1px solid;border-radius:.625rem;background:none;font-weight:600;cursor:pointer}</style>
<h1>${w.title}</h1><p>${w.text}</p><button type="button" onclick="location.reload()">${w.again}</button>${url.pathname === '/' ? '' : `<a href="/">${w.home}</a>`}</html>`, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

async function answer(event, url, page) {
  const { request } = event;
  const personal = !page && (url.pathname.startsWith('/api/') || !request.destination); // not a picture, style or script: the app asked for data
  const id = page ? event.resultingClientId : event.clientId;
  const since = era;
  let pieces = 0;
  let latest = 0; // when the last piece came
  const end = performance.now() + LONGEST;
  const n = ++sent;
  const net = fetch(request).then((res) => {
    quiet = 0;
    latest = performance.now();
    if (page) anew(); // opening it may have signed somebody in or out
    const body = worth(res) ? whole(res.clone(), () => { pieces += 1; latest = performance.now(); }) : null;
    if (body) body.catch(() => {}); // looked at below, and in keep
    return { n, res, body, accept: request.headers.get('accept') || undefined };
  });
  const key = personal ? place(request, url) : Promise.resolve(url.href);
  const kept = net.then(async (came) => keep(await key, personal, came, since)).catch(() => {});
  event.waitUntil(net.then(async () => {
    await kept;
    if (page && KNOWN.test(await ask())) await turn(() => sweep(MOST));
  }).catch(() => {}));
  /** The saved copy. An answer only when nobody signed in or out, and nothing was deleted, since it was asked for. */
  const copy = async () => {
    const hit = await saved(await key, personal);
    return hit && !(personal && since !== era) ? hit : null;
  };
  /** 'here', 'lost', or 'slow' after so many ms. */
  const wait = (what, ms) => Promise.race([what.then(() => 'here', () => 'lost'), new Promise((r) => setTimeout(r, ms, 'slow'))]);

  let state = await wait(net, Date.now() - quiet < PATIENCE ? 1000 : PATIENCE);
  const first = state === 'here' ? await net : null;
  const isAway = first && AWAY.includes(first.res.status); // with nothing saved it is shown as it came
  let hit = first && !first.body && !isAway ? null : await copy();
  // A saved copy is at hand, so the new one is shown once all of it is here: a connection can die, or stop, after the first piece.
  // One that still comes after LONGEST is kept for the next time, and the saved one is shown now.
  if (first?.body && hit) {
    for (let before = -1; before !== pieces && performance.now() < end;) {
      before = pieces;
      state = await wait(first.body, Math.min(PATIENCE, end - performance.now()));
      if (state !== 'slow') break;
    }
    hit = state === 'here' ? null : await copy();
  }
  if (state === 'slow') quiet = Date.now();
  const from = stale.get(id);
  if (hit) {
    if (page || personal) stale.set(id, (from || new Map()).set(page ? '' : await key, Number(hit.headers.get('x-vk-saved'))));
    if (personal) tell(id);
    return hit;
  }
  if (page && !first && state === 'slow' && await wait(net, end - PATIENCE - performance.now()) !== 'here') state = 'lost'; // one that begins still has PATIENCE to go on
  const late = first || (state === 'lost' ? null : await net.catch(() => null));
  if (!late) return page ? nothing(url) : Response.error();
  // A page that began and then died, or stopped, says so too. One that still comes after all that time is shown as it comes.
  if (page && late.body) {
    state = await wait(late.body, end - performance.now());
    if (state === 'lost' || (state === 'slow' && performance.now() - latest >= PATIENCE)) return nothing(url);
  }
  // Refused: the page hears of it once what was saved there is gone. A worker that stops before that has told nobody, and the next one asks the app again.
  if (GONE.includes(late.res.status) && (personal || !late.res.redirected)) await kept;
  if (personal && from && from.delete(await key)) tell(id);
  return late.res;
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (left || url.origin !== self.location.origin) return;
  event.waitUntil(woke.then(() => owed.size && drain()));
  const page = request.mode === 'navigate';
  if (page || url.pathname.startsWith('/api/owner')) anew();
  if (request.method !== 'GET') { if (url.pathname.startsWith('/api/owner/')) event.respondWith(change(request)); return; }
  if (NEVER.some((n) => n.test(url.pathname)) || (page && url.pathname.startsWith('/api/')) || request.headers.has('range')
    || /event-stream/.test(request.headers.get('accept') || '') || (request.cache === 'only-if-cached' && request.mode !== 'same-origin')) return;
  event.respondWith(answer(event, url, page));
});

// From client.js: 'hello' when a page starts, 'clear' at sign-out. `files` are saved now, `words` are for the page above.
self.addEventListener('message', (event) => {
  const said = event.data || {};
  if (said.vkOffline !== 'hello' && said.vkOffline !== 'clear') return;
  if (left || (heard && !KNOWN.test(heard.said))) anew(); // the page has the switch on: what the app was asked before it opened may be from before that
  left = false;
  event.waitUntil((async () => {
    await woke;
    if (owed.size) await drain();
    const done = said.vkOffline === 'hello' || await wipe();
    if (event.ports[0]) event.ports[0].postMessage(done);
    tell(event.source.id);
    const since = era;
    if (!KNOWN.test(await ask())) return;
    await turn(async () => { if (since === era && !barred(WORDS)) await (await caches.open(WORDS)).put('/vk-kept/words', new Response(JSON.stringify(said.words))); }).catch(() => {});
    await Promise.all((said.files || []).slice(0, 100).map(async (address) => {
      const url = new URL(address, self.location.origin);
      if (url.origin !== self.location.origin || url.pathname.startsWith('/api/') || NEVER.some((n) => n.test(url.pathname))) return;
      await save(url.href, false, await anybodys(url.href), since);
    }).map((one) => one.catch(() => {})));
  })());
});
