// timer: a countdown, a stopwatch with laps, and rounds (work and rest). This feature has no server side.
//
// In the page, with no code:
//
//   <div data-vk="timer" data-kind="countdown" data-seconds="90" data-name="tea" data-label="Tea"></div>
//   <div data-vk="timer" data-kind="stopwatch" data-laps></div>
//   <div data-vk="timer" data-kind="rounds" data-steps="Work:20, Rest:10" data-repeat="8"></div>
//
// From the app's own code (vkTimer is there from the 'vk-features-ready' event on; app.js runs before it):
//
//   vkTimer.countdown(el, { seconds, name, label, onDone })
//   vkTimer.stopwatch(el, { laps: true, name, label })
//   vkTimer.rounds(el, { steps: [{ name, seconds }], repeat: 8, name, onStep, onDone })
//   vkTimer.mount(root)     draw the data-vk="timer" elements the app added after the page loaded
//
// Each of the first three returns { start, pause, reset, restart, add(seconds), skip, lap, remove, running, done,
// left, elapsed, laps, name } (seconds; in rounds those of the current step), or null when el is not there.
// document also hears 'vk-timer' with detail { name, what: 'step' | 'done', late }.
//
// A timer's time is kept on this device under its name, so it goes on after a reload. The name is `name`
// (data-name), else the element's id, else its kind and lengths. Give each timer a name of its own. Two on
// the page never share one (the second gets #2); the same name drawn again later is the same timer.
// Each open page keeps its own timer; the last one you pressed is the one that comes back after closing.
// A run open in two tabs rings and calls the app once, unless a press in one has since changed its time there:
// then each tab rings at its own time, and the app may hear it from both.
//
// Colors: --vk-timer-accent and --vk-timer-on (else --accent and --on-accent); the rest follows the text.
// Words: words: { start: 'Los', ... }, with the keys of WORDS below.
// A closed page cannot ring, and a hidden one may ring late. A long countdown says so.
//
//   // 1. A finished set starts the rest timer.
//   const rest = vkTimer.countdown(document.querySelector('#rest'), { name: 'rest', seconds: 90 });
//   setDoneButton.addEventListener('click', () => rest.restart());
//
//   // 2. Rounds from the app's own data, saved when they are over.
//   vkTimer.rounds(box, { name: plan.id, repeat: plan.rounds, onDone: () => saveSession(plan.id),
//     steps: [{ name: 'Work', seconds: plan.work }, { name: 'Rest', seconds: plan.rest }] });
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
      start: 'Start', pause: 'Pause', resume: 'Resume', again: 'Start again', reset: 'Reset', skip: 'Skip', lap: 'Lap', lapN: 'Lap {n}', laps: 'Laps',
      less: '−15 s', lessLabel: '15 seconds less', more: '+15 s', moreLabel: '15 seconds more', soundOn: 'Sound on', soundOff: 'Sound off',
      step: '{n} of {total}', up: 'Time is up', all: 'All done', ended: 'Ended {ago}', empty: 'Nothing to time yet.',
      tap: 'Tap the page so the sound can play.', keep: 'A closed page cannot ring. Keep this page open.',
    };
    const MAX = 3596400000; // 999 hours, in ms
    const LONG = 300000; // from 5 minutes a countdown says that a closed page cannot ring
    const MUTED = 'vk-timer-muted';
    const ACCENT = 'var(--vk-timer-accent,var(--accent,#2563eb))';
    const CSS = `.vkt{position:relative;display:block;container-type:inline-size;box-sizing:border-box;inline-size:100%;max-inline-size:24rem;margin:0 auto;text-align:center}
.vkt [hidden]{display:none!important}
.vkt p{text-wrap:balance}
.vkt p.vkt-step{margin:0;font-size:1.125rem;font-weight:700;line-height:1.4;overflow-wrap:anywhere}
.vkt p.vkt-sub{margin:0;font-size:.875rem;opacity:.75}
.vkt div.vkt-time{font-size:3rem;font-size:clamp(1.75rem,17cqi,4rem);font-weight:700;line-height:1.25;font-variant-numeric:tabular-nums;white-space:nowrap;direction:ltr;unicode-bidi:isolate}
.vkt div.vkt-bar{block-size:.375rem;margin-block:.25rem .5rem;border-radius:99px;background:rgba(128,128,128,.25);overflow:hidden}
.vkt-bar i{display:block;block-size:100%;background:${ACCENT};transition:inline-size .25s linear}
.vkt p.vkt-note{margin:0;min-block-size:1.5em;font-size:.875rem;line-height:1.5;font-weight:600}
.vkt div.vkt-row{display:flex;flex-wrap:wrap;justify-content:center;gap:.5rem;margin-block-start:.5rem}
.vkt div.vkt-row:empty{display:none}
.vkt .vkt-btn.vkt-btn{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;min-block-size:2.75rem;min-inline-size:4.25rem;padding-inline:.875rem;border-radius:99px;background:rgba(128,128,128,.18);font:inherit;font-size:.9375rem;font-weight:600;font-variant-numeric:tabular-nums;cursor:pointer;-webkit-tap-highlight-color:transparent}
.vkt .vkt-btn.vkt-go{flex:1;background:${ACCENT};color:var(--vk-timer-on,var(--on-accent,#fff))}
.vkt .vkt-btn.vkt-btn:disabled{opacity:.4;cursor:default}
.vkt .vkt-btn.vkt-btn:focus-visible{outline:2px solid ${ACCENT};outline-offset:2px}
.vkt p.vkt-keep{margin:.75rem 0 0;font-size:.8125rem;line-height:1.5;opacity:.75}
.vkt ol.vkt-laps{list-style:none;margin:.75rem 0 0;padding:0;max-block-size:13rem;overflow-y:auto;font-size:.9375rem;font-variant-numeric:tabular-nums}
.vkt ol.vkt-laps li{display:grid;grid-template-columns:1fr auto auto;gap:1rem;margin:0;padding:.5rem .25rem;border-block-start:1px solid rgba(128,128,128,.25);text-align:start}
.vkt ol.vkt-laps bdi+bdi{opacity:.7;min-inline-size:5.5ch;text-align:end}
.vkt span.vkt-say{position:absolute;inline-size:1px;block-size:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@media (prefers-reduced-motion:reduce){.vkt-bar i{transition:none}}`;

    const unsaved = new Map(); // what storage would not take (closed or full): it wins, for this visit
    const read = (key) => { if (unsaved.has(key)) return unsaved.get(key); try { return localStorage.getItem(key); } catch { return null; } };
    const write = (key, v) => { try { localStorage.setItem(key, v); unsaved.delete(key); } catch { unsaved.set(key, v); } };
    const fill = (text, values) => String(text).replace(/\{(\w+)\}/g, (all, k) => (k in values ? values[k] : all));
    const live = new Set(); // every timer made on this page
    const names = new Map();
    const hosts = new WeakMap();
    // Off the page: its element is not there, and it was not only just made (an app may add it a moment later).
    const offPage = (t) => !t.fresh && !t.root.isConnected;

    // Sound, buzz, screen and title are extras: whatever the browser refuses, the time goes on.
    let touched = false;
    let audio = null;
    const muted = () => read(MUTED) === '1';
    const repaint = () => { for (const t of live) t.paint(); };
    const unlock = () => {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!touched || !Ctx) return;
      try {
        if (!audio) audio = new Ctx();
        if (audio.state !== 'running') Promise.resolve(audio.resume()).catch(() => {});
      } catch { /* no sound */ }
    };
    const audible = () => !!audio && audio.state === 'running'; // this tab has had its tap
    const beep = (times, notes) => {
      if (muted() || !audible()) return;
      try {
        for (let k = 0; k < times; k++) {
          const osc = audio.createOscillator();
          const gain = audio.createGain();
          const at = audio.currentTime + k * 0.35;
          osc.frequency.value = 880;
          gain.gain.setValueAtTime(0.0001, at);
          gain.gain.exponentialRampToValueAtTime(0.25, at + 0.02);
          gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.26);
          osc.connect(gain);
          gain.connect(audio.destination);
          osc.start(at);
          osc.stop(at + 0.28);
          notes.push(osc);
        }
      } catch { /* no sound */ }
    };
    const buzz = (pattern) => { try { if (touched && navigator.vibrate) navigator.vibrate(pattern); } catch { /* no buzz */ } };
    // A save reaches the other tabs a moment late, so two that end a timer together both find it untold. The browser
    // gives them a lock in turn. The tab whose `then` did it keeps a second one while the save arrives; one that had
    // nothing left to do keeps none, so the next tab does it. With no locks to be had, it is just done.
    const once = (mark, then) => {
      const { locks } = navigator;
      if (!locks) { then(); return; }
      locks.request(mark, () => new Promise((next, failed) => {
        locks.request(`${mark}:told`, { ifAvailable: true }, (told) => {
          if (!told || !then()) return undefined;
          next();
          return new Promise((free) => setTimeout(free, 10000));
        }).then(next, failed);
      })).catch(() => then());
    };
    // Marks older than a day go (see marked below).
    const tidy = (start) => {
      try {
        for (const k of Object.keys(localStorage)) if (k.startsWith(start) && !(Date.now() - localStorage.getItem(k) < 864e5)) localStorage.removeItem(k);
      } catch { /* nothing is kept */ }
    };
    let plainTitle = null;
    let ourTitle = '';
    const unflag = () => { if (plainTitle !== null && document.title === ourTitle) document.title = plainTitle; plainTitle = null; };
    const flag = (text) => { unflag(); plainTitle = document.title; document.title = ourTitle = `${text} · ${plainTitle}`; };
    let lock = null;
    let asking = false;
    const wanted = () => document.visibilityState !== 'hidden' && [...live].some((t) => t.running());
    const awake = async () => {
      if (!wanted()) { if (lock) { const was = lock; lock = null; Promise.resolve(was.release()).catch(() => {}); } return; }
      const policy = document.featurePolicy;
      if (lock || asking || !navigator.wakeLock || (policy && !policy.allowsFeature('screen-wake-lock'))) return;
      asking = true;
      try {
        const got = await navigator.wakeLock.request('screen');
        lock = got;
        got.addEventListener('release', () => { if (lock === got) lock = null; });
      } catch { /* the screen may sleep */ }
      asking = false;
      if (lock && !wanted()) awake();
    };

    // One ticker for the page, and one timeout for the next end (a hidden page slows intervals more).
    let beat = 0;
    let soon = 0;
    const run = () => {
      clearInterval(beat);
      clearTimeout(soon);
      const on = [...live].filter((t) => t.running());
      if (on.length) {
        beat = setInterval(look, on.some((t) => t.kind === 'stopwatch') ? 100 : 250);
        soon = setTimeout(look, Math.min(2e9, ...on.map((t) => t.next())) + 20);
      }
      awake();
    };
    const look = () => {
      for (const t of live) if (t.running()) t.check();
    };

    const make = (kind, target, options) => {
      let host = target;
      try { if (typeof target === 'string') host = document.querySelector(target); } catch { host = null; }
      if (!host || !host.appendChild) return null;
      const o = options && typeof options === 'object' ? options : {};
      const w = Object.assign({}, WORDS, o.words);
      let lang = 'en';
      try { [lang] = Intl.getCanonicalLocales(document.documentElement.lang || navigator.language); } catch { /* English digits */ }
      const one = new Intl.NumberFormat(lang, { useGrouping: false });
      const two = new Intl.NumberFormat(lang, { useGrouping: false, minimumIntegerDigits: 2 });
      const point = new Intl.NumberFormat(lang, { minimumFractionDigits: 1 }).formatToParts(0.5).find((p) => p.type === 'decimal').value;
      const show = (ms, tenths) => {
        const t = Math.floor(ms / 100);
        const s = Math.floor(t / 10);
        const h = Math.floor(s / 3600);
        const m = Math.floor(s / 60) % 60;
        return `${h ? `${one.format(h)}:${two.format(m)}` : one.format(m)}:${two.format(s % 60)}${tenths ? point + one.format(t % 10) : ''}`;
      };

      const given = kind === 'countdown' ? [{ seconds: o.seconds }] : kind === 'rounds' && Array.isArray(o.steps) ? o.steps : [];
      const steps = given.map((s) => ({ name: String((s && s.name) || ''), ms: Math.min(Math.round((Number(s && s.seconds) || 0) * 1000), MAX) })).filter((s) => s.ms > 0);
      const repeat = kind === 'rounds' ? Math.min(Math.max(Math.floor(Number(o.repeat)) || 1, 1), 999) : 1;
      const total = steps.length * repeat; // 0 in a stopwatch, which has no end
      const len = (i) => (total ? steps[i % steps.length].ms : 0);
      const sig = JSON.stringify([kind, steps, repeat]);

      const before = hosts.get(host);
      let was = before; // what this one takes the place of
      if (before) before.drop();
      const own = [o.name, host.id].find((v) => v !== undefined && v !== null && v !== '');
      const base = String(own === undefined ? `${kind}:${steps.map((s) => `${s.name}.${s.ms}`).join()}x${repeat}` : own);
      let name = base;
      for (let n = 2; names.has(name); n++) {
        const held = names.get(name);
        if (offPage(held)) { was = held; held.drop(); break; } // its screen was drawn again
        name = `${base}#${n}`;
      }
      const key = `vk-timer:${name}`;

      // acc: ms run up to `on`; on: the device's clock at the last look, or 0 when stopped; extra: ms added to this step.
      // run: made by Start, so that a run counts once. press: new at each thing a person does here.
      const blank = () => ({ run: 0, press: 0, i: 0, acc: 0, on: 0, extra: 0, done: false, end: 0, laps: [] });
      const stored = () => { try { return JSON.parse(read(key)) || null; } catch { return null; } };
      let S = blank();
      let mono = null; // the same look on the clock that nobody can set
      const ok = (v) => Number.isFinite(v) && v >= 0;
      // That clock stops in a sleeping device, so the device's clock counts when it ran over 2 s further, and for what
      // another page kept. Set back, it changes nothing. Moved forward by hand, it cannot be told from sleep and counts.
      const elapsed = () => {
        if (!S.on) return S.acc;
        const wall = Date.now();
        const now = performance.now();
        const slept = mono !== null && wall - S.on - (now - mono) > 2000;
        S.acc += mono === null || slept ? Math.max(0, wall - S.on) : now - mono;
        S.on = wall;
        mono = now;
        return S.acc;
      };
      // A timer drawn again on this page goes on from its own run, whatever another tab has kept since. Else what
      // is kept is read, once. Kept by a timer with other settings, it stays as it is until a press.
      const prior = was && was.name === name && was.sig === sig ? was.hand() : null;
      const kept = prior ? prior.kept : stored();
      if (kept && kept.sig === sig && ok(kept.acc) && ok(kept.on) && ok(kept.end) && Number.isFinite(kept.extra) && Number.isInteger(kept.i) && ok(kept.i) && kept.i < Math.max(total, 1)
        && Array.isArray(kept.laps) && kept.laps.every(ok) && !(kept.done && Date.now() - kept.end > 3600000)) Object.assign(S, kept, { laps: kept.laps.slice() });
      if (prior) mono = prior.mono;
      elapsed();
      const left = () => (S.done || !total ? 0 : Math.max(0, len(S.i) + S.extra - elapsed()));
      const running = () => !!S.on && !S.done;

      kit.css('vk-timer-css', CSS);
      const root = kit.el('div', 'vkt');
      root.setAttribute('role', 'group');
      if (o.label) root.setAttribute('aria-label', o.label);
      const part = (tag, cls, text, to = root) => to.appendChild(kit.el(tag, cls, text));
      const title = part('p', 'vkt-step', o.label);
      const sub = part('p', 'vkt-sub');
      const time = part('div', 'vkt-time');
      time.setAttribute('role', 'timer');
      const bar = part('div', 'vkt-bar');
      const done = part('i', '', '', bar);
      const note = part('p', 'vkt-note');
      const row = part('div', 'vkt-row');
      const minor = part('div', 'vkt-row');
      const button = (to, text, act, label) => {
        const b = part('button', 'vkt-btn', text, to);
        b.type = 'button';
        if (label) b.setAttribute('aria-label', label);
        b.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); act(); });
        return b;
      };
      const early = kind === 'stopwatch' ? button(row, w.reset, () => reset()) : null; // beside Start
      const less = total ? button(row, w.less, () => add(-15), w.lessLabel) : null;
      const go = button(row, w.start, () => (running() ? pause() : start()));
      go.classList.add('vkt-go');
      const more = total ? button(row, w.more, () => add(15), w.moreLabel) : null;
      const lapButton = early && o.laps ? button(row, w.lap, () => lap()) : null;
      const again = early || button(minor, w.reset, () => reset());
      const next = kind === 'rounds' ? button(minor, w.skip, () => skip()) : null;
      const sound = kind === 'stopwatch' ? null : button(minor, '', () => {
        write(MUTED, muted() ? '0' : '1');
        for (const t of live) t.hush();
        repaint();
      });
      const keep = part('p', 'vkt-keep', w.keep);
      const laps = part('ol', 'vkt-laps');
      laps.setAttribute('aria-label', w.laps);
      const voice = part('span', 'vkt-say'); // read aloud once for each step and for the end
      voice.setAttribute('aria-live', 'assertive');
      const notes = [];
      const hush = () => { for (const osc of notes.splice(0)) { try { osc.disconnect(); osc.stop(); } catch { /* already over */ } } };

      const ago = () => {
        const min = Math.round((Date.now() - S.end) / 60000);
        const [n, unit] = min < 60 ? [min, 'minute'] : min < 1440 ? [Math.round(min / 60), 'hour'] : [Math.round(min / 1440), 'day'];
        return new Intl.RelativeTimeFormat(lang, { numeric: 'auto' }).format(-n, unit);
      };
      const paint = () => {
        const on = running();
        const gone = left();
        const begun = S.acc > 0 || S.i > 0;
        const text = kind === 'stopwatch' ? show(elapsed(), true) : show(Math.ceil(gone / 1000) * 1000);
        if (time.textContent !== text) time.textContent = text;
        if (kind === 'rounds') {
          title.textContent = total ? steps[S.i % steps.length].name : '';
          sub.textContent = total ? fill(w.step, { n: one.format(S.i + 1), total: one.format(total) }) : '';
        }
        title.hidden = !title.textContent;
        sub.hidden = !sub.textContent;
        bar.hidden = !total;
        if (total) done.style.inlineSize = `${S.done ? 100 : Math.min(100, 100 * (1 - gone / (len(S.i) + S.extra || 1)))}%`;
        let line = '';
        if (kind !== 'stopwatch' && !total) line = w.empty;
        else if (S.done) line = Date.now() - S.end > 60000 ? fill(w.ended, { ago: ago() }) : kind === 'rounds' ? w.all : w.up;
        else if (on && total && !touched && !muted()) line = w.tap;
        note.textContent = line;
        go.textContent = on ? w.pause : S.done ? w.again : begun ? w.resume : w.start;
        go.disabled = kind !== 'stopwatch' && !total;
        again.disabled = !(on || S.done || begun || S.extra || S.laps.length);
        if (less) less.disabled = S.done || gone <= 15000;
        if (more) more.disabled = S.done || len(S.i) + S.extra >= MAX;
        if (next) next.disabled = S.done || !total;
        if (sound) sound.textContent = muted() ? w.soundOff : w.soundOn;
        if (lapButton) lapButton.disabled = !on || S.laps.length >= 999;
        keep.hidden = !total || S.done || steps.reduce((sum, s) => sum + s.ms, 0) * repeat + S.extra < LONG;
        laps.hidden = !S.laps.length;
        while (laps.childElementCount > S.laps.length) laps.firstChild.remove();
        for (let n = laps.childElementCount; n < S.laps.length; n++) {
          const item = kit.el('li');
          part('span', '', fill(w.lapN, { n: one.format(n + 1) }), item);
          part('bdi', '', show(S.laps[n] - (S.laps[n - 1] || 0), true), item);
          part('bdi', '', show(S.laps[n], true), item);
          laps.prepend(item);
        }
      };

      // A press is always kept. What happens by itself is kept only if nothing was pressed elsewhere since.
      const save = (pressed) => {
        if (!live.has(self)) return;
        if (pressed) S.press = Math.random();
        else if ((stored() || {}).press !== S.press) return;
        elapsed();
        write(key, JSON.stringify(Object.assign({ sig }, S)));
      };
      const emit = (what, late) => {
        const detail = { name, what, late };
        const call = what === 'done' ? o.onDone : o.onStep;
        try { if (typeof call === 'function') call(detail); } catch (err) { console.error('[vk-features] timer:', err); }
        document.dispatchEvent(new CustomEvent('vk-timer', { detail }));
      };
      const finish = (end) => Object.assign(S, { done: true, acc: len(S.i) + S.extra, on: 0, end });
      /** Move through every step whose time is over, however long the page was away. */
      const settle = () => {
        let moved = false;
        while (total && !S.done) {
          const over = elapsed() - len(S.i) - S.extra;
          if (over < 0) break;
          moved = true;
          if (S.i + 1 >= total) finish(Date.now() - over);
          else { S.i++; S.extra = 0; S.acc = over; }
        }
        return moved;
      };
      // Say where it got to, unless another tab already did for this run with nothing pressed there since (a skip
      // stays quiet only about an end already told, and makes no noise). Saved first, so a handler that draws the
      // timer again finds it done. When the tab that told it could not sound, one that can still does. A tab left
      // at another time by a press elsewhere rings for itself, but does not call the app for an end it finds counted.
      const tell = (skipped) => {
        const late = S.done && Date.now() - S.end > 60000;
        const other = stored();
        const sameRun = !!S.run && !!other && other.run === S.run;
        const ended = sameRun && !!other.done;
        const same = sameRun && !skipped && other.press === S.press;
        const saved = skipped ? S.done && ended : same && (ended || (!S.done && other.i >= S.i));
        if (skipped || !saved) save(skipped);
        if (!live.has(self)) return;
        const over = S.done;
        // Saved is not told: the tab that saved it may lose its timer before the lock lets it tell.
        const here = same && ended === over && other.i === S.i;
        const step = self.step();
        const { press } = S;
        const at = over ? 'done' : S.i;
        const told = saved && (!here || marked('told', press, at));
        const heard = saved && marked('heard', press, at);
        // Who says it once the lock answers: this timer, or the one the app drew in its place meanwhile, while it is still
        // at that step of that run. A pause there does not unsay it; a skip or a Reset does. Nobody when its element left
        // the page while the lock was asked for (one whose screen had gone before that still ends).
        const shown = !offPage(self);
        const now = () => { const t = names.get(name); return t && t.step() === step && !(shown && offPage(t)) ? t : null; };
        const text = over ? (kind === 'rounds' ? w.all : w.up) : steps[S.i % steps.length].name || fill(w.step, { n: one.format(S.i + 1), total: one.format(total) });
        const say = () => {
          const t = now();
          if (!t || !t.claim('told', press, at)) return false;
          t.speak(text);
          if (over && !skipped) flag(text);
          if (!(over && ended && !here)) t.emit(over ? 'done' : 'step', late);
          return true;
        };
        const sound = () => {
          const t = now();
          if (!t || !t.claim('heard', press, at)) return false;
          t.ring(over);
          return true;
        };
        if (skipped) { if (!told) say(); return; }
        if (!late && audible() && !heard) once(`${key}:${press}:${at}:sound`, sound);
        if (!told) once(`${key}:${press}:${at}:app`, say);
      };
      const check = () => {
        if (settle()) { tell(); run(); }
        paint();
      };
      const changed = () => { save(true); paint(); run(); };
      const reset = () => {
        hush();
        unflag();
        S = blank();
        voice.textContent = '';
        save(true);
        paint();
        run();
      };
      const start = () => {
        if (S.done) reset();
        if (S.on || (kind !== 'stopwatch' && !total)) return;
        S.run = S.run || Math.random();
        S.on = Date.now();
        mono = performance.now();
        unlock();
        unflag();
        changed();
      };
      const pause = () => {
        check();
        if (!S.on) return;
        elapsed();
        S.on = 0;
        hush();
        changed();
      };
      // The step the person saw takes it, also when its time ran out just before the press.
      const add = (seconds) => {
        if (!total) return;
        if (elapsed() - len(S.i) - S.extra >= 1000) check(); // over for longer: the page had not looked, move on first
        const ms = Number(seconds) * 1000;
        if (S.done || !Number.isFinite(ms) || !ms) return;
        S.extra = Math.min(Math.max(len(S.i) + S.extra + ms, elapsed()), MAX) - len(S.i);
        check();
        changed();
      };
      // Skip leaves the step the person saw. When its time ran out just before the press, that move was the skip.
      const skip = () => {
        if (!total || S.done) return;
        const seen = S.i;
        check();
        if (S.done || S.i !== seen) { changed(); return; }
        hush();
        if (S.i + 1 >= total) finish(Date.now());
        else { S.i++; S.extra = 0; S.acc = 0; }
        tell(true);
        paint();
        run();
      };
      const lap = () => {
        if (!running() || kind !== 'stopwatch' || S.laps.length >= 999) return;
        S.laps.push(Math.round(elapsed()));
        changed();
      };
      const drop = () => {
        live.delete(self);
        names.delete(name);
        hosts.delete(host);
        hush();
        root.remove();
        run();
      };
      // The device's clock was set back: what is kept would give time back after a reload, so keep it anew.
      const rebase = () => {
        const was = running() && stored();
        if (was && was.i === S.i && was.acc + Date.now() - was.on < elapsed() - 2000) save();
      };
      const hand = () => ({ kept: Object.assign({ sig }, S), mono });
      const speak = (text) => { voice.textContent = text; };
      const ring = (over) => { hush(); beep(over ? 3 : 1, notes); buzz(over ? [300, 150, 300] : 200); };
      const step = () => `${S.run}:${S.done ? 'done' : S.i}`;
      // told, heard: the app was called for this step or end since this press, and it made a sound. A record for each,
      // written once with the time, so that no tab, at once or left behind, can undo another's.
      const mark = (what, press, at) => `vk-timer-${what}:${press}:${at}`;
      /** For this step, a later one or the end. */
      const marked = (what, press, at) => {
        for (let n = at; n < total; n++) if (read(mark(what, press, n))) return true;
        return !!read(mark(what, press, 'done'));
      };
      /** False when another tab did it already or is past this step. */
      const claim = (what, press, at) => {
        const was = stored();
        const past = !!was && was.run === S.run && was.press === S.press && (was.i > S.i || (was.done && !S.done));
        if (past || marked(what, press, at)) return false;
        write(mark(what, press, at), `${Date.now()}`);
        tidy(`vk-timer-${what}:`);
        return true;
      };
      const self = { kind, name, sig, hand, step, claim, speak, emit, ring, root, fresh: true, running, check, paint, drop, hush, next: () => (total ? left() : 2e9), rebase };
      live.add(self);
      names.set(name, self);
      hosts.set(host, self);
      setTimeout(() => { self.fresh = false; }, 0);
      host.appendChild(root);
      if (touched) unlock();
      // Its time may have run out while the page was closed.
      setTimeout(() => { if (live.has(self)) { check(); run(); } }, 0);
      paint();
      return {
        name, start, pause, reset, add, skip, lap,
        restart: () => { reset(); start(); },
        remove: () => { reset(); drop(); },
        get running() { return running(); },
        get done() { return S.done; },
        get left() { return left() / 1000; },
        get elapsed() { return elapsed() / 1000; },
        get laps() { return S.laps.map((ms) => ms / 1000); },
      };
    };

    const fromPage = (spot) => {
      const d = spot.dataset;
      const steps = String(d.steps || '').split(',').map((s) => {
        const at = s.lastIndexOf(':');
        return { name: s.slice(0, Math.max(at, 0)).trim(), seconds: s.slice(at + 1).trim() };
      });
      const kind = d.kind === 'stopwatch' || d.kind === 'rounds' ? d.kind : 'countdown';
      make(kind, spot, { name: d.name, label: d.label, seconds: d.seconds, repeat: d.repeat, steps, laps: d.laps !== undefined && d.laps !== 'false' });
    };
    const mount = (root) => {
      const el = root || document;
      if (el.matches && el.matches('[data-vk="timer"]') && !hosts.has(el)) fromPage(el);
      for (const spot of el.querySelectorAll('[data-vk="timer"]')) if (!hosts.has(spot)) fromPage(spot);
    };
    window.vkTimer = {
      countdown: (el, o) => make('countdown', el, o),
      stopwatch: (el, o) => make('stopwatch', el, o),
      rounds: (el, o) => make('rounds', el, o),
      mount,
    };

    const tapped = () => {
      if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
      touched = true;
      unflag();
      if (live.size) { unlock(); repaint(); }
    };
    for (const type of ['pointerup', 'touchend', 'click', 'keydown']) document.addEventListener(type, tapped, { capture: true, passive: true });
    const rebase = () => { for (const t of live) t.rebase(); };
    const back = () => { look(); repaint(); run(); };
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { rebase(); awake(); } else back(); });
    window.addEventListener('pagehide', rebase);
    window.addEventListener('pageshow', back);

    mount(document); // at once, so nothing moves down after the page is shown
    kit.ready(() => { mount(document); repaint(); });
    kit.done();
  } catch (err) {
    console.error('[vk-features] timer:', err);
  }
})();
