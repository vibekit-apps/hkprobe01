// goals, the page side: each goal as a ring with its number, the days (or weeks) in a row,
// the best run and the last seven days. Saved for each person (server side: ./server.js).
//
// In the page, with no code at all:
//
//   <div data-vk="goals"></div>          the person's goals, and "Add a goal"
//
//   data-quick="10,50"   the one-tap amounts (else 1 and 5)
//   data-words='{"add":"Nouveau but"}'   your words, by the names in WORDS below
//
// From the app's own code:
//
//   vkGoals.add(id, amount, opId)   add to a goal (a minus takes off). Resolves to the goal.
//                                   opId is the action's own id: the same one twice counts once.
//                                   For a tick that can be unticked and ticked again, leave it out
//                                   and add 1, then -1.
//   vkGoals.undo(id)                take back the latest addition (or minus) in the number shown
//   vkGoals.list()                  Promise of the goals: { id, title, value, target, met, run, best, ... }
//   vkGoals.mount(el, { quick, words })
//   document.addEventListener('vk-goals', (e) => e.detail.goals)   after each change
//
// Two examples. Goals the app starts everybody with go in ./setup.js, each with an id:
//
//   { id: 'workouts', title: 'Workouts', unit: 'workouts', target: 3, per: 'week' }
//   saveWorkout(w).then(() => vkGoals.add('workouts', 1, `workout-${w.id}`));
//
//   { id: 'savings', title: 'Trip fund', unit: 'EUR', target: 900, per: 'once', by: '2027-06-01' }
//   vkGoals.add('savings', amount, `deposit-${deposit.id}`);      // deleted? add(id, -amount, ...)
//
// Looks come from the page: --accent, --on-accent, --card, --raise, --border, --mute, --radius.
// An app with other names for its colors sets these in its stylesheet: :root { --accent: #1f4d3a }
// A tap shows at once; with no connection it waits on this device and is sent later, counted once.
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

    const WORDS = {
      add: 'Add a goal', newTitle: 'New goal', editTitle: 'Edit goal', edit: 'Edit {title}',
      name: 'Goal', target: 'Target', unit: 'Unit', unitHint: 'glasses, km', per: 'How often',
      day: 'Each day', week: 'Each week', once: 'Once, by a date', days: 'On these days', by: 'By',
      save: 'Save', cancel: 'Cancel', remove: 'Remove goal', sure: 'Tap again to remove',
      of: '{value} of {target} {unit}', thisWeek: 'this week', total: 'in all', last7: 'Last 7 days',
      day1: '1 day in a row', days_: '{n} days in a row', week1: '1 week in a row', weeks_: '{n} weeks in a row',
      dayFirst: 'Start today', dayAgain: 'Start again today', weekFirst: 'Start this week', weekAgain: 'Start again this week',
      best: 'Best {n}', left1: '1 day left', left: '{n} days left', due: 'Due today', late: 'Was due {date}', done: 'Done',
      reached: '{title}: target reached', met: 'reached', off: 'day off', amount: 'Amount', log: 'Add', undo: 'Undo {n}',
      empty: 'No goals yet', emptyHint: 'Set a target and watch your progress here.', full: 'You have {n} goals, the most this app keeps.',
      needName: 'Give the goal a name.', needTarget: 'Enter a target above 0.', needDays: 'Choose at least one day.', needDate: 'Choose the date.',
      changed: 'This goal changed somewhere else. Save again to use what is here.', gone: 'That goal was removed. Save again to add it as new.',
      waiting: 'Not saved yet. It will be sent when you are connected.', retry: 'Try again',
      signIn: 'Sign in to save this.', many: '{n} taps are waiting to be sent. Connect before adding more.',
      noStore: 'This view cannot keep anything on this device, so goals made here last only for this visit. Open the app on its own, or sign in.',
    };
    const words = Object.assign({}, WORDS);
    const say = (key, vars) => String(words[key]).replace(/\{(\w+)\}/g, (all, k) => (vars && k in vars ? vars[k] : all));
    const lang = () => document.documentElement.lang || undefined;
    const format = (make, value) => { try { return make(lang()).format(value); } catch { return make('en-US').format(value); } };
    const num = (n) => format((l) => new Intl.NumberFormat(l, { maximumFractionDigits: 2 }), n);
    const percent = (n) => format((l) => new Intl.NumberFormat(l, { style: 'percent' }), n);
    const dateText = (key, options) => format((l) => new Intl.DateTimeFormat(l, Object.assign({ timeZone: 'UTC' }, options)), new Date(`${key}T12:00:00Z`));
    const localDay = (ms) => { const d = new Date(ms === undefined ? Date.now() : ms); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };

    // ---- what this device keeps: its key, the last list, taps not yet sent, words not yet saved ----
    const memory = new Map(); // the keys the browser did not take at the last save (a full store)
    let blocked = false;      // nothing can be kept: no reading, or no device key
    const read = (key) => {
      if (memory.has(key)) return memory.get(key);
      let text = null;
      try { text = localStorage.getItem(key); } catch { blocked = true; return null; }
      try { return JSON.parse(text); } catch { return null; }
    };
    const keep = (key, value) => {
      try {
        if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(value));
        memory.delete(key);
      } catch { memory.set(key, value); }
    };
    const newKey = () => {
      const bytes = new Uint8Array(16);
      if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
      else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    };
    const device = () => { // the same key favorites uses
      try {
        let key = localStorage.getItem('vk-device') || '';
        if (!/^[A-Za-z0-9_-]{16,64}$/.test(key)) { key = window.vkDevice || newKey(); localStorage.setItem('vk-device', key); }
        return window.vkDevice = key; // one for the whole page: storage that closes, fills or has room again changes nobody's key
      } catch { blocked = true; return window.vkDevice || (window.vkDevice = newKey()); }
    };
    const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } };
    const call = (method, path, body) => kit.send(method, `/api/goals/${path}`, body, { 'X-VK-Device': device(), 'X-VK-Zone': zone() });
    // A short mark of who is here, to tell one person's cache and taps from another's.
    const who = () => { const t = kit.token() || ''; let h = 0; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return t ? `s${h}` : 'device'; };

    let data = null;   // the last list from the server
    let shown = '';    // whose it is
    let problem = '';
    let asks = 0;
    let applied = 0;
    const spots = new Map(); // element -> what was built in it

    const QUEUE_MAX = 500; // taps waiting on this device: one more is refused, an old one is never dropped
    const cents = (n) => Math.round(n * 100) / 100;
    // replay: begin (client.js and server.js hold these lines alike; a test compares them)
    const byTap = (a, b) => a[3] - b[3] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
    /**
     * Each day's total: what `days` and `past` already hold, then `adds` [id, amount, day, time] in the
     * order tapped. A minus takes from the latest days of its own day, week or goal, and stops at nothing.
     */
    const replay = (days, past, adds, period, once) => {
      for (const [, amount, day] of [...adds].sort(byTap)) {
        if (amount > 0) { days[day] = cents((days[day] || 0) + amount); continue; }
        let left = -amount;
        for (const key of Object.keys(days).sort().reverse()) {
          if (period(key) !== period(day)) continue;
          const take = Math.min(left, days[key]);
          days[key] = cents(days[key] - take);
          left = cents(left - take);
        }
        if (once) past = cents(Math.max(0, past - left));
      }
      return { days, past };
    };
    // replay: end
    const queue = () => read('vk-goals-queue') || [];
    // One action: the same list, the same kind (add or undo), the same goal and id.
    const same = (q, item) => (q.me || q.as) === (item.me || item.as) && !q.body.undo === !item.body.undo && q.body.id === item.body.id && q.op === item.op;
    const unqueue = (item) => keep('vk-goals-queue', queue().filter((q) => !same(q, item)));
    const listOf = (q) => q.me || (q.as === 'device' ? 'd' : 'a'); // the list a tap was made for: a member's or the device's
    const waiting = () => queue().filter((q) => (q.me ? data && q.me === data.me : q.as === who() && (!data || data.me.startsWith(listOf(q)))));

    /** A goal as it will be once the taps waiting here have arrived. */
    const view = (g) => {
      // The day, week or whole goal a date counts in.
      const period = (key) => (g.per === 'once' ? 0 : g.per === 'week' ? Math.floor((Date.parse(`${key}T00:00:00Z`) / 864e5 + 4 - data.weekStart) / 7) : key);
      const today = localDay();
      const open = (key) => period(key) === period(today);
      const mine = waiting().filter((q) => q.body.id === g.id);
      const undone = new Set(mine.map((q) => q.body.undo));
      // What the server keeps and the taps waiting here, replayed as the server will.
      const had = new Set(g.tally.adds.map((a) => a[0]));
      const adds = g.tally.adds
        .concat(mine.filter((q) => !q.body.undo && !had.has(q.op)).map((q) => [q.op, q.body.amount, q.body.day, q.body.at]))
        .filter((a) => !undone.has(a[0])).sort(byTap);
      const { days, past } = replay(Object.assign({}, g.tally.days), g.tally.past, adds, period, g.per === 'once');
      const value = cents(Object.keys(days).reduce((sum, day) => (open(day) ? sum + days[day] : sum), g.per === 'once' ? past : 0));
      const chart = g.week.slice();
      while (chart.length && chart[6].day < today) {
        const next = new Date(Date.parse(`${chart[6].day}T12:00:00Z`) + 864e5);
        const key = next.toISOString().slice(0, 10);
        const { day, target } = chart[6];
        chart.shift();
        chart.push({ day: key, amount: 0, met: false, off: g.days.length > 0 && !g.days.includes(next.getUTCDay()), target: period(key) === period(day) ? target : g.target });
      }
      const week = chart.map((d) => {
        const amount = days[d.day] || 0;
        return amount === d.amount ? d : Object.assign({}, d, { amount, met: g.per === 'day' && amount >= d.target });
      });
      // What Undo takes back: the latest made of those counted in the number shown.
      const latest = adds.filter((a) => open(a[2])).pop();
      // What today or this week is judged by. `target` is what the goal is set to now, which a device already in
      // the next day may have changed from that day on.
      const aim = (week.find((d) => d.day === today) || g).target;
      return Object.assign({}, g, { value, week, aim, met: value >= aim, last: latest ? { op: latest[0], amount: latest[1] } : null });
    };
    const goals = () => (data ? data.goals.map(view) : []);

    // ---- loading and sending ----
    const adopt = (list, as) => {
      if (as !== who()) return;
      data = list;
      shown = as;
      problem = '';
      if (list.me) {
        keep('vk-goals-who', Object.assign({}, read('vk-goals-who'), { [as]: list.me }));
        keep(`vk-goals:${list.me}`, list);
      }
      draw();
    };
    const load = async () => {
      const as = who();
      if (as !== shown) { // someone else now: their last list, or nothing, never the previous person's
        const me = (read('vk-goals-who') || {})[as];
        data = me ? read(`vk-goals:${me}`) : null;
        shown = as;
        problem = '';
        closeBox();
        draw();
      }
      const n = ++asks;
      try {
        const list = await call('GET', 'list');
        if (n > applied) { applied = n; adopt(list, as); }
      } catch (err) {
        if (as !== who()) return;
        problem = err.message;
        draw();
      }
      if (as === who()) send();
    };
    let sending = null;
    let again = 0;
    const send = () => sending || (sending = (async () => {
      for (;;) {
        const as = who();
        const item = as === shown && waiting()[0];
        if (!item) return;
        try {
          const list = await call('POST', 'add', Object.assign({ list: listOf(item) }, item.body));
          unqueue(item);
          applied = ++asks;
          adopt(list, as);
          if (list.reached) celebrate(item.body.id);
        } catch (err) {
          if (as !== who()) return;
          if (err.status === 401) { load(); return; } // that member is not signed in now: it waits
          if (err.status >= 400 && err.status < 500 && err.status !== 429) { // refused: trying again cannot help
            unqueue(item);
            if (!item.quiet || err.status === 410) kit.say(err.message, true); // 410: its date cannot be counted
            load();
          } else {
            problem = err.message;
            draw();
            clearTimeout(again);
            again = setTimeout(send, 15000);
            return;
          }
        }
      }
    })().finally(() => { sending = null; }));
    /** Keep a tap on the device, show it, send it. */
    const tap = (id, body, quiet) => {
      const op = body.undo ? `u.${body.undo}` : body.op || newKey();
      const list = queue();
      const at = Date.now(); // its date, time and clock are those of the tap, however late it is sent
      const item = { op, quiet, me: data ? data.me : '', as: who(), body: Object.assign({}, body, { id, op, day: localDay(at), at, offset: -new Date(at).getTimezoneOffset() }) };
      if (!list.some((q) => same(q, item))) {
        if (list.length >= QUEUE_MAX) { kit.say(say('many', { n: num(QUEUE_MAX) }), true); return null; }
        keep('vk-goals-queue', list.concat(item));
      }
      draw();
      return send();
    };
    const celebrate = (id) => {
      const g = data && data.goals.find((x) => x.id === id);
      if (!g) return;
      kit.say(say('reached', { title: g.title }));
      for (const spot of spots.values()) {
        const card = spot.cards.get(id);
        if (!card) continue;
        card.li.classList.add('vkg-glow');
        setTimeout(() => card.li.classList.remove('vkg-glow'), 1200);
      }
    };

    // ---- the cards ----
    const svg = (tag, attrs) => {
      const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const k of Object.keys(attrs)) node.setAttribute(k, attrs[k]);
      return node;
    };
    const button = (cls, text, onClick) => {
      const b = kit.el('button', cls, text);
      b.type = 'button';
      if (onClick) b.addEventListener('click', onClick);
      return b;
    };
    const current = (id) => goals().find((g) => g.id === id);
    const makeCard = (id, quick) => {
      const li = kit.el('li', 'vkg-card');
      const ring = svg('svg', { viewBox: '0 0 36 36', class: 'vkg-ring', role: 'img' });
      const arc = svg('circle', { cx: 18, cy: 18, r: 15.5, pathLength: 100, class: 'vkg-arc', transform: 'rotate(-90 18 18)' });
      const tick = svg('path', { d: 'M11.5 18.5l4.5 4.5 8.5-9.5', class: 'vkg-tick' });
      const share = svg('text', { x: 18, y: 18, class: 'vkg-share' });
      ring.append(svg('circle', { cx: 18, cy: 18, r: 15.5, class: 'vkg-track' }), arc, tick, share);
      const title = kit.el('h3');
      const count = kit.el('bdi'); // bdi: the line keeps its own reading order in a right-to-left page
      const run = kit.el('bdi');
      const countLine = kit.el('p', 'vkg-count');
      countLine.appendChild(count);
      const runLine = kit.el('p', 'vkg-mute');
      runLine.appendChild(run);
      const about = kit.el('div');
      about.append(title, countLine, runLine);
      const edit = button('vkg-more', '⋯', () => open(id));
      const head = kit.el('div', 'vkg-head');
      head.append(ring, about, edit);
      const week = kit.el('ol', 'vkg-week');
      for (let i = 0; i < 7; i++) {
        const d = kit.el('li');
        const letter = kit.el('span');
        letter.setAttribute('aria-hidden', 'true');
        d.append(letter, kit.el('i'), kit.el('span', 'vkg-sr'));
        week.appendChild(d);
      }
      const acts = kit.el('div', 'vkg-acts');
      for (const n of quick) acts.appendChild(button('vkg-step', `+${num(n)}`, () => tap(id, { amount: n })));
      const other = kit.el('form', 'vkg-other');
      const input = Object.assign(kit.el('input'), { type: 'number', min: '0', step: 'any', inputMode: 'decimal' });
      const log = kit.el('button', '', say('log'));
      log.type = 'submit';
      other.noValidate = true;
      other.append(input, log);
      other.addEventListener('submit', (event) => {
        event.preventDefault();
        const n = Math.round(Number(input.value) * 100) / 100;
        if (!(n > 0 && n <= 1e6)) { input.focus(); return; }
        if (tap(id, { amount: n })) input.value = ''; // refused (too many waiting): what was typed stays
      });
      const undo = button('vkg-undo', '', () => { const g = current(id); if (g && g.last) tap(id, { undo: g.last.op }); });
      acts.append(other, undo);
      li.append(head, week, acts);
      return { li, ring, arc, tick, share, title, count, run, edit, week, input, log, undo };
    };
    const status = (g) => {
      if (g.per === 'once') {
        if (g.met) return say('done');
        if (g.left < 0) return say('late', { date: dateText(g.by, { day: 'numeric', month: 'short', year: 'numeric' }) });
        return g.left ? say(g.left === 1 ? 'left1' : 'left', { n: num(g.left) }) : say('due');
      }
      const unit = g.per === 'week' ? 'week' : 'day';
      const run = g.run ? say(g.run === 1 ? `${unit}1` : `${unit}s_`, { n: num(g.run) }) : say(g.best ? `${unit}Again` : `${unit}First`);
      return g.best ? `${run} · ${say('best', { n: num(g.best) })}` : run;
    };
    const paint = (card, g) => {
      const part = Math.min(1, g.value / g.aim);
      card.arc.style.strokeDasharray = `${part * 100} 100`;
      card.arc.style.opacity = part ? '1' : '0';
      card.tick.style.display = g.met ? '' : 'none';
      card.share.textContent = g.met ? '' : percent(Math.floor(part * 100) / 100);
      const amount = say('of', { value: num(g.value), target: num(g.aim), unit: g.unit }).trim();
      card.title.textContent = g.title;
      card.count.textContent = g.per === 'day' ? amount : `${amount} ${say(g.per === 'week' ? 'thisWeek' : 'total')}`;
      card.ring.setAttribute('aria-label', `${g.title}: ${amount}`);
      card.run.textContent = status(g);
      card.edit.setAttribute('aria-label', say('edit', { title: g.title }));
      card.input.setAttribute('aria-label', `${say('amount')}: ${g.title}`);
      card.input.placeholder = say('amount');
      card.log.textContent = say('log');
      card.week.setAttribute('aria-label', say('last7'));
      g.week.forEach((d, i) => {
        const li = card.week.children[i];
        li.className = d.met ? 'vkg-met' : d.amount > 0 ? 'vkg-some' : d.off ? 'vkg-off' : '';
        li.children[0].textContent = dateText(d.day, { weekday: 'narrow' });
        const what = d.off && !d.amount ? say('off') : `${num(d.amount)}${d.met ? `, ${say('met')}` : ''}`;
        li.children[2].textContent = `${dateText(d.day, { weekday: 'long' })}: ${what}`;
      });
      if (!g.last && document.activeElement === card.undo) card.log.focus({ preventScroll: true });
      card.undo.hidden = !g.last;
      card.undo.textContent = g.last ? say('undo', { n: num(g.last.amount) }) : '';
    };
    const draw = (same) => {
      const list = data ? goals() : null;
      const stuck = blocked && !kit.token();
      const held = !!data && data.me.startsWith('d') && queue().some((q) => listOf(q).startsWith('a'));
      for (const spot of spots.values()) {
        spot.note.textContent = problem ? (list && waiting().length ? say('waiting') : problem) : held ? say('signIn') : stuck ? say('noStore') : '';
        spot.note.hidden = !spot.note.textContent;
        spot.retry.textContent = say('retry');
        spot.retry.hidden = !problem;
        spot.hold.hidden = !!list || !!problem;
        spot.empty.hidden = !list || list.length > 0;
        spot.empty.children[0].textContent = say('empty');
        spot.empty.children[1].textContent = say('emptyHint');
        const max = data && data.max;
        spot.add.hidden = !list || list.length >= max;
        spot.add.textContent = say('add');
        spot.full.hidden = !list || list.length < max;
        spot.full.textContent = say('full', { n: num(max || 0) });
        const want = (list || []).map((g) => {
          let card = spot.cards.get(g.id);
          if (!card) spot.cards.set(g.id, (card = makeCard(g.id, spot.quick)));
          paint(card, g);
          return card.li;
        });
        for (const [id, card] of spot.cards) if (!want.includes(card.li)) { card.li.remove(); spot.cards.delete(id); }
        want.forEach((li, i) => { if (spot.list.children[i] !== li) spot.list.insertBefore(li, spot.list.children[i] || null); });
      }
      if (list && !same) document.dispatchEvent(new CustomEvent('vk-goals', { detail: { goals: list } }));
    };

    // ---- adding and editing ----
    let box = null;
    const closeBox = () => { if (box) { const old = box; box = null; if (old.open && old.close) old.close(); old.remove(); } };
    const open = (goalId) => {
      if (!data || !data.me) return;
      closeBox();
      const g = goalId && data.goals.find((x) => x.id === goalId);
      const mine = data.me; // the list this form is for
      let seen = g; // what the person was looking at, for Remove
      const slot = `vk-goals-draft:${data.me}:${goalId || 'new'}`; // what was typed, until the server has it
      const from = g || { id: newKey(), title: '', target: '', unit: '', per: 'day', days: [], by: '' };
      let kept = read(slot);
      // Its goal is there: the save arrived. Words typed after that save was sent are offered as another new goal.
      if (!g && kept && data.goals.some((x) => x.id === kept.id)) kept = kept.typed ? Object.assign(kept, { id: newKey(), rev: undefined }) : null;
      const draft = Object.assign({ id: from.id, rev: from.rev, op: newKey(), title: from.title, target: String(from.target), unit: from.unit, per: from.per,
        days: from.days.length ? from.days : [0, 1, 2, 3, 4, 5, 6], by: from.by }, kept);

      const dialog = kit.el('dialog', 'vkg-box');
      const form = kit.el('form');
      form.noValidate = true;
      const heading = kit.el('h2', '', say(g ? 'editTitle' : 'newTitle'));
      heading.id = 'vkg-heading';
      dialog.setAttribute('aria-labelledby', heading.id);
      const typed = () => { draft.typed = true; keep(slot, draft); };
      const field = (name, label, attrs) => {
        const wrap = kit.el('label', '', label);
        const input = Object.assign(kit.el('input'), attrs, { value: draft[name] });
        input.addEventListener('input', () => { draft[name] = input.value; typed(); });
        wrap.appendChild(input);
        return wrap;
      };
      const pick = (label) => { const set = kit.el('fieldset', 'vkg-pick'); set.appendChild(kit.el('legend', '', label)); return set; };
      const title = field('title', say('name'), { type: 'text', maxLength: 60, autocomplete: 'off' });
      const amounts = kit.el('div', 'vkg-two');
      amounts.append(field('target', say('target'), { type: 'number', min: '0', step: 'any', inputMode: 'decimal' }),
        field('unit', say('unit'), { type: 'text', maxLength: 20, autocomplete: 'off', placeholder: say('unitHint') }));
      const by = field('by', say('by'), { type: 'date', min: data.today });
      const days = pick(say('days'));
      days.classList.add('vkg-days');
      const start = data.weekStart === 0 ? 0 : 1;
      for (let i = 0; i < 7; i++) {
        const d = (start + i) % 7;
        const key = `2023-01-0${d + 1}`; // 2023-01-01 was a Sunday
        const chip = button('', dateText(key, { weekday: 'narrow' }), () => {
          draft.days = draft.days.includes(d) ? draft.days.filter((x) => x !== d) : draft.days.concat(d).sort();
          chip.setAttribute('aria-pressed', String(draft.days.includes(d)));
          typed();
        });
        chip.setAttribute('aria-label', dateText(key, { weekday: 'long' }));
        chip.setAttribute('aria-pressed', String(draft.days.includes(d)));
        days.appendChild(chip);
      }
      const shape = () => { days.hidden = draft.per !== 'day'; by.hidden = draft.per !== 'once'; };
      const per = pick(say('per'));
      per.hidden = !!g;
      for (const value of ['day', 'week', 'once']) {
        const wrap = kit.el('label');
        const radio = Object.assign(kit.el('input'), { type: 'radio', name: 'vkg-per', value, checked: draft.per === value });
        radio.addEventListener('change', () => { draft.per = value; typed(); shape(); });
        wrap.append(radio, kit.el('span', '', say(value)));
        per.appendChild(wrap);
      }
      shape();
      const error = kit.el('p', 'vkg-bad');
      error.setAttribute('role', 'alert');
      const acts = kit.el('div', 'vkg-acts');
      const submit = kit.el('button', 'vkg-main', say('save'));
      submit.type = 'submit';
      let busy = false;
      let arm = () => {}; // Remove, asked once or twice
      /** Nothing can be typed while a save is on its way: the answer closes this form. */
      const lock = (on) => { for (const f of form.querySelectorAll('input, fieldset')) f.disabled = on; };
      /** Send one change; keep what was typed unless the server now has exactly it. */
      const commit = async (path, body) => {
        if (busy) return;
        busy = true;
        lock(true);
        error.textContent = '';
        const as = who();
        draft.typed = false;
        const sent = JSON.stringify(draft);
        keep(slot, draft);
        try {
          const list = await call('POST', path, Object.assign({ list: mine }, body));
          if (JSON.stringify(read(slot)) === sent) keep(slot, null);
          applied = ++asks;
          adopt(list, as);
          if (box === dialog) closeBox();
          // The button that opened this went with the card.
          const next = path === 'remove' && document.querySelector('.vkg-add:not([hidden])');
          if (next) next.focus({ preventScroll: true });
        } catch (err) {
          error.textContent = err.message;
          if (err.status === 409) {
            await load();
            const ours = JSON.stringify(read(slot)) === sent; // another tab may have typed since
            const now = data && data.goals.find((x) => x.id === draft.id);
            if (path === 'remove') { seen = now || seen; arm(false); } // ask again, about what is there now
            else if (now) { draft.rev = now.rev; error.textContent = say('changed'); }
            else if (draft.rev) { draft.id = newKey(); delete draft.rev; error.textContent = say('gone'); }
            else draft.id = newKey();
            if (ours) keep(slot, draft);
          }
        }
        busy = false;
        lock(false);
      };
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const target = Math.round(Number(draft.target) * 100) / 100;
        const missing = !draft.title.trim() ? 'needName' : !(target > 0) ? 'needTarget'
          : draft.per === 'day' && !draft.days.length ? 'needDays' : draft.per === 'once' && !draft.by ? 'needDate' : '';
        if (missing) { error.textContent = say(missing); return; }
        commit('save', { id: draft.id, rev: draft.rev, op: draft.op, title: draft.title, target, unit: draft.unit, per: draft.per, days: draft.days, by: draft.by });
      });
      if (g) {
        let sure = false;
        const remove = button('vkg-remove', say('remove'), () => {
          if (!sure) { arm(true); return; }
          commit('remove', { id: goalId, rev: seen.rev, total: seen.total });
        });
        arm = (on) => { sure = on; remove.textContent = say(on ? 'sure' : 'remove'); };
        acts.appendChild(remove);
      }
      acts.append(button('vkg-cancel', say('cancel'), () => { keep(slot, null); closeBox(); }), submit);
      form.append(heading, title, amounts, per, days, by, error, acts);
      dialog.appendChild(form);
      dialog.addEventListener('close', () => { if (box === dialog) closeBox(); });
      box = dialog;
      document.body.appendChild(dialog);
      kit.paint(dialog, '--card', '--fg');
      if (dialog.showModal) dialog.showModal(); else dialog.setAttribute('open', '');
    };

    const soft = 'var(--border,color-mix(in srgb,currentColor 18%,transparent))';
    const faint = 'var(--raise,color-mix(in srgb,currentColor 9%,transparent))';
    const mute = 'var(--mute,color-mix(in srgb,currentColor 68%,transparent))';
    const accent = 'var(--accent,#2563eb)';
    // An app with no --danger gets red leaning to its own ink, which reads on a dark page as on a light one.
    const danger = 'var(--danger,color-mix(in srgb,#c62828 50%,currentColor))';
    const CSS = [
      '.vkg{display:grid;gap:.75rem;min-inline-size:0;margin:0 0 1rem;text-align:start}',
      '.vkg-list:empty{display:none!important}',
      '.vkg [hidden],.vkg-box [hidden]{display:none!important}',
      '.vkg-list{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,19rem),1fr));gap:.75rem;margin:0;padding:0;list-style:none}',
      `.vkg-card,.vkg-empty,.vkg-hold{box-sizing:border-box;min-inline-size:0;margin:0;padding:1rem;border:1px solid ${soft};border-radius:var(--radius,1rem);background:var(--card,transparent)}`,
      `.vkg-hold{block-size:13rem;background:${faint}}`,
      '.vkg-empty{padding:1.75rem 1rem;text-align:center}',
      '.vkg p{margin:0}',
      `.vkg-mute{font-size:.875rem;color:${mute}}`,
      '.vkg-head{display:flex;align-items:center;gap:.75rem}',
      '.vkg-head>div{flex:1;min-inline-size:0}',
      '.vkg h3{margin:0;font-size:1.0625rem;line-height:1.3;overflow-wrap:anywhere}',
      '.vkg-count{font-weight:600;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}',
      '.vkg svg.vkg-ring{flex:none;inline-size:3.875rem;block-size:3.875rem;margin:0}',
      '.vkg-track,.vkg-arc{fill:none;stroke-width:3.5}',
      `.vkg-track{stroke:${faint}}`,
      `.vkg-arc{stroke:${accent};stroke-linecap:round}`,
      `.vkg-tick{fill:none;stroke:${accent};stroke-width:3;stroke-linecap:round;stroke-linejoin:round}`,
      '.vkg-share{fill:currentColor;stroke:none;letter-spacing:normal;font-size:8.5px;font-weight:700;text-anchor:middle;dominant-baseline:central;direction:ltr}',
      '.vkg-week{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));margin:.875rem 0;padding:0;list-style:none}',
      `.vkg-week li{display:grid;justify-items:center;gap:.25rem;margin:0;padding:0;font-size:.75rem;color:${mute}}`,
      `.vkg-week i{box-sizing:border-box;inline-size:1.375rem;block-size:1.375rem;border-radius:50%;background:${faint}}`,
      `.vkg-week .vkg-some i{border:2px solid ${accent}}`,
      `.vkg-week .vkg-met i{background:${accent}}`,
      `.vkg-week .vkg-off i{background:none;border:1px dashed ${mute}}`,
      '.vkg-sr{position:absolute;inline-size:1px;block-size:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}',
      '.vkg-week li{position:relative}',
      '.vkg-acts{display:flex;flex-wrap:wrap;align-items:center;gap:.375rem}',
      `.vkg button,.vkg input,.vkg-box button,.vkg-box input:not([type=radio]){box-sizing:border-box;inline-size:auto;min-inline-size:2.75rem;min-block-size:2.75rem;margin:0;padding:.5rem .75rem;border:1px solid ${soft};border-radius:.75rem;background:${faint};box-shadow:none;color:inherit;font:inherit;font-size:1rem;line-height:1.2;letter-spacing:normal;text-transform:none}`,
      '.vkg button,.vkg-box button{cursor:pointer;font-weight:600}',
      `.vkg :focus-visible,.vkg-box :focus-visible{outline:2px solid ${accent};outline-offset:2px}`,
      '.vkg-other{display:flex;flex:1 1 9rem;gap:.375rem;margin:0}',
      '.vkg .vkg-other input{flex:1;inline-size:100%;min-inline-size:5rem;padding-inline:.5rem;appearance:textfield}',
      '.vkg .vkg-other button{flex:none}',
      // Desktop arrows would cover the word in a narrow box; phones draw none.
      '.vkg-other input::-webkit-inner-spin-button{appearance:none}',
      '.vkg button.vkg-step{direction:ltr}',
      `.vkg button.vkg-undo{padding-inline:.25rem;border-color:transparent;background:none;color:${mute}}`,
      '.vkg button.vkg-more{flex:none;align-self:flex-start;margin-block-start:-.625rem;margin-inline-end:-.625rem;padding:0;border:0;background:none;font-size:1.25rem}',
      // Adding is the main thing only while there is no goal yet.
      `.vkg .vkg-list:empty~button.vkg-add,.vkg-box button.vkg-main{background:${accent};border-color:transparent;color:var(--on-accent,#fff)}`,
      '.vkg button.vkg-add{inline-size:100%}',
      `.vkg-box{box-sizing:border-box;inline-size:min(24rem,calc(100% - 1.5rem));max-block-size:calc(100% - 1.5rem);margin:auto;padding:1rem;overflow:auto;border:1px solid ${soft};border-radius:var(--radius,1rem);background:var(--card,Canvas);color:var(--fg,CanvasText);font:inherit;text-align:start}`,
      '.vkg-box::backdrop{background:rgba(0,0,0,.55)}',
      '.vkg-box form{display:grid;gap:.875rem;margin:0}',
      '.vkg-box h2{margin:0;font-size:1.25rem}',
      '.vkg-box label{display:grid;gap:.375rem;min-inline-size:0;margin:0;font-size:.875rem;font-weight:600}',
      '.vkg-box label input:not([type=radio]){inline-size:100%;min-inline-size:0;font-weight:400}',
      '.vkg-two{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.6fr);gap:.5rem}',
      '.vkg-pick{display:flex;flex-wrap:wrap;gap:.25rem;min-inline-size:0;margin:0;padding:0;border:0}',
      '.vkg-pick legend{margin:0 0 .375rem;padding:0;font-size:.875rem;font-weight:600}',
      '.vkg-box .vkg-days{display:grid;grid-template-columns:repeat(4,minmax(0,1fr))}',
      '.vkg-box .vkg-pick button{min-inline-size:2.75rem;padding:0}',
      '@media (min-width:390px){.vkg-box .vkg-days{grid-template-columns:repeat(7,minmax(0,1fr))}}',
      `.vkg-box .vkg-pick button[aria-pressed="true"],.vkg-pick input:checked+span{background:${accent};border-color:transparent;color:var(--on-accent,#fff)}`,
      '.vkg-box .vkg-pick label{position:relative;display:flex;flex:1 1 auto}',
      '.vkg-pick input[type=radio]{position:absolute;opacity:0;pointer-events:none}',
      `.vkg-pick label span{display:flex;flex:1;align-items:center;justify-content:center;min-block-size:2.75rem;padding:0 .75rem;border:1px solid ${soft};border-radius:.75rem;background:${faint};cursor:pointer}`,
      `.vkg-pick input:focus-visible+span{outline:2px solid ${accent};outline-offset:2px}`,
      `.vkg-bad{margin:0;color:${danger};font-size:.875rem}`,
      '.vkg-bad:empty{display:none}',
      '.vkg-box .vkg-acts{justify-content:flex-end}',
      `.vkg-box button.vkg-remove{margin-inline-end:auto;border-color:transparent;background:none;color:${danger}}`,
      '@media (prefers-reduced-motion:no-preference){.vkg-arc{transition:stroke-dasharray .4s ease}.vkg-glow{animation:vkg-glow 1.2s ease}}',
      `@keyframes vkg-glow{40%{box-shadow:0 0 0 3px ${accent}}}`,
    ].join('');

    const build = (el, options) => {
      try { Object.assign(words, JSON.parse(el.dataset.words || '{}'), options.words); } catch { console.error('[vk-features] goals: data-words is not JSON'); }
      if (spots.has(el)) return;
      kit.css('vk-goals-css', CSS);
      const quick = [].concat(options.quick || (el.dataset.quick || '1,5').split(',')).map(Number).filter((n) => n > 0 && n <= 1e6).slice(0, 4);
      const root = kit.el('div', 'vkg');
      const note = kit.el('p', 'vkg-mute');
      note.setAttribute('role', 'status');
      const retry = button('vkg-retry', '', () => load());
      const list = kit.el('ul', 'vkg-list');
      const hold = kit.el('div', 'vkg-hold');
      hold.setAttribute('aria-hidden', 'true');
      const empty = kit.el('div', 'vkg-empty');
      empty.append(kit.el('h3'), kit.el('p', 'vkg-mute'));
      const full = kit.el('p', 'vkg-mute');
      const add = button('vkg-add', '', () => open());
      root.append(note, retry, hold, list, empty, add, full);
      el.appendChild(root);
      spots.set(el, { note, retry, list, hold, empty, add, full, quick, cards: new Map() });
    };
    const mount = (root, options) => {
      const el = typeof root === 'string' ? document.querySelector(root) : root || document;
      if (!el) return;
      const found = [...el.querySelectorAll('[data-vk="goals"]')];
      if (el !== document && (el.matches('[data-vk="goals"]') || !found.length)) found.unshift(el);
      for (const spot of found) build(spot, options || {});
      if (!found.length) return;
      if (shown) draw(true); else load(); // no event: a listener that mounts would never end
    };
    const add = async (id, amount = 1, opId) => {
      const n = Math.round(Number(amount) * 100) / 100;
      if (!n || !(Math.abs(n) <= 1e6)) throw new Error('vkGoals.add needs an amount');
      if (opId !== undefined && !/^[A-Za-z0-9_.:-]{1,80}$/.test(opId)) throw new Error('vkGoals.add: opId is up to 80 letters, digits, _ . : or -');
      if (shown !== who()) await load();
      const sent = tap(String(id), { amount: n, op: opId === undefined ? undefined : String(opId) }, true);
      if (!sent) throw new Error(say('many', { n: num(QUEUE_MAX) }));
      await sent;
      return current(String(id)) || null;
    };
    const undo = async (id) => {
      if (shown !== who()) await load();
      const g = current(String(id));
      if (g && g.last) await tap(g.id, { undo: g.last.op }, true);
      return current(String(id)) || null;
    };
    const list = () => load().then(goals);

    window.vkGoals = { mount, add, undo, list };

    for (const name of ['vk-session', 'vk-sign-in', 'vk-reset']) document.addEventListener(name, () => { if (shown) load(); });
    window.addEventListener('online', () => { if (shown) load(); });
    document.addEventListener('visibilitychange', () => { if (shown && document.visibilityState === 'visible') load(); }); // a new day, or another tab's taps
    kit.ready(() => {
      mount(document);
      if (!shown && queue().length) load(); // taps left waiting from an earlier visit
    });
    kit.done();
  } catch (err) {
    console.error('[vk-features] goals:', err);
  }
})();
