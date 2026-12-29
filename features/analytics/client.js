// analytics, the page side: counts visits, and shows the owner a small chart.
// (What is counted and kept: features/analytics/server.js. No cookie is set.)
//
// With the flag on, every page load is counted, and so is each tap on an element
// that has data-screen="name" or data-go="name" (the tab bar, for one).
//
//   vkAnalytics.hit('checkout')    count a visit to a screen the app names itself
//   vkAnalytics.summary(30)        owner only: Promise of { days, totals, top, today }
//   vkAnalytics.mount(el)          draw the owner's chart inside el
//
// The chart shows by itself, to the owner only, in <div data-vk="analytics"></div>
// when the page has one, else under the starter's own owner section.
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
    const t = kit.words('analytics');

    const hit = (screen) => {
      const name = String(screen || location.pathname || '/').slice(0, 60);
      // Counting is never worth an error on screen: a refused or failed hit is dropped.
      return kit.send('POST', '/api/analytics/hit', { screen: name }).then(() => true, () => false);
    };
    const summary = (days) => kit.send('GET', `/api/analytics/summary?days=${Number(days) > 0 ? Math.floor(Number(days)) : 14}`);

    const CSS = '.vk-stats-nums{display:flex;gap:1.5rem;margin-block:.75rem}.vk-stats-num{display:flex;flex-direction:column}.vk-stats-num strong{font-size:1.75rem;font-weight:800;line-height:1.1;color:var(--fg,inherit)}.vk-stats-num span,.vk-stats-ends,.vk-stats-top span{font-size:var(--text-xs,.75rem);color:var(--mute,#767676)}.vk-stats-bars{display:flex;align-items:flex-end;gap:3px;block-size:4.5rem}.vk-stats-bars i{flex:1;min-block-size:2px;border-radius:3px;background:var(--accent,#4f46e5);opacity:.85}.vk-stats-ends{display:flex;justify-content:space-between;margin-block:.375rem .75rem}.vk-stats-top{display:flex;justify-content:space-between;gap:1rem;padding-block:.375rem;border-block-start:1px solid var(--border,#ddd);font-size:var(--text-sm,.875rem)}.vk-stats-top b{font-weight:600;overflow-wrap:anywhere}';

    const written = (n) => n.toLocaleString(kit.lang());
    /** A day of the server's (they are UTC) as the page's language writes it, in the digits of the numbers beside it. */
    const dated = (day) => new Intl.DateTimeFormat(kit.locale(), {
      day: 'numeric', month: 'short', timeZone: 'UTC', calendar: 'gregory', numberingSystem: new Intl.NumberFormat(kit.lang()).resolvedOptions().numberingSystem,
    }).format(new Date(day));
    const number = (label, value) => {
      const box = kit.el('div', 'vk-stats-num');
      box.append(kit.el('strong', '', written(value)), kit.el('span', '', label));
      return box;
    };
    const saidIn = new WeakMap(); // chart -> its numbers and the language it says them in
    const draw = (box, data) => {
      saidIn.set(box, { data, lang: kit.lang() });
      const days = Array.isArray(data.days) ? data.days : [];
      const totals = data.totals || {};
      box.replaceChildren(kit.el('h2', '', t('Visits')));
      box.append(kit.el('p', '', t({ one: 'The last day. Counted without cookies.', other: 'The last {n} days. Counted without cookies.' }, { n: days.length })));
      const nums = kit.el('div', 'vk-stats-nums');
      nums.append(number(t('Visits'), totals.visits || 0), number(t('Visitors'), totals.visitors || 0));
      box.append(nums);
      const most = Math.max(1, ...days.map((d) => d.visits || 0));
      const bars = kit.el('div', 'vk-stats-bars');
      bars.setAttribute('role', 'img');
      bars.setAttribute('aria-label', t('Visits a day, most {n}', { n: most }));
      for (const d of days) {
        const bar = kit.el('i');
        bar.style.blockSize = `${Math.round(((d.visits || 0) / most) * 100)}%`;
        bar.title = `${dated(d.day)}: ${written(d.visits || 0)}`;
        bars.append(bar);
      }
      box.append(bars);
      const ends = kit.el('div', 'vk-stats-ends');
      ends.append(kit.el('span', '', days.length ? dated(days[0].day) : ''), kit.el('span', '', t('Today')));
      box.append(ends);
      for (const row of Array.isArray(data.top) ? data.top : []) {
        const line = kit.el('div', 'vk-stats-top');
        const name = kit.el('b', '', row.screen);
        name.dir = 'auto';
        line.append(name, kit.el('span', '', written(row.visits)));
        box.append(line);
      }
    };
    const SPOT = '[data-vk="analytics"]';
    const drawnAt = new WeakMap(); // chart -> the session it was drawn in
    const reading = new WeakMap(); // spot -> the session it was last read for; a failed read stays, so it is not tried on every change
    let session = 0;    // counts the sessions ended
    let isOwner = false;
    let askedAs = null; // the token of the last owner check; null once a session ended
    let checks = 0;     // only the newest check's answer counts
    let own = null;     // our spot under the starter's own owner section

    /** Draw the owner's chart inside el. Resolves to true when it is drawn, false for anyone but the owner. */
    const mount = async (el) => {
      if (!el) return false;
      kit.css('vk-analytics-css', CSS);
      const as = session;
      reading.set(el, as);
      // Looked for after the read, not before: two calls at once share one chart.
      const drawn = () => el.querySelector(':scope > .vk-stats');
      try {
        const data = await summary(14);
        if (as !== session) return false; // the session this was asked in has ended
        let box = drawn();
        if (!box) {
          box = kit.el('article', 'card vk-stats');
          el.append(box);
        }
        draw(box, data);
        drawnAt.set(box, as);
        reading.delete(el);
        return true;
      } catch (err) {
        // Not the owner (any more): the chart goes. Any other failed read leaves what is drawn.
        const box = as === session && err && (err.status === 401 || err.status === 403) ? drawn() : null;
        if (box) box.remove();
        return false;
      }
    };

    window.vkAnalytics = { hit, summary, mount };

    // With no spot of the app's own, the chart goes right under the starter's own owner section.
    const place = () => {
      if ([...document.querySelectorAll(SPOT)].some((spot) => spot !== own)) { if (own) own.remove(); return; }
      if (own && own.isConnected) return;
      const after = document.getElementById('manage') || document.getElementById('inbox-section') || document.getElementById('owner-tools');
      if (!after || !after.parentNode) return;
      if (!own) { own = kit.el('div'); own.dataset.vk = 'analytics'; }
      after.after(own);
    };
    // A chart of an ended session goes, also from a spot that was out of the page then, and one in another language than the
    // page's says its numbers again. The owner's spots with none, drawn late or cleared by the app, are filled.
    const fill = () => {
      for (const box of document.querySelectorAll('.vk-stats')) {
        const said = saidIn.get(box);
        if (drawnAt.has(box) && drawnAt.get(box) !== session) box.remove();
        else if (said && said.lang !== kit.lang()) draw(box, said.data);
      }
      if (!isOwner) return;
      place();
      for (const spot of document.querySelectorAll(SPOT)) {
        if (reading.get(spot) !== session && !spot.querySelector(':scope > .vk-stats')) mount(spot);
      }
    };
    const askOwner = () => kit.send('GET', '/api/owner/me').then((me) => !!(me && me.owner), () => false);
    /** Ask who this is, unless nothing changed since the last ask. */
    const check = () => {
      const token = kit.token() || '';
      if (token === askedAs) return;
      // The first ask is shared with the other features; after a change its answer may be someone else's.
      const ask = askedAs === null && !session ? kit.owner() : askOwner();
      askedAs = token;
      checks += 1;
      const n = checks;
      ask.then((yes) => {
        if (n !== checks) return;
        if (!yes && isOwner) session += 1; // no longer the owner: the chart goes
        isOwner = yes;
        fill();
      });
    };
    // A session ended: its numbers go at once, before anyone knows who is here now.
    const end = () => { session += 1; askedAs = null; checks += 1; isOwner = false; fill(); };
    document.addEventListener('vk-reset', end);
    document.addEventListener('vk-sign-in', () => { end(); check(); });
    document.addEventListener('vk-session', check);
    document.addEventListener('vk-language', fill);

    // Each tap on a tab or a "go to" button is a visit to that screen.
    document.addEventListener('click', (event) => {
      const target = event.target && event.target.closest ? event.target.closest('[data-screen],[data-go]') : null;
      if (target) hit(target.dataset.screen || target.dataset.go);
    });

    kit.ready(() => {
      const active = document.querySelector('.tab.active[data-screen]');
      hit(active ? active.dataset.screen : location.pathname);
      new MutationObserver(fill).observe(document.body, { childList: true, subtree: true });
      check();
      fill(); // an answer that came before the page was there
    });
    kit.done();
  } catch (err) {
    console.error('[vk-features] analytics:', err);
  }
})();
