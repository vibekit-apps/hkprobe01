// scan: read a barcode with the camera. It has no server side, keeps nothing, and sends no picture anywhere.
//
// It draws nothing until the app's own code asks (vkScan is there from the 'vk-features-ready' event on):
//
//   scanButton.onclick = () => vkScan.open({ title: 'Find a product', found(code, kind) { showProduct(code); } });
//
//   vkScan.open({ title: 'Count the shelf', many: true, found: async (code) => {
//     const item = await kit.send('POST', '/api/count', { code });     // the sheet stays open and shows the answer:
//     return `${item.name}: ${item.left} left`;                         // "Oat milk: 4 left"
//   } });
//
//   found(code, kind, text)   once for each code read, typed or found in a picture. kind: 'ean_13', 'upc_a', 'ean_8', 'code_128',
//                       'qr_code', or 'typed' for a typed code that is none of the shops' numbers
//                       (one with a wrong digit is asked about first: a label of one's own may look like that).
//                       text: only for a typed one, what was typed. A label of one's own (code_128) is always exactly what its
//                       stripes say, so '0036000291452' on one is not the product 036000291452: compare it as it is, not tidied
//   many: true          the sheet stays open for the next one. The same code counts again once it was out of the picture
//   open() returns { close() }. The sheet closes by itself when the person signs out.
//
//   vkScan.tidy(text)   a typed or scanned code in its one form, to save and to compare: null when a shop's number has a wrong
//                       digit. The 13 digits of a number that begins with 0 are its 12 (UPC-A), so ask for those in a lookup
//   vkScan.read(image)  { code, kind } or null, for an ImageData of the app's own
//
// Read in every browser: EAN-13, UPC-A, EAN-8 (what shops sell) and Code 128 (labels of one's own). QR codes only where the browser
// can (Chrome on Android and Mac); elsewhere the sheet says so. The camera needs https, and most frames do not have it: typing
// the number and using a picture are always there. The number is all a code holds: what the product is, the app has to know.
//
// Colors: the page's own, or --vk-scan-bg with --vk-scan-fg; --vk-scan-accent for the ring around what has the focus. The line round a box is the text's color, or --vk-scan-line.
// Words, for an app in another language: any key of WORDS below as an option of open(), as in { type: 'Escribe el número' }.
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

    // ── The reader: a picture in, a code out ──
    // Written from the public standards (GS1 for the numbers in shops, ISO 15417 for Code 128). A line through the picture
    // is turned into the places where light and dark meet; between them lie the bars and spaces, and their widths are the code.

    /** What the four stripes of each digit 0 to 9 measure, in parts of which a digit has seven. */
    const DIGITS = ['3211', '2221', '2122', '1411', '1132', '1231', '1114', '1312', '1213', '3112'].map((p) => [...p].map(Number));
    const BOTH = [...DIGITS, ...DIGITS.map((p) => [...p].reverse())]; // in the left half a digit may be mirrored
    /** The first of 13 digits has no stripes: which of the next six are mirrored tells it. */
    const FIRST = ['000000', '001011', '001101', '001110', '010011', '011001', '011100', '010101', '010110', '011010'];
    /** Code 128: six stripes in eleven parts for each value 0 to 102, then the starts A, B and C, then the stop. */
    const WIDE = ('212222222122222221121223121322131222122213122312132212221213221312231212112232122132122231113222123122123221223211221132'
      + '221231213212223112312131311222321122321221312212322112322211212123212321232121111323131123131321112313132113132311211313'
      + '231113231311112133112331132131113123113321133121313121211331231131213113213311213131311123311321331121312113312311332111'
      + '314111221411431111111224111422121124121421141122141221112214112412122114122411142112142211241211221114413111241112134111'
      + '111242121142121241114212124112124211411212421112421211212141214121412121111143111341131141114113114311411113411311113141'
      + '114131311141411131211412211214211232233111').match(/.{6}/g).map((p) => [...p].map(Number));
    const START = 103;
    const STOP = 106;
    const QUIET = 3;   // parts of plain paper beside a code: the standards ask for 7 to 11, labels often have less
    const SWING = 0.3; // how much of the contrast around it a change must have to be a stripe and not noise

    /** The last digit of a shop's number proves the others. */
    const proven = (digits) => [...digits].reverse().reduce((sum, d, i) => sum + d * (i % 2 ? 3 : 1), 0) % 10 === 0;

    const oneLine = (text) => String(text === undefined || text === null ? '' : text).normalize('NFKC').trim().replace(/\s+/g, ' ');
    /**
     * A typed or scanned code in its one form: a shop's number without spaces, twelve digits when the thirteen begin with a 0. Null
     * for nothing, and for a shop's number whose last digit is wrong. Anything else has no such digit and is taken as it is.
     */
    const tidy = (text) => {
      const said = oneLine(text);
      const digits = said.replace(/[ -]/g, '');
      if (!/^(\d{8}|\d{12,13})$/.test(digits)) return said || null;
      return proven(digits) ? digits.replace(/^0(?=\d{12}$)/, '') : null;
    };
    /**
     * What a reader found, as the app gets it, or null. A Code 128 is a label of one's own and has a proof of its own: it is what its
     * stripes say, every 0 and hyphen of it, and never the product whose number only looks like it.
     */
    const named = ({ code, kind }) => {
      const one = kind === 'qr_code' ? code : kind === 'code_128' ? oneLine(code) : tidy(code);
      return one && { code: one, kind: kind === 'ean_13' && one.length === 12 ? 'upc_a' : kind };
    };

    /** Where light and dark meet on a line of gray values. The odd places in the answer begin a bar, the even ones a space. */
    const edges = (gray) => {
      const n = gray.length;
      const lows = [];
      const highs = [];
      for (let x = 0; x < n; x += 64) {
        let [low, high] = [255, 0];
        for (let i = x; i < x + 64 && i < n; i++) { if (gray[i] < low) low = gray[i]; if (gray[i] > high) high = gray[i]; }
        lows.push(low);
        highs.push(high);
      }
      // What a stripe must swing is told from around it, so a shadow over half of the code is no trouble.
      const least = lows.map((_, b) => Math.max(10, SWING * (Math.max(...highs.slice(Math.max(0, b - 2), b + 3)) - Math.min(...lows.slice(Math.max(0, b - 2), b + 3)))));
      /** The place between two turns where the line is halfway, finer than a pixel; from both ends, as noise may cross it twice. */
      const halfway = (from, to) => {
        const half = (gray[from] + gray[to]) / 2;
        const up = gray[to] > gray[from];
        let a = from;
        while (a < to && (gray[a + 1] < half) === up) a++;
        let b = to;
        while (b > from && (gray[b - 1] > half) === up) b--;
        const cross = (i, k) => i + (k - i) * (gray[i] === gray[k] ? 0.5 : (half - gray[i]) / (gray[k] - gray[i]));
        return (cross(a, Math.min(a + 1, to)) + cross(b, Math.max(b - 1, from))) / 2;
      };
      const at = [];
      let turn = 0;   // the last turn that is sure
      let top = 0;    // the furthest since: the next one, once the line has come back from it by enough
      let rising = 0; // 1 up, -1 down, 0 not known yet
      let bottom = 0;
      let firstDark = false;
      for (let x = 1; x < n; x++) {
        const enough = least[x >> 6];
        if (!rising) {
          if (gray[x] > gray[top]) top = x;
          if (gray[x] < gray[bottom]) bottom = x;
          if (gray[top] - gray[bottom] < enough) continue;
          rising = top > bottom ? 1 : -1;
          firstDark = rising < 0;
          [turn, top] = rising > 0 ? [bottom, top] : [top, bottom];
        } else if ((gray[x] - gray[top]) * rising > 0) top = x;
        else if ((gray[top] - gray[x]) * rising >= enough) {
          at.push(halfway(turn, top));
          [turn, top, rising] = [top, x, -rising];
        }
      }
      if (rising) at.push(halfway(turn, top));
      if (firstDark) at.unshift(-1e6); // the paper goes on past the picture
      if (at.length % 2) at.push(1e6);
      return at;
    };

    /**
     * The pattern nearest to the stripes from place i on, or -1 when none is near. Ink that ran and light that blinds make every bar
     * wider or narrower by the same: `grown` is by how much, in parts.
     */
    const nearest = (at, i, patterns, parts, grown) => {
      const n = patterns[0].length;
      const one = (at[i + n] - at[i]) / parts;
      let [best, least, second] = [-1, 9, 9];
      for (let k = 0; k < patterns.length; k++) {
        let off = 0;
        for (let j = 0; j < n && off < second; j++) off += Math.abs((at[i + j + 1] - at[i + j]) / one - ((i + j) % 2 ? grown : -grown) - patterns[k][j]);
        if (off < least) [best, least, second] = [k, off, least];
        else if (off < second) second = off;
      }
      return least < n * 0.42 && second - least > 0.25 ? best : -1;
    };

    const quiet = (at, from, to, one) => at[from] - at[from - 1] >= QUIET * one && at[to + 1] - at[to] >= QUIET * one;

    /** A shop's number whose first bar begins at place i: two halves of digits between three guards. */
    const shop = (at, i, half) => {
      const end = i + 8 * half + 11;
      if (end + 1 >= at.length) return null;
      const one = (at[end] - at[i]) / (14 * half + 11);
      const middle = i + 3 + 4 * half;
      let [bars, spaces] = [0, 0];
      for (const k of [i, i + 1, i + 2, middle, middle + 1, middle + 2, middle + 3, middle + 4, end - 3, end - 2, end - 1]) {
        const wide = (at[k + 1] - at[k]) / one; // every stripe of a guard is one part
        if (wide < 0.3 || wide > 1.8) return null;
        if (k % 2) bars += wide; else spaces += wide;
      }
      if (!quiet(at, i, end, one)) return null;
      const grown = (bars / 6 - spaces / 5) / 2;
      let code = '';
      let mirrored = '';
      for (let d = 0; d < 2 * half; d++) {
        const from = d < half ? i + 3 + 4 * d : middle + 5 + 4 * (d - half);
        if (Math.abs((at[from + 4] - at[from]) / one - 7) > 1.2) return null;
        let digit = nearest(at, from, d < half ? BOTH : DIGITS, 7, grown);
        if (digit < 0) return null;
        if (d < half) { mirrored += digit > 9 ? 1 : 0; digit %= 10; }
        code += digit;
      }
      const first = FIRST.indexOf(mirrored);
      if (half === 6 ? first < 0 : mirrored !== '0000') return null;
      if (half === 6) code = first + code;
      return proven(code) ? { code, kind: half === 6 ? 'ean_13' : 'ean_8', end } : null;
    };

    /** The letters behind the values of a Code 128, or null for what no label has any use for. */
    const letters = (start, values) => {
      let set = start - START; // 0: A, capitals and control signs. 1: B, all letters. 2: C, two digits at a time
      let once = false;
      let text = '';
      for (const v of values) {
        const now = once ? 1 - set : set;
        once = false;
        if (v === 102) text += text ? '\u001d' : '';
        else if (set === 2) { if (v < 100) text += String(v).padStart(2, '0'); else set = 101 - v; }
        else if (v < 96) text += String.fromCharCode(now === 0 && v > 63 ? v - 64 : v + 32);
        else if (v === 98) once = true;
        else if (v === 99) set = 2;
        else if (v === 100 + set) set = 1 - set;
        else return null;
      }
      return text || null;
    };
    /** A Code 128 whose first bar begins at place i: as long as it likes, a check number before the stop. */
    const label = (at, i) => {
      if (i + 25 >= at.length) return null; // a start, one value, the check number and the stop
      let one = (at[i + 6] - at[i]) / 11;
      if (at[i] - at[i - 1] < QUIET * one) return null;
      const bars = (at[i + 1] - at[i] + at[i + 3] - at[i + 2] + at[i + 5] - at[i + 4]) / one;
      // A and B have four parts of bar, C has six.
      const grown = [(bars - 4) / 3, (bars - 6) / 3].find((g) => Math.abs(g) < 0.5);
      if (grown === undefined) return null;
      const start = nearest(at, i, WIDE, 11, grown);
      if (start < START || start === STOP) return null;
      const values = [];
      for (let k = i + 6; k + 7 < at.length; k += 6) {
        const next = (at[k + 6] - at[k]) / 11;
        if (Math.abs(next / one - 1) > 0.2) return null;
        one = next;
        const v = nearest(at, k, WIDE, 11, grown);
        if (v < 0 || (v >= START && v < STOP)) return null;
        if (v < STOP) { values.push(v); continue; }
        const last = (at[k + 7] - at[k + 6]) / one - grown; // the stop has one bar more, two parts wide
        const check = values.pop();
        if (Math.abs(last - 2) > 0.7 || at[k + 8] - at[k + 7] < QUIET * one || !values.length) return null;
        if (values.reduce((sum, value, n) => sum + value * (n + 1), start) % START !== check) return null;
        const code = letters(start, values);
        return code && { code, kind: 'code_128', end: k + 7 };
      }
      return null;
    };

    /** Every code on a line, read from one end. */
    const along = (at, found) => {
      for (let i = 1; i + 25 < at.length; i += 2) {
        const got = shop(at, i, 6) || shop(at, i, 4) || label(at, i);
        if (got) { found.push(got); i = got.end - 1; }
      }
    };
    const readLine = (gray) => {
      const at = edges(gray);
      const found = [];
      along(at, found);
      if (!found.length) along(at.map((x) => -x).reverse(), found); // it is upside down
      return found;
    };

    /** Undo some of a lens's blur, `wide` pixels of it: three times, what blurring once more takes away is put on. */
    const sharper = (gray, wide) => {
      const n = gray.length;
      let out = gray;
      for (let time = 0; time < TIMES; time++) {
        const was = out;
        out = new Float32Array(n);
        for (let x = 0; x < n; x++) out[x] = was[x] + gray[x] - (was[Math.max(0, x - wide)] + 2 * was[x] + was[Math.min(n - 1, x + wide)]) / 4;
      }
      return out;
    };
    const TIMES = 3;
    /** Twice as many values, the new ones on a curve through four of the old: a stripe may be less than two pixels wide. */
    const finer = (gray) => {
      const out = new Float32Array(2 * gray.length - 1);
      for (let x = 0; x < gray.length; x++) {
        out[2 * x] = gray[x];
        if (x + 1 < gray.length) out[2 * x + 1] = (9 * (gray[x] + gray[x + 1]) - gray[Math.max(0, x - 1)] - gray[Math.min(gray.length - 1, x + 2)]) / 16;
      }
      return out;
    };

    /**
     * The code in a picture, or null. Lines from the middle outwards, across and, for a code held upright, up and down; each is the
     * mean of `thick` rows, which takes noise away. One line can be wrong: a code counts once it is two lines ahead of any other.
     */
    const lookAt = (image, lines, thick, blur) => {
      const { data, width, height } = image;
      const votes = new Map();
      let best = null;
      for (let k = 0; k < 2 * lines; k++) {
        const upright = k % 2 === 1;
        const [n, across] = upright ? [height, width] : [width, height];
        const nth = k >> 1;
        const middle = Math.round(across * (0.5 + (nth % 2 ? 1 : -1) * Math.ceil(nth / 2) * (0.9 / lines)));
        const from = Math.max(0, middle - (thick >> 1));
        const to = Math.min(across, from + thick);
        const gray = new Float32Array(n);
        for (let row = from; row < to; row++) {
          let p = 4 * (upright ? row : row * width);
          const step = upright ? 4 * width : 4;
          for (let x = 0; x < n; x++, p += step) gray[x] += 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
        }
        for (let x = 0; x < n; x++) gray[x] /= to - from;
        for (const { code, kind } of readLine(finer(blur ? sharper(gray, blur) : gray))) {
          const vote = votes.get(kind + code) || { code, kind, lines: 0 };
          vote.lines++;
          votes.set(kind + code, vote);
          if (!best || vote.lines > best.lines) best = vote;
        }
        if (best && [...votes.values()].every((v) => v.lines < best.lines - 1 || (v === best && v.lines > 1))) return best;
      }
      return null;
    };
    const LINES = 15;
    const PASSES = [[3, 0], [11, 1], [11, 2], [11, 3]];
    /** First the lines as they are, then thicker ones with one, two and three pixels of blur undone. */
    const read = (image, lines) => {
      for (const [thick, blur] of PASSES) {
        const got = lookAt(image, lines || LINES, thick, blur);
        if (got) return named(got);
      }
      return null;
    };

    // ── The sheet ──
    const WORDS = {
      title: 'Scan a barcode', close: 'Close', light: 'Light', starting: 'Starting the camera.', aim: 'Hold the code inside the frame.',
      slow: 'Nothing read yet. Hold it flat, a little closer and in good light.',
      no_qr: 'This browser reads barcodes, not QR codes. Your phone’s camera app reads those.',
      none: 'No camera was found on this device.', refused: 'The camera is blocked for this page. Allow it in your browser’s settings, then open this again.',
      frame: 'This window may not use the camera. Open the app in its own tab to scan.', busy: 'Something else is using the camera. Close it, then open this again.', blank: 'The camera gave no picture. Close this, then open it again.',
      insecure: 'The camera works only on a secure page, with an address that begins with https.', old: 'This browser cannot use the camera.',
      type: 'Type the number', enter: 'Enter', empty: 'Type the number under the stripes.', wrong: 'One of the digits looks wrong. Check the number, or press Enter again to use it as it is.',
      picture: 'Use a picture', looking: 'Looking at the picture.', no_code: 'No code was found in that picture. Try a sharper one, from closer.', no_picture: 'That picture could not be opened.',
      read: 'Read: {code}', failed: 'That did not work. Try again.',
    };
    const EVERY = 125;  // ms from one look to the next
    const MISSED = 4;   // looks that read nothing between two that agree: a hand shakes
    const AGAIN = 1500; // ms a code is out of the picture before it counts again
    const SLOW = 8000;  // ms without a code before the sheet says what helps
    const CSS = `dialog.vksc{border-radius:0;position:fixed;inset:0;z-index:80;box-sizing:border-box;inline-size:100%;max-inline-size:none;block-size:100vh;block-size:100dvh;max-block-size:none;margin:0;padding:max(.5rem,env(safe-area-inset-top)) max(1rem,env(safe-area-inset-right)) max(1rem,env(safe-area-inset-bottom)) max(1rem,env(safe-area-inset-left));border:0;overflow:auto;overscroll-behavior:contain;background:var(--vk-scan-bg,#fff);color:var(--vk-scan-fg,#111);font:inherit;text-align:start}
.vksc [hidden]{display:none!important}
.vksc .vksc-in{display:flex;flex-direction:column;gap:.75rem;box-sizing:border-box;inline-size:100%;max-inline-size:40rem;min-block-size:100%;margin:0 auto}
.vksc .vksc-top{display:flex;align-items:center;justify-content:space-between;gap:.5rem}
.vksc h2.vksc-title{margin:0;padding:0;font:inherit;font-size:1.25rem;font-weight:700;line-height:1.3;color:inherit;overflow-wrap:anywhere}
.vksc .vksc-stage{position:relative;flex:1 1 14rem;min-block-size:14rem;max-block-size:36rem;overflow:hidden;border-radius:1rem;background:#111;color:#fff}
.vksc.vksc-off .vksc-stage{flex:none;min-block-size:0;background:none;color:inherit;border:1px solid var(--vk-scan-line,currentColor)}
.vksc.vksc-off :is(video,.vksc-frame){display:none}
.vksc video{position:absolute;inset:0;display:block;inline-size:100%;block-size:100%;max-inline-size:none;object-fit:cover}
.vksc .vksc-frame{position:absolute;inset:0;margin:auto;box-sizing:border-box;inline-size:min(86%,30rem);block-size:min(56%,16rem);border:3px solid #fff;border-radius:.875rem;box-shadow:0 0 0 100vmax rgba(0,0,0,.45)}
.vksc .vksc-frame.vksc-hit{border-color:#4ade80;border-width:6px}
.vksc p.vksc-hint.vksc-hint{position:absolute;inset-inline:0;inset-block-start:0;margin:0;padding:.75rem 1rem;font-size:.9375rem;line-height:1.4;text-align:center;color:inherit;text-shadow:0 1px 3px rgba(0,0,0,.8)}
.vksc.vksc-off p.vksc-hint.vksc-hint{position:static;padding:1.25rem 1rem;font-size:1rem;text-shadow:none}
.vksc p.vksc-note.vksc-note{margin:0;min-block-size:1.5em;font-size:1.0625rem;font-weight:600;line-height:1.5;color:inherit;overflow-wrap:anywhere}
.vksc form.vksc-type{display:flex;flex-wrap:wrap;gap:.375rem .5rem;margin:0;padding:0;border:0}
.vksc label.vksc-label{flex:1 0 100%;margin:0;font-size:1rem;font-weight:600;color:inherit}
.vksc input.vksc-code.vksc-code{all:unset;box-sizing:border-box;flex:1 1 0;min-inline-size:0;block-size:2.875rem;padding-inline:.875rem;border:1px solid var(--vk-scan-line,currentColor);border-radius:.75rem;font:inherit;font-size:max(1rem,16px);color:inherit;-webkit-text-fill-color:currentColor;cursor:text}
.vksc .vksc-b.vksc-b{all:unset;position:relative;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:.5rem;min-inline-size:2.875rem;min-block-size:2.875rem;padding-inline:1.125rem;border:1px solid currentColor;border-radius:.75rem;font:inherit;font-size:1rem;font-weight:600;line-height:1.2;text-align:center;color:inherit;cursor:pointer;-webkit-tap-highlight-color:transparent}
.vksc .vksc-b.vksc-x{flex:none;margin-inline-end:-.75rem;padding:0;border-color:transparent}
.vksc .vksc-b.vksc-light{position:absolute;inset-inline-end:.75rem;inset-block-end:.75rem;background:rgba(0,0,0,.65);color:#fff}
.vksc .vksc-b.vksc-light[aria-pressed="true"]{background:#fff;color:#111}
.vksc .vksc-b input{position:absolute;inset:0;box-sizing:border-box;inline-size:100%;block-size:100%;margin:0;opacity:0;cursor:pointer}
.vksc input.vksc-code.vksc-code:focus-visible,.vksc .vksc-b.vksc-b:focus-visible,.vksc .vksc-b.vksc-b:focus-within{outline:2px solid var(--vk-scan-accent,var(--accent,currentColor));outline-offset:2px}
.vksc .vksc-b.vksc-x.vksc-x:focus-visible{outline-offset:-3px}
.vksc svg{display:block;flex:none;inline-size:1.375rem;block-size:1.375rem;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
@media (prefers-reduced-motion:no-preference){.vksc .vksc-frame{transition:border-color .2s,border-width .2s}}
@media (max-height:30rem) and (min-width:36rem){.vksc .vksc-in{display:grid;grid-template:auto auto auto 1fr/1.2fr 1fr;max-inline-size:none;gap:.5rem 1rem}.vksc .vksc-top{grid-column:1/-1}.vksc .vksc-stage{grid-column:1;grid-row:2/5}.vksc .vksc-in>:is(.vksc-note,.vksc-type,.vksc-pic){grid-column:2;align-self:start}}`;
    const draw = (d) => {
      const NS = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(NS, 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('aria-hidden', 'true');
      svg.appendChild(document.createElementNS(NS, 'path')).setAttribute('d', d);
      return svg;
    };

    /** The browser's own reader and the kinds it knows, or null. One that fails is not asked again. */
    let theirs = null;
    const browsers = () => theirs || (theirs = (async () => {
      try {
        if (!window.BarcodeDetector) return null;
        const formats = (await window.BarcodeDetector.getSupportedFormats()).filter((kind) => ['ean_13', 'upc_a', 'ean_8', 'code_128', 'qr_code'].includes(kind));
        return formats.length ? { formats, tool: new window.BarcodeDetector({ formats }) } : null;
      } catch { return null; }
    })());
    /** What is on the canvas: { code, kind } or null. */
    const see = async (canvas, lines) => {
      const own = await browsers();
      if (own) {
        try {
          const off = ({ boundingBox: b }) => Math.hypot(b.x + b.width / 2 - canvas.width / 2, b.y + b.height / 2 - canvas.height / 2);
          const [first] = (await own.tool.detect(canvas)).sort((a, b) => off(a) - off(b)); // of several, the one in the middle
          const got = first && named({ code: first.rawValue, kind: first.format });
          if (got || ['ean_13', 'ean_8', 'code_128'].every((kind) => own.formats.includes(kind))) return got;
        } catch { theirs = Promise.resolve(null); }
      }
      return read(pen(canvas).getImageData(0, 0, canvas.width, canvas.height), lines);
    };
    const pen = (canvas) => canvas.getContext('2d', { willReadFrequently: true });
    /** A part of a picture or of the video on the canvas, at most `most` pixels long. */
    const put = (canvas, source, [x, y, wide, high], most) => {
      const less = Math.min(1, most / Math.max(wide, high));
      canvas.width = Math.max(1, Math.round(wide * less));
      canvas.height = Math.max(1, Math.round(high * less));
      const to = pen(canvas);
      to.fillStyle = '#fff'; // under a picture one can see through
      to.fillRect(0, 0, canvas.width, canvas.height);
      to.drawImage(source, x, y, wide, high, 0, 0, canvas.width, canvas.height);
    };
    const load = async (file) => {
      try { return await createImageBitmap(file); } catch { /* not in this browser, or a kind of file only an <img> opens */ }
      const url = URL.createObjectURL(file);
      try {
        const img = new Image();
        img.src = url;
        await img.decode();
        return img;
      } finally { URL.revokeObjectURL(url); }
    };

    let shown = null; // the sheet that is open
    let serial = 0;
    const open = (options) => {
      if (shown) shown.close();
      const o = Object.assign({}, WORDS, options);
      kit.css('vk-scan-css', CSS);
      const id = `vksc-${++serial}`;
      const before = document.activeElement;
      const sheet = kit.el('dialog', 'vksc');
      const inside = kit.el('div', 'vksc-in');
      const top = kit.el('div', 'vksc-top');
      const title = Object.assign(kit.el('h2', 'vksc-title', o.title), { id: `${id}-title` });
      const shut = Object.assign(kit.el('button', 'vksc-b vksc-x'), { type: 'button' });
      const stage = kit.el('div', 'vksc-stage');
      const video = Object.assign(kit.el('video'), { muted: true, playsInline: true, autoplay: true });
      const frame = kit.el('div', 'vksc-frame');
      const hint = kit.el('p', 'vksc-hint');           // the camera's state
      const light = Object.assign(kit.el('button', 'vksc-b vksc-light', o.light), { type: 'button', hidden: true });
      const note = Object.assign(kit.el('p', 'vksc-note'), { id: `${id}-note` }); // what came of a code, typed, read or in a picture
      const form = kit.el('form', 'vksc-type');
      const label = Object.assign(kit.el('label', 'vksc-label', o.type), { htmlFor: `${id}-code` });
      const field = Object.assign(kit.el('input', 'vksc-code'), { id: `${id}-code`, type: 'text', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, enterKeyHint: 'done', maxLength: 100 });
      const enter = Object.assign(kit.el('button', 'vksc-b', o.enter), { type: 'submit' });
      const picture = kit.el('label', 'vksc-b vksc-pic', o.picture);
      const file = Object.assign(kit.el('input'), { type: 'file', accept: 'image/*' });
      sheet.setAttribute('aria-labelledby', title.id);
      shut.setAttribute('aria-label', o.close);
      video.setAttribute('playsinline', ''); // an iPhone fills the screen with the video without it
      video.setAttribute('aria-hidden', 'true');
      for (const line of [hint, note]) line.setAttribute('role', 'status');
      field.setAttribute('aria-describedby', note.id);
      light.setAttribute('aria-pressed', 'false');
      shut.append(draw('M6 6l12 12M18 6L6 18'));
      light.prepend(draw('M13 2L4 14h7l-1 8 9-12h-7z'));
      top.append(title, shut);
      stage.append(video, frame, hint, light);
      form.append(label, field, enter);
      picture.append(file);
      inside.append(top, stage, note, form, picture);
      sheet.append(inside);

      const canvas = document.createElement('canvas');
      const seen = new Map(); // each code, and when it was last in the picture
      let stream = null;
      let turn = 0;    // counts the starts and stops: what comes from before one is dropped
      let timer = 0;
      let last = '';   // the code read last, while it may still be in the picture
      let taken = 0;   // when the picture it was read in was taken
      let empty = 0;   // looks since then that read nothing
      let since = 0;   // when the camera came on, or read its last code
      let told = 0;    // counts what `note` was told: an older answer is not shown over a newer one
      const say = (line, text) => { if (line.textContent !== text) line.textContent = text; };
      const tell = (text) => { say(note, text); return ++told; };

      const call = async (code, kind, ...typed) => {
        if (navigator.vibrate) navigator.vibrate(60);
        if (!o.many) close();
        const mine = tell('');
        let text;
        try {
          const answer = o.found && o.found(code, kind, ...typed);
          if (answer && typeof answer.then === 'function') say(note, o.read.replace('{code}', () => code)); // until it has come
          text = await answer;
        } catch (err) {
          // The app's own words when it said some (kit.send does), not those of a mistake in the code.
          const own = err && err.name === 'Error' && err.message;
          if (!own || !o.many) console.error('[vk-features] scan:', err);
          text = own || o.failed;
        }
        if (mine === told) say(note, text === undefined || text === null ? o.read.replace('{code}', () => code) : String(text));
      };
      /** Is it only still there? From the end of the look that read it to this picture, so a slow look is not a time without it. */
      const still = (code, at) => at - (seen.get(code) || 0) < AGAIN;
      /** A code the camera read, in a picture of that time. */
      const hit = ({ code, kind }, at) => {
        const counted = still(code, at);
        since = Date.now();
        seen.set(code, since);
        if (counted) return;
        say(hint, o.aim);
        frame.classList.add('vksc-hit');
        setTimeout(() => frame.classList.remove('vksc-hit'), 400);
        call(code, kind);
      };

      const stop = () => {
        turn++;
        clearTimeout(timer);
        last = '';
        if (stream) for (const track of stream.getTracks()) track.stop();
        stream = null;
        video.srcObject = null;
        light.hidden = true;
        light.setAttribute('aria-pressed', 'false');
      };
      const without = (text) => { stop(); sheet.classList.add('vksc-off'); say(hint, text); };
      const look = async (mine) => {
        const began = Date.now();
        const [w, h] = [video.videoWidth, video.videoHeight];
        if (w && h) {
          // The video fills the stage and is cut at its edges. Looked at is what lies in the frame, and a little around it.
          const [box, aim] = [stage.getBoundingClientRect(), frame.getBoundingClientRect()];
          const scale = Math.max(box.width / w, box.height / h) || 1;
          const [wide, high] = [Math.min(w, 1.15 * aim.width / scale) || w, Math.min(h, 1.15 * aim.height / scale) || h];
          let got = null;
          try {
            put(canvas, video, [(w - wide) / 2, (h - high) / 2, wide, high], 1000);
            got = await see(canvas);
          } catch { /* no picture at this moment: the next look */ }
          if (mine !== turn) return;
          // Two looks have to agree, with not much between them: few that read nothing, and little time.
          if (got && ((got.code === last && began - taken < AGAIN) || still(got.code, began))) hit(got, began);
          empty = got ? 0 : empty + 1;
          if (got) [last, taken] = [got.code, began];
          else if (empty > MISSED) last = '';
          if (mine !== turn) return; // it was the one, and the sheet is closed
          if (Date.now() - since > SLOW) say(hint, `${o.slow}${await qr()}`);
          if (mine !== turn) return;
        }
        timer = setTimeout(look, Math.max(20, EVERY - (Date.now() - began)), mine);
      };
      /** The sentence for a browser that reads no QR codes, or nothing. */
      const qr = async () => { const own = await browsers(); return own && own.formats.includes('qr_code') ? '' : ` ${o.no_qr}`; };

      const start = async () => {
        stop();
        const mine = turn;
        sheet.classList.remove('vksc-off');
        say(hint, o.starting);
        const media = navigator.mediaDevices;
        if (!media || !media.getUserMedia) { without(window.isSecureContext === false ? o.insecure : o.old); return; }
        let got;
        try {
          got = await media.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
        } catch (err) {
          if (mine !== turn) return;
          const why = String(err && err.name);
          without(/NotAllowed|Security/.test(why) ? (window.top !== window ? o.frame : o.refused) : /NotFound|Overconstrained/.test(why) ? o.none : o.busy);
          return;
        }
        if (mine !== turn) { for (const track of got.getTracks()) track.stop(); return; } // closed while the browser asked
        stream = got;
        const [track] = got.getVideoTracks();
        track.addEventListener('ended', () => { if (mine === turn) without(o.busy); }); // a call came in, or it was unplugged
        video.srcObject = got;
        let plays = true;
        try { await video.play(); } catch { plays = false; } // the sheet was closed, or the browser does not let it
        if (mine !== turn) return;
        if (!plays) { without(o.blank); return; }
        light.hidden = !(track.getCapabilities && track.getCapabilities().torch);
        since = Date.now();
        say(hint, o.aim);
        look(mine);
      };
      const shift = () => { if (document.hidden) stop(); else if (!stream) start(); };

      const close = () => {
        if (shown !== me) return;
        shown = null;
        told++;
        stop();
        document.removeEventListener('visibilitychange', shift);
        window.removeEventListener('pageshow', shift);
        if (sheet.open && sheet.close) sheet.close();
        sheet.remove();
        if (before && before.isConnected && before.focus) before.focus({ preventScroll: true });
      };
      const me = { close, stop };

      shut.addEventListener('click', close);
      sheet.addEventListener('cancel', (event) => { if (event.target === sheet) { event.preventDefault(); close(); } }); // Esc, and Back on Android; the file window has a `cancel` too
      sheet.addEventListener('close', close);
      light.addEventListener('click', async () => {
        const on = light.getAttribute('aria-pressed') !== 'true';
        try {
          await stream.getVideoTracks()[0].applyConstraints({ advanced: [{ torch: on }] });
          light.setAttribute('aria-pressed', String(on));
        } catch { light.hidden = true; }
      });
      let sure = null; // the number that was said to look wrong: entered once more, it is a label of one's own
      field.addEventListener('input', () => { sure = null; if (field.getAttribute('aria-invalid')) { field.removeAttribute('aria-invalid'); tell(''); } });
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        event.stopPropagation();
        const right = tidy(field.value);
        const text = oneLine(field.value);
        // Spaces between digits are for the eye. A hyphen is in the stripes as well.
        const code = right || (field.value === sure && (/^[\d ]+$/.test(text) ? text.replace(/ /g, '') : text));
        if (!code) {
          const some = field.value.trim();
          tell(some ? o.wrong : o.empty);
          sure = some ? field.value : null;
          field.setAttribute('aria-invalid', 'true');
          field.focus();
          return;
        }
        field.value = '';
        sure = null;
        field.removeAttribute('aria-invalid');
        call(code, right && /^\d+$/.test(code) && { 8: 'ean_8', 12: 'upc_a', 13: 'ean_13' }[code.length] || 'typed', text);
      });
      file.addEventListener('change', async () => {
        const [chosen] = file.files;
        file.value = ''; // so the same one can be chosen again
        if (!chosen) return;
        const mine = tell(o.looking);
        let text;
        try {
          const source = await load(chosen);
          const whole = [0, 0, source.naturalWidth || source.width, source.naturalHeight || source.height];
          const paper = document.createElement('canvas');
          let got = null;
          for (const most of [1000, 2000]) { // small first; a code that is a small part of a big picture needs more
            put(paper, source, whole, most);
            got = await see(paper, 4 * LINES);
            if (mine !== told) return;
            if (got) { call(got.code, got.kind); return; }
          }
          text = `${o.no_code}${await qr()}`;
        } catch { text = o.no_picture; }
        if (mine === told) tell(text);
      });

      shown = me;
      document.addEventListener('visibilitychange', shift);
      window.addEventListener('pageshow', shift);
      document.body.appendChild(sheet);
      kit.paint(sheet, '--vk-scan-bg', '--vk-scan-fg');
      if (sheet.showModal) sheet.showModal(); else { sheet.setAttribute('open', ''); shut.focus(); }
      if (!document.hidden) start();
      return { close };
    };
    // Whoever comes next does not find the camera on; nor does the page after this one.
    document.addEventListener('vk-reset', () => { if (shown) shown.close(); });
    window.addEventListener('popstate', () => { if (shown) shown.close(); });
    window.addEventListener('pagehide', () => { if (shown) shown.stop(); });

    window.vkScan = { open, read, tidy };
    kit.done();
  } catch (err) {
    console.error('[vk-features] scan:', err);
  }
})();
