// export, the page side: a list out as a spreadsheet (CSV) or a PDF, and rows in
// from a spreadsheet. No server part: the file is made on the person's device from
// data the page already has or may read.
//
// Columns are the same for all three. A column is a key, or
//   { key, label, type, format, value, required, aliases, check }
//   type    'text' (default), 'number', or 'date' ('YYYY-MM-DD' text or a Date)
//   value   (row) => what to write, when it is not row[key]              (out only)
//   format  how the PDF shows it, Intl options: { style: 'currency', currency: 'EUR' }
//   required, aliases (other headings it matches), check (value, row) => 'what is wrong' or ''   (in only)
//   A repeat inside the file: check (value, row, before) also gets the rows of this file already read as good
//   before this one, a list to look in and leave as it is:
//     check: (name, row, before) => (before.some((r) => r.name === name) ? 'This name is in the file twice' : '')
//
// From the app's own code (call these from a tap):
//   vkExport.csv(rows, { name, columns })   a spreadsheet file for Excel, Numbers, Google Sheets
//   vkExport.pdf({ title, note, columns, rows, totals, name })   an A4 or Letter table. totals is one
//       row object (or a list of them) drawn bold at the end. The text in the PDF is a picture: every
//       script and emoji comes out right, but it cannot be searched or copied. Up to 2000 rows, 120 pages.
//   vkExport.pick({ columns, onRows, title })   the person chooses a CSV, checks what was read, then
//       presses Add. Nothing is saved before that, and onRows(rows) is what saves: the app's own code.
//       Throw an Error from it to show its message. Resolves to { added, skipped }, or null if closed.
//       Every row counts as added. An app that leaves some out (a repeat) returns how many it did add
//       from onRows, as { added: 3 }: that number is said, and the rest count as skipped.
//   vkExport.forget()   call it when the person changes: a sign-out, another account, an account deleted.
//       A dialog that is open goes for good with the rows or the file in it, also while rows are being
//       added (pick resolves to null), and what was still on its way opens and says nothing. An onRows that
//       has begun runs on: send whose rows they are with them, and let the server refuse another person's.
//
// In the page with no code:
//   <button type="button" data-vk="export" data-from="/api/items" data-columns="text:Item, createdAt:Added:date"
//           data-name="items" data-format="pdf" data-title="My items">Download</button>
//   data-from is a JSON address that answers a list, or an object holding one (data-at names which).
//   It is read with the signed-in session, so it has to be an address of this app. An app that sends a
//   header of its own calls csv() or pdf().
//
// Words: it speaks the page's language by itself (words/<code>.json). To say a line your own way, pass
// words: { cancel: '...' } to a call, or set vkExport.words once (the keys are WORDS below). An open window keeps those
// when the page's language changes: for a line in each language use window.vkWords.
// Look: CSS variables --vk-export-bg, -fg, -border, -accent, -on-accent.
//
// Example 1, money:
//   const columns = [{ key: 'day', label: 'Date', type: 'date', required: true }, { key: 'what', label: 'What' },
//     { key: 'amount', label: 'Amount', type: 'number', required: true, format: { style: 'currency', currency: 'USD' } }];
//   csvButton.onclick = () => vkExport.csv(expenses, { name: 'expenses', columns });
//   pdfButton.onclick = () => vkExport.pdf({ title: 'Expenses', columns, rows: expenses,
//     totals: { what: 'Total', amount: expenses.reduce((sum, e) => sum + e.amount, 0) } });
// Example 2, flashcards from a spreadsheet:
//   importButton.onclick = () => vkExport.pick({
//     columns: [{ key: 'front', label: 'Front', aliases: ['question'], required: true }, { key: 'back', label: 'Back', required: true }],
//     onRows: async (rows) => { for (const card of rows) await api('POST', '/api/cards', card); render(); },
//   });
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

    const t = kit.words('export');
    /** Whether the page is written from the right: read when it is asked, for the language can turn. */
    const fromRight = () => Boolean(document.body) && getComputedStyle(document.body).direction === 'rtl';
    /** Every character Unicode writes from the right, its two marks (U+061C, U+200F) too. */
    const FROM_RIGHT = /[\u0590-\u08ff\u200f\ufb1d-\ufdff\ufe70-\ufeff\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;
    /** A name inside a line. On a page written from the right it stands by itself, or the marks of a Latin one land on its other side. */
    const alone = (text) => (fromRight() || FROM_RIGHT.test(text) ? `\u2068${text}\u2069` : text);
    const unmarked = (text) => String(text).replace(/[\u202a-\u202e\u2066-\u2069]/g, ''); // a mark that turns text would end it early
    const apart = (name) => alone(unmarked(name));
    /** Why a row is refused: a whole line, which may hold a name set apart. Any other mark in it, from an app's own words, takes them all out. */
    const reason = (line) => {
      const rest = line.replace(/\u2068([^\u2066-\u2069]*)\u2069/g, '$1');
      return unmarked(rest) === rest ? alone(line) : apart(line);
    };
    // The English of a count reads the same for every number. Other languages have a form for each.
    const WORDS = {
      download: () => t('Download'), share: () => t('Share or save'), close: () => t('Close'), cancel: () => t('Cancel'), fileReady: () => t('Your file is ready'),
      saved: (v) => t('Downloading {name}', v), inFrame: () => t('If nothing is saved, open the app in its own tab.'),
      blocked: () => t('This preview cannot save files. Open the app in its own tab and try again.'),
      shareFailed: () => t('Sharing did not work here. Use Download.'), nothing: () => t('There is nothing to export yet.'),
      loadFailed: () => t('The list could not be read. Try again.'), making: (v) => t('Making page {n} of {total}…', { n: String(v.n), total: v.total }), page: (v) => `${v.n} / ${v.total}`,
      pdfRows: (v) => t('A PDF holds up to {n} rows. Use the spreadsheet for a longer list.', v), pdfPages: (v) => t('This list would fill more than {n} pages. Use the spreadsheet for it.', v),
      pdfFailed: () => t('The PDF could not be made on this device.'), yes: () => t('TRUE'), no: () => t('FALSE'),
      title: () => t('Add from a spreadsheet'), choose: () => t('Choose a file'), skip: () => t('Leave out'), adding: () => t('Adding…'),
      help: () => t('Choose a CSV file. In Excel, Numbers or Google Sheets, save or export the sheet as CSV. The first row holds the headings.'),
      ready: (v) => t({ one: 'Rows to add: {n}.', other: 'Rows to add: {n}.' }, v), bad: (v) => t({ one: 'Rows that cannot be added: {n}.', other: 'Rows that cannot be added: {n}.' }, v),
      row: (v) => t('Row {n}: {why}', { n: String(v.n), why: v.why }), more: (v) => t({ one: 'More rows with problems: {n}.', other: 'More rows with problems: {n}.' }, v), // a row's number as the spreadsheet has it
      need: (v) => t('Choose which column is {column}.', v), twice: (v) => t('More than one column could be {column}. Check that the right one is chosen.', v),
      empty: (v) => t('{column} is empty', v), long: () => t('It has more values than headings'),
      notNumber: (v) => t('{column} is not a number', v), notDate: (v) => t('{column} is not a date', v),
      add: (v) => t({ one: 'Add rows ({n})', other: 'Add rows ({n})' }, v), added: (v) => t({ one: 'Rows added: {n}.', other: 'Rows added: {n}.' }, v),
      failed: () => t('That did not work. Check what was added, then try again.'),
      excel: () => t('This is an Excel or Numbers file. Save or export it as CSV, then choose that file.'),
      notText: () => t('This file could not be read. Choose a CSV file.'), tooBig: () => t('This file is too big. The most is 5 MB.'),
      tooMany: (v) => t('This file has more than {n} rows. Split it into smaller files.', v), tooWide: () => t('This file has too many columns. Keep only the ones you need, then choose it again.'), noRows: () => t('There are no rows under the headings.'),
    };
    const MAX_BYTES = 5 * 1024 * 1024;
    const MAX_IN = 5000;          // rows one file may add
    const MAX_COLS = 200;         // columns in it
    const MAX_CELLS = 250000;     // and cells in all
    const MAX_PDF = 2000;         // rows one PDF holds, totals included
    const MAX_PAGES = 120;        // and pages: each is a picture kept in memory until the file is made
    const api = { words: {} };
    let serial = 0;
    let people = 0;               // one more at each forget(): what was begun before it shows and says nothing

    /**
     * A line by its name: the app's own word for it, else ours in the page's language of now. What is put in it stands by itself: a name, or why a row is refused.
     * The app's words are read once, when it calls us.
     */
    const wordsFor = (o) => {
      const own = Object.assign({}, api.words, o && o.words);
      const word = (key, given) => {
        const vars = given && Object.fromEntries(Object.entries(given).map(([k, v]) => [k, k === 'why' ? reason(v) : k === 'name' || k === 'column' ? apart(v) : v]));
        if (own[key] === undefined) return WORDS[key](vars);
        own[key] = String(own[key]); // once: the line is said again when the language changes, and it is the app's own code
        return own[key].replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? vars[k] : m));
      };
      return word;
    };
    /** The page's language, as its words go by it; the browser's own for a page that names none. */
    const lang = () => (document.documentElement.lang.trim() ? kit.lang() : navigator.language || 'en');
    const locale = () => (document.documentElement.lang.trim() ? kit.locale() : lang());
    const columnsOf = (columns, rows) => {
      let list = columns;
      if (!list || !list.length) {
        const keys = new Set();
        for (const row of rows || []) for (const [k, v] of Object.entries(row || {})) if (v === null || typeof v !== 'object') keys.add(k);
        list = [...keys];
      }
      return list.map((c, at) => {
        const col = typeof c === 'string' ? { key: c } : Object.assign({}, c);
        if (col.key === undefined) col.key = at;
        return Object.assign(col, { at, label: String(col.label === undefined ? col.key : col.label) });
      });
    };
    const two = (n) => String(n).padStart(2, '0');
    const PLAIN = /^-?(0|[1-9]\d{0,14})(\.\d+)?$/;
    /** What one cell holds: { n: number }, { d: 'YYYY-MM-DD' or with ' HH:MM' } or { t: text }. */
    const cell = (col, row) => {
      let v = col.value ? col.value(row) : row && row[Array.isArray(row) ? col.at : col.key];
      if (v === null || v === undefined || v === '') return { t: '' };
      const given = v;
      if (col.type === 'date') {
        if (typeof v === 'number' || /^\d{4}-\d\d-\d\dT/.test(v)) v = new Date(v); // a moment: its day where the person is
        else if (/^\d{4}-\d\d-\d\d$/.test(v)) return { d: v };
      }
      if (v instanceof Date) {
        const year = v.getFullYear();
        if (!(year >= 0 && year <= 9999)) return { t: String(given) }; // not a date, or none that four digits can write: as it is
        const time = col.type !== 'date' && (v.getHours() || v.getMinutes()) ? ` ${two(v.getHours())}:${two(v.getMinutes())}` : '';
        return { d: `${String(year).padStart(4, '0')}-${two(v.getMonth() + 1)}-${two(v.getDate())}${time}` };
      }
      if (typeof v === 'number') return Number.isFinite(v) ? { n: v } : { t: '' };
      if (typeof v === 'boolean') return { t: v ? 'TRUE' : 'FALSE', is: v }; // in a spreadsheet as programs write it, in a PDF as a word
      const text = (Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v)).replace(/\r\n?/g, '\n');
      return col.type === 'number' && PLAIN.test(text) ? { n: Number(text) } : { t: text };
    };

    // ── Spreadsheet text ────────────────────────────────────────────────────
    // Excel splits on ';' where the decimal mark is a comma, and on ',' elsewhere: the device's own setting.
    const separator = () => (new Intl.NumberFormat(navigator.language || lang()).format(1.5).includes(',') ? ';' : ',');
    const FORMULA = /^'*[=+\-@\t\r\n＝＋－＠]/;       // would run as a formula: an apostrophe in front stops it
    const NEGATIVE = /^-\d+([.,]\d+)?$/;               // a plain negative number stays one
    const CODE = /^(0\d+|\d{16,})$/;                   // leading zeros or too long for a number: a tab keeps it as text
    // A program that splits on another mark would start a new cell or line inside ours: an unseen
    // character in front of a formula sign there keeps that one harmless too.
    const INSIDE = /([;,\t\n][ "]*)(?=\u200b*[=+\-@＝＋－＠])/g;
    /** Text made harmless. unguard() gives back exactly what went in, whatever it was. */
    const guard = (text) => (CODE.test(text) ? `\t${text}` : FORMULA.test(text) && !NEGATIVE.test(text) ? `'${text}` : text).replace(INSIDE, '$1\u200b');
    const unguard = (v) => (/^'+[=+\-@\t\r\n＝＋－＠]/.test(v) ? v.slice(1) : v.replace(/^\t(?=(0\d+|\d{16,})$)/, ''))
      .replace(/([;,\t\n][ "]*)\u200b(?=\u200b*[=+\-@＝＋－＠])/g, '$1');
    // Unseen characters at the end of the last heading: this file was guarded here, so reading it back may
    // undo that. In any other file an apostrophe or a tab in front is the person's own, and stays.
    const MARK = '\u2060\u200b\u2060';
    const TWO_WAYS = /^-?[1-9]\d{0,2}[.,]\d{3}$/; // 1.234 is 1,234 in another country
    /** ',' and ';' tell a reader which decimal mark the numbers have. One column has neither, and a mark of the app's
     *  own tells nothing (`unsaid`): there 1.2340 can be read one way only, and a comma in it is in quotes, or a
     *  program that splits on commas makes two columns of it. */
    const field = (c, sep, unsaid) => {
      if ('n' in c) {
        const n = sep === ';' ? String(c.n).replace('.', ',') : String(c.n);
        if (!unsaid) return n;
        const sure = TWO_WAYS.test(n) ? `${n}0` : n;
        return sure.includes(',') ? `"${sure}"` : sure;
      }
      if ('d' in c) return c.d;
      return `"${(guard(c.t) + (c.mark || '')).replace(/"/g, '""')}"`;
    };

    /** So is text in a column of numbers: 1,234 goes out as the number it is on this device. */
    const settled = (col, c, comma) => {
      const n = col.type === 'number' && 't' in c ? toNumber(c.t, comma) : null;
      return n !== null && n !== toNumber(c.t, !comma) ? { n } : c;
    };

    // ── Getting the file to the person ──────────────────────────────────────
    const button = (cls, onClick) => {
      const b = kit.el('button', cls);
      b.type = 'button';
      b.addEventListener('click', onClick);
      return b;
    };
    /**
     * A dialog of ours. Esc and close() take it off the page; `closed` resolves then. Set .busy to hold Esc. saying(put) draws
     * now, and again when the page's language changes; put(node, text) does that with a text, which is a function like the title.
     */
    const dialog = (word, title) => {
      const line = 'var(--vk-export-border,var(--border,rgba(128,128,128,.4)))';
      const paper = 'var(--vk-export-bg,var(--card,Canvas))';
      kit.css('vk-export-css', `.vk-export{box-sizing:border-box;inline-size:min(34rem,calc(100% - 1.5rem));max-block-size:calc(100% - 1.5rem);overflow:auto;margin:auto;padding:1.25rem;border:1px solid ${line};border-radius:16px;background:${paper};color:var(--vk-export-fg,var(--fg,var(--vk-export-page-fg,CanvasText)));font:inherit;text-align:start}
.vk-export::backdrop{background:rgba(0,0,0,.55)}.vk-export h2{margin:0 0 .75rem;font:inherit;font-size:1.2em;font-weight:700}.vk-export p{margin:.5rem 0;overflow-wrap:anywhere}
.vk-export-bar{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:.5rem;margin-block-start:1rem}
.vk-export button,.vk-export a[download],.vk-export-file{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;inline-size:auto;min-inline-size:44px;min-block-size:44px;margin:0;padding:.5rem 1.125rem;border:1px solid ${line};border-radius:999px;background:none;color:inherit;font:inherit;font-weight:600;text-decoration:none;cursor:pointer}
.vk-export .vk-export-main{border-color:transparent;background:var(--vk-export-accent,var(--accent,#1d4ed8));color:var(--vk-export-on-accent,var(--on-accent,#fff))}
.vk-export button:disabled{opacity:.5;cursor:default}.vk-export [hidden]{display:none}
.vk-export-file{position:relative}.vk-export-file input{position:absolute;inset:0;inline-size:100%;block-size:100%;opacity:0;cursor:pointer}.vk-export-file:focus-within{outline:2px solid;outline-offset:2px}
.vk-export-map label{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.5rem;margin:.5rem 0;color:inherit}
.vk-export select{box-sizing:border-box;inline-size:auto;min-inline-size:11rem;max-inline-size:100%;min-block-size:44px;margin:0;padding:0 .5rem;border:1px solid ${line};border-radius:10px;background:${paper};color:inherit;font:inherit;font-size:max(16px,1em)}
.vk-export ul{margin:.5rem 0;padding-inline-start:1.25rem}.vk-export-table{overflow:auto}.vk-export table{inline-size:100%;border-collapse:collapse;font-size:.875em}
.vk-export th,.vk-export td{max-inline-size:14rem;overflow:hidden;padding:.375rem .5rem;border-block-end:1px solid ${line};text-align:start;text-overflow:ellipsis;white-space:nowrap}`);
      const box = kit.el('dialog', 'vk-export');
      const head = kit.el('h2');
      const name = kit.el('bdi'); // a title can be what a person typed
      head.id = `vk-export-${++serial}`;
      box.setAttribute('aria-labelledby', head.id);
      const d = { box, body: kit.el('div'), bar: kit.el('div', 'vk-export-bar'), busy: false };
      let gone;
      let shut = false;
      d.closed = new Promise((r) => { gone = r; });
      const drawings = [];
      d.saying = (put) => { put(); drawings.push(put); };
      d.put = (node, text) => { d.saying(() => { node.textContent = text(); }); return node; };
      box.addEventListener('vk-turned', () => drawings.forEach((put) => put()));
      head.append(d.put(name, title));
      d.close = () => {
        if (shut) return;
        shut = true; // and not "off the page": an app may close it and take it away itself, and `closed` resolves then too
        if (box.open && box.close) box.close();
        box.remove();
        gone();
      };
      // The page may close it too, at a sign-out: `open` goes at once, and the browser tells of it (`close`) a moment later.
      d.over = () => !box.isConnected || !box.hasAttribute('open');
      box.addEventListener('cancel', (e) => { e.preventDefault(); if (!d.busy) d.close(); });
      // A second Esc can close it past `cancel`: while rows are being saved it comes back.
      box.addEventListener('close', () => { if (!d.busy) d.close(); else if (box.isConnected && !box.open) box.showModal(); });
      box.addEventListener('vk-forget', () => { d.busy = false; d.close(); }); // the person changed: it never comes back
      box.append(head, d.body, d.bar);
      // For a page that names its colors its own way: the text stays the page's, so it reads on its --card.
      box.style.setProperty('--vk-export-page-fg', getComputedStyle(document.body).color);
      document.body.appendChild(box);
      if (box.showModal) box.showModal(); else box.setAttribute('open', '');
      return d;
    };
    const fileName = (name, ext) => `${unmarked(name || '').replace(/[\u061c\u200e\u200f]/g, '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim().slice(0, 80) || 'export'}.${ext}`;
    /** A computer downloads at once. A phone shares, and a frame may block: both get buttons to press. */
    const deliver = (word, blob, name) => {
      // A sandboxed frame has no origin of its own, and the browser drops its downloads without a word.
      if (window.origin === 'null') {
        const d = dialog(word, () => word('fileReady'));
        d.body.append(d.put(kit.el('p'), () => word('blocked')));
        d.bar.append(d.put(button('', d.close), () => word('close')));
        return d.closed;
      }
      let framed = true;
      try { framed = window.top !== window; } catch { /* another site's frame */ }
      const phone = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
      const url = URL.createObjectURL(blob);
      const later = () => setTimeout(() => URL.revokeObjectURL(url), 60000);
      const link = kit.el('a', 'vk-export-main', word('download'));
      link.href = url;
      link.download = name;
      if (!phone && !framed) {
        document.body.appendChild(link);
        link.click();
        link.remove();
        later();
        kit.say(word('saved', { name }));
        return Promise.resolve();
      }
      const d = dialog(word, () => word('fileReady'));
      const note = kit.el('p');
      let noted = framed ? 'inFrame' : '';
      d.put(note, () => (noted ? word(noted) : ''));
      note.setAttribute('role', 'status');
      const called = kit.el('p');
      called.append(kit.el('bdi', '', name)); // it reads its own way, whichever way the page does
      d.body.append(called, note);
      let file = null;
      try { file = new File([blob], name, { type: blob.type }); } catch { /* no File here: the link */ }
      if (phone && file && navigator.canShare && navigator.canShare({ files: [file] })) {
        link.className = '';
        d.bar.append(d.put(button('vk-export-main', () => navigator.share({ files: [file] }).then(d.close, (err) => {
          if (!err || err.name !== 'AbortError') note.textContent = word(noted = 'shareFailed'); // AbortError: they closed the sheet
        })), () => word('share')));
      }
      d.bar.append(d.put(link, () => word('download')), d.put(button('', d.close), () => word('close')));
      d.bar.firstChild.focus();
      return d.closed.then(later);
    };

    const csv = (rows, o = {}) => {
      const word = wordsFor(o);
      const cols = columnsOf(o.columns, rows);
      if (!cols.length) { kit.say(word('nothing'), true); return Promise.resolve(); }
      const sep = o.separator || separator();
      const unsaid = cols.length === 1 || !/^[,;]$/.test(sep);
      const read = (c, row) => (unsaid ? settled(c, cell(c, row), separator() === ';') : cell(c, row));
      const cells = [cols.map((c) => ({ t: c.label })), ...(rows || []).map((r) => cols.map((c) => read(c, r)))];
      if (cells.some((line) => line.some((c) => 't' in c && guard(c.t) !== c.t))) cells[0][cols.length - 1].mark = MARK;
      const lines = cells.map((line) => line.map((c) => field(c, sep, unsaid)));
      const text = `\ufeff${lines.map((l) => l.join(sep)).join('\r\n')}\r\n`; // the mark tells Excel it is UTF-8
      return deliver(word, new Blob([text], { type: 'text/csv;charset=utf-8' }), fileName(o.name, 'csv'));
    };

    // ── PDF: each page is drawn on a canvas, so the browser shapes every script ──
    const LETTER = ['US', 'CA', 'MX', 'PH', 'CL', 'CO', 'VE', 'CR', 'GT', 'PA', 'DO', 'PR', 'SV', 'NI', 'HN'];
    const RTL_FIRST = /^[^\p{L}]*[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}]/u;
    const M = 40, LINE = 14, PAD = 4, SIDE = 6, SCALE = 2, MAX_LINES = 24; // points; 2 canvas pixels a point is 144 dpi
    const pause = (ms) => new Promise((r) => setTimeout(r, ms || 0));
    const paperSize = () => {
      let region = '';
      try {
        const page = new Intl.Locale(lang());
        const own = new Intl.Locale(navigator.language || 'en');
        region = page.region || (own.language === page.language && own.region) || page.maximize().region;
      } catch { /* A4 */ }
      return LETTER.includes(region) ? [612, 792] : [595.28, 841.89];
    };
    /** A cell as a reader sees it, in the page's language. */
    const shown = (col, c) => {
      try {
        if ('n' in c) return (col.nf || (col.nf = new Intl.NumberFormat(locale(), col.format || { maximumFractionDigits: 6 }))).format(c.n);
        if ('d' in c) {
          const time = c.d.length > 10;
          const how = col.format || (time ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' });
          return new Intl.DateTimeFormat(locale(), Object.assign({}, how, { timeZone: 'UTC' })).format(new Date(`${c.d.slice(0, 10)}T${c.d.slice(11) || '00:00'}Z`));
        }
      } catch { /* options Intl does not take: as written */ }
      return String('n' in c ? c.n : 'd' in c ? c.d : c.t);
    };
    const graphemes = (text) => (Intl.Segmenter ? Array.from(new Intl.Segmenter().segment(text), (s) => s.segment) : Array.from(text));
    /** The lines a text takes in a width. Of more than `most`, the last one is an ellipsis. */
    const wrap = (ctx, value, width, most = MAX_LINES) => {
      const wide = (s) => ctx.measureText(s).width > width;
      const lines = [];
      for (const para of value.split('\n')) {
        if (lines.length > most) break;
        if (!wide(para)) { lines.push(para); continue; }
        let line = '';
        for (const word of para.split(/(\s+)/)) {
          if (lines.length > most) break;
          if (!wide(line + word)) { line += word; continue; }
          if (line.trim()) lines.push(line.trimEnd());
          line = '';
          if (!word.trim()) continue;
          if (!wide(word)) { line = word; continue; }
          for (const ch of graphemes(word)) { // a word wider than its column, and text with no spaces
            if (line && wide(line + ch)) { lines.push(line); line = ''; if (lines.length > most) break; }
            line += ch;
          }
        }
        if (line.trim()) lines.push(line.trimEnd());
      }
      return lines.length > most ? [...lines.slice(0, most - 1), '…'] : lines;
    };
    /** A small PDF of one picture a page, written by hand. Every string in it is ASCII, so length is bytes. */
    const pdfFile = (title, W, H, pw, ph, images) => {
      const parts = [];
      const offsets = [];
      let at = 0;
      const put = (x) => { parts.push(x); at += typeof x === 'string' ? x.length : x.size; };
      const obj = (...body) => { offsets.push(at); put(`${offsets.length} 0 obj\n`); body.forEach(put); put('\nendobj\n'); };
      put('%PDF-1.4\n');
      put(new Blob([new Uint8Array([37, 226, 227, 207, 211, 10])])); // tells a reader the file is binary
      obj('<< /Type /Catalog /Pages 2 0 R >>');
      obj(`<< /Type /Pages /Count ${images.length} /Kids [${images.map((x, i) => `${3 + i * 3} 0 R`).join(' ')}] >>`);
      images.forEach((image, i) => {
        const n = 3 + i * 3;
        const draw = `q ${W} 0 0 ${H} 0 0 cm /I Do Q`; // words: no, PDF code
        obj(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /I ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>`);
        obj(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`); // words: no, PDF code
        obj(`<< /Type /XObject /Subtype /Image /Width ${pw} /Height ${ph} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.size} >>\nstream\n`, image, '\nendstream');
      });
      const hex = Array.from({ length: title.length }, (x, i) => title.charCodeAt(i).toString(16).padStart(4, '0')).join('');
      obj(`<< /Title <FEFF${hex}> >>`);
      const xref = at;
      put(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
      put(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R /Info ${offsets.length} 0 R >>\nstartxref\n${xref}\n%%EOF\n`); // words: no, PDF code
      return new Blob(parts, { type: 'application/pdf' });
    };
    /** Lay the table out, then draw it a page at a time. Null when the person cancels. */
    const draw = async (o, word, d, tell) => {
      // A file stays in the language it was asked for in, as the headings the app handed over are: all that
      // depends on the page's language is read here, before the first wait.
      const by = lang();
      const rtl = fromRight();
      const paper = paperSize();
      const digits = new Intl.NumberFormat(by, { useGrouping: false });
      const foot = word('page', { n: '{n}', total: '{total}' });
      const cols = columnsOf(o.columns, o.rows);
      if (!cols.length) throw new Error('no columns'); // words: no, for who writes the code
      const items = [...(o.rows || []).map((row) => ({ row })), ...[].concat(o.totals || []).map((row) => ({ row, bold: true }))];
      for (const item of items) item.cells = cols.map((col) => { const c = cell(col, item.row); return { text: 'is' in c ? word(c.is ? 'yes' : 'no') : shown(col, c), made: !('t' in c), number: 'n' in c }; });
      const title = String(o.title || '');
      const family = getComputedStyle(document.body).fontFamily || 'sans-serif';
      // A web font loads only the letters a page has shown: ask for every letter this file uses.
      if (document.fonts && document.fonts.load) {
        const letters = new Set([title, o.note || '', ...cols.map((c) => c.label), ...items.flatMap((i) => i.cells.map((c) => c.text))].join(''));
        const sample = [...letters].join('');
        await Promise.race([Promise.all([400, 700].map((w) => document.fonts.load(`${w} 10px ${family}`, sample))).catch(() => {}), pause(3000)]);
      }
      const canvas = document.createElement('canvas');
      canvas.lang = by;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('no canvas'); // words: no, for the log
      const size = cols.length > 8 ? 8 : 10;
      const font = (bold, points) => { ctx.font = `${bold ? 700 : 400} ${points || size}px ${family}`; };

      // Columns: their natural width; spare room is shared out, and too little is taken from the widest.
      font(true);
      const natural = cols.map((col, i) => items.reduce((w, item) => Math.max(w, Math.min(260, ctx.measureText(item.cells[i].text.slice(0, 120)).width)), ctx.measureText(col.label).width) + 2 * SIDE + 2);
      const total = natural.reduce((a, b) => a + b, 0);
      let [W, H] = paper;
      if (cols.length > 4 && total > W - 2 * M) [W, H] = [H, W];
      const room = W - 2 * M;
      const widths = natural.map((w) => (w * room) / total);
      if (total > room) {
        let left = room;
        natural.map((w, i) => i).sort((a, b) => natural[a] - natural[b]).forEach((i, n) => {
          widths[i] = Math.min(natural[i], left / (cols.length - n));
          left -= widths[i];
        });
      }
      font(true);
      // The headings take a third of a page at the most, and a row what is left under them: both always fit.
      const page = H - 2 * M - LINE;
      const most = (height) => Math.min(MAX_LINES, Math.floor((height - 2 * PAD) / LINE));
      const header = { bold: true, head: true, cells: cols.map((col, i) => ({ lines: wrap(ctx, col.label, widths[i] - 2 * SIDE, most(page / 3)) })) };
      const tall = (item) => Math.max(1, ...item.cells.map((c) => c.lines.length)) * LINE + 2 * PAD;
      header.h = tall(header);
      const rowLines = most(page - header.h);
      const endless = MAX_PAGES * Math.ceil(page / LINE); // more lines than every page holds: refused below, never cut
      // Numbers sit at the end side under their heading; words and dates at the start.
      const ends = cols.map((col, i) => col.type === 'number' || (!col.type && items.some((item) => item.cells[i].number)));
      font(true, 18);
      const titleLines = title ? wrap(ctx, title, room).slice(0, 3) : [];
      font(false);
      const noteLines = o.note ? wrap(ctx, String(o.note), room).slice(0, 6) : [];
      const top = titleLines.length * 22 + noteLines.length * LINE + (titleLines.length || noteLines.length ? 10 : 0);

      const pages = [[]];
      let y = M + top + header.h;
      for (let n = 0; n < items.length; n++) {
        const item = items[n];
        font(item.bold);
        const whole = item.cells.map((c, i) => wrap(ctx, c.text, widths[i] - 2 * SIDE, endless));
        const lines = Math.max(...whole.map((c) => c.length));
        // A cell with more than a row has room for goes on in the next one: nothing is left out.
        for (let from = 0; from === 0 || from < lines; from += rowLines) {
          const part = { bold: item.bold, goesOn: from + rowLines < lines, cells: item.cells.map((c, i) => ({ made: c.made, lines: whole[i].slice(from, from + rowLines) })) };
          part.h = tall(part);
          if (y + part.h > H - M - LINE && (pages[pages.length - 1].length || pages.length === 1)) {
            pages.push([]);
            if (pages.length > MAX_PAGES) throw Object.assign(new Error('too many pages'), { say: word('pdfPages', { n: MAX_PAGES }) }); // words: no, `say` is what is said
            y = M + header.h;
          }
          pages[pages.length - 1].push(part);
          y += part.h;
        }
        if (n % 100 === 99) await pause();
        if (d.over()) return null;
      }
      if (pages.length > 1 && !pages[0].length) pages[0].skip = true; // the first row did not fit under a long title

      /** One line in a box x..x+width, at the start side, or at the end side for numbers. */
      const write = (value, x, at, width, end, formatted) => {
        ctx.direction = (formatted ? rtl : RTL_FIRST.test(value)) ? 'rtl' : 'ltr';
        ctx.textAlign = rtl !== !!end ? 'right' : 'left';
        ctx.fillText(value, ctx.textAlign === 'right' ? x + width : x, at);
      };
      canvas.width = Math.round(W * SCALE);
      canvas.height = Math.round(H * SCALE);
      const images = [];
      for (let p = 0; p < pages.length; p++) {
        tell(p + 1, pages.length);
        await pause(16); // the words are on screen, and a press on Cancel is heard
        if (d.over()) return null;
        ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, W, H);
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#111';
        let line = M;
        if (p === 0) {
          font(true, 18);
          for (const s of titleLines) { write(s, M, line + 11, room); line += 22; }
          font(false);
          for (const s of noteLines) { write(s, M, line + LINE / 2, room); line += LINE; }
          line = M + top;
        }
        for (const item of pages[p].skip ? [] : [header, ...pages[p]]) {
          if (item.head) { ctx.fillStyle = '#eee'; ctx.fillRect(M, line, room, item.h); ctx.fillStyle = '#111'; }
          font(item.bold);
          let x = M;
          item.cells.forEach((c, i) => {
            const left = rtl ? W - x - widths[i] : x;
            c.lines.forEach((s, k) => write(s, left + SIDE, line + PAD + k * LINE + LINE / 2, widths[i] - 2 * SIDE, ends[i], c.made));
            x += widths[i];
          });
          line += item.h;
          ctx.fillStyle = item.bold ? '#999' : '#ddd';
          if (!item.goesOn) ctx.fillRect(M, line - 0.5, room, 0.5);
          ctx.fillStyle = '#111';
        }
        font(false, 8);
        ctx.textAlign = 'center';
        ctx.direction = rtl ? 'rtl' : 'ltr';
        ctx.fillText(foot.replace(/\{(n|total)\}/g, (hole, k) => digits.format(k === 'n' ? p + 1 : pages.length)), W / 2, H - M / 2);
        images.push(await new Promise((done, fail) => canvas.toBlob((b) => (b ? done(b) : fail(new Error('no picture'))), 'image/jpeg', 0.9))); // words: no, for the log
      }
      const file = pdfFile(title, W, H, canvas.width, canvas.height, images);
      canvas.width = canvas.height = 0; // a phone's canvas memory is small: give it back
      return file;
    };
    let making = false;
    const pdf = async (o = {}) => {
      const word = wordsFor(o);
      if (making) return;
      // Each is read once, here: the file is of what the app gave now, whatever it changes while the file is made.
      const now = { title: o.title, note: o.note, name: o.name, columns: o.columns, rows: o.rows, totals: o.totals };
      if ((now.rows || []).length + [].concat(now.totals || []).length > MAX_PDF) { kit.say(word('pdfRows', { n: MAX_PDF }), true); return; }
      making = true;
      const began = people;
      let file = null;
      let d = null;
      let stopped = true;
      try {
        d = dialog(word, () => now.title || word('download'));
        let where = { n: 1, total: '…' };
        const status = d.put(kit.el('p'), () => word('making', where));
        status.setAttribute('role', 'status');
        d.body.append(status);
        d.bar.append(d.put(button('', d.close), () => word('cancel')));
        file = await draw(now, word, d, (n, total) => { where = { n, total }; status.textContent = word('making', where); });
      } catch (err) {
        if (!err.say) console.error('[vk-features] export:', err);
        if (began === people) kit.say(err.say || word('pdfFailed'), true);
      } finally { // whatever went wrong: the window goes, and the next file can be made
        making = false;
        if (d) { stopped = d.over(); d.close(); }
      }
      if (file && !stopped) await deliver(word, file, fileName(now.name || now.title, 'pdf'));
    };

    // ── Spreadsheet in ──────────────────────────────────────────────────────
    const decode = (bytes) => {
      if ((bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3) || (bytes[0] === 0xd0 && bytes[1] === 0xcf)) return { problem: 'excel' };
      const wide = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : '';
      let text;
      try { text = new TextDecoder(wide || 'utf-8', { fatal: true }).decode(bytes); } catch { text = new TextDecoder('windows-1252').decode(bytes); } // Excel's plain "CSV" on Windows
      return text.includes('\u0000') ? { problem: 'notText' } : { text };
    };
    /**
     * More values than headings, as of an amount whose comma nobody put in quotes: A,1,234 under Name,Amount. Empty ones at
     * the end are how some programs write a row, unless a comma has a digit on each side and may be the comma of a number.
     */
    const isLong = (row, width, sep) => row.length > width
      && (row.slice(width).some((v) => v.trim()) || (sep === ',' && row.some((v, i) => /\p{Nd}$/u.test(v) && /^\p{Nd}/u.test(row[i + 1] || ''))));
    /** { sep, rows } of a CSV text, or { problem }. It stops at the first row, column or cell too many. */
    const parse = (text) => {
      const hint = /^sep=(.)\r?\n/i.exec(text);
      let sep = ',';
      if (hint) { sep = hint[1]; text = text.slice(hint[0].length); } else {
        const count = { ',': 0, ';': 0, '\t': 0 };
        let quoted = false;
        for (const ch of text) {
          if (ch === '"') quoted = !quoted;
          else if (!quoted && (ch === '\n' || ch === '\r')) break;
          else if (!quoted && Object.prototype.hasOwnProperty.call(count, ch)) count[ch] += 1;
        }
        sep = Object.keys(count).reduce((a, b) => (count[b] > count[a] ? b : a));
        if (!count[sep]) sep = ''; // one heading, so one column: the comma in 12,50 parts nothing
      }
      const rows = [];
      let row = [], value = '', quoted = false, cells = 0;
      const put = () => { row.push(value.replace(/\r\n?/g, '\n')); value = ''; cells += 1; };
      for (let i = 0; i < text.length; i++) {
        if (row.length >= MAX_COLS || cells > MAX_CELLS) return { problem: 'tooWide' };
        if (rows.length > MAX_IN + 1) return { problem: 'tooMany' }; // the headings are one of them
        const ch = text[i];
        if (quoted) {
          if (ch !== '"') value += ch;
          else if (text[i + 1] === '"') { value += '"'; i++; } else quoted = false;
        } else if (ch === '"' && value === '') quoted = true;
        else if (ch === sep) put();
        else if (ch === '\n' || ch === '\r') {
          if (ch === '\r' && text[i + 1] === '\n') i++;
          put();
          rows.push(row);
          row = [];
        } else value += ch;
      }
      if (value !== '' || row.length) { put(); rows.push(row); }
      return quoted ? { problem: 'notText' } : rows.length > MAX_IN + 1 ? { problem: 'tooMany' } : { sep, rows };
    };
    // The digits of every script as 0 to 9: each has its ten in a row, and some stand right behind another's. The unseen marks that say which way to read go: Arabic writes them inside a date.
    const digit = (d) => { let n = 0; while (/\p{Nd}/u.test(String.fromCodePoint(d.codePointAt(0) - n - 1))) n += 1; return n % 10; };
    const latin = (s) => s.replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[^\P{Nd}0-9]/gu, digit);
    /** Its thousands in groups, with one mark between them all: 1,234,567 or, as in India, 12,34,567. */
    const GROUPS = /^(?:[1-9]\d{0,2}([ ',.\u066c])\d{3}(?:\1\d{3})*|[1-9]\d?([ ',.\u066c])\d\d(?:\2\d\d)*\2\d{3})$/;
    /** An amount as people and programs write one, or null. A mark in any other place is not passed over: 1,2,3 is no 123. */
    const toNumber = (raw, comma) => {
      if (raw.length > 60) return null;
      let s = latin(raw).trim().replace(/[^\S\r\n]/g, ' ').replace(/’/g, "'").replace('−', '-');
      s = s.replace(/^([(+-]?) *\p{Sc} */u, '$1').replace(/ *\p{Sc}(\)?)$/u, '$1');
      const minus = /^\( *([^+-].*?) *\)$/.exec(s); // (12.00), an accountant's minus
      const [, sign, body, power = ''] = /^([+-]?) *(.*?)(e[+-]?\d+)?$/i.exec(minus ? minus[1] : s) || ['', '', ''];
      const mark = body.includes('\u066b') ? '\u066b' : body.lastIndexOf(',') > body.lastIndexOf('.') ? ',' : '.';
      // The only mark there is may be for the thousands: when it is there twice, or where this one is not for the decimals.
      const one = mark === '\u066b' || (body.includes(',') && body.includes('.'));
      const whole = !one && (body.split(mark).length > 2 || (mark !== (comma ? ',' : '.') && !power && /^[1-9]\d{0,2}[.,]\d{3}$/.test(body)));
      const at = whole ? -1 : body.lastIndexOf(mark);
      const [front, back] = at < 0 ? [body, ''] : [body.slice(0, at), body.slice(at + 1)];
      if (!(front + back) || !/^\d*$/.test(back) || !(/^\d*$/.test(front) || GROUPS.test(front))) return null;
      const n = Number(`${minus ? '-' : sign}${front.replace(/\D/g, '') || 0}.${back || 0}${power}`);
      return Number.isFinite(n) ? n : null;
    };
    const fold = (s) => String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
    const monthNames = () => {
      const months = new Map();
      for (const tag of ['en', lang()]) {
        for (const month of ['long', 'short']) {
          const f = new Intl.DateTimeFormat(tag, { day: 'numeric', month, timeZone: 'UTC', calendar: 'gregory' });
          for (let m = 0; m < 12; m++) months.set(fold(f.formatToParts(Date.UTC(2001, m, 15)).find((p) => p.type === 'month').value), m + 1);
        }
      }
      return months;
    };
    /**
     * Is 03/04 the third of April? The column's own days with the same mark say, a real one only: 31/02 is none. Else those
     * with the other mark, else the device's habit. In a date with dots the day is always first, and it says nothing about the others.
     * `year` says whether the year is when it has two digits, as in 26. 1. 13.: a number of one digit is no year; else a device
     * tells that ends its own dates with a dot; else it is not there, and such a date is none.
     */
    const dayFirst = (values) => {
      const said = {};
      let year;
      for (const v of values) {
        const short = /(?:^|\s)(\d\d?)\.\s\d\d?\.\s(\d\d?)\.(?=[\s,]|$)/.exec(latin(v));
        if (short && year === undefined && short[1].length !== short[2].length) {
          const is = short[2].length < 2;
          if (toDate(v, { '.': true, year: is }, new Map())) year = is;
        }
        const x = /(?:^|\s)(\d{1,2})([/-])(\d{1,2})\2\d/.exec(latin(v));
        if (!x || x[2] in said || (+x[1] <= 12 && +x[3] <= 12)) continue;
        const day = { [x[2]]: +x[1] > 12 };
        if (toDate(v, day, new Map())) Object.assign(said, day);
      }
      const parts = new Intl.DateTimeFormat(navigator.language || lang()).formatToParts(new Date(2001, 11, 31));
      if (year === undefined && /\.$/.test(parts[parts.length - 1].value)) year = parts[0].type === 'year';
      const habit = parts.find((p) => p.type === 'day' || p.type === 'month').type === 'day';
      return { '.': true, '/': said['/'] ?? said['-'] ?? habit, '-': said['-'] ?? said['/'] ?? habit, year };
    };
    /** Where a time of day stands: behind the date, or before it. Only the words a language puts before its hour are passed over: any other may be the name of a calendar. */
    const AFTER = /[T\s,\u060c]+[(-]? ?(?:(?:klo|kl\.|u|at|[ap]m|[\u4e0a\u4e0b][\u5348\u665d\u663c]|\u5348[\u524d\u5f8c]|\uc624[\uc804\ud6c4]) ?)?\d{1,2}(?:[:.]| ?h ?)\d\d(?:\D{1,5}\d\d)?(?:[.,]\d{1,9})?\D*(?:[+-]\d{1,2}(?::?\d\d)?)?\)?$/i;
    const BEFORE = /^\d{1,2}(?::| ?h ?)\d\d(?::\d\d)?(?: ?[ap]\.?m\.?)?[\s,]+/i;
    /**
     * A date as people and programs write one, or null. 2026-01-13 is the way these files themselves write it, and is read as it
     * stands. In any other form a year outside 1600 to 2400 is one of the Thai or the Persian calendar, and no year here.
     */
    const toDate = (raw, first, months) => {
      if (raw.length > 60) return null;
      const s = latin(raw).trim();
      const plain = /^\d{4}-\d\d-\d\d(?:$|[T ]\d\d:\d\d)/.test(raw.trim());
      for (const text of [s, s.replace(AFTER, ''), s.replace(BEFORE, '')]) {
        const day = dayOf(text, first, months, plain);
        if (day) return day;
      }
      return null;
    };
    const dayOf = (text, first, months, plain) => {
      const s = text.replace(/([./-])\s+(?=\d)/g, '$1').replace(/\s+[\u0433\u0440]\.?$|\.$/, ''); // "13. 1. 2026.", "13.01.26 г."
      let y, m, d;
      const spaced = /^(\d\d?)\.\s(\d\d?)\.\s(\d\d?)\.$/.exec(text); // "26. 1. 13.": the year first in Korean, the day in Bosnian
      if (spaced ? first.year === undefined : first.year && /^\d\d\.\d\d?\.\d\d$/.test(s)) return null; // 26.01.13 then has two years to choose from, 4.3.26 one
      let x = (first.year && /^(\d\d)\.(\d\d?)\.(\d)$/.exec(s)) || (first.year && spaced) || /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s); // 26.3.4 as well: 4 is no year
      if (x) [, y, m, d] = x;
      else if ((x = /^(\d{1,2})([-/.])(\d{1,2})\2(\d{2}|\d{4})$/.exec(s))) {
        [d, m] = first[x[2]] ? [x[1], x[3]] : [x[3], x[1]];
        y = x[4];
      } else { // "3 April 2026", "Apr 3, 2026"
        const parts = s.split(/[\s,./-]+/).filter(Boolean);
        const named = parts.findIndex((p) => months.has(fold(p)));
        if (parts.length !== 3 || named < 0) return null;
        m = months.get(fold(parts[named]));
        [d, y] = parts.filter((p, i) => i !== named).map((p) => p.replace(/(st|nd|rd|th)$/i, ''));
        if (d.length === 4) [d, y] = [y, d];
      }
      if (!/^\d\d(\d\d)?$/.test(y)) return null;
      y = Number(y) + (y.length > 2 ? 0 : Number(y) < 70 ? 2000 : 1900);
      if (!plain && (y < 1600 || y > 2400)) return null;
      const date = new Date(0);
      date.setUTCFullYear(y, Number(m) - 1, Number(d)); // Date.UTC takes the year 1 for 1901
      return date.getUTCMonth() === Number(m) - 1 && date.getUTCDate() === Number(d) ? date.toISOString().slice(0, 10) : null;
    };

    const pick = (o = {}) => {
      if (!o.columns || !o.columns.length || typeof o.onRows !== 'function') return Promise.reject(new Error('vkExport.pick needs columns and onRows')); // words: no, for who writes the code
      if (document.querySelector('dialog.vk-export')) return Promise.resolve(null);
      const word = wordsFor(o);
      const cols = columnsOf(o.columns);
      const title = o.title;
      const d = dialog(word, () => title || word('title'));
      let result = null;
      let data = null;   // { head, rows, own, comma, first: [], months }
      let turn = 0;      // which chosen file is the latest
      let unsure = new Set(); // columns two headings fit, until the person has looked
      let selects = [];
      let good = [];
      let bad = null;    // the rows that cannot be added, each with why: [{ n, why: () => text }]. Null: nothing to show
      const input = kit.el('input');
      input.type = 'file';
      input.accept = '.csv,.tsv,.txt,.xlsx,.xls,text/csv,text/tab-separated-values,text/comma-separated-values';
      const choose = kit.el('label', 'vk-export-file');
      choose.append(d.put(document.createTextNode(''), () => word('choose')), input);
      let now = () => '';
      const status = d.put(kit.el('p'), () => now());
      const tell = (text) => { now = text; status.textContent = now(); };
      status.setAttribute('role', 'status');
      const map = kit.el('div', 'vk-export-map');
      const problems = kit.el('ul');
      const table = kit.el('div', 'vk-export-table');
      const add = button('vk-export-main', () => save());
      const cancel = d.put(button('', d.close), () => word('cancel'));
      add.hidden = true;
      d.body.append(d.put(kit.el('p'), () => word('help')), choose, map, status, problems, table);
      d.bar.append(cancel, add);
      d.box.addEventListener('vk-forget', () => {
        turn += 1; // a file still being read is not shown
        data = null;
        good = [];
        bad = null;
        selects = [];
        for (const node of [map, problems, table]) node.textContent = '';
        tell(() => '');
      });
      input.focus();

      /** What a column's list calls its line j: "Leave out", then the file's headings. */
      const heading = (j) => (j === 0 ? word('skip') : data.called[j - 1] ? apart(data.called[j - 1]) : `#${j}`);
      /** What the last look found, in the page's language: what is wrong with a row, the first few good ones, and how many to add. */
      const draw = () => {
        if (!bad) return;
        problems.textContent = '';
        for (const row of bad.slice(0, 20)) problems.append(kit.el('li', '', word('row', { n: row.n, why: row.why() })));
        if (bad.length > 20) problems.append(kit.el('li', '', word('more', { n: bad.length - 20 })));
        table.textContent = '';
        if (good.length) {
          const used = cols.filter((c, i) => Number(selects[i].value) >= 0);
          const grid = kit.el('table');
          const tr = (values, tag) => {
            const line = kit.el('tr');
            for (const v of values) { const td = kit.el(tag, '', v.slice(0, 200)); td.dir = 'auto'; line.append(td); }
            grid.append(line);
          };
          tr(used.map((c) => c.label), 'th');
          for (const c of cols) c.nf = null; // the last one was made for the language of then
          for (const row of good.slice(0, 5)) tr(used.map((c) => shown(c, cell({ key: c.key, type: c.type }, row))), 'td');
          table.append(grid);
        }
        add.textContent = word('add', { n: good.length });
      };
      d.saying(() => {
        for (const select of selects) [...select.options].forEach((option, j) => { option.textContent = heading(j); });
        draw();
      });

      /** Read every row by the chosen columns: what can be added, what cannot and why, and the first few. */
      const check = () => {
        const at = selects.map((s) => Number(s.value));
        bad = [];
        good = [];
        const none = at.every((x) => x < 0);
        const missing = cols.filter((c, i) => at[i] < 0 && (c.required || (none && i === 0)));
        if (!missing.length) {
          data.rows.forEach((cells, r) => {
            if (cells.every((v) => !v.trim())) return;
            const values = [];
            let why = data.long.has(cells) ? () => word('long') : null;
            cols.forEach((col, i) => {
              const given = at[i] < 0 ? '' : cells[at[i]] || '';
              const raw = data.own ? unguard(given) : given;
              const typed = col.type === 'number' || col.type === 'date';
              let v = col.type === 'number' ? null : '';
              let wrong = '';
              if (!raw.trim()) {
                if (col.required) wrong = 'empty';
                else if (!typed) v = raw;
              } else if (col.type === 'number') {
                v = toNumber(raw, data.comma);
                if (v === null) wrong = 'notNumber';
              } else if (col.type === 'date') {
                v = toDate(raw, data.first[i], data.months);
                if (v === null) wrong = 'notDate';
              } else v = raw;
              values.push([col.key, v]);
              if (wrong && !why) why = () => word(wrong, { column: col.label });
            });
            const row = Object.fromEntries(values); // any key is a plain key here, `__proto__` too
            for (const col of cols) {
              if (why || !col.check) continue;
              let says;
              try { says = col.check(row[col.key], row, good); } catch (err) { says = String((err && err.message) || err); }
              if (says) why = () => unmarked(says);
            }
            if (why) bad.push({ n: r + 2, why }); else good.push(row); // row 1 is the headings
          });
        }
        tell(() => (missing.length ? missing.map((c) => word('need', { column: c.label })).join(' ')
          : [word('ready', { n: good.length }), bad.length && word('bad', { n: bad.length }), ...[...unsure].map((c) => word('twice', { column: c.label }))].filter(Boolean).join(' ')));
        draw();
        add.hidden = false;
        add.disabled = !good.length;
      };

      const open = async (file) => {
        const mine = ++turn;
        data = null;
        selects = [];
        good = [];
        bad = null;
        unsure = new Set();
        for (const node of [map, problems, table]) node.textContent = '';
        tell(() => '');
        add.hidden = true;
        let got;
        try {
          if (/\.(xlsx?|numbers|ods)$/i.test(file.name)) got = { problem: 'excel' };
          else if (file.size > MAX_BYTES) got = { problem: 'tooBig' };
          else got = decode(new Uint8Array(await file.arrayBuffer()));
        } catch { got = { problem: 'notText' }; }
        if (mine !== turn || d.over()) return; // another file was chosen meanwhile, or the dialog is closed
        const read = got.problem ? got : parse(got.text);
        let problem = read.problem || '';
        const body = problem ? [] : read.rows.slice(1);
        if (!problem && !body.some((r) => r.some((v) => v.trim()))) problem = 'noRows';
        if (problem) { tell(() => word(problem, { n: MAX_IN })); return; }
        const own = read.rows[0].some((h) => h.endsWith(MARK));
        const head = read.rows[0].map((h) => (own ? unguard(h.replace(MARK, '')) : h).trim());
        const names = head.map(fold);
        // Two headings of one name are told apart by their number: Amount (1), Amount (2).
        const called = head.map((h, j) => (names[j] && names.indexOf(names[j]) !== names.lastIndexOf(names[j]) ? `${h} (${names.slice(0, j + 1).filter((x) => x === names[j]).length})` : h));
        data = { head, rows: body, long: new Set(body.filter((r) => isLong(r, head.length, read.sep))), own, comma: read.sep === ';' || (read.sep !== ',' && separator() === ';'), first: [], months: monthNames(), called };
        const taken = new Set();
        const sure = body.filter((r) => !data.long.has(r)); // in a longer one the date may be under another heading
        const at = cols.map(() => -1);
        // Every column's own name first, then every key, and only what is left by an alias: none takes a heading that is another's name.
        for (const least of [0, 1, Infinity]) {
          cols.forEach((col, i) => {
            if (at[i] >= 0) return;
            const known = [col.label, col.key, ...(col.aliases || [])].map(fold);
            const fits = names.map((x, j) => j).filter((j) => !taken.has(j) && names[j] && known.includes(names[j]));
            fits.sort((a, b) => known.indexOf(names[a]) - known.indexOf(names[b]));
            if (!fits.length || known.indexOf(names[fits[0]]) > least) return;
            if (fits.length > 1 && (names[fits[0]] === names[fits[1]] || known.indexOf(names[fits[0]]) > 1)) unsure.add(col);
            taken.add(fits[0]);
            at[i] = fits[0];
          });
        }
        selects = cols.map((col, i) => {
          const select = kit.el('select');
          for (let j = 0; j <= called.length; j++) {
            const option = kit.el('option', '', heading(j));
            option.value = String(j - 1);
            select.append(option);
          }
          select.value = String(at[i]);
          const dates = () => { if (col.type === 'date') data.first[i] = dayFirst(sure.map((r) => r[Number(select.value)] || '')); };
          dates();
          select.addEventListener('change', () => { unsure.delete(col); dates(); check(); });
          const label = kit.el('label');
          label.append(kit.el('bdi', '', col.label), select);
          map.append(label);
          return select;
        });
        check();
      };
      input.addEventListener('change', () => {
        const file = input.files && input.files[0];
        if (file) open(file);
        try { input.value = ''; } catch { /* the same file can be chosen again */ }
      });

      const lock = (on) => { d.busy = on; for (const el of [input, add, cancel, ...selects]) el.disabled = on; };
      async function save() {
        if (d.busy || !good.length) return;
        lock(true);
        const rows = good;
        const began = people;
        try {
          tell(() => word('adding'));
          const did = await o.onRows(rows);
          if (began !== people) { d.close(); return; }
          // The app may say how many it added (it left repeats out). Anything but a whole number is no answer: all of them.
          const added = did && Number.isInteger(did.added) && did.added >= 0 ? did.added : rows.length;
          result = { added, skipped: bad.length + Math.max(0, rows.length - added) };
          lock(false);
          d.close();
          kit.say(word('added', { n: added }));
        } catch (err) {
          if (began !== people || !d.box.isConnected) { d.close(); return; }
          lock(false);
          tell(() => (err && err.message) || word('failed'));
        }
      }
      return d.closed.then(() => result);
    };

    // ── data-vk="export": a button that reads a JSON address and saves it ──
    const fromButton = async (el) => {
      const word = wordsFor();
      const { from, at, columns, name, format, title } = el.dataset;
      const began = people;
      el.setAttribute('aria-busy', 'true');
      let data = null;
      try {
        // The session goes with this call, so the address has to be this app's own, whatever a <base> says.
        if (new URL(from, document.baseURI).origin !== window.location.origin) throw new Error(word('loadFailed'));
        data = await kit.send('GET', from);
      } catch (err) {
        if (began === people) kit.say(err.message || word('loadFailed'), true);
        return;
      } finally {
        el.removeAttribute('aria-busy');
      }
      if (began !== people) return; // the list of the person before
      const rows = Array.isArray(data) ? data : data && (at ? data[at] : Object.values(data).find(Array.isArray));
      const cols = columns ? columns.split(',').map((c) => { const [key, label, type] = c.split(':').map((s) => s.trim()); return { key, label: label || key, type }; }) : null;
      if (!Array.isArray(rows)) { kit.say(word('loadFailed'), true); return; }
      if (!rows.length) { kit.say(word('nothing'), true); return; }
      if (format === 'pdf') await pdf({ title: title || name || document.title, columns: cols, rows, name });
      else await csv(rows, { name, columns: cols });
    };
    document.addEventListener('click', (event) => {
      const el = event.target && event.target.closest && event.target.closest('[data-vk="export"]');
      if (!el || el.disabled || el.getAttribute('aria-busy') === 'true') return;
      event.preventDefault();
      fromButton(el);
    });

    // Only the windows on the page are told, so one the app took away itself is held by nothing here.
    const tellOpen = (what) => { for (const box of document.querySelectorAll('dialog.vk-export')) box.dispatchEvent(new Event(what)); };
    const forget = () => {
      people += 1;
      tellOpen('vk-forget');
    };
    document.addEventListener('vk-language', () => {
      tellOpen('vk-turned');
      setTimeout(() => tellOpen('vk-turned')); // an app that hears of it after us may change what it says itself (a title, window.vkWords)
    });

    window.vkExport = Object.assign(api, { csv, pdf, pick, forget });
    kit.done();
  } catch (err) {
    console.error('[vk-features] export:', err);
  }
})();
