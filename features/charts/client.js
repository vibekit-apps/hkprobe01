// charts, the page side: the app's own numbers as a line, bars, a ring or a month
// grid. Nothing on the server: the app hands the numbers over.
//
//   vkCharts.draw(el, { kind: 'line', title: 'Weight', points, unit: 'kg' })
//
// el is an element or a selector. Call it again after the data changes: the chart
// is updated in place.
//
//   kind       'line'  a number over time, 1 to 3 series
//              'bars'  amounts by day, week, month or by name
//              'ring'  parts of a whole (6 and "Other"), or one value against a target
//              'month' a small square a day, for habits and streaks
//   points     [{ date: '2026-03-01', value: 72.5 }], or by name [{ label: 'Food', value: 120 }]
//              value null, or no point at all = nothing recorded, which is not 0
//   series     in place of points: [{ name: 'In', points }, { name: 'Out', points }]
//              (line: a line each; bars: stacked; give them the same dates)
//   value      ring only, in place of points: the one number held against target
//   unit       'kg', 'min', '%', or a currency code such as 'EUR'. Money is written
//              with its cents as soon as one amount in the chart has any, else without
//   target     a number: a dashed line, the whole of a one-value ring, or a full square
//   title      leave it out when the page already has a heading there
//   month      '2026-03', the month a grid opens on (else this month)
//   weekStart  0 Sunday .. 6 Saturday (else by the page's language)
//   words      the app's own words in place of ours, which speak the page's language: { empty: 'No runs yet' }.
//              Their names are in wordsOf() below, their holes too: { of: '{value} out of {target}' }
// Points with the same date or name are added up; they are drawn evenly spaced.
//
// Rows into points, in the person's own days, weeks and months:
//
//   vkCharts.byDay(rows, { date: 'createdAt', value: 'minutes', last: 14 })
//   vkCharts.byWeek(rows, ...)   vkCharts.byMonth(rows, ...)
//
//   date   a field name or (row) => ..., holding '2026-03-01', an ISO time,
//          a Date, or a time in milliseconds or in seconds: a number under
//          100,000,000,000 is seconds, so write a day before March 1973 as
//          text (default 'date')
//   value  a field name or (row) => number; leave it out to count rows
//   last   that many days (weeks, months) ending today; else from / to, else all
//   how    'sum' (default), 'average', 'last' or 'max' of the rows in one day
//   empty  for a day with no rows: null (default, a gap) or 0
//
// Example 1, workout minutes a week. This file loads AFTER the app's own script,
// so draw when it is ready and again wherever the app redraws:
//
//   function drawWeeks() {
//     if (!window.vkCharts) return;
//     vkCharts.draw('#weeks', { kind: 'bars', title: 'Minutes a week', unit: 'min',
//       points: vkCharts.byWeek(workouts, { date: 'doneAt', value: 'minutes', last: 8, empty: 0 }) });
//   }
//   document.addEventListener('vk-features-ready', drawWeeks);
//   // and call drawWeeks() at the end of the app's render()
//
// Example 2, a habit's month from a list of the days it was done:
//
//   vkCharts.draw(el, { kind: 'month', title: habit.name,
//     points: habit.days.map((date) => ({ date, value: 1 })) });
//
// With no code, from a JSON address of this app:
//
//   <div data-vk="charts" data-src="/api/spending" data-kind="ring" data-unit="EUR"></div>
//
// The address answers [points], or { points | series, unit, target, title }. Stored
// rows are summed on the page with data-by="day|week|month" data-date="createdAt"
// data-value="amount" data-last="14" data-list="items" (the field holding the rows).
// The signed-in session goes with the call; an app that needs a header of its own
// uses draw(). vkCharts.refresh() reads these again, vkCharts.mount(el) finds new ones.
//
// Colors: set --vk-chart-1 to --vk-chart-4 (and --vk-chart-on, text on color 1) on
// :root to match the app. Without them a chart of one series is drawn in the app's
// --accent when that can be read on the page behind it, and the rest in fixed colors.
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

    const t = kit.words('charts');
    const fill = (text, values) => String(text).replace(/\{(\w+)\}/g, (all, k) => (k in values ? values[k] : all));
    /** A text an app hands over, without the marks that turn text: in a name a person typed, one would reach the rest of its line. Taken out where it comes in, so the picture, its name and its table say the same. */
    // Every block Unicode keeps for writing that runs from the right, the joined Arabic and Hebrew forms too.
    const FROM_RIGHT = /[\u0590-\u08ff\u200f\ufb1d-\ufdff\ufe70-\ufeff\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;
    const unmarked = (text) => String(text).replace(/[\u202a-\u202e\u2066-\u2069]/g, '');
    /** What one chart says, looked up each time it is drawn. The app's own words (`words` in its options) win; the rest are in the page's language. */
    const wordsOf = (words, turned) => {
      const own = Object.fromEntries(Object.entries(words || {}).map(([k, line]) => [k, typeof line === 'string' ? unmarked(line) : line]));
      const mine = (key) => own[key] !== undefined && own[key] !== null;
      // A whole line of the app's own stands by itself too, where the page or the line runs from the right: others can stand beside it.
      const whole = (line) => (turned || FROM_RIGHT.test(line) ? `\u2068${line}\u2069` : line);
      const or = (key, line) => (mine(key) ? String(own[key]) : line);
      return {
        empty: or('empty', t('Nothing to show yet')), none: mine('none') ? whole(String(own.none)) : t('Nothing recorded'),
        value: or('value', t('Value')), when: or('when', t('Date')), name: or('name', t('Name')),
        total: or('total', t('Total')), other: or('other', t('Other')), target: or('target', t('Target')),
        done: mine('done') ? whole(String(own.done)) : t('Done'), notDone: mine('notDone') ? whole(String(own.notDone)) : t('Not done'), chart: or('chart', t('Chart')),
        prev: or('prev', t('Previous month')), next: or('next', t('Next month')),
        failed: own.failed || t('This chart could not be loaded.'), signIn: own.signIn || t('Sign in to see this chart.'), retry: or('retry', t('Try again')),
        // Whole lines, with numbers that are written out already.
        nth: (n) => (mine('value') ? `${own.value} ${n}` : t('Value {n}', { n })),
        totalOf: (amount) => (mine('total') ? whole(`${own.total}: ${amount}`) : t('Total: {amount}', { amount })),
        targetOf: (amount) => (mine('target') ? whole(`${own.target} ${amount}`) : t('Target {amount}', { amount })),
        of: (value, target) => (mine('of') ? whole(fill(own.of, { value, target })) : t('{value} of {target}', { value, target })),
        week: (date) => (mine('week') ? whole(fill(own.week, { date })) : t('Week of {date}', { date })),
        days: (n) => (mine('days') ? whole(fill(own.days, { count: n, n })) : t('Days: {n}', { n })),
        keys: (title) => (mine('keys') ? `${title}. ${whole(own.keys)}` : t('{title}. Use the arrow keys to read the values', { title })),
      };
    };
    const MAX = 1000; // points drawn at most: the newest
    const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
    // A page that names no language is written in English, with the browser's own numbers and dates.
    const named = () => !!document.documentElement.lang.trim();
    const lang = () => (named() ? kit.lang() : navigator.language || 'en');
    const locale = () => (named() ? kit.locale() : lang()); // numbers, money and dates

    // ── Days, weeks and months, as the person's own calendar has them ──
    // Every calendar date is held at noon: a clock change never moves noon to another day. Built from another day, since new Date(99, …) is 1999.
    const noon = (y, m, d) => {
      const day = new Date(2000, 0, 1, 12);
      day.setFullYear(y, m, d);
      return day;
    };
    /** A Date ends in the year 275760. One near that is none here either: the weeks and months around it could not be drawn. */
    const held = (d) => (Math.abs(d.getFullYear()) < 270000 ? d : null);
    const toDate = (v) => {
      if (typeof v === 'string') {
        // A bare day is that day here. new Date() would read it as UTC, a day early in the Americas. A year before 0 or after 9999 has a
        // sign and six digits.
        const day = /^\s*(\d{4}|[+-]\d{6})-(\d\d?)(?:-(\d\d?))?\s*$/.exec(v);
        if (day) return held(noon(+day[1], day[2] - 1, +(day[3] || 1)));
        v = v.trim().replace(' ', 'T');
        if (!v) return null;
      } else if (typeof v === 'number') {
        if (Math.abs(v) < 1e11) v *= 1000; // seconds
      } else if (Object.prototype.toString.call(v) !== '[object Date]') return null;
      return held(new Date(v));
    };
    const two = (n) => String(n).padStart(2, '0');
    const yearKey = (y) => (y < 0 || y > 9999 ? (y < 0 ? '-' : '+') + String(Math.abs(y)).padStart(6, '0') : String(y).padStart(4, '0'));
    const dayKey = (d) => `${yearKey(d.getFullYear())}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
    const weekStart = (o) => {
      if (Number.isInteger(o.weekStart)) return ((o.weekStart % 7) + 7) % 7;
      try {
        const page = new Intl.Locale(locale());
        const info = page.getWeekInfo ? page.getWeekInfo() : page.weekInfo;
        if (info) return info.firstDay % 7;
        const region = page.maximize().region; // a browser with no week data of its own
        if (/^(AG|AS|BD|BR|BS|BT|BW|BZ|CA|CO|DM|DO|ET|GT|GU|HK|HN|ID|IL|IN|JM|JP|KE|KH|KR|LA|MH|MM|MO|MT|MX|MZ|NI|NP|PA|PE|PH|PK|PR|PT|PY|SA|SG|SV|TH|TT|TW|UM|US|VE|VI|WS|YE|ZA|ZW)$/.test(region)) return 0;
        return /^(AF|BH|DJ|DZ|EG|IQ|IR|JO|KW|LY|OM|QA|SD|SY)$/.test(region) ? 6 : 1;
      } catch { return 1; }
    };
    const START = {
      day: (d) => noon(d.getFullYear(), d.getMonth(), d.getDate()),
      week: (d, first) => noon(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() - first + 7) % 7)),
      month: (d) => noon(d.getFullYear(), d.getMonth(), 1),
    };
    const move = (by, d, n) => (by === 'month' ? noon(d.getFullYear(), d.getMonth() + n, 1) : noon(d.getFullYear(), d.getMonth(), d.getDate() + (by === 'week' ? 7 * n : n)));
    const bucket = (by) => (items, options) => {
      const o = options || {};
      const first = weekStart(o);
      const at = (v) => { const d = toDate(v); return d && START[by](d, first); };
      const getter = (f, name) => (typeof f === 'function' ? f : (row) => row[f || name]);
      const dateOf = getter(o.date, 'date');
      const valueOf = o.value ? getter(o.value) : () => 1;
      const cells = new Map();
      for (const row of Array.isArray(items) ? items : []) {
        if (!row) continue;
        const when = toDate(dateOf(row));
        const value = num(valueOf(row));
        if (!when || value === null) continue;
        const key = START[by](when, first).getTime();
        const cell = cells.get(key) || { n: 0, sum: 0, max: value, at: -Infinity, last: 0 };
        cell.n += 1;
        cell.sum += value;
        cell.max = Math.max(cell.max, value);
        if (when.getTime() >= cell.at) { cell.at = when.getTime(); cell.last = value; }
        cells.set(key, cell);
      }
      if (!cells.size) return [];
      const times = [...cells.keys()];
      const last = Math.min(Math.floor(num(o.last) || 0), MAX);
      const to = at(o.to) || (last > 0 ? START[by](new Date(), first) : new Date(times.reduce((a, b) => Math.max(a, b))));
      let from = last > 0 ? move(by, to, 1 - last) : at(o.from) || new Date(times.reduce((a, b) => Math.min(a, b)));
      const oldest = move(by, to, 1 - MAX);
      if (from < oldest) from = oldest;
      const out = [];
      for (let d = from; d <= to; d = move(by, d, 1)) {
        // A week can begin before the years that a chart reads: then it is told by the first of its days that is read.
        const told = held(d) || (by === 'week' && held(move('day', d, 6)) && noon(d.getFullYear() + 1, 0, 1));
        if (!told) continue;
        const c = cells.get(d.getTime());
        const value = !c ? num(o.empty) : o.how === 'average' ? c.sum / c.n : o.how === 'last' ? c.last : o.how === 'max' ? c.max : c.sum;
        out.push({ date: dayKey(told), value, by });
      }
      return out;
    };
    const BY = { day: bucket('day'), week: bucket('week'), month: bucket('month') };

    // ── Words for numbers and dates ──
    const formats = (unit, whole) => {
      let money = /^[A-Z]{3}$/.test(unit);
      try { money = money && Intl.supportedValuesOf('currency').includes(unit); } catch { /* an older browser takes the code */ }
      const full = new Intl.NumberFormat(locale(), money ? { style: 'currency', currency: unit, ...(whole ? { minimumFractionDigits: 0, maximumFractionDigits: 0 } : {}) } : { maximumFractionDigits: 2 });
      // Where the sign of a percentage stands is the language's: 72.5%, 72,5 %, %72,5.
      let share = null;
      try { share = unit === '%' && new Intl.NumberFormat(locale(), { style: 'unit', unit: 'percent', maximumFractionDigits: 2 }); } catch { /* an older browser: after the number */ }
      const value = (v) => (share ? share.format(v) : money || !unit ? full.format(v) : `${full.format(v)}${unit === '%' ? '' : ' '}${unit}`);
      const tick = (v) => new Intl.NumberFormat(locale(), Math.abs(v) >= 10000 ? { notation: 'compact' } : { maximumFractionDigits: 2 }).format(v);
      // A total for the middle of a ring: written out, or short when that is too long to fit.
      const brief = (v) => {
        if (value(v).length <= 11) return value(v);
        return money ? new Intl.NumberFormat(locale(), { style: 'currency', currency: unit, notation: 'compact', minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(v) : tick(v);
      };
      // The numbers up the side, with every digit that tells one from the next, and all written one way: short
      // (10K) only where the language has a short form for each of them. German has one from a million.
      const axis = (ticks) => {
        const digits = Math.max(...ticks.map((v) => v.toExponential().split('e')[0].replace(/\D/g, '').length));
        const most = Math.max(...ticks.map(Math.abs));
        const as = (notation) => new Intl.NumberFormat(locale(), { notation, maximumSignificantDigits: digits });
        const short = as('compact');
        const fits = digits <= 4 && most >= 10000 && ticks.every((v) => !v || short.formatToParts(v).some((p) => p.type === 'compact'));
        const n = most >= 1e15 || most < 1e-6 ? as('scientific') : fits ? short : as('standard'); // 2E-9, not a row of zeros
        return ticks.map((v) => (v ? n : as('standard')).format(v));
      };
      // Close to a whole is not the whole, and a little is not nothing.
      const percent = (f) => {
        const write = (v, places) => new Intl.NumberFormat(locale(), { style: 'percent', maximumFractionDigits: places }).format(v);
        if (f > 0 && f < 0.0005) return `<${write(0.001, 1)}`;
        return f > 0.99 && f < 1 ? write(Math.min(f, 0.999), 1) : write(f, f < 0.1 ? 1 : 0);
      };
      return { value, tick, brief, axis, percent };
    };
    // Our days, weeks and months are Gregorian, so their names are too: a browser may have the Persian, Islamic or Buddhist calendar.
    const dated = (d, options) => new Intl.DateTimeFormat(locale(), { ...options, calendar: 'gregory' }).format(d);
    const plain = (n) => new Intl.NumberFormat(locale(), { useGrouping: false }).format(n);
    const shortName = (row, years) => (!row.date ? row.name : dated(row.date, row.by === 'month' ? { month: 'short', year: years ? '2-digit' : undefined } : { month: 'short', day: 'numeric' }));
    const longName = (row, w) => {
      if (!row.date) return row.name;
      if (row.by === 'month') return dated(row.date, { month: 'long', year: 'numeric' });
      const year = row.date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric';
      if (row.by === 'week') return w.week(dated(row.date, { month: 'short', day: 'numeric', year }));
      return dated(row.date, { weekday: 'short', month: 'short', day: 'numeric', year });
    };
    /** What was passed in as rows of up to three values each, oldest first when they have dates. */
    const model = (o, w) => {
      const one = num(o.value) === null ? o.points : [{ label: w.value, value: o.value }];
      const series = (Array.isArray(o.series) && o.series.length ? o.series : [{ points: one }]).slice(0, 3);
      const rows = new Map();
      series.forEach((s, i) => {
        (s && Array.isArray(s.points) ? s.points.slice(-MAX) : []).forEach((p, j) => {
          if (!p || typeof p !== 'object') return;
          const date = toDate(p.date);
          const bare = p.label === undefined || p.label === null;
          const name = date ? '' : bare ? plain(j + 1) : unmarked(p.label);
          const key = date ? `d${date.getTime()}` : `n${bare ? j + 1 : p.label}`;
          let row = rows.get(key);
          if (!row) rows.set(key, (row = { key, date, name, by: p.by || (/^(\d{4}|[+-]\d{6})-\d\d?$/.test(p.date) ? 'month' : 'day'), values: series.map(() => null) }));
          const v = num(p.value);
          if (v !== null) row.values[i] = (row.values[i] || 0) + v;
        });
      });
      const list = [...rows.values()];
      if (list.every((r) => r.date)) list.sort((a, b) => a.date - b.date);
      return { rows: list, names: series.map((s, i) => unmarked((s && s.name) || (series.length > 1 ? w.nth(plain(i + 1)) : w.value))) };
    };
    const sumOf = (row) => (row.values.every((v) => v === null) ? null : row.values.reduce((a, v) => a + (v || 0), 0));
    const pair = (name, value) => t('{name}: {value}', { name, value });
    /** "Mar 3: 12 kg", or with several series "Mar 3: In 12, Out 9". */
    const sentence = (c, row) => {
      const said = (v) => (v === null ? c.w.none : c.alone(c.f.value(v)));
      const value = c.names.length < 2 ? said(row.values[0]) : c.names.map((n, i) => `${c.alone(n)} ${said(row.values[i])}`).join(', ');
      return pair(row.date ? longName(row, c.w) : c.alone(row.name), value);
    };
    const tableOf = (c, rows) => ({
      head: [rows[0] && rows[0].date ? c.w.when : c.w.name, ...c.names],
      body: rows.map((r) => [longName(r, c.w), ...r.values.map((v) => (v === null ? c.w.none : c.f.value(v)))]),
    });

    // ── Drawing. Fill and stroke are inline, so an app's own `svg {}` rules do not change a chart. ──
    const NS = 'http://www.w3.org/2000/svg';
    const S = (parent, tag, attrs, style) => {
      const node = document.createElementNS(NS, tag);
      for (const k of Object.keys(attrs || {})) node.setAttribute(k, attrs[k]);
      for (const k of Object.keys(style || {})) node.style.setProperty(k, style[k]);
      return parent.appendChild(node);
    };
    const canvas = (parent, w, h, style) => S(parent, 'svg', { viewBox: `0 0 ${w} ${h}`, 'aria-hidden': 'true', focusable: 'false' }, Object.assign({
      display: 'block', width: '100%', height: `${h}px`, overflow: 'visible', direction: 'ltr', fill: 'none', stroke: 'none', 'stroke-width': '1', 'stroke-linecap': 'butt', 'stroke-linejoin': 'miter',
    }, style));
    const text = (parent, value, x, y, anchor, style) => {
      const t = S(parent, 'text', { x, y }, Object.assign({ fill: 'currentColor', stroke: 'none', 'font-size': '11px', 'text-anchor': anchor || 'middle', 'unicode-bidi': 'plaintext' }, style));
      t.textContent = value;
      return t;
    };
    const widthOf = (t) => (t.getComputedTextLength && t.getComputedTextLength()) || t.textContent.length * 6.5;
    const color = (i) => `var(--vkc-${(i % 4) + 1})`;
    // Never colour alone: a second series is striped or long-dashed, a third dotted.
    let patterns = 0;
    const paint = (svg, i, texture) => {
      if (!texture) return color(i);
      patterns += 1;
      const id = `vkc-p${patterns}`;
      const p = S(svg, 'pattern', { id, width: 6, height: 6, patternUnits: 'userSpaceOnUse', patternTransform: texture === 1 ? 'rotate(45)' : 'rotate(0)' });
      S(p, 'rect', { width: 6, height: 6 }, { fill: color(i), stroke: 'none' });
      const cut = { fill: 'var(--vkc-bg)', stroke: 'none' };
      if (texture === 1) S(p, 'rect', { width: 2, height: 6 }, cut); else S(p, 'circle', { cx: 3, cy: 3, r: 1.6 }, cut);
      return `url(#${id})`;
    };
    const DASH = ['none', '7 4', '2 4'];
    const marker = (parent, i, x, y, r) => {
      const style = { fill: color(i), stroke: 'var(--vkc-bg)', 'stroke-width': '1.5' };
      if (i === 0) return S(parent, 'circle', { cx: x, cy: y, r }, style);
      const d = i === 1 ? `M${x - r} ${y - r}h${2 * r}v${2 * r}h${-2 * r}z` : `M${x} ${y - 1.4 * r}l${1.4 * r} ${1.4 * r}l${-1.4 * r} ${1.4 * r}l${-1.4 * r} ${-1.4 * r}z`;
      return S(parent, 'path', { d }, style);
    };
    /** A bar with its far end rounded and square where it starts. */
    const bar = (x, y, w, h, r, up) => (up
      ? `M${x} ${y + h}v${r - h}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}v${h - r}z`
      : `M${x} ${y}v${h - r}q0 ${r} ${r} ${r}h${w - 2 * r}q${r} 0 ${r} ${-r}v${r - h}z`);
    const swatch = (i, kind, texture) => {
      const holder = kit.el('span', 'vkc-swatch');
      const svg = canvas(holder, 20, 12, { width: '20px' });
      if (kind === 'line') {
        S(svg, 'line', { x1: 0, x2: 20, y1: 6, y2: 6 }, { stroke: color(i), 'stroke-width': '2', 'stroke-dasharray': DASH[i] });
        marker(svg, i, 10, 6, 3.5);
      } else S(svg, 'rect', { x: 4, width: 12, height: 12, rx: 3 }, { fill: i < 0 ? 'currentColor' : paint(svg, i, texture), opacity: i < 0 ? '.45' : '1' });
      return holder;
    };
    const seriesKey = (c, kind) => (c.names.length < 2 ? [] : c.names.map((n, i) => [swatch(i, kind, i), kit.el('span', '', c.alone(n))]));
    const xy = (svg, e) => { const box = svg.getBoundingClientRect(); return [e.clientX - box.left, e.clientY - box.top]; };
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

    // Each kind draws into c.plot and answers { items: [{ key, text }], rest, hit(event), show(index or null), table, legend }.

    // ── A line or bars over time ──
    const overTime = (c) => {
      const { rows, names, target, rtl, width: W } = c;
      const bars = c.kind === 'bars';
      const n = rows.length;
      const H = W > 480 ? 220 : 180;
      const svg = canvas(c.plot, W, H);
      let lo = Infinity;
      let hi = -Infinity;
      const reach = (v) => { lo = Math.min(lo, v); hi = Math.max(hi, v); };
      for (const r of rows) {
        if (bars) for (const sign of [1, -1]) reach(r.values.reduce((a, v) => (v * sign > 0 ? a + v : a), 0));
        else for (const v of r.values) if (v !== null) reach(v);
      }
      if (target !== null) reach(target);
      if (!bars && lo >= 0 && lo <= hi * 0.4) lo = 0;
      if (lo === hi) { if (lo > 0) lo = 0; else if (hi < 0) hi = 0; else hi = 1; }
      const rough = (hi - lo) / 3;
      const mag = 10 ** Math.floor(Math.log10(rough));
      let step = mag * ([1, 2, 2.5, 5].find((m) => rough <= m * mag * 1.0001) || 10);
      if (rows.every((r) => r.values.every((v) => v === null || Number.isInteger(v)))) step = Math.max(1, Math.ceil(step));
      lo = Math.floor(lo / step) * step;
      hi = Math.ceil(hi / step) * step;
      const digits = clamp(Math.ceil(Math.log10(Math.max(-lo, hi) / step)) + 2, 12, 17); // enough to tell 10,000,000,000.01 from the next
      const ticks = [...new Set(Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => +(lo + i * step).toPrecision(digits)))]; // once each, where a step is less than a number can hold
      const marks = c.f.axis(ticks).map((t) => text(svg, t, 0, 0, rtl ? 'start' : 'end', { opacity: '.7' }));
      const left = Math.max(...marks.map(widthOf)) + 8;
      // Date labels are measured first, so the newest has room to sit under its own point.
      const years = rows[0].date.getFullYear() !== rows[n - 1].date.getFullYear();
      const labels = rows.map((r) => shortName(r, years));
      const probe = text(svg, labels.reduce((a, b) => (b.length > a.length ? b : a)), 0, 0);
      const wide = widthOf(probe);
      probe.remove();
      const right = Math.max(6, Math.ceil(wide / 2 - (bars ? (W - left) / n / 2 : 0)));
      const top = 14;
      const plotW = Math.max(1, W - left - right);
      const plotH = H - top - 22;
      const slot = plotW / (bars || n < 2 ? n : n - 1);
      const across = (i) => left + (bars ? (i + 0.5) * slot : n < 2 ? plotW / 2 : i * slot);
      const mirror = (x) => (rtl ? W - x : x);
      const X = (i) => mirror(across(i));
      const Y = (v) => top + plotH - ((v - lo) / (hi - lo)) * plotH;
      const rule = (v, style) => S(svg, 'line', { x1: mirror(left), x2: mirror(W - right), y1: Y(v), y2: Y(v) }, Object.assign({ stroke: 'currentColor' }, style));
      ticks.forEach((t, i) => {
        marks[i].setAttribute('x', mirror(left - 6));
        marks[i].setAttribute('y', Y(t) + 4);
        rule(t, { opacity: t === 0 ? '.45' : '.14' });
      });
      // From the newest back, as many as fit; one that would touch another is left out.
      const every = Math.max(1, Math.ceil((wide + 10) / slot));
      let edge = Infinity;
      for (let i = n - 1; i >= 0; i -= every) {
        const t = text(svg, labels[i], 0, H - 4, 'middle', { opacity: '.7' });
        const w = widthOf(t);
        const x = clamp(across(i), w / 2, W - w / 2);
        if (x + w / 2 + 6 > edge) t.remove(); else { edge = x - w / 2; t.setAttribute('x', mirror(x)); }
      }
      const groups = [];
      const ink = []; // what the target's name must not sit on: [x, y, x, y, half its thickness]
      if (bars) {
        const bw = clamp(slot - (slot > 4 ? 2 : 0), 1, 24);
        const paints = names.map((_, s) => paint(svg, s, s));
        rows.forEach((r, i) => {
          const g = S(svg, 'g');
          groups.push(g);
          let up = 0;
          let down = 0;
          r.values.forEach((v, s) => {
            if (!v) return;
            const from = v > 0 ? up : down;
            if (v > 0) up += v; else down += v;
            let y = Math.min(Y(from), Y(from + v));
            let h = Math.abs(Y(from + v) - Y(from));
            if (from && h > 3) { h -= 2; if (v < 0) y += 2; } // the gap between stacked parts
            const end = !r.values.slice(s + 1).some((u) => u * v > 0);
            S(g, 'path', { d: bar(X(i) - bw / 2, y, bw, h, end ? Math.min(4, bw / 2, h) : 0, v > 0) }, { fill: paints[s] });
          });
          if (up || down) ink.push([across(i), Y(up), across(i), Y(down), bw / 2]);
        });
      } else {
        names.forEach((_, s) => {
          let d = '';
          let open = false;
          rows.forEach((r, i) => {
            const v = r.values[s];
            if (v !== null) {
              d += `${open ? 'L' : 'M'}${X(i)} ${Y(v)}`;
              const from = open ? i - 1 : i;
              ink.push([across(from), Y(rows[from].values[s]), across(i), Y(v), 5]);
            }
            open = v !== null;
          });
          if (d) S(svg, 'path', { d, class: 'vkc-run' }, { stroke: color(s), 'stroke-width': '2', 'stroke-dasharray': DASH[s], 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
          rows.forEach((r, i) => {
            const v = r.values[s];
            const alone = !(rows[i - 1] && rows[i - 1].values[s] !== null) && !(rows[i + 1] && rows[i + 1].values[s] !== null);
            if (v !== null && (alone || n <= 31)) marker(svg, s, X(i), Y(v), 4);
          });
        });
      }
      if (target !== null) {
        rule(target, { 'stroke-width': '1.5', 'stroke-dasharray': '6 4', opacity: '.75' });
        // Its name goes where nothing is drawn: from the newest end back, over the line and then under it.
        const name = text(svg, c.w.targetOf(c.alone(c.f.value(target))), 0, 0, 'middle', { stroke: 'var(--vkc-bg)', 'stroke-width': '4px', 'stroke-linejoin': 'round', 'paint-order': 'stroke' });
        const half = widthOf(name) / 2;
        const y = Y(target);
        const last = W - right - half;
        const first = Math.min(last, left + half);
        const crossed = (x, base) => ink.filter(([xa, ya, xb, yb, thick]) => {
          const a = Math.max(xa, x - half - thick);
          const b = Math.min(xb, x + half + thick);
          if (a > b) return false;
          const ys = xb > xa ? [a, b].map((at) => ya + ((yb - ya) * (at - xa)) / (xb - xa)) : [ya, yb];
          const near = Math.min(thick, 5);
          return Math.max(...ys) + near > base - 10 && Math.min(...ys) - near < base + 3;
        }).length;
        let best = null;
        for (let k = 0; k <= 12 && !(best && !best.hits); k += 1) {
          const x = last - ((last - first) * k) / 12;
          for (const base of y + 16 <= top + plotH ? [y - 4, y + 13] : [y - 4]) {
            const hits = crossed(x, base);
            if (!best || hits < best.hits) best = { x, base, hits };
          }
        }
        name.setAttribute('x', mirror(best.x));
        name.setAttribute('y', best.base);
      }
      const over = S(svg, 'g');
      let newest = n - 1;
      while (newest > 0 && sumOf(rows[newest]) === null) newest -= 1;
      return {
        items: rows.map((r) => ({ key: r.key, text: sentence(c, r) })),
        rest: sentence(c, rows[newest]),
        start: newest,
        hit: (e) => { const x = mirror(xy(svg, e)[0]) - left; return clamp(bars ? Math.floor(x / slot) : Math.round(x / slot), 0, n - 1); },
        show: (i) => {
          over.textContent = '';
          groups.forEach((g, j) => { g.style.opacity = i === null || j === i ? '1' : '.4'; });
          if (bars || i === null) return;
          S(over, 'line', { x1: X(i), x2: X(i), y1: top, y2: top + plotH }, { stroke: 'currentColor', opacity: '.5' });
          rows[i].values.forEach((v, s) => { if (v !== null) marker(over, s, X(i), Y(v), 5.5); });
        },
        table: tableOf(c, rows),
        legend: seriesKey(c, c.kind),
      };
    };

    // ── Bars by name: a row each, so a long name has room at any width ──
    const byName = (c) => {
      const { rows, target, rtl, width: W } = c;
      const size = (r) => r.values.reduce((a, v) => a + Math.abs(v || 0), 0);
      const top = Math.max(Math.abs(target || 0), ...rows.map(size)) || 1;
      const nodes = rows.map((r) => {
        const item = c.plot.appendChild(kit.el('div', 'vkc-row'));
        const line = item.appendChild(kit.el('div', 'vkc-line'));
        const total = sumOf(r);
        line.append(kit.el('span', '', c.alone(r.name)), kit.el('span', 'vkc-num', total === null ? c.w.none : c.alone(c.f.value(total))));
        const svg = canvas(item, W, 10);
        let used = 0;
        r.values.forEach((v, s) => {
          if (!v) return;
          const long = (Math.abs(v) / top) * W;
          const drawn = Math.max(2, long - (s < r.values.length - 1 ? 2 : 0));
          S(svg, 'rect', { x: rtl ? W - used - drawn : used, width: drawn, height: 10, rx: 3 }, { fill: paint(svg, s, s) });
          used += long;
        });
        if (target !== null) {
          const x = clamp((Math.abs(target) / top) * W, 1, W - 1);
          S(svg, 'line', { x1: rtl ? W - x : x, x2: rtl ? W - x : x, y1: -2, y2: 12 }, { stroke: 'currentColor', 'stroke-width': '2' });
        }
        return item;
      });
      const all = rows.reduce((a, r) => a + (sumOf(r) || 0), 0);
      return {
        items: rows.map((r) => ({ key: r.key, text: sentence(c, r) })),
        rest: c.w.totalOf(c.alone(c.f.value(all))) + (target === null ? '' : ` · ${c.w.targetOf(c.alone(c.f.value(target)))}`),
        start: 0,
        hit: (e) => { const i = nodes.indexOf(e.target.closest ? e.target.closest('.vkc-row') : null); return i < 0 ? null : i; },
        show: (i) => nodes.forEach((node, j) => node.classList.toggle('vkc-on', j === i)),
        table: tableOf(c, rows),
        legend: seriesKey(c, 'bars'),
      };
    };

    // ── A ring: parts of a whole, or one value against a target ──
    const ring = (c) => {
      const { target, width: W, w, f, alone } = c;
      const size = Math.min(200, W);
      const mid = size / 2;
      const r = mid - 16;
      const round = 2 * Math.PI * r;
      const svg = canvas(c.plot, size, size, { width: `${size}px`, margin: '0 auto' });
      const arc = (from, long, stroke, opacity) => S(svg, 'circle', { cx: mid, cy: mid, r, transform: `rotate(-90 ${mid} ${mid})` }, {
        stroke, 'stroke-width': '28', 'stroke-dasharray': `${Math.max(0, long)} ${round}`, 'stroke-dashoffset': String(-from), opacity,
      });
      const big = text(svg, '', mid, mid + 7, 'middle', { 'font-size': '22px', 'font-weight': '700' });
      const small = text(svg, '', mid, mid + 24, 'middle', { opacity: '.7' });
      // As big as it can be and stand clear of the ring. Too small to read, it is left out: the line below the chart has it.
      const middle = (words, name = '') => {
        big.textContent = words;
        big.style.fontSize = '22px';
        const fits = Math.min(22, Math.floor((22 * (2 * r - 40)) / widthOf(big)));
        if (fits >= 9) big.style.fontSize = `${fits}px`; else big.textContent = '';
        small.textContent = fits >= 9 ? name : '';
        if (widthOf(small) > 2 * Math.sqrt(Math.max(0, (r - 14) ** 2 - 27 ** 2))) small.textContent = ''; // the ring closes in under the number
      };
      const rows = c.rows.map((row) => ({ key: row.key, name: longName(row, w), value: sumOf(row) || 0 }));
      if (target > 0 && rows.length === 1) {
        const value = rows[0].value;
        arc(0, round, 'currentColor', '.15');
        arc(0, clamp(value / target, 0, 1) * round, color(0), '1');
        middle(f.percent(value / target));
        const line = w.of(alone(f.value(value)), alone(f.value(target)));
        return { items: [{ key: rows[0].key, text: line }], rest: line, start: 0, hit: () => null, show: () => {}, table: { head: [w.value, w.target], body: [[f.value(value), f.value(target)]] }, legend: [] };
      }
      // A part keeps its colour by its place in the list, not by how big it is today.
      let parts = rows.length > 6 ? null : rows.map((p, i) => Object.assign(p, { slot: i })).filter((p) => p.value > 0);
      if (!parts) {
        const some = rows.filter((p) => p.value > 0);
        const kept = [...some].sort((a, b) => b.value - a.value).slice(0, 6);
        parts = some.filter((p) => kept.includes(p)).map((p, i) => Object.assign(p, { slot: i }));
        const rest = some.reduce((a, p) => (kept.includes(p) ? a : a + p.value), 0);
        if (rest > 0) parts.push({ key: 'other', name: w.other, value: rest, slot: -1 });
      }
      const total = parts.reduce((a, p) => a + p.value, 0);
      let from = 0;
      const arcs = parts.map((p) => {
        const long = (p.value / total) * round;
        const node = arc(from, parts.length > 1 ? long - 2 : long, p.slot < 0 ? 'currentColor' : paint(svg, p.slot, p.slot > 3 ? 1 : 0), p.slot < 0 ? '.45' : '1');
        from += long;
        return { node, to: from / round, opacity: node.style.opacity };
      });
      const centre = f.brief(total);
      return {
        items: parts.map((p) => ({ key: p.key, text: pair(alone(p.name), `${alone(f.value(p.value))} (${alone(f.percent(p.value / total))})`) })),
        rest: w.totalOf(alone(f.value(total))),
        start: 0,
        hit: (e) => {
          const [x, y] = xy(svg, e);
          const far = Math.hypot(x - mid, y - mid);
          if (far < r - 26 || far > r + 26) return null;
          const turn = (Math.atan2(x - mid, mid - y) / (2 * Math.PI) + 1) % 1;
          return arcs.findIndex((a) => turn <= a.to);
        },
        show: (i) => {
          arcs.forEach((a, j) => { a.node.style.opacity = i === null || j === i ? a.opacity : '.25'; });
          if (i === null) middle(centre, w.total); else middle(f.percent(parts[i].value / total));
        },
        table: { head: [w.name, w.value, '%'], body: parts.map((p) => [p.name, f.value(p.value), f.percent(p.value / total)]) },
        legend: parts.map((p) => [swatch(p.slot, 'box', p.slot > 3 ? 1 : 0), kit.el('span', 'vkc-grow', alone(p.name)), kit.el('span', 'vkc-num', `${alone(f.value(p.value))} · ${alone(f.percent(p.value / total))}`)]),
      };
    };

    // ── A month, a square a day ──
    const monthGrid = (c) => {
      const { target, rtl, width: W, w, f, alone, state } = c;
      const days = new Map();
      for (const r of c.rows) if (r.date && sumOf(r) !== null) days.set(dayKey(r.date), (days.get(dayKey(r.date)) || 0) + sumOf(r));
      if (!days.size) return null;
      const today = START.day(new Date());
      const shown = START.month(state.month || toDate(c.o.month) || today);
      const months = [...days.keys()].map((k) => START.month(toDate(k)));
      const oldest = months.reduce((a, b) => (b < a ? b : a));
      const newest = months.reduce((a, b) => (b > a ? b : a), START.month(today));
      const turn = (n) => { state.month = move('month', shown, n); render(state); };
      const head = c.plot.appendChild(kit.el('div', 'vkc-months'));
      const arrow = (n, sign, label, can) => {
        const b = head.appendChild(kit.el('button', 'vkc-arrow', sign));
        b.type = 'button';
        b.setAttribute('aria-label', label);
        b.disabled = !can;
        b.addEventListener('click', () => { b.focus(); turn(n); }); // Safari does not focus a button that is clicked
      };
      arrow(-1, '‹', w.prev, shown > oldest);
      head.appendChild(kit.el('span', '', dated(shown, { month: 'long', year: 'numeric' })));
      arrow(1, '›', w.next, shown < newest);
      const cell = Math.min(46, Math.floor(W / 7));
      const length = noon(shown.getFullYear(), shown.getMonth() + 1, 0).getDate();
      const lead = (shown.getDay() - weekStart(c.o) + 7) % 7;
      const H = 18 + Math.ceil((lead + length) / 7) * cell;
      const svg = canvas(c.plot, cell * 7, H, { width: `${cell * 7}px`, margin: '0 auto' });
      const col = (i) => (rtl ? 6 - ((lead + i) % 7) : (lead + i) % 7);
      const corner = (i) => [col(i) * cell, 18 + Math.floor((lead + i) / 7) * cell];
      for (let i = 0; i < 7; i += 1) {
        const x = (rtl ? 6 - i : i) * cell + cell / 2;
        text(svg, dated(move('day', shown, i - lead), { weekday: 'narrow' }), x, 11, 'middle', { opacity: '.7' });
      }
      const values = [...days.values()];
      const yesNo = !c.o.unit && !(target > 1) && values.every((v) => v === 0 || v === 1);
      const most = Math.max(0, ...values);
      const need = target > 0 ? target : most * 0.67;
      const say = (v) => (v === null ? w.none : yesNo ? (v ? w.done : w.notDone) : alone(f.value(v)));
      const list = Array.from({ length }, (_, i) => {
        const date = move('day', shown, i);
        const value = days.has(dayKey(date)) ? days.get(dayKey(date)) : null; // null: nothing was recorded, which is not 0
        const later = date > today && value === null;
        const [x, y] = corner(i);
        const full = value > 0 && value >= need;
        const some = value > 0 && !full;
        S(svg, 'rect', { x: x + 2, y: y + 2, width: cell - 4, height: cell - 4, rx: 8, 'data-day': dayKey(date), 'data-level': full ? 'full' : some ? 'some' : value === null ? 'none' : 'zero' }, {
          fill: value > 0 ? color(0) : 'none', 'fill-opacity': some ? '.3' : '1',
          stroke: some ? color(0) : value > 0 || later ? 'none' : 'currentColor', 'stroke-opacity': some ? '1' : value === null ? '.28' : '.75', 'stroke-width': some ? '2' : '1',
        });
        if (dayKey(date) === dayKey(today)) S(svg, 'rect', { x: x + 0.5, y: y + 0.5, width: cell - 1, height: cell - 1, rx: 9 }, { stroke: 'currentColor', 'stroke-width': '2' });
        text(svg, plain(i + 1), x + cell / 2, y + cell / 2 + 4, 'middle', { fill: full ? 'var(--vkc-ink)' : 'currentColor', opacity: later ? '.4' : '1', 'font-size': '12px' });
        return { key: dayKey(date), date, value, text: later ? longName({ date, by: 'day' }, w) : pair(longName({ date, by: 'day' }, w), say(value)), later };
      });
      const over = S(svg, 'g');
      return {
        items: list,
        rest: w.days(f.tick(list.filter((d) => d.value > 0).length)),
        start: list.reduce((last, d, i) => (d.later ? last : i), 0),
        columns: true,
        turn,
        hit: (e) => {
          const [x, y] = xy(svg, e);
          const across = Math.floor(x / cell);
          const i = Math.floor((y - 18) / cell) * 7 + (rtl ? 6 - across : across) - lead;
          return across >= 0 && across < 7 && y >= 18 && i >= 0 && i < length ? i : null;
        },
        show: (i) => {
          over.textContent = '';
          if (i === null) return;
          const [x, y] = corner(i);
          S(over, 'rect', { x, y, width: cell, height: cell, rx: 10 }, { stroke: 'currentColor', 'stroke-width': '2', 'stroke-dasharray': '3 2' });
        },
        table: { head: [w.when, w.value], body: list.filter((d) => !d.later).map((d) => [longName({ date: d.date, by: 'day' }, w), say(d.value)]) },
        legend: [],
      };
    };

    // ── The box around a chart: title, the value being read, the picture, a table for a screen reader ──
    const CSS = '.vkc{--vkc-1:var(--vk-chart-1,#2468c4);--vkc-2:var(--vk-chart-2,#c8561a);--vkc-3:var(--vk-chart-3,#008768);--vkc-4:var(--vk-chart-4,#8a55c8);--vkc-ink:var(--vk-chart-on,#fff);position:relative;display:block;box-sizing:border-box;inline-size:100%;min-inline-size:0;font:inherit;color:inherit;text-align:start}'
      + '.vkc.vkc-dark{--vkc-1:var(--vk-chart-1,#4a94ee);--vkc-2:var(--vk-chart-2,#e06a2c);--vkc-3:var(--vk-chart-3,#12a17c);--vkc-4:var(--vk-chart-4,#a97fe0);--vkc-ink:var(--vk-chart-on,#0b0b0b)}'
      + '.vkc [hidden]{display:none!important}.vkc .vkc-title{margin:0;padding:0;font:inherit;font-weight:700;color:inherit}.vkc .vkc-read{margin:0 0 .5rem;padding:0;min-block-size:1.5em;font:inherit;font-size:.875rem;color:inherit;font-variant-numeric:tabular-nums}'
      + '.vkc .vkc-plot{position:relative;touch-action:pan-y;-webkit-tap-highlight-color:transparent;-webkit-user-select:none;user-select:none}.vkc .vkc-plot:focus{outline:none}.vkc .vkc-plot:focus-visible{outline:2px solid currentColor;outline-offset:3px;border-radius:4px}'
      + '.vkc .vkc-row{padding:.25rem;border-radius:.5rem}.vkc .vkc-row.vkc-on{box-shadow:inset 0 0 0 1px currentColor}.vkc .vkc-line{display:flex;justify-content:space-between;align-items:baseline;gap:.75rem;margin-block-end:.25rem;font-size:.875rem;overflow-wrap:anywhere}.vkc .vkc-num{flex:none;font-variant-numeric:tabular-nums}'
      + '.vkc .vkc-key{list-style:none;display:flex;flex-wrap:wrap;gap:.25rem 1rem;margin:.5rem 0 0;padding:0;font-size:.875rem}.vkc .vkc-key.vkc-parts{flex-direction:column}.vkc .vkc-key li{display:flex;align-items:center;gap:.5rem;width:auto;max-width:none;margin:0;padding:0;border:0;background:none;box-shadow:none;aspect-ratio:auto;overflow-wrap:anywhere}.vkc .vkc-grow{flex:1;min-inline-size:0}.vkc .vkc-swatch{flex:none;inline-size:20px}'
      + '.vkc .vkc-months{display:flex;align-items:center;justify-content:space-between;gap:.5rem;font-weight:600;text-align:center}.vkc .vkc-arrow{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;inline-size:2.75rem;block-size:2.75rem;border-radius:50%;font-size:1.5rem;cursor:pointer}.vkc .vkc-arrow:disabled{opacity:.25;cursor:default}.vkc .vkc-arrow:focus-visible{outline:2px solid currentColor}'
      + '.vkc .vkc-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.5rem;box-sizing:border-box;min-block-size:8rem;padding:1rem;border:1px dashed;border-radius:.75rem;text-align:center;font-size:.875rem}.vkc .vkc-retry{all:unset;box-sizing:border-box;min-block-size:2.75rem;padding:0 1.25rem;border:1px solid;border-radius:999px;font-weight:600;cursor:pointer}.vkc .vkc-retry:focus-visible{outline:2px solid currentColor;outline-offset:2px}'
      + '.vkc .vkc-sr{position:absolute!important;inline-size:1px;block-size:1px;margin:-1px;padding:0;border:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}';
    const KINDS = { line: overTime, bars: overTime, bar: overTime, ring, donut: ring, pie: ring, month: monthGrid };
    const states = new WeakMap(); // element -> its chart

    const darkText = (node) => {
      const ink = getComputedStyle(node).color || '';
      const n = (ink.match(/[\d.]+/g) || []).map(Number);
      if (/^rgb/.test(ink) && n.length > 2) return n[0] * 299 + n[1] * 587 + n[2] * 114 > 140000; // light text: a dark page
      if (/^okl/.test(ink) && n.length) return n[0] > (n[0] > 1 ? 60 : 0.6);
      return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    };
    const behind = (node, dark) => {
      for (let at = node; at && at.nodeType === 1; at = at.parentElement) {
        const bg = getComputedStyle(at).backgroundColor;
        if (bg && bg !== 'transparent' && !/[,/] ?0\)$/.test(bg)) return bg;
      }
      return dark ? 'rgb(21, 21, 21)' : 'rgb(255, 255, 255)';
    };
    /** The [red, green, blue] of a color written another way (oklch(), color(), lab()): one dot of it is painted and read. Null when it is see-through or no color. */
    let dot = null;
    const painted = (css) => {
      try {
        dot = dot || Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
        dot.clearRect(0, 0, 1, 1);
        dot.fillStyle = 'rgba(0, 0, 0, 0)'; // what stays when the next line is not a color this canvas knows
        dot.fillStyle = css;
        dot.fillRect(0, 0, 1, 1);
        const [red, green, blue, solid] = dot.getImageData(0, 0, 1, 1).data;
        return solid === 255 ? [red, green, blue] : null;
      } catch { return null; }
    };
    /** How bright a computed color is, 0 to 1, or null for a see-through one and for what is no color. */
    const light = (css) => {
      const m = /^rgba?\((\d+), (\d+), (\d+)(?:, 1)?\)$/.exec(css || '');
      const parts = m ? m.slice(1) : /^(?!rgb)[a-z]+\(/.test(css || '') ? painted(css) : null;
      if (!parts) return null;
      const [red, green, blue] = parts.map((n) => { const v = n / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
      return red * 0.2126 + green * 0.7152 + blue * 0.0722;
    };
    const apart = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    /** The app's own --accent, when it is a plain color that stands out from the page behind (3 to 1), else ''. */
    const accentOn = (root, bg) => {
      const probe = kit.el('i');
      probe.style.cssText = 'position:absolute;color:transparent';
      const inner = probe.appendChild(kit.el('i'));
      inner.style.color = 'var(--accent, transparent)'; // a value that is no color falls back to the see-through parent
      root.appendChild(probe);
      const css = getComputedStyle(inner).color;
      probe.remove();
      const [a, b] = [light(css), light(bg)];
      return a !== null && b !== null && apart(a, b) >= 3 ? css : '';
    };
    /** Everything about the page a drawing depends on, apart from its width. */
    const lookOf = (root) => {
      const dark = darkText(root);
      const bg = behind(root, dark);
      return { dark, bg, accent: accentOn(root, bg), rtl: getComputedStyle(root).direction === 'rtl', lang: document.documentElement.lang };
    };
    let turns = 0; // times the page changed its language, direction or theme
    /** Draws anew the charts on the page that were last looked at before such a change, also one that was away meanwhile. */
    const fresh = () => {
      for (const root of document.querySelectorAll('div.vkc')) {
        const s = states.get(root.parentNode);
        if (!s || !s.o || s.turn === turns) continue;
        s.turn = turns;
        if (JSON.stringify(lookOf(root)) !== s.look) render(s);
      }
    };

    const select = (s, i, spoken) => {
      const v = s.view;
      if (!v) return;
      s.sel = i !== null && i >= 0 && v.items[i] ? i : null;
      const line = s.sel === null ? v.rest : v.items[s.sel].text;
      s.read.textContent = line;
      if (spoken) s.live.textContent = line;
      v.show(s.sel);
    };
    const keydown = (s, e) => {
      const v = s.view;
      if (!v || e.target !== s.plot || e.altKey || e.ctrlKey || e.metaKey) return;
      const side = s.rtl ? -1 : 1;
      const up = v.columns ? 7 : 1;
      const by = { ArrowLeft: -side, ArrowRight: side, ArrowUp: -up, ArrowDown: up, Home: -Infinity, End: Infinity }[e.key];
      if (v.turn && (e.key === 'PageUp' || e.key === 'PageDown')) v.turn(e.key === 'PageUp' ? -1 : 1);
      else if (e.key === 'Escape') select(s, null, true);
      else if (by !== undefined) select(s, s.sel === null && Number.isFinite(by) ? v.start : clamp((s.sel || 0) + by, 0, v.items.length - 1), true);
      else return;
      e.preventDefault();
    };

    /** Draws a chart anew. Somebody who stood in it with the keyboard stays: on the same button, else on the drawing. */
    const render = (s) => {
      const at = document.activeElement;
      const inside = s.plot.contains(at);
      const buttons = () => [...s.plot.querySelectorAll('button')].filter((b) => b.className === at.className);
      const place = buttons().indexOf(at);
      paintChart(s);
      if (!inside) return;
      if (!s.view) s.plot.tabIndex = -1; // nothing to read with the keys yet, but a place to stand
      const button = buttons()[place];
      (button && !button.disabled ? button : s.plot).focus({ preventScroll: true });
    };
    const paintChart = (s) => {
      const o = s.o;
      const look = lookOf(s.root);
      const turned = look.rtl || FROM_RIGHT.test(t('Total'));
      const w = wordsOf(o.words, turned);
      const title = o.title ? unmarked(o.title) : '';
      s.title.hidden = !title;
      s.root.setAttribute('aria-label', title || w.chart);
      s.root.classList.toggle('vkc-dark', look.dark);
      s.root.style.setProperty('--vkc-bg', look.bg);
      s.look = JSON.stringify(look);
      s.turn = turns;
      // A name or an amount stands by itself in a line that runs the other way: "Food" and "12 kg" in Hebrew, a Hebrew name in English.
      const alone = (part) => (turned || FROM_RIGHT.test(part) ? `\u2068${unmarked(part)}\u2069` : unmarked(part));
      s.title.textContent = title && alone(title);
      s.rtl = look.rtl;
      s.width = s.root.clientWidth;
      const was = s.view && s.sel !== null ? s.view.items[s.sel].key : null;
      s.plot.textContent = '';
      s.key.textContent = '';
      s.table.textContent = '';
      s.live.textContent = '';
      const kind = o.kind === 'bar' ? 'bars' : KINDS[o.kind] ? o.kind : 'line';
      const m = model(o, w);
      const rows = m.rows.filter((r) => sumOf(r) !== null);
      let draw = KINDS[kind];
      if (kind === 'line' || kind === 'bars') {
        if (!m.rows.every((r) => r.date)) draw = byName;
      }
      const own = m.names.length < 2 && (draw !== ring || m.rows.length === 1) ? look.accent : '';
      s.root.style.setProperty('--vkc-1', own && `var(--vk-chart-1, ${own})`);
      s.root.style.setProperty('--vkc-ink', own && `var(--vk-chart-on, ${apart(light(own), 1) >= apart(light(own), 0) ? '#fff' : '#0b0b0b'})`);
      const whole = [num(o.target), ...m.rows.flatMap((r) => r.values)].every((v) => v === null || Number.isInteger(v));
      const c = { o, w, state: s, plot: s.plot, kind, names: m.names, rtl: look.rtl, width: s.width || 320, target: num(o.target), alone, f: formats(o.unit ? unmarked(o.unit) : '', whole) };
      c.rows = draw === monthGrid ? rows : m.rows;
      const progress = c.target > 0 && m.rows.length === 1;
      const message = typeof o.message === 'function' ? o.message(w) : o.message; // ours is looked up anew: the page's language can change
      const some = message === undefined && rows.length && (draw !== ring || progress || rows.some((r) => sumOf(r) > 0));
      s.view = some ? draw(c) : null;
      const v = s.view;
      s.read.hidden = !v;
      s.key.hidden = !v || !v.legend.length;
      if (!v) {
        s.sel = null;
        s.read.textContent = '';
        s.plot.removeAttribute('tabindex');
        s.plot.removeAttribute('aria-label');
        const box = s.plot.appendChild(kit.el('div', 'vkc-empty'));
        box.appendChild(kit.el('span', '', message === undefined ? w.empty : message));
        if (o.retry) {
          const again = box.appendChild(kit.el('button', 'vkc-retry', w.retry));
          again.type = 'button';
          again.addEventListener('click', () => { again.focus(); s.o = null; load(s.el); });
        }
        return;
      }
      s.plot.tabIndex = 0;
      s.plot.setAttribute('aria-label', w.keys(alone(title || w.chart)));
      s.key.className = draw === ring ? 'vkc-key vkc-parts' : 'vkc-key';
      for (const entry of v.legend) s.key.appendChild(kit.el('li')).append(...entry);
      const table = s.table.appendChild(kit.el('table'));
      table.appendChild(kit.el('caption', '', title || w.chart));
      const headRow = table.appendChild(kit.el('thead')).appendChild(kit.el('tr'));
      for (const name of v.table.head) headRow.appendChild(kit.el('th', '', name)).scope = 'col';
      const body = table.appendChild(kit.el('tbody'));
      for (const cells of v.table.body) {
        const row = body.appendChild(kit.el('tr'));
        cells.forEach((x, i) => { const cell = row.appendChild(kit.el(i ? 'td' : 'th', '', x)); if (!i) cell.scope = 'row'; });
      }
      const kept = was === null ? -1 : v.items.findIndex((item) => item.key === was);
      select(s, kept < 0 ? null : kept);
    };

    // One watcher for width, one for a change of theme, language or direction.
    let sizes = null;
    let watching = false;
    const watch = () => {
      if (watching) return;
      watching = true;
      if (window.ResizeObserver) {
        sizes = new window.ResizeObserver((entries) => {
          for (const { target } of entries) {
            const s = states.get(target.parentNode);
            if (s && s.o && target.clientWidth && target.clientWidth !== s.width) window.requestAnimationFrame(() => s.o && render(s));
          }
        });
      }
      const again = () => { turns += 1; fresh(); };
      if (window.MutationObserver) {
        const seen = new window.MutationObserver(again);
        for (const node of [document.documentElement, document.body]) if (node) seen.observe(node, { attributes: true, attributeFilter: ['data-theme', 'class', 'style', 'dir', 'lang'] });
      }
      const scheme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
      if (scheme && scheme.addEventListener) scheme.addEventListener('change', again);
    };

    const frame = (el) => {
      let s = states.get(el);
      if (s && s.root.parentNode === el) return s;
      kit.css('vk-charts-css', CSS);
      watch();
      const root = kit.el('div', 'vkc');
      root.setAttribute('role', 'figure');
      s = {
        el, root, o: null, view: null, sel: null, month: null, seq: 0, width: 0,
        title: kit.el('p', 'vkc-title'), read: kit.el('p', 'vkc-read'), plot: kit.el('div', 'vkc-plot'), key: kit.el('ul', 'vkc-key'), table: kit.el('div', 'vkc-sr'), live: kit.el('div', 'vkc-sr'),
      };
      s.plot.setAttribute('role', 'group');
      s.live.setAttribute('aria-live', 'polite');
      root.append(s.title, s.read, s.plot, s.key, s.table, s.live);
      el.textContent = '';
      el.appendChild(root);
      states.set(el, s);
      const point = (e) => {
        if (!s.view || (e.target.closest && e.target.closest('button'))) return;
        const i = s.view.hit(e);
        if (i !== s.sel) select(s, i);
      };
      s.plot.addEventListener('pointermove', point);
      s.plot.addEventListener('pointerdown', point);
      s.plot.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' && document.activeElement !== s.plot) select(s, null); });
      s.plot.addEventListener('keydown', (e) => keydown(s, e));
      s.plot.addEventListener('focus', () => {
        let keyboard = true;
        try { keyboard = s.plot.matches(':focus-visible'); } catch { /* an older browser */ }
        if (s.view && s.sel === null && keyboard) select(s, s.view.start, true);
      });
      s.plot.addEventListener('blur', () => select(s, null));
      if (sizes) sizes.observe(root);
      return s;
    };

    const draw = (target, options) => {
      const el = typeof target === 'string' ? document.querySelector(target) : target;
      if (!el || !el.appendChild) return null;
      const s = frame(el);
      s.seq += 1; // what is drawn now beats a read still on its way
      const next = options && typeof options === 'object' ? options : {};
      if (s.o && next.month !== s.o.month) s.month = null; // else the month the person turned to stays
      s.o = next;
      render(s);
      return el;
    };

    // ── data-vk="charts" with a data-src: read the address, draw what it answers ──
    const SPOT = '[data-vk="charts"][data-src]';
    let resets = 0; // sessions ended so far: one that ended while a chart was away still clears it
    const reader = () => `${resets} ${kit.token() || ''}`; // who a chart's numbers are read for
    const load = async (el) => {
      const d = el.dataset;
      let words;
      try { words = JSON.parse(d.words || '{}'); } catch { words = {}; }
      const base = { kind: d.kind, title: d.title, unit: d.unit, target: d.target, month: d.month, words };
      const s = frame(el);
      s.seq += 1;
      const mine = s.seq;
      s.for = reader();
      if (!s.o) { s.o = Object.assign({ message: '' }, base); render(s); } // its room is kept while it is read
      try {
        // The session token goes with this call, so the address has to be this app's own.
        if (new URL(d.src, document.baseURI).origin !== window.location.origin) throw new Error('not this app'); // words: no, it is caught below and not shown. Whatever a <base> says
        const data = await kit.send('GET', d.src);
        if (mine !== s.seq || states.get(el) !== s) return; // a newer read, or the spot was cleared and drawn anew
        const answer = Array.isArray(data) ? { points: data } : Object.assign({}, data);
        // Weeks are counted as the page's language begins them now, and stay so until the address is read again.
        if (BY[d.by]) answer.points = BY[d.by](Array.isArray(data) ? data : answer[d.list || 'items'] || answer.points, { date: d.date, value: d.value, last: d.last, how: d.how, empty: d.empty });
        draw(el, Object.assign(base, answer));
      } catch (err) {
        if (mine !== s.seq || states.get(el) !== s) return;
        const signIn = err.status === 401;
        s.o = Object.assign(base, { message: (w) => (signIn ? w.signIn : w.failed), retry: !signIn });
        render(s);
      }
    };
    const spots = (root) => {
      const at = root || document;
      return [...(at.matches && at.matches(SPOT) ? [at] : []), ...at.querySelectorAll(SPOT)];
    };
    // A new spot is read; so is one the app cleared, and one that left the page and returns after someone else
    // came, its old numbers gone first.
    const mount = (root) => {
      for (const el of spots(root)) {
        const s = states.get(el);
        if (s && s.root.parentNode === el && (!s.for || s.for === reader())) continue;
        if (s) s.o = null;
        load(el);
      }
    };
    const refresh = (root) => { for (const el of spots(root)) load(el); };

    window.vkCharts = { draw, mount, refresh, byDay: BY.day, byWeek: BY.week, byMonth: BY.month };

    // Someone else is signed in now: the last person's numbers go before the new ones are read.
    for (const name of ['vk-session', 'vk-sign-in', 'vk-reset']) {
      document.addEventListener(name, () => {
        if (name === 'vk-reset') resets += 1;
        for (const el of spots(document)) {
          const s = states.get(el);
          if (s) s.o = null;
          load(el);
        }
      });
    }
    kit.ready(() => {
      mount(document);
      // A spot the app draws later is filled too, and a chart that comes back is looked at.
      new MutationObserver(() => { mount(document); fresh(); }).observe(document.body, { childList: true, subtree: true });
    });
    kit.done();
  } catch (err) {
    console.error('[vk-features] charts:', err);
  }
})();
