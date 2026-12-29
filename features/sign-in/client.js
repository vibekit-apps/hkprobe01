// sign-in, the page side: accounts with an email and a password.
// (Server side and what is saved: features/sign-in/server.js and auth.js.)
//
// With the flag on, a "Sign in" button shows in the top bar; it opens a small
// window to sign in or make an account. To put the button somewhere else:
//
//   <span data-vk="sign-in"></span>
//
// From the app's own code:
//
//   vkSignIn.user()           { id, email, name, createdAt }, or null, straight away
//   vkSignIn.ready            Promise of the same, once the saved session is checked
//   vkSignIn.open()           open the sign-in window (the account window when signed in)
//   vkSignIn.signOut()        Promise, signed out when it resolves
//   vkSignIn.fetch(url, opt)  fetch() that sends who is signed in to the app's own /api routes
//   document.addEventListener('vk-sign-in', (e) => e.detail.user)   after each sign-in or sign-out
//                             (user is null while a new session is still being checked)
//
// On the server, a route knows who is asking with
//   require('./features/sign-in/auth').userFor(req)
//
// It speaks the page's <html lang>. The English is here, the other languages in words/<code>.json. To add one, or to word
// a line otherwise, write features/words/<code>.json ({ "Sign in": "Log in" }); it wins, and this file stays as it is.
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

    const t = kit.words('sign-in');
    const TOKEN = 'vk-sign-in-token';
    const CSS = '@media (max-width:575px){nav.top ul:last-child li.vk-sign-in-item.vk-sign-in-item{display:flex}}dialog.vk-sign-in>article{max-inline-size:26rem}button.vk-sign-in-x.vk-sign-in-x{all:unset;box-sizing:border-box;float:inline-end;flex:none;display:grid;place-items:center;inline-size:2.75rem;block-size:2.75rem;margin-block:-.625rem;margin-inline:.5rem -.625rem;border-radius:50%;color:inherit;font-size:1.125rem;line-height:1;cursor:pointer;-webkit-tap-highlight-color:transparent}button.vk-sign-in-x.vk-sign-in-x:focus-visible{outline:2px solid var(--accent,#4f46e5);outline-offset:-2px}dialog.vk-sign-in form{margin-block-end:0}.vk-sign-in-status{min-block-size:1.5rem;margin-block-end:.5rem;color:var(--danger,#c62828);font-size:var(--text-sm,.875rem)}.vk-sign-in-swap{inline-size:100%;margin-block:.75rem 0}[dir=rtl] dialog.vk-sign-in input[dir=ltr]{text-align:right}';

    let memory = null;  // the token for this visit only, while the browser's storage cannot be used (private mode)
    let closed = false; // true from a read or a save that storage refused, until a save works again
    let user = null;
    let dialog = null;
    let drawings = [];  // what puts the open window's words in it, run again when the page's language changes
    let changes = 0;    // how many times somebody signed in or out here, in this tab or another

    // Storage is the one answer whenever it works: every tab reads the same one, so a
    // sign-out in another tab is a sign-out here too. The copy in memory is not a
    // second place to look, or this tab would stay signed in after that.
    const token = () => {
      if (closed) return memory;
      try {
        return localStorage.getItem(TOKEN) || null;
      } catch {
        closed = true;
        return memory;
      }
    };
    const keepToken = (value) => {
      try {
        if (value) localStorage.setItem(TOKEN, value); else localStorage.removeItem(TOKEN);
        closed = false;
        memory = null;
      } catch {
        closed = true;
        memory = value || null;
      }
    };
    // The session everything on the screen was drawn for. It is set before the server
    // has said whose session it is: other features (Favorites) already read and draw
    // with the saved token while that answer is on its way.
    let drawn = token();

    const paintButtons = () => {
      for (const button of document.querySelectorAll('.vk-sign-in-button')) button.textContent = user ? t('Account') : t('Sign in');
    };
    const setUser = (next) => {
      const before = user ? user.id : null;
      const from = drawn;
      user = next || null;
      drawn = token();
      paintButtons();
      // The page is told when the person changed, and also when only the session did
      // (taken away or replaced before the server said whose it was): what was drawn
      // with the last session is not this one's.
      if ((user ? user.id : null) !== before || drawn !== from) document.dispatchEvent(new CustomEvent('vk-sign-in', { detail: { user } }));
      return user;
    };

    /** Ask the server who the saved session belongs to. A session it no longer knows is dropped. */
    const check = async () => {
      const held = token();
      if (!held) return setUser(null);
      try {
        const data = await kit.send('GET', '/api/sign-in/me');
        // The answer is about the session it was asked with. After a sign-in or a
        // sign-out in the meantime (here or in another tab) it is about a session that
        // is no longer the one here, and using it would undo that sign-in or sign-out.
        if (token() !== held) return user;
        if (!data || !data.user) keepToken(null); // nobody signed out: no change to a sign-in that is on its way
        return setUser(data && data.user);
      } catch {
        return user; // no answer (offline): keep what we knew
      }
    };
    const enter = async (path, fields) => {
      const held = token();
      const seen = changes;
      const data = await kit.send('POST', path, fields);
      // Somebody signed in or out here while this answer was on its way, in this tab or another: that newer one counts, or a
      // shared browser would go back to the person before. The session made here is ended with its own token (kit.send sends the browser's).
      const now = token();
      const stays = now && now !== held;
      if (stays || changes !== seen) {
        fetch('/api/sign-in/logout', { method: 'POST', headers: { Authorization: `Bearer ${data.token}` } }).catch(() => { /* nobody holds it */ });
        if (path.endsWith('/signup')) {
          throw new Error(stays ? t('Your account is made, but another tab signed in meanwhile, and that sign-in stays.')
            : t('Your account is made, but somebody signed out meanwhile. Sign in again.'));
        }
        throw new Error(stays ? t('You were not signed in here: another tab signed in meanwhile, and that sign-in stays.')
          : t('You were not signed in here: somebody signed out meanwhile. Sign in again.'));
      }
      changes += 1;
      keepToken(data.token);
      return setUser(data.user);
    };
    const signOut = async () => {
      // The call goes out with the session as it is now, and the page is signed out at
      // once: a late answer has nothing left to change, so it cannot end a sign-in made
      // while it was on its way.
      const told = kit.send('POST', '/api/sign-in/logout').catch(() => { /* signed out here whatever the server said */ });
      changes += 1;
      keepToken(null);
      setUser(null);
      await told;
    };
    const signedFetch = (url, options) => {
      const opt = Object.assign({}, options);
      const headers = new Headers(opt.headers || {});
      const bearer = token();
      if (bearer && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${bearer}`);
      opt.headers = headers;
      return fetch(url, opt);
    };

    // ---- the window ----
    const close = () => {
      if (!dialog) return;
      const gone = dialog;
      dialog = null;
      drawings = [];
      try { if (gone.open && typeof gone.close === 'function') gone.close(); } catch { /* already closed */ }
      gone.remove();
    };
    // The fields, what is typed in them and a call on its way stay as they are when the language changes: only the words are put in again.
    const saying = (put) => { put(); drawings.push(put); };
    const input = (form, label, type, name, autocomplete) => {
      const box = kit.el('label');
      const caption = document.createTextNode('');
      saying(() => { caption.nodeValue = label(); });
      const field = kit.el('input');
      field.type = type;
      field.name = name;
      field.setAttribute('autocomplete', autocomplete);
      field.required = name !== 'name';
      field.dir = name === 'name' ? 'auto' : 'ltr'; // an email address and a password run left to right in every language
      box.append(caption, field);
      form.append(box);
      return field;
    };
    const draw = (mode) => {
      drawings = [];
      const who = user;
      const article = kit.el('article');
      const head = kit.el('header');
      const x = kit.el('button', 'vk-sign-in-x', '✕');
      x.type = 'button';
      saying(() => x.setAttribute('aria-label', t('Close')));
      x.addEventListener('click', close);
      const title = kit.el('strong');
      saying(() => { title.textContent = who ? t('Your account') : mode === 'signup' ? t('Create an account') : t('Sign in'); });
      title.id = 'vk-sign-in-title';
      const heading = kit.el('p');
      heading.append(title);
      head.append(x, heading);
      article.append(head);

      if (who) {
        const line = kit.el('p');
        const email = kit.el('bdi', '', who.email);
        email.dir = 'ltr';
        saying(() => kit.fill(line, t('Signed in as {email}'), { email }));
        article.append(line);
        const out = kit.el('button', 'secondary');
        saying(() => { out.textContent = t('Sign out'); });
        out.type = 'button';
        out.addEventListener('click', async () => {
          out.setAttribute('aria-busy', 'true');
          out.disabled = true;
          await signOut();
          close();
        });
        article.append(out);
      } else {
        const form = kit.el('form');
        form.noValidate = true;
        const name = mode === 'signup' ? input(form, () => t('Name'), 'text', 'name', 'name') : null;
        const email = input(form, () => t('Email'), 'email', 'email', 'email');
        const password = input(form, () => t('Password'), 'password', 'password', mode === 'signup' ? 'new-password' : 'current-password');
        if (mode === 'signup') {
          const rule = kit.el('small');
          saying(() => { rule.textContent = t('At least 8 characters.'); });
          form.append(rule);
        }
        const status = kit.el('p', 'vk-sign-in-status');
        status.setAttribute('role', 'status');
        saying(() => { status.textContent = ''; }); // what was refused was said in the language before
        const go = kit.el('button');
        saying(() => { go.textContent = mode === 'signup' ? t('Create account') : t('Sign in'); });
        go.type = 'submit';
        form.append(status, go);
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          status.textContent = '';
          go.setAttribute('aria-busy', 'true');
          go.disabled = true;
          try {
            const fields = { email: email.value.trim(), password: password.value };
            if (name && name.value.trim()) fields.name = name.value.trim();
            await enter(mode === 'signup' ? '/api/sign-in/signup' : '/api/sign-in/login', fields);
            close();
          } catch (err) {
            status.textContent = err.message;
            go.removeAttribute('aria-busy');
            go.disabled = false;
          }
        });
        const swap = kit.el('button', 'secondary outline vk-sign-in-swap');
        saying(() => { swap.textContent = mode === 'signup' ? t('I already have an account') : t('Create an account'); });
        swap.type = 'button';
        swap.addEventListener('click', () => draw(mode === 'signup' ? 'login' : 'signup'));
        article.append(form, swap);
      }
      dialog.replaceChildren(article);
      const firstField = article.querySelector('input');
      if (firstField) firstField.focus();
    };
    const open = (mode) => {
      kit.css('vk-sign-in-css', CSS);
      if (!dialog || !dialog.isConnected) {
        const made = kit.el('dialog', 'vk-sign-in');
        made.setAttribute('aria-labelledby', 'vk-sign-in-title');
        made.addEventListener('close', () => { if (dialog === made) close(); });           // Esc
        made.addEventListener('click', (event) => { if (event.target === made) close(); }); // a tap outside it
        dialog = made;
        document.body.append(made);
        if (typeof made.showModal === 'function') made.showModal(); else made.setAttribute('open', '');
      }
      draw(mode === 'signup' ? 'signup' : 'login');
      return dialog;
    };

    // Set before the first check: the check itself reads the token through window.vkSignIn.
    window.vkSignIn = { user: () => user, ready: null, open, close, signOut, token, fetch: signedFetch };
    window.vkSignIn.ready = check();

    // Signed in or out in another tab: this one follows. When the token here is no
    // longer the one the screen was drawn for (taken away by a sign-out, or replaced
    // by someone else's sign-in), the account goes from the screen at once, without
    // waiting for the server, and so does everything drawn for it (its account window,
    // the Favorites of that account). That holds too while the server has not yet
    // said whose the first token was: its Favorites are already on the screen by then.
    // A new token is then asked about.
    // (event.key is null when the other tab cleared all of the site's storage.)
    window.addEventListener('storage', (event) => {
      if (event.key !== TOKEN && event.key !== null) return;
      changes += 1;
      const held = token();
      if (held !== drawn) {
        if (user) close(); // the account window was this account's
        setUser(null);
      }
      if (held) check();
    });

    document.addEventListener('vk-language', () => {
      paintButtons();
      for (const put of drawings) put();
    });

    const button = () => {
      const made = kit.el('a', 'secondary vk-sign-in-button', user ? t('Account') : t('Sign in'));
      made.href = '#sign-in';
      made.setAttribute('role', 'button');
      made.addEventListener('click', (event) => {
        event.preventDefault();
        open();
      });
      return made;
    };
    kit.ready(() => {
      const spots = [...document.querySelectorAll('[data-vk="sign-in"]')];
      if (!spots.length) {
        // The starter's own top bar, when the page still has it: just before its last button.
        const last = document.querySelector('nav.top ul:last-child > li:last-child');
        if (last) {
          const item = kit.el('li', 'vk-sign-in-item');
          item.dataset.vk = 'sign-in';
          last.before(item);
          spots.push(item);
        }
      }
      if (spots.length) kit.css('vk-sign-in-css', CSS);
      for (const spot of spots) {
        if (!spot.querySelector('.vk-sign-in-button')) spot.append(button());
      }
    });
    kit.done();
  } catch (err) {
    console.error('[vk-features] sign-in:', err);
  }
})();
