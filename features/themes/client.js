// themes, the page side: dark mode and color sets a person picks for themselves.
// Kept on their device. No server part, no account, no request.
//
// 1. Every color of the app is a CSS variable under :root, and that is the app's own
//    look. Each other look gives the same variables other values, in the app's stylesheet
//    (inside @media screen, so a printed page keeps the app's own colors):
//      :root { --bg: #fdf8f1; --fg: #2b211a; --accent: #a8431f; --on-accent: #ffffff }
//      @media screen {
//        :root[data-look="dark"] { --bg: #17120e; --fg: #f4e9dd; --accent: #ffab85; --on-accent: #2a1206 }
//        :root[data-look="sea"]  { --bg: #eef7f8; --fg: #10282d; --accent: #0b6470; --on-accent: #ffffff }
//      }
// 2. Name the looks on every page's <html>, the app's own FIRST:
//      <html lang="en" data-vk-themes="light: Light, #fdf8f1, #a8431f; dark: Dark, #17120e, #ffab85, dark; sea: Sea glass, #eef7f8, #0b6470">
//    Each is `id: Name, #page color, #accent color`, with `, dark` after a dark one and `;`
//    between two. The colors draw the little circle beside the name. The phone's top bar takes the
//    page color; where the app has a colored header, give each look its header's color as a third
//    one, and the bar takes that: `dark: Dark, #17120e, #ffab85, #2a1a12, dark`. The app's own look
//    keeps the <meta name="theme-color"> it has. An id is small letters, digits and dashes; `phone`,
//    `label` and `off` are taken. "Same as my phone" adds itself when there is a light look and a dark one:
//    it shows the first of each. Everybody starts in the app's own look; if the owner wants
//    otherwise, add data-vk-themes-start="phone" (or a look's id).
// 3. Put this in every page's <head>, after <meta charset> and before the stylesheet. It sets the
//    look before anything is drawn, so a dark page never flashes white:
//      <script>
//      (() => { try {
//        const root = document.documentElement;
//        const looks = root.getAttribute('data-vk-themes').split(';').map((l) => l.split(/[:,]/).map((p) => p.trim())).filter((l) => l[1]);
//        const start = root.getAttribute('data-vk-themes-start');
//        const dark = (l) => l.includes('dark', 2);
//        const phone = () => looks.some(dark) && !looks.every(dark) && looks.find((l) => dark(l) === matchMedia('(prefers-color-scheme: dark)').matches);
//        const pick = (id) => (id === 'phone' ? phone() : looks.find((l) => l[0] === id));
//        let saved = '';
//        try { saved = localStorage.getItem('vk-look'); } catch { /* storage is closed */ }
//        const look = saved === 'off' ? looks[0] : pick(saved) || pick(start) || looks[0];
//        const theme = root.getAttribute('data-theme');
//        const was = ['getPropertyValue', 'getPropertyPriority'].map((of) => root.style[of]('color-scheme')); // the app's own, written on <html>, for the way back
//        const bar = document.createElement('meta');
//        if (look !== looks[0]) {
//          const scheme = dark(look) ? 'dark' : 'light';
//          root.setAttribute('data-look', look[0]);
//          root.dataset.vkScheme = JSON.stringify(was);
//          root.style.setProperty('color-scheme', scheme, 'important');
//          if (/^(dark|light)$/.test(theme)) { root.dataset.vkTheme = theme; root.setAttribute('data-theme', scheme); }
//          bar.id = 'vk-look-bar';
//          bar.name = 'theme-color';
//          const [page = '', , top = page] = look.slice(2).filter((p) => /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(p));
//          bar.content = top;
//          if (bar.content) document.head.prepend(bar);
//        }
//        document.addEventListener('DOMContentLoaded', () => { // the switch is off now: the app's own look again
//          if (!window.vkFeatures || window.vkFeatures.includes('themes')) return;
//          try { if (start) localStorage.setItem('vk-look', 'off'); else localStorage.removeItem('vk-look'); } catch { /* storage is closed */ }
//          if (look === looks[0]) return;
//          root.removeAttribute('data-look');
//          root.style.setProperty('color-scheme', ...was);
//          if (theme) root.setAttribute('data-theme', theme);
//          bar.remove();
//          document.dispatchEvent(new Event('vk-look'));
//        });
//      } catch { /* the app's own look */ } })();
//      </script>
//    A page whose Content-Security-Policy refuses scripts written in it: save the same lines as
//    public/look.js and load that in the same place, <script src="/look.js"></script>, no defer.
// 4. Where a person would look for it (the app's settings or menu):
//      <span data-vk="themes"></span>    the picker (draws nothing with one look); drawn later is fine
//    An app that has a light and dark button of its own: take the button out, with the script that
//    keeps its choice, and make its two sides two looks. Both at once would undo each other.
//
// To add a color set: one more :root[data-look="<id>"] block with EVERY color variable in it,
// and one more entry on <html>, on every page. Nothing else.
//
// The rule for every look: text has a contrast of 4.5:1 with what is behind it, and 3:1 is
// enough for large text (24px, or 19px bold) and for lines and icons that carry meaning. Check
// the text on buttons, on cards, in fields, the grey text, the errors and the disabled ones too.
//
// Then look at each look for what does not follow by itself: a color written in a rule or a
// script instead of a variable, white boxes behind pictures, shadows, a drawing. Photos and logos
// keep their colors. A canvas or a chart drawn by code reads the variables when it draws, and
// draws again when the look changes:
//   const color = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
//   document.addEventListener('vk-look', draw);
//
// This also sets `color-scheme` (fields, scroll bars and date pickers go dark with the page) and,
// on a page that already has data-theme="dark" or "light" on <html> (Pico), that too, so Pico's
// own colors follow. In the app's own look none of this is set: the page is as the app wrote it.
//
// For an app that draws its own picker: vkThemes.list (each { id, name, dark, page, accent, bar },
// "phone" among them), .choice (what was picked), .current (the look on the page), .dark,
// .set('sea') (false if there is no such look). 'vk-look' on document tells of every change,
// from another tab or the phone too.
// In other languages: "Look", "Same as my phone" and the names Light, Dark and Sea glass come in the page's
// language by themselves, in .list too. Any other name is the app's own word and stays as it is on <html>. To say
// it, or one of ours, in another way: vkThemes.words({ label: 'Aspecto', phone: 'Igual que mi teléfono', plum: 'Ciruela' }),
// a look's name by its id. What the app gives there wins in every language, so an app with more than one gives it
// again on 'vk-language'. The picker takes --accent, --border and --radius if the app has them;
// --vk-themes-line is the line round each button.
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

    const t = kit.words('themes');
    const STORE = 'vk-look';
    const PHONE = 'phone';
    const SPOT = '[data-vk="themes"]';
    const root = document.documentElement;
    // Read the way the script in <head> reads it (step 3 above): the two must agree.
    const looks = (root.getAttribute('data-vk-themes') || '').split(';').map((entry) => {
      const [id, name, ...more] = entry.split(/[:,]/).map((part) => part.trim());
      const colors = more.filter((part) => /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(part));
      const [page, accent, bar = page] = colors;
      const odd = (name || id) && (!name || !/^(?!(phone|label|off)$)[a-z][a-z0-9-]*$/.test(id) || !page || colors.length > 3 || more.some((part) => part !== 'dark' && !colors.includes(part)));
      if (odd) console.warn(`[vk-features] themes: "${entry.trim()}" in data-vk-themes should read "id: Name, #page color, #accent color", then a colored header's own color if there is one, with ", dark" after a dark one.`);
      return { id, name, page, accent, bar, dark: more.includes('dark') };
    }).filter((look) => look.name);
    const own = looks[0];
    const both = looks.some((look) => look.dark) && !looks.every((look) => look.dark);
    const night = typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : { matches: false };

    // The app's own of both: the lines in <head> kept them when they changed them.
    const scheme0 = root.dataset.vkScheme ? JSON.parse(root.dataset.vkScheme) : ['getPropertyValue', 'getPropertyPriority'].map((of) => root.style[of]('color-scheme'));
    const theme0 = root.dataset.vkTheme ?? root.getAttribute('data-theme');
    let choice = ''; // what the person picked, or ''
    let saves = true; // false while storage refuses: the choice then lasts as long as the page
    const recall = () => {
      if (!saves) return;
      try { choice = localStorage.getItem(STORE) || ''; } catch { saves = false; }
    };
    const known = (id) => (id === PHONE ? both : looks.some((look) => look.id === id));
    /** What counts now: their choice, else what the app starts with, else its own look. */
    const chosen = () => [choice, root.getAttribute('data-vk-themes-start')].find(known) || own.id;
    const find = (id) => looks.find((look) => (id === PHONE ? look.dark === night.matches : look.id === id));

    // ── The page ──
    let told = '';
    const show = () => {
      const look = find(chosen());
      const was = root.getAttribute('data-look') || own.id;
      const scheme = look.dark ? 'dark' : 'light';
      if (look !== own || was !== own.id) {
        root.style.setProperty('color-scheme', ...(look === own ? scheme0 : [scheme, 'important']));
        if (/^(dark|light)$/.test(theme0)) root.setAttribute('data-theme', look === own ? theme0 : scheme);
      }
      if (look === own) root.removeAttribute('data-look'); else root.setAttribute('data-look', look.id);
      // The first theme-color of a page is the one that counts, so ours goes before the app's, which stays as it is.
      let bar = document.getElementById('vk-look-bar');
      if (look === own || !look.page) { if (bar) bar.remove(); } else {
        if (!bar) {
          bar = kit.el('meta');
          bar.id = 'vk-look-bar';
          bar.name = 'theme-color';
          document.head.prepend(bar);
        }
        bar.content = look.bar;
      }
      mark();
      const state = `${chosen()} ${look.id}`;
      const news = look.id !== was || (told && told !== state);
      told = state;
      if (news) document.dispatchEvent(new Event('vk-look'));
    };
    const set = (id) => {
      if (!known(id)) return false;
      choice = id;
      try { localStorage.setItem(STORE, id); saves = true; } catch { saves = false; }
      show();
      return true;
    };

    // ── The picker ──
    const words = {}; // what the app calls them: vkThemes.words()
    const has = (all, key) => Object.prototype.hasOwnProperty.call(all, key);
    // The names the manual above gives. Any other name on <html> is the app's own word.
    const OURS = { Light: () => t('Light'), Dark: () => t('Dark'), 'Sea glass': () => t('Sea glass') };
    const labelOf = () => (has(words, 'label') ? words.label : t('Look'));
    const nameOf = (id) => {
      if (has(words, id)) return words[id];
      if (id === PHONE) return t('Same as my phone');
      const { name } = find(id);
      return has(OURS, name) ? OURS[name]() : name;
    };
    /** Every choice in the app's order, "Same as my phone" after the two looks it goes between. */
    const choices = () => {
      const ids = looks.map((look) => look.id);
      if (both) ids.splice(Math.max(looks.findIndex((look) => look.dark), looks.findIndex((look) => !look.dark)) + 1, 0, PHONE);
      return ids;
    };
    const paper = (look) => look.page || (look.dark ? '#111111' : '#ffffff');
    const swatch = (id) => {
      const node = kit.el('span', 'vk-look-swatch');
      const [a, b] = id === PHONE ? [false, true].map((dark) => paper(looks.find((look) => look.dark === dark))) : [paper(find(id)), find(id).accent || paper(find(id))];
      node.style.backgroundImage = `linear-gradient(135deg, ${a} 50%, ${b} 50%)`;
      node.setAttribute('aria-hidden', 'true');
      return node;
    };
    const mark = () => {
      for (const box of document.querySelectorAll('.vk-themes')) {
        box.setAttribute('aria-label', labelOf());
        for (const button of box.querySelectorAll('.vk-look')) {
          button.setAttribute('aria-pressed', String(button.value === chosen()));
          button.querySelector('.vk-look-name > bdi').textContent = nameOf(button.value);
        }
      }
    };
    const picker = () => {
      // The names are doubled so that an app's own rules for buttons and groups do not win over these.
      const box = '.vk-themes.vk-themes';
      const one = `${box} .vk-look.vk-look`;
      kit.css('vk-themes-css', `${box}{box-sizing:border-box;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,9rem),1fr));gap:.5rem;inline-size:100%;margin:0;padding:0;border:0;background:none;box-shadow:none!important}`
        + `${one}{box-sizing:border-box;display:flex;align-items:center;justify-content:flex-start;gap:.625rem;inline-size:100%;min-inline-size:2.75rem;min-block-size:2.75rem;margin:0;padding:.5rem .75rem;font:inherit;line-height:1.25;letter-spacing:normal;text-transform:none;text-align:start;color:inherit;background:transparent;border:1px solid var(--vk-themes-line,var(--border,currentColor));border-radius:var(--radius,.625rem);box-shadow:none;opacity:1;cursor:pointer}`
        + `${one}[aria-pressed="true"]{border-color:var(--accent,currentColor);box-shadow:inset 0 0 0 1px var(--accent,currentColor)}`
        + `${one}:focus-visible{outline:2px solid var(--accent,currentColor);outline-offset:2px}`
        + '.vk-look-swatch{box-sizing:border-box;flex:none;inline-size:1.5rem;block-size:1.5rem;border:1px solid currentColor;border-radius:50%;forced-color-adjust:none}'
        + '.vk-look-name{flex:1;min-inline-size:0;overflow-wrap:anywhere}.vk-look-tick{flex:none}.vk-look[aria-pressed="false"] .vk-look-tick{visibility:hidden}');
      const group = kit.el('span', 'vk-themes');
      group.setAttribute('role', 'group');
      for (const id of choices()) {
        const button = kit.el('button', 'vk-look');
        button.type = 'button';
        button.value = id;
        const tick = kit.el('span', 'vk-look-tick', '✓');
        tick.setAttribute('aria-hidden', 'true');
        const name = kit.el('span', 'vk-look-name');
        name.append(kit.el('bdi')); // the app's own name can be in another script than the page
        button.append(swatch(id), name, tick);
        button.addEventListener('click', () => set(id));
        group.append(button);
      }
      return group;
    };
    const draw = () => {
      let drawn = false;
      for (const spot of document.querySelectorAll(SPOT)) {
        if (spot.querySelector('.vk-themes')) continue;
        spot.append(picker());
        drawn = true;
      }
      if (drawn) mark();
    };

    window.vkThemes = {
      set,
      words: (more) => { Object.assign(words, more); if (own) mark(); },
      get list() { return choices().map((id) => ({ id, name: nameOf(id), dark: find(id).dark, page: find(id).page, accent: find(id).accent, bar: find(id).bar })); },
      get choice() { return own ? chosen() : ''; },
      get current() { return own ? find(chosen()).id : ''; },
      get dark() { return !!own && find(chosen()).dark; },
    };

    if (own) {
      recall();
      if (choice === 'off') try { localStorage.removeItem(STORE); } catch { /* storage is closed */ }
      show();
      const again = () => { recall(); show(); };
      window.addEventListener('storage', (event) => { if (event.key === STORE || event.key === null) again(); });
      window.addEventListener('pageshow', (event) => { if (event.persisted) again(); }); // Back: another page may have changed it
      document.addEventListener('vk-language', mark); // the page speaks another language now, and so does the picker
      if (night.addEventListener) night.addEventListener('change', show); else if (night.addListener) night.addListener(show);
    }
    if (looks.length > 1) {
      draw(); // at once, so nothing moves down after the page is shown
      kit.ready(() => {
        draw();
        new window.MutationObserver(draw).observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-vk'] });
      });
    }
    kit.done();
  } catch (err) {
    console.error('[vk-features] themes:', err);
  }
})();
