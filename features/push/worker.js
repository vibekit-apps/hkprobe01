// push, the part that lives in the browser: it shows a notice, and opens the app when somebody taps it. A site has one worker,
// at /sw.js: features/push/server.js puts this behind offline's when that switch is on, else behind the app's own public/sw.js if
// there is one. So it stands in a function of its own, and touches no page and no page's request. Of what is saved in the browser it
// reads one thing: whom this browser is for, as features/push/client.js noted it. The server says if that person still has notices on
// here. It shows nobody else's, and takes what is still on the screen for somebody else away. It never signs a browser up: that is the page's, and only for who turned notices on.
;(() => {
  'use strict';
  const HOME = self.location.origin;
  /** An address inside this app, whatever was sent. */
  const inside = (link) => {
    try {
      const url = new URL(String(link || '/'), HOME);
      if (url.origin === HOME) return url.href;
    } catch { /* no address */ }
    return `${HOME}/`;
  };

  /**
   * Whose notices may be shown here: the names the page noted. One can come out of the push service a day later, when the person it
   * was for has signed out and somebody else is here. No note: nobody's. null: it cannot be read now, so nobody knows.
   */
  const here = () => new Promise((answer) => {
    setTimeout(() => answer(null), 5000);
    const open = self.indexedDB.open('vk-push', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('here');
    open.onerror = () => answer(null);
    open.onsuccess = () => {
      const ask = open.result.transaction('here').objectStore('here').get('now');
      ask.onerror = () => answer(null);
      ask.onsuccess = () => { open.result.close(); answer((ask.result && ask.result.for) || []); };
    };
  }).catch(() => null);
  /**
   * Has whoever turned notices on here signed out since, or did they turn them off? The note alone may be old: while the switch is off
   * the app's pages do not write down who signs out. 200: still on here. 404: they are over here, or the switch is off. Else, or no
   * answer (0), nobody knows: then no words of the notice are shown, and what is on the screen stays.
   */
  const askServer = async () => {
    try {
      const { endpoint } = await self.registration.pushManager.getSubscription();
      const res = await fetch('/api/push/here', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ endpoint }), signal: AbortSignal.timeout(5000) });
      return res.status;
    } catch { return 0; }
  };
  /** Take away what is on the screen for anybody else. The app's own notices have no `vkPush`, and stay. */
  const sweep = async (names) => {
    try {
      for (const n of await self.registration.getNotifications()) if (n.data && n.data.vkPush && !names.includes(n.data.vkPush)) n.close();
    } catch { /* a browser that does not say what is on the screen */ }
  };

  self.addEventListener('install', () => self.skipWaiting());

  self.addEventListener('push', (event) => {
    let said = null;
    try { said = event.data.json(); } catch { /* nothing to read in it */ }
    said = said && typeof said === 'object' ? said : {};
    // Something is always shown: a browser takes the permission away from a site that is woken and shows nothing. For one that was
    // for somebody else, or while the server does not answer, that is the app's address and no more, and however many of them come, they are one line.
    event.waitUntil((async () => {
      const says = await askServer();
      const yes = says === 200 && ((await here()) || []).includes(said.for);
      const { title, text, link, tag } = yes ? said : {};
      try {
        await self.registration.showNotification(String(title || self.location.hostname), {
          body: String(text || ''),
          dir: 'auto',
          data: { link: inside(link), vkPush: yes ? said.for : '' },
          ...(!yes ? { tag: 'vk-push' } : tag ? { tag: String(tag), renotify: true } : {}),
        });
      } finally { // also when the browser would not show it
        const names = says === 404 ? [] : await here(); // read again: they may have signed out while it was put up
        if (names) await sweep(names); // nobody knows: what is on the screen stays
      }
    })());
  });

  self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const link = inside(event.notification.data && event.notification.data.link);
    event.waitUntil((async () => {
      const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      // A page that is open somewhere else in the app is left as it is: somebody may be typing there.
      const there = open.find((page) => page.url === link);
      if (there) {
        try { return await there.focus(); } catch { /* the browser would not: opened below */ }
      }
      return self.clients.openWindow(link);
    })());
  });
})();
