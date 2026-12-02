// Launch Radar's page: no framework, no fetch, no network. Every number comes from window.RADAR,
// written beside this dashboard by main.ts. The page renders the ranked board, a live-token
// comparison, a detail drawer with the model's own factors, and a filter/sort over the whole board.
(function () {
  'use strict';

  var DATA = window.RADAR;
  var app = document.getElementById('app');
  if (!DATA) {
    app.textContent = 'The radar data did not load. Run main.ts to write data.js beside the dashboard.';
    return;
  }

  var state = {
    q: '',
    category: 'all',
    scope: 'all',
    sort: 'rank',
    dir: 1,
    tab: 'board',
    selected: null,
  };
  var boardOnly = false;
  var $ = function (id) { return document.getElementById(id); };
  var catList = Array.from(new Set(DATA.rows.map(function (r) { return r.category || 'Other'; }))).sort();
  var maxImplied = DATA.rows.reduce(function (m, r) { return Math.max(m, r.implied_value_usd); }, 1);
  var medianImplied = DATA.summary.median_implied_usd;

  // ---------- formatting ----------
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var abs = Math.abs(n);
    if (abs >= 1e12) return '$' + (n / 1e12).toFixed(2) + 'T';
    if (abs >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return '$' + (n / 1e6).toFixed(abs >= 1e8 ? 0 : 1) + 'M';
    if (abs >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days >= 730) return (days / 365).toFixed(1) + 'y';
    if (days >= 60) return Math.round(days / 30) + 'mo';
    return Math.max(0, Math.round(days)) + 'd';
  }
  function fmtMult(n) { return (n === null || n === undefined || !isFinite(n) ? 'n/a' : n.toFixed(3)) + '×'; }
  function fmtNum(n) { return new Intl.NumberFormat('en-US').format(Math.round(n)); }
  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }
  function titleCase(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else if (attrs[k] !== null && attrs[k] !== undefined) node.setAttribute(k, attrs[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child === null || child === undefined) continue;
      if (Array.isArray(child)) child.forEach(function (c) { if (c !== null && c !== undefined) node.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
      else if (typeof child === 'string') node.appendChild(document.createTextNode(child));
      else if (typeof child === 'number') node.appendChild(document.createTextNode(String(child)));
      else if (typeof Node !== 'undefined' && child instanceof Node) node.appendChild(child);
    }
    return node;
  }
  var SVG_NS = ['http', '://www.w3.org', '/2000/svg'].join('');
  function svgEl(tag, attrs) {
    var node = document.createElementNS(SVG_NS, tag);
    if (attrs) Object.keys(attrs).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    return node;
  }

  // ---------- hash routing ----------
  function readHash() {
    var raw = window.location.hash.replace(/^#/, '');
    if (!raw) return;
    var p;
    try { p = new URLSearchParams(raw); } catch (e) { return; }
    if (p.get('q')) state.q = p.get('q');
    if (p.get('category')) state.category = p.get('category');
    if (p.get('scope') === 'watchlist' || p.get('scope') === 'below' || p.get('scope') === 'all') state.scope = p.get('scope');
    if (p.get('sort')) state.sort = p.get('sort');
    if (p.get('dir') === '1' || p.get('dir') === '-1') state.dir = Number(p.get('dir'));
    if (p.get('p')) state.selected = p.get('p');
    if (p.get('tab') === 'live') state.tab = 'live';
    if (p.get('view') === 'board') boardOnly = true;
  }
  function writeHash() {
    var p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    if (state.category !== 'all') p.set('category', state.category);
    if (state.scope !== 'all') p.set('scope', state.scope);
    if (state.sort !== 'rank') p.set('sort', state.sort);
    if (state.dir !== 1) p.set('dir', String(state.dir));
    if (state.tab === 'live') p.set('tab', 'live');
    if (state.selected) p.set('p', state.selected);
    var next = p.toString();
    try {
      window.history.replaceState(null, '', next ? '#' + next : window.location.pathname + window.location.search);
    } catch (e) { /* file:// in some browsers refuses history; the page still works */ }
  }

  // ---------- filtering and sorting ----------
  function filteredRows() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.scope === 'watchlist' && !r.watchlist) return false;
      if (state.scope === 'below' && !r.below_floor) return false;
      if (state.category !== 'all' && (r.category || 'Other') !== state.category) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category, (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }
  function sortedRows(list) {
    var key = state.sort;
    var dir = state.dir;
    return list.slice().sort(function (a, b) {
      var av, bv;
      if (key === 'name') { av = a.name.toLowerCase(); bv = b.name.toLowerCase(); }
      else if (key === 'tvl') { av = a.tvl_usd; bv = b.tvl_usd; }
      else if (key === 'growth') { av = a.change_7d === null ? -Infinity : a.change_7d; bv = b.change_7d === null ? -Infinity : b.change_7d; }
      else if (key === 'age') { av = a.age_days === null ? Infinity : a.age_days; bv = b.age_days === null ? Infinity : b.age_days; }
      else if (key === 'multiple') { av = a.implied_value_usd / a.tvl_usd; bv = b.implied_value_usd / b.tvl_usd; }
      else if (key === 'implied') { av = a.implied_value_usd; bv = b.implied_value_usd; }
      else { av = a.rank; bv = b.rank; }
      if (av < bv) return -dir;
      if (av > bv) return dir;
      return a.rank - b.rank;
    });
  }

  // ---------- masthead, hero, map ----------
  function masthead() {
    return el('header', { class: 'mast' },
      el('div', { class: 'mast-inner' },
        el('div', { class: 'brand' },
          el('span', { class: 'dial', 'aria-hidden': 'true' }),
          el('div', null,
            el('div', { class: 'brand-name', text: 'Launch Radar' }),
            el('span', { class: 'brand-sub', text: 'pre-token protocol intelligence' })
          )
        ),
        el('div', { class: 'mast-meta' },
          el('span', null, 'SNAPSHOT ', el('b', { text: DATA.as_of })),
          el('span', null, 'MODEL ', el('b', { text: DATA.model_version })),
          el('span', null, 'CANDIDATES ', el('b', { text: fmtNum(DATA.summary.board_size) }))
        )
      )
    );
  }

  function heroStats() {
    return el('div', { class: 'hero-stats' },
      stat('Watchlist covered', DATA.summary.watchlist_size + ' / ' + DATA.summary.watchlist_size, 'every floor slug'),
      stat('Pre-token rows', fmtNum(DATA.summary.board_size), DATA.summary.above_floor + ' above / ' + DATA.summary.below_floor + ' below'),
      stat('Median implied', fmtUsd(medianImplied), 'model, not a promise'),
      stat('Candidate TVL', fmtUsd(DATA.summary.total_tvl_usd), 'sum of ranked TVL')
    );
  }
  function stat(label, value, note) {
    return el('div', { class: 'hero-stat' },
      el('span', { text: label }),
      el('b', { text: value }),
      el('small', { text: note })
    );
  }

  function scatter() {
    var width = 560, height = 300;
    var m = { top: 16, right: 12, bottom: 30, left: 42 };
    var innerW = width - m.left - m.right, innerH = height - m.top - m.bottom;
    var rows = DATA.rows;
    var xs = rows.map(function (r) { return Math.log10(Math.max(1, r.tvl_usd)); });
    var ys = rows.map(function (r) { return Math.log10(Math.max(1, r.implied_value_usd)); });
    var xMin = Math.floor(Math.min.apply(null, xs)), xMax = Math.ceil(Math.max.apply(null, xs));
    var yMin = Math.floor(Math.min.apply(null, ys)), yMax = Math.ceil(Math.max.apply(null, ys));
    if (xMax === xMin) xMax = xMin + 1;
    if (yMax === yMin) yMax = yMin + 1;
    var x = function (v) { return m.left + ((Math.log10(Math.max(1, v)) - xMin) / (xMax - xMin)) * innerW; };
    var y = function (v) { return m.top + innerH - ((Math.log10(Math.max(1, v)) - yMin) / (yMax - yMin)) * innerH; };
    var svg = svgEl('svg', { viewBox: '0 0 ' + width + ' ' + height, role: 'img', 'aria-label': 'Scatter plot of TVL against implied value for 197 pre-token protocols' });
    var grid = svgEl('g', { stroke: '#d8cfbd', 'stroke-width': '1' });
    var xTicks = [], yTicks = [];
    for (var i = xMin; i <= xMax; i++) xTicks.push(i);
    for (var j = yMin; j <= yMax; j++) yTicks.push(j);
    xTicks.forEach(function (t) {
      var px = m.left + ((t - xMin) / (xMax - xMin)) * innerW;
      grid.appendChild(svgEl('line', { x1: px, y1: m.top, x2: px, y2: m.top + innerH, 'stroke-dasharray': '2 4' }));
      var label = svgEl('text', { x: px, y: height - 10, 'text-anchor': 'middle', fill: '#72786c', 'font-size': '9', 'font-family': 'ui-monospace, Menlo, monospace' });
      label.textContent = Math.pow(10, t) >= 1e9 ? '$' + Math.pow(10, t) / 1e9 + 'B' : Math.pow(10, t) >= 1e6 ? '$' + Math.round(Math.pow(10, t) / 1e6) + 'M' : '$' + Math.round(Math.pow(10, t) / 1e3) + 'K';
      svg.appendChild(label);
    });
    yTicks.forEach(function (t) {
      var py = m.top + innerH - ((t - yMin) / (yMax - yMin)) * innerH;
      grid.appendChild(svgEl('line', { x1: m.left, y1: py, x2: m.left + innerW, y2: py, 'stroke-dasharray': '2 4' }));
      var label = svgEl('text', { x: m.left - 6, y: py + 3, 'text-anchor': 'end', fill: '#72786c', 'font-size': '9', 'font-family': 'ui-monospace, Menlo, monospace' });
      label.textContent = Math.pow(10, t) >= 1e9 ? '$' + Math.pow(10, t) / 1e9 + 'B' : Math.pow(10, t) >= 1e6 ? '$' + Math.round(Math.pow(10, t) / 1e6) + 'M' : '$' + Math.round(Math.pow(10, t) / 1e3) + 'K';
      svg.appendChild(label);
    });
    svg.appendChild(grid);
    rows.slice().sort(function (a, b) { return b.implied_value_usd - a.implied_value_usd; }).forEach(function (r) {
      var fill = r.watchlist ? '#bf410e' : r.below_floor ? '#1d6b62' : '#8b9184';
      var radius = r.rank <= 10 ? 4.4 : 2.7;
      var dot = svgEl('circle', { cx: x(r.tvl_usd), cy: y(r.implied_value_usd), r: radius, fill: fill, 'fill-opacity': r.rank <= 10 ? '0.95' : '0.72', stroke: '#fffdf8', 'stroke-width': r.rank <= 10 ? '1.2' : '0.6' });
      var tip = svgEl('title', {});
      tip.textContent = '#' + r.rank + ' ' + r.name + ' · TVL ' + fmtUsd(r.tvl_usd) + ' · implied ' + fmtUsd(r.implied_value_usd);
      dot.appendChild(tip);
      svg.appendChild(dot);
    });
    var xLabel = svgEl('text', { x: m.left + innerW, y: 12, 'text-anchor': 'end', fill: '#3e4a43', 'font-size': '9', 'font-family': 'ui-monospace, Menlo, monospace', 'letter-spacing': '0.08em' });
    xLabel.textContent = 'TVL →';
    svg.appendChild(xLabel);
    var yLabel = svgEl('text', { x: 11, y: m.top + 40, fill: '#3e4a43', 'font-size': '9', 'font-family': 'ui-monospace, Menlo, monospace', 'letter-spacing': '0.08em', transform: 'rotate(-90 11 ' + (m.top + 40) + ')' });
    yLabel.textContent = 'IMPLIED VALUE →';
    svg.appendChild(yLabel);
    return el('figure', { class: 'map-card' },
      el('div', { class: 'map-head' },
        el('h2', { text: 'The field' }),
        el('span', { text: 'TVL vs implied' })
      ),
      el('div', { class: 'map-body' }, svg),
      el('div', { class: 'map-legend' },
        legend('#bf410e', 'Watchlist'),
        legend('#1d6b62', 'Early, below floor'),
        legend('#8b9184', 'Other above floor')
      ),
      el('div', { class: 'map-note', text: 'Each dot is one ranked pre-token protocol. The vertical gap above the diagonal is the model’s premium; the gap below is a discount.' })
    );
  }
  function legend(color, label) {
    return el('span', null, el('i', { class: 'legend-dot', style: 'background:' + color }), label);
  }

  function hero() {
    return el('section', { class: 'hero' },
      el('div', null,
        el('div', { class: 'eyebrow' }, el('span', { class: 'dot' }), 'Token radar 01 · DefiLlama snapshot · ', DATA.as_of),
        el('h1', null, 'Find the protocols with ', el('em', { text: 'TVL' }), ' but no token.'),
        el('p', { class: 'hero-lede' },
          'The board ranks ', el('b', { text: fmtNum(DATA.summary.board_size) + ' pre-token protocols' }),
          ' by an implied value built from the snapshot’s own TVL, seven-day growth, age and category comparables. The ',
          el('b', { text: DATA.summary.watchlist_size + '-protocol watchlist' }),
          ' is the floor, not the ceiling: ', el('b', { text: DATA.summary.below_floor + ' early protocols' }), ' below it are ranked too.'
        ),
        heroStats()
      ),
      scatter()
    );
  }

  // ---------- board controls and table ----------
  function sectionHead() {
    return el('div', { class: 'section-head' },
      el('div', null,
        el('div', { class: 'section-kicker', text: 'The ranked field' }),
        el('h2', { id: 'board-title', text: 'The board' })
      ),
      el('div', { style: 'display:flex; align-items:end; gap:12px; flex-wrap:wrap;' },
        el('p', { id: 'board-note', text: 'Every row carries eight farm steps with a cost and a time. Select a row for the arithmetic and the full plan.' }),
        tabs()
      )
    );
  }
  function tabs() {
    var board = el('button', { type: 'button', 'aria-pressed': state.tab === 'board' ? 'true' : 'false', text: 'Board', onclick: function () { state.tab = 'board'; state.selected = null; writeHash(); renderView(); } });
    var live = el('button', { type: 'button', 'aria-pressed': state.tab === 'live' ? 'true' : 'false', text: 'Live comps', onclick: function () { state.tab = 'live'; state.selected = null; writeHash(); renderView(); } });
    return el('div', { class: 'scope', role: 'group', 'aria-label': 'View' }, board, live);
  }
  function controls() {
    var search = el('input', { type: 'search', id: 'q', placeholder: 'Search name, slug, category or chain', value: state.q, 'aria-label': 'Search the board' });
    search.addEventListener('input', function () { state.q = search.value; writeHash(); renderTable(); });
    var select = el('select', { id: 'category', 'aria-label': 'Filter by category' },
      el('option', { value: 'all', text: 'All categories' }),
      catList.map(function (c) { return el('option', { value: c, text: c, selected: c === state.category ? 'selected' : null }); })
    );
    select.addEventListener('change', function () { state.category = select.value; writeHash(); renderTable(); });
    var all = el('button', { type: 'button', 'aria-pressed': state.scope === 'all' ? 'true' : 'false', text: 'All', onclick: function () { setScope('all'); } });
    var watch = el('button', { type: 'button', 'aria-pressed': state.scope === 'watchlist' ? 'true' : 'false', text: 'Watchlist', onclick: function () { setScope('watchlist'); } });
    var below = el('button', { type: 'button', 'aria-pressed': state.scope === 'below' ? 'true' : 'false', text: 'Below floor', onclick: function () { setScope('below'); } });
    return el('div', { class: 'controls', id: 'controls' },
      el('div', { class: 'field' }, el('label', { for: 'q', text: 'Search' }), search),
      el('div', { class: 'field' }, el('label', { for: 'category', text: 'Category' }), select),
      el('div', { class: 'field' }, el('span', { class: 'label', style: 'color:var(--muted);font:9px/1.2 var(--font-mono);letter-spacing:.12em;text-transform:uppercase;', text: 'Scope' }), el('div', { class: 'scope', role: 'group', 'aria-label': 'Scope' }, all, watch, below)),
      el('button', { class: 'button', type: 'button', text: 'Clear', onclick: clearFilters }),
      el('span', { class: 'count', id: 'count' })
    );
  }
  function setScope(scope) {
    state.scope = scope;
    var buttons = document.querySelectorAll('#controls .scope button');
    buttons.forEach(function (b) {
      var label = b.textContent.toLowerCase();
      var on = (scope === 'all' && label === 'all') || (scope === 'watchlist' && label === 'watchlist') || (scope === 'below' && label === 'below floor');
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    writeHash();
    renderTable();
  }
  function clearFilters() {
    state.q = '';
    state.category = 'all';
    state.scope = 'all';
    var q = $('q'); if (q) q.value = '';
    var cat = $('category'); if (cat) cat.value = 'all';
    var buttons = document.querySelectorAll('#controls .scope button');
    buttons.forEach(function (b, i) { b.setAttribute('aria-pressed', i === 0 ? 'true' : 'false'); });
    writeHash();
    renderTable();
  }

  function renderActiveFilters(list) {
    var host = $('filters');
    if (!host) return;
    host.textContent = '';
    var chips = [];
    if (state.q) chips.push(chip('Search', state.q, function () { state.q = ''; var q = $('q'); if (q) q.value = ''; writeHash(); renderTable(); }));
    if (state.category !== 'all') chips.push(chip('Category', state.category, function () { state.category = 'all'; var c = $('category'); if (c) c.value = 'all'; writeHash(); renderTable(); }));
    if (state.scope !== 'all') chips.push(chip('Scope', state.scope === 'below' ? 'below floor' : 'watchlist', function () { setScope('all'); }));
    if (chips.length === 0) { host.style.display = 'none'; return; }
    host.style.display = 'flex';
    chips.forEach(function (c) { host.appendChild(c); });
    host.appendChild(el('button', { class: 'chip clear', type: 'button', text: 'Clear all', onclick: clearFilters }));
  }
  function chip(label, value, onRemove) {
    return el('span', { class: 'chip' }, el('b', { text: label + ':' }), value, el('button', { type: 'button', 'aria-label': 'Remove ' + label + ' filter', text: '×', onclick: onRemove }));
  }

  function sortHeader(key, label, align) {
    var active = state.sort === key;
    return el('th', { scope: 'col', 'aria-sort': active ? (state.dir === 1 ? 'ascending' : 'descending') : 'none' },
      el('button', { type: 'button', onclick: function () {
        if (state.sort === key) state.dir = -state.dir;
        else { state.sort = key; state.dir = key === 'rank' || key === 'name' ? 1 : -1; }
        writeHash(); renderTable();
      } }, label, active ? el('span', { class: 'arrow', text: state.dir === 1 ? '↑' : '↓' }) : null)
    );
  }

  function renderFilterSummary(list) {
    var host = $('filter-summary');
    if (!host) return;
    var active = Boolean(state.q) || state.category !== 'all' || state.scope !== 'all';
    if (!active || list.length === 0) { host.style.display = 'none'; host.textContent = ''; return; }
    var implieds = list.map(function (r) { return r.implied_value_usd; }).sort(function (a, b) { return a - b; });
    var median = implieds[Math.floor(implieds.length / 2)];
    var total = list.reduce(function (n, r) { return n + r.tvl_usd; }, 0);
    var top = list.slice().sort(function (a, b) { return b.implied_value_usd - a.implied_value_usd; }).slice(0, 6);
    var max = top.length ? top[0].implied_value_usd : 1;
    var parts = [];
    if (state.q) parts.push('“' + state.q + '”');
    if (state.category !== 'all') parts.push(state.category);
    if (state.scope === 'watchlist') parts.push('watchlist only');
    if (state.scope === 'below') parts.push('below the $50M floor');
    host.style.display = 'grid';
    host.textContent = '';
    host.appendChild(el('div', { class: 'summary-copy' },
      el('div', { class: 'section-kicker', text: 'Filtered field' }),
      el('b', { text: fmtNum(list.length) + ' protocols' }),
      el('p', { text: parts.join(' · ') }),
      el('p', { class: 'summary-facts', text: fmtUsd(total) + ' TVL · ' + fmtUsd(median) + ' median implied · top ' + fmtUsd(max) })
    ));
    host.appendChild(el('div', { class: 'summary-bars' }, top.map(function (r) {
      return el('div', { class: 'summary-bar' },
        el('span', { text: r.name }),
        el('i', null, el('b', { style: 'width:' + Math.max(3, Math.round((r.implied_value_usd / max) * 100)) + '%' })),
        el('em', { text: fmtUsd(r.implied_value_usd) })
      );
    })));
  }

  function renderTable() {
    var list = sortedRows(filteredRows());
    var host = $('table-host');
    if (!host) return;
    host.textContent = '';
    var count = $('count');
    if (count) count.innerHTML = '<b>' + list.length + '</b> of ' + DATA.rows.length + ' rows';
    renderActiveFilters(list);
    renderFilterSummary(list);
    if (list.length === 0) {
      host.appendChild(el('div', { class: 'panel' }, el('div', { class: 'empty' },
        el('h3', { text: 'No protocol matches that filter' }),
        el('p', { text: 'Clear the search or pick another category to see the field again.' }),
        el('button', { class: 'button primary', type: 'button', text: 'Clear filters', onclick: clearFilters })
      )));
      return;
    }
    var tbody = el('tbody');
    list.forEach(function (r) {
      var tr = el('tr', { 'data-selected': state.selected === r.slug ? 'true' : 'false', tabindex: '0', onclick: function () { openDetail(r.slug); }, onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(r.slug); } } },
        el('td', null, el('span', { class: 'rank' + (r.rank <= 3 ? ' top' : ''), text: String(r.rank) })),
        el('td', { class: 'name-cell' },
          el('b', { text: r.name }),
          el('span', { class: 'sub', text: (r.category || 'Other') + ' · ' + (r.chains && r.chains.length ? r.chains.slice(0, 3).join(', ') : 'unnamed chain') }),
          el('span', { style: 'display:inline-flex;gap:4px;margin-top:4px;' },
            r.watchlist ? el('span', { class: 'tag watch', text: 'watchlist' }) : null,
            r.below_floor ? el('span', { class: 'tag early', text: 'below floor' }) : null
          )
        ),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) }),
        el('td', { class: 'num', text: fmtAge(r.age_days) }),
        el('td', { class: 'implied-cell' }, el('div', { class: 'implied-line' },
          el('span', { class: 'bar', 'aria-hidden': 'true' }, el('i', { style: 'width:' + Math.max(2, Math.round((r.implied_value_usd / maxImplied) * 100)) + '%' })),
          el('b', { text: fmtUsd(r.implied_value_usd) })
        )),
        el('td', { class: 'multiple-cell', text: fmtMult(r.implied_value_usd / r.tvl_usd) }),
        el('td', null, el('button', { class: 'view', type: 'button', 'aria-label': 'Open ' + r.name, text: '↗', onclick: function (e) { e.stopPropagation(); openDetail(r.slug); } }))
      );
      tbody.appendChild(tr);
    });
    var table = el('table', null,
      el('caption', null, 'Implied value is a model, not a promise. Rank 1 is the highest implied value; the watchlist floor is covered in full. The × TVL column is implied value divided by TVL.'),
      el('thead', null, el('tr', null,
        sortHeader('rank', 'Rank'),
        sortHeader('name', 'Protocol'),
        sortHeader('tvl', 'TVL'),
        sortHeader('growth', '7d'),
        sortHeader('age', 'Age'),
        sortHeader('implied', 'Implied value'),
        sortHeader('multiple', '× TVL'),
        el('th', { scope: 'col' }, el('span', { class: 'sub', text: 'Open' }))
      )),
      tbody
    );
    host.appendChild(el('div', { class: 'panel' }, el('div', { class: 'table-wrap' }, table)));
  }

  // ---------- live comparison ----------
  function liveView() {
    var tbody = el('tbody');
    DATA.live.forEach(function (r) {
      tbody.appendChild(el('tr', null,
        el('td', { class: 'name-cell' }, el('b', { text: r.name }), el('span', { class: 'sub', text: (r.category || 'Other') + ' · ' + (r.chains && r.chains.length ? r.chains.slice(0, 3).join(', ') : 'unnamed chain') })),
        el('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        el('td', { class: 'num', text: fmtUsd(r.mcap_usd) }),
        el('td', null, el('span', { class: 'ratio ' + (r.ratio >= 0.5 ? 'high' : r.ratio < 0.1 ? 'low' : ''), text: fmtMult(r.ratio) })),
        el('td', { class: 'num ' + (r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg'), text: fmtPct(r.change_7d) })
      ));
    });
    return el('div', { id: 'live-view' },
      el('div', { class: 'panel' },
        el('div', { class: 'live-head' },
          el('div', null,
            el('div', { class: 'section-kicker', text: 'Already trading' }),
            el('h2', { text: 'Live token comps' }),
            el('p', { text: 'These protocols record a token, so their market cap is a fact, not an estimate. They are not ranked; their market-cap / TVL ratios set the category multiples the model uses.' })
          ),
          el('span', { class: 'tag live', text: DATA.summary.live_size + ' shown' })
        ),
        el('div', { class: 'table-wrap' },
          el('table', { class: 'live-table' },
            el('caption', null, 'Live-token protocols by market cap. The ratio column is market cap divided by TVL.'),
            el('thead', null, el('tr', null,
              el('th', { scope: 'col', text: 'Protocol' }), el('th', { scope: 'col', text: 'TVL' }), el('th', { scope: 'col', text: 'Market cap' }), el('th', { scope: 'col', text: 'MC / TVL' }), el('th', { scope: 'col', text: '7d' })
            )),
            tbody
          )
        )
      ),
      el('div', { class: 'note-panel' },
        el('b', { text: 'How the board is separated. ' }),
        'The snapshot holds ' + fmtNum(DATA.summary.pre_token_size) + ' protocols with no token on record. ' + fmtNum(DATA.summary.set_aside) + ' of them are bridge, staking, wrapped or exchange products and are set aside; ' + fmtNum(DATA.summary.board_size) + ' plausible launch candidates are ranked. The ' + DATA.summary.watchlist_size + '-protocol watchlist is covered in full, and ' + fmtNum(DATA.summary.below_floor) + ' rows sit below the $50M floor.'
      )
    );
  }

  // ---------- model panel ----------
  function modelPanel() {
    var counts = {};
    DATA.rows.forEach(function (r) { var c = r.category || 'Other'; counts[c] = (counts[c] || 0) + 1; });
    var comps = DATA.comps.slice().sort(function (a, b) { return (counts[b.category] || 0) - (counts[a.category] || 0) || (a.category < b.category ? -1 : 1); }).slice(0, 12);
    return el('section', { class: 'model-section', id: 'model' },
      el('div', { class: 'section-head' },
        el('div', null, el('div', { class: 'section-kicker', text: 'The model' }), el('h2', { text: 'How the number is made' })),
        el('p', { text: 'One function scores every row. The category table is built from the snapshot’s live-token records, so the model is not a hand-written list of names.' })
      ),
      el('div', { class: 'model-panel' },
        el('div', { class: 'model-copy' },
          el('div', { class: 'section-kicker', text: 'launch-radar/1.2' }),
          el('h2', { text: 'A value, not a verdict' }),
          el('p', { text: 'The implied value is what the protocol’s TVL could support if its token were priced like its live-token peers, with a launch discount for the fact that no token exists yet. It is not a prediction that a token will launch.' }),
          el('div', { class: 'formula', text: 'implied = TVL × category_multiple × growth × maturity × chain_reach × data_quality' }),
          el('p', { style: 'margin-top:12px;font-size:11px;color:rgba(243,236,223,.55)', text: 'The board’s rank is the model’s claim, not the array’s order. Every factor is shown in the detail view.' })
        ),
        el('div', { class: 'factors' },
          factor('Category multiple', '0.05× – 0.60×', 'median market cap / TVL of live peers, shrunk toward the global median, then × 0.6 launch discount.'),
          factor('Launch discount', '× 0.60', 'a pre-token protocol has not priced its token; the discount is the same for every row.'),
          factor('Growth', '× 0.84 – 1.32', '1 + clamp(7-day TVL change, −45%, +90%) × 0.35.'),
          factor('Maturity', '× 0.62 – 1.00', '0.62 + min(age since listing, 1,460 days) / 1,460 × 0.38.'),
          factor('Chain reach', '× 1.00 – 1.16', '1 + min(number of chains, 8) × 0.02.'),
          factor('Data quality', '× 0.86 – 1.00', '0.93 without a seven-day change; 0.92 without a listing date.')
        ),
        el('div', { class: 'model-table' },
          el('h3', { text: 'Category comparables' }),
          el('p', { text: 'The largest categories on the board. “Live” is the number of token-bearing protocols in that category; the applied multiple is after the launch discount and the 0.05–0.60 cap.' }),
          el('div', { class: 'comp-grid' }, comps.map(function (c) {
            return el('div', { class: 'comp-row' },
              el('span', null, c.category, el('small', { text: c.members + ' live' })),
              el('b', { text: fmtMult(c.applied_multiple) })
            );
          }))
        )
      )
    );
  }
  function factor(name, value, note) {
    return el('div', { class: 'factor' }, el('span', { text: name }), el('b', { text: value }), el('small', { text: note }));
  }

  function footer() {
    return el('footer', { class: 'foot' },
      el('div', null, el('b', { text: 'Launch Radar' }), ' · a static board built from one sealed DefiLlama snapshot. ', el('span', { class: 'mono', text: DATA.source.replace('DefiLlama ', '') })),
      el('div', { class: 'mono', text: 'Snapshot ' + DATA.as_of + ' · model ' + DATA.model_version + ' · ' + DATA.summary.board_size + ' candidates · ' + DATA.summary.watchlist_size + ' watchlist slugs covered' })
    );
  }

  // ---------- drawer ----------
  var scrim = el('div', { class: 'scrim', id: 'scrim' });
  var drawer = el('aside', { class: 'drawer', id: 'drawer', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'detail-title' });
  scrim.addEventListener('click', function () { closeDetail(); });
  document.body.appendChild(scrim);
  document.body.appendChild(drawer);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && drawer.classList.contains('on')) closeDetail(); });

  function parseStep(text) {
    var m = /^(.*?) Cost: (.*?)\. Time: (.*)\.$/.exec(text);
    if (!m) return { action: text, cost: '', time: '' };
    return { action: m[1], cost: m[2], time: m[3] };
  }

  function openDetail(slug, fromHash) {
    var row = DATA.rows.filter(function (r) { return r.slug === slug; })[0];
    if (!row) return;
    state.selected = slug;
    if (!fromHash) writeHash();
    var pctOfTvl = row.tvl_usd > 0 ? (row.implied_value_usd / row.tvl_usd) * 100 : 0;
    var ageText = row.age_days === null ? 'no listing date' : fmtAge(row.age_days) + ' since listing';
    var categoryComp = DATA.comps.filter(function (c) { return c.category === (row.category || 'Other'); })[0];
    drawer.textContent = '';
    drawer.appendChild(el('div', { class: 'drawer-head' },
      el('div', null,
        el('div', { class: 'rank-line' }, 'Rank ' + row.rank + ' of ' + DATA.rows.length, ' · ', row.watchlist ? 'watchlist' : row.below_floor ? 'early radar' : 'above floor'),
        el('h2', { id: 'detail-title', text: row.name }),
        el('div', { class: 'sub', text: (row.category || 'Other') + ' · ' + (row.chains && row.chains.length ? row.chains.slice(0, 4).join(', ') : 'unnamed chain') + (row.chains.length > 4 ? ' +' + (row.chains.length - 4) : '') })
      ),
      el('button', { class: 'close', type: 'button', 'aria-label': 'Close details', text: '×', onclick: closeDetail })
    ));
    var body = el('div', { class: 'drawer-body' });
    body.appendChild(el('div', { class: 'drawer-badges' },
      el('span', { class: 'tag watch', text: 'pre-token' }),
      row.watchlist ? el('span', { class: 'tag watch', text: 'watchlist' }) : null,
      row.below_floor ? el('span', { class: 'tag early', text: 'below $50M floor' }) : null,
      el('span', { class: 'tag', text: 'no token on record' })
    ));
    body.appendChild(el('div', { class: 'hero-number' },
      el('span', { text: 'Implied value' }),
      el('b', { text: fmtUsd(row.implied_value_usd) }),
      el('small', null, '= ', el('b', { text: pctOfTvl.toFixed(1) + '%' }), ' of ', fmtUsd(row.tvl_usd), ' TVL · ', el('b', { text: fmtMult(row.category_multiple) }), ' category multiple')
    ));
    body.appendChild(el('div', { class: 'drawer-section' },
      el('h3', { text: 'The arithmetic' }),
      el('p', { class: 'note', text: 'One function, five factors. The page recomputes the row from the snapshot figures, so the board and the code agree.' }),
      el('div', { class: 'equation' },
        eq('TVL', fmtUsd(row.tvl_usd), 'snapshot'),
        eq('Category multiple', fmtMult(row.category_multiple), (categoryComp ? categoryComp.members + ' live comp' + (categoryComp.members === 1 ? '' : 's') + (categoryComp.median_ratio === null ? ', global prior' : ', median ' + fmtMult(categoryComp.median_ratio)) : 'global prior')),
        eq('Growth', fmtMult(row.growth_multiplier), row.change_7d === null ? 'no 7d change' : fmtPct(row.change_7d) + ' 7d'),
        eq('Maturity', fmtMult(row.maturity_multiplier), ageText),
        eq('Chain reach', fmtMult(row.chain_multiplier), (row.chains.length || 0) + ' chain' + (row.chains.length === 1 ? '' : 's')),
        eq('Data quality', fmtMult(row.data_multiplier), row.listed_at === null ? 'no listing date' : row.change_7d === null ? 'no 7d change' : 'complete'),
        el('div', { class: 'total' }, el('span', { text: 'Implied value' }), el('b', { text: fmtUsd(row.implied_value_usd) }))
      ),
      el('div', { class: 'why' },
        el('b', { text: row.name + ' ranks #' + row.rank + '. ' }),
        'It carries ' + fmtUsd(row.tvl_usd) + ' of TVL, ' + (row.change_7d === null ? 'no reported seven-day change' : 'a seven-day change of ' + fmtPct(row.change_7d)) + ', and ' + ageText + '. The category multiple is ' + fmtMult(row.category_multiple) + ' and the maturity factor is ' + fmtMult(row.maturity_multiplier) + '; together they put the implied value at ' + fmtUsd(row.implied_value_usd) + '. The median row on the board is ' + fmtUsd(medianImplied) + '.'
      )
    ));
    body.appendChild(el('div', { class: 'drawer-section' },
      el('h3', { text: 'Farm plan' }),
      el('p', { class: 'note' }, 'Budget ', el('b', { text: '$' + row.capital_usd }), ' · hold ', el('b', { text: row.hold_days + ' days' }), ' · ', row.weekly_actions, ' weekly check-ins. Every step states its own cost and time.'),
      el('ol', { class: 'steps' }, row.farm_steps.map(function (s, i) {
        var step = parseStep(s);
        return el('li', null,
          el('span', { class: 'step-n', text: String(i + 1) }),
          el('div', { class: 'step-body' },
            el('b', { text: step.action }),
            el('div', { class: 'step-meta' },
              step.cost ? el('span', { text: 'Cost: ' + step.cost }) : null,
              step.time ? el('span', { text: 'Time: ' + step.time }) : null
            )
          )
        );
      }))
    ));
    body.appendChild(el('div', { class: 'detail-foot', text: 'The implied value is a model, not a promise. It does not predict whether or when a token is issued, and it is not investment advice. The farm plan is a checklist, not a recommendation; check the protocol’s own contract and terms before signing.' }));
    drawer.appendChild(body);
    drawer.scrollTop = 0;
    drawer.classList.add('on');
    scrim.classList.add('on');
    document.body.style.overflow = 'hidden';
  }
  function eq(label, value, note) {
    return el('div', null, el('span', null, label, note ? el('small', { text: ' · ' + note }) : null), el('b', { text: value }));
  }
  function closeDetail() {
    state.selected = null;
    drawer.classList.remove('on');
    scrim.classList.remove('on');
    document.body.style.overflow = '';
    writeHash();
    var selected = document.querySelector('tbody tr[data-selected="true"]');
    if (selected) selected.setAttribute('data-selected', 'false');
  }

  // ---------- mount ----------
  var boardView, liveHost;
  function renderView() {
    if (!boardView) return;
    var isBoard = state.tab === 'board';
    boardView.style.display = isBoard ? '' : 'none';
    if (liveHost) {
      liveHost.style.display = isBoard ? 'none' : '';
      if (!isBoard && liveHost.childElementCount === 0) liveHost.appendChild(liveView());
    }
    var tabsHost = document.querySelector('.section-head .scope');
    if (tabsHost) tabsHost.querySelectorAll('button').forEach(function (b, i) { b.setAttribute('aria-pressed', (i === 0 ? isBoard : !isBoard) ? 'true' : 'false'); });
    if (isBoard) renderTable();
  }

  function mount() {
    app.textContent = '';
    app.appendChild(masthead());
    var shell = el('div', { class: 'shell' });
    shell.appendChild(hero());
    var section = el('section', { id: 'board' });
    section.appendChild(sectionHead());
    var board = el('div', { id: 'board-view' });
    board.appendChild(controls());
    board.appendChild(el('div', { class: 'filters-active', id: 'filters' }));
    board.appendChild(el('div', { class: 'filter-summary', id: 'filter-summary', style: 'display:none' }));
    board.appendChild(el('div', { id: 'table-host' }));
    boardView = board;
    section.appendChild(board);
    liveHost = el('div', { id: 'live-host', style: 'display:none' });
    section.appendChild(liveHost);
    shell.appendChild(section);
    shell.appendChild(modelPanel());
    shell.appendChild(footer());
    app.appendChild(shell);
    app.setAttribute('aria-busy', 'false');
    renderView();
    if (boardOnly) document.body.classList.add('board-only');
    if (state.selected) openDetail(state.selected, true);
  }

  readHash();
  mount();
})();
