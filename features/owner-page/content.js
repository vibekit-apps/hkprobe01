// owner-page, the saved content on the app's page. The server sends this file after one line,
// window.vkSavedContent = { key: { kind, value, currency } }, as /api/owner-page/content.js. Loaded in <head>
// it fills every data-vk-content element as the browser reads the page, before it is first drawn, and
// later ones as the app adds them. Nothing saved, or the call failed: the page keeps its own words.
//
//   vkContent.read('hero.title', 'Fresh bread')   in the page's own code: what the owner saved, else the second value
(() => {
  'use strict';
  if (window.vkContent) return;
  const content = window.vkSavedContent || {};
  const lang = () => document.documentElement.lang || undefined;
  const text = ({ kind, value, currency }) => {
    try {
      if (kind === 'money' && value !== null) return new Intl.NumberFormat(lang(), { style: 'currency', currency }).format(value);
      if (kind === 'number' && value !== null) return new Intl.NumberFormat(lang()).format(value);
      if (kind === 'date' && value) return new Intl.DateTimeFormat(lang(), { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(value));
    } catch { /* an odd lang on the page: the plain value */ }
    return value === null ? '' : String(value);
  };
  const set = (el, name, value) => { if (el.getAttribute(name) !== value) el.setAttribute(name, value); };
  const fill = (el) => {
    const key = el.getAttribute('data-vk-content');
    if (!Object.prototype.hasOwnProperty.call(content, key)) return;
    const it = content[key];
    if (it.kind === 'yesno') el.hidden = !it.value;
    else if (el.localName === 'img') set(el, 'src', it.value);
    else if (it.kind === 'link' && el.localName === 'a') set(el, 'href', it.value);
    else {
      const words = text(it);
      if (el.textContent !== words) el.textContent = words;
      if (it.kind === 'long') el.style.whiteSpace = 'pre-line';
    }
  };
  const fillAll = (root) => {
    if (root.nodeType === 1 && root.hasAttribute('data-vk-content')) fill(root);
    if (root.querySelectorAll) for (const el of root.querySelectorAll('[data-vk-content]')) fill(el);
  };
  new MutationObserver((changes) => {
    for (const change of changes) {
      // While the page is still being read, an element can arrive before its own words do.
      const inside = document.readyState === 'loading' && change.target.closest && change.target.closest('[data-vk-content]');
      if (inside) fill(inside); else for (const node of change.addedNodes) fillAll(node);
    }
  }).observe(document.documentElement, { childList: true, subtree: true });
  window.vkContent = {
    read: (key, original) => (Object.prototype.hasOwnProperty.call(content, key) ? content[key].value : original),
    // The owner's page calls this after a save, so the app behind it is right at once.
    show: (changed) => { Object.assign(content, changed); fillAll(document); },
  };
  fillAll(document);
})();
