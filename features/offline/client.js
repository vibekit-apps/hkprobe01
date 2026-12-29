// offline: the app opens and shows what it last had when there is no connection. (This comment is the whole manual.)
//
// Turned on, it needs no wiring: every page, style, script and picture people open, and every GET answer the app
// fetched, is kept on their device for 30 days and shown only when the network fails or gives nothing for 8 s. Pages
// and files are kept as someone gets them who is not signed in: one that only a signed-in person gets is not kept. A
// new version of the app shows at once whenever there is a connection. Turned off, it takes itself off every
// device at its next visit. Changes (POST and the like) are not kept: without a connection they fail as before.
//
// A line at the bottom, or at the top when a button is in its way, says so. To give it a place of its own instead:
//
//   <div data-vk="offline"></div>
//
// Look at these four things in the app:
// 1. Data the page asks for is saved by its exact address. '/api/list?day=' + today is a new address tomorrow, with
//    nothing saved under it. Send such a value in a header (named day, not x-day: see 3), or leave it to the server.
//    What the very first page load on a device asked for is saved the next time it is asked for.
// 2. When a GET fails, keep what is on the page. Who is signed in is never kept (/api/auth, /api/owner and the
//    like, NEVER in worker.js): a failed "who am I" with no err.status means no connection, not signed out.
// 3. Answers are kept apart for each Authorization and x-* header, and deleted at 'vk-reset'. An app that knows people
//    by a cookie calls vkOffline.clear() itself, once the server has answered the sign-in, and once it has answered the
//    sign-out: called sooner, what the last person sees is saved again behind it. For the app's owner no answer is kept.
// 4. If the app's own public/sw.js handles pushes, copy those handlers into worker.js. It takes over again when this
//    is turned off, so its 'activate' must delete what was kept here, as the starters' own does:
//    caches.keys().then((all) => Promise.all(all.filter((k) => k.startsWith('vk-offline-')).map((k) => caches.delete(k))))
//
//   vkOffline.on                    true while the app cannot be reached
//   await vkOffline.stillOn()       is it still turned on, for a page that stays open: true, false, or null when the app gave no answer
//   await vkOffline.clear()         delete all that was kept on this device; false when the device did not do it yet
//   document.addEventListener('vk-offline', (e) => { save.disabled = e.detail.on; });   a shop: no ordering without a connection
//   document.addEventListener('vk-offline', (e) => { if (!e.detail.on) load(); });      a list: read again once it is back
//   vkOffline.words = { offline: 'Keine Verbindung. Stand von {time}.', latest: 'Neu laden' };   other words for any of WORDS below
//
// Look: the page's colors, turned round. --vk-offline-paper and --vk-offline-ink (both) and --vk-offline-radius change it.
// Where a browser refuses this (some private windows and frames) the app works as before and nothing is drawn.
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
      offline: 'No connection. Showing what was saved at {time}.', unreachable: 'The app cannot be reached right now. Showing what was saved at {time}.',
      none: 'No connection.', back: 'The connection is back.', latest: 'Show the latest',
      // the page for an address that was never opened on this device
      title: 'No connection', text: 'This page was not opened on this device before, so there is no saved copy of it.', again: 'Try again', home: 'Go to the start page',
    };
    const CSS = '.vk-offline{font:inherit;font-size:.9375rem;line-height:1.4;text-align:start}.vk-offline:not(.vk-offline-on){position:fixed;inset-block-end:0;inset-inline-start:0;inline-size:1px;block-size:1px;overflow:hidden;clip-path:inset(50%)}.vk-offline-on{display:flex;flex-wrap:wrap;align-items:center;gap:.25rem .75rem}.vk-offline-fixed{position:fixed;z-index:55;inset-inline:0;inset-block-end:calc(.75rem + env(safe-area-inset-bottom));box-sizing:border-box;inline-size:fit-content;max-inline-size:min(34rem,calc(100% - 1.5rem - env(safe-area-inset-left) - env(safe-area-inset-right)));margin-inline:auto;padding:.5rem 1rem;border-radius:var(--vk-offline-radius,.75rem);background:var(--vk-offline-paper);color:var(--vk-offline-ink);pointer-events:none}.vk-offline button{min-block-size:2.75rem;margin:0;padding:.25rem .5rem;border:0;border-radius:.375rem;background:none;color:inherit;font:inherit;font-weight:700;text-decoration:underline;text-underline-offset:.2em;cursor:pointer;pointer-events:auto}.vk-offline button:focus-visible{outline:2px solid currentColor;outline-offset:-2px}.vk-offline [hidden]{display:none}';
    let own = {};
    const lang = () => document.documentElement.lang || undefined;
    const t = (key) => String(own[key] || WORDS[key]);
    const clock = (at) => {
      const day = { day: 'numeric', month: 'short' };
      const show = (how) => new Intl.DateTimeFormat(how, { ...(new Date(at).toDateString() === new Date().toDateString() ? {} : day), hour: 'numeric', minute: '2-digit' }).format(at).replace(/ (?=\S*$)/, '\u00a0');
      try { return show(lang()); } catch { return show(); } // a lang the browser does not know
    };

    let sw = null;
    try { sw = navigator.serviceWorker || null; } catch { /* not allowed in this frame */ }
    const controlled = !!(sw && sw.controller);
    let reg = null;     // the app's worker, once this browser took it
    let ours = false;   // it answered, so it is this module's
    let away = false;   // the app cannot be reached
    let saved = 0;      // when what the page shows was saved, 0 when all of it is fresh
    let owed = false;   // signed out without a connection: the files are saved again when it is back
    let box = null;
    let drawn = 'false0';

    /**
     * Off everything that can be pressed: at the bottom, over the bars that never scroll away. A button of the page in that
     * spot: in a strip of its own at the top. An app with a bar up there: at the bottom, over the page's buttons as well.
     */
    const place = () => {
      const room = document.documentElement.style;
      room.paddingBlock = '';
      if (!box || !box.classList.contains('vk-offline-fixed')) return;
      box.style.insetBlock = '';
      const me = box.getBoundingClientRect();
      const need = me.height + 20;
      const taken = [...document.querySelectorAll('a[href],button,input,select,textarea,summary,[role="button"],[tabindex="0"]')]
        .map((n) => ({ n, r: n.getBoundingClientRect() }))
        .filter(({ n, r }) => !box.contains(n) && r.width && r.height && r.right > me.left && r.left < me.right && getComputedStyle(n).visibility !== 'hidden');
      const stays = taken.filter(({ n }) => { for (let e = n; e; e = e.parentElement) if (/fixed|sticky/.test(getComputedStyle(e).position)) return true; return false; });
      const inWay = (list, top) => list.find(({ r }) => r.top < top + me.height + 6 && r.bottom > top - 6);
      const climb = (list) => { // 0: no room in the lower two thirds
        let top = me.top;
        for (let hit; top > 0 && (hit = inWay(list, top));) top = hit.r.top - me.height - 7;
        return top > innerHeight / 3 ? top : 0;
      };
      let top = climb(stays) || me.top;
      if (inWay(taken, top)) {
        if (!stays.some(({ r }) => r.top < need && r.bottom > 0)) {
          box.style.insetBlock = 'calc(.75rem + env(safe-area-inset-top)) auto';
          room.paddingBlock = `calc(${need}px + env(safe-area-inset-top)) 0`;
          return;
        }
        top = climb(taken) || top;
      }
      box.style.insetBlockEnd = `${innerHeight - top - me.height}px`;
      if (document.documentElement.scrollHeight > innerHeight) room.paddingBlock = `0 ${need}px`; // the end of the page scrolls clear of it
    };
    let soon = 0;
    const later = () => { clearTimeout(soon); soon = setTimeout(place, 120); };

    const draw = () => {
      if (!ours || !document.body) return;
      const down = navigator.onLine === false;
      const text = away ? (saved ? t(down ? 'offline' : 'unreachable').replace('{time}', () => clock(saved)) : down ? t('none') : '') : saved ? t('back') : '';
      if (!box) {
        kit.css('vk-offline-css', CSS);
        box = kit.el('div', 'vk-offline');
        box.setAttribute('role', 'status');
        const button = kit.el('button');
        button.type = 'button';
        button.addEventListener('click', () => location.reload());
        box.append(kit.el('span'), button);
        for (const name of ['resize', 'hashchange', 'popstate']) window.addEventListener(name, later);
        if (window.ResizeObserver) new ResizeObserver(later).observe(document.body);
      }
      const spot = document.querySelector('[data-vk="offline"]') || document.body;
      if (box.parentNode !== spot) spot.append(box);
      const [line, button] = box.children;
      if (line.textContent !== text) line.textContent = text;
      button.textContent = t('latest');
      button.hidden = away || !saved;
      box.classList.toggle('vk-offline-on', !!text);
      box.classList.toggle('vk-offline-fixed', !!text && spot === document.body);
      if (text && spot === document.body) kit.paint(box, '--vk-offline-paper', '--vk-offline-ink', true); else box.style.cssText = '';
      place();
      if (drawn !== `${away}${saved}`) {
        drawn = `${away}${saved}`;
        document.dispatchEvent(new CustomEvent('vk-offline', { detail: { on: away, saved: saved ? new Date(saved) : null } }));
      }
    };

    /** The app's own answer, past the worker: { status, said }, or {} when there is none within 8 s. */
    const reach = async () => {
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), 8000);
      try {
        const res = await fetch('/api/offline/on', { cache: 'no-store', signal: stop.signal });
        const text = await res.text(); // cut off halfway is no answer either
        let said = null;
        try { said = JSON.parse(text); } catch { /* a page: not this module */ }
        return { status: res.status, said };
      } catch { return {}; } finally { clearTimeout(timer); }
    };
    /** As the worker hears it: an app in trouble (5xx), or asked too often (429), has not said that this is turned off. */
    const stillOn = async () => {
      const { status, said } = await reach();
      return !status || status >= 500 || status === 429 ? null : status === 200 && Boolean(said && said.offline === true);
    };

    /** Ask whether the app can be reached: now, and every 15 s until it can. */
    let asked = 0;
    let next = 0;
    const check = async () => {
      const mine = asked += 1;
      clearTimeout(next);
      const { status } = await reach();
      if (mine !== asked) return;
      away = !status || status >= 500;
      if (away) next = setTimeout(check, 15000);
      else if (owed) { owed = false; post('hello', true); }
      draw();
    };

    /** The start page, this page, and its scripts, styles, fonts and icons. */
    const files = () => {
      const loaded = performance.getEntriesByType('resource').filter((r) => ['script', 'link', 'css'].includes(r.initiatorType)).map((r) => r.name);
      const icons = Array.from(document.querySelectorAll('link[rel~="icon"],link[rel="apple-touch-icon"],link[rel="manifest"]'), (n) => n.href);
      return [...new Set(['/', location.pathname + location.search, ...loaded, ...icons])];
    };
    /** Resolves once the worker answered, false when it could not do it or said nothing; at once when there is none. */
    const post = async (what, withFiles) => {
      // A page the worker does not run (a hard reload) finds the one from an earlier visit, also before it is registered again below.
      const at = sw && !sw.controller && !reg ? await sw.getRegistration().catch(() => null) : reg;
      const worker = sw && (sw.controller || (at && at.active));
      if (!worker) return true;
      const { port1, port2 } = new MessageChannel();
      return new Promise((done) => {
        port1.onmessage = (event) => { port1.close(); ours = true; done(event.data !== false); draw(); };
        setTimeout(done, 5000, false);
        const words = { lang: document.documentElement.lang || 'en', dir: getComputedStyle(document.documentElement).direction };
        for (const key of ['title', 'text', 'again', 'home']) words[key] = t(key);
        worker.postMessage({ vkOffline: what, files: withFiles ? files() : [], words }, [port2]);
      });
    };
    const clear = () => { owed = away; return post('clear', true); };

    window.vkOffline = {
      get on() { return away; },
      stillOn,
      clear,
      get words() { return own; },
      set words(w) { own = w || {}; draw(); if (ours) post('hello'); },
    };

    if (sw) {
      sw.addEventListener('message', (event) => {
        const said = event.data || {};
        if (said.vkOffline !== true) return;
        ours = true;
        const more = said.at && !saved;
        saved = said.at;
        if (more) { away = true; check(); } else if (!saved && away) check();
        draw();
      });
      // A page that loaded before this worker took over: it has not seen the page's files yet.
      sw.addEventListener('controllerchange', () => { if (sw.controller) post('hello', true); });
      for (const name of ['online', 'offline', 'visibilitychange']) (name === 'visibilitychange' ? document : window).addEventListener(name, () => { if (ours && (away || saved || name === 'offline')) check(); });
      // Someone signed out, or became someone else: what was kept for them goes.
      let whose = null;
      for (const name of ['vk-reset', 'vk-session', 'vk-sign-in']) document.addEventListener(name, () => {
        const before = whose;
        whose = kit.token();
        if (name === 'vk-reset' || (before && before !== whose)) clear();
      });
      kit.ready(() => {
        whose = kit.token();
        if (controlled) post('hello').then(() => { if (ours && navigator.onLine === false) check(); });
      });
      const start = () => sw.register('/sw.js').then((r) => { reg = r; if (!sw.controller && r.active) post('hello', true); }).catch(() => { /* refused here: the app works as before */ });
      if (document.readyState === 'complete') start(); else window.addEventListener('load', start);
    }
    kit.done();
  } catch (err) {
    console.error('[vk-features] offline:', err);
  }
})();
