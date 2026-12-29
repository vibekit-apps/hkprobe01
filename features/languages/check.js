// languages, what is left to translate. From the app's folder:
//   node features/languages/check.js
// It reads public/ (.html, .js and languages/*.json), lists what to fix by file
// and line, and exits 1 while there is anything. A word that stays as it is (a
// name, a brand) gets translate="no" in a page, or a `translate: no` comment on
// its line in a script. It is a reader, not a browser: look at the app too.
// In a script it reads what goes straight to the page (textContent, toast, …)
// and, anywhere outside vkT, what reads like words for a person.
'use strict';

const fs = require('fs');
const path = require('path');

const app = path.join(__dirname, '..', '..');
const CODE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const WORDS = /\p{L}\p{M}*\p{L}|[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]/u; // not a number or a lone symbol
const TAG = /<!--[\s\S]*?(?:-->|$)|<![^>]*>|<(\/?)([A-Za-z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g;
const ATTR = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
const HTMLISH = /<[a-z][^<>]*>|<\/[a-z]+>/i;
const VOID = /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/;
const NAMES = ['placeholder', 'title', 'aria-label', 'alt'];
const LABEL = /^\p{Lu}\p{Ll}+[.:!?…]*$/u; // Delete, Loading…; not GET, AbortError or image/png
const WORD = /^[("'“‘]*\p{L}[\p{L}\p{M}'’-]*[)"'”’.,:;!?…]*$/u;
const UNSEEN = 'Not seen by this check: a lower-case or lone word kept in a variable or list, words glued from pieces, words from the server or the saved data, and pictures. Look at the app in each language.';

const problems = new Set();
const used = new Map(); // key -> where it is first used
const pages = []; // [file, its data-vk-languages]
let picker = false;
let exempt = new Set(); // the current file's `translate: no` lines
const report = (file, line, what) => { if (!exempt.has(line)) problems.add(`${file}:${line}: ${what}`); };
const use = (key, file, line) => { if (!used.has(key)) used.set(key, `${file}:${line}`); };
const plain = (s) => s.replace(/&#?\w+;|\{\w+\}|\S+(:\/\/|@)\S+|\x01/g, ' ').trim();
const isText = (s) => WORDS.test(plain(s));
// A page glued together in a script ('<a href="' + url + '">') leaves halves of tags, which are not words.
const whole = (s) => s.replace(/^\s*["'][^<>]*(>|=["']?$)/, ' ').replace(/<\/?[A-Za-z][^<>]*$/, ' ');
// Two or more words from a capital on, or letters that have no capitals (Chinese, Arabic, Hebrew).
const phrase = (s) => /\p{Lo}/u.test(s) || (/^\P{L}*\p{Lu}/u.test(s) && !/^(Bearer|Basic) /.test(s) && s.split(/\s+/).filter((w) => WORD.test(w)).length > 1);
const show = (s) => JSON.stringify(s.replace(/[\s\x01]+/g, ' ').trim().slice(0, 60));

/** A page, or a piece of one inside a script's string. */
function html(src, file, first) {
  const stack = [];
  let line = first;
  let seen = 0;
  const lineAt = (i) => { for (; seen < i; seen += 1) if (src[seen] === '\n') line += 1; return line; };
  const text = (from, to) => {
    const top = stack[stack.length - 1];
    const raw = src.slice(from, to);
    if (!(top && top.quiet) && isText(raw)) report(file, lineAt(from + raw.search(/\S/)), `text with no data-vk-t: ${show(raw)}`);
  };
  const tags = new RegExp(TAG);
  let done = 0;
  for (let m = tags.exec(src); m; m = tags.exec(src)) {
    text(done, m.index);
    done = tags.lastIndex;
    if (!m[2]) continue; // a comment or the doctype
    const tag = m[2].toLowerCase();
    if (m[1]) {
      const open = stack.map((e) => e.tag).lastIndexOf(tag);
      if (open >= 0) stack.length = open;
      continue;
    }
    const at = lineAt(m.index);
    const attrs = {};
    for (const a of m[3].matchAll(ATTR)) attrs[a[1].toLowerCase()] = a[2] ?? a[3] ?? a[4] ?? '';
    if (/^(li|option|p|tr|td|th|dt|dd)$/.test(tag) && stack.length && stack[stack.length - 1].tag === tag) stack.pop();
    const top = stack[stack.length - 1];
    if (top && top.key) report(file, top.at, `<${top.tag} data-vk-t="${top.key}"> has elements inside, so it is left alone: move data-vk-t to one that holds only words`);
    if (tag === 'html' && file.endsWith('.html')) pages.push([file, attrs['data-vk-languages'] || '', src.includes('vk-languages-wait')]);
    if (attrs['data-vk'] === 'languages') picker = true;
    for (const name of ['data-vk-t', ...NAMES.map((n) => `data-vk-t-${n}`)]) {
      if (attrs[name] && !attrs[name].includes('\x01')) use(attrs[name], file, at);
    }
    if (tag === 'option' && attrs['data-vk-t'] && !('value' in attrs)) report(file, at, `<option data-vk-t="${attrs['data-vk-t']}"> with no value: give it value="…", which is what its form sends`);
    const off = attrs.translate === 'no' || /^(code|pre|kbd|samp|noscript)$/.test(tag);
    if (!(top && top.quiet) && !off) {
      for (const n of NAMES) if (attrs[n] && !attrs[`data-vk-t-${n}`] && isText(attrs[n])) report(file, at, `${n} with no data-vk-t-${n}: ${show(attrs[n])}`);
      if (tag === 'input' && /^(submit|button|reset)$/i.test(attrs.type) && isText(attrs.value || '')) report(file, at, `an input's value cannot be translated, use <button data-vk-t>: ${show(attrs.value)}`);
    }
    if (tag === 'script' || tag === 'style') {
      const close = new RegExp(`</${tag}`, 'ig');
      close.lastIndex = done;
      const end = close.exec(src);
      const stop = end ? end.index : src.length;
      if (tag === 'script' && /^(|module|text\/javascript)$/i.test(attrs.type || '')) script(src.slice(done, stop), file, lineAt(done));
      tags.lastIndex = stop;
      done = stop;
    } else if (!VOID.test(tag) && !m[3].trim().endsWith('/')) {
      stack.push({ tag, at, key: attrs['data-vk-t'], quiet: off || !!attrs['data-vk-t'] || !!(top && top.quiet) });
    }
  }
  text(done, src.length);
}

/** Just enough of JavaScript to tell its strings from its code: a list of tokens for the file and for each ${hole}. */
function lex(src, first) {
  const STEP = /\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|'((?:\\[\s\S]|[^'\\\n])*)'|"((?:\\[\s\S]|[^"\\\n])*)"|([\p{L}_$][\p{L}\p{N}_$]*)|(\d[\w.]*)|(===|!==|==|!=|=>|\+=|&&|\|\||\?\?|[\s\S])/uy;
  const REGEX = /\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[a-z]*/y;
  const lists = [];
  let i = 0;
  let line = first;
  const unescape = (s) => s.replace(/\\(u\{[^}]*\}|u[\da-fA-F]{4}|x[\da-fA-F]{2}|[\s\S])/g, (a, c) => (c.length > 1 || 'nt'.includes(c) ? ' ' : c));
  const code = (list, hole) => {
    let depth = 0;
    while (i < src.length) {
      const prev = list[list.length - 1];
      if (src[i] === '`') {
        const at = line;
        let text = '';
        for (i += 1; i < src.length && src[i] !== '`';) {
          if (src[i] === '\\') { text += src.slice(i, i + 2); i += 2; }
          else if (src.startsWith('${', i)) { i += 2; code([], true); text += '\x01'; }
          else { if (src[i] === '\n') { line += 1; } text += src[i]; i += 1; }
        }
        i += 1;
        list.push({ t: 'str', v: unescape(text), line: at });
        continue;
      }
      // A slash begins a regular expression where a value cannot just have ended.
      if (src[i] === '/' && !/^\/[/*]/.test(src.slice(i, i + 2)) && (!prev || (prev.t === 'p' && !/^[)\]}]$/.test(prev.v)) || /^(return|typeof|case|else|do|in|of|await)$/.test(prev.v))) {
        REGEX.lastIndex = i;
        const found = REGEX.exec(src);
        if (found) { list.push({ t: 'num', v: found[0], line }); i = REGEX.lastIndex; continue; }
      }
      STEP.lastIndex = i;
      const m = STEP.exec(src);
      i = STEP.lastIndex;
      if (hole && m[0] === '{') depth += 1;
      if (hole && m[0] === '}') { if (!depth) break; depth -= 1; }
      const str = m[1] ?? m[2];
      if (str !== undefined) list.push({ t: 'str', v: unescape(str), line });
      else if (m[3] || m[4] || m[5]) list.push({ t: m[3] ? 'id' : m[4] ? 'num' : 'p', v: m[0], line });
      line += m[0].split('\n').length - 1;
    }
    lists.push(list);
  };
  code([], false);
  return lists;
}

/** The keys a script names, and the words it puts on the page without vkT. */
function script(src, file, first) {
  for (const list of lex(src, first)) {
    const v = (n) => (list[n] ? list[n].v : '');
    const is = (n, re) => !!list[n] && list[n].t === 'p' && re.test(list[n].v);
    const key = (n) => { if (list[n] && list[n].t === 'str' && !list[n].v.includes('\x01') && v(n + 1) !== '+') use(list[n].v, file, list[n].line); };
    /** From an opening bracket to the one that closes it. */
    const past = (n) => {
      for (let depth = 0; n < list.length; n += 1) {
        if (is(n, /^[([{]$/)) depth += 1;
        else if (is(n, /^[)\]}]$/) && (depth -= 1) === 0) break;
      }
      return n;
    };
    /** The keys vkT's first argument can name: a string, or either side of a pick (ok ? 'a' : 'b'). */
    const keys = (from) => {
      for (let n = from, depth = 0; n < list.length && (depth || !is(n, /^[,)]$/)); n += 1) {
        if (is(n, /^[([{]$/)) depth += 1;
        else if (is(n, /^[)\]}]$/)) depth -= 1;
        else if (!depth && (n === from || is(n - 1, /^(\?|:|\|\||\?\?)$/))) key(n);
      }
    };
    const compared = (n) => is(n - 1, /^[=!]==?$/) || is(n + 1, /^[=!]==?$/);
    const loose = (tok) => report(file, tok.line, `words in a script, not through vkT: ${show(tok.v)}`);
    const spoken = new Set(); // inside a vkT(...) its own-language words are meant to be there; console's are not shown
    const calls = []; // per open bracket: is it a call of a function by its own name, the app's helpers among them?
    /** The strings of the value that starts at token n. */
    const value = (from) => {
      for (let n = from, depth = 0; n < list.length; n += 1) {
        const tok = list[n];
        const prev = list[n - 1];
        if (is(n, /^[([{]$/)) {
          // Brackets that only group are read; a call's, an index's and an object's are code.
          if (tok.v !== '{' && prev.t !== 'id' && !is(n - 1, /^[)\]]$/)) depth += 1; else n = past(n);
          continue;
        }
        if (is(n, /^[)\]}]$/)) { if (!depth) return; depth -= 1; continue; }
        if (!depth && is(n, /^[;,]$/)) return;
        // No semicolon: a new line that starts with a value is the next statement.
        if (!depth && n > from && tok.line > prev.line && tok.t !== 'p' && (prev.t !== 'p' || is(n - 1, /^[)\]}]$/))) return;
        if (tok.t === 'str' && !spoken.has(n) && !compared(n) && !HTMLISH.test(tok.v) && isText(whole(tok.v))) loose(tok);
      }
    };
    list.forEach((tok, n) => {
      if (is(n, /^[([{]$/)) calls.push(tok.v === '(' && !!list[n - 1] && list[n - 1].t === 'id' && v(n - 2) !== '.' && (v(n - 2) !== 'new' || v(n - 1) === 'Error'));
      else if (is(n, /^[)\]}]$/)) calls.pop();
      const quiet = tok.v === 'vkT' && v(n + 1) === '(' ? n + 1 : tok.v === 'console' && v(n + 3) === '(' ? n + 3 : 0;
      if (quiet) {
        if (tok.v === 'vkT') keys(n + 2);
        for (let i = quiet + 1, end = past(quiet); i < end; i += 1) spoken.add(i);
      }
      // Words handed to a helper (emptyState, summary, new Error) reach the page too.
      // A lone capitalized word only where it can hardly be anything but a label.
      if (tok.t === 'str' && !spoken.has(n) && !compared(n) && !HTMLISH.test(tok.v) && isText(whole(tok.v))) {
        const text = plain(whole(tok.v));
        const pick = v(n - 1) === ':' && v(n - 3) === '?';
        const label = LABEL.test(text) && (calls[calls.length - 1] || pick || is(n - 1, /^(\?|\|\||\?\?)$/));
        if (phrase(text) || label || (pick && tok.v === `${v(n - 2)}s`)) loose(tok);
      }
      if (/^(data-vk-t(-[a-z-]+)?|vkT(Placeholder|Title|AriaLabel|Alt)?)$/.test(tok.v) && /^[=:,]$/.test(v(n + 1))) key(n + 2);
      if (tok.t === 'str' && HTMLISH.test(tok.v) && !spoken.has(n)) html(whole(tok.v), file, tok.line);
      if (/^(textContent|innerText|innerHTML|placeholder|title|alt|ariaLabel|aria-label|label|body)$/.test(tok.v) && /^(=|\+=|:)$/.test(v(n + 1))) value(n + 2);
      else if (/^(toast|alert|confirm|prompt|createTextNode)$/.test(tok.v) && v(n + 1) === '(') value(n + 2);
      else if (tok.v === 'setAttribute' && v(n + 1) === '(' && NAMES.includes(v(n + 2))) value(n + 4);
    });
  }
}

// Not read: what others wrote (vendor, minified), the platform's owner page, and
// the service worker's offline page, which cannot load these files.
const files = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []).flatMap((e) => {
  const full = path.join(dir, e.name);
  if (e.isDirectory()) return /^(vendor|node_modules|languages)$/.test(e.name) ? [] : files(full);
  return /\.(html|js)$/.test(e.name) && !/^(vk-.*|sw\.js|service-worker\.js|.*\.min\.js)$/.test(e.name) ? [full] : [];
});
for (const full of files(path.join(app, 'public'))) {
  const file = path.relative(app, full);
  const src = fs.readFileSync(full, 'utf8');
  exempt = new Set(src.split('\n').flatMap((l, n) => (l.includes('translate: no') ? [n + 1] : [])));
  (full.endsWith('.html') ? html : script)(src, file, 1);
}
exempt = new Set();

// ── The languages and their files ──
const named = pages.filter(([, codes]) => codes);
const list = named.length ? named[0][1].split(/[\s,]+/).filter(Boolean) : [];
if (!list.length) report('public', 1, 'no page names its languages: add data-vk-languages="en es" to <html>, the app\'s own first');
for (const [file, codes, waits] of pages) {
  if (list.length && codes !== named[0][1]) report(file, 1, `<html> should have data-vk-languages="${named[0][1]}" like ${named[0][0]}`);
  if (codes && !waits) report(file, 1, 'no script in <head> hides the page while its words load: copy the one in step 1 of features/languages/client.js');
}
const words = new Map();
for (const code of list) {
  const file = `public/languages/${code}.json`;
  if (!CODE.test(code)) { report(file, 1, `"${code}" is not a language code`); continue; }
  try {
    const data = JSON.parse(fs.readFileSync(path.join(app, file), 'utf8').replace(/^\uFEFF/, ''));
    if (data !== null && typeof data === 'object' && !Array.isArray(data)) words.set(code, data);
    else report(file, 1, 'must be an object, { "key": "words" }');
  } catch (err) {
    report(file, 1, err.code === 'ENOENT' ? 'this file is missing' : `not JSON: ${err.message}`);
  }
}
const folder = path.join(app, 'public', 'languages');
for (const f of fs.existsSync(folder) ? fs.readdirSync(folder) : []) {
  if (list.length && f.endsWith('.json') && !list.includes(f.slice(0, -5))) report(`public/languages/${f}`, 1, 'not in data-vk-languages, so never offered');
}
const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const own = words.get(list[0]) || {};
const needed = new Set([...Object.keys(own), ...used.keys()]);
if (picker && list.length > 1) needed.add('vk.language').add('vk.failed');
const holes = (entry) => JSON.stringify(entry || '').match(/\{\w+\}/g) || [];
// The language and how it is written: en-GB may well be a copy of en, zh-Hant may not be one of zh-Hans.
const written = (code) => { const l = new Intl.Locale(code).maximize(); return `${l.language}-${l.script}`; };
for (const [code, data] of words) {
  const file = `public/languages/${code}.json`;
  const forms = new Set(['other']);
  const rules = new Intl.PluralRules(code);
  for (let n = 0; n <= 200; n += 1) forms.add(rules.select(n));
  if (words.has(list[0]) && written(code) !== written(list[0]) && JSON.stringify(data) === JSON.stringify(own)) report(file, 1, `an unchanged copy of ${list[0]}.json: translate it`);
  for (const key of needed) {
    const entry = has(data, key) ? data[key] : null;
    // A counted word written as one string would read wrongly for some numbers.
    const counted = isMap(entry) || (typeof entry === 'string' && isMap(own[key]) && forms.size > 1);
    if (counted) {
      const lack = [...forms].filter((f) => typeof entry[f] !== 'string' || !entry[f].trim());
      if (lack.length) report(file, 1, `"${key}" needs the forms ${lack.join(', ')}`);
    } else if (typeof entry !== 'string' || !entry.trim()) {
      report(file, 1, `no words for "${key}" (${used.has(key) ? `used at ${used.get(key)}` : `it is in ${list[0]}.json`})`);
      continue;
    }
    if (!has(own, key)) continue;
    const [theirs, ours] = [holes(entry), holes(own[key])];
    const extra = theirs.find((h) => !ours.includes(h));
    const lost = ours.find((h) => !theirs.includes(h));
    if (extra) report(file, 1, `"${key}" has ${extra}, which ${list[0]}.json does not`);
    if (lost) report(file, 1, `"${key}" has lost ${lost}, which ${list[0]}.json has`);
  }
}

if (problems.size) {
  console.log([...problems].join('\n'));
  console.log(`\n${problems.size} to fix. A word that stays as it is (a name, a brand) gets translate="no", in a script a \`translate: no\` comment.`);
  process.exitCode = 1;
} else {
  console.log('languages: nothing left to translate that this check can see');
}
console.log(UNSEEN);
