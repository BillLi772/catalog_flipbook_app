/**
 * library.js — Catalog library page rendering, filtering, and search.
 */
const Library = (() => {
  // ──────────────────────────────────────────────
  // Artist name normalisation
  //
  // Drive filenames store names surname-first ("Shaw Judith"). For display we
  // flip them to natural order ("Judith Shaw"). The default rule — treat the
  // first token as the surname and move it to the end — is right for most
  // names, so only the exceptions below need spelling out.
  // ──────────────────────────────────────────────

  // Entries that aren't personal names and must never be flipped.
  const NON_PERSON = new Set([
    'AND OR', 'AND / OR', 'Group Exhibition', 'LA Artists', 'MOPA', 'Grasshopper',
  ]);

  // Names the default rule gets wrong (compound surnames, particles) and names
  // whose accents the Drive filenames drop. Spellings follow the artist pages
  // on brunodavidgallery.com.
  const NAME_OVERRIDES = {
    'Briceno Quinn Antonio': 'Quinn Antonio Briceño',
    'Dubinsky Drury Yvette': 'Yvette Drury Dubinsky',
    'Ghazi Asadollahi Sara': 'Sara Ghazi Asadollahi',
    'Rubin De La Borbolla Chris': 'Chris Rubin de la Borbolla',
    'Muzina Danielle': 'Danielle Mužina',
  };

  // Spelling variants in Drive that refer to the same artist.
  const NAME_ALIASES = {
    'Mcelwee Van': 'McElwee Van',
    'Schwall Charles': 'Schwall Char',
  };

  // Module state
  let _allCatalogs = [];
  let _filtered = [];
  let _activeFilter = 'all';
  let _artistFilter = '';   // selected artist name, or '' for all
  let _searchQuery = '';
  let _sortOrder = 'alpha';
  let _imageObserver = null;   // starts loading a cover well before it scrolls into view
  let _revealObserver = null;  // fades a tile in as it comes into view
  let _initialized = false;
  let _controlsReady = false; // search box and artist list are wired once

  // DOM refs (populated on init)
  let _heroEl, _gridEl, _noResultsEl, _countEl;

  // ──────────────────────────────────────────────
  // Public API
  // ──────────────────────────────────────────────

  async function init() {
    _heroEl = document.getElementById('hero-section');
    _gridEl = document.getElementById('catalog-grid');
    _noResultsEl = document.getElementById('no-results');

    _setupObservers();

    // Coming back from the reader: the list is already built, so leave it as it
    // is. Building it again made every cover load and fade in a second time.
    if (_allCatalogs.length) {
      _renderHero();
      _initialized = true;
      return;
    }

    await _loadCatalogs();

    // app.js calls init() every time the library is shown, including on the way
    // back from the reader. Wire the controls only once: a second pass listed
    // every artist twice and made each keystroke filter twice.
    if (!_controlsReady && _allCatalogs.length) {
      _setupSearch();
      _setupSort();
      _setupArtistFilter();
      _setupNavFilter();
      _controlsReady = true;
    }

    _initialized = true;
  }

  function destroy() {
    if (_imageObserver) { _imageObserver.disconnect(); _imageObserver = null; }
    if (_revealObserver) { _revealObserver.disconnect(); _revealObserver = null; }
    _initialized = false;
  }

  // ──────────────────────────────────────────────
  // Data loading
  // ──────────────────────────────────────────────

  async function _loadCatalogs() {
    try {
      // 'no-cache' asks the server every time but downloads again only when the
      // file changed (the old ?v=timestamp downloaded it in full on every visit).
      const resp = await fetch('/catalogs.json', { cache: 'no-cache' });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      _allCatalogs = data.catalogs || [];
      // Keep whatever search or artist is already chosen: this runs again when
      // the reader closes, and the controls still show their values.
      _applyFilters();

      document.getElementById('loading-state').hidden = true;
      document.getElementById('library-content').hidden = false;
    } catch (err) {
      document.getElementById('loading-state').innerHTML =
        `<p style="color:#d4002a;font-size:0.875rem">Failed to load catalogs: ${err.message}</p>`;
    }
  }

  // ──────────────────────────────────────────────
  // Render
  // ──────────────────────────────────────────────

  function _sortAndRender() {
    const sorted = _sortCatalogs([..._filtered], _sortOrder);
    _renderHero();
    _renderGrid(sorted);
    _updateCount(sorted.length);
  }

  function _sortCatalogs(list, order) {
    switch (order) {
      case 'date-asc':
        return list.sort((a, b) => (a.date || '').localeCompare(b.date || ''));
      case 'date-desc':
        return list.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
      case 'alpha':
        return list.sort((a, b) => a.title.localeCompare(b.title));
      case 'category': {
        const artist = t => (t.title.includes(' : ') ? t.title.split(' : ')[0] : t.title).trim();
        return list.sort((a, b) => artist(a).localeCompare(artist(b)) || a.title.localeCompare(b.title));
      }
      default:
        return list;
    }
  }

  // The top of the page is the title and the "Selected publications" row
  // (js/selected.js + css/publications.css). It is built once and stays where it
  // is: search and the artist menu sit in the bar above the list and only change
  // the list.
  function _renderHero() {
    if (typeof Selected === 'undefined' || !_allCatalogs.length) {   // no selected.js, or nothing to show: list only
      _heroEl.hidden = true;
      return;
    }
    if (!_heroEl.firstElementChild) {
      Selected.render(_heroEl, _allCatalogs, {
        splitTitle,
        artistKey: _artistName,
        navigate: path => App.navigate(path),
      });
    }
    _heroEl.hidden = false;
    Selected.restart();   // it rests while the library is hidden behind the reader
  }

  // The bar above the list (heading, search, artist menu) stays at the top of the
  // window while the list is scrolled. When a search or a new artist changes the
  // list from down there, bring the start of the results up under the bar, so the
  // bar does not jump and the first result is the first thing seen.
  function _showResultsFromTop() {
    const bar = document.getElementById('list-bar');
    const mark = document.getElementById('list-top');
    if (!bar || !mark) return;
    const pinnedAt = parseFloat(getComputedStyle(bar).top) || 0;    // 0, or negative where the heading tucks away (phones)
    const start = mark.getBoundingClientRect().bottom + window.scrollY - pinnedAt;
    if (window.scrollY > start) window.scrollTo(0, start);
  }

  function _renderGrid(sorted) {
    const items = sorted;

    if (items.length === 0) {
      _gridEl.innerHTML = '';
      _noResultsEl.hidden = false;
      return;
    }

    _noResultsEl.hidden = true;
    _gridEl.innerHTML = items.map((c, i) => _cardHTML(c, i)).join('');

    // Attach click handlers
    _gridEl.querySelectorAll('.catalog-card').forEach(card => {
      const id = card.dataset.id;
      card.addEventListener('click', () => App.navigate(`/catalog/${id}`));
      card.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') App.navigate(`/catalog/${id}`);
      });
    });

    // Covers: the first rows load at once; the rest are fetched a couple of
    // screens before they are reached (see _setupObservers), so they are
    // usually there by the time they scroll into view.
    _gridEl.querySelectorAll('.cover-img').forEach(img => {
      _wireCover(img);
      if (img.dataset.src) _imageObserver.observe(img);
    });

    // Tiles fade in as they come into view.
    _gridEl.querySelectorAll('.catalog-card').forEach(card => _revealObserver.observe(card));
  }

  /** Show a cover once it has arrived and been decoded, so it never flashes in half-drawn. */
  function _wireCover(img) {
    const show = instantly => {
      if (img.classList.contains('loaded')) return;
      if (instantly) { img.classList.add('instant', 'loaded'); return; }
      const done = () => requestAnimationFrame(() => img.classList.add('loaded'));
      if (img.decode) img.decode().then(done, done); else done();
    };
    if (img.getAttribute('src') && img.complete && img.naturalWidth > 0) show(true);   // already in the browser's cache
    else img.addEventListener('load', () => show(false));
    // Should Google ever stop honouring the JPEG option, ask once more the plain way.
    img.addEventListener('error', () => {
      if (!img.getAttribute('src') || img.dataset.retried || !img.dataset.plain) return;
      img.dataset.retried = '1';
      img.removeAttribute('srcset');
      img.removeAttribute('sizes');
      img.src = img.dataset.plain;
    });
  }

  /** Give a waiting cover its real address, which starts the download. */
  function _startCover(img) {
    if (!img.dataset.src) return;
    if (img.dataset.srcset) img.srcset = img.dataset.srcset;
    img.src = img.dataset.src;
    delete img.dataset.src;
    delete img.dataset.srcset;
  }

  function _updateCount(n) {
    // count display removed
  }

  // ──────────────────────────────────────────────
  // HTML templates
  // ──────────────────────────────────────────────

  // Covers come straight from Google's image server (the files are public), not
  // through the Cloudflare Worker: images need no CORS, and sending ~200 covers
  // per visit through the Worker used up its 100,000 requests/day free limit.
  //
  // Left alone, Google sends each cover as a PNG of about 300 KB, which made the
  // list slow to fill in while scrolling. "-rj" asks for a JPEG instead: about a
  // sixth of the size and no different to the eye.
  function _thumbUrl(driveFileId, width = 600, format = '-rj') {
    return `https://lh3.googleusercontent.com/d/${encodeURIComponent(driveFileId)}=w${width}${format}`;
  }

  // A cover is offered in three widths and the browser takes the one that suits
  // the screen (a phone needs far less than a large retina display). COVER_SIZES
  // says roughly how wide a cover is drawn at each window width; it follows the
  // columns set in css/publications.css.
  const COVER_WIDTHS = [400, 600, 800];
  const EAGER_COVERS = 12;   // two or three rows: what can be on screen when the page opens
  const COVER_SIZES = '(max-width: 768px) 36vw, (max-width: 1024px) 23vw, (max-width: 1599px) 17vw, (max-width: 2099px) 13.5vw, 11vw';

  function _cardHTML(c, index) {
    const color = c.color || '#e0dbd4';
    const hasDriveId = c.driveFileId && !c.driveFileId.startsWith('sample_');
    const thumb = hasDriveId ? _thumbUrl(c.driveFileId) : null;
    const srcset = hasDriveId ? COVER_WIDTHS.map(w => `${_thumbUrl(c.driveFileId, w)} ${w}w`).join(', ') : '';
    const { artist, catalog } = splitTitle(c.title);
    const label = displayTitle(c.title);
    // The first rows are on screen when the page opens: they load at once.
    // The others keep their address in data-src until _imageObserver hands it
    // over, a couple of screens ahead of the reader.
    const eager = index < EAGER_COVERS;
    const imgSrc = eager
      ? `src="${_esc(thumb)}" srcset="${_esc(srcset)}" fetchpriority="${index < 4 ? 'high' : 'auto'}"`
      : `data-src="${_esc(thumb)}" data-srcset="${_esc(srcset)}"`;
    // A cover that is loading shows the plain grey tile and nothing else: no
    // coloured block or title text that would flash before the cover arrives.
    // Only a catalogue with no cover at all gets its title written on the tile.
    return `
      <article class="catalog-card reveal" data-id="${_esc(c.id)}" tabindex="0"
               role="button" aria-label="Open ${_esc(label)}">
        <div class="card-image-wrap">
          ${thumb ? `<img class="cover-img" ${imgSrc} sizes="${COVER_SIZES}"
                          data-plain="${_esc(_thumbUrl(c.driveFileId, 600, ''))}" alt="" aria-hidden="true"
                          decoding="async">` : `
          <div class="card-cover-placeholder" style="background-color:${_esc(color)};position:relative">
            <span class="placeholder-title">${_esc(label)}</span>
          </div>`}
        </div>
        ${artist ? `<p class="card-artist">${_esc(artist)}</p>` : ''}
        <h3 class="card-title">${_esc(catalog)}</h3>
        ${c.subtitle ? `<p class="card-subtitle">${_esc(c.subtitle)}</p>` : ''}
        ${(c.date || (c.pageCount > 0)) ? `<p class="card-meta">${[_formatDate(c.date), c.pageCount > 0 ? `${c.pageCount} pp` : ''].filter(Boolean).join(' · ')}</p>` : ''}
      </article>`;
  }

  // ──────────────────────────────────────────────
  // Filtering & search
  // ──────────────────────────────────────────────

  function _applyFilters() {
    let results = [..._allCatalogs];

    // Artist dropdown filter
    if (_artistFilter) {
      results = results.filter(c => _artistName(c) === _artistFilter);
    }

    // Filter: artist:Name searches title, category filter matches category field
    if (_activeFilter && _activeFilter !== 'all') {
      if (_activeFilter.startsWith('artist:')) {
        const name = _activeFilter.slice(7).toLowerCase();
        results = results.filter(c => c.title.toLowerCase().includes(name));
      } else {
        results = results.filter(c => c.category === _activeFilter);
      }
    }

    // Search
    if (_searchQuery) {
      const q = _searchQuery.toLowerCase();
      // Match the stored title as well as the flipped display form, so both
      // "Shaw Judith" and "Judith Shaw" find the same catalogs.
      results = results.filter(c =>
        c.title.toLowerCase().includes(q) ||
        displayTitle(c.title).toLowerCase().includes(q) ||
        (c.subtitle || '').toLowerCase().includes(q)
      );
    }

    _filtered = results;
    _sortAndRender();
  }

  /** Extract the raw, surname-first artist key from a title. Used for grouping. */
  function _artistName(c) {
    const raw = (c.title.includes(' : ') ? c.title.split(' : ')[0] : c.title).trim();
    return NAME_ALIASES[raw] || raw;
  }

  /** True when a name is a group show / institution rather than a person. */
  function _isGroupName(name) {
    return NON_PERSON.has(name);
  }

  /** Turn a surname-first key ("Shaw Judith") into natural order ("Judith Shaw"). */
  function displayArtist(name) {
    const key = NAME_ALIASES[name] || name;
    if (NON_PERSON.has(key)) return key;
    if (NAME_OVERRIDES[key]) return NAME_OVERRIDES[key];
    const parts = key.split(/\s+/);
    if (parts.length < 2) return key;
    return [...parts.slice(1), parts[0]].join(' ');
  }

  /** "Off The Wall" -> "Off the Wall" (see Selected.prettyTitle); unchanged if selected.js is missing. */
  function _titleCase(text) {
    return typeof Selected !== 'undefined' && Selected.prettyTitle ? Selected.prettyTitle(text) : text;
  }

  /** Split a raw title into { artist, catalog } with the artist in natural order. */
  function splitTitle(title) {
    if (!title.includes(' : ')) return { artist: '', catalog: _titleCase(title.trim()) };
    const [rawArtist, ...rest] = title.split(' : ');
    return {
      artist: displayArtist(NAME_ALIASES[rawArtist.trim()] || rawArtist.trim()),
      catalog: _titleCase(rest.join(' : ').trim()),
    };
  }

  /** Full title with the artist name flipped into natural order. */
  function displayTitle(title) {
    const { artist, catalog } = splitTitle(title);
    return artist ? `${artist} : ${catalog}` : catalog;
  }

  function _setupSearch() {
    const input = document.getElementById('search-input');
    if (!input) return;

    let timer;
    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        _searchQuery = input.value.trim();
        _applyFilters();
        _showResultsFromTop();
      }, 200);
    });
  }

  function _setupSort() {
    const sel = document.getElementById('sort-select');
    if (!sel) return;
    sel.addEventListener('change', () => {
      _sortOrder = sel.value;
      _sortAndRender();
    });
  }

  function _setupArtistFilter() {
    const sel = document.getElementById('artist-filter');
    if (!sel) return;

    // Populate options from catalog data (deduplicated), splitting personal
    // names from group shows so "AND OR" doesn't sit among the artists.
    const names = [...new Set(_allCatalogs.map(c => _artistName(c)))];
    const people = names.filter(n => !_isGroupName(n));
    const groups = names.filter(_isGroupName);

    const addGroup = (label, list) => {
      if (list.length === 0) return;
      const og = document.createElement('optgroup');
      og.label = label;
      list
        .map(name => ({ name, display: displayArtist(name) }))
        .sort((a, b) => a.display.localeCompare(b.display))
        .forEach(({ name, display }) => {
          const opt = document.createElement('option');
          opt.value = name;
          opt.textContent = display;
          og.appendChild(opt);
        });
      sel.appendChild(og);
    };

    addGroup('Artists', people);
    addGroup('Group & Special Exhibitions', groups);

    // A menu is normally as wide as its longest name. Keep it as wide as the name
    // it is showing, so the arrow sits beside the text.
    let ruler;
    const fit = () => {
      const shown = sel.options[sel.selectedIndex];
      const style = getComputedStyle(sel);
      ruler = ruler || document.createElement('canvas').getContext('2d');
      ruler.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const text = ruler.measureText(shown ? shown.textContent : '').width;
      sel.style.width = `${Math.ceil(text + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + 2)}px`;
    };
    fit();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(fit);   // the web font measures differently

    sel.addEventListener('change', () => {
      _artistFilter = sel.value;
      fit();
      _applyFilters();
      _showResultsFromTop();
    });
  }

  function _setupNavFilter() {
    document.querySelectorAll('.nav-link[data-filter]').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.nav-link[data-filter]').forEach(b => b.classList.remove('nav-link--active'));
        btn.classList.add('nav-link--active');
        _activeFilter = btn.dataset.filter;
        _applyFilters();
      });
    });
  }

  // ──────────────────────────────────────────────
  // Lazy loading and the fade-in on scroll
  // ──────────────────────────────────────────────

  function _setupObservers() {
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (!('IntersectionObserver' in window)) {
      // Very old browser: load everything and show it as it comes.
      _imageObserver = _imageObserver || { observe: _startCover, disconnect() {} };
      _revealObserver = _revealObserver || { observe: card => card.classList.add('is-in'), disconnect() {} };
      return;
    }

    // Covers start downloading about two screens before they are reached, so a
    // normal scroll never runs into an empty tile. (Browsers' own lazy loading
    // waits much longer in Safari, which is what made covers pop in late.)
    if (!_imageObserver) {
      _imageObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
          if (!entry.isIntersecting) return;
          _imageObserver.unobserve(entry.target);
          _startCover(entry.target);
        });
      }, { rootMargin: '1600px 0px 1600px 0px' });
    }

    // Tiles fade and rise into place as they come into view; the ones arriving
    // together (a row) follow one another by a few hundredths of a second.
    if (!_revealObserver) {
      _revealObserver = new IntersectionObserver(entries => {
        const arriving = entries.filter(e => e.isIntersecting).map(e => e.target);
        arriving.forEach((card, i) => {
          _revealObserver.unobserve(card);
          if (reduced) { card.classList.add('is-in'); return; }
          card.style.setProperty('--reveal-delay', `${Math.min(i, 7) * 55}ms`);
          card.classList.add('is-in');
        });
      }, { rootMargin: '0px 0px -4% 0px', threshold: 0.01 });
    }
  }

  // ──────────────────────────────────────────────
  // Helpers
  // ──────────────────────────────────────────────

  function _esc(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function _formatDate(dateStr) {
    if (!dateStr) return '';
    const [year, month] = dateStr.split('-');
    if (!month) return year;
    const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    return `${months[parseInt(month, 10) - 1]} ${year}`;
  }

  /** Return catalog by id */
  function getCatalog(id) {
    return _allCatalogs.find(c => c.id === id) || null;
  }

  // ──────────────────────────────────────────────
  // "More catalogs" at the end of a catalogue
  // ──────────────────────────────────────────────
  //
  // Three suggestions: one more catalogue by the same artist, and two by other
  // artists whose covers are closest in look — how light or dark, how much
  // contrast, how colourful, and which colours.
  //
  // Each cover's look is a short fingerprint in cover-style.json:
  //   [lightness 0-100, contrast, colourfulness, 12 hue shares, 5 tone shares]
  // A catalogue that is not in that file yet (added by a later weekly sync) is
  // measured from its cover on the spot; it can be suggested elsewhere once the
  // file is refreshed.

  let _styles = null;   // id -> fingerprint, once cover-style.json has loaded

  async function _loadStyles() {
    if (_styles) return _styles;
    try {
      const res = await fetch('/cover-style.json');
      _styles = res.ok ? await res.json() : {};
    } catch (e) { _styles = {}; }
    return _styles;
  }

  /** Measure a cover the same way cover-style.json was made (24 x 24 pixels, CIE Lab). */
  async function _measureCover(c) {
    if (!c.driveFileId || typeof createImageBitmap !== 'function') return null;
    try {
      const res = await fetch(_thumbUrl(c.driveFileId, 96));
      if (!res.ok) return null;
      const bmp = await createImageBitmap(await res.blob());
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 24;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bmp, 0, 0, 24, 24);
      const px = ctx.getImageData(0, 0, 24, 24).data;
      const n = px.length / 4, L = [], C = [], hue = new Array(12).fill(0), tone = new Array(5).fill(0);
      let hueWeight = 0;
      const lin = v => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
      const f = t => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
      for (let i = 0; i < n; i++) {
        const R = lin(px[i * 4] / 255), G = lin(px[i * 4 + 1] / 255), B = lin(px[i * 4 + 2] / 255);
        const fx = f((R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047);
        const fy = f(R * 0.2126 + G * 0.7152 + B * 0.0722);
        const fz = f((R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883);
        const l = 116 * fy - 16, a = 500 * (fx - fy), b = 200 * (fy - fz), ch = Math.hypot(a, b);
        L.push(l); C.push(ch); tone[Math.min(4, Math.floor(l / 20))]++;
        if (ch > 8) { hue[Math.floor(((Math.atan2(b, a) * 180 / Math.PI + 360) % 360) / 30) % 12] += ch; hueWeight += ch; }
      }
      const mean = arr => arr.reduce((t, v) => t + v, 0) / arr.length;
      const mL = mean(L);
      return [Math.round(mL), Math.round(Math.sqrt(mean(L.map(v => (v - mL) ** 2)))), Math.round(mean(C)),
              hue.map(v => (hueWeight ? Math.round(v / hueWeight * 99) : 0)), tone.map(v => Math.round(v / n * 99))];
    } catch (e) { return null; }
  }

  /** How different two covers look: 0 for the same, larger for further apart. */
  function _styleDistance(a, b) {
    const sum = (x, y) => x.reduce((t, v, i) => t + Math.abs(v - y[i]), 0);
    const light = Math.abs(a[0] - b[0]) / 100;
    const contrast = Math.abs(a[1] - b[1]) / 40;
    const colourful = Math.abs(a[2] - b[2]) / 50;
    // Which colours only counts when both covers have colour to speak of.
    const hueWeight = Math.min(1, Math.min(a[2], b[2]) / 25);
    const hues = sum(a[3], b[3]) / 198;
    const tones = sum(a[4], b[4]) / 198;
    return 1.3 * light + 0.8 * contrast + 1.0 * colourful + 0.9 * hueWeight * hues + 0.8 * tones;
  }

  /** Stable "random" order for a fallback, so the suggestions don't change on every visit. */
  function _seeded(list, seedText) {
    const h = str => { let x = 2166136261; for (const ch of seedText + str) x = Math.imul(x ^ ch.charCodeAt(0), 16777619); return x >>> 0; };
    return list.slice().sort((a, b) => h(a.id) - h(b.id));
  }

  /**
   * Suggestions for the end of a catalogue:
   * [{ catalog, reason: 'artist' | 'style' }] — one by the same artist (when
   * there is another), then by other artists, each a different artist.
   */
  async function getRelated(id, n = 3) {
    const self = getCatalog(id);
    if (!self) return [];
    const styles = await _loadStyles();
    const selfArtist = _artistName(self).toLowerCase();
    const mine = styles[id] || await _measureCover(self);
    const near = c => (mine && styles[c.id] ? _styleDistance(mine, styles[c.id]) : Infinity);
    const byLook = list => (mine ? list.slice().sort((a, b) => near(a) - near(b)) : _seeded(list, id));

    const sameArtist = _allCatalogs.filter(c => c.id !== id && _artistName(c).toLowerCase() === selfArtist);
    const others = _allCatalogs.filter(c => _artistName(c).toLowerCase() !== selfArtist);

    const picks = [];
    if (sameArtist.length) picks.push({ catalog: byLook(sameArtist)[0], reason: 'artist' });

    const usedArtists = new Set();
    for (const c of byLook(others)) {
      if (picks.length >= n) break;
      const artist = _artistName(c).toLowerCase();
      if (usedArtists.has(artist)) continue;          // two different artists, not two of one
      usedArtists.add(artist);
      picks.push({ catalog: c, reason: 'style' });
    }
    return picks;
  }

  /** A cover image address for a catalogue (null if it has none). */
  function coverUrl(c, width = 600) {
    return c && c.driveFileId ? _thumbUrl(c.driveFileId, width) : null;
  }

  return { init, destroy, getCatalog, getRelated, coverUrl, displayArtist, displayTitle, splitTitle };
})();
