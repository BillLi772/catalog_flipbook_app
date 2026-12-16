/**
 * share.js — links to a catalogue that open that catalogue.
 *
 * The Publications page on brunodavidgallery.com shows this app in an iframe,
 * so the address bar used to say /publications whichever catalogue was open,
 * and a copied link opened the library. Two parts fix that:
 *
 * 1. Each time the app's own address changes, it tells the gallery page
 *    (postMessage), and a short script on that page sets its address to
 *    /publications?catalog=<id>&page=<n>. Opening such a link loads the app
 *    straight into that catalogue. (The script is in docs/squarespace-embed.html.)
 *
 * 2. The share button in the reader's toolbar (it shares the gallery-page link
 *    when that script is on the page, and a direct link to this app otherwise): on a phone or tablet it opens
 *    the device's own share sheet; on a computer a small panel with the link,
 *    Copy link, and Email / Facebook / LinkedIn / X.
 */
const Share = (() => {
  'use strict';

  const GALLERY_PAGE = 'https://www.brunodavidgallery.com/publications';
  const EMBEDDED = window.top !== window.self;

  // Whether the gallery page runs the script in docs/squarespace-embed.html.
  // Only then does a /publications?catalog=… link open a catalogue, so until it
  // says hello, shared links point at this app directly (which also opens the
  // catalogue, with the same header).
  let _galleryLinks = false;
  const TRUSTED_PARENT = /^https:\/\/((www\.)?brunodavidgallery\.com|([a-z0-9-]+\.)?catalog-flipbook-app\.pages\.dev)$/;
  window.addEventListener('message', e => {
    if (e.source === window.parent && TRUSTED_PARENT.test(e.origin) && e.data && e.data.type === 'bdg-embed') {
      _galleryLinks = true;
    }
  });
  if (EMBEDDED) {
    try { window.parent.postMessage({ type: 'bdg-publications-hello' }, '*'); } catch (e) { /* nothing to do */ }
  }

  /** The link to share for an app path: the gallery page when it can open it, else this app. */
  function shareUrl(path = location.pathname, withPage = true) {
    if (_galleryLinks) return galleryUrl(path, withPage);
    const m = /^\/catalog\/([^/]+)(?:\/page\/(\d+))?/.exec(path);
    if (!m) return location.origin + '/';
    return `${location.origin}/catalog/${m[1]}` + (withPage && m[2] && m[2] !== '1' ? `/page/${m[2]}` : '');
  }

  /** The gallery-site address for an app path such as /catalog/x/page/12. */
  function galleryUrl(path = location.pathname, withPage = true) {
    const m = /^\/catalog\/([^/]+)(?:\/page\/(\d+))?/.exec(path);
    if (!m) return GALLERY_PAGE;
    let url = `${GALLERY_PAGE}?catalog=${encodeURIComponent(decodeURIComponent(m[1]))}`;
    if (withPage && m[2] && m[2] !== '1') url += `&page=${m[2]}`;
    return url;
  }

  // ── 1. Keep the gallery page's address in step with the app ──────────

  let _lastSent = '';
  let _onNavigate = () => {};   // set below: closes the share panel on leaving a catalogue
  function _report() {
    if (!EMBEDDED) return;
    const msg = { type: 'bdg-publications', path: location.pathname, title: document.title, url: galleryUrl() };
    const key = msg.path + '|' + msg.title;
    if (key === _lastSent) return;
    _lastSent = key;
    try { window.parent.postMessage(msg, '*'); } catch (e) { /* nothing to do */ }
  }
  // Every change of address in the app goes through these two.
  ['pushState', 'replaceState'].forEach(name => {
    const original = history[name];
    history[name] = function () {
      const result = original.apply(this, arguments);
      if (name === 'pushState') _onNavigate();
      setTimeout(_report, 0);   // after the page title has been updated
      return result;
    };
  });
  window.addEventListener('popstate', () => { _onNavigate(); setTimeout(_report, 0); });
  const titleEl = document.querySelector('title');
  if (titleEl && 'MutationObserver' in window) {
    new MutationObserver(() => _report()).observe(titleEl, { childList: true, characterData: true, subtree: true });
  }
  window.addEventListener('load', () => setTimeout(_report, 0));

  // ── 2. The share button ───────────────────────────────────────────────

  const $btn = document.getElementById('btn-share');
  const $panel = document.getElementById('share-panel');
  if (!$btn || !$panel) return { galleryUrl, shareUrl };

  const $url = document.getElementById('share-url');
  const $copy = document.getElementById('share-copy');
  const $atPage = document.getElementById('share-at-page');
  const $pageNum = document.getElementById('share-page-num');
  const $pageRow = $atPage.closest('.share-page');
  const $more = document.getElementById('share-more');
  const touch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;

  function _catalogTitle() {
    return document.title.replace(/\s+—\s+Bruno David Gallery$/, '');
  }
  function _currentPage() {
    const m = /\/page\/(\d+)/.exec(location.pathname);
    return m ? m[1] : '1';
  }
  function _link() {
    return shareUrl(location.pathname, $atPage.checked);
  }

  function _fill() {
    const url = _link();
    const title = _catalogTitle();
    const text = `${title} — a catalogue from Bruno David Gallery`;
    $url.value = url;
    const e = encodeURIComponent;
    document.getElementById('share-email').href = `mailto:?subject=${e(title)}&body=${e(text + '\n\n' + url)}`;
    // For people whose email is in the browser rather than a mail app:
    document.getElementById('share-gmail').href =
      `https://mail.google.com/mail/?view=cm&fs=1&su=${e(title)}&body=${e(text + '\n\n' + url)}`;
    document.getElementById('share-facebook').href = `https://www.facebook.com/sharer/sharer.php?u=${e(url)}`;
    document.getElementById('share-linkedin').href = `https://www.linkedin.com/sharing/share-offsite/?url=${e(url)}`;
    document.getElementById('share-x').href = `https://x.com/intent/post?text=${e(text)}&url=${e(url)}`;
    $copy.textContent = 'Copy link';
  }

  async function _nativeShare() {
    try {
      await navigator.share({ title: _catalogTitle(), url: _link() });
      return true;
    } catch (err) {
      // Cancelled by the reader: done. Not allowed here (e.g. in a frame): use the panel.
      return err && err.name === 'AbortError';
    }
  }

  function _open() {
    const page = _currentPage();
    $pageNum.textContent = page;
    $pageRow.hidden = page === '1';
    $atPage.checked = false;
    _fill();
    $panel.hidden = false;
    $btn.setAttribute('aria-expanded', 'true');
    $more.hidden = !navigator.share;
    requestAnimationFrame(() => { $url.focus(); $url.select(); });
  }
  function _close(returnFocus) {
    if ($panel.hidden) return;
    $panel.hidden = true;
    $btn.setAttribute('aria-expanded', 'false');
    if (returnFocus) $btn.focus();
  }

  $btn.addEventListener('click', async e => {
    e.stopPropagation();
    if (!$panel.hidden) { _close(false); return; }
    if (touch && navigator.share) {
      $atPage.checked = false;
      if (await _nativeShare()) return;
    }
    _open();
  });

  $copy.addEventListener('click', async () => {
    const url = $url.value;
    let ok = false;
    try { await navigator.clipboard.writeText(url); ok = true; } catch (e) { /* try the older way */ }
    if (!ok) {
      $url.focus(); $url.select();
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    }
    $copy.textContent = ok ? 'Copied' : 'Press ⌘C to copy';
    if (ok) setTimeout(() => { $copy.textContent = 'Copy link'; }, 2000);
  });

  // Email: open the computer's mail app. A mailto: link inside a frame, or in a
  // new tab, is often ignored, so it goes through the top window instead.
  document.getElementById('share-email').addEventListener('click', ev => {
    ev.preventDefault();
    const href = ev.currentTarget.href;
    try { window.top.location.href = href; } catch (err) { window.location.href = href; }
  });

  $atPage.addEventListener('change', _fill);
  $more.addEventListener('click', async () => { if (await _nativeShare()) _close(true); });
  document.getElementById('share-close').addEventListener('click', () => _close(true));
  $url.addEventListener('focus', () => $url.select());

  // Keys typed in the panel are for the panel, not for turning pages.
  $panel.addEventListener('keydown', e => {
    if (e.key === 'Escape') { _close(true); }
    e.stopPropagation();
  });
  document.addEventListener('click', e => {
    if (!$panel.hidden && !$panel.contains(e.target) && e.target !== $btn) _close(false);
  });
  // Going to another catalogue or back to the library closes it.
  _onNavigate = () => _close(false);

  return { galleryUrl, shareUrl, close: () => _close(false) };
})();
