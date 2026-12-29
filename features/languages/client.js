// languages, the page side: the app in the reader's own language. No server part.
//
// 1. Name the languages on every page's <html>, the app's own first:
//      <html lang="en" data-vk-languages="en es pl ar">
//    and put this in that page's <head>, after <meta charset>. It hides the page
//    until the words are in, only for a reader who is about to get another language
//    (en-US and en-GB count as one here, so that change happens in view):
//      <script>
//      (() => { try {
//        const codes = document.documentElement.getAttribute('data-vk-languages').split(/[\s,]+/).filter(Boolean);
//        const kind = (c) => { const l = new Intl.Locale(c).maximize(); return (l.language === 'no' ? 'nb' : l.language) + l.script; };
//        let saved = '';
//        try { saved = localStorage.getItem('vk-language'); } catch { /* storage is closed */ }
//        const next = [saved, ...navigator.languages].filter(Boolean).map(kind).find((k) => codes.some((c) => kind(c) === k));
//        if (!next || next === kind(codes[0])) return;
//        const wait = document.createElement('style');
//        wait.id = 'vk-languages-wait';
//        wait.append('body{visibility:hidden!important}');
//        document.head.append(wait);
//        setTimeout(() => wait.remove(), 2500); // shows anyway if the app's scripts never arrive
//      } catch { /* the page shows as written */ } })();
//      </script>
// 2. Write public/languages/<code>.json for each of them, the first one too:
//      { "title": "My recipes", "saved": "Saved {name}",
//        "count": { "one": "{n} recipe", "other": "{n} recipes" },
//        "vk.language": "Language", "vk.failed": "That language could not be loaded." }
//    A counted word has the forms its language uses (zero, one, two, few, many,
//    other), picked by n.
// 3. Mark the page, and keep the own-language words in it: they show if a file fails.
//      <h1 data-vk-t="title">My recipes</h1>
//      <input data-vk-t-placeholder="search" placeholder="Search">   also -title, -aria-label, -alt
//      <span data-vk="languages"></span>    a picker (draws nothing with one language)
//    data-vk-t replaces all of an element's text, so put it on an element that
//    holds only words (a <span> beside an icon). Elements added later are filled too.
//    Give an <option data-vk-t> a value="…": a form sends that, whatever it reads.
// 4. Words the app's code writes go through vkT, on elements with no data-vk-t:
//      vkT(key, { n: 3, name: 'Ana' }, 'own words')   the third shows when no file has the key
//    {holes} are put in as text; {n} is written the language's way.
// 5. Run `node features/languages/check.js` and fix all it lists before saying it is done.
//
// Example 1, a list the app draws. This file loads AFTER the app's own script and
// the words arrive later still, so draw again on both events:
//
//   function render() {
//     if (!window.vkT) return;
//     heading.textContent = vkT('count', { n: items.length }, '{n} recipes');
//     for (const r of items) row(r.name, vkFormat.date(r.createdAt), vkFormat.money(r.price, 'EUR'));
//   }
//   document.addEventListener('vk-features-ready', render);
//   document.addEventListener('vk-language', render);   // the first words, and each change
//
// Example 2, another feature's words: hand vkT's results to its `words` option,
// inside a function that runs on 'vk-language' as above:
//
//   vkCharts.draw('#weeks', { kind: 'bars', points, title: vkT('weeks', null, 'Minutes a week'),
//     words: { empty: vkT('nothing', null, 'Nothing to show yet') } });
//
// Also: vkLanguages.current, .list, .set('es') (kept as the person's choice),
// .name('es'), .mount(el). vkFormat.date / number(value, Intl options) and
// .money(value, currency, options) write them as the reader's own region does
// (British dates for an en-GB reader of `en`); the currency is the app's,
// whatever the language. The picker's border is --vk-languages-line.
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

    const WAIT = 800; // once this file runs, the longest the page stays hidden while its words load
    const GIVE_UP = 10000; // a language file not here by now counts as failed; the next press asks again
    const STORE = 'vk-language';
    const CODE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/; // it becomes part of a file's address
    const RTL = /^(Arab|Hebr|Thaa|Nkoo|Adlm|Rohg|Syrc)$/;
    const SLOTS = [['data-vk-t', null], ['data-vk-t-placeholder', 'placeholder'], ['data-vk-t-title', 'title'], ['data-vk-t-aria-label', 'aria-label'], ['data-vk-t-alt', 'alt']];
    const MARKED = SLOTS.map(([from]) => `[${from}]`).join();
    const SPOT = '[data-vk="languages"]';
    const root = document.documentElement;
    // Only readable while this file first runs: the files sit beside /vk-features.js, whatever page is open.
    const base = (document.currentScript && document.currentScript.src) || `${window.location.origin}/`;
    const list = [];
    for (const code of (root.getAttribute('data-vk-languages') || '').split(/[\s,]+/)) {
      if (CODE.test(code) && !list.some((c) => c.toLowerCase() === code.toLowerCase())) list.push(code);
    }
    const own = list[0] || '';
    let shown = own; // the language of the words on the page
    const words = new Map(); // code -> its file

    const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
    const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
    /** A code's language, script and region, with the likely ones filled in (zh-HK is written Hant). */
    const parts = (code) => {
      try {
        const l = new Intl.Locale(code).maximize();
        return { language: l.language === 'no' ? 'nb' : l.language, script: l.script || '', region: l.region || '' };
      } catch { return null; }
    };
    /** Is this code the wanted language, written the same way? */
    const alike = (want, code) => { const p = parts(code); return !!p && p.language === want.language && p.script === want.script; };
    const theirs = () => (navigator.languages && navigator.languages.length ? [...navigator.languages] : [navigator.language]);
    /** The app's language for one a person asks for, or ''. */
    const match = (wanted) => {
      const exact = list.find((c) => c.toLowerCase() === String(wanted).toLowerCase());
      const want = exact ? null : parts(wanted);
      if (!want) return exact || '';
      const near = list.filter((c) => alike(want, c));
      return near.find((c) => !/-([A-Za-z]{2}|\d{3})(-|$)/.test(c)) || near.find((c) => parts(c).region === want.region) || near[0] || '';
    };

    // ── Words, numbers and dates ──
    /** The shown language as this reader's own list has it, region and all, else the shown code. */
    const locale = () => {
      try {
        const code = shown || root.getAttribute('lang') || theirs()[0];
        const want = parts(code);
        return Intl.getCanonicalLocales((want && theirs().find((c) => alike(want, c))) || code)[0] || 'en';
      } catch { return 'en'; }
    };
    const number = (value, options) => {
      const x = Number(value);
      if (value === null || value === '' || !Number.isFinite(x)) return '';
      try { return new Intl.NumberFormat(locale(), options).format(x); } catch { return String(x); }
    };
    const money = (value, currency, options) => number(value, currency ? Object.assign({}, options, { style: 'currency', currency }) : options);
    const date = (value, options) => {
      // A bare day is that day here. new Date() would read it as UTC, a day early in the Americas.
      const day = typeof value === 'string' && /^(\d{4})-(\d\d)-(\d\d)$/.exec(value);
      const at = day ? new Date(+day[1], day[2] - 1, +day[3], 12) : new Date(value === null || value === '' ? NaN : value);
      if (Number.isNaN(at.getTime())) return '';
      try { return new Intl.DateTimeFormat(locale(), options).format(at); } catch { return ''; }
    };
    /** One file's entry as text, or null when it cannot be used. */
    const form = (entry, n, code) => {
      let text = entry;
      if (isMap(entry)) {
        let kind = 'other';
        if (n !== undefined && n !== null && Number.isFinite(Number(n))) {
          if (Number(n) === 0 && entry.zero) kind = 'zero';
          else try { kind = new Intl.PluralRules(code).select(Number(n)); } catch { /* other */ }
        }
        text = entry[kind] || entry.other;
      }
      return typeof text === 'string' && text.trim() ? text : null;
    };
    /** The shown language's words, else the app's own, else null. */
    const lookup = (key, n) => {
      for (const code of [shown, own]) {
        const file = words.get(code);
        const text = file && has(file, key) ? form(file[key], n, code) : null;
        if (text !== null) return text;
      }
      return null;
    };
    const t = (key, holes, fallback) => {
      const values = holes || {};
      const found = lookup(String(key), values.n);
      const text = found !== null ? found : typeof fallback === 'string' ? fallback : ''; // never the key
      return text.replace(/\{(\w+)\}/g, (all, name) => {
        if (!has(values, name) || values[name] === null || values[name] === undefined) return all;
        return name === 'n' && typeof values.n === 'number' ? number(values.n) : String(values[name]);
      });
    };

    // ── The page ──
    const kept = new WeakMap(); // element -> per attribute, { key, page: what the page itself had there }
    const warned = new Set();
    const fillOne = (node) => {
      for (const [from, to] of SLOTS) {
        const key = node.getAttribute(from);
        if (!key) continue;
        if (!to) {
          if (/^(script|style)$/i.test(node.localName)) continue;
          if (node.firstElementChild) {
            if (!warned.has(key)) console.warn(`[vk-features] languages: data-vk-t="${key}" is on an element with elements inside, so it is left alone. Put it on one that holds only words.`);
            warned.add(key);
            continue;
          }
        }
        const now = to ? node.getAttribute(to) : node.textContent;
        let held = kept.get(node);
        if (!held) kept.set(node, (held = {}));
        // An element given another key has no page words for it: with none in a file, what is there stays.
        if (!held[from]) held[from] = { key, page: now };
        else if (held[from].key !== key) held[from] = { key, page: undefined };
        const found = lookup(key);
        const text = found !== null ? found : held[from].page;
        if (text === undefined || text === now) continue;
        if (!to) {
          // An option with no value sends its words, so it keeps the ones the page wrote.
          if (node.localName === 'option' && !node.hasAttribute('value')) node.setAttribute('value', node.value);
          node.textContent = text;
        } else if (text === null) node.removeAttribute(to);
        else node.setAttribute(to, text);
      }
    };

    /** A language's name in that language. */
    const name = (code) => {
      try {
        const word = new Intl.DisplayNames([code], { type: 'language' }).of(code);
        if (word) return word.charAt(0).toLocaleUpperCase(code) + word.slice(1);
      } catch { /* an older browser shows the code */ }
      return String(code);
    };
    const label = (select) => select.setAttribute('aria-label', t('vk.language', null, 'Language'));
    const picker = () => {
      kit.css('vk-languages-css', 'select.vk-languages.vk-languages{box-sizing:border-box;appearance:auto;font:inherit;color:currentColor;background:transparent;border:1px solid var(--vk-languages-line,currentColor);border-radius:.625rem;inline-size:auto;max-inline-size:100%;min-inline-size:2.75rem;min-block-size:2.75rem;margin:0;padding-block:0;padding-inline:.75rem;cursor:pointer}select.vk-languages option{color:CanvasText;background:Canvas}select.vk-languages.vk-languages:focus-visible{outline:2px solid var(--accent,currentColor);outline-offset:2px}');
      const select = kit.el('select', 'vk-languages');
      select.setAttribute('translate', 'no');
      for (const code of list) {
        const option = kit.el('option', '', name(code));
        option.value = code;
        option.setAttribute('lang', code);
        select.appendChild(option);
      }
      select.value = shown;
      label(select);
      select.addEventListener('change', () => set(select.value));
      return select;
    };
    const spot = (node) => {
      if (list.length > 1 && !node.querySelector('select.vk-languages')) node.appendChild(picker());
    };
    const each = (node, selector, fn) => {
      if (node.matches && node.matches(selector)) fn(node);
      for (const found of node.querySelectorAll(selector)) fn(found);
    };
    const fill = (node) => {
      each(node, MARKED, fillOne);
      each(node, SPOT, spot);
    };
    // Our own writes add only text, and set none of the attributes watched, so this never wakes itself.
    const watch = () => new window.MutationObserver((records) => {
      for (const record of records) {
        if (record.type === 'attributes') {
          fillOne(record.target);
          if (record.target.matches(SPOT)) spot(record.target);
          continue;
        }
        for (const node of record.addedNodes) if (node.nodeType === 1 && node.isConnected) fill(node);
      }
    }).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: [...SLOTS.map(([from]) => from), 'data-vk'] });

    // ── Loading and choosing ──
    const reads = new Map();
    const read = (code) => {
      if (!reads.has(code)) {
        let timer = 0;
        const late = new Promise((resolve) => { timer = setTimeout(resolve, GIVE_UP, null); });
        const came = fetch(new URL(`languages/${code}.json`, base).href, { cache: 'no-cache' })
          .then((res) => (res.ok ? res.json() : null))
          .then((file) => (isMap(file) ? file : null), () => null);
        reads.set(code, Promise.race([came, late]).then((file) => {
          clearTimeout(timer);
          if (file) words.set(code, file);
          else {
            reads.delete(code); // asked for again on the next press
            console.warn(`[vk-features] languages: languages/${code}.json is missing, too slow or not a JSON object`);
          }
          return file;
        }));
      }
      return reads.get(code);
    };
    const apply = (code) => {
      shown = code;
      root.setAttribute('lang', code);
      root.setAttribute('dir', RTL.test((parts(code) || {}).script) ? 'rtl' : 'ltr');
      fill(root);
      for (const select of document.querySelectorAll('select.vk-languages')) {
        select.value = code;
        label(select);
      }
      document.dispatchEvent(new CustomEvent('vk-language', { detail: { language: code } }));
    };
    const reveal = () => {
      const style = document.getElementById('vk-languages-wait');
      if (style) style.remove();
    };
    const parsed = new Promise((resolve) => kit.ready(resolve));
    let asks = 0;
    let latest = Promise.resolve(shown);
    const go = (code, pressed, tell = pressed) => {
      const ask = ++asks;
      const mine = read(own); // for what the chosen file lacks; a chosen file that has arrived does not wait for it
      latest = Promise.all([read(code), parsed]).then(async ([file]) => {
        if (!file) await mine; // the page keeps its language, and says so in it
        if (ask !== asks) return latest; // another was pressed meanwhile: the last one wins
        const ok = !!file || code === own;
        apply(ok ? code : shown); // a press that fails leaves the page in the language it was in
        reveal();
        if (!words.has(own)) mine.then((came) => { if (came && ask === asks) apply(shown); });
        if (pressed && ok) try { localStorage.setItem(STORE, code); } catch { /* storage is closed: the choice lasts while this page is open */ }
        if (tell && !ok) kit.say(t('vk.failed', null, 'That language could not be loaded.'), true);
        return shown;
      });
      return latest;
    };
    const set = (code) => {
      const found = match(code);
      return found ? go(found, true) : latest;
    };

    window.vkT = t;
    window.vkFormat = { date, number, money };
    window.vkLanguages = {
      list: list.slice(), set, name,
      mount: (el) => { if (list.length) fill(el || root); },
      get current() { return shown; },
      get ready() { return latest; },
    };

    if (list.length) {
      let saved = '';
      try { saved = localStorage.getItem(STORE) || ''; } catch { /* storage is closed */ }
      const first = [saved, ...theirs()].map((wanted) => wanted && match(wanted)).find(Boolean) || own;
      // Only the script in the page's <head> hides it (step 1 above): hidden from here,
      // after it has painted, the page would blink. This file only shows it again.
      setTimeout(reveal, WAIT);
      go(first, false, !!saved && match(saved) === first); // their own choice is missed; a guess is not
      kit.ready(() => {
        fill(root);
        watch();
      });
    }
    kit.done();
  } catch (err) {
    console.error('[vk-features] languages:', err);
  }
})();
