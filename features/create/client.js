// create: people make pictures, clips and music inside the app. (Server side and the
// limits: server.js here. This comment is the whole manual.)
//
// 1. Say what can be made, in features/create/kinds.js:
//
//   create.kind('cover', {
//     kind: 'image',              // 'image', 'video' (a clip) or 'music'
//     label: 'Book cover',        // what people read, in the app's language
//     fields: [                   // what people fill in. Optional: required, long, placeholder, max (200)
//       { name: 'title', label: 'Title', max: 60, required: true },
//       { name: 'mood', label: 'Mood', options: ['Calm', 'Bold'] },
//     ],
//     prompt: (f) => `A ${f.mood} book cover for "${f.title}", flat colors, no small text.`,
//     shape: 'tall',              // 'square', 'wide' or 'tall' (picture or clip)
//   });
//
//   Also: seconds: 5 (a clip. A video model without it makes its longest that is shorter, or
//   its shortest); picked: true (a clip whose seconds or shape the person picked: then never a
//   longer one or another shape, they are asked to pick again); photo: 'optional' or 'required' (a picture made from a
//   person's photo); picture: (fields) => a PNG, JPEG or WebP, as a Buffer or data URL
//   (a picture made from one this server draws itself: no upload is taken);
//   free: true (one field, and what is typed there is the whole prompt);
//   check: async () => {} (looked at right before a new one is made, once the limits let it
//   through. An Error it throws with a status, 400 or 503, is the answer: nothing is made);
//   stale: 'Pick again.' (the answer to a pick that is not in "options" any more: that list
//   may be changed in place while the app runs, and the form then shows the new one);
//   signIn: true or false (without it: only signed-in people where the app has accounts,
//   else everyone). Every make is paid with the app owner's credits, so there are caps a day,
//   changed with create.caps('video', { person: 1, app: 3, owner: 5 }). A kind that a switch of
//   yours turns off: create.off('cover', 'image') in its place, with the "kind" it had: other
//   types of file are then never held up. What was made of it stays saved, unseen.
//
// 2. Put it on a page. This draws the fields, "Make it", the wait, the result with Keep,
//    Try again and Save to device, and everything this person made, with Delete:
//
//   <div data-vk="create" data-kind="cover" data-fields='{"title":"Dune"}'></div>    (data-fields: filled in already)
//
//   One person makes one thing at a time, and only they see it. After "Keep" it stays;
//   otherwise it goes in a week. To show it to others, save its address with the app's
//   own data when it is kept (Delete takes the file away everywhere):
//
//   document.addEventListener('vk-create', (e) => {        // action: 'made', 'keep' or 'remove'
//     if (e.detail.action === 'keep') saveCover(e.detail.item.url);
//   });
//
// 3. Or from the app's own code, for a button or a screen of its own:
//
//   try {
//     const item = await vkCreate.make('badge', { habit: 'Reading' });   // waits until it is ready
//     img.src = item.url;                                                // { id, kind, type, fields, url, kept, at }
//     await vkCreate.keep(item.id);
//   } catch (err) { say(err.message); }                                  // plain words; err.why: 'refused', 'credits', 'mine', ...
//
//   'refused': the words or the photo did not pass the safety check. Nothing was paid or counted,
//   and the same again is refused again: ask for other words, or another photo if there was one.
//
//   The same call again after an error is the same press until its end was seen, also after a
//   reload: nothing is paid twice. (To go on after the page was closed too, save err.request
//   and give it back as { request }.)
//
//   vkCreate.make(kind, fields, { photo: file })   vkCreate.list(kind)   vkCreate.keep(id)   vkCreate.remove(id)
//   vkCreate.mount(el)             draw the spots inside an element added later
//   vkCreate.refresh(el)           shown again after a while: what the forms inside it offer and how
//                                  many are left, as it is now. What was typed or picked stays
//   vkCreate.words = { make: 'Los' }     other words for any of WORDS below (set on 'vk-features-ready')
//
// Colors: --vk-create-accent and --vk-create-on-accent, else the page's --accent and --on-accent.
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
      make: 'Make it', making: 'Making it', so_far: '{time} so far', left: 'Left today: {n}', title: 'What you made',
      wait_image: 'This can take up to two minutes. You can close this page: it will be here when you come back.',
      wait_music: 'This can take up to two minutes. You can close this page: it will be here when you come back.',
      wait_video: 'A clip can take several minutes. You can close this page: it will be here when you come back.',
      ready: 'It is ready.', keep: 'Keep', kept: 'Kept', week: 'Not kept: goes away after a week', again: 'Try again', save: 'Save to device',
      remove: 'Delete', really: 'Yes, delete', cancel: 'Cancel', removed: 'Deleted', saved: 'Your browser is saving it now.',
      tap_again: 'It is ready to save. Tap "Save to device" once more.', in_frame: 'This window may not be able to save files. Open it in its own tab and save it there:', open: 'Open',
      photo: 'Choose a photo', other_photo: 'Choose another photo', drop_photo: 'Remove the photo', your_photo: 'Your photo', need_photo: 'Choose a photo first.',
      bad_photo: 'That photo could not be opened. Try another one.', fill: 'Fill in: {field}', gone: 'This file could not be opened.',
      sign_in: 'Sign in to make something here.', sign_in_now: 'Sign in', forgets: 'This window cannot remember you, so save anything you want to have later.',
      offline: 'No connection. Check it and try again: nothing is made twice.', tries: 'Too many tries. Wait a minute and try again.',
      why_refused: 'That was refused for safety. Try other words, or another photo if you used one.',
      why_credits: 'This app is out of credits, so nothing can be made right now.',
      why_busy: 'Too much is being made at once. Try again in a minute.',
      why_limit: 'This app has reached its limit for today. Try again tomorrow.',
      why_mine: 'You have made all you can today. Come back tomorrow.',
      why_all: 'Everyone together has made all this app can today. Come back tomorrow.',
      why_running: 'Your last one is still being made. Wait for it first.',
      why_full: 'You have as many as you can have. Delete one to make another.',
      why_room: 'This app has no room for more right now.',
      why_slow: 'It took too long, so it was stopped. Try again.',
      why_lost: 'It was cut off before it was ready. Try again.',
      why_setup: 'Making things is not set up in this app yet.',
      why_length: 'A clip of that length or shape is not possible any more, so nothing was made. Pick again.',
      why_failed: 'It did not work. Try again.',
      why_gone: 'That one was deleted. Try again to make a new one.',
      why_switched: 'Someone else is signed in now, so this is not shown.',
    };
    let own = {};
    const t = (key, values = {}) => String(own[key] || WORDS[key] || WORDS.why_failed).replace(/\{(\w+)\}/g, (all, name) => (name in values ? values[name] : all));
    const lang = () => document.documentElement.lang || undefined;
    const howLong = (s) => [[Math.floor(s / 60), 'minute'], [s % 60, 'second']].filter(([n, u]) => n || (u === 'second' && s < 60))
      .map(([n, unit]) => new Intl.NumberFormat(lang(), { style: 'unit', unit, unitDisplay: 'long' }).format(n)).join(' ');

    // This device's random key: whose things these are while nobody is signed in.
    const DEVICE_KEY = /^[A-Za-z0-9_-]{16,64}$/;
    const newKey = () => Array.from(window.crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    let forgets = false;
    const device = () => {
      try {
        let key = localStorage.getItem('vk-device') || '';
        if (!DEVICE_KEY.test(key)) localStorage.setItem('vk-device', key = window.vkDevice || newKey());
        forgets = false;
        return window.vkDevice = key;
      } catch {
        forgets = true; // storage is closed or full: this window forgets, and says so
        return window.vkDevice || (window.vkDevice = newKey()); // one key for every switch on the page
      }
    };
    /** Whose page is it from here on? The function this gives back throws once someone else is signed in: what was begun before is not theirs to see. */
    const stays = () => {
      const was = kit.token();
      return () => { if (kit.token() !== was) throw Object.assign(new Error(t('why_switched')), { status: 409, why: 'switched' }); };
    };
    const call = async (method, path, body) => {
      const still = stays();
      try { return await kit.send(method, `/api/create/${path}`, body, { 'X-VK-Device': device() }); } finally { still(); }
    };
    /** What this person has here. The answer also says who that is (`me`): the same for them after signing out and in again. */
    let known = {};
    const session = () => `${kit.token()}|${device()}`;
    const mine = async (kind) => {
      const of = session();
      const data = await call('GET', `mine${kind ? `?kind=${encodeURIComponent(kind)}` : ''}`);
      known = { of, me: data.me };
      return data;
    };
    /**
     * The request of one press. The same words and photo of the same person are the same press until its
     * end was seen, also after a reload or after someone else was signed in, so nothing is paid twice.
     * Kept in this tab as [hash, request], the newest last: never what was typed.
     */
    let presses = [];
    const pressesNow = () => {
      try { const kept = JSON.parse(window.sessionStorage.getItem('vk-create-presses')); if (Array.isArray(kept)) presses = kept; } catch { /* storage is blocked: known until a reload */ }
      return presses;
    };
    const keepPresses = (list) => {
      presses = list.slice(-20);
      try { window.sessionStorage.setItem('vk-create-presses', JSON.stringify(presses)); } catch { /* as above */ }
    };
    /** 64 bits of a text (cyrb53): enough to tell the presses of one tab apart. */
    const hash = (text) => {
      let a = 0xdeadbeef;
      let b = 0x41c6ce57;
      for (let i = 0; i < text.length; i += 1) {
        a = Math.imul(a ^ text.charCodeAt(i), 2654435761);
        b = Math.imul(b ^ text.charCodeAt(i), 1597334677);
      }
      a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
      b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
      return `${(b >>> 0).toString(36)}.${(a >>> 0).toString(36)}`;
    };
    const pressed = async (kind, fields, photo) => {
      const me = known.of === session() ? known.me : (await mine()).me;
      const what = hash(JSON.stringify([me, kind, fields, photo || null]));
      const same = pressesNow().find((p) => p[0] === what);
      if (same) return same[1];
      const request = newKey();
      keepPresses([...presses, [what, request]]);
      return request;
    };
    const tell = (action, item) => document.dispatchEvent(new CustomEvent('vk-create', { detail: { action, item } }));
    const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
    const says = (err) => (err.why ? t(`why_${err.why}`) : !err.status ? t('offline') : err.status === 401 ? t('sign_in') : err.status === 429 ? t('tries') : err.message);

    /** Look until it has ended: { item, left }. A lost connection only means looking again. */
    const ended = async (item, still = () => true) => {
      const same = stays();
      let now = { item };
      while (now.item.state === 'making' && still()) {
        await sleep(item.type === 'video' ? 6000 : 1500);
        same();
        try { now = await call('GET', `job?id=${item.id}`); } catch (err) { if (err.why || err.status === 404 || err.status === 400) throw err; }
      }
      if (now.item.state !== 'making') keepPresses(pressesNow().filter((p) => p[1] !== item.id));
      if (now.item.state === 'failed' && item.state === 'making') forget(item); // said once, then gone
      if (now.item.state === 'done') tell('made', now.item);
      return now;
    };
    const forget = (item) => { call('POST', 'remove', { id: item.id }).catch(() => {}); };

    /** A photo leaves the device only like this: redrawn as a JPEG, at most 1024 pixels long, with nothing else in it. */
    const shrink = async (file) => {
      const url = URL.createObjectURL(file);
      try {
        const img = new Image();
        img.src = url;
        await img.decode();
        const scale = Math.min(1, 1024 / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = kit.el('canvas');
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const pen = canvas.getContext('2d');
        pen.fillStyle = '#fff';
        pen.fillRect(0, 0, canvas.width, canvas.height);
        pen.drawImage(img, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/jpeg', 0.8);
      } catch {
        throw Object.assign(new Error(t('bad_photo')), { status: 400 });
      } finally {
        URL.revokeObjectURL(url);
      }
    };

    const CSS = '.vk-create{display:grid;gap:1.5rem;margin-block:1rem;font:inherit;color:inherit;--vkc:var(--vk-create-accent,var(--accent,#2563eb));--vkc-on:var(--vk-create-on-accent,var(--on-accent,#fff));--vkc-line:color-mix(in srgb,currentColor 45%,transparent);--vkc-soft:color-mix(in srgb,currentColor 9%,transparent)}.vk-create [hidden]{display:none!important}.vk-create .vkc-form{display:grid;gap:1rem;inline-size:100%;max-inline-size:34rem;margin:0}.vk-create .vkc-field{display:grid;gap:.375rem;margin:0;font-weight:600}.vk-create p,.vk-create h3{margin:0;font-size:1em}.vk-create h3{font-weight:700}.vk-create .vkc-small{font-size:.875em;color:color-mix(in srgb,currentColor 78%,transparent)}'
      + '.vk-create .vkc-field :is(input,textarea,select){box-sizing:border-box;inline-size:100%;min-block-size:2.75rem;margin:0;padding:.625rem .75rem;border:1px solid var(--vkc-line);border-radius:.75rem;background:var(--vkc-soft);color:inherit;font:inherit;font-weight:400;font-size:max(1rem,16px)}.vk-create .vkc-field select{appearance:none;padding-inline-end:2.5rem;background-image:linear-gradient(45deg,transparent 50%,currentColor 50%),linear-gradient(-45deg,transparent 50%,currentColor 50%);background-size:.4rem .4rem;background-repeat:no-repeat;background-position:right 1.3rem center,right .95rem center}.vk-create .vkc-field select:dir(rtl){background-position:left .95rem center,left 1.3rem center}.vk-create .vkc-field option{color:#111;background:#fff}.vk-create .vkc-field textarea{min-block-size:6rem;resize:vertical}'
      + '.vk-create .vkc-btn{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;inline-size:auto;min-inline-size:2.75rem;min-block-size:2.75rem;margin:0;padding:.375rem 1rem;border:1px solid var(--vkc-line);border-radius:999px;background:transparent;color:inherit;font:inherit;font-weight:600;line-height:1.2;text-align:center;text-decoration:none;cursor:pointer;touch-action:manipulation}.vk-create .vkc-btn.vkc-main{border-color:var(--vkc);background:var(--vkc);color:var(--vkc-on)}.vk-create .vkc-btn[aria-disabled=true]{opacity:.55;cursor:default}.vk-create .vkc-btn.vkc-danger{border-color:var(--danger,#c62828);background:var(--danger,#c62828);color:#fff}.vk-create .vkc-btn:focus-visible,.vk-create .vkc-field :focus-visible,.vk-create .vkc-pick:focus-within{outline:3px solid var(--vkc);outline-offset:2px}'
      + '.vk-create .vkc-row{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem}.vk-create .vkc-pick input{position:absolute;inline-size:1px;block-size:1px;opacity:0}.vk-create .vkc-pick{position:relative}.vk-create .vkc-row img{inline-size:4rem;block-size:4rem;border-radius:.75rem;object-fit:cover}.vk-create .vkc-now{display:grid;gap:.375rem}.vk-create .vkc-now.vkc-on{padding:1rem;border-radius:1rem;background:var(--vkc-soft)}.vk-create .vkc-dot{inline-size:.625rem;block-size:.625rem;border-radius:50%;background:var(--vkc);animation:vkc 1.2s ease-in-out infinite alternate}@keyframes vkc{to{opacity:.25}}@media (prefers-reduced-motion:reduce){.vk-create .vkc-dot{animation:none}}'
      + '.vk-create ul{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,15rem),1fr));align-items:start;gap:1rem;margin:.75rem 0 0;padding:0;list-style:none}.vk-create li{display:grid;gap:.625rem;margin:0;padding:.75rem;border:1px solid color-mix(in srgb,currentColor 18%,transparent);border-radius:1rem;overflow-wrap:anywhere}.vk-create li.vkc-new{border:2px solid var(--vkc)}.vk-create li :is(img,video){display:block;inline-size:100%;block-size:auto;max-block-size:26rem;border-radius:.5rem;object-fit:contain;background:var(--vkc-soft)}.vk-create li audio{inline-size:100%}';

    let count = 0;
    const button = (text, cls, press) => {
      const b = kit.el('button', `vkc-btn ${cls}`, text);
      b.type = 'button';
      if (press) b.addEventListener('click', press);
      return b;
    };
    const EXT = /\.(\w+)$/;

    /** One spot on the page: its form, what is being made, and what this person made. */
    const build = (el) => {
      const kindName = el.dataset.kind || '';
      const s = { kindName, placed: false, turn: 0, busy: false, who: null, people: 0, photo: null, items: [], old: () => {} };
      const box = kit.el('div', 'vk-create');
      s.box = box;
      const form = kit.el('form', 'vkc-form');
      const now = kit.el('div', 'vkc-now');
      const line = kit.el('p');
      const clock = kit.el('p', 'vkc-small');
      const wait = kit.el('div', 'vkc-row');
      const wall = kit.el('section');
      const list = kit.el('ul');
      form.noValidate = true;
      line.setAttribute('role', 'status');
      let inputs = [];
      let go = null;
      let left = null;
      let ticking = 0;
      let asked = 0;   // how often the form was brought up to date: only the last answer counts
      let numbers = 0; // how many numbers of what is left came: one that came after the question is newer than its answer

      /** The line under the form: what is happening, or what went wrong. `item` when it is being made. */
      const status = (text, item) => {
        clearInterval(ticking);
        now.classList.toggle('vkc-on', Boolean(text));
        line.textContent = text;
        wait.hidden = !item;
        if (!item) return;
        const from = Date.now() - item.seconds * 1000;
        const tick = () => { clock.textContent = t('so_far', { time: howLong(Math.max(0, Math.round((Date.now() - from) / 1000))) }); };
        tick();
        ticking = setInterval(tick, 1000);
      };
      // Not "disabled": that would drop the keyboard's place on the page.
      const busy = (on) => { s.busy = on; if (go) { go.setAttribute('aria-disabled', on); go.textContent = t(on ? 'making' : 'make'); } };
      const leftNow = (n) => { if (Number.isInteger(n)) { s.left = n; numbers += 1; } if (left && Number.isInteger(s.left)) left.textContent = t('left', { n: new Intl.NumberFormat(lang()).format(s.left) }); };
      const typed = () => Object.fromEntries(inputs.map((i) => [i.name, i.value]));
      const type = (fields) => inputs.forEach((i) => { if (typeof (fields || {})[i.name] === 'string') i.value = fields[i.name]; });

      /** Save to the device: the share sheet on a phone, else a download. Where neither can work, it says so. */
      const save = async (item, note, held) => {
        const name = `${item.kind}-${item.id.slice(0, 6)}.${EXT.exec(item.url)[1]}`;
        let framed = true;
        try { framed = window.top !== window; } catch { /* another site's frame */ }
        // The tap before this one waited too long for the file or for the server's yes, so the phone would not share. The yes still counts
        // for a minute, for one tap: it shares at once, with nothing to wait for.
        const straight = held.yes > Date.now() - 60000;
        held.yes = 0;
        try {
          if (straight) return await navigator.share({ files: [held.file] });
          if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches && navigator.canShare) {
            // Asked for as a player does, from the first byte on, so `offline` keeps no copy: it would outlive a kind that is switched off.
            // With the file here already, only its first byte: the server says whether it may still be given out.
            const got = await fetch(item.url, { headers: { Range: held.file ? 'bytes=0-0' : 'bytes=0-' } });
            if (got.status === 404) { held.file = null; note.textContent = t('gone'); return undefined; }
            if (!got.ok) throw new Error('no file');
            if (!held.file) { const blob = await got.blob(); held.file = new File([blob], name, { type: blob.type }); }
            if (!note.isConnected) return undefined; // someone else is here now
            if (navigator.canShare({ files: [held.file] })) return await navigator.share({ files: [held.file] });
          }
        } catch (err) {
          if (err.name === 'AbortError') return undefined; // they closed the sheet
          if (err.name === 'NotAllowedError' && !framed && held.file && !straight) { held.yes = Date.now(); note.textContent = t('tap_again'); return undefined; } // the tap was too long ago
        }
        const link = kit.el('a', 'vkc-btn', t('open'));
        link.href = item.url;
        if (framed) {
          link.target = '_blank';
          link.rel = 'noopener';
          note.replaceChildren(kit.el('span', '', t('in_frame')), ' ', link);
          return undefined;
        }
        link.download = name;
        document.body.appendChild(link).click();
        link.remove();
        note.textContent = t('saved');
        return undefined;
      };

      const card = (item, fresh) => {
        const li = kit.el('li', fresh ? 'vkc-new' : '');
        const about = Object.values(item.fields).find(Boolean) || '';
        const media = kit.el({ image: 'img', video: 'video', music: 'audio' }[item.type]);
        const said = kit.el('p', '', about);
        const note = kit.el('p', 'vkc-small', item.kept ? '' : t('week'));
        const row = kit.el('div', 'vkc-row');
        const held = {};
        li.tabIndex = -1;
        li.dataset.id = item.id;
        said.dir = 'auto';
        said.hidden = !about;
        note.setAttribute('role', 'status');
        if (item.type === 'image') { media.alt = about; media.loading = 'lazy'; } else { media.controls = true; media.preload = 'metadata'; media.setAttribute('aria-label', about); }
        if (item.type === 'video') media.playsInline = true;
        media.addEventListener('error', () => { note.textContent = t('gone'); });
        media.src = item.url;
        const keep = button('', '', async () => {
          if (item.kept) return;
          try { Object.assign(item, (await call('POST', 'keep', { id: item.id })).item); } catch (err) { note.textContent = says(err); return; }
          note.textContent = '';
          looks();
          tell('keep', item);
        });
        const looks = () => { keep.textContent = t(item.kept ? 'kept' : 'keep'); keep.classList.toggle('vkc-main', !item.kept); keep.setAttribute('aria-disabled', item.kept); };
        const again = button(t('again'), '', () => { type(item.fields); if (now.scrollIntoView) now.scrollIntoView({ block: 'nearest' }); submit(); });
        again.hidden = !fresh;
        const really = async () => {
          try { await call('POST', 'remove', { id: item.id }); } catch (err) { note.textContent = says(err); return; }
          s.items = s.items.filter((x) => x !== item);
          li.remove();
          wall.hidden = !s.items.length;
          status(t('removed'));
          (go || box).focus();
          tell('remove', item);
        };
        const usual = () => row.replaceChildren(keep, button(t('save'), '', () => save(item, note, held)), again, button(t('remove'), '', () => {
          row.replaceChildren(button(t('really'), 'vkc-danger', really), button(t('cancel'), '', () => { usual(); row.lastChild.focus(); }));
          row.lastChild.focus();
        }));
        looks();
        usual();
        li.append(media, said, row, note);
        if (fresh) { s.old(); s.old = () => { li.className = ''; again.hidden = true; }; }
        return li;
      };
      const walls = () => {
        list.replaceChildren(...s.items.map((item) => card(item)));
        wall.replaceChildren(kit.el('h3', '', t('title')), list);
        wall.hidden = !s.items.length;
      };
      /** Go to the new one only when they are still here: not while they type, or are elsewhere on the page. */
      const show = (li) => {
        const at = document.activeElement;
        const { top } = now.getBoundingClientRect();
        if (top >= 0 && top <= window.innerHeight && (!at || at === document.body || (box.contains(at) && at.matches('button')))) li.focus();
      };

      /**
       * The form as the server says it is now: the number left, and in each list what can be picked. Only what changed is touched, in its
       * place: a pick that is still there stays, and so do the words, also half typed or while something is being made.
       */
      const renew = async (here) => {
        if (!s.kind) return; // not drawn yet: the answer on its way is as new
        const turn = asked += 1;
        const had = numbers;
        try {
          const { kind, left: rest } = await mine(kindName);
          if (turn !== asked || !here()) return;
          if (had === numbers) leftNow(rest);
          for (const f of kind.fields) {
            const input = f.options && inputs.find((i) => i.name === f.name && i.localName === 'select');
            if (!input || [...input.options].map((o) => o.value).join('\n') === f.options.join('\n')) continue;
            const was = input.value;
            input.replaceChildren(...f.options.map((o) => kit.el('option', '', o)));
            if (f.options.includes(was)) input.value = was;
          }
          s.kind = kind;
        } catch { /* the lists stay as they were: a pick that is gone is refused before anything is paid */ }
      };

      /** From here on `item` is being made, or has already ended. What was typed is never touched. */
      const watch = async (item, turn) => {
        const here = () => turn === s.turn && el.isConnected;
        if (item.state === 'making') { busy(true); status(t(`wait_${item.type}`), item); }
        try {
          const { item: end, left: rest } = await ended(item, here);
          if (!here()) return;
          leftNow(rest);
          status(end.state === 'done' ? t('ready') : t(`why_${end.why}`));
          if (end.why === 'length') await renew(here);
          if (end.state === 'done') {
            const li = card(end, true);
            for (const old of [...list.children]) if (old.dataset.id === end.id) old.remove(); // it was in the list already
            s.items = [end, ...s.items.filter((x) => x.id !== end.id)];
            list.prepend(li);
            wall.hidden = false;
            show(li);
          }
        } catch (err) { if (here()) status(says(err)); }
        if (here()) busy(false);
      };

      const submit = async () => {
        if (!go || s.busy) return;
        const empty = inputs.find((i) => i.required && !i.value.trim());
        if (empty) { status(t('fill', { field: empty.dataset.label })); empty.focus(); return; }
        if (s.kind.photo === 'required' && !s.photo) { status(t('need_photo')); return; }
        const turn = s.turn;
        const fields = typed();
        const photo = s.photo || undefined;
        const still = stays();
        busy(true);
        status(t('making'));
        try {
          const request = await pressed(kindName, fields, photo);
          still();
          const answer = await call('POST', 'make', { kind: kindName, fields, photo, request });
          if (turn !== s.turn) return;
          leftNow(answer.left);
          await watch(answer.item, turn);
        } catch (err) {
          if (turn !== s.turn) return;
          status(says(err));
          // What was picked may not be offered any more: they pick again from what is.
          if (err.status === 400 && s.kind.fields.some((f) => f.options)) await renew(() => turn === s.turn && el.isConnected);
          if (turn === s.turn) busy(false);
        }
      };
      form.addEventListener('submit', (event) => { event.preventDefault(); submit(); });

      const photoRow = () => {
        const row = kit.el('div', 'vkc-row');
        const show = () => {
          const pick = kit.el('label', 'vkc-btn vkc-pick', t(s.photo ? 'other_photo' : 'photo'));
          const input = kit.el('input');
          input.type = 'file';
          input.accept = 'image/*';
          input.addEventListener('change', async () => {
            if (!input.files[0]) return;
            const { people } = s;
            const was = kit.token();
            let { photo } = s;
            let said = '';
            try { photo = await shrink(input.files[0]); } catch (err) { said = err.message; }
            if (people !== s.people || kit.token() !== was) return; // someone else is here now, or they signed in
            s.photo = photo;
            status(said);
            if (!row.isConnected) { draw(); return; }
            show();
            row.querySelector('input').focus();
          });
          pick.append(input);
          row.replaceChildren(pick);
          if (!s.photo) return;
          const img = kit.el('img');
          img.src = s.photo;
          img.alt = t('your_photo');
          row.prepend(img);
          row.append(button(t('drop_photo'), '', () => { s.photo = null; show(); row.querySelector('input').focus(); }));
        };
        show();
        return row;
      };

      const draw = () => {
        let was = inputs.length ? typed() : {};
        if (!inputs.length && el.dataset.fields) try { was = JSON.parse(el.dataset.fields); } catch { console.error('[vk-features] create: data-fields is not JSON'); }
        inputs = [];
        const rows = s.kind.fields.map((f) => {
          const label = kit.el('label', 'vkc-field', f.label);
          const input = kit.el(f.options ? 'select' : f.long ? 'textarea' : 'input');
          for (const o of f.options || []) input.append(kit.el('option', '', o));
          input.id = `vk-create-${count += 1}`;
          input.name = f.name;
          input.dataset.label = f.label;
          input.required = f.required;
          if (!f.options) { input.maxLength = f.max; input.placeholder = f.placeholder || ''; input.autocomplete = 'off'; input.dir = 'auto'; }
          label.htmlFor = input.id;
          label.append(input);
          inputs.push(input);
          return label;
        });
        type(was);
        go = button(t('make'), 'vkc-main');
        go.type = 'submit';
        left = kit.el('p', 'vkc-small');
        const foot = kit.el('div', 'vkc-row');
        foot.append(go, left);
        if (s.signIn) {
          go = null;
          const open = window.vkSignIn && window.vkSignIn.open;
          foot.replaceChildren(kit.el('p', '', t('sign_in')), ...(open ? [button(t('sign_in_now'), 'vkc-main', () => open())] : []));
        }
        form.replaceChildren(...rows, ...(s.kind.photo && !s.signIn ? [photoRow()] : []), foot, ...(forgets && !kit.token() ? [kit.el('p', 'vkc-small', t('forgets'))] : []));
        form.setAttribute('aria-label', s.kind.label);
        wait.replaceChildren(kit.el('span', 'vkc-dot'), clock);
        walls();
        leftNow();
        busy(s.busy);
      };

      /** Into the page, in place of what was there. Not before the kind is known: a spot that cannot work is left as it is. */
      const place = () => { if (!box.isConnected) { kit.css('vk-create-css', CSS); el.replaceChildren(box); s.placed = true; } };
      /** The app gave the spot to another kind before this one was drawn: that kind gets it. */
      const moved = () => {
        if (s.placed || (el.dataset.kind || '') === kindName) return false;
        mount(el);
        return true;
      };
      /** Everything of the person who is here. `reset`: a session ended. */
      s.load = async (reset) => {
        if (s.none) return;
        const turn = s.turn += 1;
        const was = s.who;
        s.who = kit.token();
        // Someone else: what the last person made goes at once, the photo they chose (or are still opening) and
        // what they typed too. A visitor who signs in keeps their words, and nothing more.
        if (reset || s.who !== was) { s.people += 1; s.items = []; s.photo = null; walls(); s.draw(); }
        if (reset || (was && s.who !== was)) { inputs = []; form.replaceChildren(); }
        s.busy = false;
        status('');
        now.replaceChildren(line, wait);
        try {
          const data = await mine(kindName);
          if (turn !== s.turn || moved()) return;
          Object.assign(s, { kind: data.kind, left: data.left, signIn: data.signIn, items: data.items.filter((i) => i.state === 'done') });
          draw();
          place();
          const open = data.items.find((i) => i.state === 'making') || data.items.find((i) => i.state === 'failed');
          if (!open) return;
          if (!inputs.some((i) => i.value && i.localName !== 'select')) type(open.fields);
          if (open.state === 'failed') forget(open);
          await watch(open, turn);
        } catch (err) {
          if (turn !== s.turn || moved()) return;
          if (err.status === 404) {
            s.none = true;
            console.error(`[vk-features] create: features/create/kinds.js has no kind "${kindName}"`);
            return;
          }
          place();
          status(says(err));
          now.append(button(t('again'), '', () => s.load()));
        }
      };
      s.draw = () => { if (s.kind) draw(); };
      s.renew = () => { const turn = s.turn; return renew(() => turn === s.turn && el.isConnected); };
      box.tabIndex = -1;
      wall.hidden = true;
      box.append(form, now, wall);
      s.load();
      return s;
    };

    const spots = new Map();
    const built = new WeakMap(); // spot -> its switch: one that left the page and returns keeps the words and the photo
    let resets = 0;              // sessions ended so far: one that ended while a spot was away still clears it
    const mount = (root) => {
      const el = root || document;
      const all = [...el.querySelectorAll('[data-vk="create"]')];
      if (el.matches && el.matches('[data-vk="create"]')) all.push(el);
      for (const [spot, s] of spots) if (!spot.isConnected) { s.resets = resets; spots.delete(spot); }
      for (const spot of all) {
        const had = spots.get(spot);
        if (had && spot.contains(had.box)) continue;
        // The app cleared the spot: ours goes back, with the words and whatever is being made. Another kind starts afresh.
        if (had && had.kindName === (spot.dataset.kind || '')) { if (had.placed) spot.replaceChildren(had.box); continue; }
        const old = built.get(spot);
        if (old && spot.contains(old.box)) {
          spots.set(spot, old);
          old.load(old.resets !== resets);
          continue;
        }
        if (old) old.turn += 1; // its form is gone, and an answer still on its way draws nothing
        const s = build(spot);
        built.set(spot, s);
        spots.set(spot, s);
      }
    };
    const list = async (kind) => (await mine(kind)).items.filter((i) => i.state === 'done');
    const plain = (work) => work.catch((err) => { throw Object.assign(new Error(says(err)), { status: err.status, why: err.why }); });
    const make = async (kind, fields, o = {}) => {
      const still = stays();
      let { request } = o;
      try {
        return await plain((async () => {
          const photo = o.photo ? await shrink(o.photo) : undefined;
          still();
          request = request || await pressed(kind, fields, photo);
          still();
          const { item } = await ended((await call('POST', 'make', { kind, fields, photo, request })).item);
          if (item.state !== 'done') throw Object.assign(new Error(), { status: 200, why: item.why });
          return item;
        })());
      } catch (err) { throw Object.assign(err, { request }); }
    };

    const refresh = async (el) => { await Promise.all([...spots].filter(([spot]) => (el || document).contains(spot)).map(([, s]) => s.renew())); };

    window.vkCreate = {
      mount, make, refresh,
      list: (kind) => plain(list(kind)),
      keep: (id) => plain(call('POST', 'keep', { id }).then((d) => { tell('keep', d.item); return d.item; })),
      remove: (id) => plain(call('POST', 'remove', { id }).then(() => { tell('remove', { id }); })),
      get words() { return own; },
      set words(w) { own = w || {}; for (const s of spots.values()) s.draw(); },
    };
    // Someone signed in or out: these are another person's things now.
    for (const name of ['vk-session', 'vk-sign-in', 'vk-reset']) document.addEventListener(name, (event) => {
      // A visitor signing in ends nobody's session: what they typed stays.
      const reset = name === 'vk-reset' && !(event.detail && event.detail.visitor);
      if (reset) resets += 1;
      for (const s of spots.values()) s.load(reset);
    });
    kit.ready(() => {
      mount(document);
      // A spot the app draws later is filled too.
      new MutationObserver(() => mount(document)).observe(document.body, { childList: true, subtree: true });
    });
    kit.done();
  } catch (err) {
    console.error('[vk-features] create:', err);
  }
})();
