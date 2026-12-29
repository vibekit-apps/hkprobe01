// search: a box over a list that finds things by their words, as they are typed. It has no server side and keeps nothing.
//
// In the page, with no code: what has not got the words goes out of sight.
//
//   <div data-vk="search" data-list="#orders" data-label="Search orders"></div>
//   <ul id="orders">...</ul>          drawn by the app, now or later. The box itself stays outside what the app draws again
//
//   data-items="article"   the things in that list, when they are not simply its children: also when the list may hold a
//                          line of its own, as "Loading..." or "No orders yet". A part of the list with none of them
//                          left goes too, with its heading. For a table, data-list is its <tbody>
//   data-name="q"          the words stay in the page's address (?q=blue): there again after Back, and in a link. Each
//                          list its own name
//   On a thing itself, data-find="gift, ceramic" gives words it is found by that are not on the screen.
//   A filter of the app's own (paid, unpaid) hides with the `hidden` attribute: what it hides is not counted. One box for
//   a list. Only what is in the page is found: for a list with "Show more", or one kept on the server, use the code below.
//
// From the app's own code (vkSearch is there from the 'vk-features-ready' event on; app.js runs before it):
//
//   // 1. The page draws its own list. `change` gets the words, '' when they are gone; it answers how many are shown.
//   vkSearch.box(el, { label: 'Search recipes', name: 'q', change(words) {
//     const shown = recipes.filter((r) => vkSearch.has(`${r.title} ${r.tags.join(' ')}`, words));
//     draw(shown);
//     return shown.length;
//   } });
//
//   // 2. The list is on the server. `find` asks for it once the typing rests, and answers a promise. `show` draws the
//   //    answer (null when the words are gone: draw the usual list) and answers how many. A late answer to older words
//   //    is never shown, and one that failed says so with a "Try again".
//   vkSearch.box(el, { label: 'Search posts', find: (words) => api('GET', `/api/posts?find=${encodeURIComponent(words)}`),
//     show: (answer, words) => draw(answer ? answer.posts : posts) });
//
//   vkSearch.has(text, words)   is every word in the text? Capitals, accents and dashes make no difference; "mugs" finds "mug"
//   vkSearch.mount(root)        draw the data-vk="search" elements in root (those added later are drawn by themselves)
//
// box() returns { words, set(words), look() }: look() asks again with the same words, after the list has changed. Called
// again on the same el it takes the new options and keeps the words; null when el is not there. It answers with the words from the
// address first, so `change` or `find` runs at once when there are any.
//
// With words in it the box has the class vks-on, for a total of the page's own that then has to step aside.
// Colors: the text's own, --accent for the ring around the box, and --vk-search-line for its edge (else the text's own, softer).
// Words, for an app in another language: data-label, data-count="{n} found", data-none="Nothing found for \u201c{words}\u201d",
// data-clear="Clear", data-failed, data-again="Try again"; in code the same names without data-.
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

    const WORDS = { label: 'Search', count: '{n} found', none: 'Nothing found for “{words}”', clear: 'Clear', failed: 'The search did not work.', again: 'Try again' };
    const REST = 250; // ms without a letter before the server is asked
    const MOST = 100; // letters in the box
    const OUT = 'data-vk-out';

    // ── Is it in there? ──
    const PLAIN = { ß: 'ss', ø: 'o', ł: 'l', đ: 'd', æ: 'ae', œ: 'oe', ı: 'i', ς: 'σ', ة: 'ه', ى: 'ي' };
    /** Small letters, no accents: nor the vowel marks, hamzas and long strokes of Arabic, which few type. Its digits as ours. */
    const plain = (text) => String(text === undefined || text === null ? '' : text).normalize('NFKD').toLowerCase()
      .replace(/[\u0300-\u036f\u064b-\u065f\u0670\u0640\ufe0f]/g, '').replace(/[ßøłđæœıςةى]/g, (c) => PLAIN[c])
      .replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (c) => c.charCodeAt(0) & 15);
    const MARKS = /[\p{P}\p{Sc}\p{Sm}\p{Sk}]+/gu;
    /** "T-Shirt, $28.00" can be asked for as t-shirt, tshirt, t shirt, 28 and 28.00. */
    const hay = (text) => { const t = plain(text); return `${t.replace(MARKS, ' ')}\n${t.replace(MARKS, '')}`; };
    /** The word as typed, and as one of them when it may be the name for many. */
    const forms = (word) => {
      const all = [word];
      if (/^[a-z]{3,}s$/.test(word)) all.push(word.slice(0, -1));
      if (/^[a-z]+(ss|x|ch|sh|zz|to)es$/.test(word) && word.length > 4) all.push(word.slice(0, -2));
      if (/^[a-z]{2,}ies$/.test(word)) all.push(`${word.slice(0, -3)}y`);
      return all;
    };
    const asked = (words) => plain(words).split(/\s+/).map((w) => w.replace(MARKS, '')).filter(Boolean).map(forms);
    /** A phone number is found however it is written: "(555) 123-4567" by 5551234567. */
    const dialed = (t, word) => /^\d{7,}$/.test(word) && t.replace(/\D+/g, '').includes(word);
    const holds = (text, needs) => { const t = hay(text); return needs.every((word) => word.some((form) => t.includes(form)) || dialed(t, word[0])); };
    const has = (text, words) => holds(text, asked(words));

    // ── A list in the page ──
    const PRESSED = 'button:not(:disabled),[role="button"]';
    const labelOf = (button) => button.textContent.trim();
    /** The labels every thing has on a button ("Add to cart"): they tell no thing from another. */
    const sameOnAll = (things) => {
      const each = things.map((thing) => new Set([...thing.querySelectorAll(PRESSED)].map(labelOf).filter(Boolean))).filter((labels) => labels.size);
      return new Set(each.length > 1 ? [...each[0]].filter((label) => each.every((labels) => labels.has(label))) : []);
    };
    /** What a thing is found by: its text, what is typed or chosen in its fields, its pictures' descriptions, and its data-find. */
    const textOf = (thing, skip) => {
      const parts = [thing.dataset.find || ''];
      const walk = (node) => {
        for (const child of node.childNodes) {
          if (child.nodeType === 3) parts.push(child.data);
          else if (child.nodeType === 1 && /^select$/i.test(child.tagName)) {
            for (const option of child.selectedOptions) parts.push(` ${option.textContent} `);
          } else if (child.nodeType === 1 && !/^(script|style|template|noscript)$/i.test(child.tagName)) {
            if (skip && skip.size && child.matches(PRESSED) && skip.has(labelOf(child))) continue;
            // A box of its own (a paragraph, a cell) is a word of its own; a <b> in the middle of a word is not.
            const apart = !/^(a|b|bdi|em|i|mark|small|span|strong|sub|sup|u)$/i.test(child.tagName);
            if (apart) parts.push(' ');
            if (child.dataset && child.dataset.find) parts.push(` ${child.dataset.find} `);
            if (child.alt) parts.push(` ${child.alt} `);
            if (/^(input|textarea)$/i.test(child.tagName) && /^(text|textarea|search|email|tel|url|number)$/.test(child.type)) parts.push(` ${child.value} `);
            walk(child);
            if (apart) parts.push(' ');
          }
        }
      };
      walk(thing);
      return parts.join('');
    };
    const mark = (node, out) => { if (node.hasAttribute(OUT) !== out) node.toggleAttribute(OUT, out); };
    /**
     * Put out of sight what has not got the words, and answer how many are left; null while no thing in the list has a word
     * yet, so a list on its way, or one with only the page's own message, is left as it is, and while the app shows the box `el`
     * without its list. `o.out`: what is out of sight now.
     */
    const sift = (o, words, el) => {
      const list = document.querySelector(o.list);
      const needs = asked(words);
      const things = !list ? [] : o.items ? [...list.querySelectorAll(o.items)] : [...list.children];
      const skip = needs.length ? sameOnAll(things) : null;
      const texts = needs.length ? things.map((thing) => { const text = textOf(thing, skip); return text.trim() ? text : textOf(thing); }) : [];
      const waits = !list || (needs.length > 0 && !texts.some((text) => text.trim()));
      const stays = things.filter((thing, i) => waits || !needs.length || holds(texts[i], needs));
      /** What lies between the list and these things: a day, a kind, a thing with others in it. */
      const around = (some) => {
        const parts = new Set();
        for (const thing of some) for (let up = thing.parentElement; up && up !== list && list.contains(up) && !parts.has(up); up = up.parentElement) parts.add(up);
        return parts;
      };
      const kept = new Set([...stays, ...around(stays)]);
      const out = new Set(things.filter((thing) => !kept.has(thing)));
      for (const thing of things) mark(thing, out.has(thing));
      // What the app hides, or keeps in a part it hides, is not counted, nor does a heading stay for it.
      for (const part of around(stays)) mark(part, false); // so what still hides one is the app's own
      const hides = new Map();
      const hidden = (node) => {
        if (!hides.has(node)) hides.set(node, getComputedStyle(node).display === 'none' || (node.parentElement !== list && list.contains(node.parentElement) && hidden(node.parentElement)));
        return hides.get(node);
      };
      const seen = needs.length && !waits ? stays.filter((thing) => !hidden(thing)) : stays;
      const headed = around(seen);
      for (const part of around(things)) {
        if (things.includes(part)) continue;
        if (!headed.has(part)) out.add(part);
        mark(part, out.has(part));
      }
      // Also one that is in another list by now, unless the box of that list has put it out of sight.
      const elsewhere = (node) => [...boxes].some((one) => one.o !== o && one.o.out && one.o.out.has(node));
      for (const node of o.out || []) if (!out.has(node) && !elsewhere(node)) mark(node, false);
      o.out = out;
      let away = false;
      for (let up = needs.length ? list : null; up && !away && !up.contains(el); up = up.parentElement) away = getComputedStyle(up).display === 'none';
      return waits || away ? null : seen.length;
    };

    // ── The box ──
    const CSS = `[${OUT}]{display:none!important}
.vks{box-sizing:border-box;inline-size:100%;margin:0;text-align:start}
.vks [hidden]{display:none!important}
.vks .vks-in{position:relative;display:flex;align-items:center;box-sizing:border-box;min-block-size:2.75rem;margin:0;border:1px solid var(--vk-search-line,currentColor);border-radius:var(--vk-search-round,.75rem)}
@supports (color:color-mix(in srgb,red,red)){.vks .vks-in{border-color:var(--vk-search-line,color-mix(in srgb,currentColor 60%,transparent))}}
.vks .vks-in:focus-within{outline:2px solid var(--accent,currentColor);outline-offset:1px}
.vks svg{display:block;flex:none;inline-size:1.25rem;block-size:1.25rem;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round}
.vks .vks-in>svg{margin-inline-start:.75rem;opacity:.7}
.vks input.vks-words.vks-words{all:unset;box-sizing:border-box;flex:1;min-inline-size:0;block-size:2.75rem;padding-inline:.625rem;font:inherit;font-size:max(1rem,16px);line-height:1.25;text-align:start;color:inherit;-webkit-text-fill-color:currentColor;cursor:text}
.vks input.vks-words.vks-words::placeholder{color:inherit;opacity:.7;-webkit-text-fill-color:currentColor}
.vks input.vks-words::-webkit-search-decoration,.vks input.vks-words::-webkit-search-cancel-button{display:none;-webkit-appearance:none}
.vks .vks-n{flex:none;font-size:.875rem;opacity:.75;white-space:nowrap;font-variant-numeric:tabular-nums}
.vks button.vks-x.vks-x{all:unset;box-sizing:border-box;display:grid;place-items:center;flex:none;inline-size:2.75rem;block-size:2.75rem;border-radius:var(--vk-search-round,.75rem);color:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent}
.vks button.vks-again.vks-again{all:unset;box-sizing:border-box;min-block-size:2.75rem;padding-inline:.5rem;font-weight:700;text-decoration:underline;text-underline-offset:.2em;cursor:pointer}
.vks button.vks-x:focus-visible,.vks button.vks-again:focus-visible{outline:2px solid var(--accent,currentColor);outline-offset:-3px}
.vks p.vks-none.vks-none{margin:1rem 0 0;font-size:1rem;line-height:1.5;overflow-wrap:anywhere}
.vks p.vks-say.vks-say{position:absolute;inline-size:1px;block-size:1px;margin:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}`;
    const draw = (...paths) => {
      const NS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      for (const d of paths) svg.appendChild(document.createElementNS(NS, 'path')).setAttribute('d', d);
      return svg;
    };
    const inAddress = (name) => { try { return (new URLSearchParams(location.search).get(name) || '').slice(0, MOST); } catch { return ''; } };
    const known = new WeakMap(); // each element with a box in it, and what goes with it
    const boxes = new Set();     // those of them that are in the page

    /** Throws for a list that cannot be looked for (data-list="#2024"), before anything is drawn. */
    const right = (o) => { for (const at of [o.list, o.items]) if (at) document.querySelector(at); return o; };

    const make = (el, options) => {
      const o = right(Object.assign({}, WORDS, options));
      kit.css('vk-search-css', CSS);
      const root = kit.el('div', 'vks');
      const form = kit.el('form', 'vks-in');
      const input = Object.assign(kit.el('input', 'vks-words'), { type: 'search', autocomplete: 'off', spellcheck: false, enterKeyHint: 'search', maxLength: MOST });
      const count = kit.el('span', 'vks-n');
      const clear = kit.el('button', 'vks-x');
      const none = kit.el('p', 'vks-none');
      const said = kit.el('p', 'vks-say');
      form.setAttribute('role', 'search');
      count.setAttribute('aria-hidden', 'true');
      said.setAttribute('role', 'status');
      clear.type = 'button';
      clear.appendChild(draw('M6 6l12 12M18 6L6 18'));
      form.append(draw('M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13z', 'M15.5 15.5L20 20'), input, count, clear);
      root.append(form, none, said);

      let words = o.name ? inAddress(o.name).trim() : '';
      let turn = 0;      // counts the askings: an answer to an older one is not shown
      let resting = 0;   // the wait for the typing to rest
      let telling = 0;
      let shown = '';    // what `none` says
      let writing = 0;
      input.value = words;

      /** `text` for the eyes (empty: nothing), and, once the typing rests, `aloud` for a screen reader. */
      const tell = (n, text, aloud, again) => {
        const number = words && n ? o.count.replace('{n}', () => n) : '';
        if (count.textContent !== number) count.textContent = number;
        if (shown !== `${text}${again || ''}`) {
          shown = `${text}${again || ''}`;
          none.replaceChildren(text);
          if (again) {
            const button = kit.el('button', 'vks-again', o.again);
            button.type = 'button';
            button.addEventListener('click', () => { input.focus(); look(); });
            none.append(' ', button);
          }
        }
        none.hidden = !text;
        clearTimeout(telling);
        telling = setTimeout(() => { if (said.textContent !== aloud) said.textContent = aloud; }, 600);
      };
      const counted = (n) => {
        if (!words || typeof n !== 'number') return tell(0, '', '');
        const text = n ? '' : o.none.replace('{words}', () => words);
        return tell(n, text, n ? o.count.replace('{n}', () => n) : text);
      };
      const ask = async (mine) => {
        const now = words;
        form.setAttribute('aria-busy', 'true');
        try {
          const answer = await o.find(now);
          if (mine === turn) counted(o.show(answer, now));
        } catch (err) {
          // The app's own words when it said some (kit.send does), not those of a mistake in the code or of the browser.
          const own = err && err.name === 'Error' && err.message;
          if (!own) console.error('[vk-features] search:', err);
          if (mine === turn) tell(0, own || o.failed, own || o.failed, true);
        } finally {
          if (mine === turn) form.removeAttribute('aria-busy');
        }
      };
      /** The list as it should be for these words. */
      const look = (rest) => {
        clear.hidden = !words;
        root.classList.toggle('vks-on', !!words);
        clearTimeout(resting);
        const mine = ++turn;
        if (o.find) {
          if (words) resting = setTimeout(ask, rest || 0, mine);
          else { form.removeAttribute('aria-busy'); counted(o.show(null, '')); }
        } else if (o.change) counted(o.change(words));
        else if (o.list) counted(sift(o, words, el));
      };
      /** The words go in the address, so Back shows the same again. */
      const write = () => {
        clearTimeout(writing);
        writing = 0;
        if (!o.name || inAddress(o.name) === words) return;
        try {
          const url = new URL(location.href);
          if (words) url.searchParams.set(o.name, words); else url.searchParams.delete(o.name);
          history.replaceState(history.state, '', url);
        } catch { /* a page in a frame, or too many in a row: the words stay in the box */ }
      };
      const take = (text, rest) => {
        const now = String(text === undefined || text === null ? '' : text).slice(0, MOST).trim().replace(/\s+/g, ' ');
        if (now === words) return;
        words = now;
        said.textContent = ''; // "3 found" is said again for other words
        clearTimeout(writing);
        writing = setTimeout(write, 300);
        look(rest);
      };
      const set = (text) => { take(text); if (input.value.trim() !== words) input.value = words; };

      input.addEventListener('input', () => take(input.value, REST));
      input.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape' || !input.value || event.isComposing) return;
        event.preventDefault(); // the first Escape empties the box, and does not close the window it is in
        event.stopPropagation();
        input.value = '';
        take('');
      });
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        event.stopPropagation(); // nor does it send a form of the app's that the box may be in
        write();
        if (window.matchMedia && matchMedia('(pointer:coarse)').matches) input.blur(); // the keyboard goes, so the list can be seen
      });
      clear.addEventListener('click', () => { input.value = ''; take(''); input.focus(); });

      const say = () => {
        input.placeholder = o.label;
        input.setAttribute('aria-label', o.label);
        clear.setAttribute('aria-label', o.clear);
      };
      say();
      el.appendChild(root);
      const mine = {
        el, o,
        /** Drawn again: anything put in or taken out of the list since. */
        again: () => { if (o.list && !o.find && !o.change) counted(sift(o, words, el)); },
        /** The box is gone: what it had put out of sight is there again. */
        gone: () => { if (o.list && !o.find && !o.change && words) sift(o, '', el); },
        back: () => { if (o.name && inAddress(o.name) !== words) set(inAddress(o.name)); },
        write: () => { if (writing) write(); },
        api: { get words() { return words; }, set, look: () => look() },
        take: (next) => { Object.assign(o, right(next)); say(); look(); },
      };
      known.set(el, mine);
      boxes.add(mine);
      if (words || !(o.find || o.change)) look(); else clear.hidden = true;
      return mine;
    };

    /** The box el has, also when el was out of the page for a while. */
    const boxOf = (el) => {
      const there = known.get(el);
      if (!there || !el.querySelector('.vks')) return null;
      boxes.add(there);
      return there;
    };
    const box = (el, options) => {
      if (!el || !el.appendChild) return null;
      const there = boxOf(el);
      if (!there) return make(el, options).api;
      there.take(options || {});
      return there.api;
    };
    const wrong = new WeakSet(); // said once, and the page's other boxes go on
    const fromPage = (el) => {
      if (wrong.has(el) || boxOf(el)) return;
      const o = {};
      for (const key of ['list', 'items', 'name', ...Object.keys(WORDS)]) if (el.dataset[key]) o[key] = el.dataset[key];
      try {
        if (o.list) make(el, o); // without a list it is a place for the app's own code to fill
      } catch (err) {
        wrong.add(el);
        console.error('[vk-features] search:', err);
      }
    };
    const mount = (root) => {
      const el = root || document;
      if (el.matches && el.matches('[data-vk="search"]')) fromPage(el);
      for (const spot of el.querySelectorAll('[data-vk="search"]')) fromPage(spot);
    };
    window.vkSearch = { box, has, mount };

    window.addEventListener('popstate', () => { for (const one of boxes) one.back(); });
    // A thing found and tapped at once: its page opens before the address was written.
    document.addEventListener('click', () => { for (const one of boxes) one.write(); }, true);

    mount(document); // at once, so nothing moves down after the page is shown
    kit.ready(() => {
      const later = () => {
        for (const one of boxes) if (!one.el.isConnected) { boxes.delete(one); one.gone(); }
        mount(document);
        for (const one of boxes) one.again();
      };
      later(); // what the app drew since
      // At once, before the page is painted: a list drawn again never shows what was not asked for.
      new MutationObserver((changes) => {
        if (!changes.every((c) => (c.target.nodeType === 1 ? c.target : c.target.parentElement || document.body).closest('.vks'))) later();
      }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['hidden'] });
    });
    kit.done();
  } catch (err) {
    console.error('[vk-features] search:', err);
  }
})();
