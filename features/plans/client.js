// plans, the page side: plan cards, checkout by card, and "Manage plan".
// (Server side, the rules and what is saved: features/plans/server.js. The plans
// and their prices: features/plans/list.js.)
//
// In the page, with no code at all:
//
//   <div data-vk="plans"></div>    the plan cards are put here, with their buttons
//
// From the app's own code:
//
//   vkPlans.get()        Promise of { plans, currency, accounts, open, signedIn, plan, owned, subscription, pending }
//                        plan: the id this person has paid for, or null. open: can a card be taken yet?
//                        unsure: true from a sign-in until the first answer about that person: what they have is not known
//   vkPlans.buy(id)      go and pay for that plan (asks a signed-out person to sign in first)
//   vkPlans.cancel()     stop the subscription at the end of the time paid for; Promise of the same as get()
//   vkPlans.mount(el)    draw the cards into el
//   document.addEventListener('vk-plans', (e) => e.detail)   after each change, the same as get()
//
// buy and cancel reject with an Error whose message is fit to show. The page only
// shows what a person has: what they may see or do is decided on the server, with
// plans.paidPlan(req). After paying, the person lands back on the page they left
// and the plan is confirmed there by itself.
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

    const CHECKOUT_ID = /^cs_[A-Za-z0-9_]{1,250}$/;
    const t = kit.words('plans');
    const WANT_MS = 10 * 60 * 1000; // a plan picked before signing in is carried on with for this long
    const CSS = '.vk-plans{display:grid;gap:1rem}'
      + '.vk-plans-cards{display:grid;gap:1rem;grid-template-columns:1fr}'
      + '@media (min-width:640px){.vk-plans-cards{grid-template-columns:repeat(auto-fit,minmax(15rem,1fr))}}'
      + '.vk-plans-card{position:relative;display:flex;flex-direction:column;margin:0;padding:1.25rem;border:1px solid var(--border,#ddd);border-radius:var(--radius,16px);background:var(--card,transparent)}'
      + '.vk-plans-card.vk-plans-mine{border-color:transparent;background:linear-gradient(var(--card,#fff),var(--card,#fff)) padding-box,var(--grad,var(--accent,#6b4eff)) border-box}'
      + '.vk-plans-name{margin:0;padding-inline-end:6.5rem;font-size:1.0625rem;font-weight:700;letter-spacing:-.015em}'
      + '.vk-plans-tag{position:absolute;inset-block-start:1.25rem;inset-inline-end:1.25rem;padding:.125rem .625rem;border-radius:999px;background:var(--grad,var(--accent,#6b4eff));color:var(--on-accent,#fff);font-size:var(--text-xs,.75rem);font-weight:700}'
      + '.vk-plans-about{margin:.25rem 0 0;color:var(--mute,#767676);font-size:.9375rem}'
      + '.vk-plans-price{margin:.5rem 0 .75rem;font-size:2.25rem;font-weight:800;letter-spacing:-.04em;line-height:1.15}'
      + '.vk-plans-price small{font-size:.875rem;font-weight:500;letter-spacing:0;color:var(--mute,#767676)}'
      + '[dir=rtl] :is(.vk-plans-name,.vk-plans-price,.vk-plans-manage strong){letter-spacing:0}' // Arabic letters are joined
      + '.vk-plans-perks{flex:1;margin:0 0 1rem;padding:0;color:var(--mute,#767676);font-size:.9375rem}'
      + '.vk-plans-perks li{position:relative;padding-inline-start:1.5rem;list-style:none}'
      + '.vk-plans-perks li::before{content:"✓";position:absolute;inset-inline-start:0;color:var(--accent,#6b4eff);font-weight:800}'
      + '.vk-plans-card button{inline-size:100%;min-block-size:2.75rem;margin:auto 0 0}'
      + '.vk-plans-note{margin:0;color:var(--mute,#767676);font-size:var(--text-sm,.875rem)}'
      + '.vk-plans-owner{padding:.75rem 1rem;border:1px dashed var(--border,#ddd);border-radius:var(--radius,16px)}'
      + '.vk-plans-wait{min-block-size:12rem;border:1px solid var(--border,#ddd);border-radius:var(--radius,16px);background:var(--card,transparent)}'
      + '.vk-plans-manage{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.75rem;padding:1rem 1.25rem;border:1px solid var(--border,#ddd);border-radius:var(--radius,16px);background:var(--card,transparent)}'
      + '.vk-plans-manage div{flex:1 1 14rem}'
      + '.vk-plans-manage p{margin:0;font-size:.9375rem}'
      + '.vk-plans-manage strong{display:block;font-size:var(--text-xs,.75rem);font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--mute,#767676)}'
      + '.vk-plans-manage button{inline-size:auto;min-block-size:2.75rem;margin:0}'
      + '@media (max-width:479px){.vk-plans-manage button{inline-size:100%}}'
      + 'dialog.vk-plans-ask>article{max-inline-size:26rem}'
      + 'button.vk-plans-x.vk-plans-x{all:unset;box-sizing:border-box;float:inline-end;flex:none;display:grid;place-items:center;inline-size:2.75rem;block-size:2.75rem;margin-block:-.625rem;margin-inline:.5rem -.625rem;border-radius:50%;color:inherit;font-size:1.125rem;line-height:1;cursor:pointer;-webkit-tap-highlight-color:transparent}button.vk-plans-x.vk-plans-x:focus-visible{outline:2px solid var(--accent,#4f46e5);outline-offset:-2px}'
      + '.vk-plans-ask-row{display:grid;gap:.5rem;margin-block-start:1rem}'
      + '@media (min-width:480px){.vk-plans-ask-row{grid-template-columns:1fr 1fr}}'
      + '.vk-plans-ask-row button{inline-size:100%;margin:0}'
      // An app with no dialog styles of its own (its `* { margin: 0 }` would pin this to a corner): a card
      // in the middle of a dimmed page. As weak as a rule can be, so a stylesheet's own dialog wins.
      + ':where(dialog.vk-plans-ask[open]){display:flex;align-items:center;justify-content:center;position:fixed;inset:0;margin:0;box-sizing:border-box;inline-size:100%;block-size:100%;max-inline-size:none;max-block-size:none;padding:1rem;border:0;background:rgba(0,0,0,.55);color:var(--fg,#111)}'
      + ':where(dialog.vk-plans-ask>article){box-sizing:border-box;inline-size:100%;max-block-size:100%;overflow-y:auto;padding:1.25rem;border-radius:var(--radius,16px);background:var(--card,#fff)}';

    // Who a call is made as: the session's token, or '' for nobody.
    const who = () => kit.token() || '';
    const quiet = () => { /* already shown, or shown by the next read */ };

    const roots = new Set(); // where the cards are drawn
    let state = null;        // the last answer of /api/plans/me
    let shown = who();       // whose answer `state` is
    let applied = 0;         // when the server looked for the answer `state` shows: its `at`
    let failed = false;      // the first read did not come back
    let isOwner = false;
    let busy = '';           // the plan being bought right now, or 'cancel': by the person who is here (personChanged frees it)
    let wanted = null;       // { plan, at }: picked while signed out, carried on with after the sign-in

    // ---- words ----
    const money = (cents, currency) => {
      const code = String(currency || 'usd').toUpperCase();
      try {
        // A price is in the currency's smallest unit: cents for dollars, whole yen for yen.
        // (Stripe counts two currencies in hundredths that have no smaller unit.)
        const digits = /^(ISK|UGX)$/.test(code) ? 2 : new Intl.NumberFormat(kit.locale(), { style: 'currency', currency: code }).resolvedOptions().maximumFractionDigits;
        const amount = cents / Math.pow(10, digits);
        return new Intl.NumberFormat(kit.locale(), { style: 'currency', currency: code, minimumFractionDigits: Number.isInteger(amount) ? 0 : digits, maximumFractionDigits: digits }).format(amount);
      } catch {
        return `${(cents / 100).toFixed(2)} ${code}`;
      }
    };
    const day = (iso) => {
      const date = iso ? new Date(iso) : null;
      if (!date || Number.isNaN(date.getTime())) return '';
      try { return date.toLocaleDateString(kit.locale(), { year: 'numeric', month: 'long', day: 'numeric' }); } catch { return date.toDateString(); }
    };
    const costs = (plan) => (plan.every === 'once' ? t('{price} one time') : plan.every === 'year' ? t('{price} / year') : t('{price} / month'));
    /** "$9 / month" in `node`: the price itself is the big part, wherever the language puts it. */
    const putPrice = (node, plan) => {
      node.replaceChildren(...costs(plan).split(/(\s*\{price\}\s*)/).filter(Boolean).flatMap((part) => {
        if (!part.includes('{price}')) return [kit.el('small', '', part)];
        const [before, after] = part.split('{price}');
        return [before, kit.el('bdi', '', money(plan.price, state.currency)), after];
      }));
      return node;
    };
    // A cancelled plan whose paid time is up, as the server says (never judged by this device's clock).
    // The server lists it a little longer, until payments says it ended.
    const ended = (sub) => !!sub && sub.ended === true;
    /** A plan's name, or '' for one the owner has taken off the list: that is "your plan". */
    const nameOf = (id) => {
      const plan = state && state.plans.find((p) => p.id === id);
      return plan ? plan.name : '';
    };
    /** The owner's own words: never translated, and in their own direction inside the page's. */
    const own = (tag, className, text) => {
      const node = kit.el(tag, className);
      node.append(kit.el('bdi', '', text));
      return node;
    };
    /** A line with the plan's name in its {name}. */
    const named = (node, line, id) => kit.fill(node, line, { get name() { return kit.el('bdi', '', nameOf(id)); } }); // new each time: a line may say it twice

    // ---- the answers ----
    const view = (data) => ({
      plans: Array.isArray(data && data.plans) ? data.plans : [],
      currency: (data && data.currency) || 'usd',
      accounts: !!(data && data.accounts),
      open: !!(data && data.open),
      signedIn: !!(data && data.signedIn),
      plan: (data && data.plan) || null,
      owned: Array.isArray(data && data.owned) ? data.owned : [],
      subscription: (data && data.subscription) || null,
      pending: !!(data && data.pending),
      unsure: false,
    });
    const apply = (next) => {
      state = next;
      failed = false;
      // The owner is told what is missing. Asked only then, and once.
      if (!isOwner && (!state.accounts || !state.open || !state.plans.length)) {
        kit.owner().then((yes) => { if (yes && !isOwner) { isOwner = true; paint(); } });
      }
      paint();
      document.dispatchEvent(new CustomEvent('vk-plans', { detail: state }));
      return state;
    };
    // An answer can come back after the person signed in or out, or after a newer one.
    // It is used only when it was asked as the person here now, and is not older than what
    // is shown: the server says when it looked, so it does not matter which came first.
    // An answer that does not say it (an earlier version of the app, put back) is always used:
    // which of two such answers is newer is not known, and a reload shows what is true.
    const take = (as, data) => {
      if (as !== who()) return false;
      const at = Number(data && data.at) || 0;
      if (!at || at >= applied) {
        applied = at;
        shown = as;
        apply(view(data));
      }
      return true;
    };
    const get = () => {
      const as = who();
      return kit.send('GET', '/api/plans/me').then((data) => (take(as, data) ? state : get()), (err) => {
        if (as !== who()) return get();
        // Nothing is known about the person here now: the card says so, with "Try again", and shows no plans to
        // somebody who may already pay for one.
        if (!state || state.unsure) { state = null; failed = true; paint(); }
        throw err;
      });
    };

    const buy = async (id) => {
      const plan = String(id);
      // Nobody is signed in: an account first, then straight on to the checkout. The account is made in the
      // sign-in window when the app has one, else on the app's own You tab.
      const tab = window.vkSignIn ? null : document.querySelector('[data-screen="you"],[data-go="you"]');
      if (!who() && (window.vkSignIn || tab)) {
        wanted = { plan, at: Date.now() };
        if (tab) {
          // Bought from the app's sheet(): it goes first, or the tab opens behind it.
          for (const open of document.querySelectorAll('.sheet-backdrop')) open.click();
          tab.click();
          kit.say(t('Sign in or create an account first.'));
        } else window.vkSignIn.open('signup');
        return false;
      }
      const as = who();
      let data;
      try {
        data = await kit.send('POST', '/api/plans/checkout', { plan, back: location.pathname });
      } catch (err) {
        if (as !== who()) return false;
        throw err;
      }
      // Someone else is here now: they are not sent to a checkout the last person started, nor told how it went.
      if (as !== who()) return false;
      if (!data || typeof data.url !== 'string' || !/^https:/i.test(data.url)) throw new Error(t('Checkout could not be opened. Try again.'));
      location.assign(data.url);
      return true;
    };
    const cancel = async () => {
      const as = who();
      const data = await kit.send('POST', '/api/plans/cancel', {});
      take(as, data);
      return state; // of whoever is here now: somebody else's own is asked for by personChanged
    };
    /**
     * After paying: ask the server until it knows. Resolves to { paid, wait }, or null when
     * someone else is here now: an answer or a refusal that belongs to an earlier sign-in
     * changes nothing. Rejects only for the person who came back.
     */
    const confirm = async (sessionId) => {
      const as = who(); // the person who came back from paying: asked as them only, and no more once they are gone
      for (let tries = 0; ; tries += 1) {
        let data;
        try {
          data = await kit.send('POST', '/api/plans/confirm', sessionId ? { sessionId } : {});
        } catch (err) {
          if (as !== who()) return null;
          throw err;
        }
        if (!take(as, data)) return null;
        if (!data.wait || tries >= 5) return { paid: !!data.paid, wait: !!data.wait };
        await new Promise((r) => setTimeout(r, 2500));
        if (as !== who()) return null;
      }
    };

    // ---- the cards ----
    const press = async (id) => {
      if (busy) return;
      busy = id;
      paint();
      const as = who();
      try {
        if (await buy(id)) return; // on the way to the checkout: the button stays busy
      } catch (err) {
        kit.say(err.message, true);
        get().catch(quiet); // it may have said no because something changed
      }
      if (as !== who()) return personChanged(); // the buttons are the next person's now
      busy = '';
      paint();
    };

    let dialog = null;
    let drawings = []; // what the open window says: put there now, and again when the page's language changes
    const saying = (put) => { put(); drawings.push(put); };
    const closeAsk = () => {
      drawings = [];
      if (!dialog) return;
      const gone = dialog;
      dialog = null;
      try { if (gone.open && typeof gone.close === 'function') gone.close(); } catch { /* already closed */ }
      gone.remove();
    };
    /** "Cancel plan?": nothing is cancelled by one tap. */
    const askCancel = () => {
      const sub = state && state.subscription;
      if (!sub || dialog) return;
      const made = kit.el('dialog', 'vk-plans-ask');
      made.setAttribute('aria-labelledby', 'vk-plans-ask-title');
      made.addEventListener('close', () => { if (dialog === made) closeAsk(); });           // Esc
      made.addEventListener('click', (event) => { if (event.target === made) closeAsk(); }); // a tap outside it
      const article = kit.el('article');
      const head = kit.el('header');
      const x = kit.el('button', 'vk-plans-x', '✕');
      x.type = 'button';
      saying(() => x.setAttribute('aria-label', t('Close')));
      x.addEventListener('click', closeAsk);
      const title = kit.el('strong');
      saying(() => { title.textContent = t('Cancel plan?'); });
      title.id = 'vk-plans-ask-title';
      const heading = kit.el('p');
      heading.append(title);
      head.append(x, heading);
      const text = kit.el('p');
      saying(() => {
        const until = day(sub.renewsAt);
        const name = nameOf(sub.plan);
        let line = t('Your plan is stopped and you are not charged for it again.');
        if (sub.active && until) {
          line = name ? t('You keep {name} until {day}. After that it stops and you are not charged again.', { day: until })
            : t('You keep your plan until {day}. After that it stops and you are not charged again.', { day: until });
        } else if (sub.active) {
          line = name ? t('You keep {name} for the time you have paid for. After that it stops and you are not charged again.')
            : t('You keep your plan for the time you have paid for. After that it stops and you are not charged again.');
        }
        named(text, line, sub.plan);
      });
      const row = kit.el('div', 'vk-plans-ask-row');
      const keep = kit.el('button', 'btn quiet secondary');
      saying(() => { keep.textContent = t('Keep plan'); });
      keep.type = 'button';
      keep.addEventListener('click', closeAsk);
      const stop = kit.el('button', 'btn');
      saying(() => { stop.textContent = t('Cancel plan'); });
      stop.type = 'button';
      stop.addEventListener('click', async () => {
        if (busy) return;
        busy = 'cancel';
        stop.setAttribute('aria-busy', 'true');
        stop.disabled = true;
        keep.disabled = true;
        const as = who(); // the answer is for the person who pressed it: the next one's screen is left alone
        try {
          const now = await cancel();
          if (as !== who()) return personChanged();
          const ends = day(now && now.subscription && now.subscription.endsAt);
          busy = '';
          closeAsk();
          paint();
          kit.say(ends ? t('Cancelled. Your plan stays on until {day}.', { day: ends }) : t('Cancelled.'));
        } catch (err) {
          if (as !== who()) return personChanged();
          busy = '';
          closeAsk();
          paint();
          kit.say(err.message, true);
          get().catch(quiet);
        }
      });
      row.append(keep, stop);
      article.append(head, text, row);
      made.append(article);
      dialog = made;
      document.body.append(made);
      if (typeof made.showModal === 'function') made.showModal(); else made.setAttribute('open', '');
      keep.focus(); // the safe answer is the one under the thumb
    };

    const card = (plan) => {
      const sub = state.subscription;
      const subscribed = !!sub && sub.plan === plan.id;
      const unlocked = state.owned.includes(plan.id);
      const box = kit.el('div', subscribed || unlocked ? 'vk-plans-card vk-plans-mine' : 'vk-plans-card');
      box.append(own('h3', 'vk-plans-name', plan.name));
      if (subscribed) box.append(kit.el('span', 'vk-plans-tag', ended(sub) ? t('Ended') : sub.active ? t('Your plan') : t('Pending')));
      else if (unlocked) box.append(kit.el('span', 'vk-plans-tag', t('Unlocked')));
      if (plan.about) box.append(own('p', 'vk-plans-about', plan.about));
      box.append(putPrice(kit.el('p', 'vk-plans-price'), plan));
      const perks = kit.el('ul', 'vk-plans-perks');
      for (const perk of Array.isArray(plan.perks) ? plan.perks : []) perks.append(own('li', '', perk));
      box.append(perks);
      if (subscribed || unlocked) return box;
      const closed = !state.accounts || !state.open;
      // One plan at a time: while a plan or a payment stands, the row below says what to do.
      if (!closed && (sub || state.pending)) return box;
      const go = kit.el('button', 'btn', closed ? t('Coming soon') : plan.every === 'once' ? t('Unlock') : t('Subscribe'));
      go.type = 'button';
      go.disabled = closed || !!busy || state.unsure; // they may have one already: the answer is on its way
      if (busy === plan.id) go.setAttribute('aria-busy', 'true');
      go.addEventListener('click', () => { press(plan.id); });
      box.append(go);
      return box;
    };

    /** What the row says of the plan they have; {name} is still in it, for named(). */
    const standing = (sub) => {
      const name = nameOf(sub.plan);
      const until = { day: day(sub.endsAt) };
      if (ended(sub)) {
        if (!state.plans.length) return t('Your plan has ended.');
        return name ? t('{name} has ended. You can pick a plan again in a moment.') : t('Your plan has ended. You can pick a plan again in a moment.');
      }
      if (sub.status === 'past_due' && sub.endsAt) {
        if (until.day) {
          return name ? t('{name} is cancelled. A payment for it has not arrived yet: once it does, {name} stays on until {day}.', until)
            : t('Your plan is cancelled. A payment for it has not arrived yet: once it does, your plan stays on until {day}.', until);
        }
        return name ? t('{name} is cancelled. A payment for it has not arrived yet: once it does, {name} stays on until the end of the time you paid for.')
          : t('Your plan is cancelled. A payment for it has not arrived yet: once it does, your plan stays on until the end of the time you paid for.');
      }
      if (sub.status === 'past_due' && sub.active) {
        return name ? t('A payment for {name} has not arrived yet. {name} stays on a little longer while it is tried again.')
          : t('A payment for your plan has not arrived yet. Your plan stays on a little longer while it is tried again.');
      }
      if (!sub.active) {
        if (sub.status === 'incomplete') return t('Your first payment is being processed. Check back in a moment.');
        return name ? t('A payment for {name} has not arrived yet.') : t('A payment for your plan has not arrived yet.');
      }
      if (until.day) return name ? t('{name} is cancelled and stays on until {day}.', until) : t('Your plan is cancelled and stays on until {day}.', until);
      if (sub.endsAt) return name ? t('{name} is cancelled and stays on until the end of the time you paid for.') : t('Your plan is cancelled and stays on until the end of the time you paid for.');
      const next = { day: day(sub.renewsAt) };
      if (next.day) return name ? t('{name} renews on {day}.', next) : t('Your plan renews on {day}.', next);
      return name ? t('{name} is on.') : t('Your plan is on.');
    };
    /** "Manage plan": what the person has, when it renews or ends, and the way out. */
    const manage = () => {
      const sub = state.subscription;
      if (!sub && !state.pending) return null;
      const row = kit.el('div', 'vk-plans-manage');
      const words = kit.el('div');
      words.append(kit.el('strong', '', t('Manage plan')));
      const canCancel = !!sub && sub.status !== 'incomplete' && !sub.endsAt;
      words.append(sub ? named(kit.el('p'), standing(sub), sub.plan) : kit.el('p', '', t('Your payment is on its way. This unlocks as soon as it arrives.')));
      if (sub && !ended(sub) && state.plans.length > 1) words.append(kit.el('p', 'vk-plans-note', t('To change plans, cancel this one first. You can pick another once it has ended.')));
      row.append(words);
      if (canCancel) {
        const stop = kit.el('button', 'btn quiet secondary outline', t('Cancel plan'));
        stop.type = 'button';
        stop.disabled = !!busy;
        stop.addEventListener('click', askCancel);
        row.append(stop);
      }
      return row;
    };

    const draw = () => {
      const section = kit.el('section', 'vk-plans');
      if (!state) {
        if (!failed) {
          section.append(kit.el('div', 'vk-plans-wait'));
          section.setAttribute('aria-busy', 'true');
          return section;
        }
        const row = kit.el('div', 'vk-plans-manage');
        const words = kit.el('div');
        words.append(kit.el('p', '', t('Plans could not be loaded.')));
        const again = kit.el('button', 'btn quiet secondary outline', t('Try again'));
        again.type = 'button';
        again.addEventListener('click', () => { failed = false; paint(); get().catch(quiet); });
        row.append(words, again);
        section.append(row);
        return section;
      }
      if (!state.plans.length) {
        if (isOwner) section.append(kit.el('p', 'vk-plans-note vk-plans-owner', t('Only you see this: there are no plans yet. Ask your agent to add one.')));
        const mine = manage(); // the owner took the last plan off the list: whoever still pays for one can stop it
        if (mine) section.append(mine);
        return section;
      }
      if (!state.accounts) {
        section.append(isOwner
          ? kit.el('p', 'vk-plans-note vk-plans-owner', t('Only you see this: plans need accounts. Ask your agent to turn on sign-in.'))
          : kit.el('p', 'vk-plans-note', t('Plans need an account, and this app does not have accounts yet.')));
      } else if (!state.open && isOwner) {
        section.append(kit.el('p', 'vk-plans-note vk-plans-owner', t('Only you see this: nobody can pay until Stripe is connected. Ask your agent: "Connect Stripe".')));
      }
      const cards = kit.el('div', 'vk-plans-cards');
      for (const plan of state.plans) cards.append(card(plan));
      section.append(cards);
      const row = manage();
      if (row) section.append(row);
      return section;
    };
    function paint() {
      for (const root of [...roots]) {
        if (!root.isConnected) { roots.delete(root); continue; }
        root.replaceChildren(draw());
      }
    }

    const mount = (el) => {
      kit.css('vk-plans-css', CSS);
      const spots = el ? [el] : [...document.querySelectorAll('[data-vk="plans"]')];
      for (const spot of spots) roots.add(spot);
      paint();
      if (spots.length && (!state || state.unsure)) get().catch(quiet);
    };

    window.vkPlans = { get, buy, cancel, mount };

    // A sign-in or sign-out changes whose plan this is: the last person's goes from
    // the screen at once, before the answer. ('vk-reset' is the mobile starter's
    // "the session just ended".)
    const personChanged = () => {
      const now = who();
      if (now === shown) return;
      shown = now;
      const picked = wanted;
      wanted = null;
      busy = '';
      if (dialog) closeAsk();
      if (state) {
        applied = 0;
        apply({ ...state, signedIn: !!now, plan: null, owned: [], subscription: null, pending: false, unsure: !!now });
      }
      if (!roots.size && !picked) return;
      get().then((mine) => {
        // They picked a plan, then made an account: on to the checkout, unless they already have a plan.
        if (!picked || Date.now() - picked.at > WANT_MS || now !== who()) return;
        if (mine.signedIn && mine.open && !mine.subscription && !mine.pending && !mine.owned.includes(picked.plan)) press(picked.plan);
      }).catch(quiet);
    };
    for (const name of ['vk-session', 'vk-sign-in', 'vk-reset']) document.addEventListener(name, personChanged);

    // The page's language changed: everything that is on the screen is said again.
    document.addEventListener('vk-language', () => {
      paint();
      for (const put of drawings) put();
    });

    // Back from the checkout with the browser's back button: the page is shown as it was left.
    window.addEventListener('pageshow', (event) => {
      if (!event.persisted) return;
      busy = '';
      paint();
      if (roots.size) get().catch(quiet);
    });
    // A payment on its way is asked about again when the person comes back to the page.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && state && state.pending && roots.size) get().catch(quiet);
    });

    /** Back from the checkout? Reads the marks it left on the address and takes them off. */
    const landed = () => {
      let params;
      try { params = new URLSearchParams(location.search); } catch { return null; }
      const how = params.get('vk-plans');
      if (how !== 'paid' && how !== 'back') return null;
      const session = params.get('session_id') || '';
      params.delete('vk-plans');
      params.delete('session_id');
      const rest = params.toString();
      try { history.replaceState(history.state, '', location.pathname + (rest ? `?${rest}` : '') + location.hash); } catch { /* the address stays as it is */ }
      return how === 'paid' ? { sessionId: CHECKOUT_ID.test(session) ? session : null } : null;
    };

    kit.ready(() => {
      const paid = landed();
      mount();
      if (!paid) return;
      if (!who()) {
        kit.say(t('Sign in to see your plan.'));
        return;
      }
      confirm(paid.sessionId).then((now) => {
        if (!now) return;
        if (now.paid) kit.say(t('Thank you. You are all set.'));
        else if (now.wait) kit.say(t('Your payment is on its way. This unlocks as soon as it arrives.'));
        else kit.say(t('That checkout did not finish. You can try again.'), true);
      }, (err) => {
        kit.say(err.message, true);
        get().catch(quiet);
      });
    });
    kit.done();
  } catch (err) {
    console.error('[vk-features] plans:', err);
  }
})();
