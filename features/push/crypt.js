// push, the arithmetic: which addresses a notice may go to, the app's own key pair, and how a notice is locked so
// that only the one browser can read it (RFC 8291, aes128gcm) and signed as this app's (RFC 8292, VAPID). Node only.
'use strict';

const crypto = require('crypto');

// The push services of the browsers there are. The address of a notice comes from a browser, so from anybody: the server
// asks none but these, over https, on the usual port. Never add a name an app's owner or a visitor could point elsewhere.
const HOSTS = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'];
const UNDER = ['.push.services.mozilla.com', '.push.apple.com', '.notify.windows.com'];
const LONGEST = 1000; // characters of an address
const CURVE = 'prime256v1'; // P-256

const b64 = (bytes) => Buffer.from(bytes).toString('base64url');

/** The address as a URL when it is one of a real push service, else null. */
function allowed(address) {
  if (typeof address !== 'string' || address.length > LONGEST || !/^https:\/\/[\x21-\x7e]+$/.test(address) || address.includes('\\')) return null;
  let url;
  try { url = new URL(address); } catch { return null; }
  if (url.protocol !== 'https:' || url.port !== '' || url.username || url.password || url.hash || address.split('/')[2].includes('@')) return null;
  return HOSTS.includes(url.hostname) || UNDER.some((end) => url.hostname.endsWith(end) && url.hostname.length > end.length) ? url : null;
}

const bytes = (text, size) => {
  if (typeof text !== 'string' || !/^[A-Za-z0-9_-]{1,100}={0,2}$/.test(text)) return null;
  const out = Buffer.from(text, 'base64url');
  return out.length === size ? out : null;
};

/** A browser's two keys, as they are kept, or null: a point that is really on the curve, and 16 bytes. */
function browserKeys(keys) {
  const point = bytes(keys && keys.p256dh, 65);
  const auth = bytes(keys && keys.auth, 16);
  if (!point || !auth || point[0] !== 4) return null;
  try { crypto.ECDH.convertKey(point, CURVE, undefined, undefined, 'uncompressed'); } catch { return null; }
  return { p256dh: b64(point), auth: b64(auth) };
}

/** A new key pair for the app: { public, private }. The public one goes to browsers, the private one nowhere. */
function makeKeys() {
  const { x, y, d } = crypto.generateKeyPairSync('ec', { namedCurve: CURVE }).privateKey.export({ format: 'jwk' });
  return { public: b64(Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')])), private: d };
}

/** What goes over the line for `text`: only the browser with these keys can read it. `fixed` is for the test, which has the RFC's own example. */
function lock(text, { p256dh, auth }, fixed = {}) {
  const theirs = Buffer.from(p256dh, 'base64url');
  const mine = crypto.createECDH(CURVE); // a key pair for this one notice
  if (fixed.key) mine.setPrivateKey(fixed.key); else mine.generateKeys();
  const own = mine.getPublicKey();
  const salt = fixed.salt || crypto.randomBytes(16);
  const derive = (from, with_, info, size) => Buffer.from(crypto.hkdfSync('sha256', from, with_, info, size));
  const shared = derive(mine.computeSecret(theirs), Buffer.from(auth, 'base64url'), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, own]), 32); // words: no, the standard's own name
  const cipher = crypto.createCipheriv('aes-128-gcm', derive(shared, salt, 'Content-Encoding: aes128gcm\0', 16), derive(shared, salt, 'Content-Encoding: nonce\0', 12));
  const size = Buffer.alloc(5);
  size.writeUInt32BE(4096, 0);
  size[4] = own.length;
  // One record, the last one: that is what the 2 behind the text says.
  return Buffer.concat([salt, size, own, cipher.update(Buffer.concat([Buffer.from(text), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
}

const signed = new Map(); // a push service -> { by, until, line }: one signature serves for half a day, as the services ask

/** The Authorization line that says which app this is, to the push service of `url`. `contact` is an https: address of the app. */
function vapid(url, keys, contact) {
  const now = Math.floor(Date.now() / 1000);
  const by = `${keys.public}|${contact}`;
  const had = signed.get(url.origin);
  if (had && had.by === by && had.until > now + 6 * 3600) return had.line;
  const point = Buffer.from(keys.public, 'base64url');
  const key = crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64(point.subarray(1, 33)), y: b64(point.subarray(33)), d: keys.private } });
  const until = now + 12 * 3600;
  const said = [{ typ: 'JWT', alg: 'ES256' }, { aud: url.origin, exp: until, sub: contact }].map((part) => b64(JSON.stringify(part))).join('.');
  const line = `vapid t=${said}.${b64(crypto.sign('sha256', Buffer.from(said), { key, dsaEncoding: 'ieee-p1363' }))}, k=${keys.public}`;
  if (signed.size > 50) signed.clear();
  signed.set(url.origin, { by, until, line });
  return line;
}

module.exports = { allowed, browserKeys, makeKeys, lock, vapid };
