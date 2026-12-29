// reminders, the page side: a person is told something at a time they picked, on
// the phone (the app's owner only), by email, in their calendar, and in the app.
// (Server side, what is saved, and set() for the app's own code: features/reminders/server.js.
// What the emails, the pages they open and the errors say: features/reminders/words.js. The other languages of all of
// it: features/reminders/words/<code>.json; a line in features/words/<code>.json wins over those.)
//
// Three marks, drawn wherever they stand in the page, also in what the app draws later:
//
//   <div data-vk="reminders" data-for="habit-12" data-text="Meditate" data-repeat="daily" data-time="08:00" data-link="/#habit/12"></div>
//     A quiet "Remind me" button for one thing. It opens a small panel: when, how, and exactly when it comes
//     next. Once set, it says so ("Every day, 8:00 AM") and opens the panel again to change, pause or delete.
//     All of these are optional: data-text (without it the person types what), data-repeat (once, daily, weekly,
//     monthly), data-time, data-date, data-days="1,3,5" (0 is Sunday), data-day="31", and data-link, the page of
//     this app a reminder opens. And data-for, 1 to 80 characters: your own lasting name for the thing. Give it to
//     every button about a thing with an id. The button then knows its reminder by that name, also after the person
//     changed the words in the list or the app renamed the thing. Without it, it knows it by data-text and data-link.
//     (One saved before it had a name is found by those two, and has the name from the next Save in that panel on.)
//     And data-owner, "true" or "false", in an app that shows its owner other things than a visitor: whose page the
//     mark is on. Set after the owner's sign-in ended, it is refused, and not left in the browser for whoever is next.
//   <div data-vk="reminders-list"></div>    all of this person's reminders, with Change, Pause and Delete
//   <div data-vk="reminders-due"></div>     what is due now, with Done and Later. Nothing due draws nothing: put it
//                                           near the top of the app's first page, since a reminder is always told there
//
// Example, a habit's daily nudge, all in the page:
//   const mark = document.createElement('div');        // what people typed goes in as data, never as HTML
//   Object.assign(mark.dataset, { vk: 'reminders', for: `habit-${habit.id}`, text: habit.name, repeat: 'daily', time: '08:00', link: `/#habit/${habit.id}` });
//   box.append(mark);
// Example, a booking's reminder, from the app's server code; its person sees it in the two other marks:
//   require('./features/reminders/server').set(`booking-${b.id}`, { to: req, text: `Your visit: ${b.service}`, when: b.start - 3600000, email: b.email });
//
// From the app's own code. Each call resolves to what is written after it, or
// rejects with an Error whose message is fit to show; the marks follow by themselves:
//
//   vkReminders.open(what)           the panel, for a new reminder or one from the list; resolves when it closes
//   vkReminders.list()               { reminders, ways }   this person's, soonest first
//   vkReminders.add(what)            { reminder, ways }
//   vkReminders.change(id, what)     { reminder, ways }    only what changes; with rev: r.rev, only if it is still as read
//   vkReminders.pause(id, on)        { reminder, ways }    on: false starts it again
//   vkReminders.done(id, at)         { reminder, ways }    what is due was seen; at: its `due` as shown
//   vkReminders.later(id, minutes)   { reminder, ways }    again in an hour, or in 5 to 10080 minutes
//   vkReminders.remove(id, rev)      { ok }                rev, if given: only if it is still as read, else err.status is 409
//   vkReminders.email(address)       { ways }              this person's address; it gets one email that asks
//   vkReminders.ways()               ways
//   vkReminders.mount(el)            draw the marks in el again, after their data- attributes changed
//   vkReminders.refresh()            read them again and draw the marks, after the app's server set or cancelled one
//   vkReminders.words = { remind: 'Erinnern' }   other words for any of WORDS below, or for a sentence of the
//                                    server's, whose English is its key (set on 'vk-features-ready')
// Event on document: 'vk-reminders' each time this page has read the list (the first time, when somebody signed in,
// when one came due) and after every change made here. detail: { reminders, ways }, never null. ways is null while the
// list is not known; reminders is then empty and says nothing. A page with none of the three marks reads no list by
// itself: ask list(). What you call from here (list, mount, open) never sets the event off again by itself.
//   Its `set` is the reminder just added, or changed with a time or days; there is none after any other change, or a read.
//
// what: { text, repeat: 'once', 'daily', 'weekly' or 'monthly', time: '09:00',
//   date: '2027-01-31' (once), days: [1, 5] (weekly, 0 is Sunday), day: 31 (monthly; a short
//   month's last day), phone: true, email: true or an address, link: '/a/page/of/the/app',
//   for: 'habit-12' (what data-for says; list() gives it back, so a switch of your own finds its reminder by it) }
//   The zone is this device's own unless `zone` says another.
// reminder: { id, rev, for, text, link, repeat, time, date, days, day, zone, phone, email, paused, waits, next, due,
//   trouble, calendar, google }. for is '' when it was given none. next and due are ISO times or null; due means: show it now, with
//   Done and Later. trouble is a sentence when the phone cannot ring, or when it
//   waits (true: what it opens is off for now, so nothing goes out until it is on). calendar and google are
//   addresses for a link, '' while it waits. A one-time reminder is gone (null) after done.
// ways: { app, calendar, phone, owner, email: { on, state, address, suggest } }. A way that is
//   false is not offered. state: 'none' (no address yet, or no email here), 'waiting' (for the yes in
//   the first email), 'yes' or 'stopped'. suggest: the address they signed in with, not used until they pick it.
//
// Colors: the panel takes the page's background and text, and --accent with --on-accent; or name others with
// --vk-reminders-paper, --vk-reminders-ink, --vk-reminders-accent and --vk-reminders-on-accent. The marks are drawn
// in the text color around them. Each lives in its own shadow root (mark.shadowRoot), so the app's CSS stays out.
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

    const DEVICE = 'vk-device';
    const DEVICE_KEY = /^[A-Za-z0-9_-]{16,64}$/;
    const newKey = () => {
      const bytes = new Uint8Array(16);
      if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
      else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    };
    /** This device's random key: what a list is kept under while nobody is signed in. */
    const device = () => {
      try {
        let key = localStorage.getItem(DEVICE) || '';
        if (!DEVICE_KEY.test(key)) {
          key = window.vkDevice || newKey(); // the one this page made while storage was closed or full, so nothing it kept is lost
          localStorage.setItem(DEVICE, key);
        }
        return window.vkDevice = key;
      } catch {
        return window.vkDevice || (window.vkDevice = newKey()); // storage is closed (private mode) or full: the list lasts for this visit, one key for every switch on the page
      }
    };
    /** One the app set for a moment, with no time zone (`moment`): it is on this device's clock. */
    const onMyClock = (r) => {
      if (!r || !r.moment) return r;
      const at = clockAt(zone(), Date.parse(r.moment));
      return { ...r, zone: zone(), date: dateOf(Math.floor(at / DAY)), time: new Date(at).toISOString().slice(11, 16) };
    };
    const call = async (method, path, body) => {
      const got = await kit.send(method, path, body, { 'X-VK-Device': device() });
      if (got && got.reminders) got.reminders = got.reminders.map(onMyClock);
      if (got && got.reminder) got.reminder = onMyClock(got.reminder);
      return got;
    };

    const get = () => call('GET', '/api/reminders/list');
    const post = (what, body) => call('POST', `/api/reminders/${what}`, body);
    /** The time zone this device is set to. */
    const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } };

    // ── What the page says ──
    const t = kit.words('reminders');
    const WORDS = {
      remind: () => t('Remind me'), title: () => t('Reminder'), what: () => t('What'), whatHint: () => t('Call the dentist'),
      when: () => t('When'), once: () => t('Once'), daily: () => t('Daily'), weekly: () => t('Weekly'), monthly: () => t('Monthly'), days: () => t('Days'), date: () => t('Day'), day: () => t('Day of the month'), time: () => t('Time'), shortMonth: () => t('A shorter month uses its last day.'),
      next: (v) => t('Next: {when}', v), near: (v) => t('{day}, {when}', v), past: () => t('That time has passed. Pick a later one.'), needTime: () => t('Pick a day and a time.'), needDays: () => t('Pick at least one day.'), needText: () => t('Say what to remind you of.'), needEmail: () => t('Type your email address.'),
      isDaily: (v) => t('Every day, {time}', v), isWeekly: (v) => t('Every {days}, {time}', v), isMonthly: (v) => t('Every month on day {day}, {time}', v), isPaused: (v) => t('Paused: {what}', v), isStill: () => t('Paused. It does not come until you start it again.'),
      how: () => t('How'), phone: () => t('Phone'), phoneHint: () => t('Rings on time.'), email: () => t('Email'), emailHint: () => t('May come a little late.'), calendar: () => t('Calendar'), calendarHint: () => t('On time. You add it after saving.'), none: () => t('It also shows here when you open the app.'), only: () => t('With none of these, it only shows here when you open the app.'),
      address: () => t('Your email address'), to: (v) => t('Goes to {address}.', v), toOwner: () => t('Goes to your own address, as the owner of this app.'), other: () => t('Use another address'), waiting: (v) => t('Not confirmed yet: open the link in the email we sent to {address}.', v), stopped: (v) => t('Emails to {address} were stopped. Save to ask for them again.', v), resend: () => t('Send it again'),
      set: () => t('Set reminder'), save: () => t('Save'), pause: () => t('Pause'), start: () => t('Start again'), remove: () => t('Delete'), sure: () => t('Delete this reminder?'), keep: () => t('Keep'), close: () => t('Close'), ok: () => t('Done'),
      isSet: () => t('Reminder set'), sent: (v) => t('An email with a link is on its way to {address}. Open that link once, and your reminders can come there. Not there in 10 minutes? Open this reminder again to have it sent once more.', v), add: () => t('Add it to your calendar. Your calendar does not follow changes you make here later.'), google: () => t('Google Calendar'), file: () => t('Apple or other calendar'), blocked: () => t('This preview cannot open it. Open the app in its own tab and try again.'),
      list: () => t('Reminders'), empty: () => t('No reminders yet.'), change: () => t('Change'), failed: () => t('Your reminders could not be loaded.'), again: () => t('Try again'), loading: () => t('Loading…'),
      ringing: () => t('Your phone may still ring for a reminder you changed or deleted. It could not be told yet, and is tried again every few seconds.'),
      due: () => t('Due now'), done: () => t('Done'), later: () => t('Later'), ten: () => t('In 10 minutes'), hour: () => t('In 1 hour'), tomorrow: () => t('Tomorrow'), told: (v) => t('Again: {when}', v),
    };
    let own = {};
    /** One of these, or the app's own words for it. */
    const word = (key, values = {}) => (own[key] ? String(own[key]).replace(/\{(\w+)\}/g, (all, k) => (k in values ? values[k] : all)) : WORDS[key](values));
    /** The English of a line, whichever of the app's languages it was said in. */
    const english = (line) => {
      for (const all of Object.values(window.vkWords || {})) for (const lines of [all.reminders, all['']]) for (const key of Object.keys(lines || {})) if (lines[key] === line) return key;
      return line;
    };
    /** A sentence of the server's, in the page's language as it is now; the app's own words for it are kept by its English. */
    const says = (err) => { const key = english(err.message); return own[key] || t(key); }; // words: no, the server wrote it out
    const rtl = () => getComputedStyle(document.body).direction === 'rtl';
    /** An email address in a sentence, kept left to right. */
    const ltr = (address) => (rtl() ? `\u2066${address}\u2069` : address);

    // ── Days and times: the same sums as clock.js, in the zone of the reminder ──
    const REPEATS = ['once', 'daily', 'weekly', 'monthly'];
    const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
    const MIN = 60000;
    const DAY = 86400000;
    const numberOf = (date) => Date.parse(`${date}T00:00:00Z`) / DAY;
    const dateOf = (n) => new Date(n * DAY).toISOString().slice(0, 10);
    /** A format in the page's language, as in the person's own country when it speaks that. */
    const format = (options, kind = 'DateTimeFormat') => new Intl[kind](kit.locale(), options);
    /** What the clock in `z` shows at `ms`, as if it were UTC. */
    const clockAt = (z, ms) => {
      const p = {};
      for (const { type, value } of new Intl.DateTimeFormat('en-US', { timeZone: z, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(ms)) p[type] = value;
      return Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`);
    };
    const today = (z) => dateOf(Math.floor(clockAt(z, Date.now()) / DAY));
    const momentOf = (z, date, time) => {
      const local = Date.parse(`${date}T${time}:00Z`);
      const [before, after] = [-15, 39].map((h) => { const at = numberOf(date) * DAY + h * 60 * MIN; return clockAt(z, at) - at; });
      const real = [local - before, local - after].sort((a, b) => a - b).find((x) => clockAt(z, x) === local);
      return real === undefined ? local - before : real;
    };
    /** When this rule comes next, in ms, or 0. */
    const nextOf = ({ repeat, date, time, days, day, zone: z }) => {
      const now = Date.now();
      if (repeat === 'once') { const ms = momentOf(z, date, time); return ms > now ? ms : 0; }
      for (let n = numberOf(date > today(z) ? date : today(z)), end = n + 64; n < end; n++) {
        const d = new Date(n * DAY);
        const falls = repeat === 'daily' || (repeat === 'weekly' ? days.includes(d.getUTCDay()) : d.getUTCDate() === Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
        const ms = falls ? momentOf(z, dateOf(n), time) : 0;
        if (ms > now) return ms;
      }
      return 0;
    };
    const timeWord = (time) => format({ timeZone: 'UTC', hour: 'numeric', minute: '2-digit' }).format(Date.parse(`2026-01-01T${time}:00Z`));
    const dayWord = (d, weekday = 'short') => format({ timeZone: 'UTC', weekday }).format((d + 3) * DAY); // 4 January 1970 was a Sunday
    const joined = (words) => { try { return format({ type: 'conjunction' }, 'ListFormat').format(words); } catch { return words.join(', '); } };
    /** A moment in full: 'tomorrow, Thursday, December 24 at 8:00 AM'; short: 'tomorrow, 8:00 AM'. The zone is named when it is not this device's. */
    const whenWord = (at, z = zone(), weekday = 'long') => {
      const ms = new Date(at).getTime();
      const days = Math.floor(clockAt(z, ms) / DAY) - numberOf(today(z));
      const near = Math.abs(days) <= 1;
      const date = near && weekday === 'short' ? {} : { weekday, month: weekday, day: 'numeric', ...(days > 300 ? { year: 'numeric' } : {}) };
      const when = format({ timeZone: z, ...date, hour: 'numeric', minute: '2-digit', ...(z === zone() ? {} : { timeZoneName: 'short' }) }).format(ms);
      return near ? word('near', { day: format({ numeric: 'auto' }, 'RelativeTimeFormat').format(days, 'day'), when }) : when;
    };
    /** How a reminder repeats, in a few words: 'Every day, 8:00 AM'. */
    const ruleWord = (r) => {
      const time = timeWord(r.time);
      const what = r.repeat === 'daily' ? word('isDaily', { time }) : r.repeat === 'weekly' ? word('isWeekly', { days: joined(week().filter((d) => r.days.includes(d)).map((d) => dayWord(d))), time })
        : r.repeat === 'monthly' ? word('isMonthly', { day: format({}, 'NumberFormat').format(r.day), time }) : format({ timeZone: 'UTC', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(Date.parse(`${r.date}T${r.time}:00Z`));
      return r.paused ? word('isPaused', { what }) : what;
    };
    /** The days of the week, from the first one where this language is spoken. */
    const week = () => {
      let first = 1;
      try { const l = new Intl.Locale(kit.locale()).maximize(); first = ((l.getWeekInfo ? l.getWeekInfo() : l.weekInfo) || { firstDay: 1 }).firstDay % 7; } catch { /* Monday */ }
      return [0, 1, 2, 3, 4, 5, 6].map((i) => (i + first) % 7);
    };

    // ── This person's reminders, once for the whole page ──
    let mine = null; // { reminders, ways }, or null: not read yet
    let failed = null; // why not
    let person = 0; // one more each time somebody else may be here
    let asking = 0; // the newest read; an older one's answer is dropped
    let reading = false;
    let read = 0; // when
    let unsure = 0; // 1: what is shown may be older than what is saved, and is read again; 2: that failed too, so it is not shown
    const known = () => (unsure === 2 ? null : mine);
    let timer = 0;
    let bearer = '';
    const tell = (set = null) => document.dispatchEvent(Object.assign(new CustomEvent('vk-reminders', { detail: mine || { reminders: [], ways: null } }), { set }));
    const load = async () => {
      const n = ++asking;
      reading = true;
      failed = null;
      try { const got = await get(); if (n === asking) { mine = got; read = Date.now(); unsure = 0; } } catch (err) { if (n === asking) { failed = err; if (unsure) unsure = 2; } }
      if (n !== asking) return;
      reading = false;
      draw();
      if (!failed) tell(); // nothing the app can call from there reads a list that is known, so it cannot go round
    };
    // The ones whose answer never came. Set again, also after a reload, the same reminder goes out under the same key: it is one, not two.
    const LOST = 'vk-reminders-lost';
    const lost = () => { try { return JSON.parse(sessionStorage.getItem(LOST)) || []; } catch { return []; } };
    const keepLost = (list) => { try { if (list.length) sessionStorage.setItem(LOST, JSON.stringify(list.slice(-10))); else sessionStorage.removeItem(LOST); } catch { /* storage is closed: the open panel still knows its key */ } };
    // `spare`: the open panel's key, for when none is waiting.
    const add = async (what, spare) => {
      const body = { zone: zone(), ...what };
      const typed = JSON.stringify(['text', 'link', 'repeat', 'time', 'zone', 'date', 'days', 'day', ...(body.for ? ['for'] : [])].map((k) => String(body[k] || '')));
      const key = (lost().find((x) => x.typed === typed) || {}).key || spare || newKey();
      const others = () => lost().filter((x) => x.key !== key);
      keepLost([...others(), { key, typed }]);
      try {
        const got = await post('add', { ...body, key, at: Date.now() });
        keepLost(others());
        return got;
      } catch (err) {
        if (err.status < 500) keepLost(others()); // it was refused, so there is none
        throw err;
      }
    };
    // Two at once for one reminder (an app moves it, its person sets it) can be answered in another order than they were
    // saved in: neither answer is shown, the list read after it is. Until that is read, what is here may be the old one.
    const out = new Set(); // those on their way
    /** Do one thing on the server and show it everywhere on the page. */
    const act = async (id, work, sets) => {
      const who = person;
      const one = { id, crossed: false };
      if (id) for (const other of out) if (other.id === id) other.crossed = one.crossed = true;
      out.add(one);
      let got;
      try { got = await work; } catch (err) {
        if (one.crossed && mine && who === person) { unsure = unsure || 1; load(); } // it may have been saved all the same
        throw err;
      } finally { out.delete(one); }
      if (who !== person) return got;
      if (mine && !one.crossed) {
        const others = 'reminder' in got || got.ok ? mine.reminders.filter((r) => r.id !== id && !(got.reminder && r.id === got.reminder.id)) : mine.reminders;
        mine = { ways: got.ways || mine.ways, reminders: (got.reminder ? [...others, got.reminder] : others).sort((a, b) => (a.next || '9').localeCompare(b.next || '9')) };
      }
      if (one.crossed && mine) unsure = unsure || 1;
      if (reading || unsure) load(); // that read may have left before this change
      draw();
      if (got.ways && got.ways.ringing) kit.say(word('ringing'), true);
      if (got.note && !panel) kit.say(says({ message: got.note })); // it is set, but its first email could not go
      tell((sets && got.reminder) || null);
      return got;
    };
    const api = {
      add: (what, spare) => act('', add(what, spare), true),
      change: (id, what) => act(id, post('change', Object.assign({}, what, { id })), ['repeat', 'time', 'zone', 'date', 'days', 'day'].some((k) => what[k] !== undefined)),
      pause: (id, on) => act(id, post('pause', { id, on: on !== false })),
      done: (id, at) => act(id, post('done', { id, at })),
      later: (id, minutes) => act(id, post('later', { id, minutes })),
      remove: (id, rev) => act(id, post('remove', { id, rev })),
      email: (address) => act('', post('email', { email: address })),
    };

    // ── Building ──
    /** Say something in `node`, and again each time the page's language changes. */
    const saying = (node, put) => { node.vkSay = put; put(); return node; };
    /**
     * An element with properties, listeners (onclick) and attributes; its children are elements or plain text.
     * An attribute or a text given as a function is said again when the page's language changes.
     */
    const h = (tag, props, ...kids) => {
      const node = kit.el(tag);
      const put = (k, v) => { if (v !== undefined && v !== false) { if (k in node) node[k] = v; else node.setAttribute(k, v === true ? '' : v); } };
      const said = Object.entries(props || {}).filter(([k, v]) => { const is = typeof v === 'function' && !k.startsWith('on'); if (!is) put(k, v); return is; });
      const text = typeof kids[0] === 'function' ? kids[0] : null;
      if (!text) node.append(...kids.flat().filter(Boolean));
      return text || said.length ? saying(node, () => { for (const [k, v] of said) put(k, v()); if (text) node.textContent = text(); }) : node;
    };
    const button = (text, onclick, className = '', more = {}) => h('button', { type: 'button', className, onclick, ...more }, text);
    const alertLine = (text) => h('p', { className: 'bad', role: 'alert' }, text);
    const bell = (on) => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', 'aria-hidden': 'true', fill: on ? 'currentColor' : 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) svg.setAttribute(k, v);
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M6 10a6 6 0 0 1 12 0c0 5 2 6.500 2 6.500H4S6 15 6 10zM10 20a2.200 2.200 0 0 0 4 0');
      svg.appendChild(path);
      return svg;
    };
    const CSS = `:host{display:block}:host([data-vk="reminders"]){display:inline-block;max-inline-size:100%}
[hidden]{display:none!important}*{box-sizing:border-box}h2,p,ul,fieldset,legend{margin:0;padding:0;border:0;min-inline-size:0}ul{list-style:none}
button,.link{display:inline-flex;align-items:center;justify-content:center;gap:.5em;min-block-size:2.75rem;min-inline-size:2.75rem;margin:0;padding:.5em 1.1em;border:1px solid color-mix(in srgb,currentColor 28%,transparent);border-radius:999px;background:none;color:inherit;font:inherit;font-weight:600;line-height:1.25;text-align:center;text-decoration:none;cursor:pointer;touch-action:manipulation}
button:hover,.link:hover{background:color-mix(in srgb,currentColor 8%,transparent)}:focus{outline:none}:focus-visible{outline:3px solid currentColor;outline-offset:2px}
button[aria-busy]{opacity:.6}.plain{border-color:transparent;padding-inline:.7em}svg{inline-size:1.2em;block-size:1.2em;flex:none}.mark{font-weight:500}.mark span{overflow-wrap:anywhere}
.soft{opacity:.78;font-size:.9em}.bad{color:color-mix(in srgb,#d92d20 70%,currentColor);font-weight:600}.row{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem}.what{font-weight:600;overflow-wrap:anywhere}a.what{color:inherit;display:inline-flex;align-items:center;min-block-size:2.75rem}
li{display:grid;gap:.35rem;padding-block:.9rem;border-block-end:1px solid color-mix(in srgb,currentColor 16%,transparent);line-height:1.4}li:last-child{border:0}li .row{margin-inline-start:-.7em}
.due{display:grid;gap:.5rem;margin-block:.75rem}.due li{grid-template-columns:auto minmax(0,1fr);gap:.1rem .75rem;align-items:center;padding:.75rem 1rem;border:1px solid color-mix(in srgb,currentColor 20%,transparent);border-radius:1rem;background:color-mix(in srgb,currentColor 6%,transparent)}.due li>:not(svg){grid-column:2}.due .soft::first-letter{text-transform:uppercase}.due li>svg{grid-row:1;inline-size:1.4em;block-size:1.4em}.due .row{margin:.35rem 0 0}
@media (min-width:40em){li.mine{grid-template-columns:minmax(0,1fr) auto;column-gap:1rem;align-items:center}li.mine>.row{grid-column:2;grid-row:1/span 3;margin:0}li.mine>.bad,li.mine>.asks{grid-column:1/-1;grid-row:auto}}`;
    const PANEL_CSS = `dialog{position:fixed;inset:auto 0 0;inline-size:100%;max-inline-size:none;max-block-size:min(94vh,94dvh);margin:0;padding:0;border:0;border-radius:1.35rem 1.35rem 0 0;background:var(--paper);color:var(--ink);font-size:1rem;line-height:1.45;overflow:hidden;box-shadow:0 -8px 40px rgb(0 0 0/.25)}dialog[open]{display:flex;flex-direction:column}dialog::backdrop{background:rgb(0 0 0/.5)}
.in{display:flex;flex-direction:column;gap:1.1rem;min-block-size:0;overflow:auto;overscroll-behavior:contain;padding:0 1.25rem}.in::after{content:'';flex:none;block-size:calc(.15rem + env(safe-area-inset-bottom,0px))}.head{padding-block:1rem .6rem;margin-block-end:-.6rem;display:flex;align-items:center;justify-content:space-between;gap:1rem}.head button{margin-inline-end:-.6rem;font-size:1.05rem}h2{font-size:1.3rem;line-height:1.25;letter-spacing:-.01em}
.part{display:grid;gap:.6rem}legend,.label{font-weight:600;font-size:.92rem;margin-block-end:.45rem;display:block}.seg{display:flex;padding:.2rem;border-radius:.95rem;background:color-mix(in srgb,currentColor 9%,transparent)}.seg label{flex:1 1 auto;position:relative}.seg input,.days input{position:absolute;inset:0;inline-size:100%;block-size:100%;margin:0;opacity:0;cursor:pointer}
.seg span,.days span{display:grid;place-items:center;min-block-size:2.75rem;padding-inline:.35rem;border-radius:.8rem;font-weight:600;font-size:.92rem}.seg input:checked+span,.days input:checked+span{background:var(--accent);color:var(--on-accent)}.days{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));margin-inline:-.15rem}.days label{position:relative}.days span{border:1px solid color-mix(in srgb,currentColor 28%,transparent);padding:0;margin-inline:.15rem;font-size:.85rem}.days input:checked+span{border-color:transparent}.seg input:focus-visible+span,.days input:focus-visible+span{outline:3px solid var(--ink);outline-offset:2px}h2:focus-visible{outline:none}
.two{display:grid;grid-template-columns:repeat(auto-fit,minmax(8.5rem,1fr));gap:.75rem}.field{display:block;inline-size:100%;min-inline-size:0;min-block-size:3rem;margin:0;padding:.6rem .8rem;border:1px solid color-mix(in srgb,currentColor 45%,transparent);border-radius:.8rem;background:transparent;color:inherit;font:inherit;font-size:max(1rem,16px);-webkit-appearance:none;appearance:none;text-align:start}select.field{appearance:auto;-webkit-appearance:auto}option{color:var(--ink);background:var(--paper)}
.next{text-wrap:balance;padding:.75rem .9rem;border-radius:.8rem;background:color-mix(in srgb,currentColor 7%,transparent);font-weight:600}.way{display:grid;grid-template-columns:auto minmax(0,1fr);gap:0 .75rem;align-items:center;min-block-size:3rem;cursor:pointer}.way input{inline-size:1.35rem;block-size:1.35rem;margin:0;accent-color:var(--accent)}.way small{grid-column:2;font-size:.88rem;opacity:.78}.hint{margin-block-start:.6rem}.under{padding-inline-start:2.1rem;margin-block:.35rem;display:grid;gap:.4rem;justify-items:start}.under label{inline-size:100%}.under .plain{margin-inline-start:-.7em}
.main{background:var(--accent);color:var(--on-accent);border-color:transparent}.main:hover{background:color-mix(in srgb,var(--accent) 88%,var(--ink))}.main:focus-visible{outline-color:var(--ink)}.wide{inline-size:100%;min-block-size:3.1rem}.in>*{flex:none}.in>:empty{display:none}.foot{display:grid;gap:.5rem}.foot .row{justify-content:center}
@media (min-width:36em){dialog{inset:0;margin:auto;inline-size:min(28rem,calc(100% - 3rem));block-size:fit-content;border-radius:1.35rem;box-shadow:0 20px 60px rgb(0 0 0/.35)}.in{padding-inline:1.5rem}.head{padding-block-start:1.25rem}.in::after{block-size:.4rem}}
@media (min-height:34em){.in{scroll-padding-block:4rem 6rem}.head,.stay{position:sticky;z-index:1;background:var(--paper)}.head{inset-block-start:0}.stay{inset-block-end:0;margin-block:-.6rem;padding-block:.6rem max(.6rem,env(safe-area-inset-bottom,0px))}}
@media (prefers-reduced-motion:no-preference){dialog{animation:up .22s ease-out}@keyframes up{from{transform:translateY(1.5rem);opacity:0}}}`;

    /** Draw again and keep the keyboard's place: the same button, or the next one there is. */
    const paint = (box, kids) => {
      const at = box.getRootNode().activeElement;
      const key = at && at.dataset.k;
      box.replaceChildren(...[kids].flat().filter(Boolean));
      if (!at) return;
      const to = [...box.querySelectorAll('[data-k]')].find((b) => b.dataset.k === key) || box.querySelector('button, [tabindex]');
      if (to) to.focus({ preventScroll: true });
    };

    // ── The marks in the page ──
    const row = {}; // what a row shows beside its reminder: { ask: 'delete' | 'later', bad: 'why' }, by its key
    const ways = (r) => [r.phone && word('phone'), r.email && word('email')].filter(Boolean);
    /** A row's button: does its work once at a time, and says in the row why it could not. */
    const press = (key, name, text, work, className = '', label = '') => button(text, async (e) => {
      const b = e.currentTarget;
      if (b.getAttribute('aria-busy')) return;
      b.setAttribute('aria-busy', 'true');
      const who = person;
      try { await work(); if (who === person) delete row[key]; } catch (err) { if (who === person) row[key] = { bad: err }; }
      draw();
    }, className, { 'data-k': `${key} ${name}`, 'aria-label': label ? `${text}: ${label}` : undefined });
    const turn = (key, ask, focus) => { if (ask) row[key] = { ask }; else delete row[key]; draw(); for (const { box } of marks.values()) { const b = [...box.querySelectorAll('[data-k]')].find((x) => x.dataset.k === `${key} ${focus}`); if (b) { b.focus(); return; } } };
    const asks = (key, ask, text, back) => button(text, () => turn(key, ask, back), 'plain', { 'data-k': `${key} ${ask || 'keep'}` });

    const clean = (text) => [...String(text || '').replace(/\s+/g, ' ').trim()].slice(0, 200).join('');
    const whatOf = ({ for: name, text, repeat, time, date, days, day, link, owner }) => ({ for: String(name || ''), owner: { true: true, false: false }[owner], text: clean(text), repeat, time, date, link: link || '', day: Number(day) || 0, days: String(days || '').split(/[\s,]+/).filter(Boolean).map(Number).filter((d) => d >= 0 && d < 7) });
    /** The reminder a button is about: by its lasting name; without one by its words and link, as one saved with no name is found too. */
    const foundFor = (what) => {
      if (!known()) return null;
      const named = what.for && mine.reminders.find((r) => r.for === what.for);
      return named || (what.text && mine.reminders.find((r) => r.text === what.text && (!what.link || r.link === what.link) && !(what.for && r.for))) || null;
    };
    const drawButton = (spot) => {
      const what = whatOf(spot.dataset);
      const r = foundFor(what);
      const label = r ? ruleWord(r) : word('remind');
      const b = button(h('span', {}, label), (e) => open(whatOf(spot.dataset), e.currentTarget), 'mark', { 'data-k': 'open', 'aria-haspopup': 'dialog', 'aria-label': what.text ? `${label}: ${what.text}` : undefined });
      b.prepend(bell(r && !r.paused));
      if (!mine && !failed) b.style.visibility = 'hidden'; // its place is kept until it is known what it says
      return b;
    };
    const drawList = () => {
      if (!known()) return failed ? [h('p', { role: 'alert' }, `${word('failed')} ${says(failed)}`), button(word('again'), () => load(), '', { 'data-k': 'again' })] : h('p', { className: 'soft' }, word('loading'));
      const ringing = mine.ways.ringing && h('p', { className: 'soft', role: 'status' }, word('ringing'));
      if (!mine.reminders.length) return [ringing, h('p', { className: 'soft', tabIndex: -1 }, word('empty'))];
      return [ringing, h('ul', { 'aria-label': word('list') }, mine.reminders.map((r) => {
        const key = `list ${r.id}`;
        const { ask, bad } = row[key] || {};
        return h('li', { className: 'mine' }, h('span', { className: 'what', dir: 'auto' }, r.text),
          h('span', { className: 'soft' }, [ruleWord(r), ...ways(r)].join(' · ')),
          r.next && !r.waits && r.repeat !== 'once' && h('span', { className: 'soft' }, word('next', { when: whenWord(r.next, r.zone, 'short') })),
          r.trouble && h('span', { className: 'soft' }, says({ message: r.trouble })),
          r.email && mine.ways.email.state === 'waiting' && h('span', { className: 'soft' }, word('waiting', { address: ltr(mine.ways.email.address) })),
          ask ? h('div', { className: 'row asks' }, h('span', { className: 'what', style: 'padding-inline-start:.7em' }, word('sure')), asks(key, '', word('keep'), 'delete'), press(key, 'yes', word('remove'), () => api.remove(r.id), 'plain bad', r.text)) // words: no, a class
            : h('div', { className: 'row' }, button(word('change'), (e) => open(r, e.currentTarget), 'plain', { 'data-k': `${key} change`, 'aria-haspopup': 'dialog', 'aria-label': `${word('change')}: ${r.text}` }),
              press(key, 'pause', word(r.paused ? 'start' : 'pause'), () => api.pause(r.id, !r.paused), 'plain', r.text), asks(key, 'delete', word('remove'), 'keep')),
          bad && alertLine(says(bad)));
      }))];
    };
    const drawDue = () => {
      const due = known() ? mine.reminders.filter((r) => r.due) : [];
      return due.length ? h('ul', { className: 'due', 'aria-label': word('due') }, due.map((r) => {
        const key = `due ${r.id}`;
        const { ask, bad } = row[key] || {};
        const wait = (name, minutes) => press(key, name, word(name), async () => { const { reminder } = await api.later(r.id, minutes); if (reminder && reminder.next) kit.say(word('told', { when: whenWord(reminder.next, zone(), 'short') })); });
        return h('li', {}, bell(true), r.link ? h('a', { className: 'what', dir: 'auto', href: r.link }, r.text) : h('span', { className: 'what', dir: 'auto' }, r.text), h('span', { className: 'soft' }, whenWord(r.due, zone(), 'short')),
          h('div', { className: 'row' }, press(key, 'done', word('done'), () => api.done(r.id, r.due), '', r.text), ask ? [wait('ten', 10), wait('hour', 60), wait('tomorrow', 1440)] : asks(key, 'later', word('later'), 'ten')),
          bad && alertLine(says(bad)));
      })) : null;
    };
    const DRAW = { reminders: drawButton, 'reminders-list': drawList, 'reminders-due': drawDue };
    const MARKS = Object.keys(DRAW).map((name) => `[data-vk="${name}"]`).join();
    const marks = new Map(); // a mark -> { box }
    function draw() {
      for (const [spot, { box }] of marks) {
        if (!spot.isConnected) { marks.delete(spot); continue; }
        paint(box, (DRAW[spot.dataset.vk] || (() => null))(spot));
        // The page's styles do not see into a shadow: `[data-vk]:empty { display: none }` would hide a mark with a button
        // in it. So a mark that shows something holds a hidden element too. It is looked for each time, as a page may put
        // a mark back, or a copy of it, with the element from before in it.
        const signs = [...spot.children].filter((el) => el.hasAttribute('data-vk-shows'));
        if (!box.firstChild) for (const el of signs) el.remove(); else if (!signs.length) spot.append(h('i', { hidden: true, 'data-vk-shows': true }));
      }
      if (panel) panel.sync();
      clearTimeout(timer);
      if (!marks.size || !mine) return;
      // The next one is shown when its time comes, in a page that stays open.
      const next = Math.min(mine.ways.ringing || unsure ? Date.now() + 20000 : Infinity, ...mine.reminders.map((r) => (r.next ? Date.parse(r.next) : Infinity)));
      if (next < Infinity) timer = setTimeout(() => { if (!document.hidden) load(); }, Math.min(Math.max(next - Date.now(), 0) + 1500, 6 * 60 * MIN));
    }
    const mount = (el) => {
      const root = el || document;
      for (const spot of [...(root.matches && root.matches(MARKS) ? [root] : []), ...root.querySelectorAll(MARKS)]) {
        if (marks.has(spot)) continue;
        const shadow = spot.shadowRoot || spot.attachShadow({ mode: 'open' });
        const box = h('div');
        shadow.replaceChildren(h('style', {}, CSS), box);
        marks.set(spot, { box });
      }
      if (!marks.size) return;
      if (!mine && !reading && !failed) load();
      draw();
    };

    // ── The panel ──
    let panel = null;
    const rgb = (color) => {
      const plain = /^rgba?\(([^)]+)\)$/.exec(color);
      if (plain) { const [r, g, b, a = 1] = plain[1].split(/[\s,/]+/).filter(Boolean).map(Number); return { r, g, b, a }; }
      try {
        const c = document.createElement('canvas').getContext('2d');
        c.fillStyle = color; c.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = c.getImageData(0, 0, 1, 1).data;
        return { r, g, b, a: a / 255 };
      } catch { return { r: 255, g: 255, b: 255, a: 0 }; }
    };
    const light = ({ r, g, b }) => [r, g, b].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    /** The app's own paper, ink and accent, each only where it reads well; else black on white, or white on black. */
    const dress = (host) => {
      const body = getComputedStyle(document.body);
      const probe = document.body.appendChild(kit.el('i'));
      const named = (...names) => names.map((name) => { const v = body.getPropertyValue(name).trim(); probe.style.color = ''; probe.style.color = v; return v && probe.style.color ? getComputedStyle(probe).color : ''; });
      const solid = (c) => c && rgb(c).a > 0.95;
      const paper = [...named('--vk-reminders-paper'), body.backgroundColor, getComputedStyle(document.documentElement).backgroundColor, ...named('--bg')].find(solid) || 'rgb(255, 255, 255)';
      const reads = (c, on, least) => solid(c) && contrast(light(rgb(c)), light(rgb(on))) >= least;
      const plain = (on) => (contrast(light(rgb(on)), 1) > contrast(light(rgb(on)), 0) ? 'rgb(255, 255, 255)' : 'rgb(17, 17, 17)');
      const ink = [...named('--vk-reminders-ink'), body.color].find((c) => reads(c, paper, 7)) || plain(paper);
      const accent = named('--vk-reminders-accent', '--accent').find((c) => reads(c, paper, 3)) || ink;
      const onAccent = (accent === ink ? [paper] : named('--vk-reminders-on-accent', '--on-accent')).find((c) => reads(c, accent, 4.5)) || plain(accent);
      const dark = plain(paper) === 'rgb(255, 255, 255)';
      probe.remove();
      for (const [k, v] of Object.entries({ '--paper': paper, '--ink': ink, '--accent': accent, '--on-accent': onAccent, 'color-scheme': dark ? 'dark' : 'light' })) host.style.setProperty(k, v);
    };
    const shut = () => { if (panel) panel.shut(); };

    /** Open the panel for a new reminder ({ text, time, ... }) or for the one there is. Resolves when it closes. */
    function open(about, from = document.activeElement) {
      shut();
      const within = from && from.getRootNode().host ? from.getRootNode() : null; // the mark it was opened from
      const host = h('div');
      const box = h('div', { className: 'in' });
      const dialog = h('dialog', { dir: () => getComputedStyle(document.body).direction || 'ltr', 'aria-label': () => word('title') }, box);
      host.attachShadow({ mode: 'open' }).append(h('style', {}, CSS + PANEL_CSS), dialog);
      host.style.font = getComputedStyle(document.body).font;
      document.body.appendChild(host);
      dress(host);
      const page = document.documentElement.style;
      const was = [page.overflow, page.scrollbarGutter];
      if (window.innerWidth > document.documentElement.clientWidth) page.scrollbarGutter = 'stable';
      page.overflow = 'hidden';
      let finish;
      const closed = new Promise((done) => { finish = done; });
      const p = panel = { sync: () => {}, say: () => { for (const node of host.shadowRoot.querySelectorAll('*')) if (node.vkSay) node.vkSay(); }, shut: () => {
        if (panel !== p) return;
        panel = null;
        if (dialog.close && dialog.open) dialog.close();
        host.remove();
        [page.overflow, page.scrollbarGutter] = was;
        // The button may have been drawn again since: the one that stands in its place has the focus back.
        const to = !from || from.isConnected || !within ? from : [...within.querySelectorAll('[data-k]')].find((b) => b.dataset.k === from.dataset.k) || within.querySelector('button, [tabindex]');
        if (to && to.isConnected) to.focus({ preventScroll: true });
        finish();
      } };
      dialog.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); p.shut(); } });
      dialog.addEventListener('cancel', (e) => { if (e.target === dialog) { e.preventDefault(); p.shut(); } });
      dialog.addEventListener('close', () => p.shut());
      dialog.addEventListener('mousedown', (e) => { if (e.target === dialog) p.shut(); }); // beside the sheet
      const head = (text) => h('div', { className: 'head' }, h('h2', { tabIndex: -1 }, text), button('✕', () => p.shut(), 'plain', { 'aria-label': () => word('close') }));
      const saved = () => (about.id ? mine.reminders.find((r) => r.id === about.id) : foundFor(whatOf(about))) || about; // as it stands now
      const wait = async () => {
        box.replaceChildren(head(() => word('title')), h('p', { className: 'soft', role: 'status' }, () => word('loading')));
        const who = person;
        if (!reading) await load(); else while (reading && panel === p) await new Promise((r) => setTimeout(r, 50));
        if (panel !== p || who !== person) return;
        if (known()) { fill(p, box, head, saved(), whatOf(about).for); return; }
        const why = failed;
        box.replaceChildren(head(() => word('title')), alertLine(() => `${word('failed')} ${says(why)}`), button(() => word('again'), wait, 'main'));
        box.querySelector('.main').focus();
      };
      if (dialog.showModal) dialog.showModal(); else dialog.open = true;
      if (mine && !unsure) fill(p, box, head, saved(), whatOf(about).for); else wait();
      return closed;
    }

    /** What the panel asks; `lasting`: the data-for of the button it was opened from. Every part is made once, and sync() shows the parts that count now: nothing typed is lost. */
    function fill(p, box, head, about, lasting) {
      let r = about.id ? about : null;
      const z = r ? r.zone : about.zone || zone();
      const start = r ? r.time : TIME.test(about.time) ? about.time : '09:00';
      const soon = nextOf({ repeat: 'daily', date: '', time: start, zone: z }) || Date.now();
      const first = about.date || dateOf(Math.floor(clockAt(z, soon) / DAY));
      const given = whatOf(about);
      const asOwner = given.owner === undefined ? mine.ways.owner : given.owner; // who the panel was opened for, whoever is here by the time it is sent
      const fixed = !r && given.text;
      const field = (type, value, more) => h('input', { type, className: 'field', value, oninput: sync, ...more });
      const text = field('text', given.text, { maxLength: 200, placeholder: () => word('whatHint'), autocomplete: 'off', enterkeyhint: 'done' });
      const date = field('date', first, { min: today(z) });
      const time = field('time', start);
      const name = 'vk-repeat';
      const picks = REPEATS.map((value) => h('input', { type: 'radio', name, value, checked: value === (REPEATS.includes(about.repeat) ? about.repeat : 'once'), onchange: sync }));
      const days = week().map((d) => h('input', { type: 'checkbox', value: d, 'aria-label': () => dayWord(d, 'long'), checked: (given.days.length ? given.days : [new Date(numberOf(first) * DAY).getUTCDay()]).includes(d), onchange: sync }));
      const day = h('select', { className: 'field', onchange: sync }, Array.from({ length: 31 }, (_, i) => h('option', { value: i + 1 }, () => format({}, 'NumberFormat').format(i + 1))));
      day.value = String(given.day || Number(first.slice(8, 10)));
      const mail = () => mine.ways.email;
      const check = (checked) => h('input', { type: 'checkbox', checked, onchange: sync });
      const phone = check(r ? r.phone : about.phone !== undefined ? about.phone : mine.ways.phone);
      const email = check(r ? r.email : about.email !== undefined ? Boolean(about.email) : !mine.ways.phone && mail().on && mail().state === 'yes');
      const calendar = check(false);
      const address = field('email', (typeof about.email === 'string' && about.email) || mail().address || mail().suggest || '', { autocomplete: 'email', inputMode: 'email', dir: 'ltr' });
      let other = false; // the address box is open though there is one already
      let resent = false;
      const labelled = (label, input) => h('label', {}, h('span', { className: 'label' }, label), input);
      const way = (input, label, hint) => h('label', { className: 'way' }, input, h('span', { className: 'what' }, label), h('small', {}, hint));
      const next = h('p', { className: 'next', role: 'status' });
      const bad = alertLine('');
      const tellBad = (text = () => '') => saying(bad, () => { bad.textContent = text(); });
      const addressBox = labelled(() => word('address'), address);
      const addressNote = h('p', { className: 'soft' });
      const otherButton = button(() => word('other'), () => { other = true; sync(); address.focus(); address.select(); }, 'plain');
      const resend = button(() => word('resend'), () => once(resend, async () => { await api.email(mail().address); resent = true; }), 'plain');
      const under = h('div', { className: 'under' }, addressNote, addressBox, h('div', { className: 'row' }, resend, otherButton));
      const parts = { once: labelled(() => word('date'), date), monthly: labelled(() => word('day'), day) };
      const chips = h('div', { className: 'days', role: 'group', 'aria-label': () => word('days') }, days.map((d) => h('label', {}, d, h('span', {}, () => { const short = dayWord(Number(d.value)); return [...short].length > 4 ? dayWord(Number(d.value), 'narrow') : short; }))));
      const shortMonth = h('p', { className: 'soft' }, () => word('shortMonth'));
      const phoneWay = way(phone, () => word('phone'), () => word('phoneHint'));
      const trouble = h('p', { className: 'soft under' });
      const emailWay = way(email, () => word('email'), () => word('emailHint'));
      const only = h('p', { className: 'soft hint' });
      const main = button(() => word(r ? 'save' : 'set'), save, 'main wide'); // words: no, a class
      const pause = button('', () => once(pause, async () => { ({ reminder: r } = await api.pause(r.id, !r.paused)); }));
      const remove = button(() => word('remove'), () => sure(true), 'bad');
      const tools = h('div', { className: 'row', hidden: !r }, pause, remove);
      const keep = button(() => word('keep'), () => sure(false));
      const yes = button(() => word('remove'), () => once(yes, async () => { await api.remove(r.id); p.shut(); }), 'bad');
      const surely = h('div', { className: 'row', hidden: true }, h('span', { className: 'what' }, () => word('sure')), keep, yes);
      function sure(is) { tools.hidden = is; surely.hidden = !is; (is ? keep : remove).focus(); }

      /** The rule as it stands in the form. */
      const rule = () => {
        const repeat = picks.find((x) => x.checked).value;
        const began = (r || about).repeat === repeat ? (r || about).date || '' : ''; // a repeating one keeps its first day
        return { repeat, time: time.value, zone: z, date: repeat === 'once' ? date.value : began, days: repeat === 'weekly' ? days.filter((d) => d.checked).map((d) => Number(d.value)).sort() : [], day: repeat === 'monthly' ? Number(day.value) : 0 };
      };
      let key = newKey(); // pressed again after an answer that got lost, it is still one reminder, whatever is typed by then
      const same = (now) => Boolean(r) && ['repeat', 'time', 'date', 'days', 'day'].every((k) => String(now[k]) === String(r[k]));
      const asksAddress = () => other || mail().state !== 'yes';
      /** What is not right yet: [what says it, where to go], or null. */
      const wrong = (now) => (now.repeat === 'once' && !now.date) || !TIME.test(now.time) ? [() => word('needTime'), now.time ? date : time] : now.repeat === 'weekly' && !now.days.length ? [() => word('needDays'), days[0]] : !same(now) && !nextOf(now) ? [() => word('past'), time] : null;
      function sync() {
        const now = rule();
        const no = wrong(now);
        text.dir = text.value ? 'auto' : ''; // empty, it is as the page is, and so is its hint
        for (const [k, node] of Object.entries(parts)) node.hidden = now.repeat !== k;
        chips.hidden = now.repeat !== 'weekly';
        shortMonth.hidden = now.repeat !== 'monthly' || now.day < 29;
        const at = same(now) ? r.next : no ? 0 : nextOf(now);
        const line = no ? no[0]() : r && r.paused ? word('isStill') : r && r.waits ? says({ message: r.trouble }) : at ? word('next', { when: whenWord(at, z) }) : word('past');
        if (next.textContent !== line) next.textContent = line; // told aloud only when it changes
        phoneWay.hidden = !mine.ways.phone;
        trouble.textContent = r && mine.ways.ringing ? word('ringing') : r && r.trouble && !r.waits && phone.checked ? says({ message: r.trouble }) : '';
        trouble.hidden = !trouble.textContent;
        const { on, state, address: to } = mail();
        emailWay.hidden = !on;
        under.hidden = !on || !email.checked;
        addressBox.hidden = !asksAddress();
        addressNote.textContent = other ? '' : state === 'yes' ? (to ? word('to', { address: ltr(to) }) : word('toOwner')) : state === 'none' ? '' : word(resent ? 'sent' : state, { address: ltr(to) });
        addressNote.hidden = !addressNote.textContent;
        resend.hidden = other || resent || state !== 'waiting';
        otherButton.hidden = asksAddress();
        only.textContent = word((mine.ways.phone && phone.checked) || (on && email.checked) || calendar.checked ? 'none' : 'only');
        pause.textContent = word(r && r.paused ? 'start' : 'pause');
      }
      /** One press at a time; what goes wrong is said above the buttons. */
      async function once(b, work) {
        if (box.getAttribute('aria-busy')) return;
        box.setAttribute('aria-busy', 'true');
        b.setAttribute('aria-busy', 'true');
        tellBad();
        try { await work(); } catch (err) { if (panel === p) { tellBad(() => says(err)); bad.scrollIntoView && bad.scrollIntoView({ block: 'nearest' }); } }
        box.removeAttribute('aria-busy');
        b.removeAttribute('aria-busy');
        if (panel === p && p.sync === sync) sync();
      }
      function save() {
        const now = rule();
        const typed = clean(fixed || text.value);
        const to = address.value.trim();
        const sends = mail().on && email.checked;
        const no = !typed ? [() => word('needText'), text] : wrong(now) || (sends && asksAddress() && !to ? [() => word('needEmail'), address] : null);
        if (no) { tellBad(no[0]); no[1].focus(); return; }
        once(main, async () => {
          const fresh = sends && asksAddress() && (mail().state !== 'waiting' || to !== mail().address); // else its letter went already: 'Send it again' is what sends another
          const news = sends && !(r && r.email);
          const body = { text: typed, ...(same(now) ? {} : now), ...(mine.ways.phone ? { phone: phone.checked } : {}), ...(mail().on ? { email: fresh ? to : sends } : {}), ...(r ? {} : { link: given.link, owner: asOwner }), ...(lasting && !(r && r.for) ? { for: lasting } : {}) };
          const got = await (r ? api.change(r.id, body) : api.add(body, key)).catch((err) => { if (err.status === 410) key = newKey(); throw err; }); // that one was set and removed since: the next press is a new one
          if (panel !== p) return;
          const waits = sends && got.ways.email.state === 'waiting';
          if (calendar.checked || got.note || (waits && (fresh || news))) after(got.reminder, got.note ? () => says({ message: got.note }) : waits && (() => word(fresh ? 'sent' : 'waiting', { address: ltr(got.ways.email.address) }))); else p.shut();
        });
      }
      /** Set: the links for a calendar, and the email that is on its way. */
      function after(reminder, letter) {
        p.sync = () => {};
        const bar = alertLine('');
        const link = (href, label) => h('a', { className: 'link wide', href, target: '_blank', rel: 'noopener', onclick: (e) => {
          if (window.top === window) return;
          e.preventDefault(); // inside another site's frame a new tab may be refused, and only window.open says so
          const tab = window.open(href, '_blank');
          if (tab) tab.opener = null; else saying(bar, () => { bar.textContent = word('blocked'); });
        } }, label);
        const title = head(() => word('isSet'));
        box.replaceChildren(title, h('p', { className: 'what', dir: 'auto' }, reminder.text), h('p', { className: 'next' }, () => (reminder.waits ? says({ message: reminder.trouble }) : reminder.next ? word('next', { when: whenWord(reminder.next, z) }) : word('isStill'))),
          ...(letter ? [h('p', {}, letter)] : []),
          ...(calendar.checked && !reminder.waits ? [h('p', {}, () => word('add')), h('div', { className: 'foot' }, link(reminder.google, () => word('google')), link(reminder.calendar, () => word('file')))] : []), bar, button(() => word('ok'), () => p.shut(), 'main wide')); // words: no, a class
        title.querySelector('h2').focus();
      }

      p.sync = sync;
      box.replaceChildren(head(() => word(r ? 'title' : 'remind')), fixed ? h('p', { className: 'what', dir: 'auto' }, fixed) : labelled(() => word('what'), text),
        h('fieldset', { className: 'part' }, h('legend', {}, () => word('when')), h('div', { className: 'seg' }, picks.map((x) => h('label', {}, x, h('span', {}, () => word(x.value))))), chips, h('div', { className: 'two' }, parts.once, parts.monthly, labelled(() => word('time'), time)), shortMonth, next),
        h('fieldset', {}, h('legend', {}, () => word('how')), phoneWay, trouble, emailWay, under, way(calendar, () => word('calendar'), () => word('calendarHint')), only),
        h('div', { className: 'foot stay' }, bad, main), ...(r ? [h('div', { className: 'foot' }, tools, surely)] : []));
      box.onkeydown = (e) => { if (e.key === 'Enter' && e.target.matches('input:not([type=checkbox])') && !e.isComposing) { e.preventDefault(); save(); } };
      sync();
      if (fixed || r) picks.find((x) => x.checked).focus(); else text.focus();
    }

    window.vkReminders = {
      zone, list: get, ways: () => get().then((r) => r.ways), ...api, open: (what = {}) => open(what.id ? what : { ...what, ...whatOf(what) }), mount, refresh: () => load(),
      get words() { return own; },
      set words(w) { own = w || {}; shut(); draw(); },
    };
    // Somebody signed in or out: these were another person's. They go at once, with the panel and what was typed in it.
    for (const name of ['vk-reset', 'vk-session', 'vk-sign-in']) {
      document.addEventListener(name, () => {
        const now = kit.token() || '';
        if (name === 'vk-session' && now === bearer) return; // told again, about the same person
        if (name !== 'vk-session' || bearer) keepLost([]);
        bearer = now;
        person += 1;
        asking += 1; // a read on its way is dropped
        reading = false;
        mine = null;
        unsure = 0;
        failed = null;
        for (const key of Object.keys(row)) delete row[key];
        shut();
        draw(); // a mark the page took out as they left asks for nothing more
        if (marks.size) load();
      });
    }
    // The page changed its language: everything here is said again, and what was typed or picked in the open panel stays.
    document.addEventListener('vk-language', () => { draw(); if (panel) panel.say(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && marks.size && !panel && !reading && Date.now() - read > MIN / 2) load(); });
    kit.ready(() => {
      bearer = kit.token() || '';
      mount();
      // A mark drawn later, as when the app draws a list again, is filled before it is seen.
      new MutationObserver((changes) => { if (changes.some((c) => [...c.addedNodes].some((n) => n.nodeType === 1 && (n.matches(MARKS) || n.querySelector(MARKS))))) mount(); }).observe(document.body, { childList: true, subtree: true });
    });
    kit.done();
  } catch (err) {
    console.error('[vk-features] reminders:', err);
  }
})();
