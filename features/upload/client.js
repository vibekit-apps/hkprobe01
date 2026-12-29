// upload, the page side: people add photos, videos, sound and PDFs from a phone or a computer.
// (Server side, the limits and what is saved: features/upload/server.js.)
//
// In the page, with no code at all:
//
//   <div data-vk="upload"></div>    an Add button, a progress bar and a grid of the person's files
//                                   (optional: data-accept="image/*"  data-label="Add a photo")
//
// From the app's own code, to put a file on a post, a listing or a profile:
//
//   const [file] = await vkUpload.pick({ accept: 'image/*' });    call it from a tap; [] when the person backs out
//   const saved = await vkUpload.upload(file, { onProgress });    -> { id, url, type, size, name, at, mine }
//   // save saved.url on your own record: <img src>, <video src controls> and <a href> open it for everyone
//
//   vkUpload.pick({ accept, many })   the phone offers its camera or its library; Promise of an array of Files
//   vkUpload.upload(file, options)    onProgress(0 to 1) as it goes; original: true sends a photo unshrunk; signal stops it
//   vkUpload.list()                   Promise of this person's files, newest first (every file for the owner)
//   vkUpload.remove(idOrUrl, headers) delete one: the person who added it, or the owner. headers: more that
//                                     the app's own server asks for with it
//   vkUpload.field(options)           photos and PDFs for a form of the app's own, or for a record it has (below)
//   vkUpload.headers()                what a request that names this device's files is sent with
//   vkUpload.mount(el)                fill el, and every data-vk="upload" inside it
//   document.addEventListener('vk-upload', (e) => e.detail.files)   after each change
//
// A photo goes through the starter's shrinkPhoto (public/shrink-photo.js) first: a big one is made smaller (a
// camera original is 3 to 12 MB), and where it was taken is left out. A failed call
// rejects with an Error whose message is fit to show. Files belong to the signed-in
// account, else to this device, and a file is sent only while the person who chose it
// is still the one here.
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

    const t = kit.words('upload');
    const MB = 1024 * 1024;
    const MAX_BYTES = 45 * MB; // the server's limit for one file, checked here before a long send
    const TOO_LARGE = () => t('Too large: the limit is {n} MB. Try a shorter video or a smaller file.', { n: MAX_BYTES / MB });
    const ACCEPT = 'image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif,.heic,.heif,video/mp4,video/quicktime,video/x-m4v,audio/mpeg,audio/mp4,audio/x-m4a,audio/aac,audio/wav,audio/ogg,audio/webm,application/pdf';
    // Some browsers leave a file's type empty or use a name of their own: the ending says what it is then.
    // (HEIC and HEIF are an iPhone's own photo kinds: the server keeps neither, so they are redrawn as JPEGs below.)
    const TYPES = new Map(Object.entries({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', heif: 'image/heif', mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/x-m4v', mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', weba: 'audio/webm', pdf: 'application/pdf' }));
    // A field below takes photos and PDFs of this size: the server's limit for what a shopper adds.
    const FIELD_LIMIT = { most: 10 * MB, large: () => t('Too large: the limit is {n} MB. Try a smaller file.', { n: FIELD_LIMIT.most / MB }) };
    const SHRINKS = ['image/jpeg', 'image/png', 'image/webp'];
    const CSS = '.vk-upload{display:grid;gap:.75rem}.vk-upload>button.vk-upload-add{inline-size:100%;min-block-size:3rem;margin:0}.vk-upload-busy{display:grid;gap:.375rem}.vk-upload-busy progress{margin:0}.vk-upload-busy small,.vk-upload-empty{margin:0;color:var(--mute,#6b7280);font-size:var(--text-sm,.875rem)}.vk-upload-error{margin:0;color:var(--danger,#c62828);font-size:var(--text-sm,.875rem);font-weight:600;white-space:pre-line;overflow-wrap:anywhere}.vk-upload-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.375rem}@media (min-width:576px){.vk-upload-grid{grid-template-columns:repeat(auto-fill,minmax(8.5rem,1fr));gap:.625rem}}button.vk-upload-tile.vk-upload-tile{all:unset;box-sizing:border-box;position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.25rem;aspect-ratio:1;min-inline-size:0;padding:.5rem;overflow:hidden;border:1px solid var(--border,#e5e7eb);border-radius:var(--radius,.75rem);background:var(--card,#f4f4f5);color:var(--fg,#111);text-align:center;cursor:pointer;-webkit-tap-highlight-color:transparent}button.vk-upload-tile.vk-upload-tile:focus-visible{outline:2px solid var(--accent,#4f46e5);outline-offset:2px}.vk-upload-tile img,.vk-upload-tile video{position:absolute;inset:0;inline-size:100%;block-size:100%;object-fit:cover;pointer-events:none}.vk-upload-tile b{font-size:1.5rem;line-height:1}.vk-upload-tile video+b{position:relative;display:grid;place-items:center;inline-size:2.5rem;block-size:2.5rem;border-radius:50%;background:rgba(0,0,0,.55);color:#fff;font-size:1rem}.vk-upload-tile small{max-inline-size:100%;max-block-size:2.6em;overflow:hidden;color:var(--mute,#6b7280);font-size:var(--text-xs,.75rem);line-height:1.3;overflow-wrap:anywhere}dialog.vk-upload-view>article{inline-size:100%;max-inline-size:40rem}button.vk-upload-x.vk-upload-x{all:unset;box-sizing:border-box;float:inline-end;flex:none;display:grid;place-items:center;inline-size:2.75rem;block-size:2.75rem;margin-block:-.625rem;margin-inline:.5rem -.625rem;border-radius:50%;color:inherit;font-size:1.125rem;line-height:1;cursor:pointer;-webkit-tap-highlight-color:transparent}button.vk-upload-x.vk-upload-x:focus-visible{outline:2px solid var(--accent,#4f46e5);outline-offset:-2px}dialog.vk-upload-view header p{margin:0;overflow-wrap:anywhere}dialog.vk-upload-view img,dialog.vk-upload-view video{display:block;max-inline-size:100%;max-block-size:65vh;margin-inline:auto;border-radius:var(--radius,.75rem)}dialog.vk-upload-view audio{display:block;inline-size:100%}.vk-upload-acts{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:.5rem;margin-block-start:1rem}.vk-upload-acts>*{inline-size:auto;min-block-size:2.75rem;margin:0}';

    // ---- the page's language ----
    // It can change while all this is on the page: each line is put by a function, which is run again then.
    const say = (node, act) => { node.vkSay = () => act(node); node.vkSay(); return node; };
    const put = (node, text) => say(node, () => { node.textContent = text(); });
    const aloud = (node, text) => say(node, () => node.setAttribute('aria-label', text()));
    /** An error whose message is in the page's language now, and can be said again in the next one. */
    const wrong = (text, more) => Object.assign(new Error(text()), { text }, more);
    /** Why something failed, as put() takes it. A line of the server's is in the language it was asked in, so another one gets a line of ours. */
    const reason = (err) => {
      const asked = kit.lang();
      return () => (err.text ? err.text() : err.message && kit.lang() === asked ? err.message : t('Something went wrong. Try again.'));
    };
    const fields = new Set(); // what field() gave out, held weakly: it can be off the page when the language changes, and back later
    document.addEventListener('vk-language', () => {
      const roots = [dialog, ...spots.keys(), ...[...fields].map((held) => held.deref())];
      for (const root of roots) if (root) for (const node of [root, ...root.querySelectorAll('*')]) if (node.vkSay) node.vkSay();
    });

    const DEVICE = 'vk-device';
    const DEVICE_KEY = /^[A-Za-z0-9_-]{16,64}$/;
    const newKey = () => {
      const bytes = new Uint8Array(16);
      if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
      else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
      return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    };
    /** This device's random key: whose a file is while nobody is signed in. */
    const device = () => {
      try {
        let key = localStorage.getItem(DEVICE) || '';
        if (!DEVICE_KEY.test(key)) {
          key = window.vkDevice || newKey(); // the one this page made while storage was closed or full, so nothing it kept is lost
          localStorage.setItem(DEVICE, key);
        }
        return window.vkDevice = key;
      } catch {
        return window.vkDevice || (window.vkDevice = newKey()); // storage is closed (private mode) or full: the key lasts for this visit, one key for every switch on the page
      }
    };
    const call = (method, path, more) => kit.send(method, path, undefined, { ...more, 'X-VK-Device': device() });
    // Who is here: the session's token, or '' for this device.
    const who = () => kit.token() || '';

    // ---- the person's files ----
    let files = [];       // newest first: what the server last said, with this page's own adds and deletes
    let shown = who();    // whose files they are
    let read = false;     // their list has been read once: only then is "nothing yet" known
    let reads = 0;        // counts the reads, in the order they were made
    let applied = 0;      // the read whose answer `files` shows
    let edits = 0;        // counts the adds, the deletes and the changes of person
    let isOwner = false;
    const spots = new Map(); // each widget in the page -> { draw, fail }

    const keep = (next) => {
      files = next;
      for (const [spot, widget] of spots) {
        if (spot.isConnected) widget.draw(); else spots.delete(spot);
      }
      document.dispatchEvent(new CustomEvent('vk-upload', { detail: { files: [...files] } }));
    };
    const edit = (next) => {
      edits++;
      keep(next);
    };
    const list = async () => {
      const as = who();
      if (as !== shown) {
        // Someone else is here now: the last person's files go at once, before the answer.
        shown = as;
        read = false;
        edit([]);
      }
      const n = ++reads;
      const at = edits;
      // An app with accounts keeps files for signed-in people and the owner: nobody
      // else has any, so nothing is asked (and the server's 401 reads as none).
      const none = !!window.vkSignIn && !as && !(await kit.owner());
      const data = none ? null : await call('GET', '/api/upload/list').catch((err) => {
        if (err.status !== 401) throw err;
        return null;
      });
      // Someone else is here now, or a file came or went while this was read: read again.
      if (as !== who() || at !== edits) return list();
      const got = Array.isArray(data && data.files) ? data.files : [];
      if (n > applied) {
        applied = n;
        read = true;
        keep(got);
      }
      return got;
    };
    const remove = async (idOrUrl, headers) => {
      const as = who();
      const id = String((idOrUrl && idOrUrl.id) || idOrUrl).split('id=').pop();
      await call('DELETE', `/api/upload/file?id=${encodeURIComponent(id)}`, headers);
      if (as === who()) edit(files.filter((f) => f.id !== id));
    };

    // ---- choosing ----
    /** Open the phone's or the computer's own chooser. Call it from a tap: a browser opens it for nothing else. */
    const pick = (options) => new Promise((resolve) => {
      const opt = options || {};
      const input = kit.el('input');
      input.type = 'file';
      input.accept = opt.accept || ACCEPT;
      input.multiple = !!opt.many;
      input.hidden = true;
      const end = (picked) => {
        input.remove();
        resolve(picked);
      };
      input.addEventListener('change', () => end(Array.from(input.files || [])));
      input.addEventListener('cancel', () => end([]));
      document.body.appendChild(input); // some phones open only an input that is in the page
      input.click();
    });

    // ---- sending ----
    const typeOf = (file) => TYPES.get(String(file.name || '').split('.').pop().toLowerCase()) || file.type || '';
    const notReady = () => t('This photo could not be made ready. Try again.');
    /** The starter's shrink-photo.js, for a page that does not load it itself. Without it no photo is sent: it could still say where it was taken. */
    let coming = null;
    const helper = () => coming || (coming = new Promise((resolve, reject) => {
      const script = kit.el('script');
      script.src = '/shrink-photo.js';
      script.onload = script.onerror = () => {
        coming = null;
        script.remove();
        if (typeof window.shrinkPhoto === 'function') resolve(); else reject(wrong(notReady));
      };
      document.head.appendChild(script);
    }));
    /** What to send: a photo as the page's shrinkPhoto gives it back (smaller, without its place), or the file as it is. */
    const prepare = async (file, original) => {
      const type = typeOf(file);
      const known = SHRINKS.includes(type);
      // A photo of a kind the server does not keep (a HEIC from the Files app) is redrawn too: it comes back a JPEG.
      const redraw = known ? !original : /^image\/(?!gif)/.test(type);
      if (!redraw) return { blob: file, type };
      if (typeof window.shrinkPhoto !== 'function') await helper();
      // shrinkPhoto goes by the file's type (a PNG keeps its clear parts), so it gets the type worked out here. What it cannot
      // read is not sent as it is: it could still say where it was taken.
      const typed = file.type === type ? file : new File([file], file.name || '', { type, lastModified: file.lastModified });
      let small;
      try {
        small = await window.shrinkPhoto(typed);
      } catch (err) {
        // It says why in English only: a page in another language gets the line there is in its own.
        throw wrong(() => (window.vkWords && !/^en\b/.test(kit.lang()) ? notReady() : err.message));
      }
      return { blob: small.blob, type: small.type || type };
    };
    /** One POST of the bytes as `as` (the session's token, or '' for this device), with progress. Resolves { status, data }. */
    const post = (blob, type, name, as, onProgress, signal) => new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/upload/file');
      if (type) xhr.setRequestHeader('Content-Type', type);
      xhr.setRequestHeader('X-VK-Device', device());
      const asked = kit.lang();
      xhr.setRequestHeader('X-Vk-Lang', asked); // the server answers in it
      if (name) xhr.setRequestHeader('X-VK-Name', encodeURIComponent(name));
      if (as) xhr.setRequestHeader('Authorization', `Bearer ${as}`);
      xhr.upload.addEventListener('progress', (event) => {
        if (event.lengthComputable && event.total) onProgress(event.loaded / event.total);
      });
      xhr.addEventListener('load', () => {
        let data = null;
        try { data = JSON.parse(xhr.responseText); } catch { /* not JSON: the status says enough */ }
        // The page can speak another language by now, and then the server's words are not said.
        resolve({ status: xhr.status, data, why: data && kit.lang() === asked ? data.error : '' });
      });
      const lost = () => reject(wrong(() => t('No connection. Check it and try again.')));
      xhr.addEventListener('error', lost);
      xhr.addEventListener('abort', lost);
      if (signal) signal.addEventListener('abort', () => xhr.abort());
      xhr.send(blob);
    });
    /** Send one file as `as`, the person who chose it. Resolves to what the server saved. */
    const sendAs = async (as, file, options, { most, large } = { most: MAX_BYTES, large: TOO_LARGE }) => {
      const opt = options || {};
      if (!(file instanceof Blob)) throw new TypeError('vkUpload.upload needs a File, e.g. the first one vkUpload.pick() gives'); // words: no, for who writes the code
      const progress = (part) => { try { if (typeof opt.onProgress === 'function') opt.onProgress(part); } catch { /* the app's own code */ } };
      const { blob, type } = await prepare(file, opt.original);
      if (blob.size > most) throw wrong(large);
      progress(0);
      const started = Date.now();
      for (;;) {
        // Making a photo smaller and waiting for the app to wake both take a while. If
        // someone else is here by now, the file is not sent: it would be saved as theirs.
        if (as !== who()) throw wrong(() => t('You signed in or out before the file was sent. Add it again.'), { status: 401 });
        if (opt.signal && opt.signal.aborted) throw wrong(() => t('Stopped.'));
        const { status, data, why } = await post(blob, type, file.name || '', as, progress, opt.signal);
        // The app is waking up: the platform says so, and the send is tried again for up to a minute.
        if (status === 503 && data && data.placeholder === 'waking' && Date.now() - started < 60000) {
          await new Promise((r) => setTimeout(r, (Number(data.retryAfter) || 5) * 1000));
          continue;
        }
        if (status >= 200 && status < 300 && data && data.url) {
          progress(1);
          if (as === who()) edit([data, ...files.filter((f) => f.id !== data.id)]);
          return data;
        }
        if (why) throw Object.assign(new Error(why), { status });
        // The app's own 413 can also mean that it has no more room, and its words are not said now: only one that
        // came without any, from whatever stands before the app, is surely about this file.
        throw wrong(status === 413 && !(data && data.error) ? large : () => t('Something went wrong. Try again.'), { status });
      }
    };
    /** Send one file. Resolves to what the server saved: { id, url, type, size, name, at, mine }. */
    const upload = (file, options) => sendAs(who(), file, options);

    // ---- the widget ----
    const kind = (file) => String(file.type).split('/')[0];
    const label = (file) => file.name || { image: t('Photo'), video: t('Video'), audio: t('Sound'), application: 'PDF' }[kind(file)] || t('File');
    /** A file's label in `node`: its own name stays as typed, and reads from its own side. */
    const called = (node, file) => {
      node.dir = 'auto';
      return put(node, () => label(file));
    };
    const media = (tag, file) => {
      const node = kit.el(tag);
      node.src = file.url;
      return node;
    };

    let dialog = null;
    const close = () => {
      if (!dialog) return;
      const gone = dialog;
      dialog = null;
      try { if (gone.open && typeof gone.close === 'function') gone.close(); } catch { /* already closed */ }
      gone.remove(); // a video or a sound stops with it
    };
    /** One file, large: a photo, a player, or a button that opens a PDF. */
    const view = (file) => {
      close();
      const made = kit.el('dialog', 'vk-upload-view');
      aloud(made, () => label(file));
      made.addEventListener('close', () => { if (dialog === made) close(); });           // Esc
      made.addEventListener('click', (event) => { if (event.target === made) close(); }); // a tap outside it
      const article = kit.el('article');
      const head = kit.el('header');
      const x = kit.el('button', 'vk-upload-x', '✕');
      x.type = 'button';
      aloud(x, () => t('Close'));
      x.addEventListener('click', close);
      const title = kit.el('p');
      title.append(called(kit.el('strong'), file));
      head.append(x, title);
      article.append(head);

      const acts = kit.el('div', 'vk-upload-acts');
      if (kind(file) === 'image') {
        const img = media('img', file);
        say(img, () => { img.alt = label(file); });
        article.append(img);
      } else if (kind(file) === 'video' || kind(file) === 'audio') {
        const player = media(kind(file), file);
        player.controls = true;
        player.setAttribute('playsinline', '');
        article.append(player);
      } else {
        const link = put(kit.el('a'), () => t('Open'));
        link.href = file.url;
        link.target = '_blank';
        link.rel = 'noopener';
        link.setAttribute('role', 'button');
        acts.append(link);
      }
      if (file.mine || isOwner) {
        const status = kit.el('p', 'vk-upload-error');
        status.setAttribute('role', 'alert');
        status.hidden = true;
        let sure = false;
        const del = put(kit.el('button', 'secondary outline'), () => t(sure ? 'Tap again to delete' : 'Delete'));
        del.type = 'button';
        del.addEventListener('click', async () => {
          if (!sure) {
            sure = true;
            del.vkSay();
            return;
          }
          del.setAttribute('aria-busy', 'true');
          del.disabled = true;
          try {
            await remove(file.id);
            if (dialog === made) close();
          } catch (err) {
            put(status, reason(err));
            status.hidden = false;
            del.removeAttribute('aria-busy');
            del.disabled = false;
          }
        });
        acts.prepend(del);
        article.append(status);
      }
      if (acts.childNodes.length) article.append(acts);
      made.append(article);
      dialog = made;
      document.body.append(made);
      if (typeof made.showModal === 'function') made.showModal(); else made.setAttribute('open', '');
    };

    const tile = (file) => {
      const button = kit.el('button', 'vk-upload-tile');
      button.type = 'button';
      aloud(button, () => label(file));
      if (kind(file) === 'image') {
        const img = media('img', file);
        img.alt = '';
        img.loading = 'lazy';
        button.append(img);
      } else if (kind(file) === 'video') {
        const video = kit.el('video');
        video.muted = true;
        video.preload = 'metadata';
        video.setAttribute('playsinline', '');
        video.src = `${file.url}#t=0.1`; // a phone draws the first frame only when asked for a moment of it
        button.append(video, kit.el('b', '', '▶'));
      } else {
        button.append(kit.el('b', '', kind(file) === 'audio' ? '♪' : 'PDF'), called(kit.el('small'), file));
      }
      button.addEventListener('click', () => view(file));
      return button;
    };

    const build = (spot) => {
      kit.css('vk-upload-css', CSS);
      spot.classList.add('vk-upload');
      const add = put(kit.el('button', 'vk-upload-add'), () => spot.dataset.label || t('Add photos or files'));
      add.type = 'button';
      const busy = kit.el('div', 'vk-upload-busy');
      busy.hidden = true;
      const bar = kit.el('progress');
      bar.max = 1;
      bar.value = 0;
      const count = kit.el('small');
      count.setAttribute('role', 'status');
      busy.append(bar, count);
      const error = kit.el('p', 'vk-upload-error');
      error.setAttribute('role', 'alert');
      error.hidden = true;
      const grid = kit.el('div', 'vk-upload-grid');
      const empty = put(kit.el('p', 'vk-upload-empty'), () => t('Nothing added yet.'));
      spot.replaceChildren(add, busy, error, grid, empty);

      /** What went wrong, a line each: [{ why, name }], `why` as reason() gives it, `name` the file's own when it says which. */
      const fail = (problems) => {
        say(error, () => error.replaceChildren(...problems.flatMap(({ why, name }, i) => [i ? '\n' : '',
          name ? kit.fill(kit.el('span'), t('{name}: {why}'), { name: kit.el('bdi', '', name), why: why() }) : why()])));
        error.hidden = !problems.length;
      };
      const draw = () => {
        grid.replaceChildren(...files.map(tile));
        grid.hidden = !files.length;
        empty.hidden = !read || files.length > 0;
      };
      add.addEventListener('click', async () => {
        // An app with accounts takes files from signed-in people: the sign-in window opens, not a refusal.
        if (window.vkSignIn && !kit.token() && !isOwner) {
          window.vkSignIn.open();
          return;
        }
        const as = who(); // who chose the files: each one is sent as them, or not at all
        const picked = await pick({ accept: spot.dataset.accept, many: true });
        if (!picked.length) return;
        fail([]);
        add.disabled = true;
        busy.hidden = false;
        const problems = [];
        for (let i = 0; i < picked.length; i++) {
          put(count, () => (picked.length > 1 ? t('Adding {n} of {total}', { n: i + 1, total: picked.length.toLocaleString(kit.lang()) }) : t('Adding')));
          bar.value = i / picked.length;
          try {
            await sendAs(as, picked[i], { onProgress: (part) => { bar.value = (i + part) / picked.length; } });
          } catch (err) {
            problems.push({ why: reason(err), name: picked.length > 1 && picked[i].name });
            if ([401, 413, 429].includes(err.status)) break; // signed out, full, or asked to pause: the rest would be refused the same way
          }
        }
        busy.hidden = true;
        add.disabled = false;
        fail(problems);
      });
      draw();
      spots.set(spot, { draw, fail });
    };
    const refresh = () => {
      list().catch((err) => {
        for (const widget of spots.values()) widget.fail([{ why: reason(err) }]);
      });
    };
    const mount = (root) => {
      const el = root || document;
      const found = [...el.querySelectorAll('[data-vk="upload"]')];
      if (el.matches && el.matches('[data-vk="upload"]')) found.unshift(el);
      const fresh = found.filter((spot) => !spots.has(spot));
      if (!fresh.length) return;
      fresh.forEach(build);
      // The owner may delete any file: asked once, and only in a page that shows the widget.
      kit.owner().then((yes) => { isOwner = yes; });
      refresh();
    };

    // ---- a field for the app's own form ----
    const FIELD_CSS = '.vk-files{display:grid;gap:.5rem;text-align:start}.vk-files.vk-files ul{display:grid;gap:.5rem;margin:0;padding:0;border:0;list-style:none}.vk-files.vk-files li{display:grid;grid-template-columns:3rem minmax(0,1fr) auto;align-items:center;gap:0 .75rem;margin:0;padding:0;border:0;font-weight:400}.vk-files.vk-files [hidden]{display:none!important}.vk-files-pic{position:relative;display:grid;place-items:center;inline-size:3rem;block-size:3rem;overflow:hidden;box-sizing:border-box;border:1px solid var(--border,#e5e7eb);border-radius:calc(var(--radius,.75rem)*.6);color:var(--mute,#6b7280);font-size:var(--text-xs,.75rem);font-weight:700;text-decoration:none}.vk-files-pic img{position:absolute;inset:0;inline-size:100%;block-size:100%;object-fit:cover}a.vk-files-pic:focus-visible{outline:2px solid var(--accent,#4f46e5);outline-offset:2px}.vk-files-text{display:grid;gap:.125rem;min-inline-size:0;font-size:var(--text-sm,.875rem);line-height:1.35}.vk-files-name{overflow:hidden;text-align:match-parent;white-space:nowrap;text-overflow:ellipsis}.vk-files small{margin:0;color:var(--mute,#6b7280);font-size:var(--text-xs,.75rem);font-weight:400}.vk-files small.is-bad,.vk-files-error{color:var(--danger,#c62828);font-weight:600}.vk-files-error{margin:0;font-size:var(--text-sm,.875rem)}.vk-files progress{inline-size:100%;block-size:.375rem;margin:.125rem 0;accent-color:var(--accent,#4f46e5)}.vk-files.vk-files button{all:unset;box-sizing:border-box;cursor:pointer;-webkit-tap-highlight-color:transparent}.vk-files.vk-files button:focus-visible{outline:2px solid var(--accent,#4f46e5);outline-offset:2px}.vk-files.vk-files button.vk-files-add{display:flex;align-items:center;justify-content:center;min-block-size:2.75rem;padding:.5rem .75rem;border:1px dashed var(--mute,#6b7280);border-radius:calc(var(--radius,.75rem)*.6);color:var(--fg,#111);font-size:var(--text-sm,.875rem);font-weight:650;text-align:center}.vk-files.vk-files button.vk-files-add:disabled{opacity:.5;cursor:default}.vk-files.vk-files button.vk-files-x{display:grid;place-items:center;inline-size:2.75rem;block-size:2.75rem;margin-inline-end:-.625rem;border-radius:50%;color:var(--mute,#6b7280);font-size:1rem;line-height:1}.vk-files.vk-files button.vk-files-again{justify-self:start;padding-block:.375rem;color:var(--fg,#111);font-weight:650;text-decoration:underline;text-underline-offset:.15em}.vk-files-news{position:absolute;inline-size:1px;block-size:1px;margin:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}';
    const headers = () => ({ 'X-VK-Device': device() });
    const picture = (file, src) => {
      const pic = kit.el(file.url ? 'a' : 'span', 'vk-files-pic');
      pic.append(put(kit.el('span'), () => (kind(file) === 'image' ? t('Photo') : 'PDF')));
      if (file.url) {
        pic.href = file.url;
        pic.target = '_blank';
        pic.rel = 'noopener';
        aloud(pic, () => t('Open {name}', { name: label(file) }));
      } else pic.setAttribute('aria-hidden', 'true');
      if (kind(file) !== 'image' || !src) return pic;
      const img = kit.el('img');
      img.alt = '';
      img.src = src;
      img.onerror = () => img.remove(); // a photo this browser cannot draw (a HEIC): the word stays
      pic.append(img);
      return pic;
    };
    /**
     * Photos and PDFs (10 MB each) to go with something: a button, and each file with its picture, how far it is and a way to take it
     * off. They go up one after another, and one that fails says why and can be tried again.
     *   label, hint   the button's words, and the line under it
     *   most          how many in all (5). 0 only shows `files`
     *   files         those already on the record, { type, name, url }: shown with no way to take them off. One with no url
     *                 was deleted, and leaves its place free
     *   to            the record's own address: each file is sent to it as { files: [id] }, and it answers with all of the
     *                 record's { files }. Without it the form's own request takes ids(), with headers()
     *   keep          a name to remember them under in this tab (sessionStorage), so a reload of the page has them again.
     *                 clear() forgets them; an app whose form ends on another page removes that name there
     *   onChange()    after each change
     * Returns { el, ids(), busy(), lost(ids), show(files), clear() }: busy() while one is on its way or being looked up again; lost(ids) when the
     * server no longer has some (they can be added again); show(files) for the record's newest; clear() forgets what was added.
     */
    const field = (options) => {
      const opt = { hint: '', most: 5, files: [], ...options };
      kit.css('vk-files-css', FIELD_CSS);
      const el = kit.el('div', 'vk-files');
      el.setAttribute('role', 'group');
      aloud(el, () => t('Photos and files'));
      if (window.WeakRef) fields.add(new WeakRef(el));
      for (const held of fields) if (!held.deref()) fields.delete(held);
      const rows = kit.el('ul');
      const add = put(kit.el('button', 'vk-files-add'), () => opt.label || t('Add a photo or file'));
      add.type = 'button';
      const hint = kit.el('small');
      const error = kit.el('p', 'vk-files-error');
      error.setAttribute('role', 'alert');
      const news = kit.el('p', 'vk-files-news');
      news.setAttribute('role', 'status');
      say(news, () => { news.textContent = ''; }); // heard already: not once more in another language
      el.append(rows, add, hint, error, news);

      let had = [];
      let items = []; // added here: { file, name, state: 'going' | 'here' | 'bad', saved, why, part, cut, li }
      let line = Promise.resolve(); // one goes up at a time
      let before = []; // the ids this tab remembers from before the page was loaded, until the server has said what they are
      let looking = null; // that question, while it is on its way
      try { before = (opt.keep && JSON.parse(sessionStorage.getItem(opt.keep))) || []; } catch { /* no storage: only this page remembers */ }
      const ids = () => items.filter((i) => i.state === 'here').map((i) => i.saved.id);
      const busy = () => !!looking || items.some((i) => i.state === 'going');
      const left = () => opt.most - had.filter((file) => file.url).length - items.length;
      const changed = () => {
        const full = left() < 1;
        rows.hidden = !had.length && !items.length;
        add.hidden = !opt.most;
        add.disabled = full || !!looking;
        put(hint, () => (!opt.most ? '' : full ? t('That is all {n}.', { n: opt.most }) : opt.hint));
        hint.hidden = !hint.textContent;
        error.hidden = !error.textContent;
        if (opt.keep) {
          const now = [...before, ...ids()];
          try { if (now.length) sessionStorage.setItem(opt.keep, JSON.stringify(now)); else sessionStorage.removeItem(opt.keep); } catch { /* as above */ }
        }
        try { if (opt.onChange) opt.onChange(); } catch (err) { console.error(err); /* the app's own code */ }
      };
      const show = (files) => {
        had = files || [];
        rows.querySelectorAll('.is-on').forEach((li) => li.remove());
        rows.prepend(...had.map((file) => {
          const li = kit.el('li', 'is-on');
          const text = kit.el('div', 'vk-files-text');
          text.append(called(kit.el('span', 'vk-files-name'), file));
          li.append(picture(file, file.url), text);
          return li;
        }));
        changed();
      };
      /** Take one off the page. The keyboard goes to the next thing it can use. */
      const drop = (item) => {
        const at = items.indexOf(item);
        if (at < 0) return;
        const here = item.li.contains(document.activeElement);
        items.splice(at, 1);
        item.cut.abort();
        if (item.src) URL.revokeObjectURL(item.src);
        item.li.remove();
        changed();
        const next = items[at] || items[at - 1];
        if (here) (next ? next.li.querySelector('.vk-files-x') : add).focus();
      };
      const draw = (item) => {
        const { state, bar, note, again } = item;
        bar.hidden = state !== 'going';
        bar.value = item.part;
        put(note, () => (state === 'bad' ? item.why() : state === 'here' ? t('Added')
          : item.part ? t('Adding, {part}', { part: (Math.round(item.part * 100) / 100).toLocaleString(kit.lang(), { style: 'percent' }) }) : t('Adding')));
        note.classList.toggle('is-bad', state === 'bad');
        again.hidden = state !== 'bad' || !item.file; // one from before a reload is chosen again instead
      };
      const send = (item) => {
        Object.assign(item, { state: 'going', part: 0 });
        draw(item);
        line = line.then(async () => {
          if (!items.includes(item)) return;
          try {
            item.saved = item.saved || await sendAs(item.as, item.file, { signal: item.cut.signal, onProgress: (part) => { item.part = part; draw(item); } }, FIELD_LIMIT);
            if (!items.includes(item)) return void remove(item.saved.id).catch(() => { /* it stays on the server, on nothing */ });
            const now = opt.to && await kit.send('POST', opt.to, { files: [item.saved.id] }, headers());
            item.state = 'here';
            news.textContent = t('{name} added.', { name: label(item.of) });
            if (now) {
              drop(item);
              show(now.files);
            }
          } catch (err) {
            if (!items.includes(item)) return;
            Object.assign(item, { state: 'bad', why: reason(err) });
            news.textContent = t('{name}: {why}', { name: label(item.of), why: item.why() });
          }
          draw(item);
          changed();
        });
      };
      /** One more row: a file just chosen, which goes up, or one that is there already (`saved`). */
      const take = (file, as, saved) => {
        const of = saved || { name: file.name, type: typeOf(file) };
        const item = { file, as, of, saved, state: 'here', part: 0, cut: new AbortController(), li: kit.el('li') };
        try { if (file && kind(of) === 'image') item.src = URL.createObjectURL(file); } catch { /* no picture of it, its name is there */ }
        const text = kit.el('div', 'vk-files-text');
        item.bar = kit.el('progress');
        item.bar.max = 1;
        aloud(item.bar, () => t('Adding {name}', { name: label(of) }));
        item.note = kit.el('small');
        item.again = say(kit.el('button', 'vk-files-again'), (node) => {
          node.textContent = t('Try again');
          node.setAttribute('aria-label', t('Try again: {name}', { name: label(of) }));
        });
        item.again.type = 'button';
        item.again.addEventListener('click', () => {
          x.focus(); // this button goes
          send(item);
          changed();
        });
        text.append(called(kit.el('span', 'vk-files-name'), of), item.bar, item.note, item.again);
        const x = kit.el('button', 'vk-files-x', '✕');
        x.type = 'button';
        aloud(x, () => t('Remove {name}', { name: label(of) }));
        x.addEventListener('click', () => {
          put(error, () => ''); // what was left out of the last pick: there is room again
          drop(item);
          if (item.saved) remove(item.saved.id).catch(() => { /* on an order already, or no connection: it is off this page */ });
          news.textContent = t('{name} removed.', { name: label(of) });
        });
        item.li.append(picture(of, saved ? saved.url : item.src), text, x);
        items.push(item);
        rows.append(item.li);
        if (saved) draw(item); else send(item);
      };
      /** The ones from before the page was loaded: what the server still has of them, and only this person's. */
      const look = () => {
        const asked = looking = {};
        call('GET', `/api/upload/list?ids=${before.join()}`).then(({ files: all }) => {
          if (asked !== looking) return; // cleared meanwhile
          const here = before.map((id) => all.find((file) => file.id === id)).filter(Boolean);
          if (here.length < before.length) put(error, () => t('A file you added is not here any more. Add it again if you need it.'));
          before = [];
          here.forEach((file) => take(null, '', file));
        }).catch(() => {
          if (asked === looking) put(error, () => t('The files you added before could not be read. Reload the page to get them back, or go on without them.'));
        }).then(() => {
          if (asked !== looking) return;
          looking = null;
          changed();
        });
      };
      add.addEventListener('click', async () => {
        const as = who();
        const picked = await pick({ accept: 'image/*,application/pdf', many: true });
        if (!picked.length) return;
        const good = picked.filter((file) => /^image\/|^application\/pdf$/.test(typeOf(file)));
        const room = left();
        put(error, () => [good.length < picked.length && t('Only photos and PDFs can be added.'),
          good.length > room && t({ one: 'Up to {n} file. The rest were left out.', other: 'Up to {n} files. The rest were left out.' }, { n: opt.most })].filter(Boolean).join(' '));
        good.slice(0, room).forEach((file) => take(file, as));
        changed();
      });
      if (before.length) look();
      show(opt.files);
      return {
        el,
        ids,
        busy,
        show: (files) => { if (!busy()) show(files); }, // what is on its way is not in these yet
        lost(ids) {
          for (const item of items) {
            if (!item.saved || !ids.includes(item.saved.id)) continue;
            Object.assign(item, { state: 'bad', saved: null, why: () => t('This file is not here any more.') });
            draw(item);
          }
          changed();
        },
        clear() {
          before = [];
          looking = null;
          [...items].forEach(drop);
          put(error, () => '');
          news.textContent = '';
          changed();
        },
      };
    };

    window.vkUpload = { pick, upload, list, remove, field, headers, mount };

    // A sign-in or sign-out changes whose files these are. ('vk-reset' is the mobile
    // starter's "the session just ended".) Nothing is asked in a page with no widget.
    for (const name of ['vk-session', 'vk-sign-in', 'vk-reset']) {
      document.addEventListener(name, () => {
        if (spots.size) refresh();
        else if (who() !== shown) {
          shown = who();
          read = false;
          edit([]);
        }
      });
    }
    kit.ready(() => { mount(document); });
    kit.done();
  } catch (err) {
    console.error('[vk-features] upload:', err);
  }
})();
