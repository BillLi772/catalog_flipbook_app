/**
 * header.js — MENU + in the header (index.html, css/header.css).
 *
 * As on the rest of brunodavidgallery.com, MENU + opens the site's pages in the
 * header itself (the + turns into a ×) with a search of the gallery site under
 * them. Escape, or a click outside the header, closes it again.
 */
(() => {
  'use strict';
  const header = document.getElementById('site-header');
  const btn = document.getElementById('bd-menu-btn');
  const nav = document.getElementById('bd-menu-nav');
  const search = document.getElementById('bd-search');
  const label = document.getElementById('bd-menu-btn-label');
  if (!header || !btn || !nav) return;

  function set(open) {
    header.classList.toggle('bd-header--open', open);
    nav.hidden = !open;
    if (search) search.hidden = !open;
    btn.setAttribute('aria-expanded', String(open));
    if (label) label.textContent = open ? 'Close Menu' : 'Open Menu';
  }

  btn.addEventListener('click', () => set(btn.getAttribute('aria-expanded') !== 'true'));
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && btn.getAttribute('aria-expanded') === 'true') { set(false); btn.focus(); }
  });
  document.addEventListener('click', e => {
    if (btn.getAttribute('aria-expanded') === 'true' && !header.contains(e.target)) set(false);
  });
})();
