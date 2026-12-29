// levels: points, levels and badges for what people do in the app: lessons, habits, chores,
// books. For apps, not games. (Server side: server.js here. This comment is the whole manual.)
//
// 1. Say what earns points, in features/levels/rules.js:
//
//   levels.rule('lesson-done', { points: 20, perDay: 10, label: 'Finish a lesson' });
//                       // perDay: how many times a day it counts. label: shown under "How to earn points"
//   levels.badge('first-week', { name: 'First week', how: 'Finish 7 lessons', act: 'lesson-done', times: 7, icon: 'flame' });
//   levels.badge('regular', { name: 'Regular', how: 'Learn on 30 days', icon: '30', when: (counts, me) => me.days >= 30 });
//                       // counts['lesson-done']: how often it earned. me: { points, level, days }
//                       // icon: star flame book heart bolt trophy flag check moon leaf, or up to 3 characters
//   levels.names(['Beginner', 'Learner', 'Scholar']);         // optional: a level's own name; the last one stays
//   levels.curve((level) => 50 * level * (level - 1));        // optional: the points a level takes (this is the usual one)
//   levels.board(true);                                       // optional: a board. Each person chooses to be on it, and under what name
//
// 2. Give the points where the app's own SERVER saves the act, never from the page:
//
//   const levels = require('../features/levels/server');      // in lib/; from server.js: './features/levels/server'
//   levels.give(req, 'lesson-done', lesson.id);
//
//   The last argument is the act's own id: the same one counts once, ever. Give it only for an act
//   the server knows is real (this lesson exists): an id the browser made up would be a new act.
//   For "once a day", like a visit, leave it out and set perDay: 1. It never throws, and does nothing
//   while the switch is off. An act undone later keeps its points.
//
// 3. Show it, and look again after an act. A new level gets one short, calm moment by itself:
//
//   <div data-vk="levels"></div>             data-show="level badges ways board" picks parts (all of them without it)
//   await saveLesson(); vkLevels.refresh();
//
// A chore app, where a parent approves and the child gets the points:
//
//   levels.rule('chore', { points: 10, label: 'Do a chore' });                      // rules.js
//   if (approve(chore)) levels.give(chore.childId, 'chore', chore.id);              // lib/chores.js
//
// An app without accounts, that knows people by a key its page sends, tells both sides:
//
//   levels.person((req) => require('../../lib/lists').idOf(req));                   // rules.js; null = nobody
//   window.vkLevels = { headers: () => ({ 'X-My-Key': key }) };                   // app.js, before /vk-features.js
//
//   vkLevels.me()      { points, level, name, left, ... } or null      vkLevels.mount(el)   draw a spot added later
//   vkLevels.words = { badges: 'Insignias' }    other words for WORDS below (a word_one, word_few for plurals);
//                      window.vkLevels = { words } before /vk-features.js shows them from the start
//   document.addEventListener('vk-levels', (e) => e.detail)      { me, badges } after each change
//
// Looks: --vk-levels-accent and --vk-levels-on-accent (text on it), else the page's --accent and --on-accent; --radius.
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
      level: 'Level {level}', points: '{n} points', points_one: '{n} point', left: '{n} points to level {level}', left_one: '{n} point to level {level}',
      top: 'The highest level. Nothing left to climb.', reached: 'You reached level {level}',
      sign_in: 'Sign in to earn points and badges', sign_in_now: 'Sign in',
      badges: 'Badges', some: '{now} of {of}', earned: 'Earned', earned_on: 'Earned {date}', to_earn: 'Still to earn', none_yet: 'Your first badge will show up here.', all: 'Show all {n}',
      ways: 'How to earn points', per_day: 'Up to {n} times a day', per_day_one: 'Once a day',
      board: 'Board', nobody: 'Nobody is on the board yet.', you: 'You', join_note: 'Only people who choose to are here. They show this name, their level and points.',
      name: 'Name to show', join: 'Put me on the board', on_board: 'You are on the board as {name}.', leave: 'Take me off', gone: 'The owner of this app took your name off the board.',
      need_name: 'Type a name first.', remove: 'Remove {name}', sure: 'Remove for good?',
      failed: 'That did not work. Try again.', not_loaded: 'Points could not be loaded.', again: 'Try again',
    };
    const early = window.vkLevels || {}; // what the app's own script set before this one ran
    let own = early.words || {};
    let headers = early.headers || null;
    const lang = () => { try { return Intl.getCanonicalLocales(document.documentElement.lang)[0]; } catch { return undefined; } };
    /** A line of WORDS with its values, numbers in the page's language. {n} also picks the plural. */
    const t = (key, v = {}) => {
      const form = 'n' in v ? `${key}_${new Intl.PluralRules(lang()).select(v.n)}` : key;
      return (own[form] || own[key] || WORDS[form] || WORDS[key]).replace(/\{(\w+)\}/g, (all, k) => (!(k in v) ? all : typeof v[k] === 'number' ? new Intl.NumberFormat(lang()).format(v[k]) : v[k]));
    };

    const CSS = '.vk-levels,.vkl-moment{--vkl:var(--vk-levels-accent,var(--accent,#2563eb));--vkl-on:var(--vk-levels-on-accent,var(--on-accent,oklch(from var(--vkl) clamp(0,(.68 - l)*1000,1) 0 0)));--vkl-line:color-mix(in srgb,currentColor 18%,transparent);--vkl-soft:color-mix(in srgb,currentColor 6%,transparent);--vkl-round:var(--radius,1rem)}.vk-levels{display:grid;gap:2rem;margin-block:1rem;font:inherit;color:inherit;text-align:start;overflow-wrap:anywhere}.vk-levels [hidden]{display:none!important}.vk-levels :is(p,h3,h4,ul,ol,li,details,form){margin:0;padding:0;border:0;background:none;box-shadow:none;list-style:none;color:inherit}.vk-levels h3{font-size:1.125em;font-weight:700;line-height:1.3}.vk-levels h4{margin-block:1.25rem .625rem;font-size:.875em;font-weight:600}.vk-levels :is(h4,.vkl-small){color:color-mix(in srgb,currentColor 76%,transparent)}.vkl-small{font-size:.875em;font-weight:400;line-height:1.4}'
      + '.vk-levels .vkl-card{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:1rem;min-block-size:9.5rem;box-sizing:border-box;padding:1.25rem;border:1px solid var(--vkl-line);border-radius:var(--vkl-round);background:var(--vkl-soft)}.vkl-title{font-size:1.375em;font-weight:800;line-height:1.2}.vkl-wide{grid-column:1/-1;display:grid;gap:.5rem}.vkl-bar{block-size:.625rem;border-radius:1rem;background:color-mix(in srgb,currentColor 14%,transparent);overflow:hidden}.vkl-bar i{display:block;block-size:100%;border-radius:inherit;background:var(--vkl);transition:inline-size .7s ease-out}.vk-levels .vkl-news:empty{display:none}.vkl-news{font-weight:600}'
      + '.vkl-medal{position:relative;display:grid;place-items:center;flex:none;inline-size:3.5rem;block-size:3.5rem;color:var(--vkl-on)}.vkl-medal.vkl-big{inline-size:5rem;block-size:5rem;margin-inline-start:-.5rem;font-size:1.5rem}.vkl-medal svg{position:absolute;inset:0;inline-size:100%;block-size:100%}.vkl-medal path{fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}.vkl-medal .vkl-hex{fill:var(--vkl);stroke:var(--vkl);stroke-width:6}.vkl-medal .vkl-in{stroke-width:1;opacity:.45}.vkl-medal b{position:relative;font-weight:800;line-height:1;letter-spacing:-.02em}.vkl-medal.vkl-not{color:color-mix(in srgb,currentColor 62%,transparent)}.vkl-medal.vkl-not .vkl-hex{fill:var(--vkl-line);stroke:var(--vkl-line);stroke-width:0}.vkl-medal.vkl-not .vkl-in{display:none}'
      + '.vk-levels .vkl-head{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:.25rem 1rem}.vk-levels .vkl-badges{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,9.5rem),1fr));gap:.75rem}.vk-levels .vkl-badges li{display:grid;align-content:start;justify-items:center;gap:.375rem;box-sizing:border-box;padding:1.125rem .75rem;border:1px solid var(--vkl-line);border-radius:var(--vkl-round);text-align:center;text-wrap:balance}.vk-levels .vkl-badges .vkl-has{background:var(--vkl-soft)}.vkl-badges b{line-height:1.25}.vkl-badges .vkl-bar{inline-size:70%;block-size:.375rem;margin-block-start:.25rem}'
      + '.vk-levels summary{display:flex;align-items:center;justify-content:space-between;min-block-size:2.75rem;margin:0;padding:0;font-size:1.125em;font-weight:700;color:inherit;cursor:pointer;list-style:none}.vk-levels summary::-webkit-details-marker{display:none}.vk-levels summary::after{content:"";inline-size:.5rem;block-size:.5rem;margin:0 .375rem;border:solid currentColor;border-width:0 2px 2px 0;background:none;transform:translateY(-.125rem) rotate(45deg)}.vk-levels details[open]>summary::after{transform:translateY(.125rem) rotate(225deg)}.vk-levels .vkl-rows>li{display:flex;align-items:center;gap:.75rem;min-block-size:3.25rem;padding:.5rem 0;border-block-end:1px solid var(--vkl-line)}.vk-levels .vkl-rows>li:last-child{border-block-end:0}.vkl-rows .vkl-main{flex:1;min-inline-size:0}.vkl-rows b,.vkl-num{font-variant-numeric:tabular-nums;white-space:nowrap}.vkl-place{min-inline-size:1.75rem;text-align:center;font-weight:700}.vk-levels .vkl-board>li{padding-inline:.5rem .75rem}.vk-levels .vkl-rows>.vkl-me{border-radius:.75rem;border-block-end-color:transparent;background:color-mix(in srgb,var(--vkl) 16%,transparent)}'
      + '.vk-levels .vkl-btn{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;inline-size:auto;min-inline-size:2.75rem;min-block-size:2.75rem;margin:0;padding:.375rem 1.125rem;border:1px solid color-mix(in srgb,currentColor 45%,transparent);border-radius:999px;background:transparent;box-shadow:none;color:inherit;font:inherit;font-weight:600;line-height:1.2;cursor:pointer}.vk-levels .vkl-btn.vkl-go{border-color:var(--vkl);background:var(--vkl);color:var(--vkl-on)}.vk-levels .vkl-btn:disabled{opacity:.55;cursor:default}.vk-levels :is(.vkl-btn,summary,input):focus-visible{outline:3px solid var(--vkl);outline-offset:2px}.vk-levels .vkl-more{justify-self:start;margin-block-start:.75rem}.vk-levels .vkl-join{display:grid;justify-items:start;gap:.625rem;margin-block-start:1rem}.vk-levels .vkl-join form{display:flex;flex-wrap:wrap;align-items:end;gap:.625rem;inline-size:100%;max-inline-size:32rem}.vk-levels label{display:grid;flex:1 1 12rem;gap:.375rem;margin:0;font-weight:600;color:inherit}.vk-levels input{box-sizing:border-box;inline-size:100%;block-size:2.75rem;min-block-size:0;margin:0;padding:.5rem .875rem;border:1px solid color-mix(in srgb,currentColor 45%,transparent);border-radius:.75rem;background:var(--vkl-soft);box-shadow:none;color:inherit;font:inherit;font-weight:400;font-size:max(1rem,16px)}'
      + '.vkl-moment{position:fixed;z-index:70;inset-block-start:calc(env(safe-area-inset-top) + 1rem);inset-inline:0;display:flex;align-items:center;gap:1rem;box-sizing:border-box;inline-size:fit-content;max-inline-size:min(24rem,calc(100% - 2rem));margin-inline:auto;padding:1rem 1.5rem 1rem 1rem;padding-inline:1rem 1.5rem;border:1px solid var(--vkl-line);border-radius:1.5rem;background-image:linear-gradient(var(--vkl-soft),var(--vkl-soft));box-shadow:0 1rem 3rem rgba(0,0,0,.28);font:inherit;text-align:start;pointer-events:none;animation:vkl-come .5s cubic-bezier(.2,.8,.2,1) both}.vkl-moment p{margin:0;color:inherit}.vkl-moment.vkl-go-away{opacity:0;transform:translateY(-.75rem);transition:opacity .4s,transform .4s}.vkl-moment .vkl-big{animation:vkl-grow .7s .15s cubic-bezier(.3,1.4,.5,1) both}@keyframes vkl-come{from{opacity:0;transform:translateY(-1.25rem)}}@keyframes vkl-grow{from{opacity:0;transform:scale(.6)}}@media (prefers-reduced-motion:reduce){.vkl-bar i{transition:none}}@media (forced-colors:active){.vkl-bar{border:1px solid}.vkl-bar i{background:Highlight}}';

    const SVG = 'http://www.w3.org/2000/svg';
    const ICONS = new Map(Object.entries({
      star: 'M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z',
      flame: 'M12 3c.5 3.4 5.7 5.5 5.7 10.7a5.7 5.7 0 0 1-11.4 0c0-2.1 1-3.6 2.3-4.8.2 1.6.9 2.5 1.9 2.9C10.2 8.7 10.6 5.5 12 3z',
      book: 'M12 6.5C10 5 7 4.5 3.5 5v13.5c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5zM12 6.5V20',
      heart: 'M12 19.7S3.7 15 3.7 9.2A4.4 4.4 0 0 1 12 7a4.4 4.4 0 0 1 8.3 2.2c0 5.8-8.3 10.5-8.3 10.5z',
      bolt: 'M13.5 3L5.5 13.5H11L10 21l8.5-11H13z',
      trophy: 'M8 4h8v6a4 4 0 0 1-8 0zM8 6H4.5c0 3 1.3 4.7 3.7 5M16 6h3.5c0 3-1.3 4.7-3.7 5M12 14v5.5M8.5 20h7',
      flag: 'M6 21V4.5C10 2 14 7 18.5 4.5V13C14 15.5 10 10.5 6 13',
      check: 'M5 12.5l4.7 4.7L19.5 7.5',
      moon: 'M19.5 14.5A8 8 0 1 1 9.5 4.5a6.5 6.5 0 0 0 10 10z',
      leaf: 'M6.5 17.5C2.5 10 9 4 20 4c.5 11-5.5 17-13.5 13.5zM4 20.5c2.5-5 5.5-8 9.5-10',
    }));
    const shape = (d, cls) => { const p = document.createElementNS(SVG, 'path'); p.setAttribute('d', d); if (cls) p.setAttribute('class', cls); return p; };
    /** The six-sided medal, with one of ICONS or a few characters in it. Only a picture: what it says is beside it in words. */
    const medal = (inside, cls = '') => {
      const box = kit.el('span', `vkl-medal ${cls}`);
      const svg = document.createElementNS(SVG, 'svg');
      box.setAttribute('aria-hidden', 'true');
      svg.setAttribute('viewBox', '0 0 48 48');
      svg.append(shape('M24 5 40.500 14.500v19L24 43 7.500 33.500v-19z', 'vkl-hex'), shape('M24 6.500 39.200 15.300v17.400L24 41.500 8.800 32.700V15.300z', 'vkl-in'));
      box.append(svg);
      if (ICONS.has(inside)) {
        const icon = shape(ICONS.get(inside));
        icon.setAttribute('transform', 'translate(12 12)');
        svg.append(icon);
      } else box.append(kit.el('b', '', [...inside].slice(0, 3).join('')));
      return box;
    };
    const button = (label, cls, press) => {
      const b = kit.el('button', `vkl-btn ${cls}`, label);
      b.type = press ? 'button' : 'submit';
      if (press) b.addEventListener('click', press);
      return b;
    };
    const small = (words) => kit.el('p', 'vkl-small', words);
    const bar = (part) => { const b = kit.el('div', 'vkl-bar'); const i = kit.el('i'); i.style.inlineSize = `${part * 100}%`; b.append(i); return b; };

    // ---- what the server says ----
    const call = (method, path, body) => kit.send(method, `/api/levels/${path}`, body, headers ? headers() : {});
    const who = () => JSON.stringify([kit.token(), headers ? headers() : 0]);
    const spots = new Map();
    let data = null;    // the last answer, or null
    let whose = who();  // the person it is about
    let failed = false;
    let news = '';      // the new level, said in the page where nothing may move
    let turn = 0;
    let latest = null;
    let asked = 0;
    let zoned = '';     // whose time zone was sent already
    /** Someone else, or nobody: nothing of the last person stays on the page, nor is still to come. */
    const forget = () => { news = ''; showing = null; for (const card of document.querySelectorAll('.vkl-moment')) card.remove(); drawAll(); };
    const drawAll = () => { for (const [el, s] of spots) if (el.isConnected) s.draw(); else spots.delete(el); };
    /** Ask again. Resolves to { points, level, ... }, or null when nobody is signed in. Only the newest answer, about the person still here, is shown. */
    const refresh = () => {
      const mine = turn += 1;
      const as = who();
      asked = Date.now();
      if (as !== whose) { whose = as; data = null; forget(); }
      latest = call('GET', 'mine').then((next) => {
        if (mine !== turn) return latest;
        if (as !== who()) return refresh();
        const changed = JSON.stringify(next) !== JSON.stringify(data);
        const back = failed;
        failed = false;
        if (data && data.me && !next.me) forget(); // signed out where the page could not tell
        data = next;
        if (changed || back) drawAll();
        if (changed) {
          document.dispatchEvent(new CustomEvent('vk-levels', { detail: { me: data.me, badges: data.badges } }));
        }
        const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (data.on && data.me && data.me.zone !== zone && zoned !== as) { zoned = as; call('POST', 'me', { zone }).catch(() => {}); } // UTC until it arrives
        if (data.on && data.me && data.me.level > data.me.seen) moment(data.me, as);
        return data.me;
      }, () => {
        if (mine !== turn) return latest;
        failed = true;
        drawAll();
        return data && data.me;
      });
      return latest;
    };

    // ---- a new level ----
    const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
    const FIELD = 'input:not([type=button],[type=submit],[type=checkbox],[type=radio]),textarea,select,[contenteditable]:not([contenteditable=false])';
    let typed = null; // the field last typed in, until its form is sent
    document.addEventListener('input', (e) => { typed = e.target.matches && e.target.matches(FIELD) ? { field: e.target, at: Date.now() } : typed; }, true);
    for (const name of ['submit', 'reset']) document.addEventListener(name, () => { typed = null; }, true);
    /** Is a form being filled in, a dialog open, or nobody looking? Then the moment waits. */
    const busy = () => {
      const at = document.activeElement;
      return document.hidden || (at && at.matches(FIELD)) || document.querySelector('dialog[open]')
        || (typed && typed.field.isConnected && typed.field.value && Date.now() - typed.at < 60000 && typed.field.getClientRects().length > 0);
    };
    let showing = null; // the one on its way or on the page
    const moment = async (me, as) => {
      const key = `${as} ${me.level}`;
      if (showing && showing.key === key) return;
      const mine = showing = { key };
      const still = () => as === who() && showing === mine; // asked right after each wait: who is signed in can change during any of them
      const wait = async () => { while (busy() && still()) await sleep(700); };
      try {
        await wait();
        if (!still()) return;
        const { first } = await call('POST', 'me', { seen: me.level });
        if (!first) return; // another page showed it
        await wait();
      } catch { if (showing === mine) showing = null; return; } // not saved: the next look tries again
      if (!still()) return;
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        news = t('reached', { level: me.level });
        drawAll();
        return;
      }
      kit.css('vk-levels-css', CSS);
      const card = kit.el('div', 'vkl-moment');
      // The page's own two colors, as they are: every page has a readable pair.
      const solid = [document.body, document.documentElement].map((el) => getComputedStyle(el)).find((c) => !/^(transparent|.*[,/] *0\))$/.test(c.backgroundColor));
      card.style.backgroundColor = solid ? solid.backgroundColor : 'Canvas';
      card.style.color = solid ? solid.color : 'CanvasText';
      card.setAttribute('role', 'status');
      document.body.append(card);
      const lines = kit.el('div');
      lines.append(kit.el('p', 'vkl-title', me.name || t('level', { level: me.level })), small(t('reached', { level: me.level })));
      card.append(medal(new Intl.NumberFormat(lang()).format(me.level), 'vkl-big'), lines);
      try { if (window.vkSound) window.vkSound.play('success'); } catch { /* no sound */ }
      for (let i = 0; i < 40 && !busy() && card.isConnected && still(); i += 1) await sleep(100); // 4 seconds, or until someone starts to type
      card.classList.add('vkl-go-away');
      await sleep(400);
      card.remove();
    };

    // ---- one spot on the page ----
    const FEW = 6; // badges of each list shown at first
    const build = (el) => {
      const parts = (el.dataset.show || 'level badges ways board').split(/\s+/);
      const drawn = {}; // what each part was last drawn from: the same again keeps its focus and what is typed in it
      const s = { all: false, same: (part, from) => { const key = JSON.stringify([from, own, whose]); const same = drawn[part] === key; drawn[part] = key; return same; } };
      const box = kit.el('div', 'vk-levels');
      const card = kit.el('div', 'vkl-card');
      const face = kit.el('div', 'vkl-face');
      const top = kit.el('div', 'vkl-lines');
      const under = kit.el('div', 'vkl-wide');
      const progress = bar(0);
      const left = small('');
      const said = kit.el('p', 'vkl-news');
      const badges = kit.el('section');
      const ways = kit.el('details');
      const board = kit.el('section');
      const rows = kit.el('div');
      const join = kit.el('div', 'vkl-join');
      const status = kit.el('p', 'vkl-news');
      for (const p of [said, status]) p.setAttribute('role', 'status');
      progress.setAttribute('role', 'progressbar');
      under.append(progress, left, said);
      board.append(kit.el('h3'), rows, join, status);
      box.append(...[['level', card], ['badges', badges], ['ways', ways], ['board', board]].filter(([name]) => parts.includes(name)).map(([, part]) => part));

      const drawLevel = () => {
        const { me } = data;
        const open = window.vkSignIn && window.vkSignIn.open;
        const n = me && new Intl.NumberFormat(lang()).format(me.level);
        face.replaceChildren(medal(me ? n : 'star', me ? 'vkl-big' : 'vkl-big vkl-not'));
        if (me) top.replaceChildren(kit.el('p', 'vkl-title', me.name || t('level', { level: me.level })), small([me.name && t('level', { level: me.level }), t('points', { n: me.points })].filter(Boolean).join(' \u00b7 ')));
        else top.replaceChildren(kit.el('p', 'vkl-title', t('sign_in')));
        if (me) {
          const part = me.next ? Math.min(1, Math.max(0, me.points - me.from) / (me.next - me.from)) : 1;
          left.textContent = me.next ? t('left', { n: me.left, level: me.level + 1 }) : t('top');
          progress.firstChild.style.inlineSize = `${part * 100}%`;
          for (const [k, v] of [['valuemin', 0], ['valuemax', 100], ['valuenow', Math.floor(part * 100)], ['valuetext', left.textContent], ['label', t('level', { level: me.level })]]) progress.setAttribute(`aria-${k}`, v);
        }
        said.textContent = failed ? t('not_loaded') : news; // the last known points stay
        if (s.same('card', [Boolean(me), Boolean(open)])) return; // the bar stays where it is, so it can move
        card.replaceChildren(face, top, ...(me ? [under] : open ? [button(t('sign_in_now'), 'vkl-go vkl-more vkl-wide', () => { open(); })] : []));
      };
      const badge = (b) => {
        const li = kit.el('li', b.earned ? 'vkl-has' : '');
        li.append(medal(b.icon, b.earned ? '' : 'vkl-not'), kit.el('b', '', b.name));
        if (b.how) li.append(small(b.how));
        if (b.earned && b.at) li.append(small(t('earned_on', { date: new Intl.DateTimeFormat(lang(), { dateStyle: 'medium' }).format(new Date(b.at)) })));
        if (!b.earned && b.of > 1 && data.me) li.append(bar(b.now / b.of), small(t('some', { now: b.now, of: b.of })));
        return li;
      };
      const drawBadges = () => {
        badges.hidden = !data.badges.length;
        if (s.same('badges', [data.badges, s.all])) return;
        const has = data.badges.filter((b) => b.earned).sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')));
        const not = data.badges.filter((b) => !b.earned);
        const head = kit.el('div', 'vkl-head');
        head.append(kit.el('h3', '', t('badges')));
        if (data.me) head.append(small(t('some', { now: has.length, of: data.badges.length })));
        const lists = [[has, 'earned'], [not, 'to_earn']].filter(([list]) => list.length).flatMap(([list, title]) => {
          const ul = kit.el('ul', 'vkl-badges');
          ul.setAttribute('role', 'list');
          ul.append(...(s.all ? list : list.slice(0, FEW)).map(badge));
          return [kit.el('h4', '', t(title)), ul];
        });
        const more = !s.all && (has.length > FEW || not.length > FEW);
        badges.replaceChildren(head, ...(data.me && !has.length ? [small(t('none_yet'))] : []), ...lists, ...(more ? [button(t('all', { n: data.badges.length }), 'vkl-more', () => {
          s.all = true;
          drawBadges();
          const next = badges.querySelectorAll('li')[Math.min(FEW, has.length)]; // the first one that was not there
          if (next) { next.tabIndex = -1; next.focus({ preventScroll: true }); }
        })] : []));
      };
      const drawWays = () => {
        ways.hidden = !data.ways.length;
        if (s.same('ways', data.ways)) return;
        const list = kit.el('ul', 'vkl-rows');
        list.setAttribute('role', 'list');
        for (const w of data.ways) {
          const li = kit.el('li');
          const main = kit.el('div', 'vkl-main');
          main.append(kit.el('p', '', w.label));
          if (w.perDay) main.append(small(t('per_day', { n: w.perDay })));
          li.append(main, kit.el('b', '', t('points', { n: w.points })));
          list.append(li);
        }
        if (!ways.firstChild) ways.open = !data.me || !data.me.points; // open while there is nothing yet
        const title = kit.el('summary', '', t('ways'));
        title.style.color = 'inherit'; // some page styles gray an open one
        ways.replaceChildren(title, list);
      };
      /** Do something about the board, say so when it fails, and look again. */
      const act = async (b, path, body) => {
        b.disabled = true;
        status.textContent = '';
        try { await call('POST', path, body); } catch { status.textContent = t('failed'); }
        b.disabled = false;
        await refresh();
      };
      const empty = () => { for (const part of [rows, join, status]) part.replaceChildren(); delete drawn.join; };
      const drawBoard = () => {
        const now = data.board;
        board.hidden = !now;
        if (!now) return empty();
        board.firstChild.textContent = t('board');
        const list = kit.el('ol', 'vkl-rows vkl-board');
        list.setAttribute('role', 'list');
        for (const p of now.people) {
          const li = kit.el('li', p.me ? 'vkl-me' : '');
          const main = kit.el('div', 'vkl-main');
          const name = kit.el('p');
          name.append(kit.el('bdi', '', p.name), p.me ? ` (${t('you')})` : ''); // bdi: a name in another direction moves nothing
          main.append(name, small(t('level', { level: p.level })));
          li.append(kit.el('span', 'vkl-place', new Intl.NumberFormat(lang()).format(p.place)), main, kit.el('span', 'vkl-num', t('points', { n: p.points })));
          if (p.id) {
            const b = button('\u00d7', '', () => { if (b.dataset.sure) act(b, 'remove', { id: p.id }); else { b.dataset.sure = '1'; b.textContent = t('sure'); } });
            b.setAttribute('aria-label', t('remove', { name: p.name }));
            li.append(b);
          }
          list.append(li);
        }
        rows.replaceChildren(now.people.length ? list : small(t('nobody')));
        join.hidden = !now.canJoin;
        if (s.same('join', [now.name, now.gone])) return undefined;
        if (now.gone) return join.replaceChildren(small(t('gone')));
        if (now.name) return join.replaceChildren(small(t('on_board', { name: `\u2068${now.name}\u2069` })), button(t('leave'), '', (e) => act(e.currentTarget, 'board', { on: false })));
        const form = kit.el('form');
        const label = kit.el('label', '', t('name'));
        const field = kit.el('input');
        const go = button(t('join'), 'vkl-go');
        Object.assign(field, { type: 'text', maxLength: 30, autocomplete: 'nickname' });
        form.noValidate = true;
        label.append(field);
        form.append(label, go);
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          if (field.value.trim()) return act(go, 'board', { on: true, name: field.value });
          status.textContent = t('need_name');
          return field.focus();
        });
        return join.replaceChildren(small(t('join_note')), form);
      };

      s.draw = () => {
        if (data && !data.on) { if (box.isConnected) box.remove(); return; }
        kit.css('vk-levels-css', CSS);
        if (!box.isConnected) el.replaceChildren(box);
        box.setAttribute('aria-busy', String(!data && !failed));
        if (data) { drawLevel(); drawBadges(); drawWays(); drawBoard(); return; }
        for (const part of [badges, ways, board]) part.hidden = true;
        for (const part of [badges, ways]) part.replaceChildren();
        empty();
        for (const part of Object.keys(drawn)) delete drawn[part];
        card.replaceChildren(...(failed ? [kit.el('p', 'vkl-wide', t('not_loaded')), button(t('again'), 'vkl-more vkl-wide', () => { failed = false; drawAll(); refresh(); })] : []));
      };
      return s;
    };
    const mount = (root) => {
      const el = root || document;
      const all = [...el.querySelectorAll('[data-vk="levels"]')];
      if (el.matches && el.matches('[data-vk="levels"]')) all.push(el);
      const fresh = all.filter((spot) => !spots.has(spot));
      for (const spot of fresh) { const s = build(spot); spots.set(spot, s); s.draw(); }
      if (fresh.length && !asked) refresh();
    };

    window.vkLevels = {
      refresh, mount,
      me: () => (data && whose === who() ? data.me : null),
      get words() { return own; },
      set words(w) { own = w || {}; drawAll(); },
      get headers() { return headers; },
      set headers(fn) { headers = fn; if (asked) refresh(); },
    };
    for (const name of ['vk-session', 'vk-sign-in', 'vk-reset']) document.addEventListener(name, () => { if (asked) refresh(); });
    // Points can come while the page is not looked at: a parent approved the chore.
    document.addEventListener('visibilitychange', () => { if (!document.hidden && asked && Date.now() - asked > 20000) refresh(); });
    kit.ready(() => mount(document));
    kit.done();
  } catch (err) {
    console.error('[vk-features] levels:', err);
  }
})();
