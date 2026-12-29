// push: a notice on somebody's phone or computer, also while the app is closed. (This comment is the whole manual.)
//
// The browsers' own standard (Web Push): no account anywhere, no key to fill in, nothing to pay. In the page:
//
//   <div data-vk="push"></div>      a row with one button: turn notices on, or off. Put it in the settings, or where
//                                   somebody just did a thing worth hearing about ("Order sent. Hear when it is ready?")
//
// In the app's server code, when that happens (send() says what each part may be; it never holds up or fails the caller):
//
//   const push = require('./features/push/server');
//   push.send(order.userId, { title: 'Your order is ready', text: 'Pick it up until 6 PM', link: `/#order/${order.id}` });
//   push.send('owner', { title: 'New order', link: '/owner.html' });
//   order.tell = push.who(req);     // an app with no accounts: keep this with the thing, and send(order.tell, ...) later
//
// Nothing is sent until the app's code calls send(). In features/flags.json "push" stands after "offline". If the app's own
// public/sw.js shows notices already, take its 'push' and 'notificationclick' parts out, or each one is shown twice.
//
// Its limits, to be told as they are:
// - It does not reach every phone every time: a phone that saves power, or is set to be quiet, shows it late or not at
//   all. So the app also shows the same thing on its page, and nothing that must arrive hangs on a notice alone.
// - iPhone and iPad: only from the Home Screen (Share, Add to Home Screen), with iOS 16.4 or later. The row says so.
// - Only at the app's https address: not in a preview inside another page, and not in a private window.
// - 30 an hour for one person, 1000 for the whole app. A line at most, and it shows on a locked screen: no secrets in it.
//
// A button of your own instead of the row:
//
//   vkPush.state                 'on', 'off', or why it cannot be: 'home' (iPhone, not on the Home Screen yet), 'old', 'frame',
//                                'blocked' (in the browser's settings), 'none'. '' while it is being looked up
//   await vkPush.turnOn()        only from a tap: the browser asks the person. true when they are on
//   await vkPush.turnOff()       true when they are off, and they stay off until turnOn()
//   await vkPush.test()          sends one to this device; true when it is on its way
//   vkPush.say                   the line for the state it is in, or what went wrong
//   document.addEventListener('vk-push', () => { bell.hidden = vkPush.state !== 'on'; });     after each change, of the language too
//   vkPush.words = { title: 'Mitteilungen', on: 'Einschalten' };     other words for any of WORDS below
//
// Signing out turns them off on that device, and takes this module's notices off its screen; another person who signs in there has
// them off until they turn on their own. Of one that was still on its way to the last person they see the app's address and nothing
// more. With the switch turned off by then, a notice that is on the screen already stays there until somebody closes it. An app with a sign-in of its own fires 'vk-reset' on document at a sign-out, and 'vk-session' once somebody else is signed in.
// Look: the page's own text, --accent and --on-accent; or --vk-push-accent, --vk-push-on-accent and --vk-push-radius.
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

    const t = kit.words('push');
    const WORDS = {
      title: () => t('Notices'), on: () => t('Turn on'), off: () => t('Turn off'),
      isOff: () => t('Hear about news on this device, also when the app is closed.'),
      isOn: () => t('They come to this device, also when the app is closed.'),
      home: () => t('On an iPhone or iPad: tap Share, then Add to Home Screen. Open the app from there to turn them on.'),
      old: () => t('They need iOS 16.4 or later. Update this device to turn them on.'),
      frame: () => t('Open the app in a tab of its own to turn them on.'),
      blocked: () => t('They are blocked for this app. Allow notifications for it in the browser\'s settings. A private window always blocks them.'),
      none: () => t('This browser cannot show them here. Try another one, and not in a private window.'),
      refused: () => t('The browser was not allowed to show them, so they stay off.'),
      failed: () => t('That did not work. Try again in a moment.'),
      notOn: () => own.failed || t('That did not work. Try again in a moment. In a private window they cannot be turned on.'), // the same, for a "turn on" only
      still: () => t('They are off. This device could not be taken off the list yet, so one may still come, with only the address of the app and no words. It is tried again when you open the app.'),
    };
    let own = {};
    const word = (key) => String(own[key] || WORDS[key]());

    const DEVICE = 'vk-device';
    const DEVICE_KEY = /^[A-Za-z0-9_-]{16,64}$/;
    const newKey = () => Array.from(window.crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    /** This device's random key, the same one for every switch on the page: whose the notices are while nobody is signed in. */
    const device = () => {
      try {
        let key = localStorage.getItem(DEVICE) || '';
        if (!DEVICE_KEY.test(key)) localStorage.setItem(DEVICE, key = window.vkDevice || newKey());
        return window.vkDevice = key;
      } catch { return window.vkDevice || (window.vkDevice = newKey()); }
    };
    const ask = (method, what, body) => kit.send(method, `/api/push/${what}`, body, { 'X-VK-Device': device() });

    // ── Can it be, here? ──
    let sw = null;
    try { sw = navigator.serviceWorker || null; } catch { /* not allowed in this frame */ }
    const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const fromHome = () => navigator.standalone === true || (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches);
    const framed = () => { try { return window.top !== window; } catch { return true; } };
    const cannot = () => {
      if (framed()) return 'frame';
      if (apple && !fromHome()) return 'home';
      if (!sw || !window.PushManager || !window.Notification) return apple ? 'old' : 'none';
      return Notification.permission === 'denied' ? 'blocked' : '';
    };

    let state = '';
    let trouble = '';  // what went wrong with the last tap, shown until the next change
    const line = () => (trouble ? word(trouble) : state === 'on' ? word('isOn') : state === 'off' ? word('isOff') : state ? word(state) : '');
    const show = (now, wrong) => {
      state = now;
      trouble = wrong || '';
      draw();
      document.dispatchEvent(new CustomEvent('vk-push', { detail: { state } }));
      return state;
    };

    // ── This browser's address at its push service ──
    const LONGEST = 20000;
    /** Some browsers never answer: that is a no. */
    const soon = (promise) => {
      let timer = 0;
      return Promise.race([promise, new Promise((_, fail) => { timer = setTimeout(() => fail(new Error('no answer')), LONGEST); })]).finally(() => clearTimeout(timer)); // words: no, only its status is looked at
    };
    const bytes = (key) => Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const site = () => soon(sw.getRegistration('/'));
    const made = async () => { const reg = await site(); return reg && reg.pushManager ? soon(reg.pushManager.getSubscription()) : null; };
    /** It, made with the app's `key` as it is today: an app that lost its data has a new one, and the old address takes nothing from it. */
    const address = async (key) => {
      if (!key) throw new Error('no key'); // words: no, only its status is looked at
      const wanted = bytes(key);
      await soon(sw.register('/sw.js'));
      const reg = await soon(sw.ready);
      const has = await soon(reg.pushManager.getSubscription());
      const with_ = has && has.options && has.options.applicationServerKey;
      if (has && (!with_ || String(new Uint8Array(with_)) === String(wanted))) return has;
      if (has) await soon(has.unsubscribe());
      return soon(reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wanted }));
    };

    // ── Whom this browser is for ──
    // Noted where the worker can read it, { for, by, who, chose, given }. It shows a notice only to who is named in `for`, so one that was still on
    // its way to the person before is not read by the next, also when nothing could be turned off. `by` is a sum of the token. `who`
    // turned notices on: the browser's address goes to the server for them and for nobody else, also when the browser would not let go
    // of it when they were turned off. No note is a no to all of it. `chose`: when somebody here last turned them on or off, or signed
    // out. Every tab goes by it, and the server too, as it is sent along: what was decided before that comes too late and changes nothing.
    const by = () => { let n = 0; for (const c of String(kit.token())) n = (n * 31 + c.charCodeAt(0)) | 0; return n; };
    const opened = () => new Promise((done, fail) => {
      const open = window.indexedDB.open('vk-push', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('here');
      open.onsuccess = () => done(open.result);
      open.onerror = () => fail(open.error);
    });
    /** Read the note, and put what `change` makes of it in its place. What it says then. */
    const here = async (change) => {
      const base = await soon(opened());
      try {
        const step = base.transaction('here', change ? 'readwrite' : 'readonly');
        const note = step.objectStore('here');
        const got = note.get('now');
        let is = {};
        got.onsuccess = () => {
          is = got.result || {};
          if (change) note.put(is = { ...(is.given ? { given: is.given } : {}), ...change(is) }, 'now');
        };
        return await soon(new Promise((done, fail) => { step.oncomplete = () => done(is); step.onabort = () => fail(step.error); }));
      } finally { base.close(); }
    };
    const chosen = (is) => is.chose || 0;
    /** The time of a choice made now: after every one before it, also when the clock was put back. */
    const next = (was) => Math.max(Date.now(), chosen(was) + 1, (was.given || 0) + 1);
    /** It is given out in the note itself (`given`), so that two tabs never get the same one. */
    const choice = () => here((was) => ({ ...was, given: next(was) })).then((is) => is.given, () => Date.now());
    /** This module's notices that are on the screen: the worker marks them. The app's own are left alone. */
    const screen = async () => { try { return (await soon((await site()).getNotifications())).filter((n) => n.data && typeof n.data.vkPush === 'string'); } catch { return []; } };
    const sweep = async (names) => { for (const n of await screen()) if (!names.includes(n.data.vkPush)) n.close(); };
    /** From here on nobody's: what is on the screen goes, and what still comes has no words. `keep`: who turned notices on stays noted. `when`: chosen, or next. */
    const nobody = (keep, when) => { sweep([]); return here((was) => ({ for: [], by: by(), who: (keep && was.who) || '', chose: when(was) })); };

    // Whom the server was told about, and for which address. That holds until the page is looked at again: by then the server may have let
    // go of this browser for one that was turned on later. It is there because one sign-in comes as two events.
    let told = '';
    let moves = 0;  // how often somebody else may have come since the page was opened
    /**
     * Notices come here, for `names`: noted in the browser first, so that none can come before the worker knows whose they are. `at`: `moves`
     * when it was asked for. `when`: the choice it comes from. False when that is not the last one any more: then nothing is noted or sent.
     * `pressed`: somebody turned them on just now. Without it the server gives this browser no other one's place, and answers 409.
     */
    const tell = async (sub, names, at, when, pressed) => {
      const { endpoint, keys } = sub.toJSON();
      const token = kit.token();
      const same = () => moves === at && kit.token() === token; // else somebody else by now: the next look sees to it
      const now = `${token} ${names} ${endpoint} ${when}`;
      if (told === now || !same()) return true;
      let mine = false;
      await here((was) => {
        mine = chosen(was) < when || (chosen(was) === when && Boolean(was.who));
        return mine && same() ? { for: names, by: by(), who: names[0], chose: when } : was;
      });
      if (!same()) return true;
      if (!mine) return false;
      sweep(names);
      await ask('POST', 'on', { endpoint, keys, chose: when, look: !pressed });
      if (same()) told = now;
      return true;
    };
    /**
     * Off, what was chosen at `when` or before: noted here, then at the server and in the browser. One of these two is enough for nothing to
     * come, and the note for no words and no turning on by itself. What there is to say about it: '', or 'still' when one may come. Null when
     * somebody chose since, in another tab: then nothing is touched. An error when it is not off.
     */
    const drop = async (sub, when) => {
      told = '';
      let late = false;
      const noted = await here((was) => { late = chosen(was) > when; return late ? was : { for: [], by: by(), who: '', chose: when }; }).then(() => true, () => false);
      if (late) return null;
      sweep([]);
      const its = await made().catch(() => null) || sub; // looked up again: until it was noted, another tab may have made a new one
      if (!its) return '';
      const did = await Promise.allSettled([ask('POST', 'off', { endpoint: its.endpoint, chose: when }), soon(its.unsubscribe()).then((ok) => { if (!ok) throw new Error('kept'); })]);
      const [server, browser] = did.map((d) => d.status === 'fulfilled');
      if (!noted && !browser) throw new Error('kept');
      return server || browser ? '' : 'still';
    };
    /** What drop() left, shown. In a browser that blocks them none can come. */
    const after = (left, other) => (left === null ? see(other) : cannot() ? show(cannot()) : show('off', left));
    const dropped = async (sub, when, other) => after(await drop(sub, when).catch(() => 'failed'), other);

    // One thing at a time, in the order it was asked for: a sign-out during a "turn on" comes after it, and wins.
    let last = Promise.resolve();
    const inLine = (fn) => { last = last.then(fn, fn); return last; };

    /**
     * What is so. They are on for who turned them on: the same person, or the visitor who has signed in since. For anybody else an address
     * that is still there is let go. `other`: this may be somebody else, so when the server cannot say who it is, they go off.
     * `again`: the page is looked at again, so the server is told again.
     */
    const look = (other, again) => inLine(() => { if (again) told = ''; return see(other); });
    const see = async (other) => {
      const at = moves;
      let sub = null;
      let when = 0;
      try {
        const why = cannot();
        if (why && why !== 'blocked') return show(why);
        sub = await made();
        let was = {};
        if (sub || (await screen()).length) {
          was = await here().catch(() => ({}));
          when = was.who ? chosen(was) : was.chose || Date.now(); // nobody noted, or not to be read: off as of now
          if (was.by !== by()) { other = true; await nobody(true, chosen).catch(() => {}); } // before the server is asked: it may not answer
        }
        if (!sub) return show(why || 'off');
        const its = !why && was.who ? await ask('GET', 'key') : null;
        if (its && (its.for.includes(was.who) || its.device === was.who)) {
          sub = await address(its.key);
          return await tell(sub, its.for, at, when) ? show('on') : see(other);
        }
      } catch (err) {
        if (!sub) return show('off');
        // No connection, or a server that is busy or in trouble: they stay on, and the next look tells it again. An address it will not
        // have, a sign-in that ended, turned off since, or no room for this one (409): they do not come here.
        // The switch is off by now (404): nothing comes, so the page says off. The browser keeps its address, for when it is on again.
        if (!other && err.status === 404) return show('off');
        if (!other && ![400, 401, 409].includes(err.status)) return show('on');
      }
      return dropped(sub, when, other);
    };
    const signedOut = (when) => inLine(async () => {
      if (cannot() && state !== 'blocked') return state;
      const sub = await made().catch(() => null);
      return sub ? dropped(sub, await when) : show(cannot() || 'off');
    });

    let turning = null; // a second tap is the same tap
    const turn = (fn) => {
      if (!turning) { turning = fn().finally(() => { turning = null; draw(); }); draw(); }
      return turning;
    };
    const turnOn = () => turn(async () => {
      const at = moves;
      const why = cannot();
      if (why) { show(why); return false; }
      // Asked in the tap itself, before anything else: a browser takes it for unwanted otherwise.
      const answer = await new Promise((done) => {
        const later = Notification.requestPermission(done);
        if (later && later.then) later.then(done, () => done('default'));
      });
      if (answer !== 'granted') { show(cannot() || 'off', answer === 'denied' ? '' : 'refused'); return false; }
      const when = await choice();
      return await inLine(async () => {
        if (moves !== at) return state; // somebody else since the tap: it was not theirs
        let sub = null;
        try {
          const its = await ask('GET', 'key');
          sub = await address(its.key);
          told = '';
          return await tell(sub, its.for, at, when, true) ? show('on') : see();
        } catch {
          const left = sub ? await drop(sub, when).catch(() => '') : '';
          return left === null ? see() : show('off', left || 'notOn');
        }
      }) === 'on';
    });
    const turnOff = () => turn(async () => {
      const when = await choice();
      return await inLine(async () => {
        try { return await after(sw ? await drop(await made(), when) : ''); } catch { return show('on', 'failed'); }
      }) !== 'on';
    });
    const test = async () => {
      try {
        const sub = sw && await look(false, true) === 'on' && await made(); // the server may have let go of it since the last look
        if (!sub) return false;
        await ask('POST', 'test', { endpoint: sub.endpoint });
        return true;
      } catch (err) { kit.say(err.status && !(err.status === 500 && own.failed) ? err.message : word('failed'), true); return false; } // a 500 says no more than `failed` does
    };

    // ── The row ──
    kit.css('vk-push-css', `.vk-push{--vkpu:var(--vk-push-accent,var(--accent,#2563eb));--vkpu-on:var(--vk-push-on-accent,var(--on-accent,#fff));display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.625rem 1rem;min-block-size:3.75rem;color:inherit;font:inherit;text-align:start}
@supports (color:oklch(from red l c h)){.vk-push{--vkpu-on:var(--vk-push-on-accent,var(--on-accent,oklch(from var(--vkpu) clamp(0,(.585 - l)*1000,1) 0 0)))}}
.vk-push>div{flex:1 1 14rem;min-inline-size:0}.vk-push p{margin:0;padding:0;color:inherit;font-size:1rem;line-height:1.45;overflow-wrap:anywhere}.vk-push p.vk-push-title{font-weight:600}.vk-push p.vk-push-line{font-size:.9375rem;min-block-size:1.45em}
.vk-push button.vk-push-turn{flex:none;box-sizing:border-box;inline-size:auto;min-inline-size:6.5rem;min-block-size:2.75rem;margin:0;padding:.5rem 1.125rem;border:1px solid transparent;border-radius:var(--vk-push-radius,.75rem);background:var(--vkpu);color:var(--vkpu-on);font:inherit;font-weight:600;line-height:1.25;cursor:pointer}
.vk-push button.vk-push-turn.vk-push-is{border-color:currentColor;background:transparent;color:inherit}.vk-push button.vk-push-turn:hover{filter:brightness(.94)}.vk-push button.vk-push-turn:focus-visible{outline:3px solid currentColor;outline-offset:2px}.vk-push button.vk-push-turn[aria-disabled=true]{opacity:.6;cursor:progress}.vk-push button.vk-push-turn[hidden]{display:none}`);
    const rows = new Set();
    let count = 0;
    const fill = (spot) => {
      if ([...rows].some((r) => r.spot === spot && spot.contains(r.box))) return;
      const row = { spot, box: kit.el('div', 'vk-push'), title: kit.el('p', 'vk-push-title'), line: kit.el('p', 'vk-push-line'), turn: kit.el('button', 'vk-push-turn') };
      const text = kit.el('div');
      count += 1;
      row.title.id = `vk-push-title-${count}`;
      row.line.id = `vk-push-line-${count}`;
      row.turn.id = `vk-push-turn-${count}`;
      row.turn.type = 'button';
      row.turn.setAttribute('aria-labelledby', `${row.turn.id} ${row.title.id}`);
      row.turn.setAttribute('aria-describedby', row.line.id);
      row.line.setAttribute('role', 'status');
      row.turn.addEventListener('click', () => { (state === 'on' ? turnOff() : turnOn()).catch(() => show(state, 'failed')); });
      text.append(row.title, row.line);
      row.box.append(text, row.turn);
      rows.add(row);
      spot.replaceChildren(row.box);
      drawRow(row);
    };
    const set = (node, text) => { if (node.textContent !== text) node.textContent = text; };
    const drawRow = (row) => {
      const on = state === 'on';
      set(row.title, word('title'));
      set(row.line, line());
      set(row.turn, word(on ? 'off' : 'on'));
      row.turn.hidden = !!state && state !== 'on' && state !== 'off';
      row.turn.classList.toggle('vk-push-is', on);
      if (turning || !state) row.turn.setAttribute('aria-disabled', 'true'); else row.turn.removeAttribute('aria-disabled');
    };
    const draw = () => { for (const row of rows) { if (row.spot.isConnected) drawRow(row); else rows.delete(row); } };
    const MARK = '[data-vk="push"]';
    const mount = (root) => {
      const el = root || document;
      if (el.matches && el.matches(MARK)) fill(el);
      for (const spot of el.querySelectorAll(MARK)) fill(spot);
    };

    window.vkPush = {
      get state() { return state; },
      get say() { return line(); },
      turnOn, turnOff, test, mount,
      get words() { return own; },
      set words(w) { own = w || {}; draw(); },
    };

    let whose = null;
    kit.ready(() => {
      mount();
      whose = kit.token();
      look();
      new MutationObserver((changes) => { if (changes.some((c) => [...c.addedNodes].some((n) => n.nodeType === 1 && (n.matches(MARK) || n.querySelector(MARK))))) mount(); }).observe(document.body, { childList: true, subtree: true });
    });
    for (const name of ['vk-reset', 'vk-session', 'vk-sign-in']) document.addEventListener(name, (event) => {
      const before = whose;
      whose = kit.token();
      const out = name === 'vk-reset' && !(event.detail && event.detail.visitor);
      if (out || before !== whose) { told = ''; moves += 1; }
      const when = out || (before && before !== whose) ? nobody(Boolean(whose), next).then(chosen, () => Date.now()) : null; // at once: what waits in line may take long, or fail
      if ((out || before) && !whose) return signedOut(when);
      return look(out || Boolean(before && before !== whose));
    });
    // The rows at once; `vk-push` after every other listener, so an app that gives its own words anew has done so by then.
    document.addEventListener('vk-language', () => { draw(); setTimeout(() => show(state, trouble)); });
    // Back from the browser's settings, from another tab, or on the line again.
    document.addEventListener('visibilitychange', () => { if (!document.hidden && !turning) look(false, true); });
    window.addEventListener('online', () => { if (!turning) look(false, true); });
    kit.done();
  } catch (err) {
    console.error('[vk-features] push:', err);
  }
})();
