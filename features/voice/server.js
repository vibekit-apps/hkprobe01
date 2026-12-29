// voice, the server side: VibeKit's own speech, for a browser that cannot write down
// speech itself and for the better reading voice. How to use it: the top of client.js.
//
//   POST /api/voice/hear  { audio, lang? }  -> { text }    a recording of at most a minute, never saved
//   POST /api/voice/say   { text }          -> { audio }   an MP3, in the voice the app's owner picked
//
// Either can answer { why } instead: what the page says about it is in WORDS in client.js, in the page's language.
//
// Both are paid with the app OWNER's credits, so both are counted before VibeKit is
// asked, never past the numbers here, and given back when nothing was made. The same
// recording sent again within ten minutes (its answer was lost on the way) gets the same
// words, unpaid. When they are not here any more (it is later, VibeKit's own answer was lost, or
// the copy of the app that had them is gone) the answer is { why: 'lost' }: the page says that Try
// again counts as a new one, and only then sends { again: true }. Change the numbers a day here:
const CAPS = {
  hear: { person: 600, app: 6000, owner: 3600 },     // seconds of speech
  say: { person: 6000, app: 40000, owner: 20000 },   // characters of text; the same text again is free
};
// Saved in lib/data/voice/: days/<day>.json, how much was used that day (UTC), by hashed
// names only; said/<hash>.mp3, what was read aloud, so the same text is paid once (the
// oldest go first when ROOM is full, and all of them when the owner picks another voice);
// making/<hash>.json, a text being read right now; hearing/<hash>.json, that a recording was
// sent in the last day, never what was said.
//
// VIBEKIT_AI_URL and VIBEKIT_AI_TOKEN are in the deployed app's environment and stay here.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const guard = require('./guard');

const ADDRESS_TIMES = 3;            // without an account, one address gets this many people's worth
const PART_SECONDS = 61;            // the most one recording can count for: VibeKit takes a minute and lets half a second more through
const MAX_TEXT = 1500;              // the page sends a long text in parts
const MAX_AUDIO = 3 * 1024 * 1024;
const MAX_BODY = MAX_AUDIO * 4 / 3 + 1024;
const ROOM = 200 * 1024 * 1024;
const WAIT_MS = 95 * 1000;          // the platform itself takes up to 90 seconds
const TEN_MINUTES = 10 * 60 * 1000; // how long heard words are remembered, and how often the owner's voice is asked for
const DAY = 24 * 3600 * 1000;       // how long it is known that a recording was sent. The page sends none again by itself after 23 hours
const DEVICE_KEY = /^[A-Za-z0-9_-]{16,64}$/;
const AUDIO = /^data:[^,]{0,100};base64,([A-Za-z0-9+/]+={0,2})$/;
const UNSAFE = /refused|safety|moderat|not allowed by/i;
const SAID = path.join(guard.DATA_DIR, 'voice', 'said');
const VOICE = path.join(SAID, 'voice.txt'); // the voice all of them are in

// The starter's own accounts, if it still has them (the mobile starter's lib/auth.js).
let libAuth = null;
try {
  libAuth = require('../../lib/auth');
} catch (err) {
  if (!err || err.code !== 'MODULE_NOT_FOUND') console.error('[features] voice: lib/auth.js did not load, use is counted by device:', err && err.message);
}

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 32);
const daysOf = (ctx) => guard.records(ctx.store, 'voice', 'days');
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** What this caller's use is counted under. An address is saved only as a hash that changes daily. */
function countedAs(ctx, req, salt) {
  if (ctx.owner && ctx.owner.isOwner(req) && ctx.owner.sameOrigin(req)) return ['owner'];
  const user = typeof ctx.userFor === 'function' ? ctx.userFor(req) : libAuth && typeof libAuth.userFor === 'function' ? libAuth.userFor(req) : null;
  if (user && user.id) return ['app', `account-${sha(String(user.id))}`];
  const device = String(req.headers['x-vk-device'] || '');
  if (!DEVICE_KEY.test(device)) throw guard.fail(400, 'This device could not be recognised. Reload the page and try again.');
  return ['app', `device-${sha(device)}`, `address-${sha(salt + guard.clientKey(req))}`];
}

/** Count `want` for this caller, { settle(what it really took) }, or say who has less than that left: { why, left }. */
function take(ctx, req, type, want) {
  const days = daysOf(ctx);
  const name = new Date().toISOString().slice(0, 10);
  const add = (keys, n) => {
    const day = days.read(name) || {};
    const used = { ...day[type] };
    for (const key of keys) used[key] = Math.max(0, (used[key] || 0) + n);
    days.write(name, { ...day, [type]: used });
  };
  return ctx.store.oneAtATime(() => {
    let day = days.read(name);
    if (!day) {
      day = days.write(name, { salt: crypto.randomBytes(16).toString('hex') });
      for (const old of days.names()) if (Date.now() - Date.parse(old) > 3 * DAY) days.remove(old);
    }
    const keys = countedAs(ctx, req, day.salt);
    const cap = CAPS[type];
    const over = keys.map((key) => ({ why: key === 'app' ? 'all' : 'mine', left: (cap[key] || cap.person * (key.startsWith('address-') ? ADDRESS_TIMES : 1)) - ((day[type] || {})[key] || 0) }))
      .sort((a, b) => a.left - b.left)[0];
    if (over.left < want) return over;
    add(keys, want);
    return { settle: (used) => ctx.store.oneAtATime(() => add(keys, used - want)) };
  });
}

/** Ask VibeKit. Resolves to its answer, or to { why, free }: free when surely nothing was made or paid. */
async function platform(route, body, wait = WAIT_MS) {
  let res;
  let data = null;
  try {
    res = await fetch(process.env.VIBEKIT_AI_URL.replace(/\/+$/, '') + route, {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.VIBEKIT_AI_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(wait),
    });
    data = await res.json().catch((err) => { if (err && err.name === 'TimeoutError') throw err; return null; });
  } catch (err) {
    // Never the error's own text: it can carry the address.
    const code = (err && err.cause && err.cause.code) || (err && err.name) || 'error';
    console.error(`[features] voice: VibeKit's speech ${code === 'TimeoutError' ? 'took too long' : `could not be reached (${code})`}`); // words: no, for the log
    return { why: 'failed', free: /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN)$/.test(code) };
  }
  if (res.ok && data) return data;
  const said = String((data && data.error) || '');
  if (res.status === 401) console.error('[features] voice: VibeKit refused this app\'s token');
  const why = { 400: UNSAFE.test(said) ? 'refused' : 'failed', 401: 'setup', 402: 'credits', 403: 'setup', 404: 'setup', 429: /daily/i.test(said) ? 'limit' : 'busy', 503: 'busy' }[res.status] || 'failed';
  return { why, free: !!said }; // its own error always means nothing was charged; a proxy's page does not say
}
const ready = () => !!(process.env.VIBEKIT_AI_URL && process.env.VIBEKIT_AI_TOKEN);

/** Is this a recording, by its bytes: webm, mp4, ogg, wav or mp3? */
function isAudio(b) {
  const at = (from, to) => b.toString('latin1', from, to);
  return b.length > 100 && (b.readUInt32BE(0) === 0x1a45dfa3 || at(4, 8) === 'ftyp' || at(0, 4) === 'OggS' || (at(0, 4) === 'RIFF' && at(8, 12) === 'WAVE') || isMp3(b));
}
const isMp3 = (b) => b.length > 100 && (b.toString('latin1', 0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0));

/** The seconds a recording can be, before it is paid: webm (what the page sends where the browser can) has a clock in it, anything else may be a whole part. */
function secondsOf(b) {
  let at = 0;
  let start = 0;
  let end = -1;
  const number = (whole) => { // the zeros it starts with say how many bytes it has
    const size = Math.clz32(b[at]) - 23;
    let n = whole ? b[at] : b[at] & (0xff >> size);
    for (let i = 1; i < size; i += 1) n = n * 256 + b[at + i];
    at += size;
    return n;
  };
  while (b.readUInt32BE(0) === 0x1a45dfa3 && at < b.length) {
    const id = number(true);
    const size = number(false);
    if (id === 0x18538067 || id === 0x1549a966 || id === 0x1f43b675 || id === 0xa0) continue; // a box of others: look inside
    if (id === 0x2ad7b1 && !(size > 0 && size <= 6 && at + size <= b.length && b.readUIntBE(at, size) === 1e6)) return PART_SECONDS; // its clock does not count in milliseconds
    if (id === 0xe7 && size > 0 && size <= 6 && at + size <= b.length) start = b.readUIntBE(at, size); // where the next blocks of sound count from
    if ((id === 0xa3 || id === 0xa1) && at + 3 <= b.length) end = Math.max(end, start + b.readInt16BE(at + 1));
    at += size;
  }
  return end < 0 ? PART_SECONDS : Math.min(PART_SECONDS, Math.ceil((end + 1000) / 1000)); // the last block lasts a moment too, never a whole second
}

/** What is kept is in one voice, the one VibeKit used last: another one clears it. */
function inVoice({ model, voice }) {
  const name = `${model} ${voice}`;
  if (fs.existsSync(VOICE) && fs.readFileSync(VOICE, 'utf8') !== name) fs.rmSync(SAID, { recursive: true, force: true });
  fs.mkdirSync(SAID, { recursive: true });
  fs.writeFileSync(VOICE, name);
}
/** Keep an MP3 for the next time. The longest unused go when it is full. */
function keep(file, bytes) {
  const part = `${file}.${crypto.randomBytes(6).toString('hex')}`;
  fs.writeFileSync(part, bytes);
  fs.renameSync(part, file);
  const all = fs.readdirSync(SAID).map((name) => ({ name, ...fs.statSync(path.join(SAID, name), { throwIfNoEntry: false }) })).sort((a, b) => a.mtimeMs - b.mtimeMs);
  let size = all.reduce((sum, f) => sum + (f.size || 0), 0);
  for (const f of all) if (size > ROOM && f.name !== path.basename(VOICE)) { fs.rmSync(path.join(SAID, f.name), { force: true }); size -= f.size || 0; }
}

function routes(ctx) {
  /** What fails in here is told in the caller's language too: the app's own answer, "Server error", has no other. */
  const answer = (what, handler) => guard.answer(ctx.json, async (req, res) => {
    try { await handler(req, res); } catch (err) {
      if (err.status || res.headersSent) throw err;
      console.error(`POST /api/voice/${what} failed:`, err.message); // as the app logs it
      throw guard.fail(500, 'That did not work. Try again.');
    }
  });
  const say = (res, body) => ctx.json(res, body, 200, guard.PRIVATE);
  const making = guard.records(ctx.store, 'voice', 'making');
  const hearing = guard.records(ctx.store, 'voice', 'hearing');
  let swept = 0;
  const heard = new Map(); // a recording's hash -> its answer, for ten minutes, in memory only

  /** One recording, counted, then written down. One the other copy of the app was given is not paid again unasked. */
  const write = async (req, bytes, audio, lang, key, anew) => {
    const busy = () => { const was = hearing.read(key); return !!was && !was.done && Date.now() - was.at < WAIT_MS + 5000; };
    const count = ctx.store.oneAtATime(() => {
      if (Date.now() - swept > TEN_MINUTES) {
        swept = Date.now();
        for (const name of hearing.names()) if (swept - (hearing.read(name) || { at: 0 }).at > DAY) hearing.remove(name);
      }
      if (busy() || (hearing.read(key) && !anew)) return null;
      const mine = take(ctx, req, 'hear', secondsOf(bytes));
      if (!mine.why) hearing.write(key, { at: Date.now() });
      return mine;
    });
    if (!count) {
      while (busy()) await sleep(200);
      return { why: hearing.read(key) ? 'lost' : 'failed' }; // no longer there: it cost nothing after all
    }
    if (count.why) return { why: count.left > 0 ? 'rest' : count.why };
    const got = await platform('/transcribe', { audio, language: lang });
    if (got.free) { count.settle(0); hearing.remove(key); } else hearing.write(key, { at: Date.now(), done: true });
    if (got.why) return { why: got.free ? got.why : 'lost' };
    count.settle(Math.min(PART_SECONDS, Math.ceil(Number(got.seconds) || PART_SECONDS)));
    return { text: String(got.text || '').trim() };
  };

  const kept = (file) => {
    let bytes = null;
    try { bytes = fs.readFileSync(file); fs.utimesSync(file, new Date(), new Date()); } catch { /* not said before, or a disk that only reads */ }
    return bytes && { bytes };
  };
  /** Only a reading says which voice the owner has picked: one short word is read, and counted, when the last was ten minutes ago. */
  const sameVoice = async (req) => {
    try {
      if (!ready() || Date.now() - fs.statSync(VOICE).mtimeMs < TEN_MINUTES) return;
      const count = ctx.store.oneAtATime(() => {
        if (Date.now() - fs.statSync(VOICE).mtimeMs < TEN_MINUTES) return null; // the other copy of the app is asking
        fs.utimesSync(VOICE, new Date(), new Date()); // the others go on with what there is
        return take(ctx, req, 'say', 2);
      });
      if (!count || count.why) return; // nothing left today: what is kept is played as it is
      const now = await platform('/speech', { text: 'Hi' }, 5000); // words: no, it is read to nobody
      if (now.free) count.settle(0);
      if (!now.why) inVoice(now);
    } catch { /* a disk that only reads */ }
  };
  const make = async (text, file) => {
    const made = await platform('/speech', { text });
    const bytes = Buffer.from(String(made.audio || '').replace(/^data:[^,]*,/, ''), 'base64');
    if (made.why || !isMp3(bytes)) return { why: made.why || 'failed', free: made.free };
    try { inVoice(made); keep(file, bytes); } catch (err) { console.error('[features] voice: a reading could not be kept:', err.code || err.message); }
    return { bytes };
  };
  /** A text asked for twice at once is one job, also between the two copies of the app that run during a deploy: the first makes it, the others wait. */
  const speak = async (req, text, name, file) => {
    if (!ready()) return { why: 'setup' };
    const busy = () => Date.now() - (making.read(name) || { at: 0 }).at < WAIT_MS + 5000;
    const count = ctx.store.oneAtATime(() => {
      if (fs.existsSync(file) || busy()) return null;
      const mine = take(ctx, req, 'say', [...text].length);
      if (!mine.why) making.write(name, { at: Date.now() });
      return mine;
    });
    if (!count) {
      while (busy()) await sleep(200);
      return kept(file) || { why: 'failed' };
    }
    if (count.why) return count;
    try {
      const made = await make(text, file);
      if (made.free) count.settle(0);
      return made;
    } finally { making.remove(name); }
  };

  return {
    'POST /api/voice/hear': answer('hear', async (req, res) => {
      guard.limit(`hear|${guard.clientKey(req)}`, 12, 60 * 1000);
      const { audio, lang, again } = await guard.readSmall(req, MAX_BODY);
      const given = typeof audio === 'string' && AUDIO.exec(audio);
      const bytes = given ? Buffer.from(given[1], 'base64') : Buffer.alloc(0);
      if (!isAudio(bytes) || bytes.length > MAX_AUDIO) throw guard.fail(400, 'That recording could not be read');
      if (lang !== undefined && !/^[a-z]{2,3}$/.test(String(lang))) throw guard.fail(400, 'That could not be read');
      if (!ready()) return say(res, { why: 'setup' });
      const key = sha(`${lang} ${audio}`);
      if (!heard.has(key)) {
        const job = write(req, bytes, audio, lang, key, again === true);
        const forget = () => heard.delete(key);
        heard.set(key, job);
        job.then((got) => { if (got.why) forget(); else setTimeout(forget, TEN_MINUTES).unref(); }, forget);
      }
      return say(res, await heard.get(key));
    }),
    'POST /api/voice/say': answer('say', async (req, res) => {
      guard.limit(`say|${guard.clientKey(req)}`, 40, 60 * 1000);
      const body = await guard.readSmall(req, 16 * 1024);
      const text = typeof body.text === 'string' ? body.text.replace(/[\p{Cc}\s]+/gu, ' ').trim() : '';
      if (!text) throw guard.fail(400, 'There is nothing to read aloud');
      if ([...text].length > MAX_TEXT) throw guard.fail(400, 'That is too long to read aloud at once');
      const name = sha(text);
      const file = path.join(SAID, `${name}.mp3`);
      if (fs.existsSync(file)) await sameVoice(req);
      const made = kept(file) || await speak(req, text, name, file);
      if (made.why) return say(res, { why: made.why });
      return say(res, { audio: `data:audio/mpeg;base64,${made.bytes.toString('base64')}` });
    }),
  };
}

module.exports = { routes };
