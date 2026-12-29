// calendar, the page side: the app's own things with a date on a month, a week or a
// day. Nothing on the server: the app hands its events over and keeps them.
//
//   vkCalendar.draw(el, { events, view, onDay, onEvent, onMove, words })
//
// el is an element or a selector. Call it again after the data changes: it is
// updated in place, and the day and view the person was on stay (give el an id if the
// app builds el anew each time).
//
//   events   [{ id, title, start, end, allDay, color, done }], only start is needed; give
//            each its own id where they can be moved
//            start, end: a plain date '2026-03-01' (that day everywhere, never moved by a
//            time zone), an ISO time ('2026-03-01T09:00', '2026-03-01 09:00:00Z'),
//            milliseconds (seconds times 1000) or a Date. Anything else is no date, and
//            the event is not drawn. A start that is a plain date is a whole day. An end
//            that is one is the last day, counted in. With a time and no end it is drawn
//            as an hour.
//   view     'month' (default), 'week' or 'day': the one it opens on
//   views    the ones offered, else all three: ['month', 'week']
//   date     '2026-03-01', the day it opens on (else today)
//   onDay    (date, time) => ...   an empty place was picked: '2026-03-01', and '09:30'
//            or '' in a month. On a phone a tap on a month's day lists that day below,
//            and the Add button there calls onDay. Without onDay, a click on a day of the
//            month opens that day, where 'day' is one of the views.
//   onEvent  (event) => ...        an event was picked: the app's own object. Without it
//            a small card shows the whole title and time.
//   onMove   (event, { start, end, date, time }) => ...   the person moved an event.
//            start and end are written the way the app wrote its own. Save them and draw
//            again. A promise that fails, or an answer of false, puts the event back. The
//            next move of the same event waits for that promise, so let it always end. A
//            time the clock skips that night (2:30 in spring) comes as the hour after it.
//            People find it as "Move" in a day's list, and on any event by holding it, a
//            right click or the M key. For a button of the app's own: vkCalendar.move(el, id)
//   weekStart  0 Sunday .. 6 Saturday (else by the person's language and region)
//   label    what a screen reader calls it
//   words    the app's own words in place of ours, which speak the page's language: { add: 'New visit' }.
//            Their names are in wordsOf() below, their holes too: { until: 'Till {time}' }
//
// Example 1, clients' visits, added and moved. This file loads AFTER the app's own
// script, so draw when it is ready and again wherever the app redraws:
//
//   function drawVisits() {
//     if (!window.vkCalendar) return;
//     vkCalendar.draw('#visits', { view: 'week',
//       events: visits.map((v) => ({ id: v.id, title: v.client, start: v.startsAt, end: v.endsAt })),
//       onDay: (date, time) => openVisitForm({ date, time }),
//       onEvent: (event) => openVisit(event.id),
//       onMove: async (event, to) => { await saveVisit(event.id, { startsAt: to.start, endsAt: to.end }); drawVisits(); } });
//   }
//   document.addEventListener('vk-features-ready', drawVisits);
//   // and call drawVisits() at the end of the app's render()
//
// Example 2, home chores by day, the finished ones ticked:
//
//   vkCalendar.draw(el, { views: ['month'], onEvent: (event) => toggle(event.id),
//     events: chores.map((c) => ({ id: c.id, title: c.name, start: c.due, done: c.done, color: c.room.color })) });
//
// With no code, to look only, from a JSON address of this app that answers [events] or
// { events }: <div data-vk="calendar" data-src="/api/visits" data-view="week"></div>
// Other field names: data-list="items" data-title="client" data-start="startsAt"
// data-end="endsAt". vkCalendar.refresh() reads it again, vkCalendar.mount(el) finds new ones.
//
// When someone signs in or out, open cards close and a data-src is read again. Events the
// app drew itself are the app's: draw again with what the person there now may see.
//
// Colors: --vk-calendar on :root (else the app's --accent, --primary or --brand, when it
// can be read there), --vk-calendar-line for the lines, --vk-calendar-now for the time now.
// Days and times are those of the person's own device.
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

    const t = kit.words('calendar');
    const fill = (text, values) => String(text).replace(/\{(\w+)\}/g, (all, k) => (k in values ? values[k] : all));
    /** What a calendar says, looked up each time it is drawn: the page's language can change. The app's own words win, one by one. */
    const wordsOf = (own) => Object.assign({
      calendar: t('Calendar'), month: t('Month'), week: t('Week'), day: t('Day'), today: t('Today'), prev: t('Previous'), next: t('Next'),
      allDay: t('All day'), until: t('Until {time}'), events: t('Events: {n}'), more: t('+{count} more'), none: t('Nothing on this day'),
      untitled: t('No title'), done: t('Done'), add: t('Add'), move: t('Move'), moveTo: t('Move to'), date: t('Date'), time: t('Time'), close: t('Close'),
      pick: t('Pick a date and a time.'), moved: t('Moved to {when}'), notMoved: t('That could not be moved. Try again.'),
      failed: t('This calendar could not be loaded.'), signIn: t('Sign in to see this calendar.'), retry: t('Try again'),
    }, own);
    /** What an arrow is called, a whole line for each. An app that named the arrow or the view itself has its words side by side. */
    const turnName = ({ o, w, view }, next) => {
      const own = o.words || {};
      const key = next ? 'next' : 'prev';
      if (own[key] || own[view]) return `${w[key]}: ${w[view]}`;
      if (view === 'month') return next ? t('Next: Month') : t('Previous: Month');
      if (view === 'week') return next ? t('Next: Week') : t('Previous: Week');
      return next ? t('Next: Day') : t('Previous: Day');
    };
    /** Two things in one line: a day and its time, a title and when it is. The comma is not the same in every language. */
    const both = (a, b) => t('{a}, {b}', { a, b });
    const pageLang = () => document.documentElement.lang;
    /** The language of days, times and numbers. A page that names none is written in English, with the browser's own of these. */
    const lang = () => {
      if (pageLang().trim()) return kit.locale();
      try { return Intl.getCanonicalLocales(navigator.language)[0] || 'en'; } catch { return 'en'; }
    };

    // ── Days and times. A day is held at noon, which no clock change moves to another day; a time is minutes on the wall clock. ──
    const DAY = 86400000;
    const HOUR = 60;
    const two = (n) => String(n).padStart(2, '0');
    const noon = (y, m, d) => new Date(y, m, d, 12);
    const dayOf = (d) => noon(d.getFullYear(), d.getMonth(), d.getDate());
    const plus = (d, n) => noon(d.getFullYear(), d.getMonth(), d.getDate() + n);
    const keyOf = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
    const clock = (min) => `${two(Math.floor(min / HOUR) % 24)}:${two(min % HOUR)}`;
    const minutes = (d) => d.getHours() * HOUR + d.getMinutes();
    /** What a moment has past its minute, in ms. From the clock: a remainder of `at` is below nought before 1970. */
    const secs = (at) => new Date(at).getSeconds() * 1000 + new Date(at).getMilliseconds();
    const wall = (day, min, ms = 0) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, min, 0, ms);
    const ISO = /^\s*(\d{4})-(\d\d?)-(\d\d?)(?:[T ](\d\d:\d\d)(:\d\d)?(?:[.,](\d+))?\s*(Z|[+-]\d\d(?::?\d\d)?)?)?\s*$/i;
    /** { day, min, at, plain } of a date written in one of the ways above, or null: nothing is guessed. A time is read to the millisecond, as JavaScript has it, and what is finer is left out. With allDay, midnight UTC is how a database writes a plain date. */
    const moment = (v, allDay) => {
      if (typeof v === 'string') {
        const m = ISO.exec(v);
        if (!m) return null;
        const day = noon(+m[1], m[2] - 1, +m[3]);
        const key = `${m[1]}-${two(m[2])}-${two(m[3])}`;
        if (keyOf(day) !== key) return null; // February 31
        const time = m[4] && m[4] + (m[5] || ':00');
        const part = m[5] && m[6] ? `.${`${m[6]}00`.slice(0, 3)}` : '';
        const zone = (m[7] || '').toUpperCase().replace(/^([+-]\d\d):?(\d\d)?$/, (all, h, min) => `${h}:${min || '00'}`);
        if (!time || (allDay && time === '00:00:00' && /^(Z|[+-]00:00)$/.test(zone))) return { day, min: 0, at: wall(day, 0).getTime(), plain: true };
        v = `${key}T${time}${part}${zone}`;
      } else if (typeof v !== 'number' && Object.prototype.toString.call(v) !== '[object Date]') return null;
      const d = new Date(v);
      return Number.isNaN(d.getTime()) ? null : { day: dayOf(d), min: minutes(d), at: d.getTime() };
    };
    /** The minutes a skip of the clock put on this time, else 0: 3:30 on the night that has no 2:30 can be a 2:30 the clock moved on. */
    const pushed = ({ at, plain }) => {
      const zone = (t) => new Date(t).getTimezoneOffset();
      const gap = (zone(at - DAY) - zone(at)) % (24 * HOUR); // a zone that left out a whole day moved no hour
      return !plain && gap > 0 && zone(at - gap * 60000) !== zone(at) ? gap : 0;
    };
    /** That moment on another day, written the way the app wrote it; seconds only where there are any. */
    const written = (like, was, day, min, ms = 0) => {
      if (was.plain) return like.trim().replace(/^[\d-]+/, keyOf(day));
      const at = wall(day, min, ms);
      if (typeof like === 'number') return at.getTime();
      if (typeof like !== 'string') return at;
      if (ISO.exec(like)[7]) return at.toISOString();
      const past = secs(at.getTime());
      return `${keyOf(at)}${/^\s*[\d-]+ /.test(like) ? ' ' : 'T'}${clock(minutes(at))}${past ? `:${two(Math.floor(past / 1000))}` : ''}${past % 1000 ? `.${String(past % 1000).padStart(3, '0')}` : ''}`;
    };
    /** One event as it is drawn: its first and last day, its minutes on them, and whether it is a bar over whole days. */
    const read = (raw) => {
      const a = raw && typeof raw === 'object' && moment(raw.start, raw.allDay);
      if (!a) return null;
      const b = moment(raw.end, raw.allDay);
      const end = b && (b.plain ? b.day >= a.day : b.at > a.at) ? b : null;
      const allDay = !!(raw.allDay || a.plain || (end && end.plain && end.day > a.day));
      const e = { raw, a, b: end, allDay, title: String(raw.title === undefined || raw.title === null ? '' : raw.title).trim(), done: !!raw.done, first: a.day, last: a.day, from: a.min, to: Math.min(a.min + HOUR, 24 * HOUR) };
      if (end && (allDay || !end.plain)) {
        const midnight = !end.plain && end.at === wall(end.day, 0).getTime() && end.day > a.day; // up to midnight is not the next day, any moment past it is
        e.last = midnight ? plus(end.day, -1) : end.day;
        e.to = midnight ? 24 * HOUR : end.min;
        // The hour a clock change repeats: the wall clock says no time went by, or less.
        if (e.last <= e.first && e.to <= e.from) e.to = Math.min(e.from + Math.round((end.at - a.at) / 60000), 24 * HOUR);
      }
      e.bar = allDay || (end && !end.plain && end.at - a.at >= DAY);
      return e;
    };
    const on = (e, day) => e.first <= day && e.last >= day;
    const inOrder = (a, b) => a.first - b.first || b.last - a.last || b.allDay - a.allDay || a.from - b.from || a.title.localeCompare(b.title);
    const onDay = (s, day) => s.events.filter((e) => on(e, day)).sort((a, b) => b.bar - a.bar || a.first - b.first || a.from - b.from);
    /** All a card says of an event, to know whether it still says so. */
    const told = (e) => JSON.stringify([e.title, e.done, e.allDay, e.a.at, e.b && e.b.at]);
    /** The same event after the app drew again: by its id, and where it has none or shares it (a class every week) by what it says. */
    const find = (s, e) => {
      const { id } = e.raw;
      const twins = s.events.filter((x) => x.raw.id === id);
      return twins.find((x) => x.raw === e.raw) || twins.find((x) => told(x) === told(e)) || (id !== undefined && id !== null && twins.length === 1 ? twins[0] : null);
    };
    const weekStart = (o) => {
      if (Number.isInteger(o.weekStart)) return ((o.weekStart % 7) + 7) % 7;
      try {
        const locale = new Intl.Locale(lang());
        const info = locale.getWeekInfo ? locale.getWeekInfo() : locale.weekInfo;
        if (info) return info.firstDay % 7;
        const region = locale.maximize().region; // a browser with no week data of its own
        if (/^(AG|AS|BD|BR|BS|BT|BW|BZ|CA|CO|DM|DO|ET|GT|GU|HK|HN|ID|IL|IN|JM|JP|KE|KH|KR|LA|MH|MM|MO|MT|MX|MZ|NI|NP|PA|PE|PH|PK|PR|PT|PY|SA|SG|SV|TH|TT|TW|UM|US|VE|VI|WS|YE|ZA|ZW)$/.test(region)) return 0;
        return /^(AF|BH|DJ|DZ|EG|IQ|IR|JO|KW|LY|OM|QA|SD|SY)$/.test(region) ? 6 : 1;
      } catch { return 1; }
    };
    const weekOf = (s, d) => { const first = plus(d, -((d.getDay() - weekStart(s.o) + 7) % 7)); return Array.from({ length: 7 }, (_, i) => plus(first, i)); };

    // ── Words for dates. The grid is the Gregorian month, so the names are too, whatever the language's own calendar. ──
    const dated = (d, options) => new Intl.DateTimeFormat(lang(), Object.assign({ calendar: 'gregory' }, options)).format(d);
    const number = (n) => new Intl.NumberFormat(lang(), { useGrouping: false }).format(n);
    const year = (d) => (d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric');
    const longDay = (d) => dated(d, { weekday: 'long', month: 'long', day: 'numeric', year: year(d) });
    const shortDay = (d) => dated(d, { weekday: 'short', month: 'short', day: 'numeric', year: year(d) });
    /** "9 AM", "9:30 AM", "09:00": the minutes are left out only where people do. */
    const timeOf = (min) => {
      const half = new Intl.DateTimeFormat(lang(), { hour: 'numeric' }).resolvedOptions().hour12;
      return dated(new Date(2026, 0, 1, 0, min), { hour: 'numeric', minute: half && min % HOUR === 0 ? undefined : '2-digit' });
    };
    /** Its whole time: "Wed, Dec 23, 9 AM – 10:30 AM", or with a day it starts on already said, "9 AM – 10:30 AM". */
    const whenOf = (w, e, said) => {
      const same = e.first >= e.last;
      const start = e.allDay ? (same && said ? w.allDay : shortDay(e.first)) : same && said ? timeOf(e.from) : both(shortDay(e.first), timeOf(e.from));
      if (!e.b || (same && (e.allDay || e.b.plain))) return start;
      return `${start} – ${e.allDay ? shortDay(e.last) : same ? timeOf(e.to) : both(shortDay(e.b.day), timeOf(e.b.min))}`;
    };

    // ── The look: read from the page, so it fits the app it is in ──
    let dot = null;
    /** How bright a color is, 0 to 1. Null when it is see-through, or no color. */
    const light = (css) => {
      let parts = (/^rgba?\((\d+), (\d+), (\d+)(?:, 1)?\)$/.exec(css) || []).slice(1);
      if (!parts.length && /^(?!rgb)[a-z]+\(/.test(css)) { // oklch(), color(): one dot of it is painted and read
        try {
          dot = dot || Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
          dot.clearRect(0, 0, 1, 1);
          dot.fillStyle = css;
          dot.fillRect(0, 0, 1, 1);
          const read4 = [...dot.getImageData(0, 0, 1, 1).data];
          if (read4[3] === 255) parts = read4.slice(0, 3);
        } catch { /* it cannot be read here */ }
      }
      if (!parts.length) return null;
      const [r, g, b] = parts.map((n) => { const v = n / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
      return r * 0.2126 + g * 0.7152 + b * 0.0722;
    };
    const apart = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const lookOf = (root) => {
      const ink = light(getComputedStyle(root).color);
      let bg = '';
      for (let at = root; at && !bg; at = at.parentElement) if (light(getComputedStyle(at).backgroundColor) !== null) bg = getComputedStyle(at).backgroundColor;
      if (!bg) bg = (ink === null ? window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches : ink > 0.4) ? 'rgb(21, 21, 21)' : 'rgb(255, 255, 255)';
      const back = light(bg);
      const dark = back < 0.18;
      const probe = root.appendChild(kit.el('i'));
      probe.style.cssText = 'position:absolute;color:transparent';
      const inner = probe.appendChild(kit.el('i'));
      let color = '';
      for (const name of ['--vk-calendar', '--accent', '--primary', '--brand']) {
        inner.style.color = `var(${name}, transparent)`;
        const css = getComputedStyle(inner).color;
        if (!color && light(css) !== null && (name === '--vk-calendar' || apart(light(css), back) >= 3)) color = css;
      }
      probe.remove();
      color = color || (dark ? 'rgb(92, 160, 242)' : 'rgb(36, 104, 196)');
      return { dark, bg, color, on: apart(light(color), 1) >= 4.5 ? '#fff' : apart(light(color), 1) > apart(light(color), 0) ? '#fff' : '#0b0b0b', rtl: getComputedStyle(root).direction === 'rtl', lang: pageLang() };
    };
    const S = '.vkd ';
    const CSS = `.vkd{position:relative;display:block;box-sizing:border-box;inline-size:100%;min-inline-size:0;font:inherit;color:inherit;text-align:start;line-height:1.3;--vkd-tap:2.25rem;--vkd-lane:1.375rem;--vkd-px:3rem;--vkd-gut:3.5rem}.vkd *,.vkd ::before{box-sizing:border-box}.vkd.vkd-touch{--vkd-tap:2.75rem;--vkd-px:5.5rem}.vkd.vkd-touch .vkd-all{--vkd-lane:2.75rem}.vkd.vkd-small{--vkd-gut:3.25rem}${S}[hidden]{display:none!important}`
      + `${S}button{all:unset;box-sizing:border-box;cursor:pointer;-webkit-tap-highlight-color:transparent}${S}button:focus-visible,${S}[tabindex]:focus-visible,${S}input:focus-visible{outline:2px solid currentColor;outline-offset:-2px}${S}[tabindex]:focus{outline-offset:-2px}${S}[tabindex]:focus:not(:focus-visible){outline:none}`
      + `${S}.vkd-bar{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem;margin-block-end:.75rem}${S}.vkd-title{flex:1 1 0;min-inline-size:0;font-size:1.125rem;font-weight:700}${S}.vkd-btn{display:inline-flex;align-items:center;justify-content:center;min-block-size:var(--vkd-tap);min-inline-size:var(--vkd-tap);padding:0 .875rem;border-radius:.625rem;border:1px solid var(--vkd-line);font-size:.875rem;font-weight:600;white-space:nowrap}${S}.vkd-turn{display:flex}${S}.vkd-turn button{display:inline-flex;align-items:center;justify-content:center;inline-size:var(--vkd-tap);block-size:var(--vkd-tap);border-radius:.625rem}${S}.vkd-turn button::before{content:"";inline-size:.5625rem;block-size:.5625rem;border:solid;border-width:2px 0 0 2px;transform:translateX(2px) rotate(-45deg)}${S}.vkd-turn button+button::before,.vkd.vkd-rtl .vkd-turn button:first-child::before{transform:translateX(-2px) rotate(135deg)}.vkd.vkd-rtl .vkd-turn button+button::before{transform:translateX(2px) rotate(-45deg)}`
      + `${S}.vkd-views{display:flex;gap:2px;padding:3px;border-radius:.75rem;background:var(--vkd-soft)}${S}.vkd-views button{flex:1;display:flex;align-items:center;justify-content:center;min-block-size:var(--vkd-tap);padding:0 .875rem;border-radius:.5625rem;font-size:.875rem;font-weight:600;white-space:nowrap}${S}.vkd-views [aria-pressed=true]{background:var(--vkd-bg);box-shadow:0 1px 3px rgba(0,0,0,.25)}.vkd-small .vkd-views{flex:1 0 100%}.vkd-small .vkd-title{order:-2;flex-basis:6.5rem;line-height:1.2;overflow-wrap:anywhere}.vkd-small .vkd-turn{order:-1}`
      + `.vkd{overflow-x:clip}${S}.vkd-body,${S}.vkd-scroll{touch-action:pan-y pinch-zoom}${S}.vkd-sr{position:absolute;inline-size:1px;block-size:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}`
      + `@media (hover:hover){${S}.vkd-btn:hover,${S}.vkd-turn button:hover,${S}.vkd-more:hover,${S}[data-go]:hover .vkd-num{background-color:var(--vkd-soft)}${S}.vkd-pick .vkd-cell:hover{background:var(--vkd-faint)}${S}.vkd-ev:hover::before{opacity:var(--vkd-tint2)}}`
      // The month
      + `${S}.vkd-month{display:flex;flex-direction:column;border:1px solid var(--vkd-line);border-radius:.75rem;overflow:hidden;block-size:44rem}${S}.vkd-names,${S}.vkd-week{display:flex}${S}.vkd-names>*{flex:1 1 0;min-inline-size:0;padding:.375rem .5rem;font-size:.75rem;font-weight:600;opacity:.75;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}${S}.vkd-week{flex:1 1 0;min-block-size:0;border-block-start:1px solid var(--vkd-line)}${S}.vkd-cell{flex:1 1 0;min-inline-size:0;cursor:default}${S}.vkd-cell+.vkd-cell{border-inline-start:1px solid var(--vkd-line)}${S}.vkd-pick .vkd-cell{cursor:pointer}`
      + `${S}.vkd-num{display:inline-flex;align-items:center;justify-content:center;inline-size:1.75rem;block-size:1.75rem;margin:.1875rem;border-radius:50%;font-size:.8125rem;font-weight:600;font-variant-numeric:tabular-nums}${S}.vkd-out .vkd-num{opacity:.7;font-weight:400}${S}.vkd-now .vkd-num,${S}.vkd-now[data-go]:hover .vkd-num{background-color:var(--vkd-color);color:var(--vkd-on);opacity:1}${S}.vkd-lane{block-size:var(--vkd-lane);margin-block-end:2px}`
      + `.vkd-small .vkd-month{block-size:21.5rem;border:0;border-radius:0;overflow:visible}.vkd-small .vkd-names>*{padding:.375rem 0;text-align:center;text-overflow:clip}.vkd-small .vkd-month .vkd-cell{display:flex;flex-direction:column;align-items:center;justify-content:center;border:0}.vkd-small .vkd-cell .vkd-num,.vkd-small .vkd-head .vkd-num{margin-block:.25rem .375rem}.vkd-touch:not(.vkd-small) .vkd-month .vkd-num{margin:.3125rem}.vkd.vkd-small .vkd-item .vkd-when{inline-size:4.25rem}${S}.vkd-box .vkd-list{margin:0}${S}.vkd-dots{display:flex;gap:3px;block-size:.375rem}${S}.vkd-dots i{inline-size:.375rem;block-size:.375rem;border-radius:50%;background-color:var(--vkd-c)}`
      + `.vkd-touch [aria-selected=true] .vkd-num,.vkd-small [aria-pressed=true] .vkd-num{background-color:currentColor}.vkd-touch [aria-selected=true] .vkd-num>b,.vkd-small [aria-pressed=true] .vkd-num>b{color:var(--vkd-bg)}${S}.vkd-num>b{font-weight:inherit}.vkd-touch .vkd-now[aria-selected=true] .vkd-num,.vkd-small .vkd-now[aria-pressed=true] .vkd-num{background-color:var(--vkd-color);box-shadow:0 0 0 2px var(--vkd-bg),0 0 0 4px var(--vkd-color)}.vkd-touch .vkd-now[aria-selected=true] .vkd-num>b,.vkd-small .vkd-now[aria-pressed=true] .vkd-num>b{color:var(--vkd-on)}`
      // An event: a tint of its color under the page's own text, so any color can be read
      + `${S}.vkd-ev{position:relative;z-index:1;display:flex;gap:.25rem;overflow:hidden;overflow:clip;border-radius:.3125rem;background-color:var(--vkd-bg);font-size:.75rem;line-height:1rem;cursor:pointer;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}${S}.vkd-ev::before{content:"";position:absolute;inset:0;border-inline-start:3px solid var(--vkd-c);background-color:var(--vkd-c);background-clip:padding-box;opacity:var(--vkd-tint)}${S}.vkd-ev::after{content:"";position:absolute;inset-block:0;inset-inline-start:0;inline-size:3px;background-color:var(--vkd-c)}${S}.vkd-ev>*{position:relative}${S}.vkd-ev time,${S}.vkd-ev .vkd-when{flex:none;opacity:.85;font-variant-numeric:tabular-nums}`
      + `${S}.vkd-t{text-align:left;font-weight:600;overflow:hidden;overflow-wrap:anywhere}.vkd-rtl .vkd-t{text-align:right}${S}.vkd-done .vkd-t{text-decoration:line-through;font-weight:500}${S}.vkd-done .vkd-t::before{content:"✓ ";display:inline-block;white-space:pre}`
      + `${S}.vkd-lane .vkd-ev{align-items:center;inline-size:calc(var(--vkd-n,1)*(100% + 1px) - 5px);block-size:100%;margin-inline:2px;padding-inline:.4375rem .25rem}${S}.vkd-lane .vkd-t{flex:1 1 auto;min-inline-size:0;white-space:nowrap;text-overflow:ellipsis}${S}.vkd-ev.vkd-cut::after{display:none}${S}.vkd-ev.vkd-cut{border-start-start-radius:0;border-end-start-radius:0}${S}.vkd-ev.vkd-on{border-start-end-radius:0;border-end-end-radius:0}${S}.vkd-more{display:block;min-block-size:1.25rem;margin-inline:2px;padding:.125rem .4375rem;border-radius:.3125rem;font-size:.75rem;font-weight:600;line-height:1rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.vkd-small .vkd-more{min-block-size:2.75rem;display:flex;align-items:center}.vkd-touch:not(.vkd-small) .vkd-month .vkd-cell *{pointer-events:none}`
      // The week and the day
      + `${S}.vkd-time{display:flex;flex-direction:column;block-size:clamp(24rem,70vh,46rem);border:1px solid var(--vkd-line);border-radius:.75rem;overflow:hidden}${S}.vkd-head,${S}.vkd-all{display:flex;flex:none;padding-inline-end:var(--vkd-sb,0);border-block-end:1px solid var(--vkd-line)}${S}.vkd-gut{flex:none;inline-size:var(--vkd-gut);padding:.25rem .375rem;font-size:.6875rem;opacity:.8;overflow-wrap:anywhere;hyphens:auto;text-align:end}${S}.vkd-head button{flex:1 1 0;min-block-size:var(--vkd-tap);min-inline-size:0;display:flex;align-items:center;justify-content:center;gap:.125rem;padding-block:.25rem;font-size:.75rem;font-weight:600}${S}.vkd-head button:not(.vkd-now)>span:first-child{opacity:.75}${S}.vkd-all .vkd-cell{padding-block:2px;border-inline-start:1px solid var(--vkd-line)}.vkd-small .vkd-head button{flex-direction:column;gap:0;min-block-size:4.25rem}`
      + `${S}.vkd-scroll{position:relative;flex:1 1 0;min-block-size:0;overflow:hidden auto;overscroll-behavior:contain}${S}.vkd-hour{display:flex;block-size:var(--vkd-px)}${S}.vkd-hour .vkd-gut{padding-block:0;white-space:nowrap}${S}.vkd-hour .vkd-gut>span{position:relative;inset-block-start:-.5rem}${S}.vkd-hour+.vkd-hour .vkd-cell{border-block-start:1px solid var(--vkd-line)}${S}.vkd-hour .vkd-cell{border-inline-start:1px solid var(--vkd-line)}`
      + `${S}.vkd-lay{position:absolute;inset-block-start:0;inset-inline:var(--vkd-gut) 0;block-size:calc(24*var(--vkd-px));display:flex;pointer-events:none}${S}.vkd-col{position:relative;flex:1 1 0;min-inline-size:0}${S}.vkd-col>button{position:absolute;pointer-events:auto;border:1px solid var(--vkd-bg);background-clip:padding-box}${S}.vkd-col .vkd-ev{flex-direction:column;justify-content:flex-start;padding:.125rem .25rem .125rem .4375rem}.vkd-rtl .vkd-col .vkd-ev{padding:.125rem .4375rem .125rem .25rem}${S}.vkd-col .vkd-t{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:var(--vkd-lines,1)}${S}.vkd-col .vkd-thin .vkd-t{overflow-wrap:normal}${S}.vkd-col .vkd-slim{font-size:.6875rem;letter-spacing:-.01em}${S}.vkd-col .vkd-slim>span{margin-inline:-.125rem -.1875rem}${S}.vkd-col .vkd-ev>span{display:block;flex:none;position:sticky;inset-block-start:.125rem}${S}.vkd-col .vkd-when{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}${S}.vkd-col .vkd-more{display:flex;justify-content:center;align-items:flex-start;overflow:clip;margin:0;background-color:var(--vkd-bg);box-shadow:inset 0 0 0 1px var(--vkd-line);z-index:1;text-align:center;padding-inline:.125rem}${S}.vkd-more>span{position:sticky;inset-block-start:.25rem}`
      + `${S}.vkd-line{position:absolute;z-index:2;inset-inline:0;block-size:2px;margin-block-start:-1px;background:var(--vkd-now);pointer-events:none}${S}.vkd-line::before{content:"";position:absolute;inset-inline-start:-.3125rem;inset-block-start:-.25rem;inline-size:.625rem;block-size:.625rem;border-radius:50%;background:var(--vkd-now)}`
      // A day's list, and the card over the page
      + `${S}.vkd-list{min-block-size:8rem;margin-block-start:.75rem}${S}.vkd-top{display:flex;align-items:center;justify-content:space-between;gap:.75rem;min-block-size:2.75rem;padding-block-end:.5rem;font-weight:700}${S}.vkd-row{display:flex;align-items:stretch;gap:.25rem;border-block-start:1px solid var(--vkd-line)}${S}.vkd-row .vkd-item{flex:1 1 0;min-inline-size:0;display:flex;align-items:center;gap:.75rem;min-block-size:3.25rem;padding-block:.5rem;font-size:.9375rem}${S}.vkd-item>i{align-self:stretch;flex:none;inline-size:4px;border-radius:2px;background-color:var(--vkd-c)}${S}.vkd-item .vkd-when{flex:none;inline-size:5.25rem;font-size:.8125rem;font-variant-numeric:tabular-nums}${S}.vkd-item .vkd-t{flex:1 1 0;min-inline-size:0;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3}${S}.vkd-row .vkd-btn{align-self:center;border-color:transparent;text-decoration:underline;text-underline-offset:.2em}${S}.vkd-none{margin:0;padding-block:.75rem;font-size:.9375rem;opacity:.75}`
      + `${S}.vkd-box{position:fixed;inset:0;margin:auto;inline-size:min(26rem,calc(100% - 2rem));max-inline-size:none;block-size:fit-content;max-block-size:min(85vh,40rem);overflow:auto;padding:1.25rem;border:1px solid var(--vkd-line);border-radius:1rem;background:var(--vkd-bg);color:inherit;box-shadow:0 1.5rem 4rem rgba(0,0,0,.35)}${S}.vkd-box:focus{outline:0}${S}.vkd-box::backdrop{background:rgba(0,0,0,.45)}${S}.vkd-name{font-size:1.125rem;font-weight:700;overflow-wrap:anywhere}${S}.vkd-to{margin-block-start:1.25rem;font-weight:700}${S}.vkd-fields{display:flex;gap:.75rem;margin-block-start:.5rem}${S}.vkd-fields label{flex:1 1 0;min-inline-size:0;font-size:.8125rem;font-weight:600}${S}.vkd-fields input{display:block;inline-size:100%;min-inline-size:0;min-block-size:2.75rem;margin:.25rem 0 0;padding:0 .75rem;border:1px solid var(--vkd-edge);border-radius:.625rem;background:transparent;color:inherit;color-scheme:var(--vkd-scheme);font:inherit;font-size:1rem;font-weight:400}${S}.vkd-act{display:flex;justify-content:flex-end;gap:.5rem;margin-block-start:1.25rem}${S}.vkd-act .vkd-btn{min-block-size:2.75rem;padding-inline:1.25rem}${S}.vkd-act .vkd-main{background-color:var(--vkd-color);border-color:transparent;color:var(--vkd-on)}${S}.vkd-err{margin-block-start:.75rem;font-size:.875rem;font-weight:600}`
      + '.vkd-small .vkd-box{inset-block-start:auto;margin:0;inline-size:100%;border-radius:1rem 1rem 0 0;border-width:1px 0 0;padding-block-end:calc(1.25rem + env(safe-area-inset-bottom))}.vkd-small .vkd-act .vkd-btn{flex:1}'
      + '@media (prefers-reduced-motion:no-preference){.vkd .vkd-in{animation:vkd-in .18s ease-out}@keyframes vkd-in{from{opacity:.3;transform:translateX(var(--vkd-way))}}}';

    // ── Putting events in place ──
    const LANES = 3; // the most a day has room for: past it they are only counted
    /** Bars and titles over a row of days, each in the first free lane from the top. */
    const lanes = (events, days) => {
      const ends = [];
      return events.filter((e) => e.first <= days[days.length - 1] && e.last >= days[0]).sort(inOrder).map((e) => {
        const from = Math.max(0, Math.round((e.first - days[0]) / DAY));
        const to = Math.min(days.length - 1, Math.round((e.last - days[0]) / DAY));
        let lane = 0;
        while (lane < LANES && ends[lane] >= from) lane += 1;
        ends[lane] = to;
        return { e, lane, from, to };
      });
    };
    /** One day's events side by side: a column each among those that overlap. Past `most` columns the rest go behind one "+3 more". */
    const columns = (list, most) => {
      const out = [];
      let cols = []; // what each column holds, from the top down: the last one there ends last
      let group = [];
      let until = 0;
      const close = () => {
        const over = group.some((p) => p.col === most);
        const n = over ? most : cols.length;
        const shown = over ? most - 1 : n;
        const more = { rest: 0, from: until, to: 0, col: shown, cols: n, wide: 1 };
        for (const p of group) {
          if (p.col < shown) {
            let wide = 1;
            while (p.col + wide < shown && !cols[p.col + wide].some((q) => q.from < p.to && q.to > p.from)) wide += 1;
            out.push(Object.assign(p, { cols: n, wide }));
          } else Object.assign(more, { rest: more.rest + 1, from: Math.min(more.from, p.from), to: Math.max(more.to, p.to) });
        }
        if (more.rest) out.push(more);
        group = [];
        cols = [];
      };
      for (const p of list) {
        if (p.from >= until) close();
        p.col = 0;
        while (p.col < most && cols[p.col] && cols[p.col][cols[p.col].length - 1].to > p.from) p.col += 1;
        if (p.col < most) (cols[p.col] = cols[p.col] || []).push(p);
        group.push(p);
        until = Math.max(until, p.to);
      }
      close();
      return out;
    };
    const paint = (node, s, e) => { node.style.setProperty('--vkd-c', 'var(--vkd-color)'); if (e.raw.color && !(window.CSS && window.CSS.supports && !window.CSS.supports('color', e.raw.color))) node.style.setProperty('--vkd-c', String(e.raw.color)); return node; };
    const button = (cls, text, data) => { const b = Object.assign(kit.el('button', cls, text), { type: 'button' }); Object.assign(b.dataset, data); return b; };
    const titled = (s, e) => { const t = kit.el('span', 'vkd-t', e.title || s.w.untitled); t.dir = 'auto'; return t; };
    /** Its title in one line with a day or with our own words: without the marks that turn how a line runs, which would turn the rest of it. */
    const nameOf = (s, e) => e.title.replace(/[\u202a-\u202e\u2066-\u2069]/g, '') || s.w.untitled;
    const made = new WeakMap(); // an event's button -> that event, and on a grid the first and the middle one of the days it is over
    /** The button an event is, on any of the grids, from `first` over so many days. Tab goes through those of the picked day only. */
    const chip = (s, e, first, days = 1) => {
      const b = paint(button(`vkd-ev${e.done ? ' vkd-done' : ''}`, null, { i: e.i }), s, e);
      made.set(b, { e, first, middle: plus(first, Math.floor((days - 1) / 2)) });
      b.tabIndex = on(e, s.day) ? 0 : -1;
      b.title = `${nameOf(s, e)}\n${whenOf(s.w, e)}`;
      b.setAttribute('aria-label', [nameOf(s, e), whenOf(s.w, e, true), e.done && s.w.done].filter(Boolean).reduce((said, part) => both(said, part)));
      if (s.o.onMove) b.setAttribute('aria-keyshortcuts', 'M');
      return b;
    };
    const cellOf = (s, day, hour) => {
      const c = kit.el('div', 'vkd-cell');
      c.setAttribute('role', 'gridcell');
      c.dataset.day = keyOf(day);
      if (hour !== undefined) c.dataset.hour = hour;
      c.tabIndex = +day === +s.day && (hour === undefined || hour === s.hour) ? 0 : -1;
      return c;
    };
    /** The lanes of one day: a bar starts in its first day's lane and reaches over the next ones, which keep that lane empty. */
    const stack = (s, cell, placed, i, day, most, tight) => {
      const here = placed.filter((p) => p.from <= i && p.to >= i);
      const cap = tight && placed.some((p) => p.lane >= most) ? most - 1 : most; // no room for a "+2 more" under a full stack
      for (let lane = 0; lane < here.reduce((n, p) => Math.min(cap, Math.max(n, p.lane + 1)), 0); lane += 1) {
        const p = here.find((q) => q.lane === lane && q.from === i);
        const slot = cell.appendChild(kit.el('div', 'vkd-lane'));
        if (!p) continue;
        const b = slot.appendChild(chip(s, p.e, day, p.to - p.from + 1));
        b.style.setProperty('--vkd-n', p.to - p.from + 1);
        b.classList.toggle('vkd-cut', p.e.first < day);
        b.classList.toggle('vkd-on', p.e.last > plus(day, p.to - p.from));
        if (!p.e.allDay && p.e.first >= day) b.appendChild(kit.el('time', '', timeOf(p.e.from)));
        b.appendChild(titled(s, p.e));
      }
      const rest = here.filter((p) => p.lane >= cap).length;
      if (rest) cell.appendChild(button('vkd-more', fill(s.w.more, { count: number(rest) }), { more: keyOf(day) })).tabIndex = +day === +s.day ? 0 : -1;
    };
    const dots = (s, parent, day) => { const row = parent.appendChild(kit.el('span', 'vkd-dots')); for (const e of onDay(s, day).slice(0, 3)) row.appendChild(paint(kit.el('i'), s, e)); };
    const num = (parent, day) => parent.appendChild(kit.el('span', 'vkd-num')).appendChild(kit.el('b', '', number(day.getDate()))).parentNode;
    const countOf = (n) => ({ n: number(n), count: number(n) }); // ours has {n}, the app's own words can have {count}
    const spoken = (s, day) => `${longDay(day)}. ${fill(s.w.events, countOf(onDay(s, day).length))}`;

    const month = (s, today) => {
      const first = noon(s.day.getFullYear(), s.day.getMonth(), 1);
      const lead = Math.round((first - weekOf(s, first)[0]) / DAY);
      const count = Math.ceil((lead + noon(s.day.getFullYear(), s.day.getMonth() + 1, 0).getDate()) / 7);
      const grid = kit.el('div', `vkd-month${s.o.onDay || s.touch || s.views.includes('day') ? ' vkd-pick' : ''}`);
      grid.setAttribute('role', 'grid');
      grid.setAttribute('aria-label', s.title.textContent);
      const line = (cls) => { const row = grid.appendChild(kit.el('div', cls)); row.setAttribute('role', 'row'); return row; };
      const names = line('vkd-names');
      for (const d of weekOf(s, first)) {
        const name = names.appendChild(kit.el('span', '', dated(d, { weekday: s.small ? 'narrow' : 'short' })));
        name.setAttribute('role', 'columnheader');
        name.setAttribute('aria-label', dated(d, { weekday: 'long' }));
      }
      for (let n = 0; n < count; n += 1) {
        const days = weekOf(s, plus(first, 7 * n));
        const placed = s.small ? [] : lanes(s.events, days);
        const row = line('vkd-week');
        days.forEach((day, i) => {
          const c = row.appendChild(cellOf(s, day));
          c.classList.toggle('vkd-out', day.getMonth() !== first.getMonth());
          if (+day === +today) { c.classList.add('vkd-now'); c.setAttribute('aria-current', 'date'); }
          if (s.touch) c.setAttribute('aria-selected', +day === +s.day);
          c.setAttribute('aria-label', spoken(s, day));
          const mark = num(c, day);
          if (s.small) dots(s, c, day);
          else { if (s.views.includes('day')) mark.dataset.go = keyOf(day); stack(s, c, placed, i, day, LANES, count > 5); }
        });
      }
      s.body.appendChild(grid);
      if (s.touch) s.body.appendChild(dayList(s, s.day, true));
    };
    const moveName = (s, title) => (s.o.words && s.o.words.move ? `${s.w.move}: ${title}` : t('Move: {title}', { title }));
    /** One day's events as rows a finger can take, each with its Move. */
    const dayList = (s, day, add) => {
      const box = kit.el('div', 'vkd-list');
      const top = box.appendChild(kit.el('div', 'vkd-top', longDay(day)));
      if (add && s.o.onDay) top.appendChild(button('vkd-btn', s.w.add, { add: keyOf(day) }));
      const list = onDay(s, day);
      for (const e of list) {
        const row = box.appendChild(kit.el('div', 'vkd-row'));
        const b = row.appendChild(paint(button(`vkd-item${e.done ? ' vkd-done' : ''}`, null, { i: e.i }), s, e));
        made.set(b, { e });
        const starts = +e.first === +day;
        const when = e.allDay || (!starts && e.last > day) ? s.w.allDay : starts ? timeOf(e.from) : fill(s.w.until, { time: timeOf(e.to) });
        b.append(kit.el('i'), kit.el('span', 'vkd-when', when), titled(s, e));
        if (e.done) b.appendChild(kit.el('span', 'vkd-sr', s.w.done));
        if (s.o.onMove) {
          const go = row.appendChild(button('vkd-btn', s.w.move, { move: e.i }));
          go.setAttribute('aria-label', moveName(s, nameOf(s, e)));
          made.set(go, { e });
        }
      }
      if (!list.length) box.appendChild(kit.el('p', 'vkd-none', s.w.none));
      return box;
    };

    const time = (s, today) => {
      const days = s.view === 'day' || s.small ? [s.day] : weekOf(s, s.day);
      const box = s.body.appendChild(kit.el('div', 'vkd-time'));
      if (s.view === 'week') {
        const head = box.appendChild(kit.el('div', 'vkd-head'));
        if (!s.small) head.appendChild(kit.el('span', 'vkd-gut'));
        for (const day of weekOf(s, s.day)) {
          const b = head.appendChild(button(+day === +today ? 'vkd-now' : '', null, { go: keyOf(day) }));
          b.setAttribute('aria-label', spoken(s, day));
          if (+day === +today) b.setAttribute('aria-current', 'date');
          if (s.small) b.setAttribute('aria-pressed', +day === +s.day);
          b.appendChild(kit.el('span', '', dated(day, { weekday: s.small ? 'narrow' : 'short' })));
          num(b, day);
          if (s.small) dots(s, b, day);
        }
      }
      const bars = lanes(s.events.filter((e) => e.bar), days);
      if (bars.length) {
        const row = box.appendChild(kit.el('div', 'vkd-all'));
        row.appendChild(kit.el('span', 'vkd-gut', s.w.allDay));
        days.forEach((day, i) => stack(s, row.appendChild(kit.el('div', 'vkd-cell')), bars, i, day, s.small ? 2 : LANES, s.small));
      }
      const scroll = box.appendChild(kit.el('div', 'vkd-scroll'));
      const grid = scroll.appendChild(kit.el('div', s.o.onDay ? 'vkd-pick' : ''));
      grid.setAttribute('role', 'grid');
      grid.setAttribute('aria-label', s.title.textContent);
      for (let h = 0; h < 24; h += 1) {
        const row = grid.appendChild(kit.el('div', 'vkd-hour'));
        row.setAttribute('role', 'row');
        const name = row.appendChild(kit.el('span', 'vkd-gut'));
        name.setAttribute('role', 'rowheader');
        name.appendChild(kit.el('span', '', h ? timeOf(h * HOUR) : ''));
        for (const day of days) row.appendChild(cellOf(s, day, h)).setAttribute('aria-label', both(longDay(day), timeOf(h * HOUR)));
      }
      const lay = scroll.appendChild(kit.el('div', 'vkd-lay'));
      const px = grid.offsetHeight / 24 / HOUR || 0.8;
      const width = (lay.clientWidth || 700) / days.length;
      const most = Math.max(2, Math.floor(width / 48));
      const LEAST = 30; // minutes: a shorter one is drawn as long as this, so it can be read and picked
      const starts = []; // where something begins, on the days drawn
      for (const day of days) {
        const col = lay.appendChild(kit.el('div', 'vkd-col'));
        const list = s.events.filter((e) => !e.bar && on(e, day)).map((e) => {
          const from = Math.min(e.first < day ? 0 : e.from, 24 * HOUR - LEAST);
          return { e, from, to: Math.max(from + LEAST, e.last > day ? 24 * HOUR : e.to) };
        }).sort((a, b) => a.from - b.from || b.to - a.to);
        for (const p of columns(list, most)) {
          const b = col.appendChild(p.rest ? button('vkd-more', null, { more: keyOf(day) }) : chip(s, p.e, day));
          if (p.rest) { b.appendChild(kit.el('span', '', new Intl.NumberFormat(lang(), { useGrouping: false, signDisplay: 'always' }).format(p.rest))); b.setAttribute('aria-label', fill(s.w.more, { count: number(p.rest) })); } else {
            const tall = (p.to - p.from) * px;
            const text = b.appendChild(kit.el('span')); // it stays in sight while a long one is scrolled by
            text.appendChild(titled(s, p.e));
            const broad = (width * p.wide) / p.cols;
            const timed = tall >= 38 && broad >= 64; // else the hours beside it say when
            b.classList.toggle('vkd-thin', broad < 116); // a long word is cut at the edge, never split over two lines
            b.classList.toggle('vkd-slim', broad < 64);
            if (timed) text.appendChild(kit.el('span', 'vkd-when', p.e.first < day ? fill(s.w.until, { time: timeOf(p.e.to) }) : broad < 116 || p.e.last > day ? timeOf(p.e.from) : whenOf(s.w, p.e, true)));
            b.style.setProperty('--vkd-lines', Math.max(1, Math.floor((tall - (timed ? 24 : 8)) / 16)));
          }
          Object.assign(b.style, { insetBlockStart: `${p.from / 14.4}%`, blockSize: `${(p.to - p.from) / 14.4}%`, insetInlineStart: `${(p.col / p.cols) * 100}%`, inlineSize: `${(p.wide / p.cols) * 100}%` });
          starts.push(p.e && p.e.first < day ? Math.max(0, p.to - HOUR) : p.from); // one from the day before: its last hour
        }
        if (+day === +today) { s.line = col.appendChild(kit.el('span', 'vkd-line')); tick(s); }
      }
      box.style.setProperty('--vkd-sb', `${scroll.offsetWidth - scroll.clientWidth}px`);
      // It opens near now, or at the first event when nothing is near now, and stays where the person scrolled while that still shows something.
      const inView = (top) => starts.some((from) => from * px > top - 60 * px && from * px < top + scroll.clientHeight - 40);
      const isNow = days.some((d) => +d === +today);
      if (s.top === null || (!isNow && starts.length && !inView(s.top))) {
        const before = (min) => Math.floor(min / HOUR) * HOUR - 15; // so the first hour's name is whole
        const near = isNow ? before(minutes(new Date()) - 45) : Math.min(8 * HOUR - 15, ...starts.map((from) => before(from - 15)));
        const next = Math.min(...starts.filter((from) => !isNow || from > near));
        s.top = Math.max(0, (next < Infinity && !inView(near * px) ? before(next - 15) : near) * px);
      }
      scroll.scrollTop = s.top;
      if (scroll.clientHeight) scroll.addEventListener('scroll', () => { s.top = scroll.scrollTop; }, { passive: true }); else s.top = null;
    };
    const tick = (s) => { if (s.line) s.line.style.insetBlockStart = `${minutes(new Date()) / 14.4}%`; };

    // ── The whole of it: a bar that stays, a body drawn anew each time, one <dialog> ──
    const states = new WeakMap(); // element -> its calendar
    const byId = new Map(); // an element's id -> the calendar last drawn there, for an app that builds its page anew
    /**
     * The one way back for the focus when what is in `root` is drawn anew: ask for it before, call it after. An event's
     * button is known by its event, which the app can have drawn new and in another order, and of those over some weeks
     * it is the one over the same days; any other button or day by what it is for. When that is gone nothing gets the
     * focus here, and the call says so: it never goes by a place in a list.
     */
    const wayBack = (s, root) => {
      const node = root.contains(document.activeElement) && document.activeElement;
      const { e, middle } = made.get(node) || {};
      const kind = (b) => (made.has(b) ? b.classList[0] : JSON.stringify([b.tagName, { ...b.dataset }]));
      const what = node && kind(node);
      return () => {
        const now = e && find(s, e);
        const found = node && (!e || now) ? [...root.querySelectorAll(node.tagName)].filter((b) => kind(b) === what && (!e || made.get(b).e === now)) : [];
        const to = (middle && found.filter((b) => made.get(b).first <= middle).pop()) || found[0];
        if (to) to.focus({ preventScroll: true });
        return !!to;
      };
    };
    /** `same`: these events on this day, drawn anew for how the page looks or what it speaks. */
    const render = (s, way, same) => {
      s.w = wordsOf(s.o.words);
      s.lang = pageLang();
      const { root, body, o, w } = s;
      const look = lookOf(root);
      s.look = JSON.stringify(look);
      s.width = root.clientWidth;
      s.small = (s.width || window.innerWidth) < 640;
      s.touch = s.small || !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
      root.className = `vkd${s.small ? ' vkd-small' : ''}${s.touch ? ' vkd-touch' : ''}${look.rtl ? ' vkd-rtl' : ''}`;
      const ink = look.dark ? '255,255,255' : '0,0,0';
      const vars = { bg: look.bg, color: look.color, on: look.on, line: `var(--vk-calendar-line, rgba(${ink},.14))`, edge: `rgba(${ink},.5)`, soft: `rgba(${ink},.08)`, faint: `rgba(${ink},.035)`, tint: look.dark ? '.34' : '.16', tint2: look.dark ? '.46' : '.26', now: `var(--vk-calendar-now, ${look.dark ? '#ff7468' : '#d3372a'})`, scheme: look.dark ? 'dark' : 'light', way: `${(way || 0) * (look.rtl ? -1 : 1) * 1.5}rem` };
      for (const k of Object.keys(vars)) root.style.setProperty(`--vkd-${k}`, vars[k]);
      const today = dayOf(new Date());
      s.today = +today;
      s.line = null;
      const week = weekOf(s, s.day);
      const span = new Intl.DateTimeFormat(lang(), { calendar: 'gregory', month: s.small || week[0].getMonth() !== week[6].getMonth() ? 'short' : 'long', year: 'numeric' });
      const title = s.view === 'month' ? dated(s.day, { month: 'long', year: 'numeric' }) : s.view === 'day' ? (s.small ? shortDay : longDay)(s.day) : span.formatRange ? span.formatRange(week[0], week[6]) : span.format(week[0]);
      if (s.title.textContent !== title) s.title.textContent = title;
      root.setAttribute('aria-label', o.label ? String(o.label) : w.calendar);
      s.now.textContent = w.today;
      s.turns.forEach((b, i) => b.setAttribute('aria-label', turnName(s, !!i)));
      s.tabs.hidden = s.views.length < 2;
      for (const b of s.tabs.children) { b.textContent = w[b.dataset.view]; b.setAttribute('aria-pressed', b.dataset.view === s.view); }
      // What had the focus gets it back: the event, else the picked day. With `same` whatever it was.
      const had = body.contains(document.activeElement) && document.activeElement;
      const { e } = made.get(had) || {};
      const back = wayBack(s, body);
      body.textContent = '';
      body.classList.remove('vkd-in');
      if (way) { void body.offsetWidth; body.classList.add('vkd-in'); }
      const message = typeof o.message === 'function' ? o.message(w) : o.message;
      if (message) {
        const box = body.appendChild(kit.el('div', 'vkd-list'));
        box.appendChild(kit.el('p', 'vkd-none', message));
        if (o.retry) box.appendChild(button('vkd-btn', w.retry)).addEventListener('click', () => load(s.el));
      } else (s.view === 'month' ? month : time)(s, today);
      if (had && !((same || e) && back())) focus(s, e && find(s, e));
    };
    /** To an event, or to what a selector finds in the body; else to the picked day, or to whatever is there. */
    const focus = (s, what) => {
      const q = (which) => s.body.querySelector(which);
      const node = (what && q(typeof what === 'string' ? what : `[data-i="${what.i}"]`)) || q('.vkd-cell[tabindex="0"]') || q('button') || s.now;
      node.focus({ preventScroll: true });
      return node;
    };
    /** Draw what the app gave, a move still being saved already in its new place, and keep an open card in step with it. */
    const put = (s) => {
      s.events = s.given.map((e) => s.over.get(e.i) || e);
      render(s, 0, s.lang !== pageLang()); // an app can draw anew for the new language before retell() does
      const { box, about } = s;
      if (!box.open) return;
      if (about.day) { dailyAnew(s); return; }
      const now = find(s, about.e);
      if (!now) shut(s, true);
      else if (told(now) !== told(about.e) || about.moves !== !!s.o.onMove) card(s, now);
      else { about.e = now; about.say(); } // and what is typed there stays
    };
    /** The open card's day, drawn again: the focus and the scroll stay. */
    const dailyAnew = (s) => {
      const { box } = s;
      const back = wayBack(s, box);
      const top = box.scrollTop;
      daily(s, s.about.day);
      back(); // else the card itself has it, from open()
      box.scrollTop = top;
    };
    /** The page looks, reads or speaks another way: all of it is drawn and said anew. An open card keeps its fields, and what is typed there. */
    const retell = (s) => {
      render(s, 0, true);
      if (!s.box.open) return;
      if (s.about.day) dailyAnew(s); else s.about.say();
    };
    /** n months, weeks or days on. A month turned with the arrows opens on today, or on its first day. */
    const turn = (s, n, unit, sameDay) => {
      if (unit === 'month') {
        const first = noon(s.day.getFullYear(), s.day.getMonth() + n, 1);
        const now = new Date();
        const same = first.getMonth() === now.getMonth() && first.getFullYear() === now.getFullYear();
        s.day = plus(first, sameDay ? Math.min(s.day.getDate(), noon(first.getFullYear(), first.getMonth() + 1, 0).getDate()) - 1 : same ? now.getDate() - 1 : 0);
      } else s.day = plus(s.day, unit === 'week' ? 7 * n : n);
      render(s, n);
    };
    const show = (s, view, day) => { if (view !== s.view) s.top = null; s.view = view; if (day) s.day = day; render(s); };

    // ── The card over the page: an event's whole title and its Move, or everything on one day ──
    const open = (s, about, label, ...nodes) => {
      const { box } = s;
      const had = box.open && box.contains(document.activeElement);
      s.about = about; // { e, say } or { day }: put() and retell() keep it to that
      box.textContent = '';
      box.setAttribute('aria-label', label);
      box.append(...nodes);
      if (box.open) { if (had) box.focus({ preventScroll: true }); } else if (box.showModal) box.showModal(); else box.setAttribute('open', '');
    };
    /** Close it; `gone` when what it showed is no longer there to see, or to go back to. */
    const shut = (s, gone) => {
      const { box } = s;
      if (gone) { s.about = {}; box.textContent = ''; }
      if (!box.open) return;
      if (box.close) box.close(); else box.removeAttribute('open');
    };
    /** Everything on one day. */
    const daily = (s, day) => {
      const act = kit.el('div', 'vkd-act');
      act.appendChild(button('vkd-btn', s.w.close)).addEventListener('click', () => shut(s));
      open(s, { day }, longDay(day), dayList(s, day, true), act);
    };
    const card = (s, e) => {
      const lines = []; // what sets each text of it, now and again when the page's language changes
      const line = (node, text) => { lines.push(() => { if (node.textContent !== text()) node.textContent = text(); }); return node; };
      const say = () => { for (const set of lines) set(); };
      const title = () => e.title || s.w.untitled;
      const act = kit.el('div', 'vkd-act');
      act.appendChild(line(button('vkd-btn'), () => s.w.close)).addEventListener('click', () => shut(s));
      const name = line(kit.el('div', 'vkd-name'), title);
      name.dir = 'auto';
      lines.push(() => s.box.setAttribute('aria-label', title()));
      const nodes = [name, line(kit.el('div'), () => [whenOf(s.w, e), e.done && s.w.done].filter(Boolean).join(' · '))];
      if (s.o.onMove) {
        const fields = kit.el('div', 'vkd-fields');
        fields.setAttribute('role', 'group');
        lines.push(() => fields.setAttribute('aria-label', s.w.moveTo));
        const err = kit.el('div', 'vkd-err');
        err.setAttribute('role', 'alert');
        lines.push(() => { if (err.textContent && err.textContent !== s.w.pick) err.textContent = s.w.pick; });
        const field = (type, value) => { const input = kit.el('input'); Object.assign(input, { type, value }); fields.appendChild(kit.el('label')).append(line(document.createTextNode(''), () => s.w[type]), input); return input; };
        const date = field('date', keyOf(e.a.day));
        const at = e.allDay ? null : field('time', clock(e.a.min));
        const go = () => {
          const to = moment(date.value);
          if (!to || (at && !/^\d\d:\d\d/.test(at.value))) { err.textContent = s.w.pick; (to ? at : date).focus(); return; }
          const { e: now } = s.about; // as it is by now, not as it was when this opened
          shut(s);
          shift(s, now, to.day, at ? at.value.slice(0, 2) * HOUR + +at.value.slice(3, 5) : now.a.min);
        };
        // Not a <form>: a frame that forbids forms would never say it was sent.
        fields.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); go(); } });
        act.appendChild(line(button('vkd-btn vkd-main'), () => s.w.move)).addEventListener('click', go); // words: no, a class
        nodes.push(line(kit.el('div', 'vkd-to'), () => s.w.moveTo), fields, err);
      }
      say();
      open(s, { e, say, moves: !!s.o.onMove }, title(), ...nodes, act);
    };
    let person = 0; // counts who has been signed in: what the one before asked for is not answered to the next
    /** The minute one end of an all-day event has on another day: a day's first moment, and no other, is the first there too, and none falls into the next day. */
    const within = (p, day) => {
      if (p.at === wall(p.day, 0).getTime()) return 0;
      let min = p.min;
      if (+wall(day, min, secs(p.at)) === +wall(day, 0)) min += 1; // 1:00 where the day begins at 1:00
      while (min >= HOUR && dayOf(wall(day, min)) > day) min -= HOUR;
      return min;
    };
    /** An all-day event on another day: only its days change. */
    const wholeDays = (e, day) => {
      const min = within(e.a, day);
      const to = { start: written(e.raw.start, e.a, day, min, secs(e.a.at)), date: keyOf(day), time: '' };
      if (e.b) {
        const last = plus(day, Math.round((e.b.day - e.a.day) / DAY));
        const until = within(e.b, last);
        const start = wall(day, min, secs(e.a.at));
        // An hour the clock leaves out can put the start past an end on its own day: that end is then the minute after.
        const late = !e.b.plain && wall(last, until, secs(e.b.at)) <= start;
        to.end = late ? written(e.raw.end, e.b, day, minutes(start) + 1) : written(e.raw.end, e.b, last, until, secs(e.b.at));
      }
      return { to, day, min: e.a.min };
    };
    /** Where an event goes on that day and minute, its seconds as they were: `to` is what the app is given, its times written the way the app wrote them. */
    const target = (e, day, min) => {
      if (e.allDay) return wholeDays(e, day);
      if (!e.a.plain) { const at = wall(day, min); day = dayOf(at); min = minutes(at); } // 2:30 on the night the clock skips it is 3:30
      const to = { start: written(e.raw.start, e.a, day, min, secs(e.a.at)), date: keyOf(day), time: clock(min) };
      if (e.b) {
        const days = Math.round((e.b.day - e.a.day) / DAY);
        const until = e.b.min - pushed(e.b);
        const long = days * 24 * HOUR + until - e.a.min; // 9 to 5 stays 9 to 5 over a clock change, and an end it moved on goes back
        const end = min * 60000 + (long > 0 ? long * 60000 + secs(e.b.at) : secs(e.a.at) + e.b.at - e.a.at); // in ms: one can be shorter than a minute
        if (e.b.plain) to.end = written(e.raw.end, e.b, plus(day, days), 0);
        else to.end = written(e.raw.end, e.b, plus(day, Math.floor(end / DAY)), 0, end % DAY);
      }
      return { to, day, min };
    };
    const shift = async (s, e, on, from) => {
      const aim = target(e, on, from);
      const { day, min } = aim;
      if (+day === +e.a.day && min === e.a.min) return;
      const { moves } = s;
      let { to } = aim;
      const as = (x) => Object.assign(read(Object.assign({}, x.raw, to)), { raw: x.raw, i: x.i });
      let { given } = s;
      let moved = as(e);
      s.over.set(e.i, moved);
      Object.assign(s, { day, hour: Math.floor(min / HOUR), top: null });
      put(s);
      focus(s, moved);

      // One at a time: a second move of the same event is asked for when the first has its answer.
      const asker = person;
      const token = kit.token();
      const same = () => asker === person && kit.token() === token;
      const key = e.raw.id === undefined || e.raw.id === null ? e.raw : e.raw.id;
      const first = moves.get(key);
      let answered;
      const mine = new Promise((r) => { answered = r; });
      moves.set(key, mine);
      if (first) await first;
      let failed = null; // why not
      if (same()) {
        const now = s.given === given ? e : find(s, e);
        if (now && now !== e) { given = s.given; to = target(now, day, e.allDay || now.allDay ? now.a.min : min).to; moved = as(now); s.over.set(now.i, moved); put(s); } // the app has drawn since: the event it has now is the one that moves, as long as it is now
        const asked = kit.lang(); // the message of an error is in the language of then
        try { if (!now || (await s.o.onMove(moved.raw, to)) === false) failed = {}; } catch (err) { failed = { why: err && err.status && kit.lang() === asked && err.message }; }
      }
      if (moves.get(key) === mine) moves.delete(key);
      answered();
      if (!same()) return;
      if (s.given === given) { // else the app has drawn since, and that stands
        const was = given[moved.i];
        if (!failed) given[moved.i] = moved;
        if (s.over.get(moved.i) !== moved) return; // moved again by now: that one's answer is said
        s.over.delete(moved.i);
        if (failed && s.day === day) Object.assign(s, { day: was.a.day, hour: Math.floor(was.a.min / HOUR), top: null }); // back to where it still is
        if (failed) put(s);
      }
      const w = wordsOf(s.o.words); // of now: one that is off the page was not drawn for a new language
      kit.say(failed ? failed.why || w.notMoved : fill(w.moved, { when: whenOf(w, moved) }), !!failed);
    };

    // ── Taps, swipes and keys, heard once for the whole calendar ──
    const listen = (s) => {
      const { root, body, box } = s;
      const near = (node, what) => { const b = node.closest(what); return b && root.contains(b) && b !== root ? b : null; }; // the app's own data-day around it is not ours
      const eventAt = (node) => { const b = near(node, '[data-i]'); return b && s.events[b.dataset.i]; };
      root.addEventListener('click', (ev) => {
        const b = near(ev.target, '[data-i],[data-move],[data-more],[data-add],[data-go],[data-view],[data-day]');
        if (!b || (s.quiet && ev.detail)) return;
        const d = b.dataset;
        const { o } = s;
        const day = moment(d.go || d.more || d.day);
        if (d.i !== undefined || d.move !== undefined) {
          const e = s.events[d.i || d.move];
          if (d.i !== undefined && o.onEvent) { shut(s); o.onEvent(e.raw); } else card(s, e);
        } else if (d.more) daily(s, day.day);
        else if (d.add) { shut(s); o.onDay(d.add, ''); } else if (d.view) show(s, d.view);
        else if (d.go) { if (s.view === 'week' && s.small) show(s, 'week', day.day); else if (s.views.includes('day')) show(s, 'day', day.day); } else {
          s.day = day.day;
          if (d.hour !== undefined) s.hour = +d.hour;
          const half = ev.detail && ev.clientY - b.getBoundingClientRect().top > b.offsetHeight / 2 ? 30 : 0;
          render(s);
          focus(s);
          if (s.touch && s.view === 'month') return; // its list is below, with the Add
          if (o.onDay) o.onDay(d.day, d.hour === undefined ? '' : clock(d.hour * HOUR + half));
          else if (s.view === 'month' && s.views.includes('day')) show(s, 'day');
        }
      });
      root.addEventListener('contextmenu', (ev) => { const e = s.o.onMove && eventAt(ev.target); if (e) { ev.preventDefault(); if (!box.open) card(s, e); } });
      root.addEventListener('pointerdown', () => { s.quiet = false; }, true); // a hold or a swipe ends in a click that is not meant as one
      let down = null;
      let hold = 0;
      body.addEventListener('pointerdown', (ev) => {
        clearTimeout(hold);
        down = ev.pointerType === 'mouse' ? null : { x: ev.clientX, y: ev.clientY, at: Date.now(), strip: !!ev.target.closest('.vkd-head') };
        const e = down && s.o.onMove && eventAt(ev.target);
        if (e) hold = setTimeout(() => { down = null; s.quiet = true; const now = find(s, e); if (now && !box.open) card(s, now); }, 500); // iOS has no contextmenu for a long press
      });
      body.addEventListener('pointermove', (ev) => { if (down && Math.hypot(ev.clientX - down.x, ev.clientY - down.y) > 10) clearTimeout(hold); });
      body.addEventListener('pointercancel', () => { clearTimeout(hold); down = null; });
      body.addEventListener('pointerup', (ev) => {
        clearTimeout(hold);
        const x = down ? ev.clientX - down.x : 0;
        if (Math.abs(x) > 48 && Math.abs(x) > 1.5 * Math.abs(ev.clientY - down.y) && Date.now() - down.at < 800) {
          s.quiet = true;
          turn(s, (x < 0) === (getComputedStyle(root).direction === 'rtl') ? -1 : 1, s.view === 'week' && s.small && !down.strip ? 'day' : s.view);
        }
        down = null;
      });
      let outside = false; // pressed and let go on the dark around the card, not a hold that ended there
      box.addEventListener('pointerdown', (ev) => { outside = ev.target === box; });
      box.addEventListener('click', (ev) => { const r = box.getBoundingClientRect(); if (outside && ev.target === box && (ev.clientY < r.top || ev.clientY > r.bottom || ev.clientX < r.left || ev.clientX > r.right)) shut(s); });
      box.addEventListener('close', () => { // back to what it was opened from, unless the app has the focus somewhere by now
        const at = document.activeElement;
        const { e, day } = s.about;
        if (!box.open && (!at || at === document.body || box.contains(at))) focus(s, e || (day && `[data-more="${keyOf(day)}"]`));
      });
      body.addEventListener('keydown', (ev) => {
        if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
        const e = eventAt(ev.target);
        const m = ev.key.toLowerCase() === 'm' || (ev.code === 'KeyM' && /[^\u0000-\u024f]/.test(ev.key)); // the same key on a Russian, Hebrew or Arabic keyboard
        if (e && s.o.onMove && m) { ev.preventDefault(); card(s, e); return; }
        const cell = ev.target.classList.contains('vkd-cell') && ev.target;
        if (!cell) return;
        const timed = s.view !== 'month';
        const side = getComputedStyle(root).direction === 'rtl' ? -1 : 1;
        const at = (s.day.getDay() - weekStart(s.o) + 7) % 7;
        const days = { ArrowLeft: -side, ArrowRight: side, Home: -at, End: 6 - at, ArrowUp: timed ? 0 : -7, ArrowDown: timed ? 0 : 7 }[ev.key];
        if (ev.key === 'Enter' || ev.key === ' ') cell.click();
        else if (ev.key === 'PageUp' || ev.key === 'PageDown') turn(s, (ev.key === 'PageUp' ? -1 : 1) * (ev.shiftKey && !timed ? 12 : 1), s.view, true);
        else if (days !== undefined) {
          s.day = plus(s.day, days);
          if (timed && /Up|Down/.test(ev.key)) s.hour = Math.max(0, Math.min(23, s.hour + (ev.key === 'ArrowUp' ? -1 : 1)));
          render(s);
        } else return;
        ev.preventDefault();
        const next = focus(s);
        if (next && next.scrollIntoView) next.scrollIntoView({ block: 'nearest' });
      });
    };
    /** One watcher for width, one for theme, language and direction, and a clock for the line and for midnight. */
    const each = (fn) => () => { for (const root of document.querySelectorAll('div.vkd')) { const s = states.get(root.parentNode); if (s && s.o) fn(s); } };
    let sizes = null;
    let watching = false;
    const watch = () => {
      if (watching) return;
      watching = true;
      if (window.ResizeObserver) sizes = new window.ResizeObserver(() => window.requestAnimationFrame(each((s) => { if (s.root.clientWidth && s.root.clientWidth !== s.width) render(s); })));
      const again = each((s) => { if (JSON.stringify(lookOf(s.root)) !== s.look) retell(s); });
      const first = pageLang();
      let back = null;
      const changed = () => {
        again();
        if (back || pageLang() === first) return;
        // From now on one that was off the page while the language changed says its lines anew when it is put back, whatever its size.
        back = new window.MutationObserver(each((s) => { if (s.lang !== pageLang()) retell(s); }));
        back.observe(document.documentElement, { childList: true, subtree: true });
      };
      if (window.MutationObserver) for (const node of [document.documentElement, document.body]) new window.MutationObserver(changed).observe(node, { attributes: true, attributeFilter: ['data-theme', 'class', 'style', 'dir', 'lang'] });
      const scheme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
      if (scheme && scheme.addEventListener) scheme.addEventListener('change', again);
      setInterval(each((s) => { if (+dayOf(new Date()) !== s.today) render(s); else tick(s); }), 30000);
    };
    const frame = (el) => {
      const was = states.get(el);
      if (was && was.root.parentNode === el) return was;
      kit.css('vk-calendar-css', CSS);
      watch();
      const root = kit.el('div', 'vkd');
      const old = byId.get(el.id);
      const s = Object.assign({ view: '', day: null, hour: 9, top: null, o: null, moves: new Map() }, old && !old.root.isConnected ? { view: old.view, day: old.day, hour: old.hour, top: old.top, o: old.o, moves: old.moves } : {}, {
        el, root, seq: 0, quiet: false, given: [], over: new Map(), events: [], about: {}, turns: [button(), button()], now: button('vkd-btn'), title: kit.el('div', 'vkd-title'), tabs: kit.el('div', 'vkd-views'), body: kit.el('div', 'vkd-body'), box: kit.el('dialog', 'vkd-box'),
      });
      root.setAttribute('role', 'group');
      s.title.setAttribute('aria-live', 'polite');
      s.box.tabIndex = -1;
      s.tabs.setAttribute('role', 'group');
      s.turns.forEach((b, i) => b.addEventListener('click', () => turn(s, i ? 1 : -1, s.view)));
      s.now.addEventListener('click', () => { s.day = dayOf(new Date()); s.top = null; render(s); });
      const turns = kit.el('div', 'vkd-turn');
      turns.append(...s.turns);
      const bar = kit.el('div', 'vkd-bar');
      bar.append(s.now, turns, s.title, s.tabs);
      root.append(bar, s.body, s.box);
      listen(s);
      el.textContent = '';
      el.appendChild(root);
      states.set(el, s);
      if (el.id) byId.set(el.id, s);
      if (sizes) sizes.observe(root);
      return s;
    };

    const draw = (target, options) => {
      const el = typeof target === 'string' ? document.querySelector(target) : target;
      if (!el || !el.appendChild) return null;
      const s = frame(el);
      const o = options && typeof options === 'object' ? options : {};
      const was = s.o || {};
      s.seq += 1; // what is drawn now beats a read still on its way
      s.o = o;
      const before = String(s.views);
      s.views = ['month', 'week', 'day'].filter((v) => !Array.isArray(o.views) || !o.views.length || o.views.includes(v));
      if (!s.views.length) s.views = ['month'];
      if (String(s.views) !== before) s.tabs.replaceChildren(...s.views.map((v) => button('', '', { view: v }))); // else they stay, and the focus on them
      if (o.view !== was.view || !s.views.includes(s.view)) { s.view = s.views.includes(o.view) ? o.view : s.views[0]; s.top = null; }
      const day = moment(o.date);
      if (!s.day || (o.date !== was.date && day)) s.day = day ? day.day : dayOf(new Date());
      s.given = (Array.isArray(o.events) ? o.events : []).map(read).filter(Boolean); // as the app has them
      s.given.forEach((e, i) => { e.i = i; });
      s.over.clear(); // its number -> where a move not yet answered has put it
      put(s);
      return el;
    };
    /** Open the card that moves the event with this id: for a Move button of the app's own. */
    const move = (target, id) => {
      const s = states.get(typeof target === 'string' ? document.querySelector(target) : target);
      const e = s && s.events.find((x) => x.raw.id === id);
      if (e) card(s, e);
      return !!e;
    };

    // ── data-vk="calendar" with a data-src: read the address, draw what it answers ──
    const SPOT = '[data-vk="calendar"][data-src]';
    const load = async (el) => {
      const d = el.dataset;
      let words;
      try { words = JSON.parse(d.words || '{}'); } catch { words = {}; }
      const base = { view: d.view, date: d.date, label: d.label, words };
      if (!states.has(el)) draw(el, base); // an empty calendar keeps its room while it is read
      const s = frame(el);
      s.seq += 1;
      const mine = s.seq;
      const token = kit.token();
      const late = () => { // drawn or asked again since, or it was asked for someone else
        if (mine === s.seq && kit.token() !== token) load(el);
        return mine !== s.seq;
      };
      try {
        // The session token goes with this call, so the address has to be this app's own.
        if (new URL(d.src, document.baseURI).origin !== window.location.origin) throw new Error('not this app'); // words: no, it is caught below and not shown
        const data = await kit.send('GET', d.src);
        if (late()) return;
        const rows = Array.isArray(data) ? data : (data && data[d.list || 'events']) || [];
        draw(el, Object.assign(base, { events: rows.map((r) => r && Object.assign({}, r, { title: r[d.title || 'title'], start: r[d.start || 'start'], end: r[d.end || 'end'] })) }));
      } catch (err) {
        if (late()) return;
        const signIn = err.status === 401;
        draw(el, Object.assign(base, { message: (w) => (signIn ? w.signIn : w.failed), retry: !signIn }));
      }
    };
    const spots = (root) => { const at = root || document; return [...(at.matches && at.matches(SPOT) ? [at] : []), ...at.querySelectorAll(SPOT)]; };
    const mount = (root) => { for (const el of spots(root)) if (!states.has(el)) load(el); };
    const refresh = (root) => { for (const el of spots(root)) load(el); };

    window.vkCalendar = { draw, move, mount, refresh };

    // Someone else is signed in now: the last person's days go before the new ones are read, and any open card with them.
    let whose = kit.token();
    for (const name of ['vk-session', 'vk-sign-in', 'vk-reset']) document.addEventListener(name, () => {
      if (name !== 'vk-session' || kit.token() !== whose) { // else told again about the same person
        whose = kit.token();
        person += 1;
        each((s) => { s.moves = new Map(); shut(s, true); if (s.el.matches(SPOT)) draw(s.el, Object.assign({}, s.o, { events: [], message: '' })); })();
      }
      refresh();
    });
    kit.ready(() => mount(document));
    kit.done();
  } catch (err) {
    console.error('[vk-features] calendar:', err);
  }
})();
