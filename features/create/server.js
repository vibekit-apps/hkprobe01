// create, the server side: makes pictures, clips and music, and keeps them for the
// person who made them. How to use it: the top of client.js. What can be made: kinds.js.
//
//   GET  /api/create/mine?kind=       -> { kind, items, left, signIn }
//   POST /api/create/make  { kind, fields, photo?, request }  -> { item, left }
//   GET  /api/create/job?id=          -> { item }
//   POST /api/create/keep  { id }     -> { item }
//   POST /api/create/remove  { id }   -> { ok }
//   GET  /api/create/file?f=          the picture, clip or music itself
//
// Every make is paid for by the app's OWNER, so it is counted and written down BEFORE
// the platform is asked, and nothing here ever pays twice for one press: `request` is a
// key the page makes for each press, and the same key is the same job, also after that
// job was deleted. A clip takes minutes, and is asked for under a number of its own: after
// a restart or a lost answer the platform is asked with that number again, for up to a day,
// and answers with the clip it already began. A picture or music cut off by a restart is
// reported as lost, and still counts.
//
// Saved in lib/data/create/:
//   jobs/<account-… or device-…>/<request>.json   one per press; only its maker can ask for it
//   presses/<the same name>/<request>.json        the presses whose job is gone, for a week
//   open/<hash>.json                              the room set aside for what is being made now
//   days/<day>.json                               how many were made that day (UTC)
//   files/<32 random characters>.<type>           whoever has this address can open it, and only the
//                                                 maker is ever given it: the app shares by showing it
//
// VIBEKIT_AI_URL and VIBEKIT_AI_TOKEN are in the deployed app's environment and stay here.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const guard = require('./guard');

// How many a day, unless kinds.js says otherwise. The owner's own makes are counted apart.
const caps = {
  image: { person: 5, app: 20, owner: 20 },
  music: { person: 2, app: 10, owner: 10 },
  video: { person: 1, app: 3, owner: 5 },
};
const ADDRESS_TIMES = 3;                  // without an account, one address gets this many people's worth
const EACH = 40;                          // results one person has at a time
const ROOM = 1024 * 1024 * 1024;          // all pictures together, with what is being made; as much again for all songs, and for all clips
const UNKEPT_MS = 7 * 24 * 3600 * 1000;   // a result nobody pressed Keep on goes after this
const DAY_MS = 24 * 3600 * 1000;          // a clip not ready by then is given up; a failed job's record goes
const MAKE_MS = 125 * 1000;               // the platform itself takes up to 110 seconds
const LOST_MS = 150 * 1000;               // past this, a job no copy of the app is working on was cut off
const COPY_MS = 120 * 1000;
const AGAIN_MS = 5 * 1000;                // a clip whose answer was lost is asked for again after this, then twice as long each time,
const AGAIN_MOST_MS = 5 * 60 * 1000;      // up to this
const TIDY_MS = 3600 * 1000;
const LOOK_MS = 60 * 1000;                // a file whose record could not be read is looked up again after this
const MB = 1024 * 1024;
const MAX_FILE = { image: 32 * MB, music: 32 * MB, video: 200 * MB }; // the most one result can be, set aside while it is made
const MAX_PHOTO = 2 * 1024 * 1024;        // the page sends far smaller ones
const MAX_BODY = 3 * 1024 * 1024;
const MAX_PROMPT = 4000;
const SHAPES = { square: '1:1', wide: '16:9', tall: '9:16' };
const TYPES = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', mp3: 'audio/mpeg', mp4: 'video/mp4' };
const EXTS = { image: ['png', 'jpg', 'webp'], music: ['mp3'], video: ['mp4'] };
const KEY = /^[0-9a-f]{32}$/;
const DEVICE_KEY = /^[A-Za-z0-9_-]{16,64}$/;
const FILE = /^[0-9a-f]{32}\.(png|jpg|webp|mp3|mp4)$/;
const PHOTO = /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/;
const UNSAFE = /refused|safety|moderat|not allowed by/i;
const DIR = path.join(guard.DATA_DIR, 'create');
const FILES = path.join(DIR, 'files');

const kinds = new Map();
const off = new Map(); // a kind that is off, and what it made ('video'), if kinds.js says so
const create = {
  kind(name, k) {
    const no = (why) => { throw new Error(`kind "${name}": ${why}`); };
    if (!/^[a-z0-9-]{1,40}$/.test(String(name))) no('a name is small letters, digits and "-"');
    if (!k || !EXTS[k.kind]) no('"kind" is "image", "video" or "music"');
    const fields = (k.fields || []).map((f) => ({ max: 200, label: f.name, ...f }));
    if (!fields.length || fields.some((f) => !/^\w{1,40}$/.test(String(f.name)))) no('"fields" needs at least one field with a "name"');
    if (typeof k.prompt !== 'function' && !(k.free === true && fields.length === 1)) no('"prompt" is a function, or "free" is true with one field');
    if (k.shape !== undefined && !SHAPES[k.shape]) no('"shape" is "square", "wide" or "tall"');
    if (k.picked !== undefined && (k.kind !== 'video' || typeof k.picked !== 'boolean')) no('"picked" is true or false, for a video only');
    if (k.photo !== undefined && (k.kind !== 'image' || !['optional', 'required'].includes(k.photo))) no('"photo" is "optional" or "required", for an image only');
    if (k.picture !== undefined && (k.kind !== 'image' || k.photo !== undefined || typeof k.picture !== 'function')) no('"picture" is a function, for an image only, and then there is no "photo"');
    if (k.check !== undefined && typeof k.check !== 'function') no('"check" is a function');
    if (k.stale !== undefined && (typeof k.stale !== 'string' || !k.stale)) no('"stale" is a sentence');
    if (k.free === true) fields[0].required = true;
    kinds.set(name, { ...k, name, fields, label: k.label || name });
  },
  off(name, type) { off.set(name, type); },
  caps(type, c) {
    if (!caps[type] || Object.keys(c).some((x) => !(x in caps[type]) || !Number.isInteger(c[x]) || c[x] < 0)) throw new Error(`caps "${type}": person, app and owner are whole numbers`);
    Object.assign(caps[type], c);
  },
};
try {
  require('./kinds')(create);
} catch (err) {
  // A mistake there stops this feature's kind, never the whole app.
  console.error('[features] create: kinds.js has a mistake:', err && err.message);
}

// The starter's own accounts, if it still has them (the mobile starter's lib/auth.js).
let libAuth = null;
try {
  libAuth = require('../../lib/auth');
} catch (err) {
  if (!err || err.code !== 'MODULE_NOT_FOUND') console.error('[features] create: lib/auth.js did not load, results go by device:', err && err.message);
}

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 32);
const today = () => new Date().toISOString().slice(0, 10);
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms).unref(); });
const jobsOf = (ctx, name) => guard.records(ctx.store, 'create', 'jobs', name);
const pressesOf = (ctx, name) => guard.records(ctx.store, 'create', 'presses', name);
const openOf = (ctx) => guard.records(ctx.store, 'create', 'open');
const daysOf = (ctx) => guard.records(ctx.store, 'create', 'days');

/** Can people have an account here: the sign-in feature's (ctx.userFor), else the starter's? */
const accounts = (ctx) => typeof ctx.userFor === 'function' || !!(libAuth && typeof libAuth.userFor === 'function');

/** Who is asking: { name, account, owner }. */
function who(ctx, req) {
  const owner = !!(ctx.owner && ctx.owner.isOwner(req) && (req.method === 'GET' || ctx.owner.sameOrigin(req)));
  const user = typeof ctx.userFor === 'function' ? ctx.userFor(req) : libAuth && typeof libAuth.userFor === 'function' ? libAuth.userFor(req) : null;
  if (user && user.id) return { name: `account-${sha(String(user.id))}`, account: true, owner };
  const device = String(req.headers['x-vk-device'] || '');
  if (!DEVICE_KEY.test(device)) throw guard.fail(400, 'This device could not be recognised. Reload the page and try again.');
  return { name: `device-${sha(device)}`, account: false, owner };
}

// ── The day's count ─────────────────────────────────────────────────────────
const dayOf = (ctx, day) => daysOf(ctx).read(day) || { salt: crypto.randomBytes(16).toString('hex') };
/** What a make by this person is counted under. An address is saved only as a hash that changes daily. */
const countedAs = (person, req, day) => (person.owner ? ['owner'] : ['app', person.name, ...(person.account ? [] : [`address-${sha(day.salt + guard.clientKey(req))}`])]);
/** How many more this person can make today: { n, why } (why: what stops them at 0). */
function left(day, person, req, type) {
  const used = day[type] || {};
  const over = countedAs(person, req, day).map((key) => {
    const cap = key === 'owner' || key === 'app' ? caps[type][key] : caps[type].person * (key.startsWith('address-') ? ADDRESS_TIMES : 1);
    return { n: Math.max(0, cap - (used[key] || 0)), why: key === 'app' ? 'all' : 'mine' };
  });
  return over.sort((a, b) => a.n - b.n)[0];
}
function count(ctx, day, name, type, keys, by) {
  const used = { ...day[type] };
  for (const key of keys) used[key] = Math.max(0, (used[key] || 0) + by);
  daysOf(ctx).write(name, { ...day, [type]: used });
}

// ── The platform ────────────────────────────────────────────────────────────
/** A make that ended badly: `why` is the page's word for it, `back` true when surely nothing was made or paid. */
const stop = (why, back = false, more = {}) => Object.assign(new Error(why), { why, back, ...more });

const tooBig = () => { console.error('[features] create: the platform sent more than one result can be'); return stop('failed'); };

/** The platform's answer as JSON, null when it is not that. Never more of it is read than `max` bytes. */
async function readAnswer(res, max) {
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body || []) {
    size += chunk.length;
    if (size > max) throw tooBig();
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return null; }
}

async function platform(method, route, body, ms, max = MB) {
  let res;
  let data;
  try {
    res = await fetch(process.env.VIBEKIT_AI_URL.replace(/\/+$/, '') + route, {
      method,
      headers: { Authorization: `Bearer ${process.env.VIBEKIT_AI_TOKEN}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body && JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(ms),
    });
    data = await readAnswer(res, max);
  } catch (err) {
    if (err && err.why) throw err;
    // Never the error's own text: it can carry the address.
    const late = err && err.name === 'TimeoutError';
    const code = (err && err.cause && err.cause.code) || (err && err.name) || 'error';
    console.error(`[features] create: the platform ${late ? 'took too long' : `could not be reached (${code})`}`);
    throw stop(late ? 'slow' : 'failed', /^(ECONNREFUSED|ENOTFOUND|EAI_AGAIN)$/.test(code));
  }
  if (res.ok) return data || {};
  const said = String((data && data.error) || '');
  const { status } = res;
  if (status === 401) console.error('[features] create: the platform refused this app\'s token');
  if (status === 400) throw stop(UNSAFE.test(said) ? 'refused' : 'failed', true, { status, data });
  if (status === 402) throw stop('credits', true, { status });
  if (status === 429) throw stop(/daily/i.test(said) ? 'limit' : 'busy', true, { status });
  if (status === 503) throw stop('busy', true, { status });
  if (status === 401 || status === 403 || status === 422) throw stop('setup', true, { status });
  throw stop('failed', status === 404, { status }); // a 5xx may have made something: it counts
}

/** What the bytes really are, never what they are called. */
function extOf(b) {
  if (b.length < 12) return null;
  if (b.readUInt32BE(0) === 0x89504e47) return 'png';
  if (b.readUIntBE(0, 3) === 0xffd8ff) return 'jpg';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (b.toString('latin1', 4, 8) === 'ftyp') return 'mp4';
  if (b.toString('latin1', 0, 3) === 'ID3' || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return 'mp3';
  return null;
}
/** Put a finished part in place under a random name. The part is gone afterwards either way. */
function place(part, type) {
  try {
    const head = Buffer.alloc(12);
    const fd = fs.openSync(part, 'r');
    try { fs.readSync(fd, head, 0, 12, 0); } finally { fs.closeSync(fd); }
    const ext = extOf(head);
    if (!EXTS[type].includes(ext)) throw stop('failed');
    const name = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
    fs.renameSync(part, path.join(FILES, name));
    return name;
  } finally {
    fs.rmSync(part, { force: true });
  }
}
const newPart = (of = '') => { fs.mkdirSync(FILES, { recursive: true }); return path.join(FILES, `.part-${of}${crypto.randomBytes(16).toString('hex')}`); };

/** What a stop left of a copy of a clip goes: before it is copied again, and when its job is over. `of`: the clip's own name. */
function noHalves(of) {
  for (const file of fs.existsSync(FILES) ? fs.readdirSync(FILES) : []) if (file.startsWith(`.part-${of}-`)) fs.rmSync(path.join(FILES, file), { force: true });
}
/**
 * Copy a finished clip into this app, straight to disk. Its file is made under the lock, and only while the job is open: whoever
 * ends the job takes what is there away, so nothing of it can come after. It is still a half here: `settle` puts it in place.
 * Undefined: another copy of the app has ended it.
 */
async function copyClip(ctx, name, id, url) {
  const of = openName(name, id);
  noHalves(of);
  const part = newPart(`${of}-`);
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(COPY_MS) });
    if (!res.ok || !res.body) throw new Error(`answered ${res.status}`);
    const open = ctx.store.oneAtATime(() => {
      const job = jobsOf(ctx, name).read(id);
      if (!job || job.state !== 'making') return false;
      fs.writeFileSync(part, '');
      return true;
    });
    if (!open) { res.body.cancel().catch(() => {}); return undefined; }
    let size = 0;
    await pipeline(Readable.fromWeb(res.body), async function* cap(chunks) {
      for await (const chunk of chunks) {
        size += chunk.length;
        if (size > MAX_FILE.video) throw stop('failed');
        yield chunk;
      }
    }, fs.createWriteStream(part, { flags: 'r+' })); // never makes it anew
  } catch (err) {
    fs.rmSync(part, { force: true });
    throw err;
  }
  return part;
}

// ── A job, from the press to the result ─────────────────────────────────────
const live = new Set(); // the jobs this copy of the app is working on: '<person>/<request>'
const openName = (name, id) => sha(`${name}/${id}`);

/**
 * End a job, once: whoever comes second changes nothing, and its own `part` goes. The part gets its real name in here, right before the
 * job says so: until then it is a half, which goes with the job wherever this copy of the app stops.
 */
function settle(ctx, name, id, { part, ...patch }, back) {
  ctx.store.oneAtATime(() => {
    const job = jobsOf(ctx, name).read(id);
    if (!job || job.state !== 'making') {
      if (part) fs.rmSync(part, { force: true });
      return;
    }
    if (part) patch.file = place(part, job.type);
    try {
      noHalves(openName(name, id)); // the room kept for it is given back below
      if (back) count(ctx, dayOf(ctx, job.day), job.day, job.type, job.counted, -1);
      jobsOf(ctx, name).write(id, { ...job, ...patch, ask: undefined, ended: Date.now() });
    } catch (err) {
      if (patch.file) fs.rmSync(path.join(FILES, patch.file), { force: true }); // no job names it: it would only take room
      throw err;
    }
    openOf(ctx).remove(openName(name, id));
  });
}

/** Take a job and its file away (inside oneAtATime). Its press is still known for a week: sent again, it pays for nothing. */
function drop(ctx, name, job) {
  pressesOf(ctx, name).write(job.id, { at: Date.now(), kind: job.kind, type: job.type, why: job.why || 'gone' });
  jobsOf(ctx, name).remove(job.id);
  if (job.file) fs.rmSync(path.join(FILES, job.file), { force: true });
}

function run(ctx, name, job, task) {
  const key = `${name}/${job.id}`;
  if (live.has(key)) return;
  live.add(key);
  task().catch((err) => {
    if (!err.why) console.error('[features] create: a result could not be saved:', err.code || err.message);
    settle(ctx, name, job.id, { state: 'failed', why: err.why || 'failed' }, err.back);
  }).catch((err) => console.error('[features] create: a job could not be ended:', err.code || err.message))
    .finally(() => live.delete(key));
}

/**
 * The picture a kind draws itself from the fields (its "picture": a PNG, JPEG or WebP as a Buffer or a data
 * URL), sent where a person's photo would be. The platform was not asked yet, so a failure costs nothing.
 */
async function drawn(kind, fields) {
  try {
    const made = await kind.picture(fields);
    const url = Buffer.isBuffer(made) ? `data:${TYPES[extOf(made)]};base64,${made.toString('base64')}` : made;
    if (!/^data:image\/(png|jpeg|webp);base64,/.test(url)) throw new Error('it is not a PNG, JPEG or WebP');
    return url;
  } catch (err) {
    console.error(`[features] create: kind "${kind.name}" could not draw its picture:`, err && err.message);
    throw stop('failed', true);
  }
}

/** Pictures and music come back in the platform's answer. */
async function makeNow(ctx, name, job, prompt, photo) {
  const image = job.type === 'image';
  const made = await platform('POST', `/${job.type}`, image ? { prompt, aspect_ratio: SHAPES[job.shape], image: photo } : { prompt }, MAKE_MS, MAX_FILE[job.type] * 4 / 3 + MB);
  const url = String((image ? made.image : made.audio) || '');
  const bytes = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
  if (bytes.length > MAX_FILE[job.type]) throw tooBig();
  const part = newPart();
  fs.writeFileSync(part, bytes);
  settle(ctx, name, job.id, { state: 'done', part });
}

/**
 * A clip is started here, then looked up until it is ready. The platform knows it by `request_id`:
 * asked again with the same one, it answers with the clip it already began and is paid once. So once an
 * answer was lost (`lost`: how many), the clip may exist and be paid for, and this goes on asking until the
 * platform says what became of it. Only these say that nothing was begun: they come after it looked the number up.
 */
const NOT_BEGUN = [400, 402, 422];
async function makeClip(ctx, name, job, lost = 0) {
  const { prompt, seconds, picked } = job.ask;
  const ask = { prompt, duration: seconds, aspect_ratio: SHAPES[job.shape], request_id: openName(name, job.id) };
  let made = null;
  let fitted = 0;
  while (!made) {
    try {
      const answer = await platform('POST', '/video', ask, MAKE_MS);
      if (!answer.id) throw stop('failed');
      made = answer;
    } catch (err) {
      // A length or a shape this model does not have is refused before anything is paid, with what it does have.
      const has = err.status === 400 && fitted < 2 && err.data;
      if (has && Array.isArray(has.durations) && has.durations.length && !has.durations.includes(ask.duration)) {
        fitted += 1;
        // The longest that is no longer than asked, for every second is paid. It has none: its shortest, unless a
        // person picked the length. A longer one is never made for them: nothing was begun, and they pick again.
        ask.duration = Math.max(...has.durations.filter((n) => n <= seconds));
        if (!Number.isFinite(ask.duration)) {
          if (picked) throw stop('length', true);
          ask.duration = Math.min(...has.durations);
        }
      } else if (has && Array.isArray(has.aspect_ratios) && ask.aspect_ratio && !has.aspect_ratios.includes(ask.aspect_ratio)) {
        fitted += 1;
        // A person picked, and there are shapes to pick from: never another one than theirs.
        if (picked && has.aspect_ratios.some((r) => Object.values(SHAPES).includes(r))) throw stop('length', true);
        delete ask.aspect_ratio;
      } else if (err.back && (!lost || NOT_BEGUN.includes(err.status))) throw err;
      else if (Date.now() - job.at > DAY_MS) throw stop('lost');
      else {
        await sleep(Math.min(AGAIN_MS * 2 ** lost, AGAIN_MOST_MS));
        lost += 1;
      }
    }
  }
  const started = ctx.store.oneAtATime(() => {
    const now = jobsOf(ctx, name).read(job.id);
    return now && now.state === 'making' && jobsOf(ctx, name).write(job.id, { ...now, clip: String(made.id), every: Math.min(60, Math.max(1, Number(made.check_again_seconds) || 10)) });
  });
  if (started) await follow(ctx, name, started);
}

async function follow(ctx, name, job) {
  for (let misses = 0; misses < 20; await sleep(job.every * 1000)) {
    if (Date.now() - job.at > DAY_MS) throw stop('lost');
    let now = {};
    try {
      now = await platform('GET', `/video/${encodeURIComponent(job.clip)}`, undefined, 20000);
    } catch (err) {
      if (err.status === 404) throw stop('lost');
      misses += 1;
    }
    if (now.status === 'failed') throw stop(UNSAFE.test(String(now.error)) ? 'refused' : 'failed', true);
    if (now.status === 'expired') throw stop('lost');
    if (now.status !== 'done') continue;
    try {
      return settle(ctx, name, job.id, { state: 'done', part: await copyClip(ctx, name, job.id, now.video_url) });
    } catch (err) {
      if (err.why) throw err;
      misses += 1; // it is made and paid: the copy is tried again, the clip is not made again
      console.error(`[features] create: a finished clip could not be copied yet (${err.code || err.name})`);
    }
  }
  return undefined; // out of tries for now. The next visit goes on from here.
}

/** A job nobody works on (the app restarted): a clip goes on where it was, anything else was cut off. */
function resume(ctx, name, job) {
  if (job.state !== 'making' || live.has(`${name}/${job.id}`) || ctx.store.isReadOnly()) return job;
  const age = Date.now() - job.at;
  if (off.has(job.kind) && age < DAY_MS) return job; // nothing is asked for it, until it is on again
  if (job.clip && !off.has(job.kind)) run(ctx, name, job, () => follow(ctx, name, job));
  else if (age > LOST_MS && age < DAY_MS && job.ask) run(ctx, name, job, () => makeClip(ctx, name, job, 1)); // it may have been begun
  else if (age > LOST_MS) {
    settle(ctx, name, job.id, { state: 'failed', why: 'lost' });
    return jobsOf(ctx, name).read(job.id);
  }
  return job;
}

const view = (job) => ({
  id: job.id, kind: job.kind, type: job.type, state: job.state, why: job.why, fields: job.fields, kept: !!job.kept,
  at: job.at, seconds: Math.round((Date.now() - job.at) / 1000), url: job.file && `/api/create/file?f=${job.file}`,
});
const all = (ctx, name) => jobsOf(ctx, name).names().map((id) => jobsOf(ctx, name).read(id)).filter(Boolean).sort((a, b) => b.at - a.at);

/** What a person sees: nothing of a kind that is off. It stays saved, and is there again when the kind is on. */
const shown = (ctx, name) => all(ctx, name).filter((j) => !off.has(j.kind));

/** What was typed, by the kind's own fields only: one plain text each, never longer than the field allows. */
function typed(kind, given) {
  const out = {};
  for (const f of kind.fields) {
    const raw = given && typeof given === 'object' && Object.hasOwn(given, f.name) ? given[f.name] : '';
    if (typeof raw !== 'string') throw guard.fail(400, 'That could not be read');
    const text = raw.replace(/\r\n?/g, '\n').replace(f.long ? /[^\P{Cc}\n]/gu : /[\p{Cc}\u2028\u2029]+/gu, ' ').trim();
    if (!text && f.required) throw guard.fail(400, `Fill in: ${f.label}`);
    if (text.length > f.max) throw guard.fail(400, `Too long: ${f.label}`);
    if (text && f.options && !f.options.includes(text)) throw guard.fail(400, kind.stale || 'That could not be read');
    out[f.name] = text;
  }
  return out;
}

let due = 0;
/**
 * Once an hour, whether anyone comes or not: a clip a restart left behind goes on, and results nobody
 * kept, records of failures, old counts and files no record knows go. Never in a look.
 */
function tidy(ctx) {
  if (Date.now() < due || ctx.store.isReadOnly()) return;
  due = Date.now() + TIDY_MS;
  sweep(ctx).catch((err) => console.error('[features] create: old results were not cleared:', err.code || err.message));
}
const over = (job) => {
  const age = Date.now() - job.at;
  return (job.state === 'done' && !job.kept && age > UNKEPT_MS) || (job.state === 'failed' && age > DAY_MS);
};
const folders = (dir) => (fs.existsSync(path.join(DIR, dir)) ? fs.readdirSync(path.join(DIR, dir)) : []);
async function sweep(ctx) {
  const used = new Set();
  let sure = true;
  for (const name of folders('jobs')) {
    await new Promise(setImmediate); // other requests go in between
    let jobs = [];
    try { jobs = all(ctx, name); } catch { sure = false; } // a record that cannot be read: whose files these are is not known
    for (const job of jobs) {
      // Read again in its turn: a Keep pressed a moment ago counts.
      const now = !over(job) ? resume(ctx, name, job) : ctx.store.oneAtATime(() => {
        const last = jobsOf(ctx, name).read(job.id);
        if (!last || !over(last)) return last;
        return drop(ctx, name, last);
      });
      if (now && now.file) used.add(now.file);
    }
  }
  const old = (records, ms) => { for (const id of records.names()) { const r = records.read(id); if (r && Date.now() - r.at > ms) records.remove(id); } };
  for (const name of folders('presses')) { await new Promise(setImmediate); old(pressesOf(ctx, name), UNKEPT_MS); }
  old(openOf(ctx), 2 * DAY_MS); // its job is long over, or its record was lost
  for (const day of daysOf(ctx).names()) if (Date.now() - Date.parse(day) > 3 * DAY_MS) daysOf(ctx).remove(day);
  for (const file of sure && fs.existsSync(FILES) ? fs.readdirSync(FILES) : []) {
    const stat = fs.statSync(path.join(FILES, file), { throwIfNoEntry: false });
    if (stat && !used.has(file) && Date.now() - stat.mtimeMs > TIDY_MS) fs.rmSync(path.join(FILES, file), { force: true });
  }
}
const madeBy = new Map(); // each file's kind, as its record says: that never changes
const inVain = new Map(); // a file no record could be read for, and when that was
async function readKinds(ctx) {
  for (const name of folders('jobs')) {
    await new Promise(setImmediate); // other requests go in between
    let ids = [];
    try { ids = jobsOf(ctx, name).names(); } catch { /* not a person's folder */ }
    for (const id of ids) {
      try {
        const job = jobsOf(ctx, name).read(id);
        if (job && job.file && job.kind) madeBy.set(job.file, job.kind);
      } catch { /* only this record is left out, and guard.js has said so in the log */ }
    }
  }
}
let looked = Promise.resolve();
let next = null;
/** One look at a time. Who asks during one gets the next: the file they ask about may be newer than it. */
const look = (ctx) => (next ||= looked.catch(() => {}).then(() => { next = null; looked = readKinds(ctx); return looked; }));
/**
 * Is this the file of a kind that is off? Not when no kind that is off makes this type of file. Else its record
 * says so, and a file with no record that can be read counts as off: it could be one.
 */
async function isOff(ctx, file, ext) {
  if (![...off.values()].some((type) => !EXTS[type] || EXTS[type].includes(ext))) return false;
  if (!madeBy.has(file) && !(Date.now() - inVain.get(file) < LOOK_MS)) {
    await look(ctx);
    if (!madeBy.has(file)) inVain.set(file, Date.now());
  }
  return !madeBy.has(file) || off.has(madeBy.get(file));
}
/**
 * What is saved of one type, and the most that what is being made of it now can still add. Each type has a room of its own, so
 * clips never leave a picture without one, also when what makes clips is switched off. By the file's ending: a switch changes nothing.
 * Room set aside counts only while its job is being made: one that could not be taken away with its job takes none from the next.
 */
const stillMade = (ctx, { name, job }) => {
  try { return (jobsOf(ctx, name).read(job) || {}).state === 'making'; } catch { return true; } // cannot be read: it may be
};
const roomTaken = (ctx, type) => (fs.existsSync(FILES) ? fs.readdirSync(FILES) : []).filter((f) => EXTS[type].includes(f.split('.')[1])).reduce((sum, f) => sum + (fs.statSync(path.join(FILES, f), { throwIfNoEntry: false }) || { size: 0 }).size, 0)
  + openOf(ctx).names().map((id) => openOf(ctx).read(id)).filter((one) => one && one.type === type && stillMade(ctx, one)).reduce((sum, one) => sum + one.bytes, 0);

function routes(ctx) {
  const { json } = ctx;
  setTimeout(() => { tidy(ctx); setInterval(() => tidy(ctx), TIDY_MS / 4).unref(); }, 60 * 1000).unref();
  const say = (res, body) => json(res, body, 200, guard.PRIVATE);
  const kindOf = (name) => { const k = kinds.get(String(name)); if (!k) throw guard.fail(404, 'There is nothing like that to make here'); return k; };
  const needsAccount = (kind, person) => (kind.signIn === undefined ? accounts(ctx) : !!kind.signIn) && !person.account && !person.owner;
  const leftFor = (person, req, type) => left(dayOf(ctx, today()), person, req, type).n;
  const mine = (person, id) => {
    const job = KEY.test(String(id)) ? jobsOf(ctx, person.name).read(id) : null;
    if (!job || off.has(job.kind)) throw guard.fail(404, 'That is gone');
    return job;
  };
  /** What became of a press that was sent before: its job, or how the job ended that is gone. */
  const before = (person, id) => {
    const job = jobsOf(ctx, person.name).read(id);
    const gone = job ? null : pressesOf(ctx, person.name).read(id);
    if (off.has((job || gone || {}).kind)) throw guard.fail(404, 'There is nothing like that to make here'); // whatever this press asks for
    return job || gone && { id, kind: gone.kind, type: gone.type, state: 'failed', why: gone.why, fields: {}, at: gone.at };
  };
  const query = (req, name) => new URL(req.url, 'http://app').searchParams.get(name) || '';

  return {
    'GET /api/create/mine': guard.answer(json, (req, res) => {
      const person = who(ctx, req);
      tidy(ctx);
      const kind = query(req, 'kind') ? kindOf(query(req, 'kind')) : null;
      const items = shown(ctx, person.name).filter((j) => !kind || j.kind === kind.name).map((j) => view(resume(ctx, person.name, j)));
      const me = sha(`page|${person.name}`).slice(0, 16); // who this is, for the page to keep people's presses apart
      if (!kind) return say(res, { items, me });
      const { name, label, fields, photo, kind: type } = kind;
      const asked = fields.map((f) => ({ name: f.name, label: f.label, max: f.max, required: !!f.required, long: !!f.long, options: f.options, placeholder: f.placeholder }));
      return say(res, { kind: { name, label, type, photo, fields: asked }, items, me, left: leftFor(person, req, type), signIn: needsAccount(kind, person) });
    }),
    'GET /api/create/job': guard.answer(json, (req, res) => {
      const person = who(ctx, req);
      const job = resume(ctx, person.name, mine(person, query(req, 'id')));
      say(res, { item: view(job), left: leftFor(person, req, job.type) });
    }),
    'POST /api/create/make': guard.answer(json, async (req, res) => {
      guard.limit(`make sent|${guard.clientKey(req)}`, 30, 60 * 1000);
      const body = await guard.readSmall(req, MAX_BODY);
      const id = String(body.request);
      if (!KEY.test(id)) throw guard.fail(400, 'That could not be read');
      let person = who(ctx, req);
      /** A press sent again gets its answer, whatever has changed or run out since. */
      const answered = () => {
        const sent = before(person, id);
        return sent && { item: view(resume(ctx, person.name, sent)), left: leftFor(person, req, sent.type) };
      };
      let known = answered();
      if (known) return say(res, known);
      guard.limit(`make|${guard.clientKey(req)}`, 6, 60 * 1000);
      guard.limit(`make a day|${guard.clientKey(req)}`, 60, DAY_MS); // a refused make is not counted against the caps
      const kind = kindOf(body.kind);
      if (needsAccount(kind, person)) throw guard.fail(401, 'Sign in to make this');
      if (kind.check) {
        let refused = null;
        try { await kind.check(); } catch (err) { refused = err; }
        // That took a while. Who asks is looked at again, and so is this press: sent twice, the other one may have started it.
        person = who(ctx, req);
        known = answered();
        if (known) return say(res, known);
        if (needsAccount(kind, person)) throw guard.fail(401, 'Sign in to make this');
        if (refused) throw refused;
      }
      const fields = typed(kind, body.fields);
      const photo = body.photo == null ? undefined : body.photo;
      if (photo !== undefined && (!kind.photo || typeof photo !== 'string' || photo.length > MAX_PHOTO * 4 / 3 || !PHOTO.test(photo))) throw guard.fail(400, 'That photo could not be used');
      if (kind.photo === 'required' && !photo) throw guard.fail(400, 'Choose a photo first');
      const prompt = String((kind.prompt ? kind.prompt(fields, { photo: !!photo }) : fields[kind.fields[0].name]) || '').trim().slice(0, MAX_PROMPT);
      if (!prompt) throw guard.fail(400, 'Type something first');
      tidy(ctx);

      const type = kind.kind;
      const no = (why) => ({ job: { id, kind: kind.name, type, state: 'failed', why, fields, at: Date.now() } });
      const { job, start } = ctx.store.oneAtATime(() => {
        const jobs = jobsOf(ctx, person.name);
        const same = before(person, id); // sent twice at once
        if (same) return { job: same };
        // Of a kind that is off nothing counts here: they cannot see it, so they could not make room either.
        const list = shown(ctx, person.name).filter((j) => j.state !== 'failed');
        if (list.some((j) => resume(ctx, person.name, j).state === 'making')) return no('running');
        if (!process.env.VIBEKIT_AI_URL || !process.env.VIBEKIT_AI_TOKEN) return no('setup');
        const name = today();
        const day = dayOf(ctx, name);
        const may = left(day, person, req, type);
        if (!may.n) return no(may.why);
        if (list.length >= EACH) return no('full');
        if (roomTaken(ctx, type) + MAX_FILE[type] > ROOM) {
          console.error('[features] create: no room for more results: ROOM in features/create/server.js is reached');
          return no('room');
        }
        const counted = countedAs(person, req, day);
        count(ctx, day, name, type, counted, 1);
        openOf(ctx).write(openName(person.name, id), { at: Date.now(), type, bytes: MAX_FILE[type], name: person.name, job: id });
        const ask = type === 'video' ? { prompt, seconds: Number(kind.seconds) || 5, picked: kind.picked } : undefined; // what a restart needs to ask again
        return { start: true, job: jobs.write(id, { id, kind: kind.name, type, shape: kind.shape, state: 'making', fields, at: Date.now(), day: name, counted, ask }) };
      });
      if (start) run(ctx, person.name, job, async () => (type === 'video' ? makeClip(ctx, person.name, job) : makeNow(ctx, person.name, job, prompt, kind.picture ? await drawn(kind, fields) : photo)));
      return say(res, { item: view(job), left: leftFor(person, req, type) });
    }),
    'POST /api/create/keep': guard.answer(json, async (req, res) => {
      const person = who(ctx, req);
      const { id } = await guard.readSmall(req, 1024);
      say(res, { item: view(ctx.store.oneAtATime(() => {
        const job = mine(person, id);
        if (job.state !== 'done') throw guard.fail(409, 'That is not ready yet');
        return jobsOf(ctx, person.name).write(job.id, { ...job, kept: true });
      })) });
    }),
    'POST /api/create/remove': guard.answer(json, async (req, res) => {
      const person = who(ctx, req);
      const { id } = await guard.readSmall(req, 1024);
      ctx.store.oneAtATime(() => {
        const job = mine(person, id);
        if (job.state === 'making') throw guard.fail(409, 'That is not ready yet');
        drop(ctx, person.name, job);
      });
      say(res, { ok: true });
    }),
    // No person is asked for here (a picture on a page cannot say who is looking): the random name is the key.
    'GET /api/create/file': guard.answer(json, async (req, res) => {
      const name = FILE.exec(query(req, 'f'));
      const stat = name && fs.statSync(path.join(FILES, name[0]), { throwIfNoEntry: false });
      if (!stat || await isOff(ctx, name[0], name[1])) throw guard.fail(404, 'That is gone');
      // A browser may keep it and asks each time if it may still show it: a kind that was turned off is gone there too. The file itself never changes.
      const tag = `"${name[0]}"`;
      const head = { 'Content-Type': TYPES[name[1]], 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-cache', ETag: tag, 'Accept-Ranges': 'bytes' };
      if (String(req.headers['if-none-match'] || '').split(',').some((one) => one.trim().replace(/^W\//, '') === tag)) { res.writeHead(304, head); return res.end(); }
      // An iPhone plays a clip or a sound only from a server that answers for a part of it.
      const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
      let from = 0;
      let to = stat.size - 1;
      if (m && (m[1] || m[2])) {
        from = m[1] ? Number(m[1]) : Math.max(0, stat.size - Number(m[2]));
        if (m[1] && m[2]) to = Math.min(to, Number(m[2]));
        if (from > to) { res.writeHead(416, { ...head, 'Content-Range': `bytes */${stat.size}` }); return res.end(); }
        head['Content-Range'] = `bytes ${from}-${to}/${stat.size}`;
      }
      res.writeHead(head['Content-Range'] ? 206 : 200, { ...head, 'Content-Length': to - from + 1 });
      return pipeline(fs.createReadStream(path.join(FILES, name[0]), { start: from, end: to }), res).catch(() => {}); // they left halfway
    }),
  };
}

module.exports = { routes };
