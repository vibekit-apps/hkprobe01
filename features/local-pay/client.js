// local-pay, the page side: pay the way people pay here (bank transfer, a wallet, the owner's own
// QR picture, cash). The buyer sees the amount, a short order code and the owner's details and
// presses "I have paid"; the owner checks their own bank and presses "Received" or "Not received".
// The app never moves money and never says paid by itself. (Server side: ./server.js, ./setup.js.)
//
// In the page:  <div data-vk="local-pay"></div>
//   This person's orders and how to pay each. The owner also gets the orders to answer and the
//   form for their ways to pay, so build nothing for them.
//   data-order="ACE347"  only that order.        data-words='{"paid":"J’ai payé"}'  your words.
//   data-only="buyer"  their orders and nothing for the owner.   data-only="owner"  the owner's part
//   alone. For an app with a page for each (the online store: cart.html and owner.html).
//
// The owner needs a way to sign in (public/auth.js, or the sign-in switch): without one nobody can
// add a way to pay, and buyers see "not set up yet".
//
// Only the app's server starts an order, with its own price. The page sends vkLocalPay.headers()
// with that request, so the order belongs to this person. Two examples:
//
//   // server: const pay = require('./features/local-pay/server');   inside the app's own route:
//   try {
//     const order = pay.open(req, { id: `sale-${sale.id}`, amount: item.cents, about: item.name });
//     json(res, { code: order.code });
//   } catch (err) { if (!err.status) throw err; json(res, { error: err.message }, err.status); }
//   // page:
//   const r = await fetch('/api/shop/buy', { method: 'POST', headers: { 'Content-Type': 'application/json', ...vkLocalPay.headers() }, body: JSON.stringify({ item: item.id }) });
//   const data = await r.json();
//   if (r.ok) vkLocalPay.show(data.code); else alert(data.error);   // refused: say why
//
//   // A booking deposit. Unlock only on what the server says, never on what the page says:
//   pay.open(req, { id: `deposit-${booking.id}`, amount: 1000, about: 'Deposit, Tuesday 3 pm' });
//   const confirmed = pay.paid(`deposit-${booking.id}`);   // true after the owner pressed Received
//
// Beside another way to pay, offer this one only when pay.ready(): the owner has said how to pay them.
//
// The same id is always the same order; for a new amount, or after it ran out, use a new id.
// open() throws when it cannot: err.status, and err.message to show the person.
//
// `amount` is in the currency's smallest unit as the server's Intl counts it, which is not always
// how people count: NT$500 is 50000 (TWD has two decimals), and IDR, COP or HUF may have two, by
// the Node version (24 gives none), so 50000 for IDR is Rp 50,000 on one and Rp 500.00 on another.
// pay.units(12.5) turns a price as people write it into that.
//
// Also: vkLocalPay.mount(el, { words }) for a spot the page adds later. The page hears `vk-local-pay`
// on document after each press here, the buyer's or the owner's: read your own list of orders again.
// Looks come from the page: --accent, --on-accent, --card, --border, --mute, --danger, --radius.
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
      order: 'Order', amount: 'Amount', code: 'Order code', copy: 'Copy', copyWhat: 'Copy {what}', copied: 'Copied', noCopy: 'Copying is not possible here. Press and hold the text to select it.',
      s_open: 'Pay as shown below, and write the order code with your payment.', s_said: 'You said you paid. The owner still has to check, so it is not confirmed yet.', s_cash: 'You chose cash. Show the order code when you pay.', s_received: 'The owner received your payment.', 's_not-received': 'The owner has not found your payment yet. Check it, then press I have paid again.', s_expired: 'This order ran out. Do not send money now. If you already sent it, press I have paid and the owner will check.',
      until: 'Open until {date}', changed: 'The owner changed these details on {date}. Use the ones shown here.', notSetUp: 'Paying is not set up yet.', pick: 'Ways to pay',
      yourNote: 'A note for the owner, such as the name on your payment', paid: 'I have paid', payCash: 'I will pay in cash', qr: 'Payment code picture from the owner', noPicture: 'The picture cannot be shown here. Open the app on its own.',
      moved: 'This order changed. Here is how it stands now.', unsure: 'No answer came back. Check how it stands, then press again if you need to.', failed: 'This could not be loaded.', retry: 'Try again',
      noStore: 'This view cannot keep anything on this device, so keep your order code. Open the app on its own to come back to it.',
      toCheck: 'Payments', hint: 'Look in your own bank or wallet before you press Received. A picture of a receipt is easy to fake.', none: 'No orders yet.', totals: '{waiting} to check, {received} received',
      o_open: 'Not paid yet', o_said: 'Says they paid', o_cash: 'Will pay cash', o_received: 'Received', 'o_not-received': 'Not received', o_expired: 'Ran out',
      theirNote: 'Their note: {note}', afterOut: 'They pressed I have paid after it ran out.', older: 'They were looking at older details.',
      received: 'Received', notReceived: 'Not received', ask_received: 'Did {amount} for {code} arrive?', 'ask_not-received': 'Tell them {amount} for {code} has not arrived?', yes_received: 'Yes, received', 'yes_not-received': 'Yes, not received', back: 'Back',
      setup: 'Your ways to pay', setupNone: 'Paying is not set up yet. Add a way to pay here.', newWay: 'New way', name: 'What you call it', isCash: 'Cash, paid in person', label: 'Label', value: 'Value', addLine: 'Add a line', note: 'A note for the buyer', picture: 'Your own QR code picture', dropPicture: 'Remove picture', addWay: 'Add a way', removeWay: 'Remove this way',
      wait: 'The picture is still being sent. Try again in a moment.', save: 'Save', saved: 'Saved', savedOn: 'Changed on {date}', earlier: 'Earlier details', changedSave: 'These changed somewhere else. Save again to use what is here.', badPicture: 'That picture could not be used. Try another PNG or JPEG.',
      elsewhere: 'Changed somewhere else. Save again to replace it with what is here. Saved now: {value}', nothing: 'nothing', pictureBelow: 'the picture below', goneElsewhere: 'This way was removed somewhere else. Save again to add it back, or remove it here.', keptElsewhere: 'This way changed somewhere else, so it was not removed. Remove it again if you still want it gone.',
    };
    const words = Object.assign({}, WORDS);
    const say = (key, vars) => String(words[key]).replace(/\{(\w+)\}/g, (all, k) => (vars && k in vars ? vars[k] : all));
    const lang = () => document.documentElement.lang || undefined;
    const CSS = '.vklp,.vklp>div,.vklp form,.vklp section,.vklp ul{display:grid;grid-template-columns:minmax(0,1fr);gap:.75rem;margin:0;padding:0;min-inline-size:0;overflow-wrap:anywhere}.vklp>div:empty{display:none}.vklp p,.vklp h3{margin:0}.vklp-card{display:grid;grid-template-columns:minmax(0,1fr);gap:.625rem;margin:0;min-inline-size:0;padding:.875rem;list-style:none;border:1px solid var(--border,rgba(128,128,128,.4));border-radius:var(--radius,.75rem);background:var(--card,transparent);color:inherit}.vklp-card:focus{outline:0}.vklp-row{display:flex;align-items:center;justify-content:space-between;gap:.5rem}.vklp-row>span{display:grid;min-inline-size:0}.vklp-value{font-size:1.125rem;font-weight:700;user-select:all}.vklp-mute{color:var(--mute,#6b7280);font-size:.875rem}.vklp-warn{color:var(--danger,#c62828);font-weight:600}.vklp-acts{display:flex;flex-wrap:wrap;gap:.5rem}.vklp-acts>p{flex:1 0 100%}.vklp button.vklp-btn{all:unset;box-sizing:border-box;display:inline-flex;flex:none;align-items:center;justify-content:center;min-block-size:2.75rem;min-inline-size:2.75rem;max-inline-size:100%;padding:.375rem 1rem;border:1px solid var(--border,rgba(128,128,128,.5));border-radius:var(--radius,.75rem);font-weight:600;text-align:center;cursor:pointer}.vklp button.vklp-main,.vklp button.vklp-btn[aria-pressed="true"]{border-color:var(--accent,#4f46e5);background:var(--accent,#4f46e5);color:var(--on-accent,#fff)}.vklp button.vklp-btn:disabled{opacity:.5;cursor:default}.vklp button.vklp-btn:focus-visible,.vklp summary:focus-visible{outline:2px solid var(--accent,#4f46e5);outline-offset:2px}.vklp label{display:grid;gap:.25rem;margin:0;min-inline-size:0}.vklp label.vklp-check{display:flex;align-items:center;gap:.5rem;min-block-size:2.75rem}.vklp input:not([type=checkbox]){box-sizing:border-box;inline-size:100%;min-inline-size:0;min-block-size:2.75rem;margin:0;padding:.5rem .75rem;border:1px solid var(--border,rgba(128,128,128,.5));border-radius:var(--radius,.75rem);background:transparent;color:inherit;font:inherit;font-size:1rem}.vklp input[type=checkbox]{inline-size:1.25rem;block-size:1.25rem}.vklp img{display:block;max-inline-size:min(100%,18rem);block-size:auto;padding:.5rem;box-sizing:border-box;background:#fff;border-radius:.5rem}.vklp summary{min-block-size:2.75rem;cursor:pointer}';
    const LIVE = ['open', 'said', 'cash', 'not-received'];

    const newKey = () => {
      const bytes = new Uint8Array(16);
      if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
      else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    };
    let blocked = false;
    const device = () => { // the same key favorites uses
      try {
        let key = localStorage.getItem('vk-device') || '';
        if (!/^[A-Za-z0-9_-]{16,64}$/.test(key)) { key = window.vkDevice || newKey(); localStorage.setItem('vk-device', key); }
        return window.vkDevice = key; // one for the whole page: storage that closes, fills or has room again changes nobody's key
      } catch { blocked = true; return window.vkDevice || (window.vkDevice = newKey()); }
    };
    const firstShown = new Map(); // for a view that cannot keep anything
    // The version of the owner's details this browser first showed for an order. "I have paid" sends
    // it, not the latest read, so money sent to details that changed since is still marked as older.
    const versionShown = (code, latest) => {
      const key = `vk-local-pay-seen-${code}`;
      let had = firstShown.get(code) || 0;
      try { had = Number(localStorage.getItem(key)) || had; } catch { /* nothing is kept here */ }
      if (had || !latest) return had;
      firstShown.set(code, latest);
      try { localStorage.setItem(key, String(latest)); } catch { /* nothing is kept here */ }
      return latest;
    };
    const headers = () => { const token = kit.token(); return Object.assign({ 'X-VK-Device': device() }, token ? { Authorization: `Bearer ${token}` } : {}); };
    const call = (method, path, body) => kit.send(method, `/api/local-pay/${path}`, body, { 'X-VK-Device': device() });

    const money = (o, amount = o.amount) => {
      const n = amount / 10 ** o.digits;
      try {
        return new Intl.NumberFormat(lang(), { style: 'currency', currency: o.currency, minimumFractionDigits: o.digits, maximumFractionDigits: o.digits }).format(n);
      } catch { return `${n.toFixed(o.digits)} ${o.currency}`; }
    };
    const when = (ms) => { try { return new Intl.DateTimeFormat(lang(), { dateStyle: 'medium', timeStyle: 'short' }).format(ms); } catch { return new Date(ms).toLocaleString(); } };
    const ago = (ms) => {
      const m = Math.max(0, Math.round((Date.now() - ms) / 60000));
      const [n, unit] = m < 60 ? [m, 'minute'] : m < 1440 ? [Math.round(m / 60), 'hour'] : [Math.round(m / 1440), 'day'];
      try { return new Intl.RelativeTimeFormat(lang(), { numeric: 'auto' }).format(-n, unit); } catch { return when(ms); }
    };

    let mine = [];            // this person's orders
    let details = new Map();  // code -> what to show for paying it
    let problem = '';
    let owned = null;         // the owner's: { setup, orders, totals }
    let ownerProblem = false;
    let isOwner = false;
    let ownerAsks = 0;
    let epoch = 0;            // who is here: an answer for the person before is thrown away
    let reads = 0;
    let applied = 0;
    let away = false;         // the shopper left and the server has not said yet who is here now
    let form = null;          // the owner's ways as they are being edited
    let stamps = 0;           // the form is drawn again only when its stamp moves, never under a typing hand
    let asking = null;        // a decision waiting for its second press
    let whose;                // the token when what was typed was typed: another one is another person
    let timer = 0;            // the next look at an order that waits for the owner
    const busy = new Set();
    const drafts = new Map(); // code -> the note and the way picked, kept across redraws
    const spots = new Map();
    const forBuyer = (spot) => spot.getAttribute('data-only') !== 'owner';
    const forOwner = (spot) => spot.getAttribute('data-only') !== 'buyer' && !spot.getAttribute('data-order');
    const wanted = (part) => [...spots.keys()].some(part);

    const button = (cls, text, fn) => {
      const b = kit.el('button', `vklp-btn ${cls}`, text);
      b.type = 'button';
      if (fn) b.addEventListener('click', fn);
      return b;
    };
    const row = (label, value, copied = value) => {
      const box = kit.el('div', 'vklp-row');
      const text = kit.el('span');
      const shown = kit.el('bdi', 'vklp-value', value);
      text.append(kit.el('small', 'vklp-mute', label), shown);
      const copy = button('', say('copy'), () => {
        const no = () => kit.say(say('noCopy'), true);
        try { navigator.clipboard.writeText(copied).then(() => kit.say(say('copied')), no); } catch { no(); }
      });
      copy.setAttribute('aria-label', say('copyWhat', { what: label }));
      box.append(text, copy);
      return box;
    };

    const asData = (blob) => new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
    const pictures = new Map(); // path -> a data URL on its way: an <img> alone cannot say who is asking
    const picture = (path) => {
      const img = kit.el('img');
      img.alt = say('qr');
      if (!pictures.has(path)) {
        pictures.set(path, fetch(`/api/local-pay/${path}`, { headers: headers(), cache: 'no-store' })
          .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status))))).then(asData));
      }
      pictures.get(path).then((src) => { img.src = src; }, () => { pictures.delete(path); img.replaceWith(kit.el('p', 'vklp-warn', say('noPicture'))); });
      return img;
    };
    /** The owner's picture, drawn again: at most 800 px a side and 400 KB, as base64. */
    const shrink = async (file) => {
      const img = new Image();
      const src = await asData(file);
      await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = src; });
      const k = Math.min(1, 800 / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * k));
      canvas.height = Math.max(1, Math.round(img.height * k));
      const g = canvas.getContext('2d');
      g.fillStyle = '#fff'; // a see-through code would vanish on a dark page
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(img, 0, 0, canvas.width, canvas.height);
      for (const [type, quality] of [['image/png'], ['image/jpeg', 0.9], ['image/jpeg', 0.6]]) {
        const data = canvas.toDataURL(type, quality).split(',')[1] || '';
        if (data && data.length <= 400 * 1024 * 4 / 3) return data;
      }
      throw new Error('too big');
    };

    // ---- loading ----
    const load = async () => {
      if (away || !wanted(forBuyer)) return;
      const n = ++reads;
      const e = epoch;
      try {
        const list = await call('GET', 'mine');
        if (e !== epoch || n < applied) return; // they left meanwhile, or a newer read is drawn: no more is asked
        const answers = await Promise.all(list.orders.filter((o) => LIVE.includes(o.state)).map((o) => call('GET', `order?code=${o.code}`)));
        if (e !== epoch || n < applied) return;
        applied = n;
        details = new Map(answers.map((a) => [a.order.code, a]));
        mine = list.orders.map((o) => (details.has(o.code) ? details.get(o.code).order : o));
        problem = '';
      } catch (err) {
        if (e !== epoch || n < applied) return;
        problem = err.status ? err.message : say('failed');
      }
      draw();
      watch();
    };
    // While an order waits for the owner, look at it every 30 s; stops when settled, hidden or gone.
    const inSight = () => document.visibilityState === 'visible' && [...spots.keys()].some((spot) => spot.isConnected);
    const watch = () => {
      clearTimeout(timer);
      const waiting = mine.filter((o) => o.state === 'said' || o.state === 'cash');
      if (!waiting.length || !inSight()) return;
      timer = setTimeout(async () => {
        if (!inSight()) return;
        const e = epoch;
        const now = await Promise.all(waiting.map((o) => call('GET', `order?code=${o.code}`))).catch(() => null);
        if (e !== epoch) return;
        // Drawn again only when something was decided: a note half typed elsewhere is left alone.
        if (now && now.some((a, i) => a.order.seen !== waiting[i].seen)) load(); else watch();
      }, 30000);
    };
    const copyWays = (ways) => ways.map((w) => ({ id: w.id, kind: w.kind, name: w.name, lines: w.lines.map((l) => l.slice()), note: w.note, picture: w.picture }));
    // `from` is the saved ways the typing started from; `clash` says what changed on both sides.
    const formOf = (setup) => ({ base: setup.version, from: copyWays(setup.ways), clash: new Map(), dirty: false, stamp: ++stamps, ways: copyWays(setup.ways) });
    // A save was refused because another one came first. What was not touched here takes the saved
    // value. What both changed keeps the typed words and shows what is saved now, so it goes over
    // that only on a Save made after seeing it.
    const merge = (into, setup) => {
      const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
      const from = new Map(into.from.map((w) => [w.id, w]));
      const saved = new Map(copyWays(setup.ways).map((w) => [w.id, w]));
      const clash = new Map();
      const ways = [];
      for (const mine of into.ways) {
        const was = from.get(mine.id);
        const now = saved.get(mine.id);
        const c = {};
        if (!now) {
          if (was && same(was, mine)) continue; // removed elsewhere, not touched here
          c.gone = !!was;
        } else {
          if (was && mine.kind === was.kind) {
            // Made cash elsewhere while its lines or picture changed here: cash would drop them.
            c.cash = mine.kind === 'pay' && now.kind === 'cash' && !(same(mine.lines, was.lines) && mine.picture === was.picture);
            if (!c.cash) mine.kind = now.kind;
          }
          for (const k of c.cash ? ['name', 'note'] : ['name', 'note', 'picture']) {
            if (was && mine[k] === was[k]) mine[k] = now[k];
            else if (mine[k] !== now[k] && !(was && now[k] === was[k])) c[k] = now[k];
          }
          const old = was ? was.lines : [];
          if (c.cash) { /* the lines here stay: a cash way has none to take */ }
          else if (was && same(mine.lines, old)) mine.lines = now.lines;
          // The lines go as one: they have no ids, so two sets of them cannot be matched line by line.
          else if (!same(mine.lines, now.lines) && !(was && same(now.lines, old))) c.lines = now.lines.map((l) => l.join(' ')).join('; ');
        }
        ways.push(mine);
        clash.set(mine.id, c);
      }
      for (const now of saved.values()) {
        const was = from.get(now.id);
        // Removed here: it stays removed unless it changed elsewhere since.
        if (into.ways.some((w) => w.id === now.id) || (was && same(was, now))) continue;
        if (was) clash.set(now.id, { back: true });
        ways.push(now);
      }
      Object.assign(into, { ways, clash, from: copyWays(setup.ways), base: setup.version, stamp: ++stamps });
    };
    let ownerReads = 0;
    const loadOwner = async () => {
      if (!isOwner) return;
      const n = ++ownerReads;
      const e = epoch;
      try {
        const [setup, all] = await Promise.all([call('GET', 'setup'), call('GET', 'all')]);
        if (n !== ownerReads || e !== epoch || !isOwner) return;
        owned = { setup, orders: all.orders, totals: all.totals };
        if (!form || (!form.dirty && form.base !== setup.version)) form = formOf(setup);
        ownerProblem = false;
      } catch {
        if (n !== ownerReads || e !== epoch) return;
        ownerProblem = true;
      }
      draw();
    };
    const dropOwner = () => { isOwner = false; owned = null; form = null; asking = null; ownerProblem = false; ownerAsks += 1; };
    const checkOwner = (ask) => {
      const n = ++ownerAsks;
      ask.then((yes) => {
        if (n !== ownerAsks) return;
        if (!yes) { if (isOwner) { dropOwner(); draw(); } return; }
        isOwner = true;
        loadOwner();
      }, () => {}); // no answer: what stands, typed words included, stays
    };

    // The server counts a press once, so after a lost answer pressing again is safe.
    const press = async (code, path, body, after) => {
      if (busy.has(code)) return;
      busy.add(code);
      draw();
      try {
        await call('POST', path, body);
      } catch (err) {
        kit.say(err.status === 409 ? say('moved') : err.status ? err.message : say('unsure'), true);
      }
      await after(); // buttons stay off until what stands now is drawn
      busy.delete(code);
      draw();
      document.dispatchEvent(new Event('vk-local-pay'));
    };

    // ---- the buyer ----
    const card = (o) => {
      const d = details.get(o.code);
      if (!drafts.has(o.code)) drafts.set(o.code, { note: '', way: '' });
      const draft = drafts.get(o.code);
      const box = kit.el('article', 'vklp-card');
      box.tabIndex = -1;
      box.setAttribute('data-code', o.code);
      box.append(kit.el('h3', '', o.about || say('order')), row(say('amount'), money(o), (o.amount / 10 ** o.digits).toFixed(o.digits)), row(say('code'), o.code));
      const ways = d ? d.ways : [];
      const unset = !!d && !d.setUp;
      if (!(unset && o.state === 'open')) {
        const status = kit.el('p', '', say(`s_${o.state}`));
        status.setAttribute('role', 'status');
        box.append(status);
      }
      if (o.state === 'open') box.append(kit.el('p', 'vklp-mute', say('until', { date: when(o.ends) })));
      if (unset) box.append(kit.el('p', 'vklp-warn', say('notSetUp')));
      if (d && d.changed) box.append(kit.el('p', 'vklp-warn', say('changed', { date: when(d.changed) })));
      const way = ways.find((w) => w.id === draft.way) || (o.state === 'cash' && ways.find((w) => w.kind === 'cash')) || ways[0];
      if (way) {
        if (ways.length > 1) {
          const picks = kit.el('div', 'vklp-acts');
          picks.setAttribute('role', 'group');
          picks.setAttribute('aria-label', say('pick'));
          for (const w of ways) {
            const b = button('', w.name, () => { draft.way = w.id; draw(); });
            b.setAttribute('aria-pressed', String(w === way));
            picks.append(b);
          }
          box.append(picks);
        } else box.append(kit.el('strong', '', way.name));
        for (const [label, value] of way.lines) box.append(row(label, value));
        if (way.note) box.append(kit.el('p', '', way.note));
        if (way.picture) box.append(picture(`picture?code=${o.code}&picture=${way.picture}`));
      }
      const version = versionShown(o.code, way ? d.version : 0) || (d ? d.version : 0);
      const body = (used) => ({ code: o.code, seen: o.seen, way: used ? used.id : '', version, note: draft.note });
      const cash = !!way && way.kind === 'cash';
      if (cash && (o.state === 'open' || o.state === 'not-received')) {
        const b = button('vklp-main', say('payCash'), () => press(o.code, 'cash', body(way), load));
        b.disabled = busy.has(o.code);
        box.append(b);
      }
      // "Not received" asks for "I have paid" again, so that button stays with only cash, or nothing, left.
      if (cash ? o.state === 'not-received' && ways.every((w) => w.kind === 'cash') : o.state === 'expired' || (o.state !== 'said' && LIVE.includes(o.state) && (way || o.state === 'not-received'))) {
        const f = kit.el('form');
        const label = kit.el('label', '', say('yourNote'));
        const input = kit.el('input');
        input.value = draft.note;
        input.maxLength = 80;
        input.dir = 'auto';
        input.addEventListener('input', () => { draft.note = input.value; });
        label.append(input);
        const b = button('vklp-main', say('paid'));
        b.type = 'submit';
        b.disabled = busy.has(o.code);
        f.append(label, b);
        f.addEventListener('submit', (event) => { event.preventDefault(); press(o.code, 'said', body(cash ? null : way), load); });
        box.append(f);
      }
      return box;
    };

    // ---- the owner ----
    const check = (o) => {
      const li = kit.el('li', 'vklp-card');
      li.setAttribute('data-code', o.code);
      const head = kit.el('strong', '', `${money(o)} · `);
      head.append(kit.el('bdi', '', o.code));
      li.append(head);
      if (o.about) li.append(kit.el('p', '', o.about));
      li.append(kit.el('p', 'vklp-mute', o.state === 'open' || o.state === 'expired' ? say(`o_${o.state}`) : `${say(`o_${o.state}`)} · ${ago(o.at)}`));
      const used = owned.setup.ways.find((w) => w.id === o.way);
      if (used) li.append(kit.el('p', 'vklp-mute', used.name));
      if (o.note) li.append(kit.el('p', '', say('theirNote', { note: o.note })));
      if (o.late && o.state === 'said') li.append(kit.el('p', 'vklp-warn', say('afterOut')));
      if (o.older && o.state === 'said') li.append(kit.el('p', 'vklp-warn', say('older')));
      const acts = kit.el('div', 'vklp-acts');
      if (asking && asking.code === o.code) {
        const { status, seen, at } = asking;
        const soon = () => Date.now() - at < 400; // the second half of a double tap is not an answer
        const yes = button('vklp-main vklp-yes', say(`yes_${status}`), () => {
          if (soon()) return;
          asking = null;
          press(o.code, 'decide', { code: o.code, status, seen }, loadOwner);
        });
        acts.append(kit.el('p', '', say(`ask_${status}`, { amount: money(o), code: o.code })), button('', say('back'), () => { if (!soon()) { asking = null; draw(); } }), yes);
      } else {
        const ask = (status) => () => {
          asking = { code: o.code, status, seen: o.seen, at: Date.now() };
          draw();
          const yes = document.querySelector('.vklp-yes');
          if (yes) yes.focus();
        };
        if (o.state !== 'received') acts.append(button('vklp-main', say('received'), ask('received')));
        if (o.state === 'said' || o.state === 'cash' || o.state === 'received') acts.append(button('', say('notReceived'), ask('not-received')));
      }
      for (const b of acts.querySelectorAll('button')) b.disabled = busy.has(o.code);
      li.append(acts);
      return li;
    };

    const changed = () => { form.dirty = true; form.stamp = ++stamps; draw(); };
    const elsewhere = (saved) => say('elsewhere', { value: saved || say('nothing') });
    const field = (label, value, max, set, saved) => {
      const box = kit.el('label', '', label);
      const input = kit.el('input');
      input.value = value;
      input.maxLength = max;
      input.dir = 'auto';
      input.addEventListener('input', () => { set(input.value); form.dirty = true; });
      box.append(input);
      if (saved !== undefined) box.append(kit.el('small', 'vklp-warn', elsewhere(saved)));
      return box;
    };
    const choose = async (w, file) => {
      if (!file || busy.has('setup')) return;
      const e = epoch;
      busy.add('setup');
      form.dirty = true; // a newer answer must not replace the form this picture goes into
      try {
        const sent = await call('POST', 'code-picture', { data: await shrink(file) });
        if (e === epoch) w.picture = sent.picture;
      } catch (err) {
        kit.say(err && err.status ? err.message : say('badPicture'), true);
      }
      busy.delete('setup');
      if (e === epoch && form) changed();
    };
    const wayBox = (w) => {
      const box = kit.el('fieldset', 'vklp-card');
      const c = form.clash.get(w.id) || {};
      const warn = (text) => kit.el('p', 'vklp-warn', text);
      const tickBox = kit.el('label', 'vklp-check');
      const tick = kit.el('input');
      tick.type = 'checkbox';
      tick.checked = w.kind === 'cash';
      tick.addEventListener('change', () => { w.kind = tick.checked ? 'cash' : 'pay'; changed(); });
      tickBox.append(tick, kit.el('span', '', say('isCash')));
      box.append(kit.el('legend', '', w.name || say('newWay')));
      if (c.gone) box.append(warn(say('goneElsewhere')));
      if (c.back) box.append(warn(say('keptElsewhere')));
      box.append(field(say('name'), w.name, 40, (v) => { w.name = v; }, c.name), tickBox);
      if (c.cash) box.append(warn(elsewhere(say('isCash'))));
      if (w.kind === 'pay') {
        w.lines.forEach((pair, i) => box.append(field(say('label'), pair[0], 30, (v) => { pair[0] = v; }), field(say('value'), pair[1], 100, (v) => { pair[1] = v; })));
        if (c.lines !== undefined) box.append(warn(elsewhere(c.lines)));
        if (w.lines.length < 6) box.append(button('', say('addLine'), () => { w.lines.push(['', '']); changed(); }));
      }
      box.append(field(say('note'), w.note, 300, (v) => { w.note = v; }, c.note));
      if (w.kind === 'pay') {
        const label = kit.el('label', '', say('picture'));
        const file = kit.el('input');
        file.type = 'file';
        file.accept = 'image/*';
        file.addEventListener('change', () => choose(w, file.files && file.files[0]));
        label.append(file);
        box.append(label);
        if (w.picture) box.append(picture(`owner-picture?picture=${w.picture}`), button('', say('dropPicture'), () => { w.picture = ''; changed(); }));
        if (c.picture !== undefined) box.append(warn(elsewhere(c.picture && say('pictureBelow'))));
        if (c.picture) box.append(picture(`owner-picture?picture=${c.picture}`));
      }
      box.append(button('', say('removeWay'), () => { form.ways.splice(form.ways.indexOf(w), 1); changed(); }));
      return box;
    };
    const save = async () => {
      if (busy.has('setup')) { kit.say(say('wait'), true); return; }
      const e = epoch;
      const sent = form;
      const was = JSON.stringify(sent.ways);
      busy.add('setup');
      try {
        const setup = await call('POST', 'setup', { base: sent.base, ways: sent.ways });
        if (e === epoch && form === sent) {
          owned.setup = setup;
          // Words typed while this was on its way stay; the next Save goes on top of this one.
          if (JSON.stringify(sent.ways) === was) form = formOf(setup);
          else {
            if (sent.clash.size) sent.stamp = ++stamps;
            Object.assign(sent, { base: setup.version, from: copyWays(setup.ways), clash: new Map() });
          }
        }
        kit.say(say('saved'));
      } catch (err) {
        kit.say(err.status === 409 ? say('changedSave') : err.status ? err.message : say('unsure'), true);
        if (err.status === 409) await call('GET', 'setup').then((setup) => { if (e === epoch && form === sent) { owned.setup = setup; merge(sent, setup); } }, () => {});
      }
      busy.delete('setup');
      if (e === epoch) { draw(); loadOwner(); }
    };
    const setupForm = () => {
      const box = kit.el('section');
      const { setup } = owned;
      box.append(kit.el('h3', '', say('setup')));
      if (!setup.ways.length) box.append(kit.el('p', 'vklp-warn', say('setupNone')));
      const f = kit.el('form');
      f.noValidate = true;
      for (const w of form.ways) f.append(wayBox(w));
      if (form.ways.length < 5) f.append(button('', say('addWay'), () => { form.ways.push({ id: newKey().slice(0, 8), kind: 'pay', name: '', lines: [['', '']], note: '', picture: '' }); changed(); }));
      const submit = button('vklp-main', say('save'));
      submit.type = 'submit';
      f.append(submit);
      f.addEventListener('submit', (event) => { event.preventDefault(); save(); });
      box.append(f);
      if (setup.version) box.append(kit.el('p', 'vklp-mute', say('savedOn', { date: when(setup.at) })));
      if (setup.earlier.length) {
        const past = kit.el('details');
        past.append(kit.el('summary', '', say('earlier')));
        for (const v of setup.earlier) past.append(kit.el('p', 'vklp-mute', `${when(v.at)}: ${v.ways.map((w) => [w.name, ...w.lines.map((l) => l.join(' ')), w.note].filter(Boolean).join(', ')).join('; ')}`));
        box.append(past);
      }
      return box;
    };

    // ---- drawing ----
    const mark = (n) => [(n.closest('[data-code]') || n).getAttribute('data-code'), n.tagName, n.getAttribute('aria-label') || n.textContent].join('|');
    const draw = () => {
      const had = document.activeElement; // drawing again must not drop a keyboard's place
      const held = had && had.closest('.vklp') ? mark(had) : '';
      for (const [spot, s] of spots) {
        if (!spot.isConnected) { spots.delete(spot); continue; }
        const only = spot.getAttribute('data-order');
        // A received order leaves after a week; one that ran out stays a month, for money sent late.
        const list = mine.filter((o) => (only ? o.code === only : LIVE.includes(o.state) || Date.now() - (o.state === 'expired' ? o.ends : o.at) < (o.state === 'expired' ? 30 : 7) * 864e5));
        s.mine.textContent = '';
        if (forBuyer(spot)) {
          if (problem) s.mine.append(kit.el('p', 'vklp-warn', problem), button('', say('retry'), load));
          if (blocked && !kit.token() && list.length) s.mine.append(kit.el('p', 'vklp-warn', say('noStore')));
          for (const o of list) s.mine.append(card(o));
        }
        s.checks.textContent = '';
        if (ownerProblem && forOwner(spot)) s.checks.append(kit.el('p', 'vklp-warn', say('failed')), button('', say('retry'), loadOwner));
        if (!owned || !forOwner(spot)) { s.setup.textContent = ''; s.formAt = 0; continue; }
        const ul = kit.el('ul');
        for (const o of owned.orders) ul.append(check(o));
        s.checks.append(kit.el('h3', '', say('toCheck')), kit.el('p', 'vklp-mute', say('hint')));
        for (const t of owned.totals) s.checks.append(kit.el('p', '', say('totals', { waiting: money(t, t.waiting), received: money(t, t.received) })));
        s.checks.append(owned.orders.length ? ul : kit.el('p', 'vklp-mute', say('none')));
        if (s.formAt !== form.stamp) {
          s.setup.textContent = '';
          s.setup.append(setupForm());
          s.formAt = form.stamp;
        }
      }
      if (!held || had.isConnected) return;
      const back = [...document.querySelectorAll('.vklp button, .vklp input')].find((n) => mark(n) === held);
      if (back) back.focus();
    };

    const mount = (root, options) => {
      const top = root || document;
      const found = [...top.querySelectorAll('[data-vk="local-pay"]')];
      if (top.matches && top.matches('[data-vk="local-pay"]')) found.unshift(top);
      // A spot taken off the page was forgotten by draw(); put back, it is drawn again.
      const fresh = found.filter((spot) => !spots.has(spot) || !spot.querySelector('.vklp'));
      if (!fresh.length) return;
      if (whose === undefined) whose = kit.token();
      kit.css('vk-local-pay-css', CSS);
      for (const spot of fresh) {
        for (const old of spot.querySelectorAll('.vklp')) old.remove();
        try { Object.assign(words, JSON.parse(spot.getAttribute('data-words') || '{}')); } catch { console.warn('[vk-features] local-pay: data-words is not JSON'); }
        Object.assign(words, options && options.words);
        const box = kit.el('div', 'vklp');
        const s = { mine: kit.el('div'), checks: kit.el('div'), setup: kit.el('div'), formAt: 0 };
        box.append(s.mine, s.checks, s.setup);
        spot.appendChild(box);
        spots.set(spot, s);
      }
      draw();
      load();
      if (fresh.some(forOwner)) checkOwner(kit.owner());
    };
    /** Draw this order (after the app's server made it) and bring it into view. */
    const show = async (code) => {
      mount(document);
      await load();
      for (const s of spots.values()) {
        const found = [...s.mine.querySelectorAll('[data-code]')].find((n) => n.getAttribute('data-code') === code);
        if (!found) continue;
        if (found.scrollIntoView) found.scrollIntoView({ block: 'nearest' });
        found.focus();
        return true;
      }
      return false;
    };

    window.vkLocalPay = { headers, show, mount };

    for (const name of ['vk-session', 'vk-sign-in', 'vk-reset']) {
      document.addEventListener(name, () => {
        // 'vk-session' is said on every page load too. What is shown is read again either way; typed
        // words go only on a reset or when the person changed.
        if (name === 'vk-reset' || kit.token() !== whose) {
          whose = kit.token();
          epoch += 1;          // nothing of the last person stays drawn
          mine = []; details = new Map(); problem = '';
          drafts.clear(); pictures.clear(); busy.clear();
          dropOwner();
          draw();
        }
        if (name === 'vk-session') away = false;
        if (!spots.size) return;
        load();
        if (wanted(forOwner)) checkOwner(kit.send('GET', '/api/owner/me').then((me) => !!(me && me.owner)));
      });
    }
    // The store's own sign-in (features/accounts) says so: what they had to pay goes with them, and so does
    // an answer on its way. Until the server has said who is here now ('vk-session') nothing is read: it may
    // still know the one who left.
    document.addEventListener('vk:shopper-left', () => {
      away = true;
      applied = ++reads;
      mine = []; details = new Map(); problem = '';
      drafts.clear(); pictures.clear();
      clearTimeout(timer);
      draw();
    });
    // Back from the bank's app, or the owner answered meanwhile.
    document.addEventListener('visibilitychange', () => {
      if (spots.size && document.visibilityState === 'visible') { load(); loadOwner(); } else clearTimeout(timer);
    });
    kit.ready(() => { mount(document); });
    kit.done();
  } catch (err) {
    console.error('[vk-features] local-pay:', err);
  }
})();
