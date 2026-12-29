// owner-page, the page side: a button only the owner sees, and the full page it opens over the app.
// (What it shows is declared in the server: features/owner-page/server.js, which has the whole manual.)
//
//   <span data-vk="owner-page" data-link="Owner"></span>     in the app's page, also when added later
//   vkOwnerPage.open('orders')                               open it from the app's own button (owner only)
//   document.addEventListener('vk-owner-page', (e) => ...)   after each change: e.detail.section; load that data again
//
// It takes the app's font and its background and text colors, dark or light. To set them, in the app's CSS:
// --vk-owner-paper, --vk-owner-ink, and for the main button --vk-owner-accent and --vk-owner-on-accent.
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

    const API = '/api/owner-page/';
    const SPOT = '[data-vk="owner-page"]';
    const ADDRESS = /^(https?:|\/(?![/\\]))/i; // only these become a link or a picture
    const CSS = `:host{all:initial;font-family:inherit}*{box-sizing:border-box}[hidden]{display:none!important}
dialog{border:0;color:var(--ink);background:var(--paper);font:inherit;font-size:max(1rem,16px);line-height:1.45;--line:color-mix(in srgb,var(--ink) 22%,var(--paper));--soft:color-mix(in srgb,var(--ink) 6%,var(--paper));--quiet:color-mix(in srgb,var(--ink) 72%,var(--paper))}
.page{position:fixed;inset:0;inline-size:100%;block-size:100%;max-inline-size:none;max-block-size:none;margin:0;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);overflow:hidden}
.page[open]{display:flex;flex-direction:column}
header,nav,main,.note{inline-size:100%;max-inline-size:68em;margin-inline:auto;padding-inline:1.25em}
header{display:flex;align-items:center;justify-content:space-between;gap:1em;padding-block:.75em}
h1,h2,p,dl,dd,ul{margin:0;padding:0}h1{font-size:1em;font-weight:600;color:var(--quiet)}h2{font-size:1.5em;line-height:1.2;font-weight:700;overflow-wrap:anywhere}h1:focus,h2:focus{outline:none}
button,input,select,textarea{font:inherit;color:inherit;min-block-size:2.75em;border-radius:.6em;border:1px solid var(--line);background:none;padding:.5em .9em}
button{cursor:pointer;font-weight:600}button:hover{background:var(--soft)}button:disabled{opacity:.45;cursor:default}
.main{background:var(--accent);color:var(--on-accent);border-color:transparent}.main:hover{background:var(--accent);opacity:.88}.bad{color:var(--danger)}
:focus-visible{outline:2px solid currentColor;outline-offset:2px}
nav{display:flex;gap:.25em;overflow-x:auto;flex:none;border-block-end:1px solid var(--line);scrollbar-width:none}
nav button{flex:none;border:0;border-radius:0;border-block-end:3px solid transparent;color:var(--quiet);padding-inline:.75em}nav button[aria-current]{color:var(--ink);border-color:var(--accent)}nav :focus-visible{outline-offset:-3px}
main{flex:1;overflow-y:auto;overscroll-behavior:contain;padding-block:1.5em 3em;scrollbar-gutter:stable}main[aria-busy] .rows{opacity:.5}
.top,.bar{display:flex;flex-wrap:wrap;align-items:center;gap:.75em}.top{margin-block-end:1em}.top h2{flex:1;min-inline-size:min(100%,8em)}.quiet,dt,th{color:var(--quiet);font-weight:400;font-size:.9em}
.find{inline-size:100%;max-inline-size:24em;margin-block-end:1em}.bar{margin-block-start:1.5em}
ul{list-style:none}li{position:relative;padding-block:1em;border-block-end:1px solid var(--line);display:grid;gap:.4em}
.row{border:0;padding:0;min-block-size:0;text-align:start;font-weight:600;overflow-wrap:anywhere;border-radius:0}.row:hover{background:none;text-decoration:underline}.row::after{content:'';position:absolute;inset:0}
.acts{display:flex;flex-wrap:wrap;gap:.5em;position:relative;z-index:1;inline-size:fit-content}.acts:empty{display:none}
dl{display:grid;grid-template-columns:fit-content(40%) 1fr;gap:.15em .75em}dd{overflow-wrap:anywhere;min-inline-size:0}dd,td,.value{white-space:pre-line}li dd{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
table{inline-size:100%;border-collapse:collapse}th,td{text-align:start;padding-block:.75em;padding-inline:0 1.5em;border-block-end:1px solid var(--line);vertical-align:middle;overflow-wrap:anywhere}tr>:last-child{padding-inline-end:0}tbody tr{position:relative}tbody tr:hover{background:var(--soft)}.end{text-align:end;font-variant-numeric:tabular-nums;white-space:nowrap}td .acts{margin-inline-start:auto}
img{display:block;max-inline-size:100%;max-block-size:12em;border-radius:.5em}li img,td img{inline-size:3.5em;block-size:3.5em;object-fit:cover}a{color:inherit;position:relative;z-index:1}
form{display:grid;gap:1.25em;max-inline-size:36em}.field{display:grid;gap:.35em;justify-items:start}.field label{font-weight:600}.field :is(input,select,textarea):not([type=checkbox]){inline-size:100%}
input,select,textarea{background:var(--soft)}textarea{min-block-size:8em;resize:vertical}select{appearance:auto}option{color:var(--ink);background:var(--paper)}.tick{display:flex;align-items:center;gap:.75em;min-block-size:2.75em}.tick input{inline-size:1.4em;block-size:1.4em;min-block-size:0;accent-color:var(--accent)}
[aria-invalid]{border-color:var(--danger)}.wrong{color:var(--danger);font-weight:600}.wrong:empty{display:none}.small{border:0;padding:0;text-decoration:underline;font-weight:400}
.note{flex:none;border-block-start:1px solid var(--line);padding-block:.8em;font-weight:600;max-inline-size:none;text-align:center}.note:empty{display:none}
.ask{max-inline-size:min(26em,calc(100% - 2.5em));padding:1.5em;border:1px solid var(--line);border-radius:1em}.ask::backdrop{background:rgb(0 0 0/.55)}
@media (prefers-reduced-motion:no-preference){.page[open],.ask[open]{animation:in .16s ease-out}@keyframes in{from{opacity:0}}}`;

    let about = null; // what the server says there is: words and sections. null = not the owner
    let ui = null;    // { host, page, nav, main, note } while the page is open
    let at = null;    // the section shown, with where its list is: { s, page, find }
    let form = null;  // { row, controls } while a form is shown
    let turn = 0;     // the newest load; an answer to an older one is dropped
    let busy = false; // a change is on its way
    let tried = null; // { on, once }: a try whose end was never heard. The next one like it carries the same `once`, so it is never done twice
    const lang = () => document.documentElement.lang || undefined;
    const word = (name, vars = {}) => about.words[name].replace(/\{(\w+)\}/g, (all, key) => (key in vars ? vars[key] : all));
    const put = (node, ...kids) => { node.append(...kids.filter(Boolean)); return node; };
    const button = (text, press, cls = '') => { const b = kit.el('button', cls, text); b.type = 'button'; b.addEventListener('click', press); return b; };
    const wide = window.matchMedia ? window.matchMedia('(min-width: 45em)') : { matches: false };

    // ── Colors: the app's own paper and ink, and black or white where they would not read ──
    const rgb = (color) => {
      const plain = /^rgba?\(([^)]+)\)$/.exec(color);
      if (plain) { const [r, g, b, a = 1] = plain[1].split(/[\s,/]+/).filter(Boolean).map(Number); return { r, g, b, a }; }
      try {
        const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        c.fillStyle = color; c.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = c.getImageData(0, 0, 1, 1).data;
        return { r, g, b, a: a / 255 };
      } catch { return { r: 0, g: 0, b: 0, a: 0 }; }
    };
    const light = ({ r, g, b }) => [r, g, b].map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
    const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    function dress() {
      const body = getComputedStyle(document.body);
      const named = (name) => body.getPropertyValue(name).trim();
      const probe = kit.el('i');
      document.body.appendChild(probe);
      const seen = (value) => { probe.style.color = ''; probe.style.color = value; return value && probe.style.color ? getComputedStyle(probe).color : ''; };
      const paper = [seen(named('--vk-owner-paper')), body.backgroundColor, getComputedStyle(document.documentElement).backgroundColor, seen(named('--bg'))].find((c) => c && rgb(c).a > 0.95) || '#fff';
      const under = light(paper === '#fff' ? { r: 255, g: 255, b: 255 } : rgb(paper));
      const dark = contrast(under, 1) > contrast(under, 0);
      const ink = [seen(named('--vk-owner-ink')), body.color].find((c) => c && rgb(c).a > 0.95 && contrast(light(rgb(c)), under) >= 7) || (dark ? '#fff' : '#111');
      probe.remove();
      const vars = { '--paper': paper, '--ink': ink, '--accent': named('--vk-owner-accent') || ink, '--on-accent': named('--vk-owner-on-accent') || paper, '--danger': dark ? '#ff9a92' : '#b3261e', 'color-scheme': dark ? 'dark' : 'light' };
      for (const [k, v] of Object.entries(vars)) ui.host.style.setProperty(k, v);
    }

    // ── Telling and asking ──
    let noteTimer = 0;
    function tell(text, bad, link) {
      if (!ui) return;
      clearTimeout(noteTimer);
      ui.note.className = bad ? 'note bad' : 'note';
      ui.note.replaceChildren(text, ...(link ? [' ', link] : []));
      if (text && !bad) noteTimer = setTimeout(() => ui && ui.note.replaceChildren(), 4000);
    }
    const signIn = (text) => { const a = kit.el('a', '', text); a.href = '/api/owner/start'; return a; };
    /** Why a call failed, in words for the owner; with a sign-in link when they are no longer signed in as the owner. */
    async function why(err) {
      if (!err.status) return [word('offline')];
      if (err.status !== 401 && err.status !== 403) return [err.message];
      const me = await kit.send('GET', '/api/owner/me').catch(() => ({ owner: true }));
      if (me && me.owner) return [err.message];
      const link = signIn(word('signIn'));
      link.target = '_blank'; // what is typed here stays
      return [word('ended'), link];
    }
    /** The page's own question: window.confirm does nothing inside another site's frame. */
    const ask = (text, yes, no) => new Promise((done) => {
      const box = put(kit.el('dialog', 'ask'), kit.el('p', '', text));
      const answer = (is) => { if (box.close && box.open) box.close(); box.remove(); done(is); }; // close() gives the focus back
      const stay = button(no, () => answer(false));
      put(box, put(kit.el('div', 'bar'), stay, button(yes, () => answer(true), 'bad')));
      box.setAttribute('aria-label', text);
      box.addEventListener('close', () => answer(false));
      box.addEventListener('keydown', (e) => e.stopPropagation());
      put(ui.page, box);
      if (box.showModal) box.showModal(); else box.open = true;
      stay.focus();
    });
    const dirty = () => !!form && form.controls.some((c) => c.changed());
    const mayLeave = async () => !busy && (!dirty() || ask(word('unsaved'), word('leave'), word('stay')));

    /** Send one change. Resolves to null when it was done, else to the Error, which the owner has been told. */
    async function change(path, body, done) {
      if (busy) return new Error('busy');
      const on = [path, at.s.id, body.id, body.action].join(' ');
      if (!tried || tried.on !== on) tried = { on, once: Array.from(window.crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('') };
      const focused = ui.page.getRootNode().activeElement;
      busy = true;
      ui.main.inert = true;
      tell(word('saving'));
      const err = await kit.send('POST', API + path, { section: at.s.id, once: tried.once, ...body }).then((got) => { if (done) done(got); return null; }, (e) => e);
      if (!err || (err.status && err.status < 500)) tried = null; // sure how it ended. Else the next press is the same try, and the server knows if that one began
      const reason = err && await why(err);
      busy = false;
      if (!ui) return err;
      ui.main.inert = false;
      if (err) { tell(reason[0], true, reason[1]); if (focused) focused.focus(); } else {
        tell(word(path === 'save' ? 'saved' : path === 'remove' ? 'removed' : 'done'));
        document.dispatchEvent(new CustomEvent('vk-owner-page', { detail: { section: at.s.id } }));
      }
      return err;
    }

    // ── One value, written down ──
    const isNumber = (f) => f.kind === 'number' || f.kind === 'money';
    function written(f, v) {
      if (v === null || v === undefined || v === '') return '';
      try {
        if (f.kind === 'yesno') return word(v ? 'yes' : 'no');
        if (isNumber(f)) return new Intl.NumberFormat(lang(), f.kind === 'money' ? { style: 'currency', currency: f.currency } : {}).format(v);
        if (f.kind === 'date') return new Intl.DateTimeFormat(lang(), v.length > 10 ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(v));
        if (f.kind === 'choice') return (f.options.find((o) => o.value === v) || { label: v }).label;
      } catch { /* a lang or a date Intl does not know: the plain value */ }
      return String(v);
    }
    function shown(f, v) {
      if (v && ADDRESS.test(v) && f.kind === 'image') return Object.assign(kit.el('img'), { src: v, alt: '', loading: 'lazy' });
      if (v && ADDRESS.test(v) && f.kind === 'link') return Object.assign(kit.el('a', '', v), { href: v, target: '_blank', rel: 'noopener noreferrer' });
      return document.createTextNode(written(f, v));
    }
    const leadOf = (s) => s.fields.find((f) => !['image', 'long', 'yesno', 'link'].includes(f.kind)) || s.fields[0];
    const nameOf = (s, row) => written(leadOf(s), row.values[leadOf(s).name]) || row.id;

    // ── A list ──
    const actionsOf = (s, row) => put(kit.el('div', 'acts'), ...s.actions.filter((a) => row.can.includes(a.id)).map((a) => button(a.label, async () => {
      if ((form && !(await mayLeave())) || (a.confirm && !(await ask(a.confirm, a.label, word('cancel'))))) return;
      const err = await change('act', { id: row.id, version: row.version, action: a.id });
      if (!err || err.status === 409 || err.status === 404) showList(row.id);
    })));
    function rowsAs(s, rows) {
      const lead = leadOf(s);
      const opener = (row) => { const b = button(nameOf(s, row), () => showForm(row), 'row'); b.dataset.id = row.id; return b; };
      if (!wide.matches) {
        return put(kit.el('ul', 'rows'), ...rows.map((row) => {
          const facts = kit.el('dl');
          for (const f of s.fields) if (f !== lead && written(f, row.values[f.name])) put(facts, kit.el('dt', '', f.label), put(kit.el('dd'), shown(f, row.values[f.name])));
          return put(kit.el('li'), opener(row), facts.firstChild && facts, actionsOf(s, row));
        }));
      }
      const columns = s.fields.filter((f) => f === lead || f.kind !== 'long').slice(0, 6);
      const cell = (tag, f, kid) => put(kit.el(tag, f && isNumber(f) ? 'end' : ''), kid);
      const head = put(kit.el('tr'), ...columns.map((f) => Object.assign(cell('th', f, f.label), { scope: 'col' })), s.actions.length && kit.el('td'));
      return put(kit.el('table', 'rows'), put(kit.el('thead'), head), put(kit.el('tbody'), ...rows.map((row) => put(kit.el('tr'),
        ...columns.map((f) => cell('td', f, f === lead ? opener(row) : shown(f, row.values[f.name]))), s.actions.length && put(kit.el('td'), actionsOf(s, row))))));
    }
    /** Draw the section's list. `focus`: the id of the row to stand on again, else the title. */
    function showList(focus) {
      const { s } = at;
      form = null;
      if (s.single) return showForm();
      const title = Object.assign(kit.el('h2', '', s.title), { tabIndex: -1 });
      const count = kit.el('span', 'quiet');
      count.setAttribute('role', 'status');
      const find = Object.assign(kit.el('input', 'find'), { type: 'search', value: at.find, placeholder: word('search'), hidden: !at.find });
      find.setAttribute('aria-label', word('search'));
      const body = kit.el('div');
      const load = async (then) => {
        const mine = ++turn;
        ui.main.setAttribute('aria-busy', 'true');
        if (!body.firstChild) put(body, kit.el('p', 'quiet', word('loading')));
        const got = await kit.send('GET', `${API}rows?${new URLSearchParams({ section: s.id, page: at.page, find: at.find })}`).catch((err) => ({ err }));
        const reason = got.err && await why(got.err);
        if (mine !== turn || !ui) return;
        ui.main.removeAttribute('aria-busy');
        if (got.err) { body.replaceChildren(put(kit.el('p', 'bad'), reason[0], ' ', reason[1]), put(kit.el('div', 'bar'), button(word('again'), () => load()))); return; }
        at.page = got.page;
        count.textContent = got.count ? word('count', { count: written({ kind: 'number' }, got.count) }) : '';
        find.hidden = !got.search && !at.find;
        const go = (to) => button(word(to < 0 ? 'before' : 'after'), () => { at.page += to; load(() => { ui.main.scrollTop = 0; title.focus(); }); });
        const [prev, next] = [go(-1), go(1)];
        prev.disabled = got.page <= 1;
        next.disabled = got.page >= got.pages;
        body.replaceChildren(got.rows.length ? rowsAs(s, got.rows) : kit.el('p', 'quiet', word(at.find ? 'none' : 'empty')));
        if (got.pages > 1) put(body, put(kit.el('div', 'bar'), prev, kit.el('span', 'quiet', word('page', { page: got.page, pages: got.pages })), next));
        if (then) then();
      };
      let typing = 0;
      find.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(() => { at.find = find.value.trim(); at.page = 1; load(); }, 250); });
      ui.main.replaceChildren(put(kit.el('div', 'top'), title, count, s.add && button(word('add'), () => showForm(null), 'main')), find, body);
      ui.main.scrollTop = 0;
      title.focus();
      load(() => { const row = [...body.querySelectorAll('.row')].find((b) => b.dataset.id === focus); if (row) row.focus(); });
    }

    // ── A form, made from the fields ──
    function control(f, value, fixed) {
      const id = `f-${f.name}`;
      const box = kit.el('div', 'field');
      const wrong = Object.assign(kit.el('p', 'wrong'), { id: `${id}-wrong` });
      if (fixed) { put(box, kit.el('span', 'quiet', f.label), put(kit.el('div', 'value'), shown(f, value))); return { f, box, fixed, changed: () => false }; }
      const label = Object.assign(kit.el('label', '', `${f.label}${f.kind === 'money' ? ` (${f.currency})` : ''}${f.required ? ' *' : ''}`), { htmlFor: id });
      const input = Object.assign(kit.el(f.kind === 'long' ? 'textarea' : f.kind === 'choice' ? 'select' : 'input'), { id });
      if (input.localName === 'input') input.type = isNumber(f) ? 'number' : { date: 'date', yesno: 'checkbox' }[f.kind] || 'text';
      if (isNumber(f)) { input.step = 'any'; input.inputMode = f.min < 0 ? 'text' : 'decimal'; input.addEventListener('wheel', () => input.blur(), { passive: true }); }
      if (f.kind === 'link' || f.kind === 'image') { input.inputMode = 'url'; input.autocapitalize = 'none'; input.spellcheck = false; }
      if (f.required) input.setAttribute('aria-required', 'true');
      const get = (from = input) => (f.kind === 'yesno' ? from.checked : isNumber(f) ? (from.value === '' ? null : Number(from.value)) : from.value);
      let start;
      const fill = (into, v) => {
        if (f.kind === 'choice') into.replaceChildren(...(f.options.some((o) => o.value === v) && f.required ? [] : [new Option('', '')]), ...(v && !f.options.some((o) => o.value === v) ? [new Option(v, v)] : []), ...f.options.map((o) => new Option(o.label, o.value)));
        if (f.kind === 'yesno') into.checked = !!v; else into.value = f.kind === 'money' && typeof v === 'number' ? v.toFixed(f.digits) : v ?? '';
        return into;
      };
      const set = (v) => fill(input, v).dispatchEvent(new Event('input'));
      const mark = (text) => { wrong.textContent = text; if (text) { input.setAttribute('aria-invalid', 'true'); input.setAttribute('aria-describedby', wrong.id); } else { input.removeAttribute('aria-invalid'); input.removeAttribute('aria-describedby'); } };
      if (f.kind === 'yesno') put(box, put(kit.el('div', 'tick'), input, label), wrong); else put(box, label, input, wrong);
      if (f.kind === 'image') {
        const picture = Object.assign(kit.el('img'), { alt: '', hidden: true });
        const none = Object.assign(kit.el('p', 'quiet', word('noPicture')), { hidden: true });
        picture.addEventListener('load', () => { picture.hidden = false; none.hidden = true; });
        picture.addEventListener('error', () => { picture.hidden = true; none.hidden = false; });
        input.addEventListener('input', () => { const v = input.value.trim(); picture.hidden = true; none.hidden = true; if (ADDRESS.test(v)) picture.src = v; else picture.removeAttribute('src'); });
        put(box, picture, none);
      }
      if (Object.hasOwn(f, 'value')) { // the page's content: the way back to the app's own words
        const undo = button(word('original'), () => { set(f.value); input.focus(); }, 'small quiet');
        const see = () => { undo.hidden = JSON.stringify(get()) === JSON.stringify(f.value); };
        input.addEventListener('input', see); input.addEventListener('change', see);
        put(box, undo);
      }
      set(value);
      start = get();
      const changed = () => input.validity.badInput || get() !== start;
      return {
        f, box, input, get, mark, changed, bad: () => input.validity.badInput,
        /** The row changed on the server: take its value. A box the owner typed in is not touched, whatever is in it: it shows both. */
        rebase: (v) => {
          const typed = changed();
          const before = start;
          start = get(fill(input.cloneNode(), v));
          if (!typed) set(v); else if (start !== before && changed()) mark(word('now', { value: written(f, v) || '…' }));
        },
      };
    }
    /** Fetch the row as it is now; the error, told, when it cannot be had. */
    const rowNow = (s, id) => kit.send('GET', `${API}row?${new URLSearchParams({ section: s.id, id })}`);
    /** The form of one row; of a new one when `row` is null; of the page's content when it is left out. */
    async function showForm(row) {
      const { s } = at;
      const mine = ++turn;
      if (row === undefined) {
        ui.main.replaceChildren(kit.el('p', 'quiet', word('loading')));
        try { row = await rowNow(s, s.id); } catch (err) {
          const reason = await why(err);
          if (mine === turn && ui) ui.main.replaceChildren(put(kit.el('p', 'bad'), reason[0], ' ', reason[1]), put(kit.el('div', 'bar'), button(word('again'), () => showForm())));
          return;
        }
        if (mine !== turn || !ui) return;
      }
      ui.main.removeAttribute('aria-busy');
      const fixed = (f) => f.readOnly || (row && !s.change);
      const controls = s.fields.filter((f) => row || !f.readOnly).map((f) => control(f, row ? row.values[f.name] : f.kind === 'yesno' ? false : isNumber(f) ? null : '', fixed(f)));
      const editable = controls.filter((c) => !c.fixed);
      const back = async () => { if (await mayLeave()) showList(row && row.id); };
      const title = Object.assign(kit.el('h2', '', s.single ? s.title : row ? nameOf(s, row) : `${s.title}: ${word('add')}`), { tabIndex: -1 });
      const box = kit.el('form');
      box.noValidate = true;
      const save = editable.length > 0 && Object.assign(kit.el('button', 'main', word('save')), { type: 'submit' });
      const drop = row && s.remove && button(word('remove'), async () => {
        if (busy || !(await ask(word('removeAsk', { name: nameOf(s, row) }), word('remove'), word('cancel')))) return;
        const err = await change('remove', { id: row.id, version: row.version });
        if (!ui || form !== current) return;
        if (!err || err.status === 404) showList(); else if (err.status === 409) await fresh();
      }, 'bad');
      let asked = 0;
      const fresh = async () => {
        const which = ++asked;
        const got = await rowNow(s, row.id).catch(() => null); // why the change was refused is on the page already
        if (!got || !ui || form !== current || which !== asked) return;
        row = got;
        for (const c of controls) if (c.fixed) c.box.lastChild.replaceChildren(shown(c.f, row.values[c.f.name])); else c.rebase(row.values[c.f.name]);
      };
      box.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (busy) return;
        for (const c of editable) c.mark(c.bad() ? word(isNumber(c.f) ? 'number' : 'date') : '');
        const wrong = editable.find((c) => c.bad());
        if (wrong) { wrong.input.focus(); return; }
        const values = Object.fromEntries(editable.filter((c) => !row || c.changed()).map((c) => [c.f.name, c.get()]));
        if (!Object.keys(values).length) { tell(word('same')); return; }
        let now = {};
        const err = await change('save', row ? { id: row.id, version: row.version, values } : { values }, (got) => { now = (got && got.now) || {}; });
        if (!ui || form !== current) return;
        if (err) {
          const about = err.status === 400 && editable.find((c) => err.message.startsWith(`${c.f.label}: `));
          if (about) { about.mark(err.message.slice(about.f.label.length + 2)); about.input.focus(); }
          if (err.status === 409 && row) await fresh();
        } else if (s.single) {
          if (window.vkContent) window.vkContent.show(now); // as it was saved, which can differ from what was typed
          form = null;
          showForm();
        } else showList(row && row.id);
      });
      put(box, ...controls.map((c) => c.box), put(kit.el('div', 'bar'), save, drop));
      const current = form = { controls };
      ui.main.replaceChildren(...(s.single ? [] : [put(kit.el('div', 'top'), button(word('back'), back))]), put(kit.el('div', 'top'), title, row && row.can && actionsOf(s, row)), box);
      ui.main.scrollTop = 0;
      title.focus();
      form.back = !s.single && back;
    }

    // ── The page itself ──
    function shut() {
      if (!ui) return;
      const { host, from } = ui;
      ui = null; form = null; at = null; turn += 1; busy = false;
      host.remove();
      if (from && from.isConnected) from.focus();
    }
    const close = async () => { if (await mayLeave()) shut(); };
    const step = () => (form && form.back ? form.back() : close());
    async function go(s) {
      if (at && at.s === s && !form) return;
      if (!(await mayLeave())) return;
      at = { s, page: 1, find: '' };
      for (const b of ui.nav.children) if (b.dataset.id === s.id) { b.setAttribute('aria-current', 'true'); if (b.scrollIntoView) b.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } else b.removeAttribute('aria-current');
      tell('');
      showList();
    }
    async function open(id) {
      if (!about) await learn();
      if (!about || !about.sections.length) return false;
      if (!ui) {
        const host = kit.el('vk-owner-page');
        const page = kit.el('dialog', 'page');
        page.setAttribute('aria-label', word('title'));
        page.dir = getComputedStyle(document.body).direction;
        ui = { host, page, nav: kit.el('nav'), main: kit.el('main'), note: kit.el('p', 'note'), from: document.activeElement };
        ui.note.setAttribute('role', 'status');
        ui.nav.setAttribute('aria-label', word('title'));
        ui.nav.hidden = about.sections.length < 2;
        put(ui.nav, ...about.sections.map((s) => { const b = button(s.title, () => go(s)); b.dataset.id = s.id; return b; }));
        put(page, put(kit.el('header'), kit.el('h1', '', word('title')), button(word('close'), close)), ui.nav, ui.main, ui.note);
        put(host.attachShadow({ mode: 'open' }), kit.el('style', '', CSS), page);
        document.body.appendChild(host);
        dress();
        page.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); step(); } });
        page.addEventListener('cancel', (e) => { if (e.target === page) { e.preventDefault(); step(); } });
        page.addEventListener('close', (e) => { if (e.target === page && ui && ui.page === page) { page.showModal(); step(); } }); // a phone's second Back closes it by itself
        if (page.showModal) page.showModal(); else page.open = true;
      }
      await go(about.sections.find((s) => s.id === id) || about.sections[0]);
      return true;
    }

    // ── The button, or the small sign-in link ──
    const learn = async () => { about = await kit.send('GET', `${API}about`).catch(() => null); };
    async function draw() {
      if (!document.querySelector(SPOT)) return;
      const mine = await kit.owner();
      if (mine && !about) await (draw.learning || (draw.learning = learn()));
      kit.css('vk-owner-page-css', '.vk-owner-button{font:inherit;font-weight:600;color:inherit;background:none;border:1px solid;border-radius:var(--radius,.6em);min-block-size:2.75rem;padding:.5em 1em;cursor:pointer}.vk-owner-link{display:inline-flex;align-items:center;min-block-size:2.75rem;font-size:.875em;color:inherit;text-decoration:underline}');
      for (const spot of document.querySelectorAll(SPOT)) {
        if (spot.firstChild) continue;
        if (mine) { if (about && about.sections.length) spot.appendChild(button(word('open'), () => open(), 'vk-owner-button')); } else if (spot.dataset.link) {
          const link = signIn(spot.dataset.link);
          link.className = 'vk-owner-link';
          if (window.top !== window) { link.target = '_blank'; link.rel = 'noopener'; } // a framed app cannot keep a sign-in
          spot.appendChild(link);
        }
      }
    }

    window.vkOwnerPage = { open, close };
    window.addEventListener('beforeunload', (e) => { if (dirty()) e.preventDefault(); });
    document.addEventListener('vk-reset', () => { shut(); about = null; for (const b of document.querySelectorAll('.vk-owner-button')) b.remove(); });
    if (wide.addEventListener) { // an older browser keeps what it opened with
      wide.addEventListener('change', () => { if (ui && !form) showList(); });
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (ui) dress(); });
    }
    kit.ready(() => {
      if (!window.vkContent && document.querySelector('[data-vk-content]')) document.head.appendChild(Object.assign(kit.el('script'), { src: `${API}content.js` }));
      draw();
      new MutationObserver((changes) => { if (changes.some((c) => [...c.addedNodes].some((n) => n.nodeType === 1 && (n.matches(SPOT) || n.querySelector(SPOT))))) draw(); }).observe(document.body, { childList: true, subtree: true });
    });
    kit.done();
  } catch (err) {
    console.error('[vk-features] owner-page:', err);
  }
})();
