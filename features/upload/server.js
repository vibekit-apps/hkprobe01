// upload: people add photos, videos, sound and PDFs, and the app shows and plays them.
//
//   POST   /api/upload/file            the file itself is the body (never JSON or base64),
//                                      its Content-Type says what it is  -> 201 { id, url, type, size, name, at, mine }
//   GET    /api/upload/file?id=<id>    the file (HEAD too), with Range so video starts fast and seeks;
//                                      a browser asks again each time (an ETag, 304), so a deleted file is gone everywhere
//   DELETE /api/upload/file?id=<id>    by the person who added it, or the owner  -> { ok: true }
//   GET    /api/upload/list            -> { files }  newest first: a person's own, every file for the owner
//                                      (`?ids=<id>,<id>`: of these, the ones that person may use)
//
// Save the `url` an upload gives back on your own record (a post, a listing, a
// profile) to show the file to everyone: <img src>, <video src> and <a href> open
// it with no sign-in, since its id cannot be guessed. The page side, and a
// ready-made widget, are features/upload/client.js.
//
// Who may add, list and delete: anyone while the app has no accounts; once the
// sign-in feature is on, signed-in people and the owner only (401 for the rest).
// Reading a file by its url stays open to everyone. Whose file it is: the account,
// else a random device key the page sends as `X-VK-Device` (only a hash is saved).
// In an app that also sells to people who are not signed in (`shopperFor`), both are
// kept: signing in, or a session that ends, does not cost a shopper the file their page still names. The
// list tells an account's files to that account only: the next person on the same screen may be someone else.
//
// An app that puts files on its orders is handed `ctx.orders.filesFrom({ find, deviceOf, urls })`, and says
// which ones it needs with `ctx.orders.filesKept()`, a Set of ids: only the owner deletes one of those.
// `ctx.orders.letFilesGo()` is asked when there is no room left: it resolves once orders that came to
// nothing (a card payment that ran out) need theirs no longer.
// Its shoppers add photos and PDFs, up to SHOP_BYTES each. A shopper's file that is on nothing stays
// until the room runs out: then the oldest of those make way, as many as it takes, once they are
// SHOP_MINUTES old. So an app that shows shoppers' files elsewhere too (a review) adds their ids there.
//
// The limits, since a stranger could otherwise fill the disk: MAX_BYTES a file,
// MAX_FILES and MAX_TOTAL for the whole folder, ADDS files per visitor in
// ADDS_MINUTES (the owner is not slowed), and in an app with orders SHOP_DAY files a shopper in a day:
// a file on an order never makes way, so this is what keeps one stranger's made-up orders from
// taking all the room at once. Change the numbers here.
//
// Saved in lib/data/upload/: files/<id> is the bytes; meta/<id without its ending>.json
// is { id, type, size, name, by, device?, shopper?, at }. An upload still arriving is files/.part-<bytes held>-<id>,
// renamed when whole: that file is also its hold on the room, seen by every copy of
// the app (a deploy runs two for a moment on the same disk).
//
// How the folder never goes over its limits with no lock: an upload makes its part
// first and counts the room second. Of two uploads at the same moment, on one copy
// or two, whichever counts second sees the other's part, so both can never get in
// past a limit. At the very last of the room both may be refused (each saw the
// other); the person tries again and gets in. Never over, sometimes a refusal at
// the edge: that is the trade. In an app with orders the files that make way go only once the new one
// is here, whole and saved, in one turn with the saving of it, so a photo that fails costs nobody else's.
// For that long the folder can hold both.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { pipeline } = require('stream');
const guard = require('./guard');

const MB = 1024 * 1024;
const MAX_BYTES = 45 * MB;     // one file: under the platform's 50 MB request limit, with room for headers
const MAX_TOTAL = 1024 * MB;   // every file together
const MAX_FILES = 1000;        // files kept
const ADDS = 20;               // files one visitor may add ...
const ADDS_MINUTES = 10;       // ... in this many minutes
const MAX_NAME = 120;          // characters kept of a file's own name
const SHOP_BYTES = 10 * MB;    // one file a shopper adds in an app with orders ...
const SHOP_MINUTES = 30;       // ... which has this long to go with one before it may make way
const SHOP_DAY = 40;           // files one shopper may add in a day
const PART_MINUTES = 10;       // a half-written file nothing was added to for this long was left by a copy that stopped

// What is accepted, and the ending each is saved with. A file is only ever sent
// back as one of these types (and `nosniff`), so nothing uploaded runs as a page.
// (Maps, so a type named "constructor" is looked up as a type and found to be none.)
const TYPES = new Map([
  ['image/jpeg', '.jpg'], ['image/png', '.png'], ['image/webp', '.webp'], ['image/gif', '.gif'],
  ['video/mp4', '.mp4'], ['video/quicktime', '.mov'], ['video/x-m4v', '.m4v'],
  ['audio/mpeg', '.mp3'], ['audio/mp4', '.m4a'], ['audio/x-m4a', '.m4a'], ['audio/aac', '.aac'],
  ['audio/wav', '.wav'], ['audio/x-wav', '.wav'], ['audio/ogg', '.ogg'], ['audio/webm', '.weba'],
  ['application/pdf', '.pdf'],
]);
const SENT_AS = new Map(); // ending -> the type it is sent back as (the first one listed for it)
for (const [type, ext] of TYPES) if (!SENT_AS.has(ext)) SENT_AS.set(ext, type);

const DIR = path.join(guard.DATA_DIR, 'upload', 'files'); // beside lib/store.js's data, on the disk the copies share
const PART = /^\.part-(\d+)-/; // an upload still arriving, and the bytes held for it
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\.[a-z0-9]{3,4})$/;
const DEVICE_KEY = /^[A-Za-z0-9_-]{16,64}$/;

const ANYONE = {
  most: MAX_BYTES,
  takes: /./,
  wrong: () => guard.fail(415, 'Add a photo, a video, a sound file or a PDF.'),
  large: () => guard.fail(413, 'Too large: the limit is {n} MB. Try a shorter video or a smaller file.', { n: MAX_BYTES / MB }),
};
const SHOPPER = {
  most: SHOP_BYTES,
  takes: /^image\/|^application\/pdf$/,
  wrong: () => guard.fail(415, 'Add a photo or a PDF.'),
  large: () => guard.fail(413, 'Too large: the limit is {n} MB. Try a smaller file.', { n: SHOP_BYTES / MB }),
};
const full = () => guard.fail(413, 'There is no room for more files here. The owner can delete some to make room.');
const tooFast = () => guard.fail(429, 'That is a lot of files at once. Wait a few minutes, then add more.');
const tooMany = () => guard.fail(429, 'That is all the files you can add today. Add more tomorrow.');
const cutOff = () => guard.fail(400, 'The upload was cut off. Try again.');
const notHere = () => guard.fail(404, 'That file is not here. It may have been deleted.');

const sha = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 32);
const metaName = (id) => id.slice(0, 36);
const urlOf = (id) => `/api/upload/file?id=${id}`;

/** The id a request names, or '' when it is not one of ours (so it is never a path). */
function idOf(req) {
  const id = new URL(req.url, 'http://localhost').searchParams.get('id') || '';
  const m = ID.exec(id);
  return m && SENT_AS.has(m[1]) ? id : '';
}

/** The owner, as VibeKit confirmed them, calling from this app's own pages. */
const isOwner = (ctx, req) => ctx.owner.isOwner(req) && ctx.owner.sameOrigin(req);

// The starter's own accounts, where it has them (lib/auth.js); the sign-in feature's (ctx.userFor) come first.
let libAuth = null;
try {
  libAuth = require('../../lib/auth');
} catch (err) {
  if (!err || err.code !== 'MODULE_NOT_FOUND') console.error('[features] upload: lib/auth.js did not load, files go by device:', err && err.message);
}
const accounts = (ctx) => typeof ctx.userFor === 'function' || !!(libAuth && typeof libAuth.userFor === 'function');
const userOf = (ctx, req) => (ctx.shopperFor ? ctx.shopperFor(req) : typeof ctx.userFor === 'function' ? ctx.userFor(req) : accounts(ctx) ? libAuth.userFor(req) : null);

/** The device a request comes from: `device-<hash>`, or null. */
function deviceOf(req) {
  const device = String(req.headers['x-vk-device'] || '');
  return DEVICE_KEY.test(device) ? `device-${sha(device)}` : null;
}

/** Who a request comes from, as saved beside their files: `account-<hash>`, else `device-<hash>`, else null. */
function person(ctx, req) {
  const user = userOf(ctx, req);
  return user && user.id ? `account-${sha(String(user.id))}` : deviceOf(req);
}

/**
 * Whether a file is this person's: they added it, or, where people also buy signed out, this device did
 * before they signed in. Never another account's.
 */
function isTheirs(ctx, req, record) {
  const by = [person(ctx, req), ctx.shopperFor ? deviceOf(req) : null];
  return by.some((who) => !!who && record.by === who);
}

/**
 * Whether this person may use a file they name by its id, which only the page that added it knows: theirs,
 * or one added signed in on this device where nobody is signed in now (a session ended before the order).
 */
function canUse(ctx, req, record) {
  const device = ctx.shopperFor ? deviceOf(req) : null;
  return isTheirs(ctx, req, record) || (!!device && record.device === device && person(ctx, req) === device);
}

/** With accounts on, files are for signed-in people and the owner: anyone else is asked to sign in. */
function signedIn(ctx, req, me) {
  if (!accounts(ctx)) return; // nobody can sign in here: a device is a person
  if (!isOwner(ctx, req) && !(me && me.startsWith('account-'))) throw guard.fail(401, 'Sign in to add a file.');
}

/** A file's own name as the page sent it (URI-encoded in `X-VK-Name`): one line, no folders. */
function nameOf(req) {
  let name = '';
  try { name = decodeURIComponent(String(req.headers['x-vk-name'] || '')); } catch { /* not a name: none is kept */ }
  return name.replace(/[\x00-\x1f\x7f]/g, '').replace(/^.*[\\/]/, '').trim().slice(0, MAX_NAME);
}

// Every kept file's record. A record never changes once written, so each look
// reads only the ones this copy has not seen yet, and drops the ones that are gone
// (another copy of the app may have added or deleted some: a deploy runs two for
// a moment on the same disk).
const seen = new Map(); // meta name -> record, or null for one that could not be read
function kept(ctx) {
  const meta = guard.records(ctx.store, 'upload', 'meta');
  const names = new Set(meta.names());
  for (const name of seen.keys()) if (!names.has(name)) seen.delete(name);
  for (const name of names) {
    if (seen.has(name)) continue;
    let record = null;
    try { record = meta.read(name); } catch { /* unreadable: logged by records(), left in place, not listed */ }
    seen.set(name, record && ID.test(record.id) && record.size > 0 ? record : null);
  }
  return [...seen.values()].filter(Boolean);
}

/** A record as the page gets it: never who added it, only whether that is the asker. */
const shown = (record, me) => ({
  id: record.id, url: urlOf(record.id), type: record.type, size: record.size,
  name: record.name || '', at: record.at, mine: !!me && record.by === me,
});

/**
 * The room taken right now: every upload still arriving on any copy of the app,
 * and every kept file. The parts are read first, the records second: an upload
 * that finishes in between (its record is written before its part is renamed) is
 * then counted twice for a moment, never missed.
 */
function taken(ctx) {
  const now = { files: 0, bytes: 0 };
  const silent = Date.now() - PART_MINUTES * 60 * 1000;
  for (const name of fs.readdirSync(DIR)) {
    const m = PART.exec(name);
    if (!m) continue;
    const part = path.join(DIR, name);
    try {
      // Its copy of the app stopped mid-upload: the part goes, and it holds nothing.
      if (fs.statSync(part).mtimeMs < silent) { fs.rmSync(part, { force: true }); continue; }
    } catch { continue; } // finished or removed meanwhile
    now.files += 1;
    now.bytes += Number(m[1]);
  }
  for (const record of kept(ctx)) {
    now.files += 1;
    now.bytes += record.size;
  }
  return now;
}

const over = (now) => now.files > MAX_FILES || now.bytes > MAX_TOTAL;

/** Whether a kept file can be opened: false for one whose deleting stopped between its bytes and its record. */
const whole = (record) => fs.existsSync(path.join(DIR, record.id));

/** Remove a kept file. The bytes, then the record: if either cannot go (the error is the server's to answer
 *  and log), the record is still there, so the file stays counted and listed, and trying again finishes it.
 *  No order takes it meanwhile (whole, above). */
function drop(ctx, id) {
  fs.rmSync(path.join(DIR, id), { force: true });
  guard.records(ctx.store, 'upload', 'meta').remove(metaName(id));
}

/**
 * The ids of the files that make way when `now` is taken: none while that is within the limits. In a shop
 * it is the oldest files that shoppers added and never ordered with, only as many as it takes. null when
 * there is no room even then.
 */
function making(ctx, now) {
  if (!over(now)) return [];
  if (!ctx.orders?.filesKept) return null;
  const needed = ctx.orders.filesKept();
  const since = new Date(Date.now() - SHOP_MINUTES * 60 * 1000).toISOString();
  const spare = kept(ctx).filter((r) => r.shopper && r.at < since && !needed.has(r.id)).sort((a, b) => (a.at < b.at ? 1 : -1));
  const left = { ...now };
  const going = [];
  while (over(left) && spare.length) {
    const record = spare.pop();
    going.push(record.id);
    left.files -= 1;
    left.bytes -= record.size;
  }
  return over(left) ? null : going;
}

/**
 * Hold `room` bytes and one file's place for an upload, or answer null when there is
 * none, not even with what can make way. The hold is the empty part file this makes, so
 * every copy of the app counts it; it ends when that file is renamed (saved) or removed
 * (failed). The part is made first and the room counted second, this upload's own part
 * included (why that needs no lock is at the top of this file). Nothing here waits.
 */
function hold(ctx, id, room) {
  fs.mkdirSync(DIR, { recursive: true });
  const part = path.join(DIR, `.part-${room}-${id}`);
  fs.closeSync(fs.openSync(part, 'wx'));
  try {
    if (making(ctx, taken(ctx))) return part;
  } catch (err) {
    fs.rmSync(part, { force: true });
    throw err;
  }
  fs.rmSync(part, { force: true });
  return null;
}

/**
 * Stream the request body into its part file. It goes to disk as it arrives and
 * never sits in memory, so a 40 MB video costs 40 MB of disk and nothing else.
 * Resolves to its size in bytes; on any failure the part is removed first.
 */
function receive(req, part, limits) {
  return new Promise((resolve, reject) => {
    // Closed before this route ran: its 'close' has come and gone, so nothing below would ever end it.
    if (req.destroyed) return fs.rm(part, { force: true }, () => reject(cutOff()));
    const out = fs.createWriteStream(part);
    let size = 0;
    let done = false;
    const stop = (err) => {
      if (done) return;
      done = true;
      req.unpipe(out);
      // Removed once the stream has let go of it (before that, a write still on its
      // way would leave the part behind), and only then is the person answered.
      const drop = () => fs.rm(part, { force: true }, () => reject(err));
      if (out.closed) drop(); else out.once('close', drop);
      out.destroy();
    };
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limits.most) stop(limits.large());
    });
    req.on('close', () => { if (!req.complete) stop(cutOff()); });
    req.on('error', () => stop(cutOff()));
    out.on('error', () => stop(guard.fail(500, 'Could not save the file. Try again.')));
    out.on('finish', () => {
      if (done) return;
      if (size === 0) return stop(guard.fail(400, 'The file was empty.'));
      done = true;
      resolve(size);
    });
    req.pipe(out);
  });
}

/** Count one more file from this visitor, or refuse it with what `refusal` gives. */
function count(key, most, minutes, refusal) {
  try {
    guard.limit(key, most, minutes * 60 * 1000);
  } catch (err) {
    throw Object.assign(refusal(), { wait: err.wait });
  }
}

/** Check a POST against every limit, then save its body and its record. Resolves to what the page gets. */
async function add(ctx, req) {
  const me = person(ctx, req);
  signedIn(ctx, req, me);
  const shopper = !!ctx.orders?.filesFrom && !isOwner(ctx, req);
  const limits = shopper ? SHOPPER : ANYONE;
  if (!isOwner(ctx, req)) count(`upload|${guard.clientKey(req)}`, ADDS, ADDS_MINUTES, tooFast);
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const ext = TYPES.get(type);
  if (!ext || !limits.takes.test(type)) throw limits.wrong();
  const declared = Number(req.headers['content-length']) || 0;
  if (declared > limits.most) throw limits.large();
  if (shopper) count(`upload-day|${guard.clientKey(req)}`, SHOP_DAY, 24 * 60, tooMany);

  const id = crypto.randomUUID() + ext;
  // The size the request states is held until it ends; one that states none holds a whole file's worth.
  const room = declared || limits.most;
  let part = hold(ctx, id, room);
  if (!part && ctx.orders?.letFilesGo) {
    await ctx.orders.letFilesGo();
    part = hold(ctx, id, room);
  }
  if (!part) throw full();
  const size = await receive(req, part, limits);
  const device = ctx.shopperFor ? deviceOf(req) : null;
  const record = { id, type: SENT_AS.get(ext), size, name: nameOf(req), by: me, ...(device && device !== me ? { device } : {}), ...(shopper ? { shopper } : {}), at: new Date().toISOString() };
  const meta = guard.records(ctx.store, 'upload', 'meta');
  const save = () => {
    // The record, then the rename: the file is counted as kept before its hold ends, never by neither.
    meta.write(metaName(id), record);
    fs.renameSync(part, path.join(DIR, id));
  };
  try {
    // In a shop, what makes way goes now. This turn (lib/store.js) is the one orders are saved in, so none
    // of those goes on an order meanwhile, on any copy of the app. Files still arriving make their own room.
    if (ctx.orders?.filesKept) {
      ctx.store.oneAtATime(() => {
        const going = making(ctx, kept(ctx).reduce((now, r) => ({ files: now.files + 1, bytes: now.bytes + r.size }), { files: 1, bytes: size }));
        if (!going) throw full();
        save(); // first: when it fails, the others are all still here
        for (const old of going) {
          // One that cannot go is still counted, and is among the first to go for the next file.
          try { drop(ctx, old); } catch (err) { console.error(`[features] upload: ${old} was to make way and could not be deleted:`, err && err.message); }
        }
      });
    } else save();
  } catch (err) {
    // No record, no file: nothing is kept that is not counted.
    try { meta.remove(metaName(id)); } finally { fs.rmSync(part, { force: true }); }
    throw err;
  }
  return shown(record, me);
}

/** Send a saved file, whole or the one range asked for. Ends the response itself. */
async function serve(req, res) {
  const id = idOf(req);
  const file = path.join(DIR, id);
  const st = id ? await fs.promises.stat(file).catch(() => null) : null;
  if (!st || !st.isFile()) throw notHere();
  // A browser keeps its copy but asks before each use ("no-cache"), so a deleted file
  // is gone for everyone at once. A saved file never changes: its id is its tag.
  const cache = { 'Cache-Control': 'no-cache', ETag: `"${id}"` };
  const has = String(req.headers['if-none-match'] || '').split(',').map((tag) => tag.trim().replace(/^W\//, ''));
  if (has.includes(cache.ETag)) {
    res.writeHead(304, cache);
    return res.end();
  }
  const headers = {
    ...cache,
    'Content-Type': SENT_AS.get(path.extname(id)),
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
  };
  let start = 0;
  let end = st.size - 1;
  let status = 200;
  // One range ("bytes=0-1", "bytes=100-", "bytes=-500"). Anything else is
  // ignored and the whole file is sent, which every player accepts.
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || '').trim());
  if (m && (m[1] || m[2])) {
    if (m[1]) { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1; }
    else { start = Math.max(0, st.size - Number(m[2])); }
    if (start > end || start >= st.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
      return res.end();
    }
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${st.size}`;
  }
  headers['Content-Length'] = st.size === 0 ? 0 : end - start + 1;
  res.writeHead(status, headers);
  if (req.method === 'HEAD' || st.size === 0) return res.end();
  pipeline(fs.createReadStream(file, { start, end }), res, () => {}); // closes the file too when the reader leaves early
}

/** Delete a file and its record, for the person who added it or the owner. */
function remove(ctx, req) {
  guard.limit(`upload-delete|${guard.clientKey(req)}`, 60, 60 * 1000);
  const me = person(ctx, req);
  signedIn(ctx, req, me);
  const id = idOf(req);
  const meta = guard.records(ctx.store, 'upload', 'meta');
  const record = id ? meta.read(metaName(id)) : null;
  if (!record || record.id !== id) throw notHere(); // the whole id, ending too: never a record whose file would stay behind
  if (!isOwner(ctx, req) && !canUse(ctx, req, record)) throw guard.fail(403, 'Only the person who added this file, or the owner, can delete it.');
  if (isOwner(ctx, req) || !ctx.orders?.filesKept) return drop(ctx, id);
  // One turn for the look and the deleting: an order that takes it is saved before both, or finds it gone.
  ctx.store.oneAtATime(() => {
    if (ctx.orders.filesKept().has(id)) throw guard.fail(409, 'This file is on an order, so only the owner can delete it.');
    drop(ctx, id);
  });
}

function routes(ctx) {
  const { json } = ctx;
  const send = guard.answer(json, serve);
  ctx.orders?.filesFrom?.({
    /** The file with this id as an order keeps it, or null when it is not here or not this shopper's to use. */
    find(req, id) {
      const record = kept(ctx).find((r) => r.id === id);
      return record && canUse(ctx, req, record) && whole(record) ? { id, type: record.type, name: record.name || '' } : null;
    },
    deviceOf,
    /** Where each kept file opens, by id. */
    urls: () => new Map(kept(ctx).map((r) => [r.id, urlOf(r.id)])),
  });
  return {
    'POST /api/upload/file': guard.answer(json, async (req, res) => {
      try {
        json(res, await add(ctx, req), 201, guard.PRIVATE);
      } catch (err) {
        req.resume(); // the rest of the body is read and dropped, so the page gets this answer and not a broken connection
        throw err;
      }
    }),
    'GET /api/upload/file': send,
    'HEAD /api/upload/file': send,
    'DELETE /api/upload/file': guard.answer(json, (req, res) => {
      remove(ctx, req);
      json(res, { ok: true }, 200, guard.PRIVATE);
    }),
    'GET /api/upload/list': guard.answer(json, (req, res) => {
      const me = person(ctx, req);
      signedIn(ctx, req, me);
      const named = new URL(req.url, 'http://localhost').searchParams.get('ids');
      const ids = named === null ? null : new Set(named.split(','));
      const mine = isOwner(ctx, req) ? () => true : (record) => (ids ? canUse : isTheirs)(ctx, req, record);
      // Asked by name, it is to use them: one that is half deleted is no longer there.
      const files = kept(ctx).filter((record) => (!ids || (ids.has(record.id) && whole(record))) && mine(record));
      files.sort((a, b) => (a.at < b.at ? 1 : -1));
      json(res, { files: files.map((record) => shown(record, me)) }, 200, guard.PRIVATE);
    }),
  };
}

module.exports = { routes };
