// 公开预览：只读同目录 data/dashboard.json，把 Silicon Data B300、B200 价格与 Token 综合近 30 日走势
// 填进 #access 分区的预览位。完整的日度序列、区间切换与来源状态仍由 app.js 在解锁后渲染。
// 任何拉取 / 结构错误都只换成一句降级文案，绝不影响下方表单与闸门。
(function () {
  'use strict';
  var DATA_URL = 'data/dashboard.json';
  var TREND_DAYS = 90;   // 下方走势图窗口
  var DELTA_DAYS = 30;   // 2026-12-08：卡片涨跌幅改看近 30 日

  var $ = function (id) { return document.getElementById(id); };
  var kpiRow = $('access-preview');
  if (!kpiRow) return;

  // 上方是同源 Silicon Data 的 B300 与 B200 价格，Token 综合支出指数交给下方折线图表达。
  var KPIS = [
    { block: 'ornn', key: 'b200', label: 'B200租赁价格丨Ornn GPU', short: 'B200', unit: 'USD / GPU-hour', decimals: 2, color: '#9b2f1f' },
    { block: 'ornn', key: 'h200', label: 'H200租赁价格丨Ornn GPU', short: 'H200', unit: 'USD / GPU-hour', decimals: 2, color: '#146c4c' },
  ];
  var STALE_DAYS = 4;

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }
  function fmt(v, decimals) {
    return typeof v === 'number' && isFinite(v) ? v.toFixed(decimals) : '暂无';
  }
  function fmtPct(x) {
    return (x >= 0 ? '+' : '') + (x * 100).toFixed(1) + '%';
  }
  function findSeries(doc, block, key) {
    var list = doc && doc[block] && doc[block].series;
    if (!Array.isArray(list)) return null;
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].key === key) return list[i];
    return null;
  }
  function cleanObs(series) {
    var obs = series && Array.isArray(series.observations) ? series.observations : [];
    return obs.filter(function (o) { return o && typeof o.date === 'string' && typeof o.value === 'number' && isFinite(o.value); });
  }
  function addDaysISO(iso, delta) {
    var p = iso.split('-').map(Number);
    var d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
    d.setUTCDate(d.getUTCDate() + delta);
    return d.toISOString().slice(0, 10);
  }

  function renderKpis(doc) {
    var tiles = [];
    KPIS.forEach(function (k) {
      var s = findSeries(doc, k.block, k.key);
      if (!s) return;
      var obs = cleanObs(s);
      var latest = obs.length ? obs[obs.length - 1] : null;
      // 每条序列按自己的最新观测日判断滞后：B300 与 B200 各有独立窗口。
      var today = typeof doc.generated_at_utc === 'string' ? doc.generated_at_utc.slice(0, 10) : null;
      var stale = latest && today && (Date.parse(today) - Date.parse(latest.date)) / 86400000 >= STALE_DAYS;
      var dateText = latest ? latest.date + (stale ? '（滞后）' : '') : '暂无观测';
      var deltaText = DELTA_DAYS + ' 日 暂无', deltaCls = '';
      // 30 日前的同序列读数存在时给出变化幅度；不存在就明确标为暂无。
      if (latest) {
        var cutoff = addDaysISO(latest.date, -(DELTA_DAYS - 1));
        var base = null;  // 近 30 日窗口内第一个观测
        for (var i = 0; i < obs.length; i++) if (obs[i].date >= cutoff) { base = obs[i]; break; }
        if (base && base.value !== 0) {
          var chg = (latest.value - base.value) / base.value;
          deltaText = DELTA_DAYS + ' 日 ' + fmtPct(chg);
          deltaCls = chg > 0 ? ' is-up' : chg < 0 ? ' is-down' : '';  // 正绿负红
        }
      }
      var tile = el('div', 'kpi-tile');
      var valueLine = el('p', 'kpi-tile__value-line');
      valueLine.appendChild(el('span', 'kpi-tile__value', fmt(latest && latest.value, k.decimals)));
      valueLine.appendChild(document.createTextNode('丨'));
      valueLine.appendChild(el('span', 'kpi-tile__value-unit', k.unit));
      tile.appendChild(el('p', 'kpi-tile__label', k.label));
      tile.appendChild(valueLine);
      tile.appendChild(el('p', 'kpi-tile__detail' + deltaCls, deltaText + '丨' + dateText));
      tiles.push(tile);
    });
    if (!tiles.length) throw new Error('no series');
    kpiRow.textContent = '';
    tiles.forEach(function (t) { kpiRow.appendChild(t); });
  }

  // 走势：照搬 Ornn GPU 板块的小图——每个型号一张、各自纵轴，近 90 日
  function renderTrend(doc) {
    var fig = $('access-trend'), svg0 = $('access-trend-svg'), cap = $('access-trend-caption');
    if (!fig || !svg0 || !cap) return;
    var ns = 'http://www.w3.org/2000/svg';
    function s(tag, attrs, text) {
      var n = document.createElementNS(ns, tag);
      Object.keys(attrs).forEach(function (k) { n.setAttribute(k, attrs[k]); });
      if (text != null) n.textContent = text;
      return n;
    }
    var grid = el('div', 'access__trend-grid'), parts = [];
    KPIS.forEach(function (k) {
      var obs = cleanObs(findSeries(doc, k.block, k.key));
      if (obs.length < 2) return;
      var cutoff = addDaysISO(obs[obs.length - 1].date, -(TREND_DAYS - 1));
      var pts = obs.filter(function (o) { return o.date >= cutoff; });
      if (pts.length < 2) return;
      var W = 220, H = 170, L = 38, R = 8, T = 26, B = 22;
      var min = Infinity, max = -Infinity;
      pts.forEach(function (p) { min = Math.min(min, p.value); max = Math.max(max, p.value); });
      var pad = (max - min) * 0.08 || 0.1; min -= pad; max += pad;
      var t0 = Date.parse(pts[0].date), t1 = Date.parse(pts[pts.length - 1].date);
      var X = function (d) { return L + (W - L - R) * (Date.parse(d) - t0) / ((t1 - t0) || 1); };
      var Y = function (v) { return T + (H - T - B) * (1 - (v - min) / (max - min)); };
      var svg = s('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': k.short + ' 近 ' + TREND_DAYS + ' 日价格' });
      svg.appendChild(s('text', { x: W / 2, y: 15, 'text-anchor': 'middle', class: 'access__mini-title' }, k.short));
      for (var i = 0; i <= 3; i++) {
        var v = min + (max - min) * i / 3, y = Y(v);
        svg.appendChild(s('line', { x1: L, x2: W - R, y1: y, y2: y, class: 'access__mini-grid' }));
        svg.appendChild(s('text', { x: L - 4, y: y + 3, 'text-anchor': 'end', class: 'access__mini-axis' }, v.toFixed(2)));
      }
      svg.appendChild(s('text', { x: L, y: H - 6, class: 'access__mini-axis' }, pts[0].date.slice(5)));
      svg.appendChild(s('text', { x: W - R, y: H - 6, 'text-anchor': 'end', class: 'access__mini-axis' }, pts[pts.length - 1].date.slice(5)));
      svg.appendChild(s('polyline', { points: pts.map(function (p) { return X(p.date).toFixed(1) + ',' + Y(p.value).toFixed(1); }).join(' '),
        fill: 'none', stroke: k.color, 'stroke-width': 1.5, 'vector-effect': 'non-scaling-stroke', 'stroke-linejoin': 'round' }));
      // 2026-12-08：线改细（不随图放大变粗，固定 1.5px），去掉每日圆点
      var box = el('div', 'access__mini'); box.appendChild(svg); grid.appendChild(box);
      var f = pts[0], z = pts[pts.length - 1];
      parts.push(k.short + ' ' + fmt(f.value, 2) + ' → ' + fmt(z.value, 2) + (f.value ? '（' + fmtPct((z.value - f.value) / f.value) + '）' : ''));
    });
    if (!parts.length) return;
    svg0.replaceWith(grid);
    cap.hidden = true;   // 2026-12-08：只放走势图，不再写一句数字摘要
    fig.hidden = false;
  }

  function degrade(err) {
    kpiRow.textContent = '';
    kpiRow.appendChild(el('p', 'error-copy', '最新读数暂时无法加载，留下联系方式后仍可解锁完整看板。（' +
      (err && err.message ? err.message : '未知错误') + '）'));
  }

  if (!window.fetch) { degrade(new Error('浏览器不支持 fetch')); return; }
  fetch(DATA_URL, { cache: 'no-store' })
    .then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    })
    .then(function (doc) {
      renderKpis(doc);
      try { renderTrend(doc); } catch (e) { /* 走势是加分项，画不出来不影响读数 */ }
    })
    .catch(degrade);
})();
