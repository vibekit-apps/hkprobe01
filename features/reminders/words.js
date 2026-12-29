// Every word the reminders feature says from the server: its emails, the two small
// pages their links open (yes and stop), and its error messages. Its other languages
// are in words/<code>.json, the English here being the key, and a line of the app's
// own goes in features/words/<code>.json. {app}, {text} and {n} are filled in. The
// emails and the pages are in the app's own language, that of public/index.html;
// an error is in the caller's. (What the page itself says: client.js.)
'use strict';

const fs = require('fs');
const path = require('path');
const { t, fail } = require('./guard');

let loader = null;
try { loader = require('../loader'); } catch { /* this folder is used without one */ }

const WORDS = {
  app: '',             // the app's name; empty takes the <title> of public/index.html
  lang: '',            // the emails' dates and pages, as 'en-GB'; empty takes the language of public/index.html
  dir: '',             // 'rtl' or 'ltr'; empty goes by that language
  accent: '#1f5fd6',   // the button's colour; its text is white, so keep it dark enough to read

  // The first email. It never holds what was typed: a stranger may have typed this address.
  firstSubject: (v) => t(null, 'Do you want reminders from {app}?', v),
  firstSubjectPlain: () => t(null, 'Do you want these reminders?'),
  firstText: (v) => t(null, 'Someone asked for reminders from {app} at this address. Was it you?', v),
  firstButton: () => t(null, 'Yes, remind me'),
  firstIgnore: () => t(null, 'If it was not you, do nothing and no reminder will come.'),
  firstStop: () => t(null, 'Do not write to me again'),

  // A reminder.
  dueSubject: (v) => t(null, 'Reminder: {text}', v),
  dueSubjectMany: (v) => t(null, { one: '{n} reminder from {app}', other: '{n} reminders from {app}' }, v),
  dueSubjectPlain: () => t(null, 'Your reminder'),
  dueOpen: (v) => t(null, 'Open {app}', v),
  dueStop: () => t(null, 'Stop these emails'),

  // The pages the links open.
  yesTitle: (v) => t(null, 'Get reminders from {app}?', v),
  yesText: () => t(null, 'Someone asked for reminders at your email address. If it was you, press the button.'),
  yesButton: () => t(null, 'Yes, remind me'),
  onTitle: () => t(null, 'You will get reminders'),
  onText: () => t(null, 'They come to your email when they are due, or a little later. Every one has a link to stop them.'),
  stopTitle: (v) => t(null, 'Stop emails from {app}?', v),
  stopText: () => t(null, 'No more reminders will come to this email address.'),
  stopButton: () => t(null, 'Stop these emails'),
  offTitle: () => t(null, 'The emails are stopped'),
  offText: () => t(null, 'No more reminders will come to this email address. Changed your mind?'),
  offButton: () => t(null, 'Turn them back on'),
  goneTitle: () => t(null, 'This link no longer works'),
  goneText: (v) => t(null, 'No reminders are sent for it. You can ask for them again in {app}.', v),
  open: (v) => t(null, 'Open {app}', v),
};

/** The errors, shown to the person as they are, in the caller's language; each with the status it is answered with. */
const WRONG = {
  noDevice: (status) => fail(status, 'This device could not be recognised. Reload the page and try again.'),
  notYours: (status) => fail(status, 'That reminder is not there any more.'),
  switched: (status) => fail(status, 'The owner signed in or out, so this reminder was not set. Reload the page and try again.'),
  needText: (status) => fail(status, 'Say what to remind you of.'),
  longText: (status) => fail(status, 'Keep it to 200 characters.'),
  needTime: (status) => fail(status, 'Pick a time.'),
  needDate: (status) => fail(status, 'Pick a day.'),
  needDays: (status) => fail(status, 'Pick at least one day of the week.'),
  needRepeat: (status) => fail(status, 'Pick how often: once, daily, weekly or monthly.'),
  needZone: (status) => fail(status, 'The time zone was not recognised.'),
  past: (status) => fail(status, 'Pick a time that is still to come.'),
  far: (status) => fail(status, 'Pick a day in the next five years.'),
  badLink: (status) => fail(status, 'A link must be a page of this app.'),
  badFor: (status) => fail(status, 'The name in data-for must be 1 to 80 characters.'),
  linkGone: (status) => fail(status, 'What this reminder was for is gone, so it was not saved.'),
  waits: (status) => fail(status, 'What this is for is off for now, so this reminder waits.'),
  badEmail: (status) => fail(status, 'Check the email address.'),
  needEmail: (status) => fail(status, 'Type your email address first.'),
  noEmail: (status) => fail(status, 'This app cannot send emails yet.'),
  emailFull: (status) => fail(status, 'The app has sent all the emails it can for today. Try again tomorrow.'),
  emailFailed: (status) => fail(status, 'The email could not be sent. Try again in a few minutes.'),
  phoneOwner: (status) => fail(status, 'Only the owner of this app can be told on their phone.'),
  phoneNone: (status) => fail(status, 'Phone reminders are not available for this app.'),
  phoneFull: (status) => fail(status, 'Your phone has all the reminders it can take for now, so this one shows here instead.'),
  badKey: (status) => fail(status, 'A key is 16 to 64 letters, digits, - or _.'),
  changed: (status) => fail(status, 'This reminder was changed in the meantime. Look at it again first.'),
  wasRemoved: (status) => fail(status, 'This reminder was set and then removed. Press the button again to set it anew.'),
  mineFull: (status) => fail(status, 'You have as many reminders as this app keeps. Remove one first.'),
  allFull: (status) => fail(status, 'This app cannot keep any more reminders right now.'),
};

/** The language the emails and the pages are written in, for their dates and their direction; with the region the app's pages name (en-GB). */
const mailLang = () => WORDS.lang || (loader && loader.locale ? loader.locale(t(null, 'en')) : t(null, 'en'));
const RTL = /^(?:ar|ckb|dv|fa|he|ps|sd|ug|ur|yi)\b/;
const rtl = () => (WORDS.dir ? WORDS.dir === 'rtl' : RTL.test(mailLang()));

/** Why `err` came, in the language of `req`; in the app's own without one. */
const why = (req, err) => (err.words ? t(req, ...err.words) : err.message); // words: no, they are WRONG's above

let title = '';
/** The app's name: WORDS.app, else the page's own <title>, else its address. */
function appName() {
  if (WORDS.app) return WORDS.app;
  if (!title) {
    try {
      const m = /<title[^>]*>([^<]{1,200})<\/title>/i.exec(fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'index.html'), 'utf8'));
      title = m ? m[1].replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim().slice(0, 60) : '';
    } catch { /* no such page: its address */ }
    if (!title) { try { title = new URL(process.env.VIBEKIT_APP_URL).host; } catch { return t(null, 'this app'); } }
  }
  return title;
}

/** One of the sentences above, filled in. */
const say = (key, more) => WORDS[key]({ app: appName(), ...more });
const esc = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** The same for HTML; in a right-to-left one the app's name keeps its own direction. */
const line = (key) => esc(say(key, rtl() ? { app: `\u2068${appName()}\u2069` } : {}));

// ── The emails: { subject, plain, html }; `plain` is the subject to use if the first is refused ──
const FONT = "font-family:system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"; // words: no, fonts
const mail = (inside) => `<!DOCTYPE html><html lang="${esc(mailLang())}" dir="${rtl() ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;padding:24px"><div${rtl() ? ' dir="rtl"' : ''} style="max-width:480px;margin:0 auto;${FONT};font-size:16px;line-height:1.5">${inside}</div></body></html>`;
const button = (href, label) => `<p style="margin:24px 0"><a href="${esc(href)}" style="display:inline-block;padding:12px 22px;border-radius:10px;background:${esc(WORDS.accent)};color:#ffffff;text-decoration:none;font-weight:600">${label}</a></p>`;
const small = (inside) => `<p style="margin:16px 0 0;font-size:13px;color:#737373">${inside}</p>`;

function firstEmail({ yes, stop }) {
  return {
    subject: say('firstSubject'),
    plain: say('firstSubjectPlain'),
    html: mail(`<p style="margin:0">${line('firstText')}</p>${button(yes, line('firstButton'))}${small(`${line('firstIgnore')} <a href="${esc(stop)}" style="color:#737373">${line('firstStop')}</a>`)}`),
  };
}

/** list: [{ text, ms, zone, link }], everything due for one person; no `zone`: whose clock to write it on is not known, and it is left out. `home` is the app's address. */
function dueEmail({ list, home, stop }) {
  const when = (x) => {
    const o = { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: x.zone };
    try { return new Intl.DateTimeFormat(mailLang(), o).format(new Date(x.ms)); } catch { return new Intl.DateTimeFormat('en', o).format(new Date(x.ms)); }
  };
  const one = list[0].text;
  return {
    subject: list.length > 1 ? say('dueSubjectMany', { n: list.length }) : say('dueSubject', { text: one.length > 80 ? `${one.slice(0, 79)}…` : one }),
    plain: say('dueSubjectPlain'),
    html: mail(list.map((x) => `<p style="margin:0 0 16px"><strong dir="auto" style="font-size:18px">${esc(x.text)}</strong>${x.zone ? `<br><span style="color:#737373">${esc(when(x))}</span>` : ''}</p>`).join('')
      + button(home + (list.length === 1 && list[0].link ? list[0].link : '/'), line('dueOpen')) + small(`<a href="${esc(stop)}" style="color:#737373">${line('dueStop')}</a>`)),
  };
}

// ── The pages the links open ────────────────────────────────────────────────
// Opening one changes nothing, so a mail scanner that follows every link does no
// harm: the change is the button, a form that needs no script.
const CSS = `:root{color-scheme:light dark;--bg:#f3f4f6;--card:#fff;--fg:#16181d;--mute:#5b616e;--line:#e2e4e9;--accent:${WORDS.accent}}
@media (prefers-color-scheme:dark){:root{--bg:#0f1115;--card:#1a1d23;--fg:#f2f3f5;--mute:#a4abb8;--line:#2c313a}}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;min-height:100dvh;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:max(1.25rem,env(safe-area-inset-top)) 1.25rem max(1.25rem,env(safe-area-inset-bottom));background:var(--bg);color:var(--fg);font:1rem/1.5 system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;-webkit-text-size-adjust:100%}
main{inline-size:100%;max-inline-size:26rem;padding:2rem 1.5rem;border:1px solid var(--line);border-radius:1.25rem;background:var(--card);text-align:center;overflow-wrap:anywhere}
svg{display:block;inline-size:3rem;block-size:3rem;margin:0 auto 1rem;color:var(--mute)}
h1{margin:0 0 .5rem;font-size:1.375rem;line-height:1.25;text-wrap:balance}
p{margin:0;color:var(--mute);text-wrap:pretty}
form{margin:1.5rem 0 0}
button{appearance:none;inline-size:100%;min-block-size:3rem;padding:.75rem 1.25rem;border:1px solid transparent;border-radius:.875rem;background:var(--accent);color:#fff;font-family:inherit;font-size:1rem;font-weight:600;line-height:1.25;cursor:pointer}
button.quiet{background:transparent;border-color:var(--line);color:var(--fg)}
button:hover{filter:brightness(1.08)}
a{display:inline-block;margin-block-start:.75rem;padding:.625rem 1rem;color:var(--mute);font-weight:600;text-underline-offset:.2em}
button:focus-visible,a:focus-visible{outline:3px solid var(--fg);outline-offset:2px}
@media (min-width:40rem){main{padding:2.5rem}}`;
const BELL = '<path d="M6 9.5a6 6 0 0 1 12 0c0 5 2 6.5 2 6.5H4s2-1.5 2-6.5Z"/><path d="M10 19.5a2.2 2.2 0 0 0 4 0"/>';
const ICONS = { ask: BELL, on: '<circle cx="12" cy="12" r="9"/><path d="m8 12.3 2.8 2.7L16 9.5"/>', off: `${BELL}<path d="m4 4 16 16"/>`, gone: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5"/><path d="M12 16.4v.1"/>' };

/** show: 'yes', 'on', 'stop', 'off' or 'gone'. `yes` and `stop` are the addresses its button sends to. */
function page(show, { yes = '', stop = '' } = {}) {
  const [icon, to, key, quiet] = { yes: ['ask', yes, 'yesButton', ''], on: ['on', stop, 'stopButton', 'quiet'], stop: ['ask', stop, 'stopButton', ''], off: ['off', yes, 'offButton', 'quiet'], gone: ['gone', '', '', ''] }[show];
  const [title, text] = [`${show}Title`, `${show}Text`]; // words: no, their names above
  return `<!DOCTYPE html>
<html lang="${esc(mailLang())}" dir="${rtl() ? 'rtl' : 'ltr'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex">
<title>${esc(say(title))}</title>
<style>${CSS}</style>
</head>
<body>
<main>
<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[icon]}</svg>
<h1>${line(title)}</h1>
<p>${line(text)}</p>${to ? `
<form method="post" action="${esc(to)}"><button${quiet ? ` class="${quiet}"` : ''}>${line(key)}</button></form>` : ''}
<a href="/">${line('open')}</a>
</main>
</body>
</html>
`;
}

module.exports = { WORDS, WRONG, why, say, appName, firstEmail, dueEmail, page };
