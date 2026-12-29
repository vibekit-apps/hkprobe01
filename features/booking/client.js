// booking, the page side: people pick a service, a day and a free time and ask to book it.
// (Server side, the services, the open hours, the time zone and what is saved:
// features/booking/server.js. Its top lines are the ones to change for a business.)
//
// In the page, with no code at all:
//
//   <div data-vk="booking"></div>    the services, the days and the free times, then a name and an
//                                    email or phone; below, this person's bookings, and for the
//                                    owner every upcoming one, to confirm or decline
//
// From the app's own code, to draw its own:
//
//   vkBooking.open({ service, date })   Promise of { timezone, today, services, days, service, date, times }
//                                       (both optional: the first service, the first day with a free time)
//   vkBooking.book({ service, date, time, name, contact, note })   Promise of the booking
//   vkBooking.mine()                    Promise of this person's upcoming bookings, soonest first
//   vkBooking.cancel(id)                cancel one of this person's own
//   vkBooking.all()                     the owner only: Promise of every upcoming booking, soonest first (none once they sign out)
//   vkBooking.decide(id, 'confirmed')   the owner only: or 'declined'; Promise of the booking (null once they sign out)
//   vkBooking.mount(el)                 fill el, and every data-vk="booking" inside it
//   document.addEventListener('vk-booking', (e) => e.detail.bookings)   after this person's list changes
//
// A booking is { id, service, serviceName, minutes, date: 'YYYY-MM-DD', time: 'HH:MM', status,
// name, contact, note }, its date and time on the business's clock. Its status is 'pending'
// until the owner decides, then 'confirmed' or 'declined', or 'cancelled' by its person. The
// owner gets an email for each new one. A signed-in person's bookings follow their account;
// anyone else's stay with this device.
;(() => {
  'use strict';
  try {
    // kit: begin (these lines open every features/*/client.js; check:features holds them equal)
    // A feature updated by itself can load after an older one: what that one's kit has not got is added to it. A send() from
    // before lang() gives way: it does not tell the server which language to answer in.
    const kit = window.vkKit = (() => {
      /** A new element with a class and a text. Text only, never HTML. */
      const el = (tag, cls, text) => {
        const node = document.createElement(tag);
        if (cls) node.className = cls;
        if (text !== undefined && text !== null) node.textContent = String(text);
        return node;
      };
      /** Add a <style> once. A feature's CSS lives in its client.js, not in the app's stylesheet. */
      const css = (id, text) => {
        if (document.getElementById(id)) return;
        const style = el('style', '', text);
        style.id = id;
        (document.head || document.documentElement).appendChild(style);
      };
      /** The page's language as Intl takes it: its <html lang>, which the `languages` feature keeps right, else English. */
      const lang = () => { try { return Intl.getCanonicalLocales(document.documentElement.lang.trim().replace(/_/g, '-'))[0] || 'en'; } catch { return 'en'; } };
      /** For days, times and prices: that language with the region of the person's own browser when it is the same one. English on a British phone is en-GB. */
      const locale = () => { const page = lang(); return (navigator.languages || []).find((l) => l.split('-')[0] === page) || page; };
      /**
       * A feature's words. const t = kit.words('sign-in'), then t('Signed in as {email}', { email }), and by a number
       * t({ one: '{n} place left', other: '{n} places left' }, { n }). The English is the key of its line in words/<code>.json
       * (features/loader.js brings those of this app's languages as window.vkWords) and shows when there is none.
       * Call t() when something is drawn, not once at load: the page's language can change ('vk-language').
       */
      const words = (name) => (text, values) => {
        const own = (from, key) => (from && {}.hasOwnProperty.call(from, key) ? from[key] : undefined);
        const given = values || {};
        const key = text.other || text;
        let by = lang();
        let code = by.toLowerCase();
        let line;
        for (;;) {
          const all = own(window.vkWords, code);
          line = own(own(all, ''), key) || own(own(all, name), key);
          if (line || code === 'en') break;
          code = code.includes('-') ? code.slice(0, code.lastIndexOf('-')) : 'en'; // pt-br, pt, English
        }
        line = line || text;
        if (code === 'en' && !/^en\b/.test(by)) by = 'en';
        if (typeof line !== 'string') line = line[new Intl.PluralRules(by).select(given.n)] || line.other;
        return line.replace(/\{(\w+)\}/g, (hole, k) => { const v = own(given, k); return v === undefined ? hole : k === 'n' && typeof v === 'number' ? v.toLocaleString(by) : String(v); });
      };
      const t = words('');
      /** Put a line in `node`, with elements in its holes: kit.fill(p, t('Signed in as {email}'), { email: node }). */
      const fill = (node, line, parts) => {
        node.replaceChildren(...line.split(/(\{\w+\})/).map((part) => (part[0] === '{' && parts[part.slice(1, -1)]) || part));
        return node;
      };
      /** Run once the page's elements exist. An error in one feature stops only that one. */
      const ready = (fn) => {
        const run = () => { try { fn(); } catch (err) { console.error('[vk-features]', err); } };
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else setTimeout(run, 0);
      };
      /** The signed-in person's session token, wherever this app keeps it, or null. */
      const token = () => {
        try {
          if (window.vkSignIn && window.vkSignIn.token()) return window.vkSignIn.token();
          if (typeof getToken === 'function') return getToken() || null;
        } catch { /* no token */ }
        return null;
      };
      /** Call this app's API as the signed-in person. Resolves to the JSON; rejects with an Error that has .status and a message fit to show. */
      const send = async (method, path, body, headers) => {
        const started = Date.now();
        const bearer = token();
        const text = body === undefined ? undefined : JSON.stringify(body);
        // How long one try may take before it is given up. A model's answer and the owner's page (it runs the app's own
        // functions) take longer than the rest; a photo or a recording on its way up has no limit, as a slow line needs its time.
        // Nor has joining a call: the answer, however late, is what gives an unused place back (features/calls has its own limit).
        const most = (text && text.length > 100000) || path === '/api/calls/join' ? 0 : /^\/api\/(ai|create|owner-page|voice)\//.test(path) ? 150000 : 30000;
        for (;;) {
          const asked = lang(); // the server answers in it
          const h = Object.assign({ 'X-Vk-Lang': asked }, headers);
          if (body !== undefined) h['Content-Type'] = 'application/json';
          if (bearer) h.Authorization = `Bearer ${bearer}`;
          const cut = new AbortController();
          const timer = most ? setTimeout(() => cut.abort(), most) : 0;
          let res;
          let data;
          try {
            res = await fetch(path, { method, headers: h, body: text, cache: 'no-store', signal: cut.signal });
            data = await res.json().catch(() => null);
          } catch { /* told below */ } finally { clearTimeout(timer); }
          if (cut.signal.aborted) throw new Error(t('The app took too long to answer. Check your connection and try again.'));
          if (!res) throw new Error(t('No connection. Check it and try again.'));
          // The app is waking up: the platform says so, and the call is tried again for up to a minute.
          if (res.status === 503 && data && data.placeholder === 'waking' && Date.now() - started < 60000) {
            await new Promise((r) => setTimeout(r, (Number(data.retryAfter) || 5) * 1000));
            continue;
          }
          if (res.ok) return data;
          // The page can speak another language by now, and then the server's words are not said.
          throw Object.assign(new Error((data && data.error && lang() === asked) ? data.error : t('Something went wrong. Try again.')), { status: res.status });
        }
      };
      /** Promise<boolean>: is this the app's owner? Asked once per page. */
      let asked = null;
      const owner = () => asked || (asked = send('GET', '/api/owner/me').then((me) => !!(me && me.owner), () => false));
      /**
       * Colors for what lies above the page. An app that names both `paper` and `ink` gets those two, from the styles. When it
       * names one or none, take the ink the page is drawn in and a paper it can be read on: one named color beside a fixed
       * one can be dark on dark. `swap` turns them round, for the short message.
       */
      const paint = (node, paper, ink, swap) => {
        node.style.backgroundColor = node.style.color = '';
        if (swap === false || typeof getComputedStyle !== 'function') return;
        const root = getComputedStyle(document.documentElement);
        const named = (name) => !!root.getPropertyValue(name).trim();
        if (named(paper) && named(ink)) return;
        const light = (css) => {
          const m = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(css);
          return m ? [0.2126, 0.7152, 0.0722].reduce((sum, part, i) => sum + part * (m[i + 1] / 255 <= 0.04045 ? m[i + 1] / 3294.6 : ((m[i + 1] / 255 + 0.055) / 1.055) ** 2.4), 0) : NaN;
        };
        const page = getComputedStyle(document.body);
        const reads = (css) => (Math.max(light(css), light(page.color)) + 0.05) / (Math.min(light(css), light(page.color)) + 0.05) >= 4.5;
        node.style.backgroundColor = named(paper) ? `var(${paper})` : '';
        const own = named(paper) ? getComputedStyle(node).backgroundColor : '';
        const back = [own, page.backgroundColor, root.backgroundColor, 'rgb(255, 255, 255)'].find(reads);
        const pair = back ? [back, page.color] : ['#fff', '#111'];
        if (swap) pair.reverse();
        [node.style.backgroundColor, node.style.color] = pair;
      };
      /**
       * One short message. A page whose toast(message, isError) means something else by its second word says how:
       *   window.vkSay = (message, good) => { ... }     good is false for a problem
       * That wins, then the page's own toast(), else a small one of ours.
       */
      let note = null;
      let noteTimer = 0;
      const say = (message, isError) => {
        try { if (typeof window.vkSay === 'function') { window.vkSay(String(message), !isError); return; } } catch { /* the page's vkSay failed: try the next */ }
        try { if (typeof toast === 'function') { toast(String(message), !!isError); return; } } catch { /* the page's toast failed: use ours */ }
        css('vk-say-css', '.vk-say{position:fixed;inset-inline:0;inset-block-end:1.25rem;z-index:60;inline-size:fit-content;max-inline-size:calc(100% - 2.5rem);margin-inline:auto;padding:.625rem 1.125rem;border-radius:999px;background:var(--fg,#111);color:var(--bg,#fff);font-size:.875rem;font-weight:600;text-align:center}.vk-say.vk-bad{background:#c62828;color:#fff}');
        if (!note) {
          note = el('div');
          note.setAttribute('role', 'status');
          note.setAttribute('aria-live', 'polite');
          document.body.appendChild(note);
        }
        note.className = isError ? 'vk-say vk-bad' : 'vk-say';
        paint(note, '--bg', '--fg', !isError);
        note.textContent = String(message);
        note.hidden = false;
        clearTimeout(noteTimer);
        noteTimer = setTimeout(() => { note.hidden = true; }, 3500);
      };
      /** Tell the page every feature is in place: one 'vk-features-ready' on document, after the default UI is drawn. */
      let fired = false;
      const done = () => {
        if (fired) return;
        fired = true;
        ready(() => setTimeout(() => { window.vkFeaturesReady = true; document.dispatchEvent(new Event('vk-features-ready')); }, 0));
      };
      const older = window.vkKit;
      return Object.assign({ el, css, lang, locale, words, fill, ready, token, send, owner, paint, say, done }, older, older && !older.lang && { send });
    })();
    // kit: end
    const t = kit.words('booking');

    const CSS = '.vk-booking{display:grid;gap:1.5rem}.vk-booking section{display:grid;gap:.75rem;margin:0}.vk-booking h3{margin:0;font-size:1rem}.vk-booking-chips{display:flex;flex-wrap:wrap;gap:.5rem}.vk-booking-days{display:flex;gap:.5rem;margin-inline:-.25rem;padding:.25rem;scroll-padding-inline:.25rem;overflow-x:auto;scroll-snap-type:x proximity;scrollbar-width:none;-webkit-overflow-scrolling:touch}.vk-booking-days::-webkit-scrollbar{display:none}.vk-booking-times{display:grid;grid-template-columns:repeat(auto-fill,minmax(5.5rem,1fr));gap:.5rem}button.vk-booking-chip.vk-booking-chip{all:unset;box-sizing:border-box;display:inline-flex;flex:none;flex-direction:column;align-items:center;justify-content:center;gap:.125rem;min-block-size:2.75rem;min-inline-size:2.75rem;padding:.375rem .875rem;border:1px solid var(--border,#e5e7eb);border-radius:var(--radius,.75rem);background:var(--card,#f4f4f5);color:var(--fg,#111);font-size:.9375rem;font-weight:600;line-height:1.2;text-align:center;cursor:pointer;scroll-snap-align:start;-webkit-tap-highlight-color:transparent}button.vk-booking-chip.vk-booking-chip[aria-pressed="true"]{border-color:var(--accent,#4f46e5);background:var(--accent,#4f46e5);color:var(--on-accent,#fff)}button.vk-booking-chip.vk-booking-chip:focus-visible{outline:2px solid var(--accent,#4f46e5);outline-offset:2px}button.vk-booking-chip.vk-booking-chip:where(.vk-booking-times *){padding-inline:.25rem;white-space:nowrap}.vk-booking-chip small{font-size:.75rem;font-weight:500;opacity:.8}.vk-booking-chip[aria-pressed="true"] small{opacity:1}button.vk-booking-chip.vk-booking-day{min-inline-size:4.25rem}.vk-booking-msg{margin:0;color:var(--mute,#6b7280);font-size:.875rem}.vk-booking-error{margin:0;color:var(--danger,#c62828);font-size:.875rem;font-weight:600;overflow-wrap:anywhere}.vk-booking-error:empty{display:none}.vk-booking form{display:grid;gap:.25rem;margin:0}:where(.vk-booking label){display:grid;gap:.375rem;margin-block-end:.5rem;font-size:.875rem;font-weight:600}:where(.vk-booking input,.vk-booking textarea){box-sizing:border-box;inline-size:100%;min-block-size:2.75rem;padding:.625rem .875rem;border:1px solid var(--border,#e5e7eb);border-radius:var(--radius,.75rem);background:var(--bg,#fff);color:var(--fg,#111);font:inherit;font-size:1rem;font-weight:400}:where(.vk-booking form>button){border:0;border-radius:var(--radius,.75rem);background:var(--accent,#4f46e5);color:var(--on-accent,#fff);font:inherit;font-weight:600;cursor:pointer}.vk-booking form>button{inline-size:100%;min-block-size:3rem;margin-block-start:.25rem}.vk-booking-done{padding:1rem;border:1px solid var(--border,#e5e7eb);border-radius:var(--radius,.75rem);background:var(--card,#f4f4f5)}.vk-booking-done p{margin:0;overflow-wrap:anywhere}.vk-booking ul{display:grid;gap:.5rem;margin:0;padding:0}.vk-booking li{display:grid;gap:.5rem;margin:0;padding:.75rem;border:1px solid var(--border,#e5e7eb);border-radius:var(--radius,.75rem);background:var(--card,#f4f4f5);list-style:none}.vk-booking li p{margin:0;overflow-wrap:anywhere}.vk-booking li small{color:var(--mute,#6b7280)}.vk-booking-pill{justify-self:start;padding:.125rem .625rem;border-radius:999px;background:var(--raise,#e5e7eb);color:var(--fg,#111);font-size:.75rem;font-weight:700}.vk-booking-pill.vk-booking-confirmed{background:var(--ok,#2e7d32);color:var(--on-accent,#fff)}.vk-booking-pill.vk-booking-declined,.vk-booking-pill.vk-booking-cancelled{border:1px solid var(--border,#e5e7eb);background:none;color:var(--mute,#6b7280)}.vk-booking-acts{display:flex;flex-wrap:wrap;gap:.5rem}.vk-booking-acts>button{inline-size:auto;min-block-size:2.75rem;margin:0;padding-inline:1rem}@media (min-width:576px){.vk-booking li{grid-template-columns:minmax(0,1fr) auto;align-items:center}.vk-booking li>.vk-booking-acts{grid-column:2;grid-row:1/span 2;justify-content:flex-end}}';

    const DEVICE = 'vk-device';
    const DEVICE_KEY = /^[A-Za-z0-9_-]{16,64}$/;
    const newKey = () => {
      const bytes = new Uint8Array(16);
      if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
      else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    };
    /** This device's random key: whose a booking is while nobody is signed in. */
    const device = () => {
      try {
        let key = localStorage.getItem(DEVICE) || '';
        if (!DEVICE_KEY.test(key)) {
          key = window.vkDevice || newKey(); // the one this page made while storage was closed or full, so nothing it kept is lost
          localStorage.setItem(DEVICE, key);
        }
        return window.vkDevice = key;
      } catch {
        return window.vkDevice || (window.vkDevice = newKey()); // storage is closed (private mode) or full: the key lasts for this visit, one key for every switch on the page
      }
    };
    const call = (method, path, body) => kit.send(method, path, body, { 'X-VK-Device': device() });
    // Who is here: the session's token, or '' for this device.
    const who = () => kit.token() || '';

    // ---- words for days and times: as the page's language writes them, on the business's clock ----
    const formats = {}; // by language and options: made once, there are many days and times
    const format = (options) => {
      const by = kit.locale();
      const key = by + JSON.stringify(options);
      if (!formats[key]) {
        try { formats[key] = new Intl.DateTimeFormat(by, Object.assign({ timeZone: 'UTC' }, options)); } catch { formats[key] = new Intl.DateTimeFormat('en-US', Object.assign({ timeZone: 'UTC' }, options)); }
      }
      return formats[key];
    };
    const asDate = (date, time) => new Date(`${date}T${time || '12:00'}:00Z`);
    const weekdayLabel = (date) => format({ weekday: 'short' }).format(asDate(date));
    const shortLabel = (date) => format({ month: 'short', day: 'numeric' }).format(asDate(date));
    const timeLabel = (date, time) => format({ hour: 'numeric', minute: '2-digit' }).format(asDate(date, time));
    const dayLabel = (date) => format({ weekday: 'short', month: 'short', day: 'numeric' }).format(asDate(date));
    const when = (b) => t('{date}, {time}', { date: dayLabel(b.date), time: timeLabel(b.date, b.time) });
    const nextDay = (date) => new Date(asDate(date).getTime() + 86400000).toISOString().slice(0, 10);
    /** "Times are New York time", only for a visitor whose own clock is set elsewhere. */
    const zoneNote = (zone) => {
      let here = '';
      try { here = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch { /* unknown: say it */ }
      if (!zone || zone === here) return '';
      let place = zone.split('/').pop().replace(/_/g, ' ');
      // That is the city's English name. Beside words in another language stands that language's name for the zone.
      if (!/^en\b/.test(kit.lang()) && t('Times are {place} time.') !== 'Times are {place} time.') {
        try { place = format({ timeZone: zone, timeZoneName: 'longGeneric' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName').value; } catch { /* a browser without it: the city */ }
      }
      return t('Times are {place} time.', { place });
    };
    const STATUS = { pending: () => t('Waiting for confirmation'), confirmed: () => t('Confirmed'), declined: () => t('Declined'), cancelled: () => t('Cancelled') };
    const pill = (status) => kit.el('span', `vk-booking-pill vk-booking-${status}`, STATUS[status] ? STATUS[status]() : status);
    const minutes = (n) => t({ one: '{n} min', other: '{n} min' }, { n });
    /** What a person wrote, a service's name included: in its own direction, whatever the page's. */
    const typed = (tag, text, cls) => {
      const node = kit.el(tag, cls, text);
      node.dir = 'auto';
      return node;
    };
    const button = (label, cls, onClick) => {
      const b = kit.el('button', cls, label);
      b.type = 'button';
      b.addEventListener('click', onClick);
      return b;
    };
    const chip = (label, on, onClick, small, cls) => {
      const b = button('', `vk-booking-chip${cls ? ` ${cls}` : ''}`, onClick);
      b.append(label);
      if (small) b.appendChild(kit.el('small', '', small));
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      return b;
    };

    // ---- this person's bookings, and the owner's list ----
    let mineList = [];   // soonest first
    let allList = [];    // the owner's: every upcoming one
    let isOwner = false;
    let shown = who();   // whose bookings mineList is
    let reads = 0;       // counts the reads of mineList, in the order they were made
    let applied = 0;     // the read whose answer mineList shows
    let allReads = 0;
    let allApplied = 0;
    let asking = '';     // the booking whose Cancel was tapped once: asks "sure?" in its row
    const busy = new Set(); // bookings with a cancel or a decision on its way
    const widgets = new Set();   // those in the page
    const built = new WeakMap(); // spot -> its widget: one that left the page and returns is drawn again
    let resets = 0;              // sessions ended so far: one that ended while a widget was away still clears it
    // Only the first spot on the page reads. A later one draws what is held, so a page that
    // redraws on 'vk-booking' does not go round.
    let listed = false;  // the person's own list and the owner were asked
    let held = null;     // the last free times asked for (a promise), until a booking changes them
    let heldAt = 0;      // when they were asked
    const FRESH = 60 * 1000; // free times older than this are read again
    let stale = false;   // the session changed: kit.owner()'s first answer may be someone else's
    // A 'vk-reset' is followed by a 'vk-session' about the same new session: that one reads again only what failed.
    let since = null;    // from the one to the other: the reads started in between, see readBoth()
    let turns = 0;       // counts those events

    const changed = () => {
      for (const w of widgets) {
        if (w.root.isConnected) w.lists(); else widgets.delete(w);
      }
      document.dispatchEvent(new CustomEvent('vk-booking', { detail: { bookings: [...mineList] } }));
    };
    const listOf = (data) => (Array.isArray(data && data.bookings) ? data.bookings : []);
    // An answer can come back after the person signed in or out, or after a later read's
    // answer: it is used only when it was asked as the person here now, and nothing newer is shown.
    const mine = async () => {
      const as = who();
      if (as !== shown) {
        // Someone else is here now: the last person's bookings go at once, before the answer.
        shown = as;
        mineList = [];
        applied = reads;
        changed();
      }
      const n = ++reads;
      const got = listOf(await call('GET', '/api/booking/mine'));
      if (as !== who()) return mine();
      if (n > applied) {
        applied = n;
        mineList = got;
        changed();
      }
      return got;
    };
    // The owner's own calls (the list, a decision). Their answers name other people, so one
    // that comes back after the owner signed out is not handed on: it resolves to null.
    let drops = 0;       // counts the times the owner's list was dropped (a sign-out, or "not the owner")
    const asOwner = async (method, path, body) => {
      const d = drops;
      const data = await call(method, path, body);
      return d === drops ? data : null;
    };
    const all = async () => {
      const n = ++allReads;
      const got = listOf(await asOwner('GET', '/api/booking/all'));
      if (n > allApplied) {
        allApplied = n;
        allList = got;
        changed();
      }
      return got;
    };
    const refresh = () => {
      mine().catch(() => {});
      if (isOwner) all().catch(() => {});
    };
    // Whether the person here is the owner is asked again whenever the session changes. Only the
    // newest ask's answer is used, so a late "yes" for an owner who has signed out shows nothing.
    let ownerAsks = 0;
    const dropAll = () => {
      isOwner = false;
      allList = [];
      allApplied = allReads;
      drops += 1;            // an owner's read still on its way is dropped, its answer to the caller too
    };
    const checkOwner = (ask) => {
      const n = ++ownerAsks;
      return ask.then((yes) => {
        if (n !== ownerAsks) return null;
        if (!yes) {
          if (isOwner) { dropAll(); changed(); }
          return null;
        }
        isOwner = true;
        return all();
      });
    };
    /** How a read ended: 200, or the status it failed with (0: no answer). Never rejects. */
    const outcome = (read) => read.then(() => 200, (err) => (err && err.status) || 0);
    const answered = (status) => status === 200 || status === 401 || status === 403;
    /** Who the owner is, and for them their list. `ask`: an answer already on its way. */
    const readOwner = (ask) => {
      const me = ask || kit.send('GET', '/api/owner/me').then((d) => !!(d && d.owner));
      return outcome(Promise.all([me, checkOwner(me.catch(() => false))]));
    };
    const readBoth = (ask) => ({ who: who(), mine: outcome(mine()), owner: readOwner(ask) });

    const open = (options) => {
      const q = new URLSearchParams();
      if (options && options.service) q.set('service', options.service);
      if (options && options.date) q.set('date', options.date);
      const query = q.toString();
      return call('GET', `/api/booking/open${query ? `?${query}` : ''}`);
    };
    const book = async (details) => {
      const data = await call('POST', '/api/booking/book', details);
      held = null;
      refresh();
      return data.booking;
    };
    const act = async (id, path, body, send = call) => {
      busy.add(id);
      changed();
      try {
        const data = await send('POST', path, body);
        return data ? data.booking : null;
      } finally {
        busy.delete(id);
        held = null;
        refresh();
      }
    };
    const cancel = (id) => act(String(id), '/api/booking/cancel', { id: String(id) });
    const decide = (id, status) => act(String(id), '/api/booking/decide', { id: String(id), status }, asOwner);

    // ---- one widget in the page ----
    const contactLink = (contact) => {
      if (/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(contact)) {
        const a = kit.el('a', '', contact);
        a.dir = 'ltr';
        a.href = `mailto:${contact}`;
        return a;
      }
      const digits = contact.replace(/[^\d+]/g, '');
      if (/^\+?\d{5,}$/.test(digits) && /^[+\d\s().-]+$/.test(contact)) {
        const a = kit.el('a', '', contact);
        a.dir = 'ltr';
        a.href = `tel:${digits}`;
        return a;
      }
      return typed('span', contact);
    };
    const row = (b, owner) => {
      const li = kit.el('li');
      const about = kit.el('div');
      const what = kit.el('small');
      what.append(typed('bdi', b.serviceName), ` · ${minutes(b.minutes)}`);
      about.append(kit.el('p', '', when(b)), what);
      if (owner) {
        const person = kit.el('p');
        person.append(typed('strong', b.name), document.createTextNode(' · '), contactLink(b.contact));
        about.appendChild(person);
        if (b.note) about.appendChild(typed('p', b.note, 'vk-booking-msg'));
      }
      li.append(about, pill(b.status));
      const acts = kit.el('div', 'vk-booking-acts');
      const wait = busy.has(b.id);
      const fail = (err) => kit.say(err.message, true);
      if (owner) {
        if (b.status === 'pending') acts.appendChild(button(t('Confirm'), '', () => decide(b.id, 'confirmed').catch(fail)));
        acts.appendChild(button(t('Decline'), 'secondary', () => decide(b.id, 'declined').catch(fail)));
      } else if (b.status !== 'pending' && b.status !== 'confirmed') {
        // Declined or cancelled: nothing left to do with it.
      } else if (asking === b.id) {
        acts.append(
          button(t('Yes, cancel it'), '', () => { asking = ''; cancel(b.id).catch(fail); }),
          button(t('Keep it'), 'secondary', () => { asking = ''; changed(); }),
        );
      } else {
        acts.appendChild(button(t('Cancel'), 'secondary', () => { asking = b.id; changed(); }));
      }
      for (const a of acts.children) {
        a.disabled = wait;
        if (wait) a.setAttribute('aria-busy', 'true');
      }
      if (acts.children.length) li.appendChild(acts);
      return li;
    };

    const build = (spot) => {
      kit.css('vk-booking-css', CSS);
      const lines = []; // what stays on the screen, said again when the page's language changes
      const saying = (put) => { put(); lines.push(put); };
      const root = kit.el('div', 'vk-booking');
      const pick = kit.el('section');
      const services = kit.el('div', 'vk-booking-chips');
      services.setAttribute('role', 'group');
      saying(() => services.setAttribute('aria-label', t('Service')));
      const days = kit.el('div', 'vk-booking-days');
      days.setAttribute('role', 'group');
      saying(() => days.setAttribute('aria-label', t('Day')));
      const zone = kit.el('p', 'vk-booking-msg');
      const times = kit.el('div', 'vk-booking-times');
      times.setAttribute('role', 'group');
      saying(() => times.setAttribute('aria-label', t('Time')));
      const status = kit.el('p', 'vk-booking-msg');
      status.setAttribute('role', 'status');

      const form = kit.el('form');
      form.noValidate = true; // the server's words, in the error line, rather than the browser's bubble
      const field = (label, input) => {
        const wrap = kit.el('label');
        const caption = document.createTextNode('');
        saying(() => { caption.nodeValue = label(); });
        wrap.append(caption, input);
        return wrap;
      };
      const name = kit.el('input');
      Object.assign(name, { type: 'text', autocomplete: 'name', dir: 'auto', maxLength: 80, required: true });
      const contact = kit.el('input');
      Object.assign(contact, { type: 'text', autocomplete: 'email', dir: 'ltr', maxLength: 120, required: true });
      const note = kit.el('textarea');
      Object.assign(note, { rows: 2, dir: 'auto', maxLength: 500 });
      const send = kit.el('button');
      send.type = 'submit';
      const error = kit.el('p', 'vk-booking-error');
      error.setAttribute('role', 'alert');
      form.append(field(() => t('Your name'), name), field(() => t('Email or phone'), contact), field(() => t('Note (optional)'), note), error, send);

      const done = kit.el('div', 'vk-booking-done');
      pick.append(services, days, zone, times, status, form, done);

      const mineBox = kit.el('section');
      const ownerBox = kit.el('section');
      root.append(pick, mineBox, ownerBox);
      spot.appendChild(root);

      const state = { setup: null, service: '', date: '', times: [], time: '', loading: true, failed: '', sending: false, made: null };
      let asks = 0;
      let wanted = [];     // the service and day last asked for: what is shown, or what did not come
      let readAt = 0;      // when the times shown here were asked
      let turn = 0;        // counts the changes of person here: a booking's answer from before one is not told
      const load = async (service, date, kept) => {
        const n = ++asks;
        wanted = [service, date];
        if (service !== state.service || date !== state.date) state.time = ''; // the time picked is another day's: it is not booked while this one is on its way, nor carried to it
        state.loading = true;
        state.failed = '';
        draw();
        const asked = kept || (heldAt = Date.now(), held = open({ service, date }));
        readAt = heldAt;
        try {
          const data = await asked;
          if (n !== asks) return;
          state.setup = data;
          state.service = data.service;
          state.date = data.date || '';
          wanted = [state.service, state.date];
          state.times = Array.isArray(data.times) ? data.times : [];
          if (!state.times.includes(state.time)) state.time = '';
        } catch (err) {
          if (held === asked) held = null;
          if (n !== asks) return;
          // A day that has gone by since it was picked is refused: the first free one instead.
          if (err.status === 400 && date) { load(service); return; }
          if (err.status === 400) wanted = []; // the service is no longer offered: "Try again" starts over
          state.failed = err.message;
        }
        state.loading = false;
        draw();
      };
      const choose = (service, date) => {
        state.time = '';
        error.textContent = '';
        load(service, date);
      };

      const draw = () => {
        const s = state.setup;
        const made = state.made;
        for (const node of [services, days, zone, times, status, form]) node.hidden = !!made;
        done.hidden = !made;
        if (made) {
          done.textContent = '';
          done.append(
            kit.fill(kit.el('p'), t('Asked for {service}, {when}.'), { service: typed('bdi', made.serviceName), when: when(made) }),
            kit.el('p', 'vk-booking-msg', t('It shows as waiting until it is confirmed, under Your bookings.')),
            button(t('Book another time'), 'secondary', () => { state.made = null; choose(state.service, state.date); }),
          );
          return;
        }
        services.textContent = '';
        services.hidden = !s || s.services.length < 2;
        if (s) {
          for (const sv of s.services) services.appendChild(chip(typed('bdi', sv.name), sv.id === state.service, () => { if (sv.id !== state.service) choose(sv.id, state.date); }, minutes(sv.minutes)));
        }
        days.textContent = '';
        days.hidden = !s || !s.days.length;
        if (s) {
          for (const d of s.days) {
            const top = d === s.today ? t('Today') : d === nextDay(s.today) ? t('Tomorrow') : weekdayLabel(d);
            days.appendChild(chip(top, d === state.date, () => { if (d !== state.date) choose(state.service, d); }, shortLabel(d), 'vk-booking-day'));
          }
        }
        zone.textContent = s ? zoneNote(s.timezone) : '';
        zone.hidden = !zone.textContent;
        times.textContent = '';
        for (const t of state.loading ? [] : state.times) {
          times.appendChild(chip(timeLabel(state.date, t), t === state.time, () => {
            state.time = t;
            error.textContent = '';
            draw();
            form.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }));
        }
        times.hidden = !times.children.length;
        status.textContent = '';
        if (state.failed) {
          status.appendChild(kit.el('span', 'vk-booking-error', `${state.failed} `));
          status.appendChild(button(t('Try again'), 'secondary', () => load(...wanted)));
        } else if (state.loading) {
          status.textContent = t('Finding free times…');
        } else if (s && !s.days.length) {
          status.textContent = t('No times can be booked right now.');
        } else if (!state.times.length) {
          status.textContent = t('No free times on {day}. Pick another day.', { day: dayLabel(state.date) });
        }
        status.hidden = !status.textContent;
        form.hidden = !state.time;
        send.textContent = state.time ? t('Book {when}', { when: when(state) }) : t('Book');
        send.disabled = state.sending;
        if (state.sending) send.setAttribute('aria-busy', 'true'); else send.removeAttribute('aria-busy');
      };

      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (state.sending || !state.time) return;
        error.textContent = '';
        state.sending = true;
        const as = turn;
        draw();
        try {
          const made = await book({ service: state.service, date: state.date, time: state.time, name: name.value, contact: contact.value, note: note.value });
          if (as !== turn) return; // someone else is here now
          state.made = made;
          note.value = '';
          state.time = '';
        } catch (err) {
          if (as !== turn) return;
          error.textContent = err.message;
          // Taken or too soon now: the free times are read again (the person's words stay).
          if (err.status === 409) load(state.service, state.date);
        }
        state.sending = false;
        draw();
      });

      const lists = () => {
        mineBox.textContent = '';
        mineBox.hidden = !mineList.length;
        if (mineList.length) {
          const ul = kit.el('ul');
          for (const b of mineList) ul.appendChild(row(b, false));
          mineBox.append(kit.el('h3', '', t('Your bookings')), ul);
        }
        ownerBox.textContent = '';
        ownerBox.hidden = !isOwner;
        if (isOwner) {
          const ul = kit.el('ul');
          for (const b of allList) ul.appendChild(row(b, true));
          ownerBox.append(kit.el('h3', '', t('Bookings to answer')), kit.el('p', 'vk-booking-msg', allList.length ? t('Only you see this list.') : t('None yet. Each new one shows here.')));
          if (allList.length) ownerBox.appendChild(ul);
        }
      };
      const widget = { root, lists, who: who(), resets, lang: kit.lang() };
      // The page speaks another language now. What a person typed stays; what was refused was said in the one before.
      widget.speak = () => {
        widget.lang = kit.lang();
        for (const put of lines) put();
        error.textContent = '';
        lists();
        if (state.failed) load(...wanted); else draw();
      };
      // Someone else is here now: what the last one typed or was told goes. A visitor who signs in keeps their words.
      widget.see = () => {
        const now = who();
        const other = widget.resets !== resets || (!!widget.who && widget.who !== now);
        widget.who = now;
        widget.resets = resets;
        if (!other) return;
        turn += 1;
        form.reset();
        error.textContent = '';
        const booked = state.made;
        Object.assign(state, { made: null, time: '', sending: false });
        if (booked) load(state.service, state.date); else draw(); // times read before a booking still list it
      };
      // Back in the page, after a while out of it.
      widget.back = () => {
        if (widget.lang !== kit.lang()) widget.speak();
        widget.see();
        lists();
        if (Date.now() - readAt >= FRESH) load(...wanted);
      };
      built.set(spot, widget);
      widgets.add(widget);
      draw();
      lists();
      load(undefined, undefined, Date.now() - heldAt < FRESH ? held : null);
    };

    const mount = (root) => {
      const el = root || document;
      const found = [...el.querySelectorAll('[data-vk="booking"]')];
      if (el.matches && el.matches('[data-vk="booking"]')) found.unshift(el);
      for (const w of widgets) if (!w.root.isConnected) widgets.delete(w);
      let drawn = false;
      for (const spot of found) {
        const old = built.get(spot);
        if (old && spot.contains(old.root)) {
          if (widgets.has(old)) continue;
          widgets.add(old);
          old.back();
        } else if (spot.querySelector('.vk-booking')) continue;
        else build(spot);
        drawn = true;
      }
      // Only in a page that shows the widget: the person's own list, and the owner's.
      if (!drawn || listed) return;
      listed = true;
      const got = readBoth(stale ? null : kit.owner());
      if (since) since = got;
      got.mine.then((status) => { if (status !== 200) listed = isOwner; });
    };

    window.vkBooking = { open, book, mine, cancel, all, decide, mount };

    // A sign-in or sign-out changes whose bookings these are, and maybe who the owner is.
    // ('vk-reset' is the mobile starter's "the session just ended", the owner's sign-out
    // included: the owner's list goes at once.) Nothing is asked in a page with no widget.
    for (const eventName of ['vk-session', 'vk-sign-in', 'vk-reset']) {
      document.addEventListener(eventName, (event) => {
        asking = '';
        stale = true;
        held = null;
        listed = false; // with none on the page, the next one reads
        const turn = ++turns;
        const before = eventName === 'vk-session' ? since : null;
        if (eventName !== 'vk-sign-in') since = eventName === 'vk-reset' ? {} : null;
        if (eventName === 'vk-reset') {
          // A visitor who just signed in keeps what they typed (the mobile starter says when that is
          // so). A starter that says nothing ends everything.
          if (!(event.detail && event.detail.visitor)) resets += 1;
          // Both lists go before anything is drawn or told, and the reads still on their way with them.
          dropAll();
          ownerAsks += 1; // an owner check still on its way is dropped too
          shown = who();
          mineList = [];
          applied = reads;
          changed();
        }
        for (const w of widgets) w.see();
        if (widgets.size) {
          listed = true;
          if (before && before.mine && before.who === who()) {
            before.mine.then((status) => { if (turn === turns && !answered(status)) mine().catch(() => {}); });
            before.owner.then((status) => { if (turn === turns && !answered(status)) readOwner(); });
            return;
          }
          const got = readBoth();
          if (since) since = got;
        } else if (who() !== shown) {
          dropAll(); // the owner's list is not kept for a spot that comes back: it asks again
          ownerAsks += 1;
          shown = who();
          mineList = [];
          applied = reads;
          changed();
        }
      });
    }
    document.addEventListener('vk-language', () => { for (const w of widgets) w.speak(); });
    kit.ready(() => {
      mount(document);
      // A spot the app draws later is filled too.
      new MutationObserver(() => mount(document)).observe(document.body, { childList: true, subtree: true });
    });
    kit.done();
  } catch (err) {
    console.error('[vk-features] booking:', err);
  }
})();
