// The times of a reminder, and its calendar file. No saving and no sending here:
// every function takes what it needs and gives back an answer.
//
// A rule is { repeat, time: 'HH:MM', zone, date?, days?, day?, ms? }:
//   once      on `date` ('YYYY-MM-DD'), or at the exact moment `ms`
//   daily     every day
//   weekly    on `days`, 0 (Sunday) to 6
//   monthly   on `day`, 1 to 31; a month too short for it uses its last day
// `date` on a repeating one is the first day it may fall on.
//
// The time is the one on the clock in `zone`, before and after a clock change. A
// time the change skips (2:30 on a spring night) is taken as if the clock had not
// changed yet, which reads 3:30: the same moment a calendar app gives it. A time
// that comes twice in autumn counts once, the first time.
'use strict';

const MINUTE = 60000;
const DAY = 86400000;
const pad = (n, size = 2) => String(n).padStart(size, '0');
const dayNumber = (date) => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) / DAY;
const dateOf = (number) => new Date(number * DAY).toISOString().slice(0, 10);
const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

const formats = new Map(); // zone -> its clock; making one is slow, using it is not
function clockIn(zone) {
  let f = formats.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    if (formats.size > 800) formats.clear();
    formats.set(zone, f);
  }
  return f;
}

/** Is this the name of a time zone, like 'Europe/London'? */
function isZone(zone) {
  if (typeof zone !== 'string' || !/^[A-Za-z][A-Za-z0-9_+/-]{1,60}$/.test(zone)) return false;
  try { return Boolean(clockIn(zone)); } catch { return false; }
}

/** Is this a day that exists, written 'YYYY-MM-DD'? */
const isDate = (date) => typeof date === 'string' && /^20\d\d-\d\d-\d\d$/.test(date) && Number(date.slice(5, 7)) <= 12 && dateOf(dayNumber(date)) === date;

/** What the clock in `zone` reads at `ms`: { date, min }, the minute of the day. */
function wall(zone, ms) {
  const p = {};
  for (const { type, value } of clockIn(zone).formatToParts(new Date(ms))) p[type] = value;
  return { date: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
}

/** How far that clock is ahead of UTC at `ms`, in ms. */
function offsetAt(zone, ms) {
  const w = wall(zone, ms);
  return dayNumber(w.date) * DAY + w.min * MINUTE - Math.floor(ms / MINUTE) * MINUTE;
}

/** The moment the clock in `zone` reads this day and minute. */
function moment(zone, date, min) {
  const day = dayNumber(date) * DAY;
  const local = day + min * MINUTE;
  const before = offsetAt(zone, day - 15 * 3600000); // before this day starts anywhere on earth
  const after = offsetAt(zone, day + 39 * 3600000); // and after it ends
  if (before === after) return local - before;
  const real = [local - before, local - after].sort((a, b) => a - b).find((x) => offsetAt(zone, x) === local - x);
  return real === undefined ? local - before : real;
}

const lengthOf = (date) => new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0)).getUTCDate();

/** Does the rule fall on this day? */
function falls(rule, date) {
  if (rule.repeat === 'daily') return true;
  if (rule.repeat === 'weekly') return rule.days.includes(new Date(dayNumber(date) * DAY).getUTCDay());
  return Number(date.slice(8, 10)) === Math.min(rule.day, lengthOf(date));
}

const onceAt = (rule) => (Number.isFinite(rule.ms) ? rule.ms : moment(rule.zone, rule.date, minutes(rule.time)));

/** The next `count` moments after `after`, soonest first. */
function next(rule, after, count = 1) {
  if (rule.repeat === 'once') return onceAt(rule) > after ? [onceAt(rule)] : [];
  const out = [];
  const today = wall(rule.zone, after).date;
  const start = dayNumber(rule.date && rule.date > today ? rule.date : today);
  for (let d = start; out.length < count && d < start + 32 * (count + 1); d++) {
    if (!falls(rule, dateOf(d))) continue;
    const ms = moment(rule.zone, dateOf(d), minutes(rule.time));
    if (ms > after) out.push(ms);
  }
  return out;
}

/** The last moment at or before `now`, or 0. */
function last(rule, now) {
  if (rule.repeat === 'once') return onceAt(rule) <= now ? onceAt(rule) : 0;
  const today = dayNumber(wall(rule.zone, now).date);
  for (let d = today; d > today - 63; d--) {
    if (rule.date && dateOf(d) < rule.date) return 0;
    if (!falls(rule, dateOf(d))) continue;
    const ms = moment(rule.zone, dateOf(d), minutes(rule.time));
    if (ms <= now) return ms;
  }
  return 0;
}

// ── The calendar ────────────────────────────────────────────────────────────
const LONG = 15; // minutes an entry takes up in the calendar
const NAMES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, ''); // 20260308T070000Z
const hhmm = (ms) => `${ms < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(ms) / 3600000))}${pad(Math.round(Math.abs(ms) / MINUTE) % 60)}`;
const esc = (text) => String(text).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');

/** How it repeats, in the calendar's own words; '' for once. */
function repeats(rule) {
  if (rule.repeat === 'daily') return 'FREQ=DAILY';
  if (rule.repeat === 'weekly') return `FREQ=WEEKLY;BYDAY=${rule.days.map((d) => NAMES[d]).join(',')}`;
  if (rule.repeat !== 'monthly') return '';
  if (rule.day < 29) return `FREQ=MONTHLY;BYMONTHDAY=${rule.day}`;
  if (rule.day === 31) return 'FREQ=MONTHLY;BYMONTHDAY=-1';
  // The 30th, or a shorter month's last day: the last of these that the month has.
  return `FREQ=MONTHLY;BYMONTHDAY=${[28, 29, 30].filter((d) => d <= rule.day).join(',')};BYSETPOS=-1`;
}

/** A line of a calendar file is at most 75 bytes: a longer one goes on after a break and a space. */
function fold(line) {
  const out = [];
  let part = '';
  let size = 0;
  for (const ch of line) { // whole characters, so no letter or emoji is cut in two
    const n = Buffer.byteLength(ch);
    if (size + n > 75) { out.push(part); part = ' '; size = 1; }
    part += ch;
    size += n;
  }
  out.push(part);
  return out.join('\r\n');
}

/** The zone's clock changes for the ten years from `from`, as the calendar file spells them out. */
function zoneLines(zone, from) {
  const part = (kind, start, was, is) => [`BEGIN:${kind}`, `DTSTART:${start}`, `TZOFFSETFROM:${hhmm(was)}`, `TZOFFSETTO:${hhmm(is)}`, `END:${kind}`];
  let a = from - 7 * DAY;
  let was = offsetAt(zone, a);
  const changes = [];
  for (const end = from + 3660 * DAY; a < end; a += 7 * DAY) {
    const is = offsetAt(zone, a + 7 * DAY);
    if (is === was) continue;
    let lo = Math.floor(a / MINUTE);
    let hi = lo + (7 * DAY) / MINUTE;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (offsetAt(zone, mid * MINUTE) === was) lo = mid; else hi = mid; }
    changes.push({ at: hi * MINUTE, was, is });
    was = is;
  }
  const first = changes.length ? changes[0].was : was;
  const summer = changes.length > 0 && first > changes[0].is;
  return ['BEGIN:VTIMEZONE', `TZID:${zone}`, ...part(summer ? 'DAYLIGHT' : 'STANDARD', '19700101T000000', first, first),
    ...changes.flatMap((c) => part(c.is > c.was ? 'DAYLIGHT' : 'STANDARD', stamp(c.at + c.was).slice(0, -1), c.was, c.is)), 'END:VTIMEZONE'];
}

/** The day this rule next falls on, for its first entry; a past one-time reminder keeps its own. */
const firstOf = (rule, now) => next(rule, now)[0] || last(rule, now) || now;

/** The .ics file: one entry that repeats as the rule does, with an alarm at its time. */
function ics(rule, { uid, text, url, now, rev }) {
  const first = firstOf(rule, now);
  const once = rule.repeat === 'once';
  const local = `${wall(rule.zone, first).date.replace(/-/g, '')}T${rule.time.replace(':', '')}00`;
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//VibeKit//Reminders//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    ...(once ? [] : zoneLines(rule.zone, first)),
    'BEGIN:VEVENT', `UID:${uid}`, `SEQUENCE:${rev}`, `DTSTAMP:${stamp(now)}`,
    once ? `DTSTART:${stamp(first)}` : `DTSTART;TZID=${rule.zone}:${local}`, `DURATION:PT${LONG}M`,
    ...(once ? [] : [`RRULE:${repeats(rule)}`]),
    `SUMMARY:${esc(text)}`, ...(url ? [`URL:${url}`] : []),
    'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:PT0S', `DESCRIPTION:${esc(text)}`, 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ].map((line) => fold(line) + '\r\n').join('');
}

/** A link that opens Google Calendar with the same entry filled in. */
function google(rule, { text, url, now }) {
  const first = firstOf(rule, now);
  const w = wall(rule.zone, first);
  const from = dayNumber(w.date) * DAY + (rule.repeat === 'once' ? w.min : minutes(rule.time)) * MINUTE;
  const q = new URLSearchParams({ action: 'TEMPLATE', text, ctz: rule.zone, dates: [from, from + LONG * MINUTE].map((ms) => stamp(ms).slice(0, -1)).join('/') });
  if (rule.repeat !== 'once') q.set('recur', `RRULE:${repeats(rule)}`);
  if (url) q.set('details', url);
  return `https://calendar.google.com/calendar/render?${q}`;
}

module.exports = { isZone, isDate, wall, moment, next, last, ics, google };
