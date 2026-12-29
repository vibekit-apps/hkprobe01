// friends: people invite each other by link, answer requests and see each other. (The rules and
// the caps: server.js here. This comment is the whole manual.)
//
// It needs accounts. The mobile starter has them; in the blank starter turn on "sign-in" too.
//
// 1. Put this where people should find their friends. It draws everything: open requests, friends with
//    Remove and Block, "Invite a friend" (the phone's share sheet, else the link is copied), asking by
//    exact name or code, and what is still waiting. Someone who opens an invite sees who invites them
//    and one button, on whatever page the link opens.
//
//   <div data-vk="friends"></div>
//
// 2. Show people only what they may see, in the app's own routes. friends.of(req) is the account ids of
//    this person (first) and then of each friend; [] when signed out. Rows keep the maker's user.id.
//
//   A shopping list where friends see each other's lists:
//
//   const friends = require('./features/friends/server');
//   'GET /api/lists': (req, res) => {
//     const ids = friends.of(req);
//     json(res, lists().filter((l) => ids.includes(l.userId))                       // theirs and their friends'
//       .map(({ userId, ...l }) => ({ ...l, mine: userId === ids[0] })), 200, { 'Cache-Control': 'private, no-store' });
//   },
//
//   A running club where people see only their friends' runs: the same with friends.of(req).slice(1).
//
//   Those ids stay on the server: take userId out of what the page gets, as above, and save the person's
//   name with the row if it should show. Seeing is not changing: a route that changes a row still checks
//   that it is the person's own (row.userId === ids[0]).
//
// 3. From the app's own page code:
//
//   await vkFriends.list()               [{ id, name, at }]: id is a public one, only for telling people apart
//   await vkFriends.invite()             for a button of your own: makes the link, then shares or copies it. { url, until, how }
//   await vkFriends.invite({ uses: 1 })  a link for one person (without it: 10, at most 100; every link ends after 7 days)
//   document.addEventListener('vk-friends', (e) => { loadLists(); badge(e.detail.asks); })   // friends or open requests changed
//   vkFriends.mount(el)                  draw the spots inside an element added later
//   vkFriends.words = { invite: 'Freund einladen' }   other words for any of WORDS below (set on 'vk-features-ready')
//
//   Both calls reject with an Error whose message is fit to show ("Sign in to see your friends.").
//
// Colors: --vk-friends-accent and --vk-friends-on-accent, else the page's --accent and --on-accent.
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

    // The server's own sentences are here word for word, so `words` can replace those too.
    const WORDS = {
      invite: 'Invite a friend', empty: 'No friends here yet. Send someone an invite: when they open it, you see each other here.', friends: 'Friends', since: 'Friends since {date}',
      asks: 'They would like to be your friend', yes: 'Yes', no: 'No', block: 'Block', unblock: 'Unblock', blocked: 'Blocked', more: 'More', cancel: 'Cancel', remove: 'Remove',
      explain: 'Remove: you no longer see each other. Block: they cannot reach you again either, and nobody tells them.',
      links: 'Your open invites', link: 'Good until {date}', uses: 'Uses left: {n}', send: 'Send', withdraw: 'Withdraw', copied: 'Link copied. Paste it in a message to your friend.', copy_this: 'Copy this link and send it to your friend:',
      share_text: 'Be my friend in {app}', who: 'Your friend\'s exact name or code', ask: 'Ask', asked: 'Sent. You will see them here when they say yes.', now_friends: 'You are friends now.',
      waiting: 'Waiting for an answer', asked_on: 'Asked on {date}', take_back: 'Take back', code: 'Your code', copy: 'Copy', code_copied: 'Code copied', name: 'Your name, as friends see it', save: 'Save', rename: 'Change my name',
      card: '{name} invites you', card_text: 'Say yes and you two see each other in this app.', accept: 'Be friends', close: 'Close', done: 'You and {name} are friends.', sign_in: 'Sign in', again: 'Try again',
      card_sign_in: 'Sign in or make an account first. Your invite waits for you.', accounts: 'Friends do not work in this app yet: it has no accounts.',
      offline: 'No connection. Check it and try again.', tries: 'Too many tries. Wait a minute and try again.', switched: 'Someone else is signed in now, so this is not shown.',
      signed_out: 'Sign in to see your friends.', no_name: 'Type your name first, so your friends know who you are.', is_gone: 'This invite no longer works. Ask your friend for a new one.',
      is_mine: 'This is your own invite. Send it to a friend.', is_blocked: 'You blocked this person. Unblock them first.', full: 'Your friends list is full. Remove someone first.', their_full: 'Their friends list is full.',
      no_who: 'Type a name or a code first.', is_you: 'That is you.', nobody: 'Nobody here has that exact name or code. Your friend finds their code on this page.', two: 'More than one person here has that name. Ask your friend for their code.',
      today: 'You have asked as often as you can today. Try again tomorrow.', later: 'You cannot ask this person right now. Try again in a week.', many: 'You have too many requests waiting. Take one back first.', busy: 'This person has too many requests right now. Try again later.',
      many_links: 'You have as many open invites as you can have. Withdraw one first.', no_ask: 'That request is no longer there.', left: 'That person is no longer in your list.',
    };
    let own = {};
    const t = (key, values = {}) => String(own[key] || WORDS[key]).replace(/\{(\w+)\}/g, (all, name) => (name in values ? values[name] : all));
    const day = (at) => new Intl.DateTimeFormat(document.documentElement.lang || undefined, { weekday: 'short', month: 'short', day: 'numeric' }).format(at);
    const says = (err) => { const key = err.why || (!err.status ? 'offline' : err.status === 429 ? 'tries' : Object.keys(WORDS).find((k) => WORDS[k] === err.message)); return key ? t(key) : err.message; };

    // ---- what the server said last, for every spot on the page ----
    let view = null, sent = 0, shown = 0, whose = kit.token(), told = '';
    const spots = new Map();
    const drawAll = () => { for (const s of spots.values()) s.draw(); };
    /** One call. Its answer is dropped when someone else is signed in by then, and an older answer never replaces a newer one. */
    const call = async (method, path, body) => {
      const was = kit.token(), turn = sent += 1;
      const still = () => { if (kit.token() !== was) throw Object.assign(new Error(t('switched')), { status: 409, why: 'switched' }); };
      let d;
      try { d = await kit.send(method, `/api/friends/${path}`, body); } finally { still(); }
      if (path.startsWith('open')) return d;
      if (turn < shown) { load(); return d; }
      shown = turn; view = d;
      drawAll();
      const news = JSON.stringify([d.friends, (d.asks || []).length]);
      if (told !== news && (told || method !== 'GET')) document.dispatchEvent(new CustomEvent('vk-friends', { detail: { friends: d.friends || [], asks: (d.asks || []).length } }));
      told = news;
      return d;
    };
    const load = () => call('GET', 'list').catch((err) => { if (err.why !== 'switched' && !view) for (const s of spots.values()) s.say(says(err), 'again'); });

    // ---- an invite's link ----
    const linkOf = (code) => `${location.origin}${location.pathname}?friend=${code}`;
    const copy = async (text) => {
      try { await navigator.clipboard.writeText(text); return true; } catch { /* not allowed in this frame: the old way */ }
      const box = kit.el('textarea');
      const had = document.activeElement;
      box.value = text; box.style.cssText = 'position:fixed;opacity:0'; box.readOnly = true;
      document.body.append(box); box.select();
      let done = false;
      try { done = document.execCommand('copy'); } catch { /* neither: the link is shown instead */ }
      box.remove(); if (had) had.focus();
      return done;
    };
    /** 'shared', 'closed' (they shut the share sheet), 'copied', or 'shown': neither works here, so the link has to be seen. */
    const give = async (url) => {
      if (navigator.share && window.matchMedia && window.matchMedia('(pointer: coarse)').matches) {
        try { await navigator.share({ title: document.title, text: t('share_text', { app: document.title }), url }); return 'shared'; } catch (err) { if (err && err.name === 'AbortError') return 'closed'; }
      }
      return (await copy(url)) ? 'copied' : 'shown';
    };
    const invite = async ({ uses } = {}) => {
      const { invite: made } = await call('POST', 'invite', { uses });
      return { url: linkOf(made.code), until: made.until, how: await give(linkOf(made.code)) };
    };

    const LOOK = '--vkf:var(--vk-friends-accent,var(--accent,#2563eb));--vkf-on:var(--vk-friends-on-accent,var(--on-accent,#fff));--vkf-line:color-mix(in srgb,currentColor 45%,transparent)';
    const CSS = `.vk-friends{display:grid;gap:1.25rem;margin-block:1rem;max-inline-size:40rem;font:inherit;color:inherit;${LOOK}}.vk-friends [hidden]{display:none!important}.vk-friends :is(p,h2,h3,ul){margin:0;padding:0;color:inherit}.vk-friends h3{font-size:1em;font-weight:700}.vk-friends :is(div,ul)+h3{margin-block-start:.75rem}.vk-friends>[role=status]:empty+div,.vk-friends>[role=status]:empty+[hidden]+form{margin-block-start:-1.25rem}`
      + '.vk-friends section,.vk-friends form{display:grid;gap:.625rem;margin:0}.vk-friends ul{display:grid;gap:.5rem;list-style:none}.vk-friends li{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem .75rem;padding:.625rem .875rem;border:1px solid color-mix(in srgb,currentColor 18%,transparent);border-radius:1rem}'
      + '.vk-friends .vkf-who{flex:1 1 9rem;min-inline-size:0;overflow-wrap:anywhere;font-weight:600}.vk-friends small{display:block;font-size:.875em;font-weight:400;color:color-mix(in srgb,currentColor 78%,transparent)}.vk-friends .vkf-row{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem}.vk-friends li>p{flex-basis:100%;font-size:.875em}'
      + '.vk-friends button{box-sizing:border-box;inline-size:auto;min-inline-size:2.75rem;min-block-size:2.75rem;margin:0;padding:.375rem 1rem;border:1px solid var(--vkf-line);border-radius:999px;background:transparent;color:inherit;font:inherit;font-weight:600;line-height:1.2;cursor:pointer}.vk-friends button.vkf-main{border-color:transparent;background:var(--vkf);color:var(--vkf-on)}.vk-friends button[aria-disabled=true]{opacity:.55;cursor:default}'
      + '.vk-friends label{display:grid;flex:1 1 12rem;gap:.375rem;margin:0;color:inherit;font-weight:600}.vk-friends input{box-sizing:border-box;inline-size:100%;min-block-size:2.75rem;margin:0;padding:.5rem .75rem;border:1px solid var(--vkf-line);border-radius:.75rem;background:color-mix(in srgb,currentColor 7%,transparent);color:inherit;font:inherit;font-size:max(1rem,16px)}.vk-friends form .vkf-row{align-items:end}'
      + '.vk-friends :focus-visible{outline:3px solid color-mix(in srgb,var(--vkf) 60%,currentColor);outline-offset:2px}.vk-friends [tabindex="-1"]:focus-visible{outline:0}.vk-friends .vkf-bad{font-weight:600}.vk-friends .vkf-code{font-family:ui-monospace,monospace;font-size:1.125em;letter-spacing:.06em;user-select:all}'
      + 'dialog.vk-friends{box-sizing:border-box;inline-size:min(24rem,calc(100% - 2rem));margin:auto;padding:1.5rem;border:0;border-radius:1.25rem;background:var(--card,var(--vkf-page,Canvas));color:inherit;box-shadow:0 1rem 3rem #0006}dialog.vk-friends:not([open]){display:none}dialog.vk-friends::backdrop{background:#0008}dialog.vk-friends h2{font-size:1.25em;overflow-wrap:anywhere}';
    const button = (key, label, press, cls = '') => {
      const b = kit.el('button', cls, label);
      b.type = press ? 'button' : 'submit';
      b.dataset.k = key;
      if (press) b.addEventListener('click', press);
      return b;
    };
    /** A form of one line: a label, an input and a button. It lives on while the lists around it are drawn again. */
    const oneLine = (label, go, max, submit) => {
      const form = kit.el('form'), row = kit.el('div', 'vkf-row'), wrap = kit.el('label', '', t(label)), input = kit.el('input');
      Object.assign(input, { maxLength: max, autocomplete: label === 'name' ? 'name' : 'off' });
      wrap.append(input); row.append(wrap, button(label, t(go))); form.append(row); form.noValidate = true;
      form.addEventListener('submit', (e) => { e.preventDefault(); submit(input.value.trim()); });
      return Object.assign(form, { input });
    };
    /** The way to sign in: the sign-in switch's window, or the mobile starter's You screen (its data-go). Null where this app has neither. */
    const signIn = (first) => {
      const there = window.vkSignIn && window.vkSignIn.open, you = document.getElementById('screen-you');
      if (!there && !you) return null;
      const b = button('sign_in', t('sign_in'), () => { if (first) first(); if (there) window.vkSignIn.open(); }, 'vkf-main');
      if (!there) b.dataset.go = 'you';
      return b;
    };

    let count = 0;
    /** One spot on the page. */
    const build = (el) => {
      const s = { run: null, more: '', renaming: false, bare: '' }, nth = count += 1;
      const box = kit.el('div', 'vk-friends'), top = kit.el('section'), mid = kit.el('section'), rest = kit.el('section'), line = kit.el('p');
      line.setAttribute('role', 'status'); line.tabIndex = -1;
      const again = button('again', t('again'), () => { s.say(''); load(); });
      s.say = (text, bad) => { line.textContent = text; line.className = bad ? 'vkf-bad' : ''; again.hidden = bad !== 'again'; };
      /** One press: one thing at a time, and what came of it on the line. */
      const act = async (work, done) => {
        if (s.run) return;
        const mine = s.run = {};
        s.say(''); s.draw();
        try {
          const d = await work();
          if (s.run === mine) { s.more = ''; s.say(done ? done(d) || '' : ''); }
        } catch (err) {
          if (s.run === mine) s.say(says(err), true);
          if (err.status === 404 || err.status === 410) load();
        } finally { if (s.run === mine) { s.run = null; s.draw(); } }
      };
      const post = (path, body, done) => () => act(() => call('POST', path, body), done);
      const handed = (code, how) => { s.bare = how === 'shown' ? code : ''; return how === 'copied' ? t('copied') : how === 'shown' ? t('copy_this') : ''; };
      const nameForm = oneLine('name', 'save', 60, (name) => act(() => call('POST', 'name', { name }), () => { s.renaming = false; return ''; }));
      const askForm = oneLine('who', 'ask', 80, (who) => act(() => call('POST', 'ask', { who }), (d) => { askForm.input.value = ''; return t(d.asked === 'waiting' ? 'asked' : 'now_friends'); }));
      const list = (title, rows) => { if (!rows.length) return []; const ul = kit.el('ul'); ul.append(...rows); return [kit.el('h3', '', t(title)), ul]; };
      const row = (key, name, small, buttons, note) => {
        const li = kit.el('li'), who = kit.el('div', 'vkf-who'), side = kit.el('div', 'vkf-row'), bdi = kit.el('bdi', '', name);
        bdi.id = `vkf-${key}-${nth}`; who.append(bdi);
        if (small) who.append(kit.el('small', '', small));
        for (const b of buttons) b.setAttribute('aria-describedby', bdi.id);
        side.append(...buttons); li.append(who, side);
        if (note) li.append(note);
        return li;
      };
      s.draw = () => {
        const at = document.activeElement, key = box.contains(at) && at.dataset ? at.dataset.k : '';
        const me = view && view.me, open = !!me && !!me.name;
        nameForm.hidden = !me || !!me.named || (open && !s.renaming);
        askForm.hidden = !open;
        top.replaceChildren(); mid.replaceChildren(); rest.replaceChildren();
        if (view && !me) { top.append(kit.el('p', '', t(view.accounts ? 'signed_out' : 'accounts'))); const b = view.accounts && signIn(null); if (b) { const r = kit.el('div', 'vkf-row'); r.append(b); top.append(r); } }
        if (me) {
          top.append(...list('asks', view.asks.map((p) => row(p.id, p.name, '', [button(`yes${p.id}`, t('yes'), post('answer', { id: p.id, yes: true }, () => t('now_friends')), 'vkf-main'), button(`no${p.id}`, t('no'), post('answer', { id: p.id, yes: false })), button(`block${p.id}`, t('block'), post('block', { id: p.id }))]))),
            ...list('friends', view.friends.map((p) => {
              const open = s.more === p.id;
              const turn = () => { s.more = open ? '' : p.id; s.draw(); };
              return row(p.id, p.name, t('since', { date: day(p.at) }), open ? [button(`remove${p.id}`, t('remove'), post('remove', { id: p.id })), button(`block${p.id}`, t('block'), post('block', { id: p.id })), button(`more${p.id}`, t('cancel'), turn)] : [button(`more${p.id}`, t('more'), turn)], open && kit.el('p', '', t('explain')));
            })));
          if (!view.friends.length) top.append(kit.el('p', '', t(open ? 'empty' : 'no_name')));
          if (open) {
            const go = kit.el('div', 'vkf-row');
            go.append(button('invite', t('invite'), () => act(() => invite(), (d) => handed(d.url.slice(-24), d.how)), 'vkf-main'));
            mid.append(go);
          }
          if (open && me.code) {
            const r = kit.el('div', 'vkf-row'), code = `${me.code.slice(0, 4)}-${me.code.slice(4)}`;
            r.append(kit.el('span', '', t('code')), kit.el('span', 'vkf-code', code), button('copy', t('copy'), () => act(() => copy(code), (did) => (did ? t('code_copied') : ''))));
            if (!me.named) r.append(button('rename', t('rename'), () => { s.renaming = true; nameForm.input.value = me.name; s.draw(); nameForm.input.focus(); }));
            rest.append(r);
          }
          rest.append(...list('links', view.invites.map((i) => {
            const field = s.bare === i.code && Object.assign(kit.el('input'), { readOnly: true, value: linkOf(i.code) });
            if (field) { field.setAttribute('aria-label', t('copy_this')); field.addEventListener('focus', () => field.select()); }
            return row(i.code, t('link', { date: day(i.until) }), t('uses', { n: i.left }), [button(`send${i.code}`, t('send'), () => act(() => give(linkOf(i.code)), (how) => handed(i.code, how))), button(`withdraw${i.code}`, t('withdraw'), post('withdraw', { code: i.code }))], field);
          })), ...list('waiting', view.waiting.map((p) => row(p.id, p.name, t('asked_on', { date: day(p.at) }), [button(`back${p.id}`, t('take_back'), post('remove', { id: p.id }))]))),
          ...list('blocked', view.blocked.map((p) => row(p.id, p.name, '', [button(`unblock${p.id}`, t('unblock'), post('block', { id: p.id, on: false }))]))));
        }
        for (const part of [top, mid, rest]) part.hidden = !part.childNodes.length;
        for (const b of box.querySelectorAll('button')) b.setAttribute('aria-disabled', String(!!s.run));
        if (key && !box.contains(document.activeElement)) (box.querySelector(`[data-k="${key}"]`) || line).focus();
      };
      /** Someone else is here now: nothing of the last person stays. */
      s.reset = () => { Object.assign(s, { run: null, more: '', renaming: false, bare: '' }); askForm.input.value = ''; nameForm.input.value = ''; s.say(''); s.draw(); };
      box.append(top, nameForm, mid, line, again, askForm, rest);
      el.append(box);
      s.say(''); s.draw();
      return s;
    };
    const mount = (root) => {
      const el = root || document, all = [...el.querySelectorAll('[data-vk="friends"]')], before = spots.size;
      if (el.matches && el.matches('[data-vk="friends"]')) all.push(el);
      for (const spot of spots.keys()) if (!spot.isConnected) spots.delete(spot);
      if (all.length) kit.css('vk-friends-css', CSS);
      for (const spot of all) if (!spots.has(spot)) spots.set(spot, build(spot));
      if (spots.size && (!view || spots.size !== before)) load();
    };

    // ---- someone opened an invite ----
    const KEY = 'vk-friend-invite'; // where the code waits until its person has signed in
    let code = '', fresh = false, dialog = null, cardTurn = 0;
    const hold = (c) => { code = c; try { if (c) localStorage.setItem(KEY, c); else localStorage.removeItem(KEY); } catch { /* kept for this page only */ } };
    /** The window: a title, a line, and at most one button besides Close. `act`: { label, go(typed), keep } or a ready button. */
    const card = (title, text, act, needsName) => {
      kit.css('vk-friends-css', CSS);
      if (!dialog) {
        dialog = kit.el('dialog', 'vk-friends');
        dialog.addEventListener('close', () => { cardTurn += 1; fresh = false; if (!dialog.dataset.keep) hold(''); });
        const page = [document.body, document.documentElement].map((n) => window.getComputedStyle(n).backgroundColor).find((c) => c && !/^(transparent|rgba\(.*, 0\))$/.test(c));
        if (page) dialog.style.setProperty('--vkf-page', page);
        document.body.append(dialog);
      }
      const row = kit.el('div', 'vkf-row'), line = kit.el('p', 'vkf-bad'), h = kit.el('h2', '', title), field = needsName && kit.el('label', '', t('name')), input = kit.el('input');
      h.id = 'vkf-card'; h.tabIndex = -1; dialog.setAttribute('aria-labelledby', h.id); line.setAttribute('role', 'status');
      if (field) { input.maxLength = 60; input.autocomplete = 'name'; field.append(input); }
      dialog.dataset.keep = act && (act.keep || act.localName) ? '1' : '';
      if (act && act.localName) row.append(act); else if (act && act.go) row.append(button('go', t(act.label), async (e) => {
        const b = e.currentTarget;
        if (b.getAttribute('aria-disabled') === 'true') return;
        b.setAttribute('aria-disabled', 'true'); line.textContent = '';
        try { await act.go(input.value.trim()); } catch (err) { if (err.why !== 'switched') line.textContent = says(err); }
        b.setAttribute('aria-disabled', 'false');
      }, 'vkf-main'));
      row.append(button('close', t('close'), shut));
      dialog.replaceChildren(h, ...(text ? [kit.el('p', '', text)] : []), ...(field ? [field] : []), line, row);
      if (dialog.open) h.focus(); else if (dialog.showModal) dialog.showModal(); else dialog.setAttribute('open', '');
    };
    const shut = () => { if (dialog && dialog.open) { if (dialog.close) dialog.close(); else { dialog.removeAttribute('open'); dialog.dispatchEvent(new Event('close')); } } };
    const look = async () => {
      if (!code || (!fresh && !kit.token())) return;
      const mine = cardTurn += 1;
      let d;
      try { d = await call('GET', `open?code=${encodeURIComponent(code)}`); } catch (err) {
        if (mine === cardTurn && err.why !== 'switched') card(t('invite'), says(err), { label: 'again', go: look, keep: true });
        return;
      }
      if (mine !== cardTurn) return;
      if (!fresh && d.state !== 'open') { hold(''); return; } // an invite kept from before that is over: no word about it
      const { name } = d, as = kit.token();
      if (d.state !== 'open') card(d.state === 'friends' ? t('done', { name }) : t('invite'), d.state === 'friends' ? '' : t(`is_${d.state}`));
      else if (!d.accounts) card(t('card', { name }), t('accounts'));
      else if (!d.signedIn) card(t('card', { name }), t('card_sign_in'), signIn(shut) || { keep: true });
      else {
        card(t('card', { name }), t('card_text'), { label: 'accept', go: async (typed) => {
          if (kit.token() !== as) return look(); // someone else is signed in by now: they are asked themselves
          if (d.needsName) { await call('POST', 'name', { name: typed }); d.needsName = false; }
          await call('POST', 'accept', { code });
          card(t('done', { name }), '');
          hold('');
        } }, d.needsName);
      }
    };
    const readLink = () => {
      const url = new URL(location.href), given = url.searchParams.get('friend');
      if (given !== null) { url.searchParams.delete('friend'); window.history.replaceState(window.history.state, '', url); }
      if (given) { hold(given.slice(0, 40)); fresh = true; } else try { code = localStorage.getItem(KEY) || ''; } catch { code = ''; }
      look();
    };

    const fit = (work) => work.catch((err) => { throw Object.assign(new Error(says(err)), { status: err.status, why: err.why }); });
    window.vkFriends = {
      mount,
      list: () => fit(call('GET', 'list').then((d) => { if (!d.me) throw Object.assign(new Error(t(d.accounts ? 'signed_out' : 'accounts')), { status: 401 }); return d.friends; })),
      invite: (o) => fit(invite(o).then((d) => { if (d.how === 'copied') kit.say(t('copied')); return d; })),
      get words() { return own; },
      set words(w) { own = w || {}; const old = [...spots.keys()]; for (const el of old) { el.querySelector('.vk-friends').remove(); spots.set(el, build(el)); } if (dialog && dialog.open) look(); },
    };
    // Someone signed in or out: these are another person's friends now.
    for (const name of ['vk-session', 'vk-sign-in', 'vk-reset']) document.addEventListener(name, () => {
      if (kit.token() !== whose || name === 'vk-reset') { whose = kit.token(); view = null; told = ''; for (const s of spots.values()) s.reset(); }
      if (spots.size) load();
      if (code) { if (dialog && dialog.open) dialog.dataset.keep = '1'; look(); }
    });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && spots.size) load(); });
    kit.ready(() => { mount(document); readLink(); });
    kit.done();
  } catch (err) {
    console.error('[vk-features] friends:', err);
  }
})();
