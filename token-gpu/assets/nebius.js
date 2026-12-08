/* Nebius 现货 GPU 价格（2026-12-08）
 * 数据：data/nebius.json（scripts/nebius_spot.py 每日生成，来自 Nebius 官方公开接口）。
 * 解锁后渲染：每个型号一张卡（当前各区域最低价、近 7 日日均价及较前 7 日变化）；
 * 下方选一个型号看走势：7D 用逐小时价格，30D / ALL 用日均价；粗线为各区域最低价，细线为各区域价格。
 * 只用 textContent 和 SVG 元素拼装。 */
(function () {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg';
  var COLORS = ['#0f6e7a', '#c35f20', '#6a3fb0', '#146c4c', '#8a5a00'];
  var started = false;

  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { if (k === 'text') n.textContent = attrs[k]; else n.setAttribute(k, attrs[k]); });
    (kids || []).forEach(function (c) { if (c) n.appendChild(c); });
    return n;
  }
  function svg(tag, attrs) {
    var n = document.createElementNS(NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    return n;
  }
  function money(v) { return v == null ? '—' : v.toFixed(v >= 10 ? 2 : 3).replace(/0+$/, '').replace(/\.$/, ''); }
  function pct(v) { return v == null ? '历史不足' : (v >= 0 ? '+' : '') + (v * 100).toFixed(1) + '%'; }
  function bj(ts) { // UTC → 北京时间 MM-DD HH:00
    var d = new Date(Date.parse(ts) + 8 * 36e5);
    return String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0') + ' ' + String(d.getUTCHours()).padStart(2, '0') + ':00';
  }

  function render(data) {
    var section = document.getElementById('nebius');
    var kpis = document.getElementById('nebius-kpis');
    var chart = document.getElementById('nebius-chart');
    var caption = document.getElementById('nebius-caption');
    var platBox = document.getElementById('nebius-platforms');
    var regionBox = document.getElementById('nebius-regions');
    if (!section || !data || !data.platforms || !data.platforms.length) throw new Error('no data');

    kpis.textContent = '';
    data.platforms.forEach(function (p) {
      kpis.appendChild(el('div', { class: 'kpi-tile' }, [
        el('p', { class: 'kpi-tile__label', text: p.name + ' · 当前最低' }),
        el('p', { class: 'kpi-tile__value', text: money(p.current_low) }),
        el('p', { class: 'kpi-tile__meta', text: p.current_low_region + ' · ' + p.regions.length + ' 个区域' }),
        el('p', { class: 'kpi-tile__meta', text: '7 日均价 ' + money(p.avg_7d) + ' · 较前 7 日 ' + pct(p.change_7d) }),
      ]));
    });

    var state = { platform: data.platforms[0].name, range: '30d', hidden: {} };
    platBox.textContent = '';
    data.platforms.forEach(function (p) {
      var b = el('button', { type: 'button', class: 'group-btn', text: p.name });
      b.addEventListener('click', function () { state.platform = p.name; state.hidden = {}; draw(); });
      platBox.appendChild(b);
    });
    section.querySelectorAll('[data-nebius-range]').forEach(function (b) {
      b.addEventListener('click', function () { state.range = b.getAttribute('data-nebius-range'); draw(); });
    });

    function draw() {
      var p = data.platforms.filter(function (x) { return x.name === state.platform; })[0];
      platBox.querySelectorAll('button').forEach(function (b) { b.classList.toggle('is-active', b.textContent === p.name); });
      section.querySelectorAll('[data-nebius-range]').forEach(function (b) { b.classList.toggle('is-active', b.getAttribute('data-nebius-range') === state.range); });
      var hourly = state.range === '7d';
      var lines = [{ key: 'low', label: '各区域最低价', color: 'var(--ink, #0b1330)', width: 2.4,
        pts: hourly ? p.low_series : p.low_daily.map(function (d) { return [d[0], d[1]]; }) }];
      p.regions.forEach(function (r, i) {
        lines.push({ key: r.region, label: r.region, color: COLORS[i % COLORS.length], width: 1.2,
          pts: hourly ? r.points : r.daily });
      });
      var last = lines[0].pts.length ? lines[0].pts[lines[0].pts.length - 1][0] : null;
      if (last) {
        var cut = new Date(Date.parse(last.length > 10 ? last : last + 'T00:00:00Z') - (hourly ? 7 : 30) * 864e5).toISOString();
        if (state.range !== 'all') lines.forEach(function (l) { l.pts = l.pts.filter(function (q) { return (q[0].length > 10 ? q[0] : q[0] + 'T00:00:00Z') > cut; }); });
      }

      regionBox.textContent = '';
      lines.forEach(function (l) {
        var b = el('button', { type: 'button', class: 'toggle-btn', 'aria-pressed': String(!state.hidden[l.key]), style: '--swatch-color:' + l.color }, [
          el('span', { class: 'toggle-btn__swatch', 'aria-hidden': 'true' }), el('span', { text: l.label })]);
        b.addEventListener('click', function () { state.hidden[l.key] = !state.hidden[l.key]; draw(); });
        regionBox.appendChild(b);
      });

      var shown = lines.filter(function (l) { return !state.hidden[l.key] && l.pts.length; });
      chart.textContent = '';
      if (!shown.length) { chart.appendChild(el('p', { class: 'loading-copy', text: '所有曲线都已隐藏，点上面的按钮恢复。' })); return; }
      var W = Math.max(320, Math.round(chart.clientWidth || 900)), H = W < 600 ? 280 : 340, L = 52, R = 14, T = 14, B = 30;
      var xs = [], ys = [];
      shown.forEach(function (l) { l.pts.forEach(function (q) { xs.push(Date.parse(q[0].length > 10 ? q[0] : q[0] + 'T00:00:00Z')); ys.push(q[1]); }); });
      var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs), y1 = Math.max.apply(null, ys) * 1.08 || 1;
      if (x1 === x0) x1 = x0 + 36e5;
      var X = function (t) { return L + (t - x0) / (x1 - x0) * (W - L - R); };
      var Y = function (v) { return T + (1 - v / y1) * (H - T - B); };
      var s = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, width: String(W), height: String(H), role: 'img', 'aria-label': 'Nebius ' + p.name + ' 现货价走势，单位 USD/GPU·小时' });
      for (var k = 0; k <= 4; k++) {
        var v = y1 * k / 4, yy = Y(v);
        s.appendChild(svg('line', { x1: L, x2: W - R, y1: yy, y2: yy, class: 'chart-grid-line' }));
        var t = svg('text', { x: L - 6, y: yy + 4, class: 'chart-axis-label', 'text-anchor': 'end' }); t.textContent = v.toFixed(v < 10 ? 2 : 0); s.appendChild(t);
      }
      [x0, (x0 + x1) / 2, x1].forEach(function (tt, i) {
        var lab = svg('text', { x: X(tt), y: H - 8, class: 'chart-axis-label', 'text-anchor': i === 0 ? 'start' : i === 2 ? 'end' : 'middle' });
        lab.textContent = hourly ? bj(new Date(tt).toISOString()).slice(0, 5) : new Date(tt).toISOString().slice(5, 10); s.appendChild(lab);
      });
      shown.slice().reverse().forEach(function (l) {
        var d = l.pts.map(function (q, i) { return (i ? 'L' : 'M') + X(Date.parse(q[0].length > 10 ? q[0] : q[0] + 'T00:00:00Z')).toFixed(1) + ' ' + Y(q[1]).toFixed(1); }).join(' ');
        s.appendChild(svg('path', { d: d, fill: 'none', stroke: l.color, 'stroke-width': l.width, 'stroke-linejoin': 'round', opacity: l.key === 'low' ? 1 : 0.85 }));
      });
      var guide = svg('line', { y1: T, y2: H - B, class: 'chart-grid-line', visibility: 'hidden' }); s.appendChild(guide);
      chart.appendChild(s);
      var tip = el('div', { class: 'nebius-tip', hidden: '' }); chart.appendChild(tip);
      function show(clientX) {
        var r = s.getBoundingClientRect(), tx = x0 + ((clientX - r.left) / r.width * W - L) / (W - L - R) * (x1 - x0);
        var base = shown[0].pts, best = base[0], bd = Infinity;
        base.forEach(function (q) { var dd = Math.abs(Date.parse(q[0].length > 10 ? q[0] : q[0] + 'T00:00:00Z') - tx); if (dd < bd) { bd = dd; best = q; } });
        var key = best[0], gx = X(Date.parse(key.length > 10 ? key : key + 'T00:00:00Z'));
        guide.setAttribute('x1', gx); guide.setAttribute('x2', gx); guide.setAttribute('visibility', 'visible');
        tip.textContent = '';
        tip.appendChild(el('strong', { text: hourly ? bj(key) + '（北京时间）' : key + ' 日均' }));
        shown.forEach(function (l) {
          var q = l.pts.filter(function (z) { return z[0] === key; })[0];
          if (q) tip.appendChild(el('span', { text: l.label + '  ' + money(q[1]) }));
        });
        tip.hidden = false;
        var left = gx / W * r.width + 12; if (left + 190 > r.width) left = gx / W * r.width - 200;
        tip.style.left = Math.max(0, left) + 'px';
      }
      s.addEventListener('pointermove', function (e) { show(e.clientX); });
      s.addEventListener('pointerdown', function (e) { show(e.clientX); });
      s.addEventListener('pointerleave', function () { tip.hidden = true; guide.setAttribute('visibility', 'hidden'); });
      caption.textContent = (hourly ? '近 7 天逐小时价格（北京时间）' : '每日均价（各小时价格的平均，按 UTC 日计）') +
        '；数据 ' + data.first_hour.slice(0, 10) + ' 至 ' + data.last_hour.slice(0, 10) + '，单位 USD/GPU·小时。';
    }
    draw();
    window.addEventListener('resize', function () { draw(); });
  }

  function start() {
    if (started) return; started = true;
    fetch('data/nebius.json?_=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(render)
      .catch(function () {
        var c = document.getElementById('nebius-caption');
        if (c) c.textContent = 'Nebius 现货价暂时无法加载，其他数据不受影响。';
      });
  }
  if (document.documentElement.getAttribute('data-barry-unlocked') === '1') start();
  window.addEventListener((window.BarryAccess && window.BarryAccess.UNLOCK_EVENT) || 'barry:unlocked', start);
})();
