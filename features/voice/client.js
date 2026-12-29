// voice: speak instead of typing, and hear text read aloud. (Server side and the limits
// a day: server.js here. This comment is the whole manual.)
//
// 1. SPEAK. An empty spot becomes a round microphone button. Press, speak, press again:
//    the words are added at the end of the field it names. They are never sent by
//    themselves: people read them, then press the app's own Save or Send. Two minutes at most.
//    They go into the very field that was there at the press, for the person who was signed in
//    then. Field gone or drawn anew meanwhile: a short message says the words. Another person: dropped.
//    The app puts another record into the same field, or hides it: call vkVoice.cancel(field)
//    first. Nothing is written down, sent or added after it, and what was on its way is stopped.
//    A Send that should take the words along, from a box that is empty until they are there:
//    vkVoice.speaking(field) is 'listening' or 'writing' meanwhile ('' when not), the field gets a
//    'vk-speaking' event each time that changes, and await vkVoice.finish(field) ends the listening:
//    true once all the words are in the field, heard by the browser itself. False when they come from
//    a recording, or some may be missing: what there is stands in the field and the page says to read
//    it, so send nothing by itself. The chat of features/ai does so for its own box.
//
//   <textarea id="note"></textarea> <span data-vk="talk" data-for="note"></span>
//
// 2. READ ALOUD. On the text itself (a small button is added at its end), or on an empty
//    spot with data-for (the id of what to read) or data-text (the words):
//
//   <p data-vk="say" lang="fr">Où est la gare ?</p>
//   <span data-vk="say" data-for="story" data-voice="better"></span>
//
//    The voice is the device's own: free, and it needs no server. data-voice="better" is
//    VibeKit's natural voice (the owner picks it in AI model > Voice). It is paid with the
//    owner's credits, once for the same text, so use it where the voice matters: a story,
//    a coach. When it cannot be had, the device's voice reads and the page says why.
//    Some browsers offer voices of their maker's too, which get the text sent to them. With
//    data-voice="device" only a voice that is on the device reads, so the text never leaves it;
//    where there is none for the language, the page says so. data-rate="0.8" is slower.
//
//    Spots work wherever and whenever the app draws them. The language is data-lang on the
//    spot, else the nearest lang="...": set <html lang>, or it is heard and read wrongly.
//
// 3. FROM THE APP'S OWN CODE (from a press: browsers allow neither without one):
//
//   try {
//     const words = await vkVoice.listen({ lang: 'es', onWords: (soFar) => {} });  // until vkVoice.stop()
//     await vkVoice.say(words === card.word ? 'Muy bien' : card.word, { lang: 'es', voice: 'better', rate: 0.9 });
//   } catch (err) { show(err.message); }     // plain words; err.why: 'mic_refused', 'silent', 'credits', ...
//                                              // err.words: what was heard all the same. It is not all of it
//
//   listen also takes seconds (120 at most) and onLevel (0 to 1, for a meter of your own).
//   vkVoice.stop() ends listening and gives the words   vkVoice.cancel() throws away all that is being said
//   vkVoice.quiet() stops reading (say then gives false)   vkVoice.words = { talk: 'Hablar' } other words for WORDS below
//
// The buttons and messages speak the page's language by themselves (words/<code>.json), whatever language is spoken or read.
// Words you give in vkVoice.words win.
//
// Who writes speech down: the browser's own service where it works (free), else VibeKit's
// (the owner's credits). This app keeps no recording. VibeKit's preview gives no
// microphone, so there the page says to open the app by its own address.
// Colors: --vk-voice-accent and --vk-voice-on-accent, else the page's --accent and --on-accent.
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

    const t = kit.words('voice');
    const WORDS = {
      talk: () => t('Speak instead of typing'), stop: () => t('Stop and write it down'), asking: () => t('Allow the microphone to start.'),
      listening: () => t('Listening. Press the button again when you are done.'), writing: () => t('Writing down what you said'), added: () => t('Your words were added.'),
      cut: () => t('The field is full, so the end was left out.'), full: () => t('That is the longest at once. Press the button to go on.'),
      cancel: () => t('Cancel'), close: () => t('Close'), again: () => t('Try again'), open: () => t('Open in its own tab'),
      say: () => t('Read aloud'), quiet: () => t('Stop reading'), own_voice: () => t('This is your device\'s own voice.'), tap: () => t('It is ready. Press once more to hear it.'),
      mic_frame: () => t('This window may not use the microphone. Open the app in its own tab to speak.'),
      mic_address: () => t('This window may not use the microphone. Open this address in a new tab to speak:'),
      mic_refused: () => t('The microphone is blocked for this app. Allow it in your browser\'s settings for this page, then press again.'),
      mic_none: () => t('No microphone was found. Connect one and press again, or type instead.'),
      mic_busy: () => t('Something else is using the microphone. Close it, then press again.'),
      mic_old: () => t('This browser cannot use the microphone here. Type instead.'),
      missed: () => t('Some words may be missing. Read it and add them.'), read: () => t('Read it, then send.'),
      silent: () => t('Nothing was heard. Check your microphone, then press and speak again.'),
      no_voice: (values) => t('This device has no voice for this language: {language}. You can add one in the device\'s settings.', values),
      no_speech: () => t('This browser cannot read aloud.'), nothing: () => t('There is nothing to read aloud.'),
      credits: () => t('This app is out of credits for speech right now.'),
      busy: () => t('Too many people are using speech at once. Try again in a minute.'),
      limit: () => t('This app has reached its limit for today. Try again tomorrow.'),
      mine: () => t('You have used all the speech you can today. Come back tomorrow.'),
      all: () => t('Everyone together has used all the speech this app can today. Come back tomorrow.'),
      rest: () => t('That is more speech than is left for today. Say less, or come back tomorrow.'),
      setup: () => t('Speech is not set up in this app yet.'), refused: () => t('That was refused for safety.'),
      offline: () => t('No connection. Check it and try again.'), failed: () => t('That did not work. Try again.'),
      lost: () => t('The answer got lost on the way. Try again counts as speaking once more. You can also type.'),
    };
    const RESEND = ['busy', 'offline', 'failed', 'lost']; // worth sending the same recording again
    const MOST = 120;                             // seconds at once; VibeKit takes a minute at a time, so it goes in parts
    let other = {};
    /** One line: the app's own when it gave one, else ours in the page's language. */
    const word = (key, values = {}) => {
      const own = other[key] || (!WORDS[key] && other.failed);
      return own ? String(own).replace(/\{(\w+)\}/g, (all, name) => (name in values ? values[name] : all)) : (WORDS[key] || WORDS.failed)(values);
    };
    /** An error with plain words and a `why`. Its say() is the line once more, in the language the page speaks by then. */
    const why = (key, values) => { const say = () => word(key, values && values()); return Object.assign(new Error(say()), { why: key, say }); };
    /** What the browser itself throws is in words of its own: the person gets ours, whoever writes the app the `cause`. */
    const ours = (err) => {
      if (err && err.why) return err;
      console.error('[vk-features] voice:', err);
      return Object.assign(why('failed'), { cause: err || true });
    };
    /** What a person said, before a line of ours. On a page written from the right it stands by itself, or the marks of a Latin one land on its other side. */
    const apart = (words) => {
      const clean = words.replace(/[\u202a-\u202e\u2066-\u2069]/g, ''); // a mark that turns text would end it early
      return /^(ar|he|fa|ur)\b/.test(kit.lang()) || /[\u0590-\u08ff]/.test(clean) ? `\u2068${clean}\u2069` : clean;
    };
    const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
    /** The language of an element: its own data-lang, else the nearest lang, with this person's own region when it is their language. */
    const langOf = (el) => {
      const near = el && el.closest('[lang]');
      const page = (el && el.dataset.lang) || (near && near.lang) || document.documentElement.lang || navigator.language || 'en';
      return navigator.language && navigator.language.split('-')[0] === page ? navigator.language : page;
    };

    // This device's random key: whose use this is while nobody is signed in.
    const newKey = () => Array.from(window.crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    const device = () => {
      try {
        let key = localStorage.getItem('vk-device') || '';
        if (!/^[A-Za-z0-9_-]{16,64}$/.test(key)) localStorage.setItem('vk-device', key = window.vkDevice || newKey());
        return window.vkDevice = key;
      } catch { return window.vkDevice || (window.vkDevice = newKey()); } // storage is closed or full: this window only, one key for every switch on the page
    };
    const LATE = 150 * 1000; // the app itself answers within 100 seconds. It knows for a day which recordings it was sent, so sending one again is not paid twice
    /** kit.send() for speech, which can still be taken back: that ends it on its way, and while the app is waking up. */
    const upload = async (path, body, cut) => {
      const started = Date.now();
      const bearer = kit.token();
      const asked = kit.lang();
      const h = { 'X-Vk-Lang': asked, 'Content-Type': 'application/json', 'X-VK-Device': device() };
      if (bearer) h.Authorization = `Bearer ${bearer}`;
      while (!cut.aborted) {
        const res = await fetch(`/api/voice/${path}`, { method: 'POST', headers: h, body: JSON.stringify(body), cache: 'no-store', signal: cut });
        const data = await res.json().catch(() => null);
        if (res.ok) return data;
        if (res.status !== 503 || !data || data.placeholder !== 'waking' || Date.now() - started > 60000) throw Object.assign(new Error('refused'), { status: res.status, line: kit.lang() === asked && data && data.error }); // call() words it
        await sleep((Number(data.retryAfter) || 5) * 1000);
      }
      throw why('offline');
    };
    const calls = new Set(); // every request, until it has really ended: { who, end }
    /** Ask the app. One switch ends the request, whoever presses it: the time limit, its person (`by`), or the end of their session. */
    const call = async (path, body, by) => {
      const cut = new AbortController();
      const one = { who: kit.token(), end: () => cut.abort() };
      const timer = setTimeout(one.end, LATE);
      let data;
      calls.add(one);
      if (by) by.addEventListener('abort', one.end);
      try { data = await upload(path, body, cut.signal); } catch (err) {
        const { status, line } = err;
        if (!status) throw why('offline');
        if (status === 429) throw why('busy');
        const now = kit.lang(); // the server's own line is in it, and is not said in another. A 500 is no refusal but a failure, and that has a word here
        const say = () => (status === 500 || (line && kit.lang() !== now) || (!line && other.failed) ? word('failed') : line || t('Something went wrong. Try again.'));
        throw Object.assign(new Error(say()), { why: 'failed', status, say });
      } finally { clearTimeout(timer); calls.delete(one); }
      if (!data) throw why('offline'); // it was cut off halfway
      if (data.why) throw why(data.why);
      return data;
    };

    // ── Listening ─────────────────────────────────────────────────────────────
    let live = null;          // the one that has the microphone now
    const going = new Set();  // it, and those still being written down
    const drop = () => { for (const go of [...going]) go.cancel(); };
    const deaf = new Set();   // languages the browser's own service would not take here; '*' is all of them
    const micFor = async () => {
      const framed = window.top !== window.self || window.origin === 'null';
      const md = navigator.mediaDevices;
      if (!md || !md.getUserMedia) throw why(framed ? 'mic_frame' : 'mic_old');
      try { return await md.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); } catch (err) {
        const name = String(err && err.name);
        throw why(/NotAllowed|Security/.test(name) ? (framed ? 'mic_frame' : 'mic_refused') : /NotFound|Overconstrained/.test(name) ? 'mic_none' : 'mic_busy');
      }
    };
    /**
     * Write down every recorded part with sound in it; one that was answered is not sent again. Any words that come of it go before
     * what the browser heard. Throws when some may be missing (a part without words, a microphone that was away), with `words`: what there is.
     */
    const write = async (go, o) => {
      const parts = go.parts.some((p) => p.loud > 2) ? go.parts.filter((p) => p.loud) : [];
      const bad = (await Promise.allSettled(parts.map((p) => writeOne(p, o, go)))).filter((x) => x.reason).map((x) => x.reason);
      const words = parts.map((p) => p.text).filter(Boolean).join(o.gap) || go.words;
      if (parts.length && !go.away && parts.every((p) => p.text)) return words;
      if (words) throw Object.assign(why('missed'), { words });
      throw bad.find((x) => x.why === 'lost') || bad.find((x) => RESEND.includes(x.why)) || bad[0] || why('silent'); // first that it may be paid already, then what a second try can mend
    };
    const writeOne = async (p, o, go) => {
      if (p.text !== undefined) return;
      const blob = await p.blob;
      if (go.off()) throw why('silent'); // thrown away meanwhile: nobody is told, and nothing more is done with it
      const audio = await new Promise((done, no) => { const r = new FileReader(); r.onload = () => done(r.result); r.onerror = () => no(why('failed')); r.readAsDataURL(blob); });
      if (go.off()) throw why('silent');
      const lang = String(o.lang || '').split('-')[0].toLowerCase(); // only when the app says so: without it any language is recognised
      const again = p.lost; // said to the person, who pressed Try again: this part is a new one
      if (again || !p.sent) p.sent = Date.now();
      p.lost = Date.now() - p.sent > 23 * 3600 * 1000 || undefined; // the app may have forgotten by now that it had it
      if (p.lost) throw why('lost');
      try { p.text = (await call('hear', { audio, lang: /^[a-z]{2,3}$/.test(lang) ? lang : undefined, again }, go.cut.signal)).text; } catch (err) { p.lost = err.why === 'lost' || undefined; throw err; }
    };

    /** One go at the microphone: { result, stop, cancel, state }. The browser's own service and a recording run side by side; whichever works is used. */
    const hear = (o) => {
      if (live) live.stop();
      quiet();
      const lang = o.lang || langOf(o.near || null);
      o.gap = /^(ja|zh|yue|th|lo|km|my)\b/i.test(lang) ? '' : ' ';
      const who = kit.token();
      const cut = new AbortController();
      const go = { state: '', words: '', parts: [], cut, off: () => cut.signal.aborted || kit.token() !== who }; // off: cancelled, or somebody else is signed in
      const most = Math.min(MOST, Math.max(1, Number(o.seconds) || MOST));
      let stream; let recorder; let meter; let wire; let theirs = null; let timer = 0; let from = 0; let calm = 0; let over = false; let ended = () => {};
      const state = (name) => { go.state = name; if (o.onState) o.onState(name); };
      const Sound = window.AudioContext || window.webkitAudioContext;
      let ctx = null;
      try { ctx = Sound ? new Sound() : null; if (ctx) ctx.resume().catch(() => {}); } catch { /* no meter: the time still runs */ } // made inside the press, or an iPhone keeps it silent

      const record = () => {
        if (!window.MediaRecorder) return;
        const mimeType = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((m) => MediaRecorder.isTypeSupported(m));
        const r = recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32000 });
        const bits = [];
        go.parts.push({ loud: 0, from: Date.now(), blob: new Promise((done) => { r.ondataavailable = (e) => bits.push(e.data); r.onstop = r.onerror = () => done(new Blob(bits, { type: r.mimeType })); }) });
        r.start();
      };
      const recorded = () => { if (recorder && recorder.state !== 'inactive') recorder.stop(); };
      const open = async () => {
        const mic = await micFor();
        if (over) { for (const track of mic.getTracks()) track.stop(); return; }
        stream = mic;
        if (ctx) {
          meter = ctx.createAnalyser();
          meter.fftSize = 1024;
          wire = ctx.createMediaStreamSource(stream);
          wire.connect(meter);
        }
        record();
        stream.getAudioTracks()[0].onended = () => { // a phone call, or the browser's own service took it
          if (over || !/asking|listening/.test(go.state)) return;
          const again = go.away;
          go.away = true; // nobody hears what is said from here until it is back: some of it may be missing
          if (go.words || again) { go.stop(); return; } // what was said until now is written down
          deaf.add('*');
          recorded(); // not every browser ends it with the microphone, and it is waited for
          open().catch(() => go.stop());
        };
      };
      const browser = () => {
        const Own = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!Own || deaf.has('*') || deaf.has(lang)) return;
        // Asked to keep listening, Chrome on Android gives a growing sentence as a new result for each word. One phrase
        // at a time it does not, and the next phrase is started below.
        const continuous = !/Android/i.test(navigator.userAgent);
        // Between two phrases it hears nothing. Only the meter tells if something was said there: without one the recording is used.
        if (!continuous && !(meter && ctx.state === 'running')) return;
        let before = '';
        let blank = 0;
        let guess = []; // which of its phrases are not final yet
        const r = new Own();
        theirs = { r, on: true, done: null, open: false, shut: false, missed: 0, begun: false }; // open: it takes in sound; begun: it has done so before
        theirs.end = new Promise((done) => { theirs.done = () => { theirs.on = false; done(); }; });
        Object.assign(r, { lang, continuous, interimResults: true });
        r.onaudiostart = () => { theirs.open = theirs.begun = true; };
        r.onaudioend = () => { theirs.open = false; theirs.shut = true; }; // its last result may still come
        r.onresult = (e) => {
          theirs.open = !theirs.shut;
          theirs.begun = true;
          const said = Array.from(e.results, (one) => one[0].transcript.trim());
          blank = 0;
          const words = [before, ...said].filter(Boolean).join(o.gap);
          if (guess.some((i) => !said[i])) theirs.half = true; // it took a guess back, or joined two: nobody can tell which
          guess = said.map((_, i) => i).filter((i) => !e.results[i].isFinal);
          go.words = words;
          if (o.onWords) o.onWords(go.words);
        };
        r.onerror = (e) => {
          if (e.error === 'aborted') theirs.half = true; // cut off: words may be missing, and it goes on listening
          else if (e.error !== 'no-speech') { theirs.bad = true; deaf.add(/language/.test(e.error) ? lang : '*'); }
        };
        r.onend = () => { // it stops by itself at a pause: go on until the person is done
          before = go.words;
          theirs.open = theirs.shut = false;
          theirs.half = theirs.half || guess.length > 0; // it ended on a guess: nobody can tell if that was all of it
          guess = [];
          if (over || theirs.bad || go.state !== 'listening' || (blank += 1) > 8) { theirs.done(); return; }
          theirs.begun = true;
          try { r.start(); } catch { theirs.done(); }
        };
        try { r.start(stream.getAudioTracks()[0]); } catch { try { r.start(); } catch { theirs.bad = true; theirs.done(); } }
      };
      const tick = () => {
        const part = go.parts[go.parts.length - 1] || { loud: 0, from: Date.now() };
        let level = -1;
        if (meter && ctx.state === 'running') {
          const wave = new Float32Array(meter.fftSize);
          meter.getFloatTimeDomainData(wave);
          const loud = Math.sqrt(wave.reduce((sum, x) => sum + x * x, 0) / wave.length);
          level = Math.min(1, Math.max(0, (20 * Math.log10(loud + 1e-6) + 55) / 45));
          if (level > 0.15) part.loud += 1;
        } else part.loud += 1; // nothing to measure with: send it, rather than say it was silent
        if (theirs && !theirs.open && (level < 0 ? theirs.begun : level > 0.15)) theirs.missed += 1; // not measured: only the wait before it first listens is taken for silence
        if (o.onLevel) o.onLevel(level < 0 ? 0.3 : level, (Date.now() - from) / 1000);
        calm = level < 0.15 ? calm + 1 : 0;
        const age = (Date.now() - part.from) / 1000;
        if (Date.now() - from >= most * 1000) { go.full = true; go.stop(); } else if (age > 56 || (age > 42 && calm > 4)) { recorded(); record(); } // a new part, between two words when it can
      };
      const free = () => {
        over = true;
        clearInterval(timer);
        recorded();
        if (theirs && theirs.on) { try { theirs.r.abort(); } catch { /* it has ended */ } }
        if (wire) wire.disconnect();
        if (stream) for (const track of stream.getTracks()) track.stop();
        if (ctx) ctx.close().catch(() => {});
        if (live === go) live = null;
      };
      const work = async () => {
        try {
          state('asking');
          await open();
          if (ctx && ctx.state !== 'running') await Promise.race([ctx.resume().catch(() => {}), sleep(500)]); // the meter may need a moment
          if (over) { free(); return ''; }
          from = Date.now();
          state('listening');
          browser();
          timer = setInterval(tick, 50);
          await new Promise((r) => { ended = r; });
          if (over) return '';
          state('writing');
          clearInterval(timer);
          recorded();
          if (theirs && theirs.on) { try { theirs.r.stop(); } catch { /* it has ended */ } await Promise.race([theirs.end, sleep(3000)]); theirs.bad = theirs.bad || theirs.on; } // still not done: its last words may be missing
        } finally { free(); }
        return go.finish();
      };
      /** The words: the browser's own when it heard them all, else VibeKit's from the recording. A fifth of a second of sound while it was not listening is a word lost, and words it never made final, or took back, are a guess. */
      go.finish = async () => {
        if (go.off()) return '';
        const own = Boolean(go.words) && !theirs.bad && !theirs.half && theirs.missed < 4;
        if (own && go.away) throw Object.assign(why('missed'), { words: go.words }); // said with or without a Send waiting, as write() does
        go.sure = own;
        return own ? go.words : write(go, o);
      };
      go.stop = () => (go.state === 'asking' ? go.cancel() : ended());
      const gone = new Promise((r) => { go.cancel = () => { cut.abort(); free(); ended(); r(''); }; });
      /** The words that come of it, for the person who spoke: nothing once somebody else is signed in, or after cancel. */
      const give = async (how) => {
        going.add(go);
        try {
          const words = await Promise.race([go.off() ? '' : how(), gone]);
          return go.off() ? '' : words;
        } catch (err) {
          if (!go.off()) throw ours(err);
          return '';
        } finally { going.delete(go); }
      };
      live = go;
      go.again = () => give(go.finish);
      go.result = give(work);
      return go;
    };

    // ── Reading aloud ─────────────────────────────────────────────────────────
    const synth = window.speechSynthesis;
    let reading = null;       // the one being read now
    let player = null;        // one player for the page: an iPhone lets it play again once a press started it
    const got = new Map();    // the better voice's last few parts, so hearing it again asks nothing
    const SILENCE = `data:audio/wav;base64,UklGRrQBAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YZABAACA${'gICA'.repeat(133)}`;
    const quiet = () => { if (reading) reading.stop(); };
    /** A text in parts of whole sentences, each at most `max` long. */
    const split = (text, max, lang) => {
      let bits = null;
      try { bits = [...new Intl.Segmenter(lang, { granularity: 'sentence' }).segment(text)].map((s) => s.segment); } catch { bits = text.match(/[^.!?\n]+[.!?\n]*|[.!?\n]+/g) || [text]; }
      const parts = [''];
      for (const bit of bits.flatMap((b) => (b.length <= max ? [b] : b.match(new RegExp(`[^]{1,${max}}(?=\\s|$)|[^]{1,${max}}`, 'gu'))))) {
        if (parts[parts.length - 1].length + bit.length > max) parts.push('');
        parts[parts.length - 1] += bit;
      }
      const kept = parts.map((p) => p.trim());
      const words = kept.filter((p) => /[\p{L}\p{N}]/u.test(p));
      return words.length ? words : kept.filter((p) => /\p{S}/u.test(p)); // a sign alone, like ∑, has a name a voice can say
    };
    const plain = (tag) => { const base = String(tag).replace('_', '-').toLowerCase().split('-')[0]; return { no: 'nb', iw: 'he', in: 'id', cmn: 'zh' }[base] || base; };
    /** The best voice for a language: null when the browser lists none at all and has to choose itself. With `own` only one that is on the device, never null. */
    const voiceFor = async (lang, name, own) => {
      const fits = () => synth.getVoices().filter((v) => plain(v.lang) === plain(lang) && !(own && v.localService === false));
      const all = () => (own ? fits() : synth.getVoices());
      const end = Date.now() + 1000; // a browser can list its voices late, and the device's own after its maker's
      while (!all().length && Date.now() < end) await Promise.race([new Promise((r) => { synth.addEventListener('voiceschanged', r, { once: true }); }), sleep(end - Date.now())]);
      const mine = fits();
      if ((own || all().length) && !mine.length) {
        throw why('no_voice', () => { try { return { language: new Intl.DisplayNames(kit.lang(), { type: 'language' }).of(lang) }; } catch { return { language: lang }; } }); // the code itself
      }
      const worth = (v) => (v.name === name ? 100 : 0) + (v.lang.replace('_', '-').toLowerCase() === lang.toLowerCase() ? 4 : 0) + (/premium|enhanced|natural|neural|siri|google/i.test(v.name) ? 3 : 0) + (v.default ? 2 : 0)
        - (/^(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Eddy|Flo|Fred|Good News|Grandma|Grandpa|Jester|Junior|Kathy|Organ|Ralph|Reed|Rocko|Sandy|Shelley|Superstar|Trinoids|Whisper|Wobble|Zarvox)\b/.test(v.name) ? 20 : 0) - (!v.localService && navigator.onLine === false ? 50 : 0);
      return mine.sort((a, b) => worth(b) - worth(a))[0] || null;
    };
    const byDevice = async (me, text, o) => {
      if (!synth || !window.SpeechSynthesisUtterance) throw why('no_speech');
      const voice = await voiceFor(o.lang, o.voice, o.voice === 'device');
      for (const part of split(text, 180, o.lang)) { // short parts: some browsers stop a long one halfway
        if (!me.on) return;
        await new Promise((done, no) => {
          const u = me.held = new SpeechSynthesisUtterance(part); // held here, or a browser may forget it and never say it ended
          let late = setTimeout(() => { synth.cancel(); no(why(voice ? 'failed' : 'no_speech')); }, 6000);
          Object.assign(u, { lang: voice ? voice.lang.replace('_', '-') : o.lang, voice, rate: o.rate });
          u.onstart = () => { clearTimeout(late); late = setTimeout(() => { synth.cancel(); done(); }, 8000 + (part.length * 250) / o.rate); me.state('reading'); };
          u.onend = () => { clearTimeout(late); done(); };
          u.onerror = (e) => { clearTimeout(late); if (/interrupted|canceled/.test(e.error)) done(); else no(why(e.error === 'not-allowed' ? 'tap' : 'failed')); };
          me.cut = () => { clearTimeout(late); synth.cancel(); done(); };
          synth.speak(u);
        });
      }
    };
    const fetched = (text) => {
      const key = `${Math.floor(Date.now() / 600000)} ${text}`; // ten minutes: the owner may pick another voice
      if (!got.has(key)) {
        const blob = call('say', { text }).then(({ audio }) => new Blob([Uint8Array.from(atob(audio.slice(audio.indexOf(',') + 1)), (c) => c.charCodeAt(0))], { type: 'audio/mpeg' }));
        blob.catch(() => got.delete(key));
        got.set(key, blob);
        if (got.size > 12) got.delete(got.keys().next().value);
      }
      return got.get(key);
    };
    const byServer = async (me, parts, o) => {
      while (parts.length && me.on) {
        const blob = await fetched(parts[0]);
        if (!me.on) return;
        const url = URL.createObjectURL(blob);
        try {
          await new Promise((done, no) => {
            player.onended = done;
            player.onerror = () => no(why('failed'));
            me.cut = () => { player.pause(); done(); };
            player.defaultPlaybackRate = o.rate;
            player.src = url;
            player.play().then(() => { me.state('reading'); if (parts[1]) fetched(parts[1]).catch(() => {}); }, (err) => { if (me.on) no(why(err && err.name === 'NotAllowedError' ? 'tap' : 'failed')); });
          });
        } finally { player.onended = player.onerror = null; URL.revokeObjectURL(url); }
        parts.shift();
      }
    };
    /** Read a text: true when it was read to the end, false when it was stopped. */
    const say = (text, given = {}) => {
      if (live) live.stop();
      quiet();
      const o = { ...given, lang: given.lang || langOf(null), rate: Math.min(2, Math.max(0.5, Number(given.rate) || 1)) };
      const me = reading = { on: true, who: kit.token(), state: (name) => { if (me.on && o.onState) o.onState(name); } };
      const stopped = new Promise((r) => { me.stop = () => { if (reading === me) reading = null; if (!me.on) return; me.on = false; if (me.cut) me.cut(); r(false); }; });
      const work = async () => {
        const words = String(text || '').trim();
        if (!words) throw why('nothing');
        me.state('waiting');
        if (o.voice !== 'better') return byDevice(me, words, o);
        player = player || new Audio();
        player.src = SILENCE;
        player.play().catch(() => {}); // inside the press, so what comes later may play
        const parts = split(words, 900, o.lang);
        try { return await byServer(me, parts, o); } catch (e) {
          const err = ours(e);
          if (!me.on || err.why === 'tap') throw err;
          await byDevice(me, parts.join(' '), o).catch(() => { throw err; });
          const both = () => `${err.say()} ${word('own_voice')}`;
          if (me.on) { if (o.onNote) o.onNote(both(), both); else kit.say(both()); }
          return undefined;
        }
      };
      return Promise.race([work().then(() => me.on, (err) => { throw ours(err); }), stopped]).finally(() => { me.stop(); });
    };

    // ── What is drawn ─────────────────────────────────────────────────────────
    const CSS = `.vk-voice{--a:var(--vk-voice-accent,var(--accent,#2563eb));--on:var(--vk-voice-on-accent,var(--on-accent,#fff));display:inline-block;vertical-align:middle;font-size:1rem;line-height:1}
.vk-voice .vk-voice-b{appearance:none;position:relative;display:grid;place-items:center;inline-size:2.75rem;block-size:2.75rem;min-inline-size:0;min-block-size:0;margin:0;padding:0;border:0;border-radius:50%;background:none;box-shadow:none;color:inherit;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}
.vk-voice-b::before{content:"";position:absolute;inset:0;border-radius:50%;background:currentColor;opacity:.09;transition:opacity .15s}
.vk-voice-b:active::before{opacity:.22}
@media(hover:hover){.vk-voice-b:hover::before{opacity:.15}}
.vk-voice .vk-voice-b:focus-visible,.vk-voice-p :focus-visible{outline:2px solid currentColor;outline-offset:2px}
.vk-voice-b svg{position:relative;inline-size:1.375rem;block-size:1.375rem;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}
.vk-voice-b svg+svg,.vk-voice:is([data-state=listening],[data-state=reading]) svg:first-child{display:none}
.vk-voice:is([data-state=listening],[data-state=reading]) svg+svg{display:block;fill:currentColor}
.vk-voice[data-state=listening] .vk-voice-b{color:var(--on)}
.vk-voice[data-state=listening] .vk-voice-b::before{background:var(--a);opacity:1;box-shadow:0 0 0 calc(var(--l,0)*.5rem) color-mix(in srgb,var(--a) 24%,transparent)}
.vk-voice-b::after{content:"";position:absolute;inset:0;border-radius:50%;border:2px solid transparent}
.vk-voice:is([data-state=asking],[data-state=writing],[data-state=waiting]) .vk-voice-b::after{border-block-start-color:currentColor;animation:vk-voice-turn .9s linear infinite}
@keyframes vk-voice-turn{to{transform:rotate(1turn)}}
.vk-voice-say{margin-block:-.75rem;margin-inline:.125rem -.375rem}
.vk-voice-say .vk-voice-b::before,.vk-voice-say .vk-voice-b::after{inset:.4375rem}
.vk-voice-say svg{inline-size:1.0625rem;block-size:1.0625rem}
.vk-voice-say svg:dir(rtl){transform:scaleX(-1)}
.vk-voice-p{position:fixed;inset:auto;z-index:1000;box-sizing:border-box;inline-size:min(20rem,100vw - 1.5rem);margin:0;padding:.875rem 1rem;border:1px solid color-mix(in srgb,currentColor 14%,transparent);border-radius:1rem;box-shadow:0 .625rem 2rem rgb(0 0 0/.18);color:inherit;overflow:visible;font-size:.9375rem;font-style:normal;font-weight:400;line-height:1.45;letter-spacing:normal;text-align:start;text-transform:none;white-space:normal;cursor:auto}
.vk-voice-w{display:flex;align-items:center;gap:.1875rem;block-size:2rem;margin-block-end:.5rem;font-variant-numeric:tabular-nums}
.vk-voice-w[hidden]{display:none}
.vk-voice-w i{flex:1;block-size:100%;border-radius:1rem;background:var(--a);transform:scaleY(.09)}
.vk-voice-w span{min-inline-size:2.75rem;text-align:end}
.vk-voice-t{margin:0;max-block-size:min(12em,40vh);overflow:auto;overflow-wrap:anywhere}
.vk-voice-t code{display:block;margin-block-start:.375rem;font:inherit;font-weight:600;user-select:all;-webkit-user-select:all}
.vk-voice-x{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:.5rem;margin-block-start:.625rem}
.vk-voice-p .vk-voice-x>*{appearance:none;display:inline-flex;align-items:center;inline-size:auto;min-block-size:2.75rem;margin:0;padding:.25rem 1rem;border:0;border-radius:1.375rem;box-shadow:none;background:color-mix(in srgb,currentColor 9%,transparent);color:inherit;font:inherit;font-weight:600;text-decoration:none;cursor:pointer}
.vk-voice-p .vk-voice-x>.vk-voice-main{background:var(--a);color:var(--on)}
.vk-voice-sr{position:absolute;inline-size:1px;block-size:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@media(prefers-reduced-motion:reduce){.vk-voice-b::after{animation:none!important}.vk-voice[data-state=listening] .vk-voice-b::before{box-shadow:none}}`;
    const ICONS = {
      talk: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3ZM6 11a6 6 0 0 0 12 0M12 17v4',
      say: 'M4.5 9.5v5h3.2l4.8 4v-13l-4.8 4ZM16 9.2a4 4 0 0 1 0 5.6M18.6 6.6a7.6 7.6 0 0 1 0 10.8',
      stop: 'M8 7h8a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z',
    };
    const LABEL = { talk: 'talk', say: 'say', asking: 'cancel', listening: 'stop', writing: 'writing', waiting: 'quiet', reading: 'quiet' };
    const SPOTS = '[data-vk="talk"],[data-vk="say"]';
    const icon = (name) => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      path.setAttribute('d', ICONS[name]);
      svg.append(path);
      return svg;
    };
    const jobs = new Set();    // the buttons at work: { spot, kind, state, end }
    const boxOf = (spot) => spot.querySelector(':scope > .vk-voice');
    const typed = (el) => el.matches('input,textarea');
    const textOf = (el) => (typed(el) ? el.value : el.innerText || el.textContent).trim();
    /** Show a button's state, on whatever element the app has drawn for it by now. */
    const mark = (spot, kind, state) => {
      const box = boxOf(spot);
      if (!box) return;
      box.dataset.state = state;
      box.lang = kit.lang(); // the text it stands in can be in another one
      box.firstChild.setAttribute('aria-label', word(LABEL[state || kind]));
    };
    const set = (job, state) => {
      job.state = state;
      mark(job.spot, job.kind, state);
      if (!state) jobs.delete(job);
      if (job.field) job.field.dispatchEvent(new Event('vk-speaking'));
    };
    /** A button starts work. It ends by itself when the button leaves the page, or its screen is hidden. */
    const begin = (job) => {
      jobs.add(job);
      const timer = setInterval(() => {
        if (!jobs.has(job)) clearInterval(timer); else if (!job.spot.isConnected || (job.spot.checkVisibility && !job.spot.checkVisibility())) job.end();
      }, 400);
    };
    const told = kit.el('div', 'vk-voice-sr');
    told.setAttribute('role', 'status');
    /** Our words are in the page's language and run its way, whatever those of the text or dialog they stand in. */
    const inPage = (node) => Object.assign(node, { lang: kit.lang(), dir: getComputedStyle(document.body).direction === 'rtl' ? 'rtl' : 'ltr' });
    let telling = null;        // what it says, as a function
    const tell = (spot, say) => { // for a screen reader; outside the spot, so it is never read aloud with it, and in the dialog that has the button: what is behind one is not read
      const home = spot.closest('dialog[open]') || document.body;
      if (told.parentNode !== home) home.append(told);
      telling = say;
      inPage(told).textContent = say();
    };

    // One small panel for the page: the level and the words while listening, else one line and what to do.
    const panel = kit.el('div', 'vk-voice-p');
    const wave = kit.el('div', 'vk-voice-w');
    const line = kit.el('p', 'vk-voice-t');
    line.dir = 'auto'; // it shows what a person says too, in any language
    const acts = kit.el('div', 'vk-voice-x');
    const bars = Array.from({ length: 30 }, () => kit.el('i'));
    const clock = kit.el('span');
    wave.setAttribute('aria-hidden', 'true');
    wave.append(...bars, clock);
    panel.append(wave, line, acts);
    if ('popover' in panel) panel.popover = 'manual';
    let shown = null;          // the job the panel is about
    let phrase = null;         // draws its line, again too when the page's language changes. null while it shows the words as they are heard
    const place = () => {
      if (!shown || !panel.isConnected) return;
      const b = panel.parentNode.getBoundingClientRect();
      const p = panel.getBoundingClientRect();
      const { clientWidth: w, clientHeight: h } = document.documentElement;
      const between = (from, to, left) => Math.max(from, Math.min(to - p.width, left));
      let left = between(12, w - 12, b.left + b.width / 2 - p.width / 2);
      let bar = shown.field; // what holds the field and the button: where the panel fits between its ends, it stays there
      while (bar && !bar.contains(panel.parentNode)) bar = bar.parentElement;
      const r = bar ? bar.getBoundingClientRect() : b;
      const [from, to] = [Math.max(0, r.left), Math.min(w, r.right)];
      if (to - from >= p.width) left = between(from, to, left);
      panel.style.left = `${left}px`;
      const under = b.bottom + 8;
      const over = b.top - p.height - 8;
      const last = h - p.height - 12;
      panel.style.top = `${under <= last ? under : Math.max(12, over >= 12 ? over : last)}px`;
    };
    const shut = () => {
      const back = panel.contains(document.activeElement) && panel.parentNode.firstChild;
      shown = phrase = null;
      panel.remove();
      if (back) back.focus();
    };
    const named = (node, key) => Object.assign(node, { say: () => { node.textContent = word(key); } });
    const button = (key, does, main) => {
      const b = named(kit.el('button', main ? 'vk-voice-main' : ''), key);
      b.type = 'button';
      b.addEventListener('click', does);
      return b;
    };
    /** The panel's words. The buttons stay the same ones, so the focus does too. */
    const dress = () => {
      inPage(panel);
      if (phrase) phrase();
      for (const b of acts.children) b.say();
      place();
    };
    /** `say` gives the line, and `more` stands under it. */
    const show = (job, say, buttons, waving = false, ...more) => {
      const box = boxOf(job.spot);
      if (!box || !box.isConnected) { kit.say(say()); return; }
      if (panel.parentNode !== box) {
        shut();
        box.append(panel);
        let at = box; // the color behind the button, whatever the app calls it
        while (at && /^rgba\(.*, 0(\.\d+)?\)$|\/ 0(\.\d+)?\)$|^transparent$|^$/.test(getComputedStyle(at).backgroundColor)) at = at.parentElement;
        panel.style.background = at ? getComputedStyle(at).backgroundColor : 'Canvas';
        if (panel.showPopover) panel.showPopover();
      }
      shown = job;
      wave.hidden = !waving;
      phrase = () => { line.removeAttribute('lang'); line.replaceChildren(say(), ...more); };
      acts.replaceChildren(...buttons);
      dress();
    };
    /** The page speaks another language, or the app has given its own words: what stands there is said in them. Work, focus and the words that were heard stay. */
    const reword = () => {
      for (const box of document.querySelectorAll('.vk-voice')) mark(box.parentNode, box.parentNode.dataset.vk, box.dataset.state);
      if (shown) dress();
      if (telling && inPage(told).textContent !== telling()) told.textContent = shown ? telling() : ''; // what is over is not read out again
    };
    /** One line about what went wrong, and what can be done about it. */
    const note = (job, err, again) => {
      const buttons = [button('close', shut)];
      const nowhere = err.why === 'mic_frame' && window.origin === 'null'; // a closed frame: a tab opened from it is as closed as it is
      if (err.why === 'mic_frame' && !nowhere) {
        const link = Object.assign(named(kit.el('a', 'vk-voice-main'), 'open'), { href: location.href, target: '_blank', rel: 'noopener' });
        buttons.push(link);
      } else if (again) buttons.push(button('again', again, true));
      const say = nowhere ? () => word('mic_address') : err.say;
      const address = nowhere ? [kit.el('code')] : [];
      for (const node of address) node.append(Object.assign(kit.el('bdi', '', location.origin + location.pathname), { dir: 'ltr' }));
      show(job, say, buttons, false, ...address);
      tell(job.spot, say);
    };

    /** Put the words at the end of the field, the way typing would. True when a limit cut them off. */
    const land = (field, words, gap) => {
      const old = typed(field) ? field.value : field.textContent;
      const all = old + (old && !/\s$/.test(old) ? gap : '') + words;
      const room = field.maxLength > 0 ? field.maxLength : Infinity;
      if (typed(field)) Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, all.slice(0, room)); else field.textContent = all;
      for (const type of ['input', 'change']) field.dispatchEvent(new Event(type, { bubbles: true }));
      if (window.matchMedia && matchMedia('(pointer: fine)').matches) field.focus(); // on a phone this would open the keyboard over them
      field.scrollTop = field.scrollHeight;
      field.scrollLeft = getComputedStyle(field).direction === 'rtl' ? -field.scrollWidth : field.scrollWidth; // a one-line field runs on sideways
      return all.length > room;
    };
    const talk = (spot) => {
      const job = { spot, kind: 'talk', state: '', field: document.getElementById(spot.dataset.for) };
      const cancel = () => job.go.cancel();
      const spoken = spot.dataset.lang || langOf(spot); // what hear() below listens for
      const heights = bars.map(() => 0);
      let beat = 0;
      const o = {
        lang: spot.dataset.lang, near: spot,
        onState: (state) => {
          const say = () => word(state);
          set(job, state);
          if (state === 'asking') setTimeout(() => { if (job.state === state) { show(job, say, [button('cancel', cancel)]); tell(spot, say); } }, 400);
          else { show(job, say, [button('cancel', cancel)], state === 'listening'); tell(spot, say); }
        },
        onLevel: (level, seconds) => {
          const box = boxOf(job.spot);
          if (box) box.style.setProperty('--l', level.toFixed(2));
          if (shown !== job || (beat += 1) % 2) return;
          heights.push(level);
          heights.shift();
          bars.forEach((bar, i) => { bar.style.transform = `scaleY(${Math.max(0.09, heights[i]).toFixed(2)})`; });
          const digits = (n, least) => n.toLocaleString(kit.lang(), { minimumIntegerDigits: least });
          clock.textContent = `${digits(Math.floor(seconds / 60), 1)}:${digits(Math.floor(seconds % 60), 2)}`;
        },
        onWords: (words) => { if (shown === job && job.state === 'listening') { phrase = null; line.lang = spoken; line.textContent = words; line.scrollTop = line.scrollHeight; place(); } },
      };
      const end = async (work) => {
        let words; let err;
        try { words = await work; } catch (e) { err = e; words = e.words; }
        set(job, '');
        if (shown === job) shut();
        if (!words && !err) return false; // taken back
        const { go, field } = job;
        if (!field || !field.isConnected) { // the app took it away, or drew another in its place, perhaps for another record
          kit.say([words && apart(words), err && err.message].filter(Boolean).join(' '), !words);
          return false;
        }
        const cut = words && land(field, words, o.gap);
        const more = cut ? 'cut' : go.full ? 'full' : job.waits && !go.sure ? 'read' : '';
        if (more && !err) err = why(more);
        if (!err) tell(spot, () => word('added'));
        else if (shown) kit.say(err.message, true); // the panel is about another one
        else note(job, err, !words && !err.cause && RESEND.includes(err.why) ? () => { begin(job); o.onState('writing'); job.landed = end(go.again()); } : null);
        return !err;
      };
      begin(job);
      job.go = hear(o);
      job.end = () => job.go.stop();
      job.landed = end(job.go.result);
    };
    const jobsFor = (field) => [...jobs].filter((job) => job.kind === 'talk' && job.field === field); // one can still be written down while the next is spoken
    /** Throw away what is being said: all of it, or only what is for `field`. What the panel says about it goes too, with its "Try again". */
    const cancel = (field) => {
      if (!field) drop(); else for (const job of jobsFor(field)) job.go.cancel();
      if (shown && shown.go && (!field || shown.field === field)) shut();
    };
    /** End the listening for `field`, and wait. True when the browser itself heard all of it and it is in there, or when the microphone was still being asked for. */
    const finish = async (field) => {
      const all = await Promise.all(jobsFor(field).map((job) => {
        const early = job.state === 'asking';
        job.waits = true; // a Send does
        job.go.stop();
        return job.landed.then((whole) => whole || early);
      }));
      return all.length > 0 && all.every(Boolean);
    };
    const read = (spot) => {
      const job = { spot, kind: 'say', state: '', end: quiet };
      const from = spot.dataset.for ? document.getElementById(spot.dataset.for) : spot;
      if (!from) console.error(`[vk-features] voice: there is nothing with the id "${spot.dataset.for}" to read aloud`);
      begin(job);
      say(spot.dataset.text || (from ? textOf(from) : ''), {
        lang: spot.dataset.lang || langOf(spot.dataset.text ? spot : from), rate: spot.dataset.rate, voice: spot.dataset.voice,
        onState: (state) => set(job, state),
        onNote: (_, say) => note(job, { say }),
      }).then(() => set(job, ''), (err) => { set(job, ''); note(job, err); });
    };
    const build = (spot) => {
      const kind = spot.dataset.vk;
      const box = kit.el('span', `vk-voice vk-voice-${kind}`);
      const b = kit.el('button', 'vk-voice-b');
      b.type = 'button';
      b.append(icon(kind), icon('stop'));
      box.append(b);
      box.addEventListener('click', (event) => event.stopPropagation()); // the card it sits on is not pressed with it
      let last = 0;
      b.addEventListener('click', (event) => {
        event.preventDefault();
        if (Date.now() - last < 350) return; // a double press is one press
        last = Date.now();
        const job = [...jobs].find((j) => j.spot === spot);
        if (job) { job.end(); return; }
        if (panel.parentNode === box) shut();
        (kind === 'talk' ? talk : read)(spot);
      });
      if (kind === 'talk' && !document.getElementById(spot.dataset.for)) console.error(`[vk-features] voice: there is no field with the id "${spot.dataset.for}"`);
      spot.append(box);
      mark(spot, kind, ([...jobs].find((j) => j.spot === spot) || { state: '' }).state); // the app may have drawn the text again meanwhile
    };
    const mount = (root) => {
      const el = root || document;
      const all = [...el.querySelectorAll(SPOTS)];
      if (el.matches && el.matches(SPOTS)) all.push(el);
      if (all.length) kit.css('vk-voice-css', CSS);
      const now = kit.lang();
      for (const spot of all) {
        const box = boxOf(spot);
        if (!box) build(spot); else if (box.lang !== now) mark(spot, spot.dataset.vk, box.dataset.state); // it was off the page when the language changed
      }
    };

    document.addEventListener('keydown', (event) => {
      const job = [...jobs].pop();
      if (event.key !== 'Escape' || !(job || shown)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!job) shut(); else if (job.go) job.go.cancel(); else quiet();
    }, true);
    document.addEventListener('pointerdown', (event) => { if (shown && !jobs.has(shown) && !panel.parentNode.contains(event.target)) shut(); }, true);
    for (const name of ['scroll', 'resize']) window.addEventListener(name, place, { capture: true, passive: true });
    document.addEventListener('visibilitychange', () => { if (document.hidden && live) live.stop(); }); // a phone takes the microphone away: keep what was said
    window.addEventListener('pagehide', () => { drop(); quiet(); });
    document.addEventListener('vk-reset', () => { drop(); quiet(); shut(); got.clear(); for (const one of calls) one.end(); }); // the session ended
    /** Somebody else may be signed in: what the one before was saying, sending or being read ends, the microphone too. */
    const moved = () => {
      const now = kit.token();
      for (const go of [...going]) if (go.off()) go.cancel();
      if (reading && reading.who !== now) quiet();
      if (shown && shown.go && shown.go.off()) shut();
      for (const one of calls) if (one.who !== now) one.end();
    };
    for (const name of ['vk-sign-in', 'vk-session']) document.addEventListener(name, moved);
    window.addEventListener('storage', moved); // in another tab
    document.addEventListener('vk-language', reword);

    window.vkVoice = {
      mount, say, quiet,
      listen: (o) => hear({ ...o }).result,
      stop: () => { if (live) live.stop(); },
      cancel, finish,
      speaking: (field) => (jobsFor(field)[0] || { state: '' }).state,
      get words() { return other; },
      set words(w) { other = w || {}; reword(); },
    };
    kit.ready(() => {
      mount(document);
      new MutationObserver((all) => { if (all.some((r) => !r.target.closest || !r.target.closest('[class^="vk-voice"]'))) mount(document); }).observe(document.documentElement, { childList: true, subtree: true });
    });
    kit.done();
  } catch (err) {
    console.error('[vk-features] voice:', err);
  }
})();
