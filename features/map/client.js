// map: places on a map with a list of them, "Near me", and picking a spot for a form. This feature has no server side.
//
// In the page, with no code (one place, or a spot to pick inside a form that has inputs named lat and lng):
//
//   <div data-vk="map" data-lat="51.5034" data-lng="-0.1276" data-name="Our shop" data-note="10 High Street"></div>
//   <form> <div data-vk="map" data-pick></div> <input type="hidden" name="lat"> <input type="hidden" name="lng"> </form>
//   With data-pick, data-lat and data-lng are the saved spot: the pin starts there and empty fields get it (fields that
//   already hold a spot win). To only start the view somewhere, use show() with center.
//   (The two fields are read once, at first draw. A form the app fills in later: use show() with picked, or .pick().)
//
// From the app's own code (vkMap is there from the 'vk-features-ready' event on; app.js runs before it):
//
//   const map = vkMap.show(el, {
//     places: [{ id, name, lat, lng, note, href }],   // lat and lng in degrees; a place without them is left out
//     onSelect: (place) => {},                        // a pin or a list row was pressed (place is your own object)
//     pick: ({ lat, lng }) => {},                     // a tap or a dragged pin gives a spot; `picked: {lat,lng}` starts it
//     lookup: async (text) => [{ lat, lng }],         // only with this is there a "town or address" box
//     list: false,                                    // only when the page lists the same places itself
//     near: false, units: 'km' | 'mi', center: { lat, lng }, zoom: 12, tiles, credit, words,
//   });
//   map.update(places)  map.select(id)  map.pick({ lat, lng })  map.picked  map.remove()
//
// More, each only for a page that asks for it:
//   icon and label on a place: what stands on its pin (an element, which is copied, or up to 3 letters) and words under it
//   line: [{ lat, lng }, ...]    a line through these spots; map.line(spots) draws another
//   whole: true                  nothing scrolls under this map: one finger and the wheel move it at once
//   card: false                  the page shows the chosen place itself (onSelect)
//   onMove: (has) => {}          the person moved the map; has(place) says whether that place is on it
//   onNear: (at, words) => {}    what "Near me" found: { lat, lng, accuracy }, or null and why not. Return false to leave the
//                                map where it is. map.near() asks, map.near(false) forgets. Never save the spot or send it.
//   onPictures: (ok) => {}       the map pictures come (true) or not one did (false); map.again() asks for those once more
//   map.select(id, 40) moves the map only when that pin is not on it, 40 pixels from its edge; map.select(null) chooses none.
//   map.fit() shows every place, map.fit(true) only when none is on the map. map.middle is the spot in the middle of it.
//   vkMap.mount(root)   draw the data-vk="map" elements the app added after the page loaded
//
// show() again on the same element replaces the map. vkMap.show returns null when el is not there.
// On a touch screen, the first tap on a map that already has a spot only takes the map; the next tap moves the pin.
//
// The map pictures are OpenStreetMap's free tiles: fine for a small app, with no guarantee, and they may be refused.
// A busy app should use a paid provider: tiles: 'https://.../{z}/{x}/{y}.png', credit: { text, href } as it asks.
// `lookup` must not call OpenStreetMap's free place search (nominatim.openstreetmap.org): its rules do not allow it in apps
// made with an app builder. Use a paid provider with the owner's own key, called from the app's own server.
// "Near me" asks the device only when pressed. The person's place is never saved or sent by this feature (the tile
// server sees which map squares are looked at). VibeKit's Preview frame may block it: the page then says so.
//
// Look: --vk-map-accent and --vk-map-on (else --accent, --on-accent), --vk-map-height, --vk-map-ground (no pictures).
// Words: words: { near: 'In der Nähe', ... }, with the keys of WORDS below.
//
//   // 1. The app's jobs on a map; pressing one opens it.
//   vkMap.show(document.querySelector('#where'), { places: jobs.map((j) => ({ id: j.id, name: j.title, lat: j.lat,
//     lng: j.lng, note: j.street })), onSelect: (p) => openJob(p.id) });
//
//   // 2. Where a new walk starts, saved with the form.
//   let spot = walk.spot || null;
//   vkMap.show(box, { picked: walk.spot, pick: (at) => { spot = at; } });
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
      map: 'Map. Arrow keys move it, plus and minus zoom.', mapPick: 'Map. Arrow keys move it, plus and minus zoom, Enter puts the pin in the middle.',
      zoomIn: 'Zoom in', zoomOut: 'Zoom out', hint: 'Tap the map to move it', near: 'Near me', finding: 'Finding you…',
      denied: 'Location is off for this page. Allow it in the browser to use Near me.',
      framed: 'Location is blocked in this preview. Open the app on its own page to use Near me.',
      nowhere: 'Your location could not be found. Try again.', town: 'Town or address', find: 'Find', notFound: 'No place found for that.', failed: 'The search did not work. Try again.',
      directions: 'Directions', open: 'Open', close: 'Close', here: '{n} places here', group: '{n} places', empty: 'No places yet.',
      pin: 'Chosen spot. Drag to move it.', picked: 'Spot chosen: {at}', noTiles: 'The map pictures did not load.', list: 'Places',
    };
    const TILES = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
    const CREDIT = { text: '© OpenStreetMap contributors', href: 'https://www.openstreetmap.org/copyright' };
    const MINZ = 1;
    const MAXZ = 19;
    const ACCENT = 'var(--vk-map-accent,var(--accent,#2563eb))';
    const ON = 'var(--vk-map-on,var(--on-accent,#fff))';
    const CSS = `.vkm{container-type:inline-size;min-inline-size:min(14rem,70vw);text-align:start}
.vkm [hidden]{display:none!important}
.vkm{margin-block:.75rem}
.vkm-cols{display:grid;grid-template-columns:minmax(0,1fr);gap:.75rem}
@container (min-width:44rem){.vkm-cols.vkm-two{grid-template-columns:minmax(0,3fr) minmax(0,2fr);align-items:start}}
.vkm div.vkm-map{position:relative;overflow:hidden;isolation:isolate;direction:ltr;block-size:var(--vk-map-height,min(20rem,60vh));border-radius:.75rem;background:var(--vk-map-ground,#e6e3da);color:#111;touch-action:pan-x pan-y;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;cursor:grab}
.vkm.vkm-dark div.vkm-map{background:var(--vk-map-ground,#262b31)}
.vkm div.vkm-map.vkm-live{touch-action:none;outline:2px solid ${ACCENT};outline-offset:1px}
.vkm div.vkm-map.vkm-whole{touch-action:none;outline:0}
.vkm div.vkm-map:focus-visible{outline:3px solid ${ACCENT};outline-offset:2px}
.vkm div.vkm-map.vkm-whole:focus-visible{outline-offset:-3px}
.vkm-tiles,.vkm-pins,.vkm-me{position:absolute;inset:0}
.vkm-pins,.vkm-me{pointer-events:none}
.vkm-tiles img{position:absolute;max-inline-size:none;max-width:none;margin:0;padding:0;border:0;border-radius:0;pointer-events:none}
.vkm.vkm-dark .vkm-tiles{filter:invert(1) hue-rotate(180deg) brightness(.95) contrast(.9)}
.vkm.vkm-dark a.vkm-credit{color:#eee}
.vkm.vkm-dark a.vkm-credit span{background:rgba(0,0,0,.7)}
.vkm .vkm-pin.vkm-pin{all:unset;position:absolute;box-sizing:border-box;display:flex;align-items:center;justify-content:center;inline-size:2.75rem;block-size:2.75rem;transform:translate(-50%,-50%);pointer-events:auto;cursor:pointer;-webkit-tap-highlight-color:transparent}
.vkm-pin i{display:flex;align-items:center;justify-content:center;box-sizing:border-box;min-inline-size:1.125rem;block-size:1.125rem;border-radius:99px;border:2px solid #fff;background:${ACCENT};color:${ON};box-shadow:0 1px 4px rgba(0,0,0,.45);font-style:normal;font-size:.75rem;font-weight:700}
.vkm-pin.vkm-group i{min-inline-size:2rem;block-size:2rem;padding-inline:.25rem}
.vkm-pin.vkm-on i{outline:3px solid ${ACCENT};outline-offset:2px}
.vkm-pin.vkm-sign i{min-inline-size:1.875rem;block-size:1.875rem}
.vkm-pin.vkm-sign i svg{inline-size:1.125rem;block-size:1.125rem}
.vkm-label{position:absolute;inset-block-start:calc(50% + 1rem);box-sizing:border-box;inline-size:max-content;max-inline-size:8rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding-inline:.25rem;border-radius:.25rem;background:rgba(255,255,255,.88);color:#111;font-size:.75rem;font-weight:600}
.vkm.vkm-dark .vkm-label{background:rgba(0,0,0,.75);color:#fff}
.vkm-line{position:absolute;inset:0;inline-size:100%;block-size:100%;pointer-events:none}
.vkm-line polyline{fill:none;stroke:${ACCENT};stroke-width:4;stroke-linecap:round;stroke-linejoin:round}
.vkm .vkm-pin.vkm-spot{touch-action:none;cursor:move;z-index:1}
.vkm-spot i{min-inline-size:1.625rem;block-size:1.625rem;border-width:4px}
.vkm .vkm-pin.vkm-spot:focus-visible i{outline:3px solid ${ACCENT};outline-offset:2px}
.vkm-dot{position:absolute;box-sizing:border-box;inline-size:1rem;block-size:1rem;border-radius:99px;border:3px solid #fff;background:#1a73e8;box-shadow:0 1px 4px rgba(0,0,0,.45);transform:translate(-50%,-50%)}
.vkm-ring{position:absolute;border-radius:50%;border:1px solid rgba(26,115,232,.6);background:rgba(26,115,232,.15);transform:translate(-50%,-50%)}
.vkm div.vkm-zoom{position:absolute;inset-block-start:.5rem;inset-inline-end:.5rem;display:flex;flex-direction:column;gap:.25rem;z-index:2}
.vkm .vkm-zoom button{all:unset;box-sizing:border-box;inline-size:2.75rem;block-size:2.75rem;border-radius:.5rem;background:#fff;color:#111;box-shadow:0 1px 4px rgba(0,0,0,.3);text-align:center;line-height:2.75rem;font-size:1.375rem;cursor:pointer}
.vkm.vkm-dark .vkm-zoom button{background:#1f2328;color:#fff}
.vkm .vkm-zoom button:focus-visible{outline:2px solid ${ACCENT};outline-offset:2px}
.vkm a.vkm-credit{position:absolute;right:0;bottom:0;z-index:2;display:flex;align-items:flex-end;min-block-size:2.75rem;color:#222;text-decoration:none;font-size:.6875rem;line-height:1.4}
.vkm a.vkm-credit span{padding:.0625rem .375rem;background:rgba(255,255,255,.85);border-start-start-radius:.375rem;text-decoration:underline}
.vkm p.vkm-hint{position:absolute;inset-inline:3.5rem;inset-block-start:.5rem;z-index:2;margin:0 auto;inline-size:fit-content;padding:.375rem .75rem;border-radius:99px;background:rgba(0,0,0,.78);color:#fff;font-size:.8125rem;text-align:center;pointer-events:none}
.vkm div.vkm-bar{display:flex;flex-wrap:wrap;gap:.5rem;margin-block-start:.5rem}
.vkm div.vkm-find{display:flex;flex:1;gap:.5rem;min-inline-size:14rem}
.vkm .vkm-bar input{all:unset;box-sizing:border-box;flex:1;min-inline-size:0;min-block-size:2.75rem;padding-inline:.875rem;border-radius:99px;border:1px solid rgba(128,128,128,.5);font:inherit;font-size:1rem}
.vkm .vkm-btn.vkm-btn{all:unset;box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;min-block-size:2.75rem;min-inline-size:2.75rem;padding-inline:1rem;border-radius:99px;background:rgba(128,128,128,.18);font:inherit;font-size:.9375rem;font-weight:600;cursor:pointer}
.vkm .vkm-btn.vkm-go{background:${ACCENT};color:${ON}}
.vkm .vkm-btn:focus-visible,.vkm .vkm-bar input:focus-visible,.vkm .vkm-list button:focus-visible{outline:2px solid ${ACCENT};outline-offset:2px}
.vkm p.vkm-note{margin:.5rem 0 0;font-size:.875rem;font-weight:600}
.vkm p.vkm-note:empty{display:none}
.vkm div.vkm-card{margin-block-start:.5rem;padding:.75rem;border-radius:.75rem;border:1px solid rgba(128,128,128,.35);max-block-size:16rem;overflow-y:auto}
.vkm .vkm-card strong{display:block;overflow-wrap:anywhere}
.vkm .vkm-card p{margin:.25rem 0 0;font-size:.875rem;opacity:.8;overflow-wrap:anywhere}
.vkm div.vkm-row{display:flex;flex-wrap:wrap;gap:.5rem;margin-block-start:.625rem}
.vkm ul.vkm-list{list-style:none;margin:0;padding:.125rem;max-block-size:var(--vk-map-height,20rem);overflow-y:auto}
.vkm ul.vkm-list li{margin:0;padding:0;border-block-end:1px solid rgba(128,128,128,.25)}
.vkm ul.vkm-list button{all:unset;box-sizing:border-box;display:flex;gap:.75rem;justify-content:space-between;align-items:center;inline-size:100%;min-block-size:2.75rem;padding:.5rem .25rem;font:inherit;cursor:pointer;overflow-wrap:anywhere}
.vkm ul.vkm-list button[aria-current]{font-weight:700}
.vkm .vkm-list small{display:block;font-size:.8125rem;font-weight:400;opacity:.75}
.vkm .vkm-far{font-size:.8125rem;white-space:nowrap;opacity:.75}
.vkm span.vkm-say{position:absolute;inline-size:1px;block-size:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}`;

    const rad = Math.PI / 180; const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);
    const wrap = (lng) => (lng >= -180 && lng < 180 ? lng : ((((lng + 180) % 360) + 360) % 360) - 180); // left exact when already in range
    const half = (dx) => dx - Math.round(dx); // the short way round the world, for x in world widths
    const given = (v) => v !== null && v !== undefined && v !== '' && typeof v !== 'boolean';
    const spot = (v) => {
      if (!v || !given(v.lat) || !given(v.lng)) return null;
      const lat = Number(v.lat); const lng = Number(v.lng);
      return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 ? { lat, lng: wrap(lng) } : null;
    };
    const xOf = (lng) => (wrap(lng) + 180) / 360;
    const yOf = (lat) => { const s = Math.sin(clamp(lat, -85.05112878, 85.05112878) * rad); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
    const lngOf = (x) => wrap(x * 360 - 180); const latOf = (y) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / rad;
    const metres = (a, b) => {
      const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lng - a.lng) * rad / 2) ** 2;
      return 12742000 * Math.asin(Math.min(1, Math.sqrt(h)));
    };
    const link = (url) => {
      if (!given(url)) return null;
      try { return ['http:', 'https:', 'mailto:', 'tel:'].includes(new URL(String(url), location.href).protocol) ? String(url) : null; } catch { return null; }
    };
    // Opens the device's own maps app on a phone or a Mac.
    const route = (p) => {
      const at = `${p.lat},${p.lng}`;
      const ua = navigator.userAgent || '';
      // A name cut in the middle of an emoji would make encodeURIComponent throw.
      if (/Android/i.test(ua)) return `geo:0,0?q=${at}(${encodeURIComponent(p.name.replace(/[\uD800-\uDFFF]/gu, '\uFFFD'))})`;
      return /iPhone|iPad|iPod|Macintosh/i.test(ua) ? `https://maps.apple.com/?daddr=${at}` : `https://www.google.com/maps/dir/?api=1&destination=${at}`;
    };

    const live = new Set(); // every map on the page
    const hosts = new WeakMap();
    // One watcher for the page: a map whose element left it is taken down, and a change of theme is followed.
    let gone = null; let theme = null;
    const watch = () => {
      if (!window.MutationObserver) return;
      if (!live.size) { if (gone) { gone.disconnect(); theme.disconnect(); gone = null; } return; }
      if (gone) return;
      gone = new MutationObserver(() => { for (const m of [...live]) m.check(); });
      theme = new MutationObserver(() => { for (const m of live) m.shade(); });
      gone.observe(document.documentElement, { childList: true, subtree: true });
      for (const node of [document.documentElement, document.body]) if (node) theme.observe(node, { attributes: true });
    };

    const show = (target, options) => {
      let host = target;
      try { if (typeof target === 'string') host = document.querySelector(target); } catch { host = null; }
      if (!host || !host.appendChild) return null;
      const o = options && typeof options === 'object' ? options : {}; const w = Object.assign({}, WORDS, o.words);
      const fill = (text, values) => String(text).replace(/\{(\w+)\}/g, (all, k) => (k in values ? values[k] : all)); const { el } = kit;
      if (hosts.has(host)) hosts.get(host).drop();

      let lang = 'en'; let units = o.units;
      try { [lang] = Intl.getCanonicalLocales(document.documentElement.lang || navigator.language); } catch { /* English */ }
      try { if (units !== 'km' && units !== 'mi') units = ['US', 'GB', 'LR', 'MM'].includes(new Intl.Locale(navigator.language).maximize().region) ? 'mi' : 'km'; } catch { units = 'km'; }
      const amount = (value, unit, digits) => new Intl.NumberFormat(lang, { style: 'unit', unit, maximumFractionDigits: digits }).format(value);
      const distance = (m) => {
        if (units === 'mi') return m < 160 ? amount(Math.round(m * 3.28084 / 10) * 10, 'foot', 0) : amount(m / 1609.344, 'mile', m < 16093 ? 1 : 0);
        return m < 1000 ? amount(Math.round(m / 10) * 10, 'meter', 0) : amount(m / 1000, 'kilometer', m < 10000 ? 1 : 0);
      };

      let places = [];
      const read = (list) => {
        const twins = new Map(); // places with no id, the same name and the same spot -> how many so far
        places = (Array.isArray(list) ? list : []).map((p) => {
          const at = spot(p);
          if (!at) return null;
          const name = String(given(p.name) ? p.name : '');
          // Without an id of its own a place is known by what it is, so the card stays on it when update() reorders the list.
          let id = given(p.id) ? String(p.id) : ''; let what = '';
          if (!id) {
            what = JSON.stringify([name, at.lat, at.lng]);
            twins.set(what, (twins.get(what) || 0) + 1);
            id = `${what}${twins.get(what)}`;
          }
          return { ...at, id, what, name, note: String(given(p.note) ? p.note : ''), href: link(p.href), icon: p.icon, label: String(given(p.label) ? p.label : ''), x: xOf(at.lng), y: yOf(at.lat), own: p };
        }).filter(Boolean);
      };
      read(o.places);

      kit.css('vk-map-css', CSS);
      const root = el('div', 'vkm'); const cols = el('div', 'vkm-cols'); const main = el('div'); const surface = el('div', 'vkm-map');
      const tiles = el('div', 'vkm-tiles'); const you = el('div', 'vkm-me'); const pins = el('div', 'vkm-pins');
      const zoomBox = el('div', 'vkm-zoom'); const hint = el('p', 'vkm-hint', w.hint); const bad = el('p', 'vkm-hint', w.noTiles);
      const bar = el('div', 'vkm-bar'); const note = el('p', 'vkm-note'); const card = el('div', 'vkm-card'); const list = el('ul', 'vkm-list');
      const say = el('span', 'vkm-say');
      const button = (cls, text, on) => { const b = el('button', cls, text); b.type = 'button'; if (on) b.addEventListener('click', on); return b; };
      for (const node of [note, say, bad]) node.setAttribute('role', 'status');
      hint.dir = bad.dir = 'auto'; hint.hidden = bad.hidden = card.hidden = true;
      const picks = typeof o.pick === 'function' || o.pick === true;
      surface.classList.toggle('vkm-whole', !!o.whole);
      surface.tabIndex = 0; surface.setAttribute('role', 'application'); surface.setAttribute('aria-label', picks ? w.mapPick : w.map);

      const custom = o.credit; const credit = custom && typeof custom === 'object' ? custom : given(custom) ? { text: custom } : CREDIT;
      const by = el('a', 'vkm-credit');
      by.appendChild(el('span', '', credit.text));
      if (link(credit.href)) { by.href = credit.href; by.target = '_blank'; by.rel = 'noopener'; }

      // ── The view: its middle in world widths, and the zoom ──
      let cx = 0.5; let cy = 0.4; let z = 2; let fitted = false;
      let chosen = null; // the selected place's id
      let person = null; // the person's place: in memory only
      let from = null; // where distances are measured from
      let picked = spot(o.picked); let dead = false;
      let seen = false; // it has been on the page
      let asked = 0; // the newest "Near me" or search; an older answer is ignored
      const downs = new Map(); // pointerId -> [x, y]
      const NEAR = o.whole ? 56 : 40; // pins closer than this many pixels are one group; the app's own signs are wider
      let grouped = null; // the groups made for one zoom level
      const drawn = new Map(); // tile key -> img
      let pinSpot = null;

      const size = () => [surface.clientWidth, surface.clientHeight]; const world = () => 256 * 2 ** z;
      const settle = () => {
        const [, h] = size();
        z = clamp(z, MINZ, MAXZ); cx -= Math.floor(cx);
        const edge = h / 2 / world();
        cy = edge >= 0.5 ? 0.5 : clamp(cy, edge, 1 - edge);
      };
      // Fit points in the view. They go the short way round, so two sides of the date line are neighbors.
      const fit = (points, most = 15) => {
        const [wide, high] = size();
        if (!points.length || !wide) return;
        const xs = points.map((p) => p.x).sort((a, b) => a - b); let gap = xs[0] + 1 - xs[xs.length - 1]; let start = xs[0];
        for (let i = 1; i < xs.length; i++) if (xs[i] - xs[i - 1] > gap) { gap = xs[i] - xs[i - 1]; start = xs[i]; }
        const spanX = 1 - gap; let top = 1; let bottom = 0;
        for (const p of points) { top = Math.min(top, p.y); bottom = Math.max(bottom, p.y); }
        cx = start + spanX / 2; cy = (top + bottom) / 2;
        const room = (px, span) => Math.log2(Math.max(px - 72, 64) / 256 / Math.max(span, 1e-9));
        z = clamp(Math.floor(Math.min(room(wide, spanX), room(high, bottom - top))), MINZ, most); settle();
      };
      const goTo = (at, zoom) => { fitted = true; cx = xOf(at.lng); cy = yOf(at.lat); z = zoom; settle(); };
      const firstView = () => {
        const center = spot(o.center);
        if (center) goTo(center, Number(o.zoom) || 13);
        else if (picked) goTo(picked, Number(o.zoom) || 15);
        else if (places.length) { fit(places); if (Number(o.zoom)) { z = Number(o.zoom); settle(); } } else goTo({ lat: 20, lng: 0 }, Number(o.zoom) || 2);
      };

      const place = (node, x, y, [wide, high]) => {
        node.style.left = `${wide / 2 + half(x - cx) * world()}px`;
        node.style.top = `${high / 2 + (y - cy) * world()}px`;
      };
      const calls = (name) => typeof o[name] === 'function';
      // Is it on the map, at least `edge` pixels inside?
      const here = (p, edge = 0) => { const [wide, high] = size(); return Math.abs(half(p.x - cx)) * world() < wide / 2 - edge && Math.abs(p.y - cy) * world() < high / 2 - edge; };
      let telling = 0;
      const moved = () => {
        if (!calls('onMove')) return;
        clearTimeout(telling);
        telling = setTimeout(() => {
          const at = [cx, cy, size()[0] / 2 / world(), size()[1] / 2 / world()];
          if (!dead) o.onMove((p) => { const s = spot(p); return !!s && Math.abs(half(xOf(s.lng) - at[0])) < at[2] && Math.abs(yOf(s.lat) - at[1]) < at[3]; });
        }, 150);
      };
      // ── The line ──
      let way = []; let line = null;
      const setLine = (spots) => { way = (Array.isArray(spots) ? spots : []).map(spot).filter(Boolean).map((at) => [xOf(at.lng), yOf(at.lat)]); };
      const drawLine = ([wide, high]) => {
        if (!line) {
          if (way.length < 2) return;
          line = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); line.setAttribute('class', 'vkm-line');
          line.appendChild(document.createElementNS('http://www.w3.org/2000/svg', 'polyline')); tiles.after(line);
        }
        line.firstChild.setAttribute('points', way.length < 2 ? '' : way.map(([x, y]) => `${wide / 2 + half(x - cx) * world()},${high / 2 + (y - cy) * world()}`).join(' '));
      };
      setLine(o.line);

      const drawTiles = () => {
        const [wide, high] = size(); const level = clamp(Math.round(z), 0, MAXZ); const n = 2 ** level; const side = world() / n;
        const left = cx * world() - wide / 2; const top = cy * world() - high / 2; const want = new Set();
        for (let tx = Math.floor(left / side); tx * side < left + wide; tx++) {
          for (let ty = Math.max(0, Math.floor(top / side)); ty < n && ty * side < top + high; ty++) {
            const key = `${level}/${tx}/${ty}`;
            want.add(key);
            let img = drawn.get(key);
            if (!img) {
              img = el('img'); img.alt = ''; img.draggable = false;
              img.referrerPolicy = 'strict-origin-when-cross-origin'; // the tile server asks which site is calling
              img.addEventListener('load', () => { img.dataset.got = '1'; bad.hidden = true; pictures(true); });
              img.addEventListener('error', () => { img.dataset.got = '0'; img.style.visibility = 'hidden'; broken(); });
              img.src = String(o.tiles || TILES).replace('{z}', level).replace('{x}', ((tx % n) + n) % n).replace('{y}', ty); drawn.set(key, img);
              tiles.appendChild(img);
            }
            img.style.left = `${tx * side - left}px`;
            img.style.top = `${ty * side - top}px`;
            img.style.width = img.style.height = `${side + 0.5}px`;
          }
        }
        for (const [key, img] of drawn) if (!want.has(key)) { img.remove(); drawn.delete(key); }
      };
      const broken = () => { if (!dead && drawn.size && [...drawn.values()].every((i) => i.dataset.got === '0')) { bad.hidden = false; pictures(false); } };
      let came = null; // what the page was last told
      const pictures = (ok) => { if (!dead && came !== ok) { came = ok; if (calls('onPictures')) o.onPictures(ok); } };

      // Groups are made in world pixels, so they stay the same while the map is dragged. A place looks for its group in its
      // own square of the grid and the eight around it: with thousands of places, looking at every group is too slow.
      const group = () => {
        const level = Math.round(z); const span = 256 * 2 ** level; const groups = [];
        const wide = Math.max(1, Math.floor(span / NEAR)); const grid = new Map();
        for (const p of places) {
          const x = Math.floor(p.x * wide); const y = Math.floor(p.y * wide);
          let g = null;
          for (let i = 0; i < 9; i++) {
            for (const q of grid.get(`${(x + i % 3 - 1 + wide) % wide} ${y + Math.floor(i / 3) - 1}`) || []) {
              if ((!g || q.at < g.at) && Math.abs(half(q.x - p.x)) * span < NEAR && Math.abs(q.y - p.y) * span < NEAR) g = q;
            }
          }
          if (!g) {
            g = { x: p.x, y: p.y, all: [], at: groups.length, node: null };
            groups.push(g);
            const key = `${(x + wide) % wide} ${y}`;
            if (grid.has(key)) grid.get(key).push(g); else grid.set(key, [g]);
          }
          g.all.push(p);
        }
        pins.textContent = '';
        grouped = { level, groups };
      };
      const pinOf = (g) => {
        const one = g.all.length === 1 ? g.all[0] : null;
        const b = button(`vkm-pin${one ? '' : ' vkm-group'}`, undefined, (e) => {
          e.stopPropagation();
          if (dragged) return;
          arm();
          if (one) choose(one);
          else openGroup(g);
        });
        b.tabIndex = -1; // the list is the keyboard's way to a place
        b.setAttribute('aria-label', one ? one.name : fill(w.group, { n: g.all.length }));
        const dot = el('i', '', one ? '' : new Intl.NumberFormat(lang).format(g.all.length));
        if (one && given(one.icon)) { b.classList.add('vkm-sign'); dot.append(one.icon.nodeType ? one.icon.cloneNode(true) : [...String(one.icon)].slice(0, 3).join('')); }
        b.appendChild(dot);
        if (one && one.label) { const words = el('span', 'vkm-label', one.label); words.dir = 'auto'; b.appendChild(words); }
        return b;
      };
      // Only what is on the map or just outside it is on the page. Nothing is taken away under a finger.
      const drawPins = (view) => {
        const [wide, high] = [view[0] / 2 + 120, view[1] / 2 + 120];
        for (const g of grouped.groups) {
          if (Math.abs(half(g.x - cx)) * world() > wide || Math.abs(g.y - cy) * world() > high) { if (g.node && !downs.size) { g.node.remove(); g.node = null; } continue; }
          if (!g.node) pins.appendChild(g.node = pinOf(g));
          place(g.node, g.x, g.y, view); g.node.classList.toggle('vkm-on', g.all.some((p) => p.id === chosen));
        }
      };

      const render = () => {
        const view = size(); const [wide, high] = view;
        if (dead || !wide || !high) return;
        if (!fitted) { fitted = true; firstView(); }
        settle(); shade(); drawTiles(); drawLine(view);
        if (!grouped || grouped.level !== Math.round(z)) group();
        drawPins(view);
        you.textContent = '';
        if (person) {
          const ring = el('div', 'vkm-ring'); const dot = el('div', 'vkm-dot');
          const across = 2 * person.accuracy / (40075016 * Math.cos(person.lat * rad)) * world();
          ring.style.width = ring.style.height = `${clamp(across, 0, 4 * Math.max(wide, high))}px`;
          place(ring, xOf(person.lng), yOf(person.lat), view); place(dot, xOf(person.lng), yOf(person.lat), view); you.append(ring, dot);
        }
        if (pinSpot) {
          pinSpot.hidden = !picked;
          if (picked) place(pinSpot, xOf(picked.lng), yOf(picked.lat), view);
        }
      };

      // ── The card and the list ──
      const closeCard = () => { card.hidden = true; card.textContent = ''; };
      const far = (p) => (from ? distance(metres(from, p)) : '');
      const openPlace = (p) => {
        if (o.card === false) { closeCard(); return; }
        const held = card.contains(document.activeElement) ? document.activeElement.textContent : null;
        card.textContent = '';
        const name = el('strong', '', p.name);
        name.dir = 'auto'; card.appendChild(name);
        if (p.note) { const t = el('p', '', p.note); t.dir = 'auto'; card.appendChild(t); }
        if (from) card.appendChild(el('p', '', far(p)));
        const row = el('div', 'vkm-row'); const go = el('a', 'vkm-btn vkm-go', w.directions);
        go.href = route(p);
        if (!go.href.startsWith('geo:')) { go.target = '_blank'; go.rel = 'noopener noreferrer'; }
        row.appendChild(go);
        if (p.href) { const open = el('a', 'vkm-btn', w.open); open.href = p.href; row.appendChild(open); }
        row.appendChild(button('vkm-btn', w.close, () => { chosen = null; closeCard(); drawList(); render(); surface.focus(); }));
        card.appendChild(row); card.hidden = false;
        if (held === null) return;
        const again = [...row.children];
        (again.find((n) => n.textContent === held) || again[0]).focus({ preventScroll: true });
      };
      const choose = (p, move) => {
        chosen = p.id; openPlace(p); say.textContent = p.name;
        if (move) {
          // Close enough that its pin stands alone, unless another is at the same spot.
          let zoom = Math.max(z, 15);
          const near = (at) => places.some((q) => q !== p && Math.abs(half(q.x - p.x)) * 256 * 2 ** at < NEAR && Math.abs(q.y - p.y) * 256 * 2 ** at < NEAR);
          while (zoom < MAXZ && near(zoom)) zoom++;
          goTo(p, zoom);
        }
        drawList(); render();
        if (typeof o.onSelect === 'function') o.onSelect(p.own);
      };
      const openGroup = (g) => {
        const before = Math.round(z); const apart = g.all.some((p) => Math.abs(half(p.x - g.x)) > 1e-7 || Math.abs(p.y - g.y) > 1e-7);
        if (apart && before < MAXZ) {
          fit(g.all, MAXZ);
          if (z <= before) { z = before + 1; settle(); }
          closeCard(); moved();
        } else {
          card.textContent = ''; card.appendChild(el('strong', '', fill(w.here, { n: g.all.length })));
          const row = el('div', 'vkm-row');
          for (const p of g.all) row.appendChild(button('vkm-btn', p.name, () => choose(p)));
          card.appendChild(row); card.hidden = false; say.textContent = fill(w.here, { n: g.all.length });
        }
        render();
      };
      const drawList = () => {
        if (o.list === false) return;
        const sorted = from ? [...places].sort((a, b) => metres(from, a) - metres(from, b)) : places;
        const held = list.contains(document.activeElement) && document.activeElement.dataset.id; const scroll = list.scrollTop;
        list.textContent = '';
        for (const p of sorted) {
          const b = button('', undefined, () => choose(p, true));
          b.dataset.id = p.id;
          if (p.id === chosen) b.setAttribute('aria-current', 'true');
          const text = el('span', '', p.name);
          text.dir = 'auto';
          if (p.note) text.appendChild(el('small', '', p.note));
          b.appendChild(text);
          if (from) b.appendChild(el('span', 'vkm-far', far(p)));
          const li = el('li');
          li.appendChild(b); list.appendChild(li);
          if (held === p.id) b.focus({ preventScroll: true });
        }
        if (!places.length && !picks) list.appendChild(el('li', '', w.empty));
        list.scrollTop = scroll; list.hidden = !list.firstChild; cols.classList.toggle('vkm-two', !list.hidden);
      };

      // ── Picking a spot ──
      const round = (v) => Math.round(v * 1e6) / 1e6;
      const setPick = (at, tell) => {
        const next = spot(at);
        picked = next && { lat: round(next.lat), lng: round(next.lng) }; render();
        if (!picked || !tell) return;
        say.textContent = fill(w.picked, { at: `${picked.lat.toFixed(4)}, ${picked.lng.toFixed(4)}` });
        if (typeof o.pick === 'function') o.pick({ ...picked });
      };
      // The spot under a point of the screen.
      const under = (x, y) => {
        const box = surface.getBoundingClientRect(); const [wide, high] = size();
        return { lng: lngOf(cx + (x - box.left - wide / 2) / world()), lat: latOf(clamp(cy + (y - box.top - high / 2) / world(), 0, 1)) };
      };
      if (picks) {
        pinSpot = button('vkm-pin vkm-spot');
        pinSpot.tabIndex = -1; // by keyboard: move the map and press Enter
        pinSpot.appendChild(el('i')); pinSpot.setAttribute('aria-label', w.pin); pinSpot.addEventListener('click', (e) => e.stopPropagation());
      }

      // ── Zooming ──
      const zoomTo = (next, x, y) => {
        const [wide, high] = size(); const box = surface.getBoundingClientRect(); const dx = x === undefined ? 0 : x - box.left - wide / 2;
        const dy = y === undefined ? 0 : y - box.top - high / 2; const ax = cx + dx / world(); const ay = cy + dy / world();
        z = clamp(next, MINZ, MAXZ); cx = ax - dx / world(); cy = ay - dy / world(); render(); moved();
      };
      const plus = button('', '+', () => zoomTo(Math.round(z) + 1)); const minus = button('', '−', () => zoomTo(Math.round(z) - 1));
      plus.setAttribute('aria-label', w.zoomIn); minus.setAttribute('aria-label', w.zoomOut); zoomBox.append(plus, minus);

      // ── Pointers ──
      // A phone's page must still scroll when a finger lands on the map, so one finger moves the map only after a tap
      // on it (a tap elsewhere gives it back). A pinch works untapped (pinch-zoom is not in touch-action) and takes the
      // map. Asking for a two-finger drag instead fails: pan-x pan-y lets the browser scroll with two fingers too.
      let pinch = null; let dragged = false;
      let pinning = null; // the pointer that holds the picked pin
      let grip = null; // where it took hold: its start, and how far it is from the spot
      let finger = false; // the last press on the map was a touch or a pen
      let hintTimer = 0; let turned = 0;
      const tellTap = () => {
        hint.hidden = false; clearTimeout(hintTimer);
        hintTimer = setTimeout(() => { hint.hidden = true; }, 2500);
      };
      const armed = () => !!o.whole || surface.classList.contains('vkm-live');
      const arm = () => { surface.classList.add('vkm-live'); hint.hidden = true; };
      const disarm = () => surface.classList.remove('vkm-live');
      const middle = () => { const [a, b] = [...downs.values()]; return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.hypot(a[0] - b[0], a[1] - b[1]) || 1]; };
      const down = (e) => {
        if (e.button > 0 || e.target.closest('.vkm-zoom,.vkm-credit')) return;
        finger = e.pointerType === 'touch' || e.pointerType === 'pen';
        // A primary pointer is the first one on the screen, so any still held here lifted without us hearing.
        if (e.isPrimary) { downs.clear(); pinch = null; }
        if (!downs.size) dragged = false;
        if (pinSpot && e.target.closest('.vkm-spot')) {
          pinning = e.pointerId;
          const box = surface.getBoundingClientRect(); const [wide, high] = size();
          grip = { x: e.clientX, y: e.clientY, moved: false, dx: e.clientX - box.left - wide / 2 - half(xOf(picked.lng) - cx) * world(), dy: e.clientY - box.top - high / 2 - (yOf(picked.lat) - cy) * world() };
          try { pinSpot.setPointerCapture(e.pointerId); } catch { /* moves still arrive while over the map */ }
          return;
        }
        downs.set(e.pointerId, [e.clientX, e.clientY, e.clientX, e.clientY, e.pointerType === 'mouse' || armed()]);
        if (downs.size === 2) {
          // A finger on a pin is held by the pin, which the next zoom level removes: the map holds both instead.
          for (const id of downs.keys()) try { surface.setPointerCapture(id); } catch { /* fine without */ }
          const [x, y, d] = middle();
          pinch = { d, z, at: under(x, y) };
          for (const v of downs.values()) v[4] = true;
          dragged = true; arm();
        }
      };
      const move = (e) => {
        if (e.pointerId === pinning) {
          if (!grip.moved && Math.hypot(e.clientX - grip.x, e.clientY - grip.y) < 6) return;
          grip.moved = dragged = true;
          const at = under(e.clientX - grip.dx, e.clientY - grip.dy);
          picked = { lat: round(at.lat), lng: round(at.lng) }; render();
          return;
        }
        const p = downs.get(e.pointerId);
        if (!p) return;
        if (e.pointerType === 'mouse' && !e.buttons) { downs.delete(e.pointerId); return; }
        const dx = e.clientX - p[0]; const dy = e.clientY - p[1];
        p[0] = e.clientX; p[1] = e.clientY;
        if (pinch && downs.size === 2) {
          const [x, y, d] = middle(); const [wide, high] = size(); const box = surface.getBoundingClientRect();
          z = clamp(pinch.z + Math.log2(d / pinch.d), MINZ, MAXZ);
          cx = xOf(pinch.at.lng) - (x - box.left - wide / 2) / world();
          cy = yOf(pinch.at.lat) - (y - box.top - high / 2) / world();
          render(); moved();
          return;
        }
        if (!dragged && Math.hypot(e.clientX - p[2], e.clientY - p[3]) < 6) return;
        const first = !dragged;
        dragged = true;
        if (!p[4]) { tellTap(); return; }
        if (first) { try { surface.setPointerCapture(e.pointerId); } catch { /* fine without */ } }
        cx -= (first ? e.clientX - p[2] : dx) / world(); cy -= (first ? e.clientY - p[3] : dy) / world(); render(); moved();
      };
      const up = (e) => {
        if (e.pointerId === pinning) {
          pinning = null;
          if (grip.moved) setPick(picked, true);
          return;
        }
        const p = downs.get(e.pointerId);
        downs.delete(e.pointerId);
        // A scroll the browser took over (cancel) is where a person learns that a tap comes first.
        if (p && e.type === 'pointercancel' && !p[4]) { dragged = true; tellTap(); }
        if (pinch && downs.size < 2) {
          const [x, y] = p || [];
          pinch = null; zoomTo(Math.round(z), x, y);
        }
        if (p && dragged && !downs.size) render(); // the pins passed on the way leave the page now
      };
      surface.addEventListener('pointerdown', down); surface.addEventListener('pointermove', move); surface.addEventListener('pointerup', up);
      surface.addEventListener('pointercancel', up);
      surface.addEventListener('click', (e) => {
        if (dragged || e.target.closest('.vkm-zoom,.vkm-credit,.vkm-pin')) return;
        const taking = finger && !armed() && !!picked; // that tap takes the map and leaves a chosen spot alone
        arm(); surface.focus({ preventScroll: true });
        if (picks) { if (!taking) setPick(under(e.clientX, e.clientY), true); }
        else if (!card.hidden) { chosen = null; closeCard(); drawList(); render(); }
      });
      // The wheel scrolls the page until the map was clicked. A trackpad pinch arrives as a wheel with ctrl.
      surface.addEventListener('wheel', (e) => {
        if (!e.ctrlKey && !e.metaKey && !armed()) return;
        e.preventDefault(); turned += e.deltaY * (e.deltaMode === 1 ? 40 : 1);
        if (Math.abs(turned) < (e.ctrlKey ? 20 : 60)) return;
        const step = turned < 0 ? 1 : -1;
        turned = 0; zoomTo(Math.round(z) + step, e.clientX, e.clientY);
      }, { passive: false });
      surface.addEventListener('keydown', (e) => {
        if (e.target !== surface || e.ctrlKey || e.metaKey || e.altKey) return;
        const pan = { ArrowLeft: [-64, 0], ArrowRight: [64, 0], ArrowUp: [0, -64], ArrowDown: [0, 64] }[e.key];
        if (pan) { cx += pan[0] / world(); cy += pan[1] / world(); render(); moved(); } else if (e.key === '+' || e.key === '=') zoomTo(Math.round(z) + 1);
        else if (e.key === '-') zoomTo(Math.round(z) - 1);
        else if (e.key === 'Escape') disarm();
        else if (e.key === 'Enter' && picks) setPick({ lat: latOf(cy), lng: lngOf(cx) }, true);
        else return;
        e.preventDefault();
      });
      const outside = (e) => { if (!surface.contains(e.target)) disarm(); };
      document.addEventListener('pointerdown', outside, true);

      // ── Where the person is, or a town they type ──
      const framed = () => { try { return window.top !== window; } catch { return true; } };
      const measureFrom = (at, most) => {
        from = at;
        const close = [...places].sort((a, b) => metres(at, a) - metres(at, b)).slice(0, 3);
        if (close.length) fit([{ x: xOf(at.lng), y: yOf(at.lat) }, ...close], most);
        else goTo(at, most);
        drawList();
        const open = places.find((p) => p.id === chosen);
        if (open && !card.hidden) openPlace(open);
        render();
      };
      const locate = () => {
        const turn = ++asked; const policy = document.permissionsPolicy || document.featurePolicy;
        const tell = (words) => {
          if (!calls('onNear')) note.textContent = words;
          else if (words && words !== w.finding) o.onNear(null, words);
        };
        const refused = () => tell(framed() ? w.framed : w.denied);
        if (framed() && policy && !policy.allowsFeature('geolocation')) { refused(); return; }
        if (!navigator.geolocation) { tell(w.nowhere); return; }
        tell(w.finding);
        navigator.geolocation.getCurrentPosition((pos) => {
          if (dead || turn !== asked) return;
          const at = spot({ lat: pos.coords.latitude, lng: pos.coords.longitude });
          if (!at) { tell(w.nowhere); return; }
          tell(''); person = { ...at, accuracy: Number(pos.coords.accuracy) || 0 };
          if (calls('onNear') && o.onNear({ ...person }, '') === false) { from = person; drawList(); render(); return; }
          measureFrom(person, 15); // no closer than a few streets
        }, (err) => {
          if (dead || turn !== asked) return;
          if (err && err.code === 1) refused();
          else tell(w.nowhere);
        }, { timeout: 15000, maximumAge: 60000 });
      };
      if (o.near !== false) bar.appendChild(button('vkm-btn', w.near, locate));
      if (typeof o.lookup === 'function') {
        // Not a <form>: the map may sit inside one of the app's, so Enter is handled here.
        const box = el('div', 'vkm-find'); const input = el('input');
        input.type = 'search'; input.placeholder = w.town; input.setAttribute('aria-label', w.town);
        const search = async () => {
          const text = input.value.trim();
          if (!text) return;
          const turn = ++asked;
          note.textContent = '';
          try {
            const found = await o.lookup(text);
            if (dead || turn !== asked) return;
            const at = (Array.isArray(found) ? found : [found]).map(spot).find(Boolean);
            if (!at) { note.textContent = w.notFound; return; }
            person = null; measureFrom(at, 13);
          } catch {
            if (!dead && turn === asked) note.textContent = w.failed;
          }
        };
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); search(); } });
        box.append(input, button('vkm-btn', w.find, search)); bar.appendChild(box);
      }

      const shade = () => {
        const ink = String(window.getComputedStyle(root).color); const rgb = /^rgba?\(/.test(ink) && ink.match(/[\d.]+/g);
        const dark = rgb ? rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114 > 140 : !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
        root.classList.toggle('vkm-dark', dark); // light text means a dark page, whatever theme the app uses
      };
      const scheme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)');
      if (scheme && scheme.addEventListener) scheme.addEventListener('change', shade);
      const sizes = window.ResizeObserver ? new window.ResizeObserver(() => render()) : null;
      // Pictures that failed (no connection) are asked for again when it is back.
      const retry = () => {
        for (const [key, img] of drawn) if (img.dataset.got === '0') { img.remove(); drawn.delete(key); }
        bad.hidden = true; render();
      };
      window.addEventListener('online', retry);

      surface.append(tiles, you, pins, zoomBox, by, hint, bad);
      if (pinSpot) surface.appendChild(pinSpot);
      main.append(surface, bar, note, card);
      if (!bar.firstChild) bar.remove();
      cols.appendChild(main);
      if (o.list !== false) cols.appendChild(list);
      root.append(cols, say);

      const drop = () => {
        if (dead) return;
        dead = true; clearTimeout(hintTimer); clearTimeout(telling);
        if (sizes) sizes.disconnect();
        if (scheme && scheme.removeEventListener) scheme.removeEventListener('change', shade);
        document.removeEventListener('pointerdown', outside, true); window.removeEventListener('online', retry);
        if (self.bye) self.bye();
        live.delete(self); hosts.delete(host); root.remove(); watch();
      };
      const check = () => { if (root.isConnected) seen = true; else if (seen) drop(); };
      const self = { drop, check, shade };
      host.appendChild(root); live.add(self); hosts.set(host, self); watch(); check(); drawList(); render();
      if (sizes) sizes.observe(surface);

      return {
        update: (next) => {
          if (dead) return;
          const none = !places.length;
          const was = places.find((p) => p.id === chosen);
          const like = (p) => !!was && (was.what ? p.what === was.what : p.id === was.id);
          const before = places.filter(like).length;
          read(next); grouped = null;
          const now = places.filter(like);
          let open = now[0];
          // Several at one spot under one name and no ids: their numbers follow the list, so the note and link say which it was.
          if (was && was.what && (before > 1 || now.length > 1)) {
            const same = now.filter((p) => p.note === was.note && p.href === was.href);
            open = same.find((p) => p.own === was.own) || same[0];
          }
          if (open) { chosen = open.id; openPlace(open); }
          else {
            const held = card.contains(document.activeElement);
            chosen = null; closeCard();
            if (held) surface.focus({ preventScroll: true });
          }
          if (none && !spot(o.center) && !picked) fitted = false;
          drawList(); render();
        },
        select: (id, stay) => {
          const p = given(id) && places.find((q) => q.id === String(id));
          if (dead) return !!p;
          if (!given(id)) { chosen = null; closeCard(); drawList(); render(); return true; }
          if (p && stay && !here(p, Number(stay))) goTo(p, z);
          if (p) choose(p, !stay);
          return !!p;
        },
        fit: (lost) => { if (dead || (lost && places.some((p) => here(p, 24)))) return; fitted = true; fit(places); render(); },
        line: (spots) => { if (!dead) { setLine(spots); render(); } },
        near: (on) => { if (dead) return; if (on !== false) { locate(); return; } asked++; person = null; from = null; note.textContent = ''; drawList(); render(); },
        again: () => { if (!dead) retry(); },
        pick: (at) => { if (dead) return; const next = spot(at); if (next) goTo(next, Math.max(z, 15)); setPick(next, false); },
        remove: drop,
        get picked() { return picked && { ...picked }; },
        get middle() { return { lat: round(latOf(cy)), lng: round(lngOf(cx)) }; },
        get zoom() { return Math.round(z); },
      };
    };

    const fromPage = (node) => {
      const d = node.dataset; const at = spot({ lat: d.lat, lng: d.lng });
      if (d.pick === undefined) {
        show(node, { places: at ? [{ name: d.name, note: d.note, href: d.href, ...at }] : [] });
        return;
      }
      const form = node.closest('form'); const fields = form ? [form.querySelector('[name="lat"]'), form.querySelector('[name="lng"]')] : [];
      const typed = spot({ lat: fields[0] && fields[0].value, lng: fields[1] && fields[1].value }); const start = typed || at;
      // On a pick map data-lat and data-lng are the saved spot, so the form sends what the pin shows.
      if (!typed && at) [at.lat, at.lng].forEach((v, i) => { if (fields[i]) fields[i].value = v; });
      const put = (p) => {
        for (const [i, v] of [p.lat, p.lng].entries()) {
          if (!fields[i]) continue;
          fields[i].value = v; fields[i].dispatchEvent(new window.Event('input', { bubbles: true }));
        }
        node.dispatchEvent(new window.CustomEvent('vk-map-pick', { bubbles: true, detail: p }));
      };
      const first = fields.map((f) => (f ? f.value : '')); const map = show(node, { picked: start, pick: put });
      if (!form || !map) return;
      // A reset leaves hidden inputs as they are, so they and the pin are put back here.
      const reset = () => { fields.forEach((f, i) => { if (f) f.value = first[i]; }); map.pick(start); };
      form.addEventListener('reset', reset); hosts.get(node).bye = () => form.removeEventListener('reset', reset);
    };
    const mount = (root) => {
      const base = root || document;
      if (base.matches && base.matches('[data-vk="map"]') && !hosts.has(base)) fromPage(base);
      for (const node of base.querySelectorAll('[data-vk="map"]')) if (!hosts.has(node)) fromPage(node);
    };
    window.vkMap = { show, mount };

    mount(document); // at once, so nothing moves down after the page is shown
    kit.ready(() => mount(document)); kit.done();
  } catch (err) {
    console.error('[vk-features] map:', err);
  }
})();
