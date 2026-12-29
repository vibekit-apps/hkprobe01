// favorites, the page side: a heart on anything, kept for each person.
// (Server side and what is saved: features/favorites/server.js.)
//
// In the page, with no code at all:
//
//   <span data-vk="favorites" data-id="recipe-12"></span>    a heart button is put here
//
// A screen reader reads it as "Favorite". With many hearts on a page, say which thing each is
// for (it is not shown): data-name="Blue mug" is read as "Favorite: Blue mug".
//
// From the app's own code:
//
//   vkFavorites.button(id, name)   a ready heart <button> to place anywhere (the name is optional)
//   vkFavorites.mount(el)          fill el, and every data-vk="favorites" inside it, with hearts
//   vkFavorites.toggle(id)         save or drop it; resolves to true when it is now saved
//   vkFavorites.toggle(id, true)   save it whatever it was (false drops it)
//   vkFavorites.has(id)            true or false, straight away
//   vkFavorites.list()             Promise of every saved id, oldest first. When they could not be read it gives
//                                  the ones known here, which can be none, and the next call reads again
//   vkFavorites.list({ strict: true })   the same, but then it rejects, with a message to show. A page that
//                                  lists what was saved asks this way, so "Nothing saved yet" is never a guess
//   vkFavorites.list({ strict: true, fresh: true })   read again now, though this page has the list already: for a
//                                  view opened more than once, as something may be saved on another device meanwhile
//   document.addEventListener('vk-favorites', (e) => e.detail.ids)   after each change
//
// An id is any name the app gives a thing, up to 200 characters. A signed-in
// person's favorites follow their account (500 of them); anyone else's stay with this device
// (4 KB: about 100 ids as long as a UUID, or 200 short names). Past that the oldest goes.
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

    const t = kit.words('favorites');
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
    const call = (method, path, body) => kit.send(method, path, body, { 'X-VK-Device': device() });

    // Who a call is made as: the session's token, or '' for this device's own list.
    // Every call is sent with the token of that moment, so the token at the start of
    // a call says whose list its answer is.
    const who = () => kit.token() || '';

    let ids = new Set();  // what the hearts show: `held`, with the `waiting` choices made in it
    let held = new Set(); // what the server last said is saved
    let waiting = [];     // the choices it has not answered yet, { key, want }, in the order they were made
    let line = Promise.resolve(); // they are sent one after another, so the last one made is the one that stays
    let shown = who();    // whose list this is
    let turn = 0;         // counts the times it became someone else's
    let loading = null;   // the newest read of that list
    let asks = 0;         // counts the calls, in the order they were made
    let applied = 0;      // the call whose answer `held` is

    const paint = (button) => {
      const on = ids.has(button.dataset.vkId);
      // Only when it differs: writing it changes the page, which is watched.
      if (button.getAttribute('aria-pressed') === String(on)) return;
      button.setAttribute('aria-pressed', on ? 'true' : 'false');
      button.textContent = on ? '♥' : '♡';
    };
    const changed = () => {
      ids = new Set(held);
      for (const { key, want } of waiting) if (want) ids.add(key); else ids.delete(key);
      for (const button of document.querySelectorAll('button.vk-heart')) paint(button);
      document.dispatchEvent(new CustomEvent('vk-favorites', { detail: { ids: [...ids] } }));
    };
    const idsOf = (data) => new Set(Array.isArray(data && data.ids) ? data.ids : []);
    /** What is kept here is nobody's any more: the hearts, the choices not sent yet, and every answer still on its way. */
    const clear = () => {
      turn += 1;
      held = new Set();
      waiting = [];
      applied = asks;
    };
    /** The server said no to a call made as `as`. Is it that this session is over? Then its hearts do not stay up, and the next list() asks again. */
    const ended = (as, err) => {
      if (!as || err.status !== 401) return;
      const any = held.size || waiting.length;
      loading = null;
      clear();
      if (any) changed(); // not told when there was nothing: a page may ask for the list each time it is told
    };
    // An answer can come back after the person signed in or out, or after a later
    // call's answer. It is used only when it was asked as the person here now
    // (otherwise it is someone else's list) and no later call is already shown.
    const load = () => {
      const as = who();
      if (as !== shown) {
        // Someone else is here now: the last person's hearts go at once, before the answer.
        shown = as;
        clear();
        changed();
      }
      const n = ++asks;
      const mine = call('GET', '/api/favorites/list').then((data) => {
        if (as !== who()) return read();
        if (n > applied) {
          applied = n;
          held = idsOf(data);
          changed();
        }
        return loading && loading !== mine ? loading : [...ids]; // a newer read is on its way: its answer is the one to give
      }, (err) => {
        if (as !== who()) return read();
        ended(as, err);
        if (loading && loading !== mine) return loading;
        loading = null; // the next list() reads again
        throw err;
      });
      loading = mine;
      mine.catch(() => {}); // told to whoever asks with strict
      return mine;
    };

    const has = (id) => ids.has(String(id));
    const read = () => (loading && who() === shown ? loading : load());
    // What is saved now: a choice made since the list was read is in it, or out of it.
    const list = ({ strict, fresh } = {}) => (fresh ? load() : read()).then(() => [...ids], (err) => {
      if (strict) throw err;
      return [...ids];
    });
    /**
     * Send one choice, in its turn. One made by somebody who has left since is not sent: it would go into the next
     * person's list. Nor when they are back by now: it went off the screen as they left.
     */
    const save = async (choice, as, then) => {
      const { key, want } = choice;
      let failed = null;
      let crossed = false;
      let late = false;
      if (as === who() && then === turn) {
        const n = ++asks;
        try {
          const data = await call('POST', '/api/favorites/toggle', { id: key, on: want });
          late = then !== turn; // the hearts were cleared while it was on its way: what it says is not shown, the list is read again
          if (as === who() && !late) {
            // A read asked for after this went out may have the list from before it was saved, whichever of the two is
            // answered first. So this answer's list is the one shown, no such read is used from here on, and the list is
            // read again.
            crossed = asks > n;
            held = idsOf(data);
            applied = asks;
          }
        } catch (err) {
          failed = err;
          if (as === who()) ended(as, err);
        }
      }
      if (late && as === who()) load();
      if (late || as !== who()) return (await list()).includes(key);
      waiting = waiting.filter((c) => c !== choice);
      if (failed) kit.say(failed.message, true);
      if (then === turn) changed(); // else it was cleared with the rest, and the page has been told
      if (crossed) load();
      return ids.has(key);
    };
    const toggle = (id, on) => {
      const key = String(id);
      const as = who();
      if (as !== shown) load(); // start from this person's list (empty until it is read), never the last person's
      const choice = { key, want: typeof on === 'boolean' ? on : !ids.has(key) };
      waiting.push(choice);
      changed(); // shown at once, then put right if the server says otherwise
      const then = turn;
      const saved = line.then(() => save(choice, as, then));
      line = saved.catch(() => {});
      return saved;
    };

    const labels = new WeakMap(); // heart -> { thing, text }: what it is for, and the label last put on it here
    const say = (heart, thing) => {
      const text = thing ? t('Favorite: {name}', { name: thing }) : t('Favorite');
      heart.setAttribute('aria-label', text);
      labels.set(heart, { thing, text });
    };
    /** Say which thing a heart is for. No name: it stays as it was, in the page's language now. A label the app wrote on it itself is left alone. */
    const label = (heart, name) => {
      const thing = typeof name === 'string' ? name.trim() : '';
      const last = labels.get(heart);
      if (last && last.text !== heart.getAttribute('aria-label')) return heart;
      if (thing) say(heart, thing);
      else if (last) say(heart, last.thing);
      return heart;
    };
    const button = (id, name) => {
      kit.css('vk-favorites-css', 'button.vk-heart.vk-heart{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;flex:none;inline-size:2.75rem;block-size:2.75rem;border-radius:50%;font-size:1.5rem;line-height:1;color:var(--mute,#767676);cursor:pointer;-webkit-tap-highlight-color:transparent;transition:transform .12s ease}button.vk-heart.vk-heart[aria-pressed="true"]{color:var(--accent,#e0245e)}button.vk-heart.vk-heart:active{transform:scale(.88)}button.vk-heart.vk-heart:focus-visible{outline:2px solid var(--accent,#e0245e);outline-offset:2px}');
      const heart = kit.el('button', 'vk-heart');
      heart.type = 'button';
      heart.dataset.vkId = String(id);
      say(heart, '');
      heart.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation(); // a heart inside a row or a link does not also open it
        toggle(heart.dataset.vkId);
      });
      paint(heart);
      return label(heart, name);
    };
    const fill = (spot) => {
      const { id, name } = spot.dataset;
      if (!id) return;
      const there = spot.querySelector('button.vk-heart');
      if (there) label(there, name); else spot.appendChild(button(id, name));
    };
    const mount = (root) => {
      const el = root || document;
      if (el.matches && el.matches('[data-vk="favorites"]')) fill(el);
      for (const spot of el.querySelectorAll('[data-vk="favorites"][data-id]')) fill(spot);
      for (const heart of el.querySelectorAll('button.vk-heart')) paint(label(heart)); // one back from being away
    };

    window.vkFavorites = { has, list, toggle, button, mount };

    // A sign-in or sign-out changes whose list this is. ('vk-reset' is the mobile
    // starter's "the session just ended": the hearts go then, not when it next knows who is here.)
    for (const name of ['vk-session', 'vk-sign-in', 'vk-reset']) document.addEventListener(name, () => { load(); });
    document.addEventListener('vk-language', () => mount(document)); // the page speaks another language now, and so do the hearts
    kit.ready(() => {
      mount(document);
      // A spot the app draws later is filled too.
      new MutationObserver(() => mount(document)).observe(document.body, { childList: true, subtree: true });
      load();
    });
    kit.done();
  } catch (err) {
    console.error('[vk-features] favorites:', err);
  }
})();
