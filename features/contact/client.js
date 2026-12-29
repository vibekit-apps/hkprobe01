// contact: a form, a call button, a message link, an email link and a map link that reach the
// business, and the owner's list of what people wrote. (This comment is the whole manual.)
//
// 1. In features/contact/server.js, under EDIT THESE, write the numbers and addresses the
//    owner gave you, and up to three more questions for the form. A button whose value is
//    empty or wrong is not drawn (a wrong one is named in the log). Never make one up: ask.
//
// 2. Put any of these on a page. The headings around them are yours:
//
//   <div data-vk="contact"></div>           the form. With more than one on a page, give each an id
//   <div data-vk="contact-call"></div>      also contact-message, contact-email, contact-map
//   <a data-vk="contact-call" class="btn" hidden>Call the studio</a>   your own look and words: only the link is filled in
//   <div data-vk="contact-inbox"></div>     what people wrote: drawn for the signed-in owner, empty for everyone else
//
// A landing page: <section id="contact"><h2>Write to us</h2><div data-vk="contact"></div></section>, and
// the call and map buttons beside it. A shop: <a data-vk="contact-message" hidden>Ask about this</a> by
// each product, and the inbox on the page where the owner signs in. Always put the inbox somewhere: a
// message is also emailed to the owner, but past five new ones a day (EMAILS_A_DAY in server.js) it is only there.
//
//   await vkContact.send({ name, contact, message, fields })   a form of your own; throws an Error with a message to show
//   document.addEventListener('vk-features-ready', () => { vkContact.words = { send: 'Senden' }; });   other words for any of WORDS below
//
// It speaks the page's <html lang>. The English is here, the other languages in words/<code>.json. To add one, or to word
// a line otherwise, write features/words/<code>.json ({ "Send message": "Send" }); it wins, and this file stays as it is.
// The questions under FIELDS and the words in the page's own links are yours: write them in the app's language.
//
// Look: font and text color are the page's. The button takes --vk-contact-accent and --vk-contact-on-accent
// (else the page's --accent and --on-accent), the corners --vk-contact-radius.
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

    const t = kit.words('contact');
    const WORDS = {
      name: () => t('Your name'), contact: () => t('Email or phone'), message: () => t('Your message'),
      optional: () => t('optional'), choose: () => t('Choose one'), send: () => t('Send message'), sending: () => t('Sending…'),
      sent: () => t('Your message was sent'), reply: () => t('The answer will come to {contact}.'), another: () => t('Write another message'),
      empty: () => t('Please fill this in.'), address: () => t('Write an email address, or a phone number with its area code.'),
      offline: () => t('No connection, so this was not sent. Nothing you typed is lost: press the button again.'),
      failed: () => t('This was not sent. Nothing you typed is lost: press the button again.'),
      quick: () => t('That was very quick, so it was not sent. Read it over, then press the button again.'),
      busy: () => t('You have written several times already, so this was not sent. Wait ten minutes, then press the button again.'),
      full: () => t('The message box is full, so this was not sent. Try again later.'),
      missing: () => t('This could not be loaded.'), retry: () => t('Try again'),
      call: () => t('Call us'), sms: () => t('Text us'), whatsapp: () => t('WhatsApp'), email: () => t('Email us'), map: () => t('Get directions'),
      inbox: () => t('Messages'), new: () => t('New'), none: () => t('No messages yet. What people send from the form is kept here.'),
      more: () => t('Show more'), by_email: () => t('Reply by email'), by_phone: () => t('Call back'),
      read: () => t('Mark as read'), unread: () => t('Mark as unread'), remove: () => t('Delete'),
      sure: () => t('Delete this message for good?'), keep: () => t('Keep it'),
    };
    let own = {};
    /** A line by its name: the app's own word for it, else ours in the page's language. */
    const word = (key) => String(own[key] || WORDS[key]());
    const CSS = '.vk-contact{max-inline-size:44rem;font:inherit;color:inherit;--vkt:var(--vk-contact-accent,var(--accent,#2563eb));--vkt-on:var(--vk-contact-on-accent,var(--on-accent,#fff));--vkt-line:color-mix(in srgb,currentColor 45%,transparent);--vkt-soft:color-mix(in srgb,currentColor 7%,transparent);--vkt-r:var(--vk-contact-radius,.625rem)}@supports (color:oklch(from red l c h)){.vk-contact{--vkt-on:var(--vk-contact-on-accent,var(--on-accent,oklch(from var(--vkt) clamp(0,(.585 - l)*1000,1) 0 0)))}}.vk-contact [hidden],[data-vk^="contact-"][hidden],.vkt-bad:empty,.vkt-said:empty{display:none!important}.vkt-wait{min-block-size:28rem}.vk-contact p,.vk-contact h3,.vk-contact dl,.vk-contact dd{margin:0}.vk-contact svg{flex:none;inline-size:1.375rem;block-size:1.375rem;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}.vk-contact :focus-visible,.vk-contact:focus-visible{outline:2px solid currentColor;outline-offset:2px}.vk-contact[tabindex]:focus,.vk-contact h3:focus{outline:none;box-shadow:none}.vkt-form{position:relative;display:flex;flex-wrap:wrap;gap:1rem;margin:0;text-align:start}.vkt-field{flex:1 1 15rem;display:grid;gap:.375rem;align-content:start;min-inline-size:0}.vkt-form>.vkt-wide{flex-basis:100%}.vkt-form label,.vkt-new .vkt-name{display:block;font-weight:600}.vkt-field :is(input,select,textarea){box-sizing:border-box;inline-size:100%;min-block-size:2.875rem;margin:0;padding:.625rem .75rem;border:1px solid var(--vkt-line);border-radius:var(--vkt-r);background:color-mix(in srgb,currentColor 3%,transparent);color:inherit;font:inherit;font-size:max(16px,1em);text-align:start}.vkt-field select{appearance:none;padding-inline-end:2.25rem;background-image:linear-gradient(45deg,transparent 50%,currentColor 50%),linear-gradient(-45deg,transparent 50%,currentColor 50%);background-size:.375rem .375rem;background-repeat:no-repeat;background-position:right 1.25rem center,right .875rem center}.vkt-field select:dir(rtl){background-position:left .875rem center,left 1.25rem center}.vkt-field option{background:Canvas;color:CanvasText}.vkt-field textarea{min-block-size:8.5rem;resize:vertical;line-height:1.5}.vkt-field [aria-invalid]{border-color:color-mix(in oklab,#d32f2f 65%,currentColor);border-width:2px;padding-block:calc(.625rem - 1px);padding-inline-start:calc(.75rem - 1px)}.vkt-bad{color:color-mix(in oklab,#d32f2f 65%,currentColor);font-weight:500}.vkt-trap{position:absolute;inline-size:1px;block-size:1px;padding:0;border:0;opacity:0;clip-path:inset(50%);pointer-events:none}.vkt-wide.vkt-end,.vkt-acts,.vkt-head{display:flex;flex-wrap:wrap;align-items:center;gap:.75rem}.vkt-btn.vkt-btn.vkt-btn{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:.625rem;min-block-size:2.75rem;max-inline-size:100%;margin:0;padding:var(--vkt-pad,.5rem 1.125rem);border-radius:var(--vkt-r);font:inherit;font-weight:600;text-decoration:none}.vkt-btn{border:1px solid var(--vkt-line);background:transparent;color:inherit;cursor:pointer;transition:background-color .15s}.vkt-btn:hover,.vkt-new{background:var(--vkt-soft)}.vkt-btn.vkt-main{border-color:var(--vkt);background:var(--vkt);color:var(--vkt-on)}.vkt-btn.vkt-main:hover{background:color-mix(in srgb,var(--vkt) 88%,var(--vkt-on))}.vkt-btn.vkt-danger{border-color:#b3261e;background:#b3261e;color:#fff}.vkt-btn:disabled{opacity:.6;cursor:default}.vkt-way{--vkt-pad:.625rem 1rem;text-align:start}.vkt-way span{display:flex;flex-direction:column;align-items:flex-start;min-inline-size:0;overflow-wrap:anywhere;line-height:1.35}.vkt-soft{color:color-mix(in srgb,currentColor 78%,transparent);font-size:.9375em;font-weight:400}.vk-contact .vkt-title{font:inherit;font-size:1.25em;font-weight:700}.vkt-done{display:grid;gap:.75rem;justify-items:start;box-sizing:border-box;padding:1.5rem;border:1px solid color-mix(in srgb,currentColor 18%,transparent);border-radius:var(--vkt-r);overflow-wrap:anywhere;text-align:start}.vkt-done>svg{box-sizing:content-box;padding:.5rem;border-radius:50%;background:var(--vkt);color:var(--vkt-on)}.vkt-inbox{display:grid;gap:1rem;justify-items:start;text-align:start}.vkt-inbox ul{display:grid;gap:.75rem;inline-size:100%;margin:0;padding:0;list-style:none}.vkt-card{display:grid;gap:.75rem;min-inline-size:0;margin:0;padding:1rem 1.125rem;border:1px solid color-mix(in srgb,currentColor 18%,transparent);border-radius:var(--vkt-r);overflow-wrap:anywhere}.vkt-card time{margin-inline-start:auto}.vkt-card dl{display:grid;gap:.125rem .75rem}.vkt-card dt:not(:first-child){margin-block-start:.5rem}.vkt-text{white-space:pre-wrap;line-height:1.5}.vkt-tag{padding:.125rem .5rem;border-radius:999px;background:var(--vkt);color:var(--vkt-on);font-size:.8125em;font-weight:700}@media(max-width:30rem){.vkt-form .vkt-main{inline-size:100%}}@media(prefers-reduced-motion:reduce){.vkt-btn{transition:none}}';
    const ICONS = {
      call: 'M6.5 3.5h3L11 8 9 9.5a11.5 11.5 0 0 0 5.5 5.5l1.5-2 4.5 1.5v3a2.5 2.5 0 0 1-2.5 2.5A15 15 0 0 1 4 6a2.5 2.5 0 0 1 2.5-2.5z',
      message: 'M4 5h16v11h-9.5L6 20v-4H4z', email: 'M3.5 5.5h17v13h-17zM4 6.5l8 6.5 8-6.5', done: 'M4.5 12.5l5 5 10-11',
      map: 'M12 21s6.5-6 6.5-11.5a6.5 6.5 0 0 0-13 0C5.5 15 12 21 12 21zM12 11.8a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6z',
    };
    const icon = (name) => {
      const [svg, path] = ['svg', 'path'].map((tag) => document.createElementNS('http://www.w3.org/2000/svg', tag));
      for (const [node, key, value] of [[svg, 'viewBox', '0 0 24 24'], [svg, 'aria-hidden', 'true'], [path, 'd', ICONS[name]]]) node.setAttribute(key, value);
      return svg.append(path), svg;
    };
    /** An element with attributes (one that is null is left out) and what is inside it. */
    const el = (tag, cls, attributes, ...inside) => {
      const node = kit.el(tag, cls);
      for (const [k, v] of Object.entries(attributes || {})) if (v !== null) node.setAttribute(k, v);
      return node.append(...inside.filter(Boolean)), node;
    };
    /** What `put` writes into `node`: now, and again when the page's language changes. */
    const saying = (node, put) => { node.vkSay = () => put(node); node.vkSay(); return node; };
    const line = (node, text) => saying(node, () => { node.textContent = text(); });
    const lineOf = (key, tag, cls) => line(el(tag, cls), () => word(key));
    /** An answer of the server, for line(): it was said in the language before, so it goes when that changes. */
    const once = (text) => () => { const now = text; text = ''; return now; };
    const button = (key, cls, press) => { const b = line(el('button', `vkt-btn ${cls}`, { type: 'button' }), () => word(key)); b.addEventListener('click', press); return b; };
    const isAddress = (v) => /^[^\s@,;:<>"]+@[^\s@,;:<>"]+\.[^\s@,;:<>"]+$/.test(v);
    const isPhone = (v) => /^\+?[\p{Nd}\s().\/-]+$/u.test(v) && v.replace(/\P{Nd}/gu, '').length >= 6;
    // The same text is the same press until its answer was heard, so nothing arrives twice. A reload does not change
    // that, nor do the questions in another order: this tab keeps the presses with no answer yet, and the words in each form (`typed`).
    const [HELD, opened] = ['vk-contact', Date.now()];
    const nothing = () => ({ presses: [], typed: {} });
    let held = nothing();
    try { held = { ...held, ...JSON.parse(sessionStorage.getItem(HELD)) }; } catch { /* not allowed here: only this page remembers */ }
    const hold = (change) => { Object.assign(held, change); try { sessionStorage.setItem(HELD, JSON.stringify(held)); } catch { /* as above */ } };
    const post = async (values, took, website) => {
      const text = JSON.stringify([values.name, values.contact, values.message, Object.entries(values.fields || {}).filter(([, v]) => v).sort()]);
      let press = held.presses.find((p) => p.text === text);
      if (!press) press = { text, key: Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('') };
      hold({ presses: [...held.presses.filter((p) => p !== press), press].slice(-10) });
      try {
        await kit.send('POST', '/api/contact/send', { ...values, key: press.key, took, website });
      } catch (err) { // said in the app's own words, which the page can say again in another language. So is the kit's general line, that tells no reason
        const untold = err.message === kit.words('')('Something went wrong. Try again.'); // words: no, the kit has it and it is only compared here
        const key = err.status ? { 409: 'quick', 429: 'busy', 507: 'full' }[err.status] || ((untold || err.status >= 500) && 'failed') : 'offline';
        throw key ? Object.assign(new Error(word(key)), { status: err.status, key }) : err;
      }
      hold({ presses: held.presses.filter((p) => p !== press) });
    };
    let about = null; // the links and the questions, asked for once
    const learn = () => about || (about = kit.send('GET', '/api/contact/about').catch((err) => { about = null; throw err; }));
    let ids = 0;
    /** Where the tab keeps the words in this form. Settled when it is first drawn, so a form that moves, or an address that changes, keeps it: its id, else its number among those here. */
    const placeOf = (spot) => {
      const all = [...document.querySelectorAll('[data-vk="contact"]')];
      const free = (i) => (all.some((other) => other.vkPlace === `${location.pathname} ${i}`) ? free(i + 1) : i);
      return spot.vkPlace || (spot.vkPlace = `${location.pathname} ${spot.id || free(all.indexOf(spot))}`);
    };
    const presses = {}; // the last press in each form: its words, and whether they arrived
    const draft = (spot, words) => hold({ typed: { ...held.typed, [placeOf(spot)]: words } });
    async function form(spot, typed = { ...held.typed[placeOf(spot)] }) {
      const { fields } = await learn();
      const started = Date.now();
      const box = el('form', 'vk-contact vkt-form', { novalidate: '' });
      const inputs = [
        { name: 'name', own: 'name', max: 80, required: true, auto: 'name' }, { name: 'contact', own: 'contact', max: 120, required: true, auto: 'email' },
        ...fields, { name: 'message', own: 'message', max: 4000, required: true, tag: 'textarea' },
      ].map((f) => {
        const [id, free] = [`vkt-${ids += 1}`, !f.options && f.type !== 'date'];
        const input = el(f.tag || (f.options ? 'select' : 'input'), '', {
          id, name: f.name, 'aria-describedby': `${id}-bad`, 'aria-required': f.required ? 'true' : null, type: f.tag || f.options ? null : f.type || 'text', autocomplete: f.auto || null,
          autocapitalize: f.auto === 'email' ? 'off' : null, maxlength: free ? f.max || 200 : null, dir: free ? 'auto' : null,
        }, ...(f.options ? ['', ...f.options].map((o) => (o ? el('option', '', { value: o }, o) : line(el('option', '', { value: '' }), () => word('choose')))) : []));
        input.value = typed[f.name] || '';
        const note = el('p', 'vkt-bad', { id: `${id}-bad` });
        const mark = (key) => { line(note, () => (key ? word(key) : '')); if (key) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid'); };
        input.addEventListener('input', () => { typed[f.name] = input.value; draft(spot, { ...typed }); mark(''); });
        const label = saying(el('label', '', { for: id }), (node) => node.replaceChildren(f.own ? word(f.own) : f.label, ...(f.required ? [] : [el('span', 'vkt-soft', null, ` (${word('optional')})`)])));
        box.append(el('div', f.tag ? 'vkt-field vkt-wide' : 'vkt-field', null, label, input, note));
        const wrong = () => { const v = input.value.trim(); return !v ? (f.required ? 'empty' : '') : f.name === 'contact' && !isAddress(v) && !isPhone(v) ? 'address' : ''; };
        return { name: f.name, input, mark, wrong };
      });
      const trap = el('input', 'vkt-trap', { name: 'website', tabindex: '-1', autocomplete: 'off', 'aria-hidden': 'true' }); // nobody sees it: only a program fills it in
      const bad = el('p', 'vkt-bad', { role: 'alert' });
      const send = saying(el('button', 'vkt-btn vkt-main', { type: 'submit' }), (node) => { node.textContent = word(node.disabled ? 'sending' : 'send'); });
      box.append(trap, el('div', 'vkt-wide vkt-end', null, send, bad, el('p', 'vkt-said', { role: 'status' })));
      box.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (send.disabled) return;
        for (const i of inputs) i.mark(i.wrong());
        const first = inputs.find((i) => i.wrong());
        if (first) { first.input.focus(); return; }
        const sent = Object.fromEntries(inputs.map((i) => [i.name, i.input.value.trim()]));
        const { name, contact, message, ...rest } = sent;
        const busy = (on) => { send.disabled = on; send.vkSay(); if (on) for (const said of [bad, box.querySelector('.vkt-said')]) line(said, () => ''); };
        busy(true);
        const mine = held;
        const place = placeOf(spot);
        const press = presses[place] = { text: JSON.stringify(sent), arrived: false };
        /** The page may draw it anew meanwhile, in this element or in another in its place: the one that has these words now. */
        const nowAt = () => [...document.querySelectorAll('[data-vk="contact"]')].find((other) => placeOf(other) === place) || spot;
        draft(spot, sent);
        try {
          await post({ name, contact, message, fields: rest }, Date.now() - started, trap.value);
          if (mine !== held) return; // whoever sent it has signed out
          // Sent once more since. With other words, that one says how it went. With the same words they have arrived, whichever answer came first.
          const last = presses[place];
          if (press.arrived || last.text !== press.text) { busy(false); return; }
          last.arrived = true;
          const here = nowAt();
          const now = here.querySelector('form');
          const words = { ...sent, ...held.typed[place] };
          const same = Object.keys(sent).filter((key) => words[key].trim() === sent[key]);
          if (same.length < inputs.length) { // typed on while it was on its way: that stays, only what was sent goes
            for (const key of same) if (key !== 'name' && key !== 'contact') { words[key] = ''; if (now) now.elements.namedItem(key).value = ''; }
            draft(spot, words);
            if (now) { Object.assign(here.vkTyped, words); line(now.querySelector('.vkt-bad[role=alert]'), () => ''); line(now.querySelector('.vkt-said'), () => word('sent')); }
            busy(false);
            return;
          }
          draft(spot);
          if (!now) return;
          const again = button('another', '', () => form(here, { name, contact }).then(() => here.querySelector('textarea').focus()));
          const done = el('div', 'vk-contact vkt-done', { tabindex: '-1' }, icon('done'), lineOf('sent', 'p', 'vkt-title'), saying(el('p'), (node) => kit.fill(node, word('reply'), { contact: el('bdi', '', { dir: 'ltr' }, contact) })), again);
          here.replaceChildren(done);
          done.focus();
        } catch (err) {
          const now = nowAt().querySelector('form');
          if (now && mine === held && press === presses[place] && !press.arrived) line(now.querySelector('.vkt-bad[role=alert]'), () => (err.key ? word(err.key) : err.message)); // the same here; the server's own words stay as they were said, what is wrong is still wrong
          trap.value = '';
        }
        busy(false);
      });
      spot.vkTyped = typed;
      spot.replaceChildren(box);
    }
    async function link(spot, kind) {
      spot.hidden = true;
      const way = (await learn())[kind];
      if (!way) return;
      const a = spot.matches('a') ? spot : el('a');
      a.href = way.href;
      if (way.href.startsWith('https')) Object.assign(a, { target: '_blank', rel: 'noopener' }); // a map and WhatsApp do not open inside a frame
      if (a !== spot || a.matches('.vkt-way') || !a.textContent.trim()) {
        a.classList.add('vk-contact', 'vkt-btn', 'vkt-way');
        a.replaceChildren(icon(kind), el('span', '', null, lineOf(way.whatsapp ? 'whatsapp' : kind === 'message' ? 'sms' : kind, 'span', ''), el('bdi', 'vkt-soft', { dir: kind === 'map' ? null : 'ltr' }, way.text)));
        if (a !== spot) spot.replaceChildren(a);
      } else a.title = way.text;
      spot.hidden = false;
    }
    // The owner's list.
    const when = (at) => new Intl.DateTimeFormat(kit.locale(), { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(at));
    const news = (n) => (own.new ? `${n.toLocaleString(kit.lang())} ${own.new}` : t({ one: '{n} New', other: '{n} New' }, { n }));
    let session = 0; // goes up when a session ends: nothing asked for before that is drawn after it
    async function inbox(spot, show = 30) {
      const mine = session;
      const data = (await kit.owner()) && mine === session && await kit.send('GET', `/api/contact/inbox?show=${show}`);
      if (mine !== session) return;
      if (!data) { spot.replaceChildren(); return; }
      const [title, count] = [line(el('h3', 'vkt-title', { tabindex: '-1' }), () => word('inbox')), el('span', 'vkt-tag')];
      const counted = () => { line(count, () => news(data.unread)); count.hidden = !data.unread; };
      const change = (path, body, then) => async (e) => {
        const b = e.currentTarget;
        b.disabled = true;
        try { await kit.send('POST', `/api/contact/${path}`, body); if (mine === session) then(); } catch (err) { if (mine !== session) return; b.disabled = false; kit.say(err.message, true); }
      };
      const card = (m) => {
        const mail = m.contact.includes('@');
        // Half a character (an emoji cut in two) cannot be written to: such an address, saved before they were refused, is shown without a button.
        const reply = /\p{Cs}/u.test(m.contact) ? '' : mail ? `mailto:${encodeURIComponent(m.contact).replace('%40', '@')}` : `tel:${m.contact.replace(/[^\d+]/g, '')}`;
        const acts = el('div', 'vkt-acts');
        const li = el('li', m.read ? 'vkt-card' : 'vkt-card vkt-new', null,
          el('p', 'vkt-head', null, el('bdi', 'vkt-name', null, m.name), !m.read && lineOf('new', 'span', 'vkt-tag'), line(el('time', 'vkt-soft', { datetime: m.at }), () => when(m.at))),
          el('p', 'vkt-text', { dir: 'auto' }, m.message),
          m.fields.length && el('dl', '', null, ...m.fields.flatMap((f) => [el('dt', 'vkt-soft', null, f.label), el('dd', '', { dir: 'auto' }, f.value)])), el('p', 'vkt-soft', null, el('bdi', '', { dir: 'ltr' }, m.contact)), acts);
        const flip = change('read', { id: m.id, read: !m.read }, () => { m.read = !m.read; data.unread += m.read ? -1 : 1; counted(); const next = card(m); li.replaceWith(next); next.querySelector('.vkt-flip').focus(); });
        const gone = change('remove', { id: m.id }, () => inbox(spot, show).then(() => spot.querySelector('h3').focus()));
        const usual = () => acts.replaceChildren(...(reply ? [line(el('a', 'vkt-btn vkt-main', { href: reply }), () => word(mail ? 'by_email' : 'by_phone'))] : []), button(m.read ? 'unread' : 'read', 'vkt-flip', flip), button('remove', '', () => {
          const keep = button('keep', '', () => { usual(); acts.lastChild.focus(); });
          acts.replaceChildren(lineOf('sure', 'span', ''), button('remove', 'vkt-danger', gone), keep);
          keep.focus();
        }));
        return usual(), li;
      };
      counted();
      spot.replaceChildren(el('div', 'vk-contact vkt-inbox', null, el('div', 'vkt-head', null, title, count),
        data.messages.length ? el('ul', '', { role: 'list' }, ...data.messages.map(card)) : lineOf('none', 'p', ''), data.total > show && button('more', '', () => draw(spot, show + 30))));
    }
    /** Draw one spot. What could not be loaded says so, with a button to try again; a link stays away. */
    async function draw(spot, more) {
      const kind = spot.dataset.vk;
      const what = { contact: form, 'contact-inbox': inbox }[kind];
      const mine = session;
      spot.classList.toggle('vkt-wait', kind === 'contact' && !spot.firstChild); // its room is kept, so the page does not jump
      try {
        await (what ? what(spot, more) : link(spot, kind.slice(8)));
      } catch (err) {
        if (what === inbox && mine !== session) return;
        if (!what) console.error('[vk-features] contact:', err.message);
        const why = once(err.message);
        if (what) spot.replaceChildren(err.status === 403 ? '' : el('div', 'vk-contact vkt-done', null, line(el('p'), () => `${word('missing')} ${why()}`.trim()), button('retry', '', () => draw(spot, more))));
      }
      spot.classList.remove('vkt-wait');
    }
    const drawn = new WeakSet();
    const spots = (kind) => document.querySelectorAll(kind || '[data-vk="contact"],[data-vk^="contact-"]');
    const find = () => { for (const s of spots()) if (!drawn.has(s)) { drawn.add(s); kit.css('vk-contact-css', CSS); draw(s); } };
    document.addEventListener('vk-language', () => { for (const s of spots()) for (const node of s.querySelectorAll('*')) if (node.vkSay) node.vkSay(); });
    window.vkContact = {
      send: (values) => post(values, Date.now() - opened, ''),
      get words() { return own; },
      set words(w) { own = w || {}; for (const s of spots()) if (!s.querySelector('.vkt-done')) draw(s, s.vkTyped); },
    };
    // A session ended: the owner's list goes, and so does what that person typed, here and on its way.
    // Someone who signs in while writing is still the same person: their words stay.
    let whose = null;
    const forget = () => { held = nothing(); hold(); for (const s of spots('[data-vk="contact"]')) draw(s); };
    for (const name of ['vk-reset', 'vk-session', 'vk-sign-in']) document.addEventListener(name, () => {
      const [before, reset] = [whose, name === 'vk-reset'];
      whose = kit.token();
      if (reset) { session += 1; for (const s of spots('[data-vk="contact-inbox"]')) s.replaceChildren(); }
      if (before ? !reset && before === whose : !reset || whose) return;
      forget();
    });
    document.addEventListener('vk:shopper-left', () => forget()); // the store's own sign-in (features/accounts) says so: that one keeps no token here
    kit.ready(() => { whose = kit.token(); find(); new MutationObserver(find).observe(document.body, { childList: true, subtree: true }); });
    kit.done();
  } catch (err) {
    console.error('[vk-features] contact:', err);
  }
})();
