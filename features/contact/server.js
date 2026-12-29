// contact, the server side. How to put it on a page: the top of client.js.
//
//   GET  /api/contact/about  -> { call, message, email, map, fields }   each way { href, text }, or null while it is '' below
//   POST /api/contact/send   { key, name, contact, message, fields, took, website }  -> { ok }
//   GET  /api/contact/inbox?show=30         -> { messages, unread, total }   this and the next two are the owner's only
//   POST /api/contact/read    { id, read }  -> { ok }
//   POST /api/contact/remove  { id }        -> { ok }
//
// A message is saved first, then emailed to the owner's VibeKit address, EMAILS_A_DAY new ones at
// most (an email that fails is tried again on top of that): past that, or when the email fails,
// the message is in the owner's list all the same.
// `key` is made by the page for each press, so a press sent again after a lost answer is
// still one message and one email. Saved under lib/data/contact/: messages/<id>.json, only made
// or deleted, never rewritten; read/<id>.json (the owner has read it); gone/<id>.json (a message
// that is no longer kept: its press, sent again, does not bring it back); untold/<id>.json (its
// email is not out yet: how often it was tried, and when last); emails/day.json (today's count).
'use strict';

const crypto = require('crypto');
const guard = require('./guard');
// ── EDIT THESE: only what the owner gave you, never a made-up one. '' = that button is not drawn ──
const CALL = '';      // the number people call, with its country code: '+<country><number>', spaces are fine
const SMS = '';       // the number people text, written the same way
const WHATSAPP = '';  // the WhatsApp number, written the same way; when it is there, "message" opens WhatsApp, not a text
const EMAIL = '';     // the address people write to. It is shown on the page; the form never shows one
const PLACE = '';     // the street address, as a map app would find it
const FIELDS = [      // up to three more questions in the form, for example:
  // { name: 'day', label: 'Which day?', type: 'date' },
  // { name: 'size', label: 'How big is it?', options: ['Small', 'Large'], required: true },
];
// ──────────────────────────────────────────────────────────────────────────────────────────────

const MAX = { name: 80, contact: 120, message: 4000, field: 200 }; // characters
const MAX_KEPT = 500;   // messages saved; past it the oldest read ones are cleared, never an unread one
const LEAST_MS = 2000;  // a person needs longer than this to fill the form in; a program does not
const PER_VISITOR = 5;  // messages from one visitor in ten minutes
const EMAILS_A_DAY = 5; // new messages emailed to the owner, from all visitors together. The free plan lets the whole app send 10; on a paid one this can be more
const TRIES = 3;        // times an email is tried before the owner's list has to do
const RETRY_MS = 5 * 60 * 1000; // from one try to the next. Longer than a try can take, so no two copies of the app are at one email
const ADDRESS = /^[^\s@,;:<>"\p{Cs}]+@[^\s@,;:<>"\p{Cs}]+\.[^\s@,;:<>"\p{Cs}]+$/u; // one the platform takes as a reply-to address: no "mailto:" before it, and no half a character (\p{Cs}, an emoji cut in two), which would arrive as another address
const DIGIT = /\p{Nd}/u;
/** The digits of any script as 0 to 9. Unicode keeps each script's ten side by side, 0 first. */
const digits = (text) => text.replace(/\p{Nd}/gu, (d) => {
  const at = d.codePointAt(0);
  let zero = at;
  while (DIGIT.test(String.fromCodePoint(zero - 1))) zero -= 1;
  return String((at - zero) % 10);
});
/** What was typed as one line, with no control characters: safe in a list, an email and a header. */
const line = (v) => (typeof v === 'string' ? v : '').replace(/[\s\p{Cc}]+/gu, ' ').trim();
const lines = (v) => (typeof v === 'string' ? v : '').replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]/gu, '').trim();
/** For a link: half a character would make encodeURIComponent throw. */
const coded = (v) => encodeURIComponent(line(v).replace(/\p{Cs}/gu, '\ufffd'));
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const isPhone = (v) => /^\+?[\d\s().\/-]+$/.test(v) && v.replace(/\D/g, '').length >= 6;
const problem = (text) => { console.error(`[features] contact: ${text} (features/contact/server.js)`); };

/** '+…' with digits only, or '' with a line in the log when it is not an international number. */
function number(name, typed) {
  const clean = digits(String(typed)).replace('(0)', '').replace(/[\s().\/-]/g, '').replace(/^00/, '+');
  if (!clean || /^\+[1-9]\d{7,14}$/.test(clean)) return clean;
  problem(`${name} "${typed}" is not a phone number with its country code ("+" first), so its button is not drawn`); // words: no, for the log
  return '';
}

/** The links of the buttons, made here once, at start. */
function ways() {
  const link = (scheme, clean, typed) => (clean ? { href: scheme + clean, text: line(typed) } : null);
  const whatsapp = number('WHATSAPP', WHATSAPP).slice(1);
  const email = ADDRESS.test(line(EMAIL)) ? coded(EMAIL).replace('%40', '@') : '';
  if (EMAIL && !email) problem(`EMAIL "${EMAIL}" is not an email address, so its button is not drawn`); // words: no, for the log
  return {
    call: link('tel:', number('CALL', CALL), CALL),
    message: whatsapp ? { ...link('https://wa.me/', whatsapp, WHATSAPP), whatsapp: true } : link('sms:', number('SMS', SMS), SMS),
    email: link('mailto:', email, EMAIL),
    map: link('https://www.google.com/maps/search/?api=1&query=', coded(PLACE), PLACE),
  };
}

/** The declared questions that can be asked. A wrong one is left out, with a line in the log. */
function questions() {
  const seen = new Set(['name', 'contact', 'message']);
  const good = (f) => f && /^[A-Za-z][\w-]{0,30}$/.test(f.name) && !seen.has(f.name) && line(f.label) && (f.options === undefined || (Array.isArray(f.options) && f.options.length)) && seen.add(f.name);
  const kept = FIELDS.filter((f) => good(f) || problem(`a field needs its own name (letters and digits), a label, and options as a list if it has any: ${JSON.stringify(f)} is left out`)); // words: no, for the log
  if (kept.length > 3) problem('only the first three FIELDS are asked'); // words: no, for the log
  return kept.slice(0, 3).map((f) => ({ name: f.name, label: line(f.label), required: !!f.required, type: f.type === 'date' ? 'date' : 'text', options: f.options ? f.options.map((o) => line(String(o))) : null }));
}

function routes({ json, ownerOnly, store }) {
  const [messages, seen, gone, untold, emails] = ['messages', 'read', 'gone', 'untold', 'emails'].map((folder) => guard.records(store, 'contact', folder));
  const about = { ...ways(), fields: questions() };
  // One at a time, also across the two copies of the app that run side by side during a deploy.
  const locked = (fn) => (store.oneAtATime ? store.oneAtATime(fn) : fn());

  const [url, token, home] = [process.env.VIBEKIT_EMAIL_URL, process.env.VIBEKIT_AI_TOKEN, process.env.VIBEKIT_APP_URL];
  const canEmail = !!(url && token);

  /** Email the owner about a saved message. Not waited for, and what goes wrong is logged without the message or an address. */
  async function tell(m, last) {
    const canReply = ADDRESS.test(m.contact);
    // In the app's own language. What was typed stays as it was typed.
    const say = (text, holes = {}) => esc(text).replace(/\{(\w+)\}/g, (hole, name) => holes[name] || hole);
    const open = guard.t(null, 'Open your app');
    const at = { contact: `<span dir="ltr">${esc(m.contact)}</span>` };
    const text = `<p>${say(guard.t(null, '{name} wrote to you from your app.'), { name: `<strong>${esc(m.name)}</strong>` })}</p><p dir="auto" style="white-space:pre-wrap">${esc(m.message)}</p>`
      + m.fields.map((f) => `<p><strong>${esc(f.label)}</strong><br>${esc(f.value)}</p>`).join('')
      + `<p>${canReply ? say(guard.t(null, 'Reply to this email to answer them at {contact}.'), at) : say(guard.t(null, 'Answer them at {contact}.'), at)}</p>`
      + `${last ? `<p>${say(guard.t(null, 'This is the last new message emailed today. What people write after it is in your app.'))}</p>` : ''}${home ? `<p><a href="${esc(home)}">${say(open)}</a></p>` : ''}`;
    const html = /^(?:ar|ckb|dv|fa|he|ps|sd|ug|ur|yi)\b/.test(guard.t(null, 'en')) ? `<div dir="rtl">${text}</div>` : text; // its language, by its code
    // No words of the visitor's in the subject: the platform refuses some words there, and a name can be one of them.
    const subject = guard.t(null, 'New message from your app, {when} UTC', { when: m.at.slice(0, 16).replace('T', ' ') });
    try {
      const body = JSON.stringify({ to: 'owner', subject, html, ...(canReply ? { replyTo: m.contact } : {}) });
      const res = await fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body, redirect: 'error', signal: AbortSignal.timeout(15000) });
      if (res.ok) untold.remove(m.id);
      else console.error(`[features] contact: the owner's email was not sent (${res.status === 429 ? "the app's email limit is reached" : `answered ${res.status}`}); the message is in their list`); // words: no, for the log
    } catch (err) {
      console.error(`[features] contact: the owner's email was not sent (${(err && err.cause && err.cause.code) || (err && err.name)}); the message is in their list`);
    }
  }

  /** The messages whose email is not out, because a publish ended the app in between or the email failed: tried again. */
  function tellAgain() {
    try {
      for (const id of untold.names()) {
        let last = false;
        const m = locked(() => {
          const due = untold.read(id);
          if (!due || Date.now() - due.at < RETRY_MS) return null; // out meanwhile, or being tried right now
          const found = due.tries < TRIES && !seen.read(id) && messages.read(id);
          if (!found) { untold.remove(id); return null; }
          untold.write(id, { ...due, tries: due.tries + 1, at: Date.now() });
          last = due.last;
          return found;
        });
        if (m) tell(m, last);
      }
    } catch (err) { console.error(`[features] contact: the emails not sent yet could not be looked at (${err && (err.code || err.message)})`); }
  }
  if (canEmail) { // at the start of the app, then as long as it runs
    tellAgain();
    setInterval(tellAgain, RETRY_MS).unref();
  }

  /** A message is no longer kept. Its receipt stays much longer than a press can be sent again: the last 500 at least. */
  function drop(id) {
    gone.create(id, {});
    for (const folder of [messages, seen, untold]) folder.remove(id);
    if (gone.names().length > 1000) for (const old of gone.oldest(500)) gone.remove(old);
  }

  /** What has to go for one more: the oldest read messages. Full of unread ones: nothing is lost, the new one is refused. */
  function tooMany() {
    const over = messages.names().length - MAX_KEPT + 1;
    if (over <= 0) return [];
    const read = new Set(seen.names());
    const old = messages.oldest(Infinity).filter((id) => read.has(id)).slice(0, over);
    if (old.length < over) {
      console.error(`[features] contact: ${MAX_KEPT} messages wait unread, so a new one was refused; the owner has to read or delete some`);
      throw guard.fail(507, 'The message box is full, so this was not sent. Try again later.');
    }
    return old;
  }

  const known = (id) => messages.read(id) || gone.read(id);
  /** Save a message, once. Returns the email that is due for it, if this call saved it and there is one left today. */
  function save(m) {
    if (known(m.id)) return null;
    const old = tooMany();
    const day = m.at.slice(0, 10);
    const today = emails.read('day');
    const n = today && today.day === day ? today.n : 0;
    const due = canEmail && n < EMAILS_A_DAY ? { tries: 1, at: Date.now(), last: n + 1 === EMAILS_A_DAY } : null;
    if (due) untold.write(m.id, due); // before the message: if the app ends between the two, no message is left without its email
    if (!messages.create(m.id, m)) return null;
    if (due) emails.write('day', { day, n: n + 1 });
    else if (canEmail) console.error(`[features] contact: today's ${EMAILS_A_DAY} emails to the owner are used, so a new message is only in their list`);
    for (const id of old) drop(id); // only now that the new one is there
    return due;
  }
  const ownerPost = (change) => ownerOnly(guard.answer(json, async (req, res) => {
    const { id, read } = await guard.readSmall(req, 1024);
    if (!/^[a-f0-9]{32}$/.test(String(id))) throw guard.fail(400, 'Which message?');
    locked(() => { if (messages.read(id)) change(id, read); });
    json(res, { ok: true }, 200, guard.PRIVATE);
  }));
  return {
    'GET /api/contact/about': guard.answer(json, (req, res) => json(res, about, 200, guard.PRIVATE)),
    'POST /api/contact/send': guard.answer(json, async (req, res) => {
      const who = guard.clientKey(req);
      guard.limit(`contact|${who}`, 30, 60 * 1000);
      const body = await guard.readSmall(req, 32 * 1024);
      if (!/^[A-Za-z0-9-]{16,64}$/.test(String(body.key))) throw guard.fail(400, 'That could not be read');
      // One press is one message, whatever the questions are by now: sent again it is answered again, not saved or emailed again.
      const id = crypto.createHash('sha256').update(String(body.key)).digest('hex').slice(0, 32);
      if (known(id)) { json(res, { ok: true }, 200, guard.PRIVATE); return; }
      const m = { name: line(body.name), contact: line(body.contact), message: lines(body.message), fields: [] };
      if (!m.name || !m.contact || !m.message) throw guard.fail(400, 'Write your name, an email address or phone number, and a message.');
      if (isPhone(digits(m.contact))) m.contact = digits(m.contact);
      else if (!ADDRESS.test(m.contact)) throw guard.fail(400, 'Write an email address or a phone number, so you can be answered.');
      const given = body.fields && typeof body.fields === 'object' ? body.fields : {};
      for (const f of about.fields) {
        const value = line(given[f.name]);
        if (value ? (f.options && !f.options.includes(value)) || (f.type === 'date' && !/^\d{4}-\d\d-\d\d$/.test(value)) : f.required) throw guard.fail(400, '{question}: this needs an answer.', { question: f.label });
        if (value) m.fields.push({ label: f.label, value });
      }
      if (['name', 'contact', 'message'].some((k) => m[k].length > MAX[k]) || m.fields.some((f) => f.value.length > MAX.field)) throw guard.fail(400, 'That is too long to send. Make it shorter.');
      // A program fills in the field nobody sees, or answers at once. It is told so, in case it was a person after all.
      if (body.website || !(Number(body.took) >= LEAST_MS)) throw guard.fail(409, 'That was very quick, so it was not sent. Read it over, then send it again.');
      guard.limit(`contact-sent|${who}`, PER_VISITOR, 10 * 60 * 1000);
      const saved = { id, at: new Date().toISOString(), ...m };
      const due = locked(() => save(saved));
      if (due) tell(saved, due.last);
      json(res, { ok: true }, 200, guard.PRIVATE);
    }),
    'GET /api/contact/inbox': ownerOnly(guard.answer(json, (req, res) => {
      const show = Math.min(MAX_KEPT, Math.max(1, parseInt(new URL(req.url, 'http://app').searchParams.get('show'), 10) || 30));
      const read = new Set(seen.names());
      const all = messages.oldest(Infinity).reverse(); // the newest first
      const unread = all.filter((id) => !read.has(id));
      const shown = [...unread, ...all.filter((id) => read.has(id))].slice(0, show).map((id) => messages.read(id)).filter(Boolean);
      json(res, { messages: shown.map((m) => ({ ...m, read: read.has(m.id) })), unread: unread.length, total: all.length }, 200, guard.PRIVATE);
    })),
    'POST /api/contact/read': ownerPost((id, read) => { if (read === false) seen.remove(id); else seen.create(id, {}); }),
    'POST /api/contact/remove': ownerPost(drop),
  };
}

module.exports = { routes };
