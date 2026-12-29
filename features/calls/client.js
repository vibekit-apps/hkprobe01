// calls: a video or voice call for two to four people, in the page. (The server side is
// server.js here. This comment is the whole manual.)
//
// 1. Put it on a page. It draws everything: a look at yourself first, the camera and the
//    microphone to pick, the call, the end. The camera is asked for only after a press.
//
//   <div data-vk="call"></div>          "Start a call", and a link to send to the others (see `link`)
//   <div data-vk="call" data-room="lesson-12" data-title="Piano with Ada"></div>      a room of the app's own
//   data-video="off": a voice call; each person can still switch their camera on.
//   data-two: a call for two, so its words speak of one other person. (Who may join is for the rule below.)
//
// 2. A room of the app's own needs a rule that says who may join, in the app's server.js:
//
//   require('./features/calls/server').canJoin = (req, room, person) => {      // may be async
//     const lesson = store.read('lessons').find((l) => room === `lesson-${l.id}`);
//     return !!(lesson && person && [lesson.teacher, lesson.student].includes(person.id));
//   };
//
//   person is { id, name, owner }, or null when nobody is signed in. The rule is asked at the door
//   and again every few seconds, and decides about every room. With no rule: where the app has
//   accounts, anyone signed in can join a room whose name they know; where it has none, only rooms
//   made here ("Start a call" or newRoom) open, and whoever has the link can join. An app that kept
//   lib/auth.js but has no sign-in page asks for that last one itself:
//   calls.canJoin = (req, room) => calls.madeHere(room);
//
// 3. From the app's own code:
//
//   const room = await vkCalls.newRoom();     a name nobody can guess: save it with the booking
//   vkCalls.link(room)                        this page's address with ?call=<room>. A data-vk="call"
//                                             with no data-room opens that call: if it sits on a tab, open the tab
//   vkCalls.mount(el, { room, title })        draw a call in an element added later (two: true, as data-two)
//   vkCalls.leave()                           hang up (also when the element is taken off the page)
//   document.addEventListener('vk-call', (e) => e.detail)     { action: 'join' or 'leave', room, seconds }
//   vkCalls.words = { join: 'Beitreten' }     other words for any of WORDS below (set on 'vk-features-ready')
//
// It speaks the page's <html lang>. The English is here, the other languages in words/<code>.json. To add one, or to word
// a line otherwise, write features/words/<code>.json ({ "Join now": "Hop in" }); it wins, and this file stays as it is.
// vkCalls.words wins over both, in every language.
//
// Four people at most. Alone for half an hour, a call hangs up by itself; signing out ends it at once.
// While the app cannot be reached for two minutes, sound and pictures stop until it can. Nothing is recorded, and sound and pictures never pass through the app.
// Colors: --vk-call-accent and --vk-call-on-accent, else the page's --accent and --on-accent.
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

    const t = kit.words('calls');
    // Every word this file puts in front of a person, by a name: say('join').
    const WORDS = {
      title: () => t('Call'), start: () => t('Start a call'), join: () => t('Join the call'), now: () => t('Join now'), joining: () => t('Joining'), again: () => t('Join again'), retry: () => t('Try again'), cancel: () => t('Cancel'),
      nobody: () => t('No one is here yet.'), here: (v) => t('In the call: {names}', v), alone: () => t('Waiting for the others'), alone_one: () => t('Waiting for the other person'), invite: () => t('Send them the link. The call starts when they open it.'),
      copy: () => t('Copy link'), copied: () => t('Link copied'), link: () => t('Link to this call'), name: () => t('Your name'), guest: () => t('Guest'), you: () => t('You'), camera: () => t('Camera'), microphone: () => t('Microphone'), device: (v) => t('{kind} {n}', v),
      mic_off: () => t('Mute'), mic_on: () => t('Unmute'), cam_off: () => t('Turn camera off'), cam_on: () => t('Turn camera on'), flip: () => t('Switch camera'), settings: () => t('Camera and microphone'), full: () => t('Fill the screen'), small: () => t('Make smaller'), hang: () => t('Leave the call'),
      allow: () => t('Allow the camera and microphone when the browser asks.'), camera_is_off: () => t('Your camera is off'),
      not_allowed: () => t('The browser does not let this page use the camera and microphone. Allow them next to the address, then press Try again.'),
      not_allowed_video: () => t('The camera is not allowed for this page.'), not_allowed_audio: () => t('The microphone is not allowed for this page.'),
      none_video: () => t('No camera was found.'), none_audio: () => t('No microphone was found.'),
      busy_video: () => t('The camera is in use by another app.'), busy_audio: () => t('The microphone is in use by another app.'),
      heard: () => t('The others will hear you but not see you.'), seen: () => t('The others will see you but not hear you.'),
      heard_one: () => t('The other person will hear you but not see you.'), seen_one: () => t('The other person will see you but not hear you.'), watch: () => t('You can still join to watch and listen.'),
      own_tab: () => t('The camera cannot be used in this window. Open the app in its own tab to call.'), open: () => t('Open in its own tab'), cannot: () => t('This browser cannot make calls. Try a current Chrome, Safari, Edge or Firefox.'),
      connecting: () => t('Connecting'), back: () => t('Line lost. Coming back'), unreachable: () => t('Could not connect. Still trying'), lost: () => t('Your line was lost. Trying to get it back.'),
      poor: (v) => t('The line to {names} is poor, so only sound is sent for now.', v), poor_there: () => t('Poor line, sound only'), joined: (v) => t('{name} joined', v), left: (v) => t('{name} left', v), ended: () => t('You left the call'),
      sign_in: () => t('Sign in to join this call.'), sign_start: () => t('Sign in to start a call.'), sign: () => t('Sign in'), refused: () => t('You cannot join this call.'), is_full: () => t('This call is full.'), tries: () => t('Too many tries. Wait a minute and try again.'),
      offline: () => t('No connection. Check it and try again.'), failed: () => t('The call could not be set up. Try again in a moment.'),
    };
    /** A line by its name, '' for no name: in the app's own words when it gave some, else in the page's language. */
    const say = (key, fill = {}) => (api.words[key] ? String(api.words[key]).replace(/\{(\w+)\}/g, (all, k) => (k in fill ? fill[k] : all)) : key && WORDS[key](fill));
    /** A person's name inside a line, or Guest. Where either is written right to left it is kept apart from the words around it, by two signs nobody sees. */
    const named = (name) => { const guest = say('guest'); return !name ? guest : /[\u0590-\u08ff]/.test(name + guest) ? `\u2068${name}\u2069` : name; };
    const listed = (names) => { const all = names.map(named); try { return new Intl.ListFormat(kit.lang(), { type: 'conjunction' }).format(all); } catch { return all.join(', '); } };
    const clock = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); const n = new Intl.NumberFormat(kit.lang(), { minimumIntegerDigits: 2, useGrouping: false }); return [...(s >= 3600 ? [Math.floor(s / 3600)] : []), Math.floor(s / 60) % 60, s % 60].map((x) => n.format(x)).join(':'); };

    const CSS = '.vk-call{display:block;container-type:inline-size;margin-block:1rem;font:inherit;color:inherit;--vkcl-a:var(--vk-call-accent,var(--accent,#2563eb));--vkcl-on:var(--vk-call-on-accent,var(--on-accent,#fff));--vkcl-line:color-mix(in srgb,currentColor 16%,transparent)}.vk-call [hidden]{display:none!important}.vk-call :focus-visible{outline:3px solid var(--vkcl-a);outline-offset:2px}'
      + '.vk-call p,.vk-call h3{margin:0}.vk-call h3{font-size:1.25rem;line-height:1.3;font-weight:700;overflow-wrap:anywhere}.vk-call svg{display:block;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}'
      + '.vkcl-card{display:grid;justify-items:center;gap:.625rem;padding:clamp(1.75rem,7cqi,3rem) 1.25rem;border:1px solid var(--vkcl-line);border-radius:24px;background:var(--card,transparent);text-align:center}.vkcl-mark{display:grid;place-items:center;inline-size:64px;block-size:64px;margin-block-end:.25rem;border-radius:50%;background:color-mix(in srgb,var(--vkcl-a) 14%,transparent);color:var(--vkcl-a)}'
      + '.vkcl-note{max-inline-size:42ch;color:color-mix(in srgb,currentColor 74%,transparent);line-height:1.45}.vkcl-note:empty{display:none}.vkcl-row{display:flex;flex-wrap:wrap;gap:.625rem;margin-block-start:.5rem}.vkcl-card .vkcl-row{justify-content:center}'
      + '.vk-call .vkcl-btn{display:inline-flex;align-items:center;justify-content:center;gap:.5rem;min-block-size:48px;margin:0;padding:.5rem 1.375rem;border:1px solid var(--vkcl-line);border-radius:999px;background:transparent;color:inherit;font:inherit;font-weight:650;text-decoration:none;cursor:pointer}.vk-call .vkcl-main{border-color:transparent;background:var(--vkcl-a);color:var(--vkcl-on)}.vk-call .vkcl-btn:disabled{opacity:.6;cursor:default}'
      + '.vkcl-lobby{display:grid;gap:1.25rem;padding:1rem;border:1px solid var(--vkcl-line);border-radius:28px;background:var(--card,transparent)}.vkcl-side{display:grid;gap:.875rem;align-content:center;min-inline-size:0;padding:.25rem}.vkcl-side .vkcl-main{flex:1}'
      + '.vk-call .vkcl-field{display:grid;gap:.375rem;margin:0;font-size:.875rem;font-weight:600;min-inline-size:0}.vk-call .vkcl-field :is(input,select){inline-size:100%;min-inline-size:0;min-block-size:46px;margin:0;padding:.5rem .75rem;border:1px solid var(--vkcl-line);border-radius:12px;background:var(--bg,transparent);color:inherit;font:inherit;font-size:16px;font-weight:400;text-overflow:ellipsis}.vk-call .vkcl-field select{appearance:none;-webkit-appearance:none;padding-inline-end:2.25rem;background-image:linear-gradient(45deg,transparent 50%,currentColor 50%),linear-gradient(-45deg,transparent 50%,currentColor 50%);background-size:6px 5px;background-repeat:no-repeat;background-position:right 19px center,right 13px center}.vk-call .vkcl-field select:dir(rtl){background-position:left 13px center,left 19px center}.vkcl-live .vkcl-field option{color:#111;background:#fff}'
      + '.vkcl-picks{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(9rem,100%),1fr));gap:.875rem}.vkcl-level{block-size:4px;border-radius:4px;background:var(--vkcl-line);overflow:hidden}.vkcl-level i{display:block;block-size:100%;inline-size:100%;background:#22a565;transform:scaleX(var(--vkcl-l,0));transform-origin:left}.vkcl-level:dir(rtl) i{transform-origin:right}'
      + '.vkcl-stage{position:relative;overflow:hidden;aspect-ratio:4/3;border-radius:18px;background:#0f1115;color:#fff}.vkcl-stage .vkcl-tile{position:absolute;inset:0;border-radius:inherit}.vkcl-tools{position:absolute;inset-inline:0;inset-block-end:0;display:flex;justify-content:center;gap:.75rem;padding:2rem 1rem 1rem;background:linear-gradient(transparent,rgba(0,0,0,.55))}'
      + '.vk-call .vkcl-tool{display:grid;place-items:center;flex:none;inline-size:52px;block-size:52px;margin:0;padding:0;border:0;border-radius:50%;background:rgba(255,255,255,.16);color:#fff;cursor:pointer;transition:background .15s}.vk-call .vkcl-tool:hover{background:rgba(255,255,255,.26)}.vk-call .vkcl-tool.vkcl-off,.vk-call .vkcl-tool[aria-expanded=true]{background:#fff;color:#16181d}.vk-call .vkcl-hang,.vk-call .vkcl-hang:hover{inline-size:72px;border-radius:26px;background:#dc2f3c}.vk-call .vkcl-bare{inline-size:44px;block-size:44px;background:transparent}'
      + '.vkcl-live{position:relative;display:flex;flex-direction:column;block-size:clamp(26rem,74vh,46rem);overflow:hidden;border-radius:24px;background:#0f1115;color:#fff;--vkcl-line:rgba(255,255,255,.24);--vkcl-a:#fff;--bg:#23262d}.vkcl-top{display:flex;align-items:center;gap:.625rem;min-block-size:52px;padding-inline:1.125rem .5rem}.vkcl-top b{overflow:hidden;font-weight:650;white-space:nowrap;text-overflow:ellipsis}.vkcl-top time{margin-inline-end:auto;color:#b6bac3;font-variant-numeric:tabular-nums}'
      + '.vkcl-room{position:relative;flex:1;min-block-size:0;margin-inline:.5rem;container-type:size}.vkcl-grid{position:absolute;inset:0;display:grid;gap:.5rem;grid-template:1fr/1fr}.vkcl-tile{position:relative;overflow:hidden;min-inline-size:0;min-block-size:0;border-radius:16px;background:#20232a;box-shadow:inset 0 0 0 1px rgba(255,255,255,.06)}.vkcl-tile video{position:absolute;inset:0;inline-size:100%;block-size:100%;object-fit:cover;opacity:0}.vkcl-tile.vkcl-cam video{opacity:1}.vkcl-tile.vkcl-mirror video{transform:scaleX(-1)}'
      + '.vkcl-tile::after{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;transition:box-shadow .15s}.vkcl-tile.vkcl-talks::after{box-shadow:inset 0 0 0 3px #3ecf8e}.vkcl-face{position:absolute;inset:0;margin:auto;display:grid;place-items:center;inline-size:clamp(44px,22%,104px);aspect-ratio:1;border-radius:50%;background:#3a4150;font-size:clamp(1.125rem,5cqi,2.25rem);font-weight:650}.vkcl-cam .vkcl-face{display:none}'
      + '.vkcl-tag{position:absolute;inset-inline-start:.5rem;inset-block-end:.5rem;display:flex;align-items:center;gap:.375rem;max-inline-size:calc(100% - 1rem);padding:.25rem .625rem;border-radius:999px;background:rgba(10,12,16,.62);font-size:.8125rem;font-weight:600}.vkcl-tag span{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.vkcl-tag svg{flex:none;color:#ff8a8a}.vkcl-wait{position:absolute;inset-inline:.5rem;inset-block-start:.5rem;inline-size:fit-content;max-inline-size:calc(100% - 1rem);margin-inline:auto;padding:.3rem .75rem;border-radius:12px;background:rgba(10,12,16,.72);font-size:.8125rem;text-align:center}.vkcl-wait:empty{display:none}'
      + '.vkcl-grid[data-n="2"] .vkcl-self{position:absolute;inset-inline-end:.75rem;inset-block-end:.75rem;z-index:1;inline-size:clamp(7rem,24%,14rem);aspect-ratio:16/10;box-shadow:0 8px 28px rgba(0,0,0,.45),0 0 0 2px rgba(255,255,255,.2)}.vkcl-grid:is([data-n="3"],[data-n="4"]){grid-template:1fr 1fr/repeat(4,1fr)}.vkcl-grid:is([data-n="3"],[data-n="4"]) .vkcl-tile{grid-column:span 2}.vkcl-grid[data-n="3"] .vkcl-self{grid-column:2/span 2}'
      + '@container (max-width:34rem){.vkcl-grid[data-n="3"]{grid-template:repeat(3,1fr)/1fr}.vkcl-grid[data-n="3"] .vkcl-tile.vkcl-tile{grid-column:auto}.vkcl-grid[data-n="2"] .vkcl-self{aspect-ratio:3/4}.vkcl-face{inline-size:clamp(44px,30%,104px)}.vkcl-lobby{padding:.75rem}}@container (min-width:46rem){.vkcl-lobby{grid-template-columns:minmax(0,1.5fr) minmax(17rem,1fr);padding:1.25rem;gap:1.75rem}.vkcl-stage{aspect-ratio:16/10}}'
      + '.vkcl-say{position:absolute;inset-inline:.75rem;inset-block-start:.75rem;z-index:2;inline-size:fit-content;max-inline-size:min(calc(100% - 1.5rem),34rem);margin-inline:auto;padding:.5rem 1rem;border-radius:14px;background:#fff;color:#16181d;font-size:.875rem;font-weight:600;line-height:1.4;text-align:center;box-shadow:0 6px 24px rgba(0,0,0,.35)}.vkcl-say:empty{display:none}.vkcl-ask{position:absolute;inset-inline:1rem;inset-block-end:5rem;z-index:1;display:grid;justify-items:center;gap:.5rem;text-align:center;text-shadow:0 1px 6px rgba(0,0,0,.6)}.vk-call .vkcl-ask .vkcl-btn{border:0;background:#fff;color:#16181d;text-shadow:none}'
      + '.vkcl-bar{display:flex;justify-content:center;gap:clamp(.5rem,2.5cqi,.875rem);padding:.75rem .75rem calc(.75rem + env(safe-area-inset-bottom))}.vkcl-pop{position:absolute;inset-inline:.75rem;inset-block-end:5.25rem;z-index:3;display:grid;gap:.875rem;max-inline-size:24rem;margin-inline:auto;padding:1rem;border-radius:18px;background:#181b21;box-shadow:0 12px 40px rgba(0,0,0,.55),0 0 0 1px rgba(255,255,255,.12)}'
      + '.vk-call.vkcl-fills{position:fixed;inset:0;z-index:1000;margin:0;background:#0f1115}.vkcl-fills .vkcl-live{block-size:100%;border-radius:0;padding-block-start:env(safe-area-inset-top)}@media (prefers-reduced-motion:reduce){.vk-call *{transition:none!important}}';

    // Drawn for this file, on a 24 by 24 grid.
    const ICONS = {
      mic: 'M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3ZM5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21', cam: 'M5 6.5h8a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2ZM15 10.8l5.2-3v8.4l-5.2-3',
      hang: 'M3 14.6c0-3.6 4-5.6 9-5.6s9 2 9 5.6c0 1-.6 1.6-1.6 1.4l-2.8-.6c-.8-.2-1.2-.7-1.2-1.5v-1.3a12 12 0 0 0-6.8 0v1.3c0 .8-.4 1.3-1.2 1.5L4.6 16C3.6 16.2 3 15.6 3 14.6Z', flip: 'M4.5 11a7.6 7.6 0 0 1 13.6-3.6L20 9.5M20 4.8v4.7h-4.7M19.5 13a7.6 7.6 0 0 1-13.6 3.6L4 14.5M4 19.2v-4.7h4.7',
      settings: 'M4 8h9M19 8h1M4 16h1M11 16h9M13 8a3 3 0 1 0 6 0a3 3 0 1 0-6 0M5 16a3 3 0 1 0 6 0a3 3 0 1 0-6 0', full: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5', small: 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5',
      link: 'M10 14a4 4 0 0 0 5.7 0l3.2-3.2a4 4 0 0 0-5.7-5.7L12 6.3M14 10a4 4 0 0 0-5.7 0l-3.2 3.2a4 4 0 0 0 5.7 5.7l1.2-1.2',
    };
    const icon = (name, size = 24, off = false) => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': 'true' })) svg.setAttribute(k, v);
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', ICONS[name] + (off ? 'M4 4l16 16' : ''));
      svg.append(path);
      return svg;
    };
    const box = (cls, ...kids) => { const n = kit.el('div', cls); n.append(...kids.filter(Boolean)); return n; };
    const SAID = new WeakMap(); // what stays on the screen -> its line, said again when the page's language changes
    const saying = (node, line) => { SAID.set(node, line); node.textContent = line(); return node; };
    const again = (node) => { const line = SAID.get(node); if (line) write(node, line()); else node.childNodes.forEach(again); };
    const caption = (key) => saying(document.createTextNode(''), () => say(key));
    const word = (tag, cls, key) => saying(kit.el(tag, cls), () => say(key));
    /** The call's title: the app's own, whichever way it is written, else ours. */
    const titled = (c, tag) => { if (!c.title) return word(tag, '', 'title'); const n = kit.el(tag); n.append(kit.el('bdi', '', c.title)); return n; };
    const button = (key, cls, press, mark) => { const b = kit.el('button', `vkcl-btn ${cls}`); b.type = 'button'; if (mark) b.append(icon(mark, 20)); b.append(word('span', '', key)); b.onclick = () => press(b); return b; };
    const tool = (press, cls = '') => { const b = kit.el('button', `vkcl-tool ${cls}`); b.type = 'button'; b.onclick = press; return b; };
    const face = (b, mark, label, off = false) => { const now = `${mark} ${off} ${label}`; if (b.vkFace === now) return; b.vkFace = now; b.title = label; b.setAttribute('aria-label', label); b.classList.toggle('vkcl-off', off); b.replaceChildren(icon(mark, mark === 'hang' ? 32 : 24, off)); };
    const write = (node, text) => { if (node && node.textContent !== text) node.textContent = text; };
    const kept = (key, value) => { try { if (value === undefined) return JSON.parse(sessionStorage.getItem(key)); sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* no storage here */ } return null; };

    const ALONE_MS = 30 * 60 * 1000; // a call with nobody else in it hangs up after this, or a forgotten page keeps the app awake
    const UNHEARD_MS = 2 * 60 * 1000; // no answer from the app for this long: sound and pictures end until there is one
    const calls = new Set(); // every call drawn on the page
    let live = null;         // the one whose camera is on or that is running: one at a time

    // ── The camera and the microphone ─────────────────────────────────────────
    const framed = () => window.parent !== window;
    const inFrame = () => { const p = document.permissionsPolicy || document.featurePolicy; return framed() && !!p && !!p.allowsFeature && !p.allowsFeature('camera') && !p.allowsFeature('microphone'); };
    const want = (c, kind) => {
      const id = c.ids[kind] ? { deviceId: { exact: c.ids[kind] } } : {};
      return kind === 'audio' ? { echoCancellation: true, noiseSuppression: true, autoGainControl: true, ...id } : { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 24, max: 30 }, ...(c.ids.video ? id : { facingMode: c.facing }) };
    };
    const reason = (err) => (/NotAllowed|Security/.test(err.name) ? 'not_allowed' : /NotFound|Overconstrained/.test(err.name) ? 'none' : 'busy');
    /** This track is the camera (or microphone) from now on; null lets go of it, and its light goes out. */
    const use = (c, kind, track) => {
      const old = c[kind];
      c[kind] = track;
      if (old && old !== track) { old.onended = null; old.stop(); }
      if (track) {
        if (kind === 'audio') track.enabled = !c.muted;
        c.why[kind] = '';
        track.onended = () => { use(c, kind, null); c.ids[kind] = ''; turnOn(c, kind); }; // unplugged: the next best one
      }
      if (kind === 'video') { const s = track && track.getSettings ? track.getSettings() : {}; c.back = s.facingMode === 'environment'; c.self.video.srcObject = track ? new MediaStream([track]) : null; if (track) play(c.self.video); } else listen(c);
      for (const p of c.peers.values()) feed(c, p, kind);
    };
    const play = (video) => { const p = video.play(); if (p && p.catch) p.catch(() => {}); }; // a refused one is tried again every second
    /** Still this call, and still the same person? Someone who signed out, signed in or changed accounts since is out of it: what was asked for as somebody else is not theirs. */
    const here = (c) => { if (live === c && kit.token() !== c.whose) stop(c, kit.token() ? '' : 'sign_in'); return live === c; };
    const turnOn = async (c, kind) => {
      const n = c.asks[kind] = (c.asks[kind] || 0) + 1;
      const late = () => !here(c) || c.asks[kind] !== n;
      try {
        const [track] = (await navigator.mediaDevices.getUserMedia({ [kind]: want(c, kind) })).getTracks();
        if (late()) { track.stop(); return; }
        use(c, kind, track);
      } catch (err) {
        if (late()) return;
        if (c.ids[kind]) { c.ids[kind] = ''; turnOn(c, kind); return; } // the picked one is gone
        use(c, kind, null);
        c.why[kind] = reason(err);
      }
      if (kind === 'video') c.camOff = !c.video && !c.why.video;
      devices(c);
      show(c);
    };
    /** Both at once, so the browser asks once; when that fails, each on its own. */
    const openBoth = async (c) => {
      const ask = (k) => (c.asks[k] = (c.asks[k] || 0) + 1);
      const n = { both: ask('both'), audio: ask('audio'), video: ask('video') };
      const late = (k = 'both') => !here(c) || c.asks[k] !== n[k]; // a camera switched off or picked since has a newer number
      const cam = !c.camOff;
      c.why = {};
      c.asking = true;
      show(c);
      try {
        const got = await navigator.mediaDevices.getUserMedia({ audio: want(c, 'audio'), ...(cam ? { video: want(c, 'video') } : {}) });
        if (late()) { got.getTracks().forEach((x) => x.stop()); return; }
        for (const track of got.getTracks()) if (late(track.kind)) track.stop(); else use(c, track.kind, track);
      } catch (err) {
        if (late()) return;
        if (!cam) { if (!late('audio')) c.why.audio = reason(err); } else {
          if (!late('audio')) await turnOn(c, 'audio');
          if (late()) return;
          if (late('video')) { /* the camera was switched off or asked for anew in the meantime */ } else if (c.audio && reason(err) === 'not_allowed') c.why.video = 'not_allowed'; else await turnOn(c, 'video');
        }
      }
      if (late()) return;
      c.asking = false;
      devices(c);
      show(c);
    };
    const toggleMic = (c) => { if (!c.audio) { c.muted = false; turnOn(c, 'audio'); return; } c.muted = !c.muted; c.audio.enabled = !c.muted; show(c); };
    const toggleCam = (c) => { if (c.video) { c.asks.video += 1; c.camOff = true; use(c, 'video', null); show(c); } else { c.camOff = false; turnOn(c, 'video'); } };
    const pick = (c, kind, id) => { c.ids[kind] = id; if (kind === 'video') { c.camOff = false; use(c, 'video', null); } turnOn(c, kind); }; // many phones open one camera at a time
    const devices = async (c) => {
      let all = [];
      try { all = await navigator.mediaDevices.enumerateDevices(); } catch { /* no list: no choice to show */ }
      if (live !== c) return;
      c.cams = all.filter((d) => d.kind === 'videoinput' && d.deviceId);
      for (const [kind, type, name] of [['video', 'videoinput', 'camera'], ['audio', 'audioinput', 'microphone']]) {
        const list = all.filter((d) => d.kind === type && d.deviceId);
        const on = c[kind] && c[kind].getSettings ? c[kind].getSettings().deviceId : c.ids[kind];
        const { field, select } = c.picks[kind];
        field.hidden = !list.length;
        select.replaceChildren(...list.map((d, i) => { const o = saying(kit.el('option'), () => d.label || say('device', { kind: say(name), n: i + 1 })); o.dir = 'auto'; o.value = d.deviceId; return o; }));
        if (on) select.value = on;
      }
      show(c);
    };
    // How loud the own microphone is; for the others the browser says it with the sound itself.
    const listen = (c) => {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (c.source) c.source.disconnect();
      c.source = null;
      if (!c.audio || !Audio) return;
      c.sound = c.sound || new Audio();
      if (c.sound.resume) c.sound.resume().catch(() => {});
      c.source = c.sound.createMediaStreamSource(new MediaStream([c.audio]));
      c.meter = c.sound.createAnalyser();
      c.meter.fftSize = 512;
      c.source.connect(c.meter);
    };
    const loudness = (c) => { if (!c.source || c.muted) return 0; const d = new Uint8Array(512); c.meter.getByteTimeDomainData(d); return d.reduce((m, v) => Math.max(m, Math.abs(v - 128)), 0) / 128; };

    // ── The line to each of the others ────────────────────────────────────────
    // The one who came later calls the ones before them: one offer and one answer for each try, numbered `t`.
    // A try that fails is not mended: the caller makes a new one.
    const post = (c, p, what) => { c.out.push({ to: p.id, body: JSON.stringify({ t: p.t, ...what }) }); soon(c, 120); };
    const tell = (c, p) => { if (p.data && p.data.readyState === 'open') p.data.send(JSON.stringify({ mic: !!c.audio && !c.muted, cam: !!c.video && !p.cut, poor: !!c.video && !!p.cut })); };
    const feed = (c, p, kind) => { if (p.send[kind]) p.send[kind].replaceTrack(kind === 'video' && p.cut ? null : c[kind]).catch(() => {}); tell(c, p); };
    const shut = (p) => { const pc = p.pc; p.pc = p.data = null; p.send = {}; p.up = false; if (pc) pc.close(); };
    const connect = (c, p, n) => {
      shut(p);
      const pc = p.pc = new RTCPeerConnection({ iceServers: c.ice, bundlePolicy: 'max-bundle' });
      Object.assign(p, { t: n, since: Date.now(), lost: 0, asked: false, early: [], says: {}, sound: new MediaStream() });
      p.view.video.srcObject = p.sound;
      p.data = pc.createDataChannel('state', { negotiated: true, id: 0 });
      p.data.onopen = () => tell(c, p);
      p.data.onmessage = (e) => { if (p.pc !== pc) return; try { p.says = JSON.parse(e.data) || {}; } catch { return; } show(c); };
      p.data.onclose = () => { if (p.pc === pc && pc.connectionState === 'connected') { c.away.set(p.id, Date.now() + 6000); drop(c, p); show(c); } }; // they hung up
      pc.onicecandidate = (e) => { if (p.pc === pc && e.candidate) { p.ice.push(e.candidate.toJSON()); soon(c, 120); } };
      pc.ontrack = (e) => { if (p.pc !== pc) return; p.sound.addTrack(e.track); play(p.view.video); if (e.track.kind === 'audio') p.ear = e.receiver; };
      pc.onconnectionstatechange = () => {
        if (p.pc !== pc) return;
        const s = pc.connectionState;
        p.up = s === 'connected';
        if (p.up) { if (!p.was) note(c, () => say('joined', { name: named(p.name) })); p.lost = p.tries = 0; p.was = true; share(c); } else if (s === 'failed') p.lost = 1; else if (s === 'disconnected') p.lost = Date.now();
        soon(c, 0);
        show(c);
      };
      p.ice = [];
      return pc;
    };
    const dial = async (c, p) => {
      p.tries += 1;
      const pc = connect(c, p, p.t + 1);
      for (const kind of ['audio', 'video']) p.send[kind] = pc.addTransceiver(kind, { direction: 'sendrecv' }).sender;
      feed(c, p, 'audio');
      feed(c, p, 'video');
      await pc.setLocalDescription(await pc.createOffer());
      if (p.pc === pc) post(c, p, { offer: pc.localDescription.sdp });
    };
    const hear = async (c, p, m) => {
      if (m.offer) {
        const pc = connect(c, p, m.t);
        await pc.setRemoteDescription({ type: 'offer', sdp: m.offer });
        for (const tr of pc.getTransceivers()) { const kind = tr.receiver.track.kind; tr.direction = 'sendrecv'; p.send[kind] = tr.sender; feed(c, p, kind); }
        await pc.setLocalDescription(await pc.createAnswer());
        if (p.pc === pc) post(c, p, { answer: pc.localDescription.sdp });
      } else if (m.t !== p.t || !p.pc) return; // about an older try
      else if (m.answer) await p.pc.setRemoteDescription({ type: 'answer', sdp: m.answer });
      else if (m.again && p.mine) { p.lost = 1; return; }
      if (m.ice) p.early.push(...m.ice);
      if (p.pc && p.pc.remoteDescription) for (const i of p.early.splice(0)) await p.pc.addIceCandidate(i).catch(() => {}); // one that is of no use does no harm
    };
    /** Fewer bits for each when there are more people. */
    const share = (c) => {
      const n = c.peers.size;
      for (const p of c.peers.values()) {
        const q = p.up && p.send.video && p.send.video.getParameters();
        if (q && q.encodings && q.encodings.length) { Object.assign(q.encodings[0], { maxBitrate: [0, 1500, 700, 450][n] * 1000, scaleResolutionDownBy: n > 1 ? 2 : 1 }); p.send.video.setParameters(q).catch(() => {}); }
      }
    };
    /** A poor line carries sound only, for 20 seconds and then longer each time. */
    const weigh = async (c, p) => {
      if (!p.up) return;
      let bad = false;
      for (const s of (await p.pc.getStats()).values()) {
        if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded') bad = bad || s.currentRoundTripTime > 1.2 || (c.video && !p.cut && s.availableOutgoingBitrate < 90000);
        if (s.type === 'remote-inbound-rtp' && s.kind === 'video') bad = bad || s.fractionLost > 0.12;
      }
      p.bad = bad ? p.bad + 1 : 0;
      if (p.cut ? Date.now() < p.cut : p.bad < 3) return;
      p.cut = p.cut ? 0 : Date.now() + 20000 * 2 ** Math.min(4, p.cuts++);
      p.bad = 0;
      feed(c, p, 'video');
      show(c);
    };
    const note = (c, line) => { c.news = line; clearTimeout(c.newsTimer); c.newsTimer = setTimeout(() => { c.news = null; show(c); }, 4000); };
    const drop = (c, p) => { shut(p); c.peers.delete(p.id); p.view.tile.remove(); if (p.was) note(c, () => say('left', { name: named(p.name) })); share(c); };

    // ── The turns: every second or three, letters out and letters in ──────────
    const soon = (c, ms) => { if (live !== c || c.step !== 'live') return; if (c.turning) { c.hurry = true; return; } clearTimeout(c.timer); c.timer = setTimeout(turn, ms, c); };
    const within = (ms, work) => { let timer; return Promise.race([work, new Promise((ok, no) => { timer = setTimeout(no, ms, new Error('slow')); })]).finally(() => clearTimeout(timer)); };
    const turn = async (c) => {
      if (!here(c)) return;
      const seat = c.seat;
      c.turning = true;
      c.hurry = false;
      for (const p of c.peers.values()) if (p.ice.length) post(c, p, { ice: p.ice.splice(0) });
      if (!c.sending) c.sending = { seq: c.seq += 1, out: c.out.splice(0, 40) }; // kept until it is answered: the server knows it by its number
      try {
        const r = await within(10000, kit.send('POST', '/api/calls/turn', { room: c.room, ...seat, after: c.after, ...c.sending }));
        if (live !== c || c.seat !== seat) return;
        c.sending = null;
        c.misses = 0;
        c.heard = Date.now();
        await meet(c, r);
        if (live !== c || c.seat !== seat) return;
      } catch (err) {
        if (live !== c || c.seat !== seat) return;
        if ([401, 403].includes(err.status)) { stop(c, plain(err)); return; }
        c.misses += 1;
        if (err.status === 410) { c.turning = false; for (const p of [...c.peers.values()]) { p.was = false; drop(c, p); } await enter(c); return; }
        show(c);
      }
      c.turning = false;
      const calm = [...c.peers.values()].every((p) => p.up);
      soon(c, c.misses ? Math.min(5000, 700 * c.misses) : c.hurry || c.out.length ? 60 : calm ? (c.peers.size ? 3000 : 1500) : 1000);
    };
    const meet = async (c, { people, mail }) => {
      const mine = people.findIndex((x) => x.id === c.seat.me);
      for (const p of [...c.peers.values()]) if (!people.some((x) => x.id === p.id)) drop(c, p);
      people.forEach((x, i) => {
        const away = c.away.get(x.id) > Date.now() && !mail.some((m) => m.from === x.id);
        if (i === mine || away || c.peers.has(x.id)) return;
        const p = { id: x.id, name: x.name, mine: i < mine, t: 0, tries: 0, bad: 0, cuts: 0, cut: 0, ice: [], early: [], says: {}, send: {}, since: Date.now(), view: tile() };
        c.peers.set(x.id, p);
        c.grid.insertBefore(p.view.tile, c.self.tile);
      });
      for (const m of mail) {
        c.after = Math.max(c.after, m.n);
        const p = c.peers.get(m.from);
        if (p) try { await hear(c, p, JSON.parse(m.body)); } catch (err) { console.warn('[vk-features] calls: a letter could not be used:', err.name); if (p.pc) p.lost = 1; }
      }
      const now = Date.now();
      for (const p of c.peers.values()) {
        const dead = !p.up && (p.lost ? now - p.lost > 8000 : now - p.since > 15000);
        if (p.mine && (dead || !p.pc)) { if (now - c.at > 18e6) { c.seat = { ...c.seat }; await enter(c); return; } await dial(c, p); } // the relay's keys last six hours
        else if (dead && p.pc && !p.asked) { p.asked = true; post(c, p, { again: true }); }
      }
      show(c);
    };
    const plain = (err) => ({ 401: 'sign_in', 403: 'refused', 409: 'is_full', 429: 'tries' }[err.status] || (err.status ? 'failed' : 'offline')); // the name of its line
    /** Take a place in the room: the first time, and again when the place was lost with the line. */
    const enter = async (c) => {
      const n = c.enters = (c.enters || 0) + 1; // the same call can be left and opened again before an answer comes: that answer is for nobody
      const late = () => !here(c) || c.enters !== n;
      const old = kept('vk-call');
      let slow = false; // given up on: a place that is still given is given back, or it would stand empty in the call
      try {
        const asked = kit.send('POST', '/api/calls/join', { room: c.room, name: c.name, was: c.seat || (old && old.room === c.room ? old : undefined) });
        asked.then((r) => { if (slow) bye(c.room, { me: r.me, key: r.key }); }, () => {});
        const r = await within(20000, asked);
        const seat = { me: r.me, key: r.key };
        if (late()) { bye(c.room, seat); return; }
        for (const p of [...c.peers.values()]) { p.was = false; drop(c, p); }
        Object.assign(c, { seat, ice: r.iceServers, at: Date.now(), heard: Date.now(), seq: 0, after: 0, out: [], sending: null, misses: 0, turning: false, full: 0 });
        kept('vk-call', { room: c.room, ...seat });
      } catch (err) {
        slow = true;
        if (late()) return;
        // Back in a call and told it is full: the place may be its own, given in an answer that got lost. It stands empty for 40 seconds.
        if (err.status === 409) c.full = c.full || Date.now();
        if (c.step === 'live' && (!(err.status >= 400 && err.status < 500) || (err.status === 409 && Date.now() - c.full < 50000))) { c.misses += 1; show(c); c.timer = setTimeout(enter, 3000, c); return; }
        if (c.step === 'live' || [401, 403].includes(err.status)) { stop(c, plain(err)); return; }
        c.error = plain(err);
        c.joining = false;
        show(c);
        return;
      }
      if (c.step !== 'live') { c.start = c.company = Date.now(); go(c, 'live'); emit(c, 'join'); awake(c); }
      soon(c, 0);
    };
    const bye = (room, seat) => { const body = JSON.stringify({ room, ...seat }); try { if (navigator.sendBeacon('/api/calls/leave', new Blob([body], { type: 'application/json' }))) return; } catch { /* no beacon: a plain request */ } kit.send('POST', '/api/calls/leave', JSON.parse(body)).catch(() => {}); };
    const emit = (c, action) => document.dispatchEvent(new CustomEvent('vk-call', { detail: { action, room: c.room, seconds: c.start ? Math.round((Date.now() - c.start) / 1000) : 0 } }));
    const awake = (c) => { if (live === c && c.step === 'live' && navigator.wakeLock) navigator.wakeLock.request('screen').then((l) => { if (live === c) c.lock = l; else l.release(); }, () => {}); };
    /** Out of the call or the look before it, however it ends: the camera, the microphone and the lines are let go of. */
    const stop = (c, why = '') => {
      if (live !== c) return;
      const was = c.step;
      live = null;
      c.enters = (c.enters || 0) + 1;
      clearTimeout(c.timer);
      clearInterval(c.tick);
      for (const k of ['both', 'audio', 'video']) c.asks[k] = (c.asks[k] || 0) + 1;
      for (const p of c.peers.values()) { shut(p); p.view.tile.remove(); }
      c.peers.clear();
      use(c, 'audio', null);
      use(c, 'video', null);
      if (c.sound) c.sound.close().catch(() => {});
      if (c.lock) c.lock.release().catch(() => {});
      if (c.seat) { bye(c.room, c.seat); kept('vk-call', null); }
      c.sound = c.lock = c.seat = null;
      c.error = why;
      c.joining = false;
      if (was === 'live') { c.length = Date.now() - c.start; emit(c, 'leave'); }
      go(c, was === 'live' ? 'ended' : 'idle');
    };

    // ── What it looks like ────────────────────────────────────────────────────
    const tile = (cls = '') => {
      const v = { video: kit.el('video'), face: kit.el('div', 'vkcl-face'), name: Object.assign(kit.el('span'), { dir: 'auto' }), mute: icon('mic', 15, true), wait: kit.el('div', 'vkcl-wait') };
      Object.assign(v.video, { autoplay: true, playsInline: true, muted: !!cls });
      v.tile = box(`vkcl-tile ${cls}`, v.video, v.face, box('vkcl-tag', v.name, v.mute), v.wait);
      return v;
    };
    const paint = (v, name, { cam, mic, wait = '' }, self) => {
      v.tile.classList.toggle('vkcl-cam', !!cam);
      v.mute.style.display = mic ? 'none' : '';
      if (!name && v === self) { if (!v.face.firstElementChild) v.face.replaceChildren(icon('cam', 28, true)); } else write(v.face, (name || say('guest')).trim().split(/\s+/).slice(0, 2).map((w) => [...w][0]).join('').toLocaleUpperCase(kit.lang()));
      write(v.name, name || say('guest'));
      write(v.wait, wait);
    };
    const card = (c, mark, notes, ...buttons) => { c.el.replaceChildren(box('vkcl-card', (() => { const m = box('vkcl-mark', icon(mark, 30)); return m; })(), titled(c, 'h3'), ...notes.filter(Boolean).map((line) => saying(kit.el('p', 'vkcl-note'), line)), box('vkcl-row', ...buttons))); };
    const signIn = () => { const tab = document.querySelector('[data-go="you"]'); return tab && button('sign', 'vkcl-main', () => tab.click()); };
    const own = (c) => { const a = saying(kit.el('a', 'vkcl-btn vkcl-main'), () => say('open')); a.href = c.room ? api.link(c.room) : location.href; a.target = '_blank'; a.rel = 'noopener'; return a; };
    const kind = (c) => (c.voice ? 'mic' : 'cam');
    /** The card before a call: who is there, and whether this person may join. */
    const idle = async (c) => {
      const n = c.looks = (c.looks || 0) + 1;
      if (!window.RTCPeerConnection || !(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) { card(c, kind(c), [() => say('cannot')]); return; }
      if (inFrame()) { card(c, kind(c), [() => say('own_tab')], own(c)); return; }
      const begin = button(c.step === 'ended' ? 'again' : c.room ? 'join' : 'start', 'vkcl-main', async (b) => {
        b.disabled = true;
        c.error = '';
        try { if (!c.room) { c.room = await api.newRoom(); c.made = true; history.replaceState(history.state, '', api.link(c.room)); } } catch (err) { c.error = err.status === 401 ? 'sign_start' : plain(err); c.status = err.status; idle(c); return; }
        lobby(c);
      }, kind(c));
      const draw = (key, status, people = []) => {
        const bad = status === 401 || status === 403;
        const { error, length } = c;
        const wrong = error && (() => say(error));
        const first = c.step === 'ended' ? () => `${say('ended')} · ${clock(length)}` : wrong;
        card(c, c.step === 'ended' && !bad ? 'hang' : kind(c), [first, c.step === 'ended' && wrong, key && key !== error && (() => say(key, { names: listed(people) }))], status === 401 ? signIn() : status === 409 ? button('retry', '', () => idle(c)) : !bad && begin);
      };
      draw('', c.error && c.status);
      if (!c.room) return;
      if (c.step === 'ended') await new Promise((ok) => setTimeout(ok, 700)); // the goodbye goes first, or this person is still on the list
      try {
        const r = await kit.send('GET', `/api/calls/room?room=${encodeURIComponent(c.room)}`);
        if (n !== c.looks) return;
        c.known = r.name;
        c.error = '';
        draw(r.full ? 'is_full' : r.people.length ? 'here' : 'nobody', r.full ? 409 : 0, r.people);
      } catch (err) {
        if (n !== c.looks) return;
        c.error = '';
        draw(plain(err), err.status);
        if (err.status === 401) { const wait = setInterval(() => { if (n !== c.looks || !c.el.isConnected) clearInterval(wait); else if (kit.token()) { clearInterval(wait); idle(c); } }, 1500); }
      }
    };
    const copier = (c, cls) => button('copy', cls, async (b) => { const link = api.link(c.room); try { await navigator.clipboard.writeText(link); saying(b.lastChild, () => say('copied')); setTimeout(() => saying(b.lastChild, () => say('copy')), 2000); } catch { window.prompt(say('link'), link); } }, 'link');
    /** The look at yourself. From here on the camera is this call's. */
    const lobby = (c) => {
      if (live) stop(live);
      live = c;
      c.looks += 1;
      Object.assign(c, { muted: false, camOff: c.voice, ids: {}, facing: 'user', why: {}, away: new Map(), out: [], whose: kit.token(), name: c.known || kept('vk-call-name') || '' });
      go(c, 'lobby');
      let beat = 0;
      c.tick = setInterval(() => {
        beat += 1;
        if (!c.el.isConnected || (c.step === 'lobby' && c.el.checkVisibility && !c.el.checkVisibility())) { stop(c); return; }
        if (!here(c)) return;
        const now = Date.now();
        if (c.step === 'live') {
          if (c.peers.size) c.company = now;
          else if (now - c.company > ALONE_MS) { stop(c); return; }
          // Only the app can say that somebody may still be here. When it has said nothing for this long, sound and pictures end; the way back is still tried.
          if (c.peers.size && now - c.heard > UNHEARD_MS) { for (const p of [...c.peers.values()]) { p.was = false; drop(c, p); } show(c); }
        }
        const loud = loudness(c);
        c.el.style.setProperty('--vkcl-l', Math.min(1, loud * 2.5).toFixed(2));
        if (loud > 0.06) c.self.talk = now;
        for (const p of c.peers.values()) { const [s] = (p.up && p.ear && p.ear.getSynchronizationSources && p.ear.getSynchronizationSources()) || []; if (s && s.audioLevel > 0.02 && p.says.mic) p.view.talk = now; }
        for (const v of [c.self, ...[...c.peers.values()].map((p) => p.view)]) v.tile.classList.toggle('vkcl-talks', c.step === 'live' && now - (v.talk || 0) < 700);
        if (beat % 5 === 0) for (const p of c.peers.values()) if (p.up && p.view.video.paused) play(p.view.video);
        if (c.step === 'live') { write(c.time, clock(now - c.start)); if (beat % 25 === 0) for (const p of c.peers.values()) weigh(c, p).catch(() => {}); }
      }, 200);
      openBoth(c);
    };
    const go = (c, step) => {
      c.step = step;
      c.el.classList.toggle('vkcl-fills', step === 'live' && window.innerWidth < 640);
      if (step === 'idle' || step === 'ended') { idle(c); if (step === 'ended') { const b = c.el.querySelector('.vkcl-main'); if (b) b.focus(); } return; }
      c.mic = tool(() => toggleMic(c));
      c.cam = tool(() => toggleCam(c));
      c.fix = button('retry', '', () => openBoth(c));
      c.tab = own(c);
      if (step === 'lobby') {
        c.warn = kit.el('p', 'vkcl-note');
        c.warn.setAttribute('role', 'status');
        c.enter = button('', 'vkcl-main', () => { if (c.input) { c.name = c.input.value.trim(); kept('vk-call-name', c.name); } c.joining = true; c.error = ''; show(c); enter(c); });
        c.input = null;
        let field = null;
        if (!c.known) { field = kit.el('label', 'vkcl-field'); c.input = kit.el('input'); Object.assign(c.input, { maxLength: 40, value: c.name, autocomplete: 'name', dir: 'auto' }); c.input.onkeydown = (e) => { if (e.key === 'Enter' && !e.isComposing) c.enter.click(); }; field.append(caption('name'), c.input); }
        const level = box('vkcl-level', kit.el('i'));
        c.el.replaceChildren(box('vkcl-lobby', box('vkcl-stage', c.self.tile, box('vkcl-tools', c.mic, c.cam)),
          box('vkcl-side', titled(c, 'h3'), c.warn, box('vkcl-row', c.fix, c.tab), field, box('vkcl-picks', c.picks.video.field, c.picks.audio.field), level, c.made && copier(c, ''), box('vkcl-row', c.enter, button('cancel', '', () => stop(c))))));
        c.enter.focus({ preventScroll: true });
      } else {
        c.time = kit.el('time', '', clock(0));
        c.big = tool(() => { c.el.classList.toggle('vkcl-fills'); show(c); }, 'vkcl-bare');
        c.flip = tool(() => { c.facing = c.back ? 'user' : 'environment'; pick(c, 'video', ''); });
        c.pop = box('vkcl-pop', c.picks.video.field, c.picks.audio.field);
        c.pop.hidden = true;
        c.set = tool(() => { c.pop.hidden = !c.pop.hidden; show(c); });
        c.line = kit.el('div', 'vkcl-say');
        c.line.setAttribute('role', 'status');
        c.ask = box('vkcl-ask', word('b', '', c.two ? 'alone_one' : 'alone'), c.made && word('span', '', 'invite'), c.made && copier(c, ''));
        c.grid = box('vkcl-grid', c.self.tile);
        c.hang = tool(() => stop(c), 'vkcl-hang');
        const frame = c.frame = box('vkcl-live', box('vkcl-top', titled(c, 'b'), c.time, c.big), box('vkcl-room', c.grid, c.line, c.ask), c.pop, box('vkcl-bar', c.mic, c.cam, c.flip, c.set, c.hang));
        frame.setAttribute('role', 'group');
        frame.onkeydown = (e) => { if (e.key !== 'Escape') return; if (c.pop.hidden) c.el.classList.remove('vkcl-fills'); else { c.pop.hidden = true; c.set.focus(); } show(c); };
        c.el.replaceChildren(frame);
        c.mic.focus({ preventScroll: true });
      }
      if (c.video) play(c.self.video);
      show(c);
    };
    /** What is wrong with the camera and the microphone, one plain line, and what still works. */
    const trouble = (c) => {
      const { audio, video } = c.why;
      if (!audio && !video) return '';
      if (audio === 'not_allowed' && (video === audio || c.camOff)) return say(framed() ? 'own_tab' : 'not_allowed');
      return [video && say(`${video}_video`), audio && say(`${audio}_audio`), say(video && audio ? 'watch' : video ? (c.two ? 'heard_one' : 'heard') : c.video ? (c.two ? 'seen_one' : 'seen') : 'watch')].filter(Boolean).join(' ');
    };
    /** Bring what is on the screen in line with what is so. */
    const show = (c) => {
      if (live !== c || !c.mic) return;
      face(c.mic, 'mic', say(c.audio && !c.muted ? 'mic_off' : 'mic_on'), !c.audio || c.muted);
      face(c.cam, 'cam', say(c.video ? 'cam_off' : 'cam_on'), !c.video);
      c.self.tile.classList.toggle('vkcl-mirror', !c.back);
      paint(c.self, c.name, { cam: c.video, mic: c.audio && !c.muted }, c.self);
      const wrong = trouble(c);
      if (c.step === 'lobby') {
        c.self.name.parentNode.hidden = true;
        write(c.warn, say(c.error) || wrong || say(c.asking ? 'allow' : c.camOff && !c.voice ? 'camera_is_off' : ''));
        c.fix.hidden = !wrong;
        c.tab.hidden = !(framed() && wrong === say('own_tab'));
        c.fix.parentNode.hidden = c.fix.hidden && c.tab.hidden;
        write(c.enter, say(c.joining ? 'joining' : 'now'));
        c.enter.disabled = !!c.joining;
        return;
      }
      c.self.name.parentNode.hidden = false;
      write(c.self.name, say('you'));
      const all = [...c.peers.values()];
      for (const p of all) paint(p.view, p.name, { cam: p.up && p.says.cam, mic: !p.up || p.says.mic, wait: c.misses > 1 ? '' : p.up ? say(p.says.poor ? 'poor_there' : '') : say(p.tries > 3 || (!p.mine && Date.now() - p.since > 45000) ? 'unreachable' : p.was ? 'back' : 'connecting') });
      c.grid.dataset.n = all.length + 1;
      c.ask.hidden = all.length > 0;
      const poor = all.filter((p) => p.cut && c.video);
      write(c.line, c.misses > 1 ? say('lost') : poor.length ? say('poor', { names: listed(poor.map((p) => p.name)) }) : (c.news && c.news()) || wrong);
      c.frame.setAttribute('aria-label', c.title || say('title'));
      face(c.hang, 'hang', say('hang'));
      face(c.flip, 'flip', say('flip'));
      c.flip.hidden = !(c.cams.length > 1 && window.matchMedia && matchMedia('(pointer: coarse)').matches);
      face(c.set, 'settings', say('settings'));
      c.set.setAttribute('aria-expanded', String(!c.pop.hidden));
      face(c.big, c.el.classList.contains('vkcl-fills') ? 'small' : 'full', say(c.el.classList.contains('vkcl-fills') ? 'small' : 'full'));
    };

    const mount = (el, { room, title, video, two } = {}) => {
      if (!el || [...calls].some((c) => c.el === el)) return;
      kit.css('vk-call-css', CSS);
      const c = { el, title: title || '', voice: video === false || video === 'off', two: two !== undefined && two !== false, step: 'idle', ids: {}, asks: {}, why: {}, peers: new Map(), cams: [], picks: {}, audio: null, video: null, self: tile('vkcl-self') };
      const asked = new URLSearchParams(location.search).get('call');
      c.room = room || asked || '';
      c.made = !room && !!asked;
      for (const [k, name] of [['video', 'camera'], ['audio', 'microphone']]) {
        const field = kit.el('label', 'vkcl-field');
        const select = kit.el('select');
        select.onchange = () => pick(c, k, select.value);
        field.append(caption(name), select);
        field.hidden = true;
        c.picks[k] = { field, select };
      }
      el.classList.add('vk-call');
      calls.add(c);
      idle(c);
    };
    const api = window.vkCalls = {
      words: {},
      newRoom: async () => (await kit.send('POST', '/api/calls/room', {})).room,
      link: (room) => { const u = new URL(location.href); u.searchParams.set('call', room); return u.href; },
      mount,
      leave: () => { if (live) stop(live); },
    };
    window.addEventListener('pagehide', () => api.leave());
    // Another language: every line is said again. The call, what was typed and what was picked stay as they are.
    document.addEventListener('vk-language', () => { for (const c of calls) { for (const n of [c.el, c.picks.video.field, c.picks.audio.field]) again(n); show(c); } });
    document.addEventListener('vk-reset', () => { if (live) stop(live, kit.token() ? '' : 'sign_in'); }); // the starter's own sign-out, the owner's too; a guest who signs in is not told to
    for (const name of ['vk-session', 'vk-sign-in']) document.addEventListener(name, () => { if (live) here(live); });
    document.addEventListener('visibilitychange', () => { if (document.hidden) return; if (live) awake(live); for (const c of calls) if (!c.el.isConnected) calls.delete(c); else if (c.step === 'idle') idle(c); });
    if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) navigator.mediaDevices.addEventListener('devicechange', () => { if (live) devices(live); });
    // The page's own words may arrive on 'vk-features-ready': the cards are drawn after it.
    document.addEventListener('vk-features-ready', () => setTimeout(() => { for (const el of document.querySelectorAll('[data-vk="call"]')) mount(el, el.dataset); }, 0));
    kit.done();
  } catch (err) {
    console.error('[vk-features] calls:', err);
  }
})();
