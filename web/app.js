/* 微信媒体库检索与空间分析工具 —— 前端逻辑 */
(function () {
  'use strict';

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.prototype.slice.call((r || document).querySelectorAll(s));

  const STAR_SVG = '<svg viewBox="0 0 24 24" fill="currentColor" stroke="none"><path d="M12 3.6l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.8l5.9-.8z"/></svg>';
  const PLAY_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5l11 6.5-11 6.5z"/></svg>';
  const IMG_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M4 17l5-4.5 4 3 3-2.5 4 4"/></svg>';
  const CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.2 4.2L19 7"/></svg>';
  const FOLDER_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2z"/></svg>';
  const WECHAT_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M8.5 11h3M10 9.5v3M15 10.5h.01M17 13h.01"/></svg>';

  const EXT_COLORS = {
    pdf: '#ff6b6b', doc: '#5b9dff', docx: '#5b9dff', wps: '#5b9dff',
    xls: '#35d07f', xlsx: '#35d07f', csv: '#35d07f', et: '#35d07f',
    ppt: '#ff9f43', pptx: '#ff9f43', dps: '#ff9f43',
    zip: '#c084fc', rar: '#c084fc', '7z': '#c084fc', tar: '#c084fc', gz: '#c084fc',
    txt: '#9aa4b2', md: '#9aa4b2', json: '#9aa4b2',
    mp3: '#f472b6', wav: '#f472b6', m4a: '#f472b6', amr: '#f472b6', aac: '#f472b6', flac: '#f472b6', ogg: '#f472b6', wma: '#f472b6',
    psd: '#38bdf8', ai: '#38bdf8', xmind: '#facc15', epub: '#a3e635', apk: '#4ade80',
  };
  function extColor(x) { return EXT_COLORS[(x || '').toLowerCase()] || '#9aa4b2'; }

  const TAB_NAMES = { video: '视频', photo: '照片', file: '文件', cover: '残留封面', fav: '我的收藏' };

  const state = {
    data: null,
    items: [],
    list: [],
    tab: 'all',
    month: null,
    year: null,
    q: '',
    sort: 'new',
    cols: 4,
    favs: new Set(),
    viewerIndex: -1,
    pathCache: new Map(),
    sections: [],
    version: -1,
    select: false,
    sel: new Set(),
    byId: null,
    openYears: new Set(),
    tlInit: false,
    configured: false,
    root: '',
    scope: null,
    browseData: null,
  };

  // 选目录 / 扫描进度状态
  const setup = {
    open: false,
    mode: 'choose', // choose | scan
    canCancel: false,
    target: '',
    scope: null,
  };
  let setupPollTimer = null;

  try {
    const raw = JSON.parse(localStorage.getItem('wxmedia.favs') || '[]');
    raw.forEach((x) => state.favs.add(x));
  } catch (e) {}
  try {
    const c = parseInt(localStorage.getItem('wxmedia.cols') || '4', 10);
    if (c >= 2 && c <= 6) state.cols = c;
  } catch (e) {}

  /* ------------------------------ 格式化 ------------------------------ */
  const pad = (n) => (n < 10 ? '0' + n : '' + n);

  function fmtBytes(n) {
    if (!n) return '0 B';
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0;
    let v = n;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return (v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)) + ' ' + u[i];
  }

  function fmtDur(sec) {
    if (!sec) return '';
    sec = Math.round(sec);
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return h ? h + ':' + pad(m) + ':' + pad(s) : m + ':' + pad(s);
  }

  function fmtDate(ts) {
    const d = new Date(ts * 1000);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function fmtDateTime(ts) {
    const d = new Date(ts * 1000);
    return fmtDate(ts) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function fmtMonth(m) {
    if (!m || m.length < 7) return m || '未知时间';
    return m.slice(0, 4) + ' 年 ' + parseInt(m.slice(5, 7), 10) + ' 月';
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /* ------------------------------ 提示 ------------------------------ */
  function toast(msg, kind) {
    const el = document.createElement('div');
    el.className = 'toast' + (kind ? ' ' + kind : '');
    el.textContent = msg;
    $('#toasts').appendChild(el);
    setTimeout(() => {
      el.style.transition = 'opacity .3s, transform .3s';
      el.style.opacity = '0';
      el.style.transform = 'translateY(6px)';
      setTimeout(() => el.remove(), 320);
    }, 2400);
  }

  /* ------------------------------ 数据 ------------------------------ */
  function applyData(data, first, opts) {
    opts = opts || {};
    const prevTotal = state.items.length;
    const prevRoot = state.root;
    state.data = data;
    state.items = data.items || [];
    state.byId = null;
    state.version = data.version;
    state.configured = !!data.configured;
    state.root = data.root || '';
    state.scope = data.scope || null;
    if (!first && prevRoot && state.root && prevRoot !== state.root) prefetchStorage();
    paintStats();
    paintDirBox();
    buildTimeline();
    if (first) {
      state.tab = 'all';
      setTabUI();
      renderFeed();
      hideSplash();
    } else {
      renderFeed();
      if (!opts.quiet) {
        if (prevTotal && state.items.length > prevTotal) {
          toast('已更新：新增 ' + (state.items.length - prevTotal) + ' 项', 'ok');
        } else {
          toast('索引已刷新');
        }
      }
    }
  }

  async function loadData(first, opts) {
    const res = await fetch('/api/data', { cache: 'no-store' });
    const data = await res.json();
    applyData(data, first, opts);
    return data;
  }

  function hideSplash() {
    const splash = $('#splash');
    if (!splash) return;
    splash.classList.add('hide');
    setTimeout(() => splash.remove(), 600);
  }

  function paintDirBox() {
    const p = $('#dirPath');
    const s = $('#dirScope');
    if (!p) return;
    p.textContent = state.root || '未选择目录';
    p.title = state.root || '';
    s.textContent = state.scope && state.scope.label ? state.scope.label : '';
  }

  function paintStats() {
    const d = state.data;
    if (!d) return;
    const c = d.counts || {};
    const video = c.video || 0;
    const photo = c.photo || 0;
    const file = c.file || 0;
    $('#stTotal').textContent = (video + photo).toLocaleString('zh-CN');
    $('#stSize').textContent = fmtBytes(d.size);
    $('#stVideo').textContent = video.toLocaleString('zh-CN');
    $('#stPhoto').textContent = photo.toLocaleString('zh-CN');
    $('#nAll').textContent = (video + photo).toLocaleString('zh-CN');
    $('#nVideo').textContent = video.toLocaleString('zh-CN');
    $('#nPhoto').textContent = photo.toLocaleString('zh-CN');
    $('#nFile').textContent = file.toLocaleString('zh-CN');
    $('#nCover').textContent = (c.cover || 0).toLocaleString('zh-CN');
    $('#nFav').textContent = state.favs.size;
  }

  /* ------------------------------ 时间轴 ------------------------------ */
  function timelineMonths() {
    const d = state.data;
    if (!d) return [];
    const tab = state.tab;
    if (tab === 'all' || tab === 'cover') {
      return (d.months || []).map((m) => ({
        m: m.m,
        n: tab === 'cover' ? (m.cover || 0) : ((m.video || 0) + (m.photo || 0)),
      })).filter((m) => m.n > 0);
    }
    const map = new Map();
    state.items.forEach((it) => {
      let ok = false;
      if (tab === 'video') ok = it.t === 'video';
      else if (tab === 'photo') ok = it.t === 'photo';
      else if (tab === 'file') ok = it.t === 'file';
      else if (tab === 'fav') ok = state.favs.has(it.i);
      if (!ok) return;
      const k = it.m || '未知';
      map.set(k, (map.get(k) || 0) + 1);
    });
    return Array.from(map.entries())
      .map(([m, n]) => ({ m: m, n: n }))
      .sort((a, b) => b.m.localeCompare(a.m));
  }

  function buildTimeline() {
    const wrap = $('#timeline');
    wrap.innerHTML = '';
    const months = timelineMonths();
    const have = new Set(months.map((m) => m.m));
    if (state.month && !have.has(state.month)) state.month = null;
    const years = {};
    months.forEach((m) => {
      const y = (m.m || '').slice(0, 4) || '未知';
      (years[y] = years[y] || []).push(m);
    });
    const keys = Object.keys(years).sort().reverse();
    if (state.year && !years[state.year]) state.year = null;
    if (!state.tlInit && keys.length) {
      state.openYears.add(keys[0]);
      state.tlInit = true;
    }
    if (state.month) state.openYears.add(state.month.slice(0, 4));
    if (state.year) state.openYears.add(state.year);
    keys.forEach((y) => {
      const open = state.openYears.has(y);
      const total = years[y].reduce((a, b) => a + b.n, 0);
      const row = document.createElement('button');
      row.className = 'year-row' + (open ? ' open' : '');
      row.innerHTML = '<span class="chev">▶</span><span class="yv">' + y + ' 年</span><span class="yc">' +
        total.toLocaleString('zh-CN') + '</span>';
      const box = document.createElement('div');
      box.className = 'months' + (open ? ' open' : '');
      years[y].forEach((m) => {
        const b = document.createElement('button');
        b.className = 'month-row';
        b.dataset.month = m.m;
        b.innerHTML = '<span class="mname">' + parseInt((m.m || '').slice(5, 7), 10) + ' 月</span>' +
          '<span class="mn">' + m.n.toLocaleString('zh-CN') + '</span>';
        if (state.month === m.m) b.classList.add('active');
        box.appendChild(b);
      });
      row.addEventListener('click', () => {
        const willOpen = !state.openYears.has(y);
        if (willOpen) state.openYears.add(y);
        else state.openYears.delete(y);
        row.classList.toggle('open', willOpen);
        box.classList.toggle('open', willOpen);
      });
      wrap.appendChild(row);
      wrap.appendChild(box);
    });
  }

  /* ------------------------------ 过滤 ------------------------------ */
  function computeList() {
    let list = state.items;
    if (state.tab === 'video') list = list.filter((i) => i.t === 'video');
    else if (state.tab === 'photo') list = list.filter((i) => i.t === 'photo');
    else if (state.tab === 'file') list = list.filter((i) => i.t === 'file');
    else if (state.tab === 'cover') list = list.filter((i) => i.t === 'cover');
    else if (state.tab === 'fav') list = list.filter((i) => state.favs.has(i.i));
    else list = list.filter((i) => i.t !== 'cover' && i.t !== 'file');

    if (state.month) list = list.filter((i) => i.m === state.month);
    else if (state.year) list = list.filter((i) => (i.m || '').indexOf(state.year) === 0);

    const q = state.q.trim().toLowerCase();
    if (q) {
      list = list.filter((i) => {
        if ((i.n || '').toLowerCase().indexOf(q) >= 0) return true;
        if ((i.x || '').toLowerCase().indexOf(q) >= 0) return true;
        if (i.t === 'file' && (i.r || '').toLowerCase().indexOf(q) >= 0) return true;
        if ((i.m || '').indexOf(q) >= 0) return true;
        if (fmtDate(i.ts).indexOf(q) >= 0) return true;
        if (fmtDateTime(i.ts).indexOf(q) >= 0) return true;
        if (fmtMonth(i.m).indexOf(q) >= 0) return true;
        return false;
      });
    }

    list = list.slice();
    switch (state.sort) {
      case 'old': list.sort((a, b) => (a.m || '').localeCompare(b.m || '') || a.ts - b.ts); break;
      case 'big': list.sort((a, b) => b.s - a.s); break;
      case 'small': list.sort((a, b) => a.s - b.s); break;
      case 'long': list.sort((a, b) => (b.d || 0) - (a.d || 0)); break;
      default: list.sort((a, b) => (b.m || '').localeCompare(a.m || '') || b.ts - a.ts);
    }
    return list;
  }

  /* ------------------------------ 渲染 ------------------------------ */
  function renderFeed() {
    const list = computeList();
    state.list = list;
    paintResultbar(list);

    if (state.select) {
      const ids = new Set(list.map((i) => i.i));
      Array.from(state.sel).forEach((id) => { if (!ids.has(id)) state.sel.delete(id); });
      refreshSelBar();
    }

    const feed = $('#feed');
    feed.innerHTML = '';
    state.sections = [];

    if (!list.length) {
      feed.innerHTML = '<div class="empty">' + IMG_SVG + '<b>没有匹配的媒体</b><span>换个筛选条件或清空搜索试试</span></div>';
      return;
    }

    const grouped = state.sort === 'new' || state.sort === 'old';
    let groups;
    if (grouped) {
      const map = new Map();
      list.forEach((it) => {
        const key = it.m || '未知';
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(it);
      });
      groups = Array.from(map.entries()).map(([k, v]) => ({ name: fmtMonth(k), items: v }));
    } else {
      const label = state.sort === 'big' ? '按大小排序 · 从大到小'
        : state.sort === 'small' ? '按大小排序 · 从小到大' : '按时长排序 · 从长到短';
      groups = [{ name: label, items: list }];
    }

    const built = [];
    groups.forEach((g) => {
      const s = makeSection(g);
      feed.appendChild(s.el);
      built.push(s);
    });

    built.slice(0, 3).forEach((s) => s.fill());
    layoutAll();
    setTimeout(function () {
      // 容器宽度在首帧后才稳定，兜底再排一次版
      layoutAll();
    }, 60);
  }

  function makeSection(group) {
    const sec = document.createElement('section');
    sec.className = 'month-sec';
    const head = document.createElement('div');
    head.className = 'month-head';
    head.innerHTML = '<h2>' + escapeHtml(group.name) + '</h2><span class="mh-sub">' +
      group.items.length.toLocaleString('zh-CN') + ' 项</span>';
    const grid = document.createElement('div');
    grid.className = 'grid';
    sec.appendChild(head);
    sec.appendChild(grid);

    const info = { el: sec, grid: grid, cards: [], items: group.items, pointer: 0, cols: state.cols };
    state.sections.push(info);

    const sentinel = document.createElement('div');
    sentinel.style.cssText = 'height:1px;width:100%;';
    sec.appendChild(sentinel);

    let running = false;
    function fill() {
      if (running) return;
      running = true;
      const end = Math.min(info.items.length, info.pointer + 60);
      const frag = document.createDocumentFragment();
      for (; info.pointer < end; info.pointer++) {
        const it = info.items[info.pointer];
        const card = makeCard(it);
        info.cards.push({ el: card, ar: cardAr(it) });
        frag.appendChild(card);
      }
      grid.appendChild(frag);
      layout(info);
      running = false;
      if (info.pointer >= info.items.length) {
        io.disconnect();
        sentinel.remove();
      }
    }

    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) fill();
    }, { root: null, rootMargin: '1200px 0px' });
    io.observe(sentinel);

    return { el: sec, info: info, fill: fill };
  }

  function cardAr(it) {
    if (it.t === 'file') return 1.38;
    const w = it.w || 0;
    const h = it.h || 0;
    if (w > 0 && h > 0) return w / h;
    return 0.75;
  }

  function makeFileCard(it) {
    const el = document.createElement('figure');
    el.className = 'card filecard';
    el.dataset.id = it.i;
    el.style.setProperty('--ec', extColor(it.x));
    const x = (it.x || '').toUpperCase() || 'FILE';
    const fav = state.favs.has(it.i);
    el.innerHTML =
      '<div class="ftile">' +
        '<div class="ftile-top"><span class="fext">' + escapeHtml(x) + '</span>' +
        '<span class="fdate">' + fmtDate(it.ts) + '</span></div>' +
        '<div class="fname">' + escapeHtml(it.n || '') + '</div>' +
        '<div class="fsub">' + fmtBytes(it.s) + ' · ' + fmtMonth(it.m) + '</div>' +
      '</div>' +
      '<span class="pick">' + CHECK_SVG + '</span>' +
      '<button class="fav-btn' + (fav ? ' on' : '') + '" title="收藏">' + STAR_SVG + '</button>';
    if (state.select && state.sel.has(it.i)) el.classList.add('picked');
    return el;
  }

  function makeCard(it) {
    if (it.t === 'file') return makeFileCard(it);
    const el = document.createElement('figure');
    el.className = 'card';
    el.dataset.id = it.i;
    const tw = it.t === 'cover' ? 360 : 560;
    let badge = '';
    if (it.t === 'video') {
      badge = '<span class="badge tl">' + PLAY_SVG + (it.d ? fmtDur(it.d) : '视频') + '</span>';
    } else if (it.t === 'cover') {
      badge = '<span class="badge tl cover">封面</span>';
    }
    const fav = state.favs.has(it.i);
    const media = it.np
      ? '<div class="vph"><span class="vph-icon">' + PLAY_SVG + '</span></div>'
      : '<div class="ph">' + IMG_SVG + '</div>' +
        '<img decoding="async" alt="" src="/api/thumb?id=' + it.i + '&w=' + tw + '">';
    el.innerHTML = media +
      '<div class="shade"></div>' + badge +
      '<span class="badge bl">' + fmtDate(it.ts) + '</span>' +
      '<span class="pick">' + CHECK_SVG + '</span>' +
      '<button class="fav-btn' + (fav ? ' on' : '') + '" title="收藏">' + STAR_SVG + '</button>';
    if (state.select && state.sel.has(it.i)) el.classList.add('picked');
    const img = el.querySelector('img');
    if (img) {
      const done = () => {
        img.classList.add('loaded');
        const ph = el.querySelector('.ph');
        if (ph) ph.remove();
      };
      img.addEventListener('load', done);
      img.addEventListener('error', () => {
        img.style.display = 'none';
      });
      if (img.complete && img.naturalWidth) done();
    }
    return el;
  }

  function layout(info) {
    const grid = info.grid;
    const width = grid.clientWidth;
    if (!width) return;
    const gap = 12;
    let cols = info.cols;
    const minW = 168;
    const maxCols = Math.max(1, Math.floor((width + gap) / (minW + gap)));
    if (cols > maxCols) cols = maxCols;
    const cw = (width - gap * (cols - 1)) / cols;
    const heights = new Array(cols).fill(0);
    for (let i = 0; i < info.cards.length; i++) {
      const c = info.cards[i];
      let ci = 0;
      for (let k = 1; k < cols; k++) if (heights[k] < heights[ci] - 0.5) ci = k;
      const h = Math.round(cw / c.ar);
      c.el.style.width = cw.toFixed(2) + 'px';
      c.el.style.height = h + 'px';
      c.el.style.transform = 'translate(' + Math.round(ci * (cw + gap)) + 'px,' + heights[ci] + 'px)';
      heights[ci] += h + gap;
    }
    grid.style.height = Math.max(0, Math.max.apply(null, heights) - gap) + 'px';
  }

  function layoutAll() {
    state.sections.forEach(layout);
  }

  function paintResultbar(list) {
    const bar = $('#resultbar');
    const bits = [];
    bits.push('<span>共 <span class="count">' + list.length.toLocaleString('zh-CN') + '</span> 项</span>');
    if (TAB_NAMES[state.tab]) bits.push('<span class="chip">' + TAB_NAMES[state.tab] + '<button data-clear="tab">×</button></span>');
    if (state.month) bits.push('<span class="chip">' + fmtMonth(state.month) + '<button data-clear="month">×</button></span>');
    else if (state.year) bits.push('<span class="chip">' + state.year + ' 年<button data-clear="year">×</button></span>');
    if (state.q) bits.push('<span class="chip">“' + escapeHtml(state.q) + '”<button data-clear="q">×</button></span>');
    bar.innerHTML = bits.join('');
    bar.querySelectorAll('[data-clear]').forEach((b) => {
      b.addEventListener('click', () => {
        const k = b.dataset.clear;
        if (k === 'tab') { state.tab = 'all'; setTabUI(); }
        if (k === 'month') { state.month = null; buildTimeline(); }
        if (k === 'year') { state.year = null; buildTimeline(); }
        if (k === 'q') { state.q = ''; $('#search').value = ''; }
        renderFeed();
      });
    });
  }

  function setTabUI() {
    $$('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.tab === state.tab));
    paintStats();
  }

  /* ------------------------------ 多选 / 删除 ------------------------------ */
  function itemById(id) {
    if (!state.byId) state.byId = new Map(state.items.map((i) => [i.i, i]));
    return state.byId.get(id);
  }

  function selStats() {
    let size = 0;
    state.sel.forEach((id) => {
      const it = itemById(id);
      if (it) size += it.s || 0;
    });
    return { n: state.sel.size, size: size };
  }

  function refreshSelBar() {
    const bar = $('#selbar');
    bar.hidden = !state.select;
    const st = selStats();
    $('#selCount').textContent = st.n.toLocaleString('zh-CN');
    $('#selSize').textContent = fmtBytes(st.size);
    $('#selDelete').disabled = st.n === 0;
    $('#selbar').classList.toggle('empty', st.n === 0);
  }

  function setSelectMode(on) {
    state.select = !!on;
    if (!state.select) state.sel.clear();
    document.body.classList.toggle('selmode', state.select);
    $('#btnSelect').classList.toggle('on', state.select);
    $$('.card').forEach((c) => c.classList.toggle('picked', state.select && state.sel.has(c.dataset.id)));
    refreshSelBar();
  }

  function togglePick(id) {
    if (state.sel.has(id)) state.sel.delete(id);
    else state.sel.add(id);
    $$('.card[data-id="' + id + '"]').forEach((c) => c.classList.toggle('picked', state.sel.has(id)));
    refreshSelBar();
  }

  function selectAllCurrent() {
    state.list.forEach((it) => state.sel.add(it.i));
    $$('.card').forEach((c) => {
      if (state.sel.has(c.dataset.id)) c.classList.add('picked');
    });
    refreshSelBar();
    toast('已选中当前 ' + state.sel.size.toLocaleString('zh-CN') + ' 项');
  }

  async function deleteSelected() {
    const ids = Array.from(state.sel);
    if (!ids.length) return;
    const st = selStats();
    const ok = confirm(
      '确定要删除选中的 ' + ids.length + ' 项媒体吗？\n\n' +
      '合计约 ' + fmtBytes(st.size) + '\n\n' +
      '文件不会直接永久删除，会被移动到程序目录下的 .trash 文件夹，\n' +
      '需要时可以进去手动还原。'
    );
    if (!ok) return;
    const btn = $('#selDelete');
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = '删除中…';
    try {
      const res = await fetch('/api/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: ids }),
      });
      const j = await res.json();
      if (!j.ok) throw new Error(j.error || '删除失败');
      toast('已删除 ' + j.items + ' 项（' + j.moved + ' 个文件已移入 .trash）', 'ok');
      setSelectMode(false);
      setTimeout(() => loadData(false), 900);
    } catch (e) {
      toast('删除失败：' + (e.message || e), 'bad');
    } finally {
      btn.disabled = false;
      btn.textContent = label;
    }
  }

  /* ------------------------------ 交互 ------------------------------ */
  function toggleFav(id) {
    if (state.favs.has(id)) state.favs.delete(id);
    else state.favs.add(id);
    localStorage.setItem('wxmedia.favs', JSON.stringify(Array.from(state.favs)));
    $$('.card[data-id="' + id + '"] .fav-btn').forEach((b) => b.classList.toggle('on', state.favs.has(id)));
    const vf = $('#vFav');
    if (state.viewerIndex >= 0 && state.list[state.viewerIndex] && state.list[state.viewerIndex].i === id) {
      vf.classList.toggle('on', state.favs.has(id));
    }
    $('#nFav').textContent = state.favs.size;
    if (state.tab === 'fav') {
      buildTimeline();
      renderFeed();
    }
  }

  /* ------------------------------ 灯箱 ------------------------------ */
  const viewer = $('#viewer');
  const vImg = $('#vImg');
  const vVideo = $('#vVideo');
  const vFallback = $('#vFallback');
  const vFile = $('#vFile');

  function openViewer(id) {
    const idx = state.list.findIndex((i) => i.i === id);
    if (idx < 0) return;
    state.viewerIndex = idx;
    viewer.classList.add('open');
    showItem(idx);
    $('#vClose').focus();
  }

  function closeViewer() {
    viewer.classList.remove('open');
    vVideo.pause();
    vVideo.removeAttribute('src');
    vVideo.load();
    vImg.removeAttribute('src');
    vFile.hidden = true;
    state.viewerIndex = -1;
  }

  function showItem(idx) {
    const it = state.list[idx];
    if (!it) return;
    state.viewerIndex = idx;
    viewer.classList.remove('ready');
    vImg.hidden = true;
    vVideo.hidden = true;
    vFile.hidden = true;
    vFallback.style.display = 'none';
    vVideo.pause();
    vVideo.removeAttribute('src');
    vVideo.load();

    const isFile = it.t === 'file';
    const typeName = it.t === 'video' ? '视频' : it.t === 'cover' ? '封面' : isFile ? '文件' : '照片';
    $('#vTitle').textContent = typeName + ' · ' + (isFile ? (it.x || '').toUpperCase() : fmtDate(it.ts));
    $('#vSub').textContent = it.m ? fmtMonth(it.m) : '';
    $('#vPlayer').hidden = isFile;

    const meta = [];
    meta.push('<span><i>时间</i><b>' + fmtDateTime(it.ts) + '</b></span>');
    if (it.w && it.h) meta.push('<span><i>尺寸</i><b>' + it.w + '×' + it.h + '</b></span>');
    if (isFile) meta.push('<span><i>类型</i><b>' + escapeHtml((it.x || '未知').toUpperCase()) + '</b></span>');
    meta.push('<span><i>大小</i><b>' + fmtBytes(it.s) + '</b></span>');
    if (it.t === 'video' && it.d) meta.push('<span><i>时长</i><b>' + fmtDur(it.d) + '</b></span>');
    if (it.t === 'cover') meta.push('<span><i>说明</i><b>仅保留封面（原视频已不在本地）</b></span>');
    if (isFile) {
      const dir = (it.r || '').split('/').slice(0, -1).join(' / ');
      meta.push('<span><i>位置</i><b>' + escapeHtml(dir || '根目录') + '</b></span>');
    }
    $('#vMeta').innerHTML = meta.join('');
    $('#vCounter').textContent = (idx + 1).toLocaleString('zh-CN') + ' / ' + state.list.length.toLocaleString('zh-CN');
    $('#vPrev').disabled = idx <= 0;
    $('#vNext').disabled = idx >= state.list.length - 1;
    $('#vFav').classList.toggle('on', state.favs.has(it.i));

    const pathEl = $('#vPath');
    if (state.pathCache.has(it.i)) {
      pathEl.textContent = state.pathCache.get(it.i);
    } else {
      pathEl.textContent = '';
      fetch('/api/path?id=' + it.i).then((r) => r.json()).then((d) => {
        state.pathCache.set(it.i, d.path || '');
        if (state.list[state.viewerIndex] && state.list[state.viewerIndex].i === it.i) pathEl.textContent = d.path || '';
      }).catch(() => {});
    }

    if (isFile) {
      vFile.hidden = false;
      const fe = $('#vFext');
      fe.textContent = (it.x || 'FILE').toUpperCase();
      fe.style.setProperty('--ec', extColor(it.x));
      $('#vFname').textContent = it.n || '';
      viewer.classList.add('ready');
      return;
    }

    if (it.t === 'video') {
      vVideo.hidden = false;
      vVideo.poster = it.np ? '' : ('/api/thumb?id=' + it.i + '&w=900');
      vVideo.src = '/api/media?id=' + it.i;
      vVideo.onloadeddata = () => viewer.classList.add('ready');
      vVideo.onerror = () => {
        vVideo.hidden = true;
        vFallback.style.display = 'flex';
        viewer.classList.add('ready');
      };
      const p = vVideo.play();
      if (p && p.catch) p.catch(() => {});
    } else {
      vImg.hidden = false;
      vImg.onload = () => viewer.classList.add('ready');
      vImg.onerror = () => {
        viewer.classList.add('ready');
        toast('这张图片读取失败');
      };
      vImg.src = '/api/raw?id=' + it.i;
      const next = state.list[idx + 1];
      if (next && next.t !== 'file') { const im = new Image(); im.src = '/api/thumb?id=' + next.i + '&w=560'; }
    }
  }

  function step(delta) {
    const idx = state.viewerIndex + delta;
    if (idx < 0 || idx >= state.list.length) return;
    showItem(idx);
    const card = $('.card[data-id="' + state.list[idx].i + '"]');
    if (card) card.scrollIntoView({ block: 'nearest' });
  }

  /* ------------------------------ 选择目录 / 目录浏览 ------------------------------ */
  function openSetup(mode) {
    setup.open = true;
    setup.mode = 'choose';
    setup.canCancel = mode === 'change';
    setup.target = '';
    setup.scope = null;
    $('#setup').hidden = false;
    $('#setupChoose').hidden = false;
    $('#setupScan').hidden = true;
    $('#setupClose').hidden = !setup.canCancel;
    $('#setupPath').value = '';
    loadSuggestions();
  }

  async function loadSuggestions() {
    const box = $('#setupCands');
    box.innerHTML = '<div class="cand-empty">正在查找本机的微信文件夹…</div>';
    try {
      const j = await fetch('/api/suggest', { cache: 'no-store' }).then((r) => r.json());
      const list = j.candidates || [];
      if (!list.length) {
        box.innerHTML = '<div class="cand-empty">没有自动找到微信文件夹。点下方「浏览文件夹…」手动选择微信的文件夹即可。</div>';
        return;
      }
      box.innerHTML = '';
      list.forEach((c) => {
        const el = document.createElement('button');
        el.className = 'cand';
        el.innerHTML =
          '<div class="cand-ico">' + (c.kind === 'root' ? FOLDER_SVG : WECHAT_SVG) + '</div>' +
          '<div class="cand-main"><b>' + escapeHtml(c.name) + '</b>' +
          '<span class="cand-note">' + escapeHtml((c.note || '') + ' · ' + c.path) + '</span></div>' +
          '<div class="cand-tags">' + (c.tags || []).map((t) => '<em>' + escapeHtml(t) + '</em>').join('') + '</div>';
        el.addEventListener('click', () => chooseRoot(c.path));
        box.appendChild(el);
      });
    } catch (e) {
      box.innerHTML = '<div class="cand-empty">自动查找失败，请手动选择文件夹。</div>';
    }
  }

  function stopSetupPoll() {
    if (setupPollTimer) { clearInterval(setupPollTimer); setupPollTimer = null; }
  }

  function enterSetupScan(path, scope) {
    setup.open = true;
    setup.mode = 'scan';
    setup.target = path || '';
    setup.scope = scope || null;
    $('#setup').hidden = false;
    $('#setupChoose').hidden = true;
    $('#setupScan').hidden = false;
    $('#setupClose').hidden = !setup.canCancel;
    $('#setupBack').hidden = !setup.canCancel;
    $('#setupTarget').textContent = path || '—';
    $('#setupScope').textContent = scope && scope.label ? scope.label : '';
    $('#setupMsg').textContent = '正在准备…';
    $('#setupBar').style.width = '0%';
    $('#setupBar').classList.add('indet');
    stopSetupPoll();
    setupPollTimer = setInterval(pollStatus, 350);
  }

  function paintSetupStatus(st) {
    const s = st.state || {};
    const bar = $('#setupBar');
    let pct = 0;
    if (s.phase === 'scanning') {
      if (s.total) {
        pct = Math.min(100, Math.round((s.done / s.total) * 100));
        $('#setupMsg').textContent = '正在分析媒体与文件 ' + Number(s.done).toLocaleString('zh-CN') + ' / ' +
          Number(s.total).toLocaleString('zh-CN') + '（' + pct + '%）';
        bar.classList.remove('indet');
        bar.style.width = Math.max(4, pct) + '%';
      } else {
        $('#setupMsg').textContent = '正在遍历文件夹，文件较多时请稍候…';
        bar.classList.add('indet');
        bar.style.width = '34%';
      }
    } else if (s.phase === 'ready') {
      $('#setupMsg').textContent = '整理完成';
      bar.classList.remove('indet');
      bar.style.width = '100%';
    } else if (s.phase === 'error') {
      $('#setupMsg').textContent = '扫描出错：' + (s.message || '未知错误');
    }
  }

  function finishSetup() {
    stopSetupPoll();
    setup.open = false;
    $('#setup').hidden = true;
    const splash = $('#splash');
    if (splash) {
      splash.classList.add('hide');
      setTimeout(() => splash.remove(), 500);
    }
    state.tab = 'all';
    state.month = null;
    state.year = null;
    state.q = '';
    state.sort = 'new';
    const se = $('#search');
    if (se) se.value = '';
    const so = $('#sort');
    if (so) so.value = 'new';
    state.openYears = new Set();
    state.tlInit = false;
    state.viewerIndex = -1;
    closeViewer();
    setSelectMode(false);
    setTabUI();
    buildTimeline();
    renderFeed();
    $('#feed').scrollTop = 0;
    toast('已载入 ' + state.items.length.toLocaleString('zh-CN') + ' 项', 'ok');
    prefetchStorage();
  }

  function leaveSetup() {
    stopSetupPoll();
    setup.open = false;
    setup.mode = 'choose';
    $('#setup').hidden = true;
    $('#fbrowse').hidden = true;
    if (setup.canCancel) {
      setTabUI();
      buildTimeline();
      renderFeed();
      toast('目录已在后台切换，检索完成后自动刷新');
    }
  }

  async function chooseRoot(path) {
    const p = String(path || '').trim().replace(/^"|"$/g, '').trim();
    if (!p) { toast('请先选择或输入文件夹路径', 'bad'); return; }
    $('#fbrowse').hidden = true;
    enterSetupScan(p, null);
    try {
      const res = await fetch('/api/root', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: p }),
      });
      const j = await res.json();
      if (!j.ok) throw new Error(j.error || '无法使用该目录');
      setup.target = j.root;
      setup.scope = j.scope || null;
      $('#setupTarget').textContent = j.root;
      $('#setupScope').textContent = j.scope && j.scope.label ? j.scope.label : '';
      pollStatus();
    } catch (e) {
      stopSetupPoll();
      toast('无法使用该目录：' + (e.message || e), 'bad');
      setup.mode = 'choose';
      $('#setupChoose').hidden = false;
      $('#setupScan').hidden = true;
    }
  }

  // ---------- 目录浏览弹窗 ----------
  async function openBrowse(startPath) {
    $('#fbrowse').hidden = false;
    await browseTo(startPath || '');
  }

  async function browseTo(p) {
    $('#fbList').innerHTML = '<div class="cand-empty">读取中…</div>';
    try {
      const j = await fetch('/api/browse?path=' + encodeURIComponent(p || ''), { cache: 'no-store' }).then((r) => r.json());
      if (!j.ok) {
        toast(j.error || '无法读取该目录', 'bad');
        if (!state.browseData) $('#fbrowse').hidden = true;
        return;
      }
      state.browseData = j;
      renderBrowse(j);
    } catch (e) {
      toast('读取目录失败', 'bad');
    }
  }

  function renderBrowse(j) {
    const crumbs = $('#fbCrumbs');
    let html = '';
    if (j.driveMode || !j.path) {
      html = '<span class="crumb cur">此电脑</span>';
    } else {
      html = '<button class="crumb" data-path="">此电脑</button>';
      (j.crumbs || []).forEach((c, i) => {
        const cur = i === (j.crumbs || []).length - 1;
        html += '<span class="sep">›</span><button class="crumb' + (cur ? ' cur' : '') + '" data-path="' +
          escapeHtml(c.path) + '" title="' + escapeHtml(c.path) + '">' + escapeHtml(c.name) + '</button>';
      });
    }
    crumbs.innerHTML = html;

    const list = $('#fbList');
    list.innerHTML = '';
    if (!j.driveMode && j.path) {
      const up = document.createElement('button');
      up.className = 'fb-row up';
      up.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 19V5M5 12l7-7 7 7"/></svg><span class="fb-name">上一级</span>';
      up.addEventListener('click', () => browseTo(j.parent || ''));
      list.appendChild(up);
    }
    const entries = j.entries || [];
    if (!entries.length) {
      const d = document.createElement('div');
      d.className = 'cand-empty';
      d.style.margin = '8px';
      d.textContent = j.driveMode ? '没有找到可访问的磁盘' : '这个文件夹里没有子文件夹，可以直接点击「选择此文件夹」';
      list.appendChild(d);
    }
    entries.forEach((e, idx) => {
      const row = document.createElement('button');
      row.className = 'fb-row' + (e.wechat ? ' wechat' : '');
      row.dataset.idx = idx;
      row.innerHTML = (e.wechat ? WECHAT_SVG : FOLDER_SVG) +
        '<span class="fb-name">' + escapeHtml(e.name) + '</span>' +
        (e.wechat ? '<span class="fb-badge">微信目录</span>' : '');
      row.addEventListener('click', () => browseTo(e.path));
      list.appendChild(row);
    });

    const hint = $('#fbHint');
    if (j.driveMode) {
      hint.textContent = '选择磁盘或逐级进入文件夹';
      hint.className = 'fb-hint';
      $('#fbPick').disabled = true;
    } else {
      const scope = j.scope || null;
      hint.textContent = '当前：' + j.path + (scope ? ' · ' + scope.label : '');
      hint.className = 'fb-hint' + (j.looksWechat ? ' ok' : '');
      $('#fbPick').disabled = false;
    }
  }

  /* ------------------------------ 存储空间可视化 ------------------------------ */
  const TAB_FOR_CAT = { video: 'video', image: 'photo', doc: 'file' };
  const stState = { open: false, timer: null, data: null };
  let storeBadgeTimer = null;

  function paintStorageBadge(j) {
    const el = $('#nStore');
    if (!el) return;
    el.textContent = j && j.data && j.data.total ? fmtBytes(j.data.total) : '';
  }

  async function prefetchStorage() {
    try {
      const j = await fetch('/api/storage', { cache: 'no-store' }).then((r) => r.json());
      if (!j.configured) return;
      paintStorageBadge(j);
      const phase = j.state && j.state.phase;
      if (!j.data && (phase === 'scanning' || phase === 'refreshing')) {
        clearTimeout(storeBadgeTimer);
        storeBadgeTimer = setTimeout(prefetchStorage, 4000);
      }
    } catch (e) {}
  }

  function stopStoragePoll() {
    if (stState.timer) { clearInterval(stState.timer); stState.timer = null; }
  }

  function startStoragePoll() {
    stopStoragePoll();
    stState.timer = setInterval(() => {
      if (stState.open) loadStorage(false);
    }, 800);
  }

  function closeStorage() {
    stState.open = false;
    stopStoragePoll();
    $('#storage').hidden = true;
    prefetchStorage();
  }

  function openStorage() {
    stState.open = true;
    stState.data = null;
    $('#storage').hidden = false;
    $('#stBody').hidden = true;
    $('#stLoading').hidden = false;
    $('#stLoadingMsg').textContent = '正在遍历所有文件（含缓存、数据库与加密图片）';
    $('#stRefresh').classList.remove('spin');
    startStoragePoll();
    loadStorage(false);
  }

  async function loadStorage(refresh) {
    let j;
    try {
      j = await fetch('/api/storage' + (refresh ? '?refresh=1' : ''), { cache: 'no-store' }).then((r) => r.json());
    } catch (e) {
      $('#stLoadingMsg').textContent = '统计失败：无法连接本地服务';
      return;
    }
    if (!j.configured) {
      stopStoragePoll();
      $('#stLoading').hidden = false;
      $('#stBody').hidden = true;
      $('#stLoadingMsg').textContent = '还没有选择微信文件夹，请先返回选择目录';
      return;
    }
    $('#stPath').textContent = j.root || '';
    paintStorageBadge(j);
    const phase = (j.state && j.state.phase) || '';
    if (j.data) {
      stState.data = j.data;
      renderStorage(j.data);
      $('#stLoading').hidden = true;
      $('#stBody').hidden = false;
      if (phase === 'scanning' || phase === 'refreshing') {
        $('#stRefresh').classList.add('spin');
      } else {
        $('#stRefresh').classList.remove('spin');
        stopStoragePoll();
      }
    } else if (phase === 'scanning' || phase === 'refreshing') {
      $('#stBody').hidden = true;
      $('#stLoading').hidden = false;
      $('#stRefresh').classList.add('spin');
      const msg = (j.state && j.state.message) || '正在统计目录占用…';
      $('#stLoadingMsg').textContent = msg + (msg.indexOf('已统计') >= 0 ? '' : '，文件较多时请稍候');
    } else if (phase === 'error') {
      stopStoragePoll();
      $('#stBody').hidden = true;
      $('#stLoading').hidden = false;
      $('#stRefresh').classList.remove('spin');
      $('#stLoadingMsg').textContent = '统计出错：' + ((j.state && j.state.message) || '未知错误');
    }
  }

  function renderStorage(d) {
    const total = d.total || 1;
    const cats = (d.cats || []).filter((c) => c.size > 0);
    $('#stTotal').textContent = fmtBytes(d.total);
    $('#stHeroTotal').textContent = fmtBytes(d.total);
    $('#stFiles').textContent = '共 ' + Number(d.files || 0).toLocaleString('zh-CN') + ' 个文件 · 统计用时 ' + (d.elapsed || 0) + ' 秒';

    // 环形图（conic-gradient）
    let acc = 0;
    const segs = cats.map((c) => {
      const a = (acc / total) * 100;
      acc += c.size;
      const b = (acc / total) * 100;
      return c.color + ' ' + a.toFixed(3) + '% ' + b.toFixed(3) + '%';
    });
    $('#stDonut').style.background = cats.length ? 'conic-gradient(' + segs.join(',') + ')' : 'rgba(255,255,255,.08)';

    // 堆叠条
    const bar = $('#stBar');
    bar.innerHTML = '';
    cats.forEach((c) => {
      const seg = document.createElement('i');
      seg.style.background = c.color;
      seg.style.width = Math.max(0.25, (c.size / total) * 100) + '%';
      seg.title = c.name + ' · ' + fmtBytes(c.size) + ' · ' + ((c.size / total) * 100).toFixed(1) + '%';
      bar.appendChild(seg);
    });

    // 图例
    $('#stLegend').innerHTML = cats.map((c) =>
      '<span class="st-lg"><i style="background:' + c.color + '"></i>' + escapeHtml(c.name) +
      '<b>' + fmtBytes(c.size) + '</b><em>' + ((c.size / total) * 100).toFixed(1) + '%</em></span>'
    ).join('');

    // 按类型列表
    const catBox = $('#stCats');
    catBox.innerHTML = '';
    const maxCat = cats.length ? cats[0].size : 1;
    cats.forEach((c) => {
      const link = !!TAB_FOR_CAT[c.key];
      const row = document.createElement('div');
      row.className = 'st-row' + (link ? ' link' : '');
      row.innerHTML =
        '<div class="st-row-top"><i class="st-dot" style="background:' + c.color + '"></i>' +
        '<span class="st-name">' + escapeHtml(c.name) + '</span>' +
        '<b class="st-size">' + fmtBytes(c.size) + '</b></div>' +
        '<div class="st-row-sub"><span>' + Number(c.count || 0).toLocaleString('zh-CN') + ' 个文件</span>' +
        '<span>' + ((c.size / total) * 100).toFixed(1) + '%</span>' +
        (link ? '<span class="st-go">去浏览 →</span>' : '') + '</div>' +
        '<div class="st-mini"><i style="background:' + c.color + ';width:' + Math.max(1, (c.size / maxCat) * 100).toFixed(1) + '%"></i></div>';
      if (link) row.addEventListener('click', () => jumpFromStorage(c));
      catBox.appendChild(row);
    });

    // 占用最多的目录
    const dirBox = $('#stDirs');
    dirBox.innerHTML = '';
    const dirs = d.dirs || [];
    const maxDir = dirs.length ? dirs[0].size : 1;
    dirs.forEach((it) => {
      const row = document.createElement('div');
      row.className = 'st-row';
      row.innerHTML =
        '<div class="st-row-top"><span class="st-name mono" title="' + escapeHtml(it.path) + '">' + escapeHtml(it.path) + '</span>' +
        '<b class="st-size">' + fmtBytes(it.size) + '</b></div>' +
        '<div class="st-row-sub"><span>' + Number(it.count || 0).toLocaleString('zh-CN') + ' 个文件</span>' +
        '<span>' + ((it.size / total) * 100).toFixed(1) + '%</span></div>' +
        '<div class="st-mini"><i style="background:rgba(53,208,127,.75);width:' + Math.max(1, (it.size / maxDir) * 100).toFixed(1) + '%"></i></div>';
      dirBox.appendChild(row);
    });
    if (d.dirsMore > 0) {
      const more = document.createElement('div');
      more.className = 'st-more';
      more.innerHTML = '<span>其余 ' + d.dirsMore + ' 个目录</span><span>' + fmtBytes(d.dirsMoreSize || 0) +
        ' · ' + (((d.dirsMoreSize || 0) / total) * 100).toFixed(1) + '%</span>';
      dirBox.appendChild(more);
    }

    // 文件类型明细
    const extBox = $('#stExts');
    extBox.innerHTML = '';
    const catColor = {};
    (d.cats || []).forEach((c) => { catColor[c.key] = c.color; });
    const exts = d.exts || [];
    const maxExt = exts.length ? exts[0].size : 1;
    exts.forEach((x) => {
      const col = catColor[x.cat] || '#6b7280';
      const el = document.createElement('div');
      el.className = 'st-ext' + (x.cat === 'other' ? ' dim' : '');
      let badge = x.ext ? x.ext.replace('.', '').toUpperCase() : '无后缀';
      if (badge.length > 8) badge = badge.slice(0, 7) + '…';
      el.innerHTML =
        '<div class="st-ext-top"><span class="st-ext-badge" style="--c:' + col + '">' + escapeHtml(badge) + '</span>' +
        '<b>' + fmtBytes(x.size) + '</b></div>' +
        '<div class="st-ext-sub"><span>' + Number(x.count || 0).toLocaleString('zh-CN') + ' 个</span>' +
        '<span>' + ((x.size / total) * 100).toFixed(1) + '%</span></div>' +
        '<div class="st-mini"><i style="background:' + col + ';width:' + Math.max(1, (x.size / maxExt) * 100).toFixed(1) + '%"></i></div>';
      el.title = x.ext ? x.ext + ' 文件' : '没有扩展名的文件';
      extBox.appendChild(el);
    });
    if (d.extsMore > 0) {
      const el = document.createElement('div');
      el.className = 'st-ext dim';
      el.innerHTML =
        '<div class="st-ext-top"><span class="st-ext-badge" style="--c:#6b7280">其他 ' + d.extsMore + ' 种</span>' +
        '<b>' + fmtBytes(d.extsMoreSize || 0) + '</b></div>' +
        '<div class="st-ext-sub"><span>扩展名</span><span>' + (((d.extsMoreSize || 0) / total) * 100).toFixed(1) + '%</span></div>' +
        '<div class="st-mini"><i style="background:#6b7280;width:' + Math.max(1, ((d.extsMoreSize || 0) / maxExt) * 100).toFixed(1) + '%"></i></div>';
      extBox.appendChild(el);
    }

    $('#stNote').textContent = '统计范围：当前选择的整个目录（包含未被检索收录的缓存、数据库、程序文件与 .dat 加密聊天图片）。' +
      '其中「聊天图片 .dat」是微信 4.0 加密的聊天图片，无法在网页里预览，这里只统计它的占用；点击「视频 / 图片 / 文档」可跳转到列表继续浏览。';
  }

  function jumpFromStorage(c) {
    const tab = TAB_FOR_CAT[c.key];
    if (!tab) return;
    closeStorage();
    state.tab = tab;
    state.month = null;
    state.year = null;
    state.q = '';
    const se = $('#search');
    if (se) se.value = '';
    setTabUI();
    buildTimeline();
    renderFeed();
    $('#feed').scrollTop = 0;
    closeRail();
    toast('已切换到「' + TAB_NAMES[tab] + '」分类');
  }

  /* ------------------------------ 状态轮询 ------------------------------ */
  let pollTimer = null;

  function paintStatus(st) {
    const total = st.thumbs.total || 0;
    const done = st.thumbs.done || 0;
    const pct = total ? Math.min(100, Math.round((done / total) * 100)) : 0;
    $('#cachePct').textContent = pct + '%';
    $('#cacheBar').style.width = pct + '%';
    if (st.state && st.state.phase === 'scanning') {
      const p = st.state.total ? Math.round((st.state.done / st.state.total) * 100) : 0;
      $('#cacheDesc').textContent = '正在扫描 ' + p + '%';
    } else {
      $('#cacheDesc').textContent = done.toLocaleString('zh-CN') + ' / ' + total.toLocaleString('zh-CN') + ' 已缓存';
    }
  }

  async function pollStatus() {
    try {
      const st = await fetch('/api/status', { cache: 'no-store' }).then((r) => r.json());
      paintStatus(st);
      if (st.version !== state.version && st.configured) {
        await loadData(false, { quiet: true });
      }
      if (setup.open && setup.mode === 'scan' && st.root === setup.target) {
        paintSetupStatus(st);
        if (st.configured && st.state && st.state.phase === 'ready' && st.version === state.version) {
          finishSetup();
        }
      }
    } catch (e) {}
  }

  function startPolling() {
    pollStatus();
    pollTimer = setInterval(pollStatus, 4000);
  }

  /* ------------------------------ 事件绑定 ------------------------------ */
  function bind() {
    // 侧栏筛选
    $$('.nav-item').forEach((b) => {
      if (!b.dataset.tab) return;
      b.addEventListener('click', () => {
        state.tab = b.dataset.tab;
        state.month = null;
        setTabUI();
        buildTimeline();
        renderFeed();
        closeRail();
        $('#feed').scrollTop = 0;
      });
    });

    // 存储空间可视化
    $('#btnStorage').addEventListener('click', () => { closeRail(); openStorage(); });
    $('#stClose').addEventListener('click', closeStorage);
    $('#stRefresh').addEventListener('click', () => {
      $('#stRefresh').classList.add('spin');
      loadStorage(true);
      startStoragePoll();
    });
    $('#storage').addEventListener('click', (e) => {
      if (e.target === $('#storage')) closeStorage();
    });

    // 时间轴月份
    $('#timeline').addEventListener('click', (e) => {
      const row = e.target.closest('.month-row');
      if (!row) return;
      const m = row.dataset.month;
      state.tab = state.tab === 'fav' ? 'fav' : state.tab;
      state.month = state.month === m ? null : m;
      state.year = null;
      buildTimeline();
      renderFeed();
      const feed = $('#feed');
      feed.scrollTop = 0;
      closeRail();
    });

    // 搜索
    let qt = null;
    $('#search').addEventListener('input', (e) => {
      clearTimeout(qt);
      const v = e.target.value;
      qt = setTimeout(() => {
        state.q = v;
        renderFeed();
      }, 180);
    });

    // 排序
    $('#sort').addEventListener('change', (e) => {
      state.sort = e.target.value;
      renderFeed();
    });

    // 密度
    $('#density').addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      state.cols = parseInt(b.dataset.cols, 10);
      localStorage.setItem('wxmedia.cols', state.cols);
      $$('#density button').forEach((x) => x.classList.toggle('active', x === b));
      state.sections.forEach((s) => { s.cols = state.cols; layout(s); });
    });

    // 刷新
    $('#btnRefresh').addEventListener('click', async () => {
      const btn = $('#btnRefresh');
      btn.classList.add('spin');
      try {
        await fetch('/api/rescan', { method: 'POST' });
        toast('正在重新扫描…');
        for (let i = 0; i < 120; i++) {
          await new Promise((r) => setTimeout(r, 700));
          const st = await fetch('/api/status', { cache: 'no-store' }).then((r) => r.json());
          paintStatus(st);
          if (st.state.phase === 'ready') break;
        }
        await loadData(false);
      } catch (e) {
        toast('刷新失败');
      } finally {
        btn.classList.remove('spin');
      }
    });

    $('#btnOpenRoot').addEventListener('click', () => {
      fetch('/api/reveal-root').catch(() => {});
    });

    // 更换媒体目录
    $('#btnChangeRoot').addEventListener('click', () => openSetup('change'));
    $('#setupBrowse').addEventListener('click', () => openBrowse(state.root || ''));
    $('#setupUse').addEventListener('click', () => chooseRoot($('#setupPath').value));
    $('#setupPath').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); chooseRoot($('#setupPath').value); }
    });
    $('#setupBack').addEventListener('click', leaveSetup);
    $('#setupClose').addEventListener('click', leaveSetup);

    // 目录浏览弹窗
    $('#fbCrumbs').addEventListener('click', (e) => {
      const c = e.target.closest('.crumb[data-path]');
      if (c) browseTo(c.dataset.path);
    });
    $('#fbCancel').addEventListener('click', () => { $('#fbrowse').hidden = true; });
    $('#fbClose').addEventListener('click', () => { $('#fbrowse').hidden = true; });
    $('#fbPick').addEventListener('click', () => {
      const d = state.browseData;
      if (!d || !d.path) { toast('请先进入要选择的文件夹', 'bad'); return; }
      chooseRoot(d.path);
    });

    // 卡片点击
    $('#feed').addEventListener('click', (e) => {
      const fav = e.target.closest('.fav-btn');
      if (fav) {
        e.stopPropagation();
        toggleFav(fav.closest('.card').dataset.id);
        return;
      }
      const card = e.target.closest('.card');
      if (!card) return;
      if (state.select) {
        togglePick(card.dataset.id);
        return;
      }
      openViewer(card.dataset.id);
    });

    // 多选模式
    $('#btnSelect').addEventListener('click', () => {
      setSelectMode(!state.select);
      if (state.select) toast('选择模式：点卡片勾选，再点“删除所选”');
    });
    $('#selAll').addEventListener('click', selectAllCurrent);
    $('#selNone').addEventListener('click', () => {
      state.sel.clear();
      $$('.card.picked').forEach((c) => c.classList.remove('picked'));
      refreshSelBar();
    });
    $('#selDelete').addEventListener('click', deleteSelected);
    $('#selExit').addEventListener('click', () => setSelectMode(false));
    $('#btnTrash').addEventListener('click', () => {
      fetch('/api/trash').catch(() => {});
    });

    // 灯箱
    $('#vClose').addEventListener('click', closeViewer);
    $('#vPrev').addEventListener('click', () => step(-1));
    $('#vNext').addEventListener('click', () => step(1));
    $('#vFav').addEventListener('click', () => {
      const it = state.list[state.viewerIndex];
      if (it) toggleFav(it.i);
    });
    $('#vFolder').addEventListener('click', () => {
      const it = state.list[state.viewerIndex];
      if (it) fetch('/api/open?id=' + it.i).catch(() => {});
    });
    $('#vPlayer').addEventListener('click', () => {
      const it = state.list[state.viewerIndex];
      if (it) fetch('/api/play?id=' + it.i).catch(() => {});
    });
    $('#vFallbackBtn').addEventListener('click', () => {
      const it = state.list[state.viewerIndex];
      if (it) fetch('/api/play?id=' + it.i).catch(() => {});
    });
    $('#vDownload').addEventListener('click', () => {
      const it = state.list[state.viewerIndex];
      if (!it) return;
      const a = document.createElement('a');
      a.href = (it.t === 'video' ? '/api/media?id=' : '/api/raw?id=') + it.i;
      a.download = it.t === 'file'
        ? (it.n || 'file')
        : ((it.n || 'media') + '.' + (it.t === 'video' ? 'mp4' : 'jpg'));
      document.body.appendChild(a);
      a.click();
      a.remove();
      toast('已开始下载');
    });
    $('#vFileOpen').addEventListener('click', () => {
      const it = state.list[state.viewerIndex];
      if (it) fetch('/api/play?id=' + it.i).catch(() => {});
    });
    $('#vFileLoc').addEventListener('click', () => {
      const it = state.list[state.viewerIndex];
      if (it) fetch('/api/open?id=' + it.i).catch(() => {});
    });
    viewer.addEventListener('click', (e) => {
      if (e.target === viewer || e.target.id === 'vStage') closeViewer();
    });

    // 键盘
    document.addEventListener('keydown', (e) => {
      const browseOpen = !$('#fbrowse').hidden;
      const inViewer = viewer.classList.contains('open');
      if (e.key === 'Escape') {
        if (browseOpen) $('#fbrowse').hidden = true;
        else if (stState.open) closeStorage();
        else if (setup.open) { if (setup.canCancel) leaveSetup(); }
        else if (inViewer) closeViewer();
        else if (state.select) setSelectMode(false);
        else if (document.activeElement === $('#search')) $('#search').blur();
        return;
      }
      if (setup.open || browseOpen || stState.open) return;
      if (inViewer) {
        if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
        else if (e.key === 'f' || e.key === 'F') {
          const it = state.list[state.viewerIndex];
          if (it) toggleFav(it.i);
        } else if (e.key === ' ' || e.key === 'Spacebar') {
          if (!vVideo.hidden) {
            e.preventDefault();
            if (vVideo.paused) vVideo.play().catch(() => {}); else vVideo.pause();
          }
        }
        return;
      }
      if (e.key === '/' && document.activeElement !== $('#search')) {
        e.preventDefault();
        $('#search').focus();
      }
    });

    // 侧栏（移动端）
    $('#btnRail').addEventListener('click', () => $('#rail').classList.toggle('open'));

    // 尺寸变化
    let rt = null;
    window.addEventListener('resize', () => {
      clearTimeout(rt);
      rt = setTimeout(layoutAll, 120);
    });
  }

  function closeRail() {
    if (window.innerWidth <= 980) $('#rail').classList.remove('open');
  }

  /* ------------------------------ 启动 ------------------------------ */
  async function boot() {
    bind();
    $$('#density button').forEach((b) => b.classList.toggle('active', parseInt(b.dataset.cols, 10) === state.cols));
    try {
      const data = await fetch('/api/data', { cache: 'no-store' }).then((r) => r.json());
      if (!data.configured) {
        // 还没选过微信文件夹：先显示引导页
        hideSplash();
        openSetup('choose');
        startPolling();
        return;
      }
      applyData(data, true);
      startPolling();
      prefetchStorage();
      // 没有缓存可用、正在首次扫描时，显示扫描进度
      const st = await fetch('/api/status', { cache: 'no-store' }).then((r) => r.json());
      if (st.state && st.state.phase === 'scanning' && !state.items.length) {
        enterSetupScan(state.root, state.scope);
        paintSetupStatus(st);
      }
      if (location.hash === '#storage' && !setup.open) openStorage();
    } catch (e) {
      $('#splashMsg').textContent = '加载失败，请确认本地服务仍在运行';
      console.error(e);
    }
  }

  boot();
})();
