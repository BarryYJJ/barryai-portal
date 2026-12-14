(function () {
  'use strict';

  var DATA_URL = 'data/dashboard.json';
  var REDUCED_MOTION = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  function qs(sel, root) { return (root || document).querySelector(sel); }
  function qsa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        if (key === 'class') node.className = attrs[key];
        else if (key === 'text') node.textContent = attrs[key];
        else node.setAttribute(key, attrs[key]);
      });
    }
    (children || []).forEach(function (child) { node.appendChild(child); });
    return node;
  }

  function svgEl(tag, attrs) {
    var node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    if (attrs) Object.keys(attrs).forEach(function (key) { node.setAttribute(key, attrs[key]); });
    return node;
  }

  function fmt(value, decimals) {
    return typeof value === 'number' && isFinite(value) ? value.toFixed(decimals) : '—';
  }

  function uniqueSorted(values) {
    var seen = {};
    var out = [];
    values.forEach(function (v) {
      if (!seen[v]) { seen[v] = true; out.push(v); }
    });
    out.sort();
    return out;
  }

  function unionDates(seriesList) {
    var seen = {};
    seriesList.forEach(function (series) {
      series.observations.forEach(function (obs) { seen[obs.date] = true; });
    });
    return Object.keys(seen).sort();
  }

  function valueAt(series, date) {
    for (var i = 0; i < series.observations.length; i++) {
      if (series.observations[i].date === date) return series.observations[i].value;
    }
    return null;
  }

  function addDaysISO(iso, delta) {
    var parts = iso.split('-').map(Number);
    var d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    d.setUTCDate(d.getUTCDate() + delta);
    return d.toISOString().slice(0, 10);
  }

  // Calendar-window filter anchored on this series' own latest observation
  // date (not a fixed observation count), so sparse series degrade gracefully
  // instead of pulling in dates far outside the nominal window.
  var RANGE_DAYS = { '7d': 7, '30d': 30, '90d': 90 };
  function sliceByRange(observations, range) {
    if (range === 'all' || !observations.length) return observations;
    var days = RANGE_DAYS[range] || 30;
    var latestDate = observations[observations.length - 1].date;
    var cutoff = addDaysISO(latestDate, -(days - 1));
    return observations.filter(function (o) { return o.date >= cutoff; });
  }

  // ── tooltip ────────────────────────────────────────────────────────────
  var tooltipEl = document.getElementById('tooltip');
  // Placed above the point and clamped to the viewport after measuring, so it
  // never covers the point it describes and is never cut off at 360px.
  function showTooltip(x, y, text) {
    if (!tooltipEl) return;
    tooltipEl.textContent = text;
    tooltipEl.style.left = '0px';
    tooltipEl.style.top = '0px';
    tooltipEl.hidden = false;
    var vw = document.documentElement.clientWidth || window.innerWidth;
    var vh = document.documentElement.clientHeight || window.innerHeight;
    var w = tooltipEl.offsetWidth, h = tooltipEl.offsetHeight;
    var top = y - h - 12 >= 4 ? y - h - 12 : y + 12;
    tooltipEl.style.left = Math.round(Math.max(4, Math.min(x - w / 2, vw - w - 4))) + 'px';
    tooltipEl.style.top = Math.round(Math.max(4, Math.min(top, vh - h - 4))) + 'px';
  }
  function hideTooltip() { if (tooltipEl) tooltipEl.hidden = true; }

  // One highlighted point at a time across the line charts below. Points are
  // tiny or invisible until hovered, tapped or focused.
  var activePoint = null;
  function clearPoint() {
    if (!activePoint) return;
    activePoint.classList.remove('is-active');
    activePoint = null;
    hideTooltip();
  }
  function showPoint(circle) {
    if (circle !== activePoint) clearPoint();
    activePoint = circle;
    circle.classList.add('is-active');
    var rect = circle.getBoundingClientRect();
    showTooltip(rect.left + rect.width / 2, rect.top + rect.height / 2, circle.getAttribute('aria-label'));
  }
  // A tap leaves no pointer to move away, so scrolling (the page or a card
  // strip) or tapping elsewhere closes the reading; a focused point keeps it.
  window.addEventListener('scroll', function () {
    if (!activePoint) return;
    if (document.activeElement === activePoint) showPoint(activePoint); else clearPoint();
  }, { passive: true, capture: true });
  document.addEventListener('pointerdown', function (event) {
    if (activePoint && !activePoint.ownerSVGElement.contains(event.target)) clearPoint();
  });

  // ── SVG line chart (dependency-free, no chart library) ──────────────────
  function renderLineChart(container, seriesList, options) {
    options = options || {};
    clearPoint();
    var decimals = options.decimals === undefined ? 2 : options.decimals;
    // Small multiples over a tight y-domain need an extra digit on the axis or
    // consecutive ticks collapse to the same label; tooltips keep `decimals`.
    var axisDecimals = options.axisDecimals === undefined ? decimals : options.axisDecimals;
    container.textContent = '';

    var dates = options.domainDates || unionDates(seriesList);
    if (!dates.length || !seriesList.some(function (s) { return s.observations.length; })) {
      container.appendChild(el('p', { class: 'loading-copy', text: '当前筛选下暂无可绘制的数据。' }));
      return;
    }

    var width = options.width || 880, height = options.height || 320;
    var pad = options.pad || { top: 16, right: 20, bottom: 34, left: 58 };
    var innerW = width - pad.left - pad.right;
    var innerH = height - pad.top - pad.bottom;

    var values = [];
    seriesList.forEach(function (s) { s.observations.forEach(function (o) { values.push(o.value); }); });
    var minV = Math.min.apply(null, values);
    var maxV = Math.max.apply(null, values);
    if (minV === maxV) { minV -= 1; maxV += 1; }
    var padV = (maxV - minV) * 0.08;
    minV -= padV; maxV += padV;
    if (Math.min.apply(null, values) >= 0 && minV < 0) minV = 0;   // 价格不为负，轴从 0 起

    function xAt(i) { return pad.left + (dates.length === 1 ? innerW / 2 : ((Date.parse(dates[i]) - Date.parse(dates[0])) / (Date.parse(dates[dates.length - 1]) - Date.parse(dates[0]))) * innerW); }
    function yAt(v) { return pad.top + innerH - ((v - minV) / (maxV - minV)) * innerH; }

    var svg = svgEl('svg', {
      viewBox: '0 0 ' + width + ' ' + height,
      width: String(width),
      height: String(height),
      role: 'img',
      'aria-label': options.ariaLabel || '走势图',
    });

    var ticks = options.yTicks || 4;
    for (var t = 0; t <= ticks; t++) {
      var v = minV + ((maxV - minV) * t) / ticks;
      var y = yAt(v);
      svg.appendChild(svgEl('line', { x1: pad.left, x2: width - pad.right, y1: y, y2: y, class: 'chart-grid-line' }));
      var label = svgEl('text', { x: pad.left - 8, y: y + 4, class: 'chart-axis-label', 'text-anchor': 'end' });
      label.textContent = fmt(v, axisDecimals);
      svg.appendChild(label);
    }
    svg.appendChild(svgEl('line', { x1: pad.left, x2: pad.left, y1: pad.top, y2: height - pad.bottom, class: 'chart-axis-line' }));
    svg.appendChild(svgEl('line', { x1: pad.left, x2: width - pad.right, y1: height - pad.bottom, y2: height - pad.bottom, class: 'chart-axis-line' }));

    // Narrow (portrait) charts only have room for the two endpoint dates.
    var xTicks = options.xTickCount === 2
      ? (dates.length > 1 ? [0, dates.length - 1] : [0])
      : [0, Math.floor((dates.length - 1) / 2), dates.length - 1];
    xTicks = xTicks.filter(function (value, i, all) { return all.indexOf(value) === i; });
    xTicks.forEach(function (i, idx) {
      var anchor = idx === 0 ? 'start' : (idx === xTicks.length - 1 ? 'end' : 'middle');
      var label = svgEl('text', { x: xAt(i), y: height - pad.bottom + 18, class: 'chart-axis-label', 'text-anchor': anchor });
      label.textContent = dates[i];
      svg.appendChild(label);
    });

    var drawn = [];
    seriesList.forEach(function (series) {
      var points = [];
      dates.forEach(function (d, i) {
        var v = valueAt(series, d);
        if (v !== null) points.push({ x: xAt(i), y: yAt(v), date: d, value: v });
      });
      if (!points.length) return;
      // Daily OTPI gaps are separate segments, including days absent from
      // every lab. A visual line must not invent unobserved daily prices.
      function startsSegment(i) {
        return i === 0 || (options.breakDailyGaps && addDaysISO(points[i - 1].date, 1) !== points[i].date);
      }
      var pathData = points.map(function (p, i) {
        return (startsSegment(i) ? 'M' : 'L') + p.x.toFixed(2) + ',' + p.y.toFixed(2);
      }).join(' ');
      svg.appendChild(svgEl('path', { d: pathData, class: 'chart-series-path', style: 'stroke:' + series.color }));
      // 2026-12-14 用户要求点再小一点：两周以内（如 7D）才逐日画小点，更长的只画线。
      // 最新一点始终留着；前后都断开的单日没有线可看，也必须留点。
      var last = points.length - 1;
      var sparse = points.length <= 14;
      points.forEach(function (p, i) {
        var alone = startsSegment(i) && (i === last || startsSegment(i + 1));
        var circle = svgEl('circle', {
          cx: p.x, cy: p.y, r: i === last ? 2.4 : 1.8, style: 'fill:' + series.color,
          class: 'chart-point' + (sparse || alone || i === last ? ' is-marked' : ''),
          tabindex: '0', role: 'img', 'aria-label': series.label + '：' + p.date + ' = ' + fmt(p.value, decimals),
        });
        circle.addEventListener('focus', function () { showPoint(circle); });
        circle.addEventListener('blur', clearPoint);
        svg.appendChild(circle);
        drawn.push({ x: p.x, y: p.y, circle: circle });
      });
    });
    // The whole plot is the target, since most points are not drawn: nearest
    // date first, then the nearest series on that date.
    function reveal(event) {
      var rect = svg.getBoundingClientRect();
      var x = (event.clientX - rect.left) * width / rect.width, y = (event.clientY - rect.top) * height / rect.height;
      showPoint(drawn.reduce(function (a, b) {
        return (Math.abs(b.x - x) - Math.abs(a.x - x) || Math.abs(b.y - y) - Math.abs(a.y - y)) < 0 ? b : a;
      }).circle);
    }
    if (drawn.length) {
      // Only devices that really hover: after a tap, Safari replays a mouse move
      // at the old spot when the page scrolls, which would reopen the reading.
      svg.addEventListener('pointermove', function (event) {
        if (event.pointerType !== 'touch' && window.matchMedia('(hover: hover)').matches) reveal(event);
      });
      svg.addEventListener('click', reveal);  // taps; a finger swipe still scrolls the strip
      svg.addEventListener('pointerleave', clearPoint);
    }

    container.appendChild(svg);
  }

  // Comparison overview: pure model and markup
  // Separate from the existing small multiples and OTPI. Only these exact
  // public-schema identities may enter the comparison; metadata is not data.
  var COMPARISON_BASE = '2026-09-19';
  var COMPARISON_BASES = { '2026-09-19': '共同可用基期', '2026-05-31': '原图基期' };
  var COMPARISON_START = '2026-01-01';
  var COMPARISON_END = '2026-12-31';
  var COMPARISON_DAY = 86400000;
  var COMPARISON_SERIES = [
    { key: 'expenditure', block: 'token', label: 'Token 综合支出', axis: 'left', color: '#111111' },
    // 2026-12-11：H100/B200 两条改用 Ornn 日度结算指数（B200、H200），B300 仍用 Silicon Data（Ornn 无 B300）
    { key: 'ornn_b200', block: 'ornn', sourceKey: 'b200', model: 'B200', label: 'Ornn B200', axis: 'right', color: '#d62828' },
    { key: 'ornn_h200', block: 'ornn', sourceKey: 'h200', model: 'H200', label: 'Ornn H200', axis: 'right', color: '#2463c5' },
    { key: 'neo_b300', block: 'gpu', model: 'B300', label: 'Neo-cloud B300', axis: 'right', color: '#8b5a2b' }
  ];

  function comparisonDate(date) {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    var ms = Date.parse(date + 'T00:00:00Z');
    return isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === date;
  }

  function comparisonPositive(value) { return typeof value === 'number' && isFinite(value) && value > 0; }

  function buildComparison(doc, baseDate) {
    baseDate = baseDate === undefined ? COMPARISON_BASE : baseDate;
    if (!Object.prototype.hasOwnProperty.call(COMPARISON_BASES, baseDate)) throw new Error('Invalid comparison baseline');
    doc = doc || {};
    var series = COMPARISON_SERIES.map(function (identity) {
      var s = Object.assign({}, identity, { baseDate: baseDate, base: null, latest: null, change: null, points: [], status: 'missing-series' });
      var block = doc[identity.block];
      if (!block || !Array.isArray(block.series)) return s;
      var sourceKey = identity.sourceKey || s.key;
      var matches = block.series.filter(function (item) { return item && item.key === sourceKey; });
      if (matches.length !== 1) { s.status = matches.length ? 'invalid-identity' : 'missing-series'; return s; }
      var source = matches[0];
      if (block.unit !== (s.axis === 'left' ? 'USD/1M tokens' : 'USD/GPU-hour') ||
          (s.axis === 'right' && (identity.block === 'ornn' ? source.label !== s.model : (source.group !== 'neo' || source.model !== s.model)))) {
        s.status = 'invalid-identity'; return s;
      }
      var observations = Array.isArray(source.observations) ? source.observations : [];
      // Group BEFORE filtering values: even identical duplicate base rows are
      // ambiguous. Invalid and duplicate non-base days remain daily gaps.
      var days = Object.create(null);
      observations.forEach(function (o) {
        if (o && comparisonDate(o.date)) (days[o.date] || (days[o.date] = [])).push(o);
      });
      var actual = Object.keys(days).sort().filter(function (date) {
        return date >= COMPARISON_START && date <= COMPARISON_END && days[date].length === 1 && comparisonPositive(days[date][0].value);
      }).map(function (date) { return { date: date, raw: days[date][0].value, value: null }; });
      s.latest = actual.length ? Object.assign({}, actual[actual.length - 1]) : null;
      if (s.axis === 'right') {
        var baseRows = days[baseDate] || [];
        if (!baseRows.length) { s.status = 'missing-base'; return s; }
        if (baseRows.length !== 1) { s.status = 'duplicate-base'; return s; }
        if (!comparisonPositive(baseRows[0].value)) { s.status = 'invalid-base'; return s; }
        s.base = baseRows[0].value;
      }
      s.points = actual.map(function (p) {
        return { date: p.date, raw: p.raw, value: s.axis === 'left' ? p.raw : p.raw / s.base * 100 };
      });
      if (s.points.some(function (p) { return !comparisonPositive(p.value); })) {
        s.points = []; s.status = 'invalid-index'; return s;
      }
      s.latest = s.points.length ? s.points[s.points.length - 1] : null;
      s.status = s.latest ? 'ok' : 'no-data';
      if (s.latest && s.axis === 'right') s.change = s.latest.value - 100;
      return s;
    });
    var end = baseDate; // Keep the exact baseline marker in empty/early windows.
    series.forEach(function (s) { if (s.latest && s.latest.date > end) end = s.latest.date; });
    return { baseDate: baseDate, baseLabel: COMPARISON_BASES[baseDate], start: COMPARISON_START, end: end, series: series };
  }

  function comparisonEscape(value) {
    return String(value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // Legend = colour swatch + index name only. Prices, dates and axis sides are
  // carried by the axes and the point tooltips; a series without valid data
  // stays listed but disabled (dashed) instead of carrying explanatory copy.
  function comparisonLegend(model) {
    return model.series.map(function (s) {
      var available = s.status === 'ok';
      return '<button type="button" class="comparison-toggle" data-comparison-key="' + s.key + '"' +
        (available ? ' aria-pressed="true"' : ' disabled aria-pressed="false"') + ' style="--comparison-color:' + s.color + '">' +
        '<span class="comparison-swatch" aria-hidden="true"></span><span class="comparison-label">' + comparisonEscape(s.label) + '</span></button>';
    }).join('');
  }

  function toggleComparison(model, visible, key) {
    var s = model.series.find(function (item) { return item.key === key; });
    if (!s || s.status !== 'ok') return false;
    visible[key] = !visible[key];
    return true;
  }

  // Axis text is laid out before the webfont may have loaded, so widths use a
  // deliberately generous per-glyph estimate (Montserrat / PingFang metrics).
  function comparisonTextWidth(label, size) {
    var em = 0;
    String(label).split('').forEach(function (ch) {
      var code = ch.charCodeAt(0); // >= 0x2E80: CJK and full-width forms; 0xB7: middle dot
      em += code >= 0x2e80 ? 1.02 : ch === '1' ? 0.42 : /\d/.test(ch) ? 0.7 :
        /[A-Z]/.test(ch) ? 0.8 : /[a-z]/.test(ch) ? 0.64 : /[\s.,:]/.test(ch) || code === 0xb7 ? 0.32 : ch === '-' ? 0.45 : 0.62;
    });
    return em * size;
  }

  // Geometry is computed at the chart's real CSS-pixel width (1 SVG unit =
  // 1 px), so the full date extent and both value axes always fit the
  // container: no horizontal scroll, no crop, no scaled-down text. Value
  // domains and tick values are unchanged; wide charts keep the original
  // 884:312 plot aspect, phones get a squarer plot, stacked axis titles and
  // MM-DD dates.
  function comparisonGeometry(model, width) {
    width = Math.max(240, width || 1040);
    var compact = width < 560, font = compact ? 11 : 12, gap = compact ? 5 : 10, count = compact ? 3 : 5;  // 手机图变矮，刻度减到 4 个
    function domain(axis) {
      var values = axis === 'right' ? [100] : [];
      model.series.forEach(function (s) { if (s.axis === axis) s.points.forEach(function (p) { values.push(p.value); }); });
      var low = values.length ? Math.min.apply(null, values) : 0;
      var high = values.length ? Math.max.apply(null, values) : 1;
      var pad = (high - low) * 0.1 || Math.abs(high) * 0.1 || 1;
      var d = { min: Math.max(0, low - pad), max: high + pad, ticks: [] };
      for (var t = 0; t <= count; t++) d.ticks.push(String(Number((d.min + (d.max - d.min) * t / count).toPrecision(4))));
      d.labelWidth = Math.max.apply(null, d.ticks.map(function (label) { return comparisonTextWidth(label, font); }));
      return d;
    }
    var left = domain('left'), right = domain('right');
    var plotLeft = Math.ceil(left.labelWidth + gap + 2);
    var plotRight = width - Math.ceil(right.labelWidth + gap + 2);
    var plotW = plotRight - plotLeft;
    var titleLeft = '左轴 · USD / 1M tokens';
    var titleRight = '右轴 · GPU 指数（' + model.baseDate + ' = 100）';
    var lineH = font + 6, titleY = font + 4;
    // 2026-12-11 用户要求删掉右轴标题文字，只留左轴标题一行
    var titleRightY = titleY;
    var baseY = titleRightY + lineH, top = baseY + 8;
    // 2026-12-08：手机也用电脑上的 884:312 宽高比，不再改成近似方图
    var plotH = Math.round(Math.max(compact ? 80 : 220, plotW * 312 / 884));
    var bottom = top + plotH;
    function scale(d) { d.y = function (v) { return bottom - (v - d.min) / (d.max - d.min) * plotH; }; return d; }
    var t0 = Date.parse(model.start), span = Date.parse(model.end) - t0;
    function x(date) { return plotLeft + (Date.parse(date) - t0) / span * plotW; }
    function dateText(date) { return compact ? date.slice(5) : date; }
    function label(date, anchor, at) {
      var text = dateText(date), w = comparisonTextWidth(text, font);
      var l = anchor === 'start' ? at : anchor === 'end' ? at - w : at - w / 2;
      return { text: text, x: at, anchor: anchor, l: l, r: l + w };
    }
    // X ticks: the first and last real dates always; month starts in between
    // at the smallest regular step whose labels clear each other. Only a month
    // that would crowd the final date label is dropped.
    var minGap = compact ? 6 : 14, first = label(model.start, 'start', plotLeft), last = label(model.end, 'end', plotRight);
    var xTicks = [first];
    [1, 2, 3, 4, 6].some(function (step) {
      var ticks = [first];
      for (var m = 1 + step; m <= 12; m += step) {
        var date = model.start.slice(0, 4) + '-' + (m < 10 ? '0' : '') + m + '-01';
        if (date >= model.end) break;
        var tick = label(date, 'middle', x(date));
        if (tick.l < ticks[ticks.length - 1].r + minGap) return false;
        if (tick.r > last.l - minGap) break;
        ticks.push(tick);
      }
      xTicks = ticks;
      return true;
    });
    xTicks.push(last);
    var baseText = dateText(model.baseDate), baseW = comparisonTextWidth(baseText, font);
    return {
      width: width, height: bottom + font + 13, font: font, gap: gap, count: count,
      plotLeft: plotLeft, plotRight: plotRight, top: top, bottom: bottom,
      left: scale(left), right: scale(right), x: x, xTicks: xTicks, xTickY: bottom + font + 6,
      titleLeft: titleLeft, titleRight: titleRight, titleY: titleY, titleRightY: titleRightY,
      baseText: baseText, baseY: baseY,
      baseX: Math.min(Math.max(x(model.baseDate), baseW / 2 + 2), width - baseW / 2 - 2)
    };
  }

  function comparisonPointText(s, p) {
    return s.label + ' · ' + (s.axis === 'left' ? '左轴' : '右轴') + ' · ' + p.date + ' · ' + String(p.raw) +
      (s.axis === 'left' ? ' USD/1M tokens' : ' USD/GPU-hour · 指数 ' + p.value.toFixed(2) + '（' + s.baseDate + ' = 100）');
  }

  // Only the SVG: no status, readout or explanatory copy is emitted below it.
  // With every curve hidden the axes stay drawn and the legend shows the state.
  function comparisonMarkup(model, visible, width) {
    var g = comparisonGeometry(model, width);
    var selected = model.series.filter(function (s) { return s.status === 'ok' && visible[s.key]; });
    function n(v) { return Math.round(v * 100) / 100; }
    function text(x, y, label, anchor) {
      return '<text x="' + n(x) + '" y="' + n(y) + '" text-anchor="' + (anchor || 'start') + '" class="comparison-axis">' + comparisonEscape(label) + '</text>';
    }
    function line(x1, y1, x2, y2, cls) {
      return '<line x1="' + n(x1) + '" y1="' + n(y1) + '" x2="' + n(x2) + '" y2="' + n(y2) + '" class="' + cls + '"/>';
    }
    var tickShift = Math.round(g.font * 0.35);
    var html = '<svg viewBox="0 0 ' + n(g.width) + ' ' + g.height + '" width="' + n(g.width) + '" height="' + g.height + '" style="font-size:' + g.font + 'px" role="group" aria-label="2026 Token 与 GPU 双轴价格对照，两轴均为线性">' +
      '<title>Silicon Data Token 原始价格与 Neo-cloud GPU 基准指数</title>' +
      text(g.plotLeft, g.titleY, g.titleLeft);
    for (var t = 0; t <= g.count; t++) {
      var y = g.bottom - (g.bottom - g.top) * t / g.count;
      html += line(g.plotLeft, y, g.plotRight, y, 'comparison-grid') +
        text(g.plotLeft - g.gap, y + tickShift, g.left.ticks[t], 'end') +
        text(g.plotRight + g.gap, y + tickShift, g.right.ticks[t], 'start');
    }
    html += line(g.plotLeft, g.top, g.plotLeft, g.bottom, 'comparison-axis-line') + line(g.plotRight, g.top, g.plotRight, g.bottom, 'comparison-axis-line');
    g.xTicks.forEach(function (tick) { html += text(tick.x, g.xTickY, tick.text, tick.anchor); });
    var baseX = g.x(model.baseDate), index100 = g.right.y(100);
    html += line(baseX, g.top, baseX, g.bottom, 'comparison-base-date') + text(g.baseX, g.baseY, g.baseText, 'middle');
    html += line(g.plotLeft, index100, g.plotRight, index100, 'comparison-base-index');  // 2026-12-11 去掉“右轴 100”字样，只留虚线
    selected.forEach(function (s) {
      var axis = g[s.axis];
      var path = s.points.map(function (p, i) {
        var gap = i === 0 || Date.parse(p.date) - Date.parse(s.points[i - 1].date) !== COMPARISON_DAY;
        return (gap ? 'M' : 'L') + g.x(p.date).toFixed(2) + ',' + axis.y(p.value).toFixed(2);
      }).join(' ');
      html += '<path data-series="' + s.key + '" d="' + path + '" fill="none" stroke="' + s.color + '" class="comparison-path"/>';
      s.points.forEach(function (p, i) {
        var isolated = (i === 0 || Date.parse(p.date) - Date.parse(s.points[i - 1].date) !== COMPARISON_DAY) &&
          (i === s.points.length - 1 || Date.parse(s.points[i + 1].date) - Date.parse(p.date) !== COMPARISON_DAY);
        var tip = comparisonEscape(comparisonPointText(s, p));
        html += '<circle data-series="' + s.key + '" data-comparison-tip="' + tip + '" cx="' + g.x(p.date).toFixed(2) + '" cy="' + axis.y(p.value).toFixed(2) + '" r="5" fill="' + s.color + '" class="comparison-point' + (isolated ? ' comparison-isolated' : '') + '" tabindex="' + (i === 0 ? '0' : '-1') + '" role="img" aria-label="' + tip + '"><title>' + tip + '</title></circle>';
      });
    });
    return html + '</svg>';
  }

  // Comparison overview: DOM wiring
  function initComparison(doc) {
    var chart = document.getElementById('comparison-chart');
    var legend = document.getElementById('comparison-legend');
    if (!chart || !legend) return;
    var baseControl = document.getElementById('comparison-base');
    var model = null, visible = {}, drawnWidth = 0, frame = 0, tipText = '';
    // Drawn at the container's real width; a not-yet-laid-out panel uses a
    // viewport estimate and the ResizeObserver below redraws once it has a box.
    function render() {
      hideTooltip();
      drawnWidth = chart.getBoundingClientRect().width;
      chart.innerHTML = comparisonMarkup(model, visible, drawnWidth || Math.min(1164, (window.innerWidth || 1040) - 72));
    }
    function applyMode() {
      model = buildComparison(doc, baseControl && baseControl.value ? baseControl.value : COMPARISON_BASE);
      // An explicit mode selection restores every available curve.
      model.series.forEach(function (s) { visible[s.key] = s.status === 'ok'; });
      if (tooltipEl) tooltipEl.textContent = '';
      legend.innerHTML = comparisonLegend(model);
      render();
    }
    if (baseControl) {
      baseControl.value = COMPARISON_BASE;
      baseControl.addEventListener('change', applyMode);
    }
    legend.addEventListener('click', function (event) {
      var button = event.target.closest('[data-comparison-key]');
      if (!button || !toggleComparison(model, visible, button.getAttribute('data-comparison-key'))) return;
      button.setAttribute('aria-pressed', String(visible[button.getAttribute('data-comparison-key')]));
      render();
    });
    function showTip(point) {
      var text = point.getAttribute('data-comparison-tip');
      if (!tooltipEl || !text) return;
      var rect = point.getBoundingClientRect();
      tipText = text;
      showTooltip(rect.left + rect.width / 2, rect.top + rect.height / 2, text);
    }
    function ownsTip() { return !!tipText && !!tooltipEl && !tooltipEl.hidden && tooltipEl.textContent === tipText; }
    function reveal(event) {
      var point = event.target && event.target.closest ? event.target.closest('[data-comparison-tip]') : null;
      if (point) showTip(point);
    }
    chart.addEventListener('pointerover', reveal);
    chart.addEventListener('click', reveal);
    chart.addEventListener('focusin', reveal);
    chart.addEventListener('pointerout', hideTooltip);
    chart.addEventListener('focusout', hideTooltip);
    // A fixed tooltip must not float away from its point: on page scroll it
    // follows a keyboard-focused point that is still on screen, otherwise it
    // closes; a tap outside the chart closes it too (touch has no pointerout).
    window.addEventListener('scroll', function () {
      if (!ownsTip()) return;
      var active = document.activeElement;
      var rect = active && chart.contains(active) && active.getAttribute('data-comparison-tip') === tipText ? active.getBoundingClientRect() : null;
      if (rect && rect.bottom > 0 && rect.top < window.innerHeight) showTip(active);
      else hideTooltip();
    }, { passive: true });
    document.addEventListener('pointerdown', function (event) {
      if (ownsTip() && !chart.contains(event.target)) hideTooltip();
    });
    function redraw() {
      frame = 0;
      var width = chart.getBoundingClientRect().width;
      if (width > 0 && Math.abs(width - drawnWidth) > 0.5) render();
    }
    function scheduleRedraw() { if (!frame) frame = window.requestAnimationFrame(redraw); }
    // Width-only redraws: the SVG's own height change cannot loop, and a
    // hidden panel (width 0) waits until it is shown.
    if (window.ResizeObserver) new ResizeObserver(scheduleRedraw).observe(chart);
    else window.addEventListener('resize', scheduleRedraw);
    chart.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') { hideTooltip(); return; }
      var point = event.target.closest('[data-comparison-tip]');
      if (!point || ['ArrowLeft', 'ArrowRight', 'Home', 'End'].indexOf(event.key) === -1) return;
      event.preventDefault();
      var points = qsa('[data-comparison-tip]', chart).filter(function (p) { return p.getAttribute('data-series') === point.getAttribute('data-series'); });
      var index = points.indexOf(point);
      var next = event.key === 'Home' ? 0 : event.key === 'End' ? points.length - 1 : index + (event.key === 'ArrowRight' ? 1 : -1);
      next = Math.max(0, Math.min(points.length - 1, next));
      point.setAttribute('tabindex', '-1');
      points[next].setAttribute('tabindex', '0');
      points[next].focus();
    });
    applyMode();
  }
  // Comparison overview: end

  // ── toggle / range controls ──────────────────────────────────────────────
  function buildToggle(container, items, onChange) {
    container.textContent = '';
    var state = {};
    items.forEach(function (item) { state[item.key] = true; });
    items.forEach(function (item) {
      var btn = el('button', { type: 'button', class: 'toggle-btn', 'aria-pressed': 'true', style: '--swatch-color:' + item.color });
      btn.appendChild(el('span', { class: 'toggle-btn__swatch', 'aria-hidden': 'true' }));
      btn.appendChild(el('span', { text: item.label }));
      btn.addEventListener('click', function () {
        state[item.key] = !state[item.key];
        btn.setAttribute('aria-pressed', String(state[item.key]));
        onChange(state);
      });
      container.appendChild(btn);
    });
    return state;
  }

  function wireRangeControl(scope, onChange) {
    var buttons = qsa('.range-btn', scope);
    var active = buttons.filter(function (b) { return b.classList.contains('is-active'); })[0];
    var current = active ? active.getAttribute('data-range') : 'all';
    buttons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        buttons.forEach(function (b) { b.classList.remove('is-active'); });
        btn.classList.add('is-active');
        current = btn.getAttribute('data-range');
        onChange(current);
      });
    });
    return function () { return current; };
  }

  // ── token section ─────────────────────────────────────────────────────
  var TOKEN_LABELS = { expenditure: '综合', open_expenditure: '开放权重', closed_expenditure: '闭源' };
  // Portrait 2:3 viewBox keeps the three-card trend view readable without
  // visually exaggerating small moves as much as the earlier 1:2 layout.
  var TOKEN_CHART_W = 400, TOKEN_CHART_H = 600;

  function initToken(doc) {
    var block = doc.token;
    var section = document.getElementById('token');
    var kpiRow = document.getElementById('token-kpis');
    var chartEl = document.getElementById('token-chart');
    var caption = document.getElementById('token-caption');
    var toggleContainer = document.getElementById('token-toggles');
    var startInput = document.getElementById('token-date-start');
    var endInput = document.getElementById('token-date-end');
    var dateError = document.getElementById('token-date-error');
    var customRange = null;
    var datasetDates = unionDates(block.series);
    var minDate = datasetDates[0], maxDate = datasetDates[datasetDates.length - 1];
    var lastChartWidth = 0;
    [startInput, endInput].forEach(function (input, i) {
      if (datasetDates.length) {
        input.min = minDate;
        input.max = maxDate;
        input.value = i === 0 ? minDate : maxDate;
      }
    });

    function clearDateError() {
      dateError.hidden = true;
      dateError.textContent = '';
      startInput.removeAttribute('aria-invalid');
      endInput.removeAttribute('aria-invalid');
    }

    document.getElementById('token-date-apply').addEventListener('click', function () {
      var start = startInput.value, end = endInput.value;
      var error = !start || !end ? '请填写开始日期和结束日期。'
        : start > end ? '开始日期不能晚于结束日期。'
        : !datasetDates.length ? 'Token 暂无可选观测日期。'
        : start < minDate || end > maxDate ? '请选择 ' + minDate + ' 至 ' + maxDate + ' 内的日期。' : '';
      if (error) {
        dateError.textContent = error;
        dateError.hidden = false;
        startInput.setAttribute('aria-invalid', 'true');
        endInput.setAttribute('aria-invalid', 'true');
        return;
      }
      clearDateError();
      customRange = { start: start, end: end };
      qsa('.range-control .range-btn', section).forEach(function (btn) { btn.classList.remove('is-active'); });
      rerenderChart();
    });

    var items = block.series.map(function (s) {
      return { key: s.key, label: TOKEN_LABELS[s.key] || s.label_zh, color: 'var(--series-token-' + s.key + ')' };
    });
    var visibleState = buildToggle(toggleContainer, items, rerenderChart);
    function syncDateInputs(range) {
      if (!datasetDates.length) return;
      var days = RANGE_DAYS[range];
      var start = days ? addDaysISO(maxDate, -(days - 1)) : minDate;
      startInput.value = start < minDate ? minDate : start;
      endInput.value = maxDate;
    }
    var rangeGetter = wireRangeControl(qs('.range-control', section), function (r) {
      customRange = null;
      clearDateError();
      syncDateInputs(r);
      rerenderChart();
    });
    syncDateInputs(rangeGetter());

    function visibleSeries() {
      return block.series.filter(function (s) { return visibleState[s.key]; }).map(function (s) {
        return {
          key: s.key,
          label: TOKEN_LABELS[s.key] || s.label_zh,
          color: 'var(--series-token-' + s.key + ')',
          observations: customRange ? s.observations.filter(function (o) {
            return o.date >= customRange.start && o.date <= customRange.end;
          }) : sliceByRange(s.observations, rangeGetter()),
        };
      });
    }

    // One card per visible series — a hidden series drops its whole card, and
    // each card scales to its own values instead of a shared y-domain.
    function rerenderChart() {
      var seriesList = visibleSeries();
      var single = seriesList.length === 1;
      section.classList.toggle('is-single', single);
      lastChartWidth = chartEl.getBoundingClientRect().width;
      chartEl.textContent = '';
      if (!seriesList.length) {
        chartEl.appendChild(el('p', { class: 'loading-copy', text: '当前筛选下暂无可绘制的数据。' }));
      }
      seriesList.forEach(function (series) {
        var plot = el('div', { class: 'token-chart-card__plot' });
        chartEl.appendChild(el('div', { class: 'token-chart-card' }, [
          el('h3', { class: 'token-chart-card__title', text: series.label }),
          plot,
        ]));
        var chartOptions = {
          decimals: 4,
          width: TOKEN_CHART_W, height: TOKEN_CHART_H,
          pad: { top: 14, right: 16, bottom: 34, left: 52 },
          yTicks: 6,
          xTickCount: 2,
          ariaLabel: 'Token ' + series.label + '支出指数走势图',
        };
        if (single) {
          // Match SVG units to rendered pixels: labels stay legible without
          // stretching the portrait viewBox. Hidden sections are measured later.
          var rect = plot.getBoundingClientRect();
          chartOptions.width = rect.width || TOKEN_CHART_W;
          chartOptions.height = rect.height || 340;
        }
        renderLineChart(plot, [series], chartOptions);
      });
      var dates = unionDates(seriesList);
      caption.textContent = dates.length
        ? (dates[0] + ' ~ ' + dates[dates.length - 1] + '，' + dates.length + ' 个观测日')
        : '当前筛选下暂无数据';
      if (customRange) {
        caption.textContent = '所选范围：' + customRange.start + ' ~ ' + customRange.end +
          '；实际观测：' + caption.textContent;
      }
    }

    function renderKpis() {
      kpiRow.textContent = '';
      if (!block.latest) {
        kpiRow.appendChild(el('p', { class: 'error-copy', text: 'Token 历史暂无成功观测。' }));
        return;
      }
      block.series.forEach(function (s) {
        var key = s.key;
        var meta = (s.latest ? s.latest.date : '暂无观测') + (block.freshness.stale ? '（滞后 ' + block.freshness.lag_days + ' 天）' : '');
        var tile = el('div', { class: 'kpi-tile' }, [
          el('p', { class: 'kpi-tile__label', text: TOKEN_LABELS[key] }),
          el('p', { class: 'kpi-tile__value', text: fmt(s.latest && s.latest.value, 4) }),
          el('p', { class: 'kpi-tile__meta', text: meta }),
        ]);
        kpiRow.appendChild(tile);
      });
    }

    renderKpis();
    rerenderChart();
    // Observe the stable row, not replaced SVGs; height-only notifications and
    // gated/hidden sections must not cause a render loop.
    if (window.ResizeObserver) {
      var resizeObserver = new ResizeObserver(function () {
        var width = chartEl.getBoundingClientRect().width;
        if (!section.hidden && section.classList.contains('is-single') && width > 0 && Math.abs(width - lastChartWidth) > 0.5) {
          rerenderChart();
        }
      });
      resizeObserver.observe(chartEl);
    }
  }

  // ── gpu section ───────────────────────────────────────────────────────
  // Bare accelerator names: the group is already named by the active group
  // button, so repeating "Neo-cloud" on all five card titles adds no signal.
  var GPU_MODEL_LABELS = {
    neo_h100: 'H100', neo_a100: 'A100', neo_h200: 'H200', neo_b200: 'B200', neo_mi300x: 'MI300X',
    hyper_h100: 'H100', hyper_a100: 'A100', neo_b300: 'B300',
  };
  var GPU_DISPLAY_ORDER = ['neo_b300', 'neo_b200', 'neo_h100', 'neo_a100', 'neo_h200', 'neo_mi300x', 'hyper_h100', 'hyper_a100'];
  function orderSeries(list, keys) {
    return list.slice().sort(function (a, b) {
      var ai = keys.indexOf(a.key), bi = keys.indexOf(b.key);
      return (ai < 0 ? keys.length : ai) - (bi < 0 ? keys.length : bi);
    });
  }
  // Portrait 2:3 small multiples, same ratio as the Token cards. All six
  // Neo-cloud cards fit one desktop row; each is drawn alone so it owns its y-domain, which the shared
  // wide chart flattened into near-straight lines.
  var GPU_CHART_W = 240, GPU_CHART_H = 360;

  function initGpu(doc) {
    var block = doc.gpu;
    var section = document.getElementById('gpu');
    var kpiRow = document.getElementById('gpu-kpis');
    var chartEl = document.getElementById('gpu-chart');
    var caption = document.getElementById('gpu-caption');
    var toggleContainer = document.getElementById('gpu-toggles');
    var groupButtons = qsa('.group-btn', section);
    var currentGroup = 'neo';
    var visibleState = {};

    var rangeGetter = wireRangeControl(qs('.controls', section), rerenderChart);

    function seriesForGroup(group) {
      return orderSeries(block.series.filter(function (s) { return s.group === group; }), GPU_DISPLAY_ORDER);
    }

    function buildToggles() {
      var items = seriesForGroup(currentGroup).map(function (s) {
        return { key: s.key, label: s.label_zh, color: 'var(--series-gpu-' + s.key + ')' };
      });
      visibleState = buildToggle(toggleContainer, items, rerenderChart);
    }

    function visibleSeries() {
      return seriesForGroup(currentGroup).filter(function (s) { return visibleState[s.key]; }).map(function (s) {
        return {
          key: s.key,
          label: s.label_zh,
          short: GPU_MODEL_LABELS[s.key] || s.label_zh,
          color: 'var(--series-gpu-' + s.key + ')',
          observations: sliceByRange(s.observations, rangeGetter()),
        };
      });
    }

    // One card per visible series — a hidden series drops its whole card, and
    // each card scales to its own values instead of a shared y-domain.
    function rerenderChart() {
      var seriesList = visibleSeries();
      chartEl.textContent = '';
      chartEl.setAttribute('data-group', currentGroup);
      if (!seriesList.length) {
        chartEl.appendChild(el('p', { class: 'loading-copy', text: '当前筛选下暂无可绘制的数据。' }));
      }
      seriesList.forEach(function (series) {
        var plot = el('div', { class: 'gpu-chart-card__plot' });
        chartEl.appendChild(el('div', { class: 'gpu-chart-card' }, [
          el('h3', { class: 'gpu-chart-card__title', text: series.short }),
          plot,
        ]));
        renderLineChart(plot, [series], {
          decimals: 2,
          axisDecimals: 3,
          width: GPU_CHART_W, height: GPU_CHART_H,
          pad: { top: 12, right: 14, bottom: 32, left: 42 },
          yTicks: 5,
          xTickCount: 2,
          ariaLabel: series.label + ' 租赁基准指数走势图',
        });
      });
      var dates = unionDates(seriesList);
      caption.textContent = dates.length
        ? (dates[0] + ' ~ ' + dates[dates.length - 1] + '，' + dates.length + ' 个观测日')
        : '当前筛选下暂无数据';
    }

    function renderKpis() {
      kpiRow.textContent = '';
      if (!block.latest) {
        kpiRow.appendChild(el('p', { class: 'error-copy', text: 'GPU 历史暂无成功观测。' }));
        return;
      }
      seriesForGroup(currentGroup).forEach(function (s) {
        var tile = el('div', { class: 'kpi-tile' }, [
          el('p', { class: 'kpi-tile__label', text: s.label_zh }),
          el('p', { class: 'kpi-tile__value', text: fmt(s.latest && s.latest.value, 2) }),
          el('p', { class: 'kpi-tile__meta', text: s.latest ? s.latest.date : '暂无观测' }),
        ]);
        kpiRow.appendChild(tile);
      });
    }


    function setGroup(group) {
      currentGroup = group;
      groupButtons.forEach(function (b) {
        var active = b.getAttribute('data-group') === group;
        b.classList.toggle('is-active', active);
      });
      buildToggles();
      renderKpis();
      rerenderChart();
    }

    groupButtons.forEach(function (b) {
      b.addEventListener('click', function () { setGroup(b.getAttribute('data-group')); });
    });

    setGroup('neo');
  }

  // ── shared status labels (ok/stale/partial/failed/unknown) ─────────────
  var STATUS_LABELS = {
    ok: '正常',
    stale: '陈旧（最近观测滞后）',
    partial: '部分来源未更新，含明确标记的历史报价',
    failed: '采集失败，展示的是历史数据',
    unknown: '状态未知',
  };
  // 报价表对外显示：短产品名、中文计费方式、只留日期
  function rateProduct(o) {
    var m = String(o.product || '').match(/\b(N[A-Z][A-Za-z0-9]*v\d+)\b/);
    if (m) return m[1] + ' 虚拟机';
    return o.tier ? o.tier + ' Pod' : (o.product || '—');
  }
  // 报价正常时不显示状态字，只有获取失败、沿用历史报价等情况才标出来
  function rateIsOk(o) { return !o.provider_status || o.provider_status === 'ok'; }
  function rateContract(o) { return ({ 'on-demand': '按需', spot: '竞价', reserved: '预留' })[o.contract] || o.contract || '—'; }
  function rateDay(o) { return String(o.last_seen_at_utc || o.observation_date || '').slice(0, 10) || '—'; }

  function statusLabel(status) { return STATUS_LABELS[status] || STATUS_LABELS.unknown; }
  function statusClass(status) { return 'is-' + (STATUS_LABELS[status] ? status : 'unknown'); }

  function rateStatusLabel(o) {
    var labels = { ok: '正常', failed: '获取失败', empty: '无新报价', unknown: '状态未知' };
    return (labels[o.provider_status] || labels.unknown) + (o.retained_history ? ' · 历史报价（保留）' : '');
  }

  // ── rates section ─────────────────────────────────────────────────────
  function initRates(doc) {
    var block = doc.rates;
    var overall = doc.status && doc.status.rates_overall;
    var statusEl = document.getElementById('rates-status');
    if (statusEl) {
      statusEl.textContent = '目录报价状态：' + statusLabel(overall) +
        (block.freshness && block.freshness.latest_date
          ? '（最近观测 ' + block.freshness.latest_date + '，滞后 ' + block.freshness.lag_days + ' 天，共 ' + block.coverage.count + ' 条）'
          : '');
      statusEl.className = 'panel__status ' + statusClass(overall);
    }
    var cardsEl = document.getElementById('rates-cards');
    var tableBody = qs('#rates-table tbody');
    var providerFilter = document.getElementById('rates-provider-filter');
    var gpuFilter = document.getElementById('rates-gpu-filter');

    uniqueSorted(block.observations.map(function (o) { return o.provider; })).forEach(function (p) {
      providerFilter.appendChild(el('option', { value: p, text: p }));
    });
    uniqueSorted(block.observations.map(function (o) { return o.gpu_model; })).forEach(function (m) {
      gpuFilter.appendChild(el('option', { value: m, text: m }));
    });

    function currentRows() {
      return block.observations.filter(function (o) {
        return (providerFilter.value === 'all' || o.provider === providerFilter.value) &&
          (gpuFilter.value === 'all' || o.gpu_model === gpuFilter.value);
      });
    }

    function render() {
      var rows = currentRows();
      cardsEl.textContent = '';
      tableBody.textContent = '';
      if (!rows.length) {
        cardsEl.appendChild(el('p', { class: 'loading-copy', text: '当前筛选下暂无目录报价。' }));
        tableBody.appendChild(el('tr', {}, [el('td', { colspan: '7', text: '当前筛选下暂无目录报价。' })]));
        return;
      }
      rows.forEach(function (o) {
        var dl = el('dl');
        [
          ['产品', rateProduct(o)],
          ['计费', rateContract(o)],
          ['USD/GPU·小时', fmt(o.usd_per_gpu_hour, 2)],
          ['确认日期', rateDay(o)],
        ].concat(rateIsOk(o) ? [] : [['来源状态', rateStatusLabel(o)]]).forEach(function (pair) {
          dl.appendChild(el('dt', { text: pair[0] }));
          dl.appendChild(el('dd', { text: pair[1] }));
        });
        var sourceLine = el('p', { class: 'source-line' }, [
          document.createTextNode('来源：'),
          el('a', { href: o.source_url, text: '原始来源' }),
        ]);
        cardsEl.appendChild(el('article', { class: 'rate-card' }, [
          el('h3', { text: o.provider + ' · ' + o.gpu_variant }),
          dl,
          sourceLine,
        ]));

        var tr = el('tr', {}, [
          el('td', { text: o.provider + (rateIsOk(o) ? '' : ' · ' + rateStatusLabel(o)) }),
          el('td', { text: o.gpu_variant }),
          el('td', { text: fmt(o.usd_per_gpu_hour, 2) }),
          el('td', { text: rateProduct(o) }),
          el('td', { text: rateContract(o) }),
          el('td', { text: rateDay(o) }),
        ]);
        var linkTd = el('td', {}, [el('a', { href: o.source_url, text: '原始来源' })]);
        tr.appendChild(linkTd);
        tableBody.appendChild(tr);
      });
    }

    providerFilter.addEventListener('change', render);
    gpuFilter.addEventListener('change', render);
    render();
  }

  // ── runtime status (page bottom) ──────────────────────────────────────
  var ORNN_CHART_W = 240, ORNN_CHART_H = 360;
  var ORNN_DISPLAY_ORDER = ['b200', 'h200', 'rtx_5090', 'h100_sxm', 'a100_sxm4'];  // 2026-12-08 用户定序
  function initOrnn(doc) {
    var block = doc.ornn;
    var series = orderSeries(block.series, ORNN_DISPLAY_ORDER);
    var section = document.getElementById('ornn');
    var chartEl = document.getElementById('ornn-chart');
    var caption = document.getElementById('ornn-caption');
    var kpis = document.getElementById('ornn-kpis');
    var status = doc.status.ornn.status;
    var freshness = block.freshness;
    var statusEl = document.getElementById('ornn-status');
    statusEl.textContent = statusLabel(status) + (freshness.latest_date ? ' · 最近观测 ' + freshness.latest_date + ' · 滞后 ' + freshness.lag_days + ' 天' : ' · 暂无观测');
    statusEl.className = 'panel__status ' + statusClass(status === 'failed' ? status : freshness.stale ? 'stale' : status);
    var rangeGetter = wireRangeControl(qs('.controls', section), render);
    var visible = buildToggle(document.getElementById('ornn-toggles'), series.map(function (s) {
      return { key: s.key, label: s.label, color: 'var(--series-ornn-' + s.key + ')' };
    }), render);
    kpis.textContent = '';
    series.forEach(function (s) {
      kpis.appendChild(el('div', { class: 'kpi-tile' }, [
        el('p', { class: 'kpi-tile__label', text: s.label }),
        el('p', { class: 'kpi-tile__value', text: fmt(s.latest && s.latest.value, 2) }),
        el('p', { class: 'kpi-tile__meta', text: s.latest ? s.latest.date : '暂无观测' }),
      ]));
    });
    function render() {
      chartEl.textContent = '';
      var selected = series.filter(function (s) { return visible[s.key]; }).map(function (s) {
        return { key: s.key, label: s.label, color: 'var(--series-ornn-' + s.key + ')', observations: sliceByRange(s.observations, rangeGetter()) };
      });
      selected.forEach(function (series) {
        var plot = el('div', { class: 'ornn-chart-card__plot' });
        chartEl.appendChild(el('div', { class: 'ornn-chart-card' }, [el('h3', { class: 'ornn-chart-card__title', text: series.label }), plot]));
        renderLineChart(plot, [series], {
          decimals: 2, axisDecimals: 3, width: ORNN_CHART_W, height: ORNN_CHART_H,
          pad: { top: 12, right: 14, bottom: 32, left: 42 }, yTicks: 5, xTickCount: 2,
          ariaLabel: 'Ornn ' + series.label + ' 日度结算指数走势图',
        });
      });
      var dates = unionDates(selected);
      caption.textContent = dates.length ? dates[0] + ' ~ ' + dates[dates.length - 1] + '，' + dates.length + ' 个观测日' : '当前筛选下暂无数据';
    }
    render();
  }

  // ── Ornn OTPI helpers ─────────────────────────────────────────────────
  // Explicit publication mode supplies four whitelisted series through the
  // normal dashboard fetch, after the existing general visitor gate.
  var OTPI_DISPLAY_ORDER = ['anthropic', 'openai', 'google', 'deepseek'];
  var OTPI_FEATURED = 'anthropic';
  var OTPI_CHANGE_WINDOWS = [['7D', 7], ['30D', 30]];

  // Change against the settlement exactly `days` calendar days before the
  // series' own latest one; without that exact date there is no change.
  function exactChange(observations, days) {
    if (!observations.length) return null;
    var latest = observations[observations.length - 1];
    var baseDate = addDaysISO(latest.date, -days);
    for (var i = observations.length - 1; i >= 0 && observations[i].date >= baseDate; i--) {
      if (observations[i].date === baseDate && observations[i].value > 0) {
        return { base: observations[i], pct: (latest.value - observations[i].value) / observations[i].value };
      }
    }
    return null;
  }
  function formatChange(change) {
    return change ? (change.pct >= 0 ? '+' : '') + (change.pct * 100).toFixed(1) + '%' : '暂无';
  }
  // A failed last run or stale data must never read as fresh.
  function otpiStatusKey(status, freshness) {
    if (status === 'failed') return 'failed';
    if (freshness && freshness.stale) return 'stale';
    return STATUS_LABELS[status] ? status : 'unknown';
  }
  function lagBehind(blockLatest, seriesLatest) {
    return Math.round((Date.parse(blockLatest) - Date.parse(seriesLatest)) / 86400000);
  }

  function initOtpi(doc) {
    var block = doc.otpi;
    if (!block || !Array.isArray(block.series)) return;
    ['otpi', 'nav-otpi', 'method-otpi', 'footer-otpi'].forEach(function (id) {
      var node = document.getElementById(id);
      if (node) node.hidden = false;
    });
    var section = document.getElementById('otpi');
    if (section) {
      var controls = qs('.controls', section);
      if (controls && controls.parentNode) controls.parentNode.replaceChild(controls.cloneNode(true), controls);
    }
    var series = orderSeries(block.series, OTPI_DISPLAY_ORDER);
    var kpis = document.getElementById('otpi-kpis');
    var chartEl = document.getElementById('otpi-chart');
    var caption = document.getElementById('otpi-caption');
    var statusEl = document.getElementById('otpi-status');
    var collection = block.collection || {};
    var freshness = block.freshness || {};
    var key = otpiStatusKey(collection.status, freshness);
    var parts = [statusLabel(key), freshness.latest_date ? '最近结算日 ' + freshness.latest_date + ' · 滞后 ' + freshness.lag_days + ' 天' : '暂无结算值',
      '最近成功采集 ' + (collection.last_success_at_utc || '暂无')];
    if (collection.attempted_at_utc && collection.attempted_at_utc !== collection.last_success_at_utc) {
      parts.push('最近尝试 ' + collection.attempted_at_utc);
    }
    statusEl.textContent = parts.join(' · ');
    statusEl.className = 'panel__status ' + statusClass(key);

    kpis.textContent = '';
    series.forEach(function (s) {
      var featured = s.key === OTPI_FEATURED;
      var lag = s.latest && freshness.latest_date ? lagBehind(freshness.latest_date, s.latest.date) : 0;
      var tile = el('div', { class: featured ? 'kpi-tile is-featured' : 'kpi-tile' }, [
        el('p', { class: 'kpi-tile__label', text: s.label }),
        el('p', { class: 'kpi-tile__value-line' }, [
          el('span', { class: 'kpi-tile__value', text: fmt(s.latest && s.latest.value, 4) }),
          el('span', { class: 'kpi-tile__value-unit', text: 'USD/百万 Token' }),
        ]),
        el('p', { class: 'kpi-tile__meta', text: s.latest ? '结算日 ' + s.latest.date + (lag > 0 ? '（落后最新结算日 ' + lag + ' 天）' : '') : '暂无结算值' }),
        el('p', { class: 'otpi-kpi__changes' }, OTPI_CHANGE_WINDOWS.map(function (w) {
          return el('span', { text: w[0] + ' ' + formatChange(exactChange(s.observations, w[1])) });
        })),
      ]);
      kpis.appendChild(tile);
    });

    var rangeGetter = wireRangeControl(qs('.controls', section), render);
    var visible = buildToggle(document.getElementById('otpi-toggles'), series.map(function (s) {
      return { key: s.key, label: s.label, color: 'var(--series-otpi-' + s.key + ')' };
    }), render);
    function render() {
      chartEl.textContent = '';
      // One common date window anchored to the source's latest observation,
      // independent of legend selection; stale labs do not move the axis.
      var allDates = unionDates(series);
      var days = RANGE_DAYS[rangeGetter()];
      var cutoff = days && allDates.length ? addDaysISO(allDates[allDates.length - 1], -(days - 1)) : '';
      var selected = series.filter(function (s) { return visible[s.key]; }).map(function (s) {
        return { key: s.key, label: s.label, color: 'var(--series-otpi-' + s.key + ')',
          observations: s.observations.filter(function (o) { return !cutoff || o.date >= cutoff; }) };
      });
      var width = Math.max(280, Math.round(chartEl.clientWidth || Math.min(1000, (window.innerWidth || 960) - 64)));
      renderLineChart(chartEl, selected, {
        decimals: 4, axisDecimals: 4, width: width, height: width < 600 ? 300 : 360,
        pad: { top: 16, right: 12, bottom: 34, left: 66 }, yTicks: 4,
        xTickCount: width < 600 ? 2 : 3, breakDailyGaps: true,
        domainDates: allDates.filter(function (d) { return !cutoff || d >= cutoff; }),
        ariaLabel: 'Anthropic、OpenAI、Google、DeepSeek Token 价格指数；共享日期轴与 USD / 1M tokens 价格轴，未归一化',
      });
      var dates = unionDates(selected);
      caption.textContent = dates.length
        ? dates[0] + ' ~ ' + dates[dates.length - 1] + '，' + dates.length + ' 个结算日；单位 USD / 1M tokens。按当日实际付费模型结构加权，结构变化会带来跳动。'
        : '当前筛选下暂无数据';
    }
    window.addEventListener('resize', render);
    render();
  }

  function showOtpiFailure(err) {
    var statusEl = document.getElementById('otpi-status');
    if (!statusEl) return;
    statusEl.textContent = 'Ornn OTPI 渲染失败（' + (err && err.message ? err.message : '未知错误') + '）';
    statusEl.className = 'panel__status is-failed';
  }

  function statusCard(label, value, cls) {
    return el('div', { class: 'status-card' }, [
      el('p', { class: 'status-card__label', text: label }),
      el('p', { class: 'status-card__value' + (cls ? ' ' + cls : ''), text: value }),
    ]);
  }

  function initRuntimeStatus(doc) {
    var statusEl = document.getElementById('runtime-status');
    statusEl.textContent = '';
    statusEl.appendChild(statusCard('数据生成时间 (UTC)', doc.generated_at_utc));
    statusEl.appendChild(statusCard(
      'Token 新鲜度',
      doc.token.freshness.latest_date ? (doc.token.freshness.latest_date + ' · 滞后 ' + doc.token.freshness.lag_days + ' 天') : '暂无观测',
      doc.token.freshness.stale ? 'is-stale' : 'is-ok'
    ));
    // Series keep their own windows (B300 is collected apart from the wide
    // table), so report the stalest series: a fresh B300 must not mask the rest.
    var gpuLatest = doc.gpu.series.filter(function (s) { return s.latest; }).map(function (s) { return s.latest.date; }).sort()[0];
    var gpuLag = gpuLatest ? doc.gpu.freshness.lag_days + Math.round((Date.parse(doc.gpu.freshness.latest_date) - Date.parse(gpuLatest)) / 86400000) : null;
    statusEl.appendChild(statusCard(
      'GPU 新鲜度',
      gpuLatest ? (gpuLatest + ' · 滞后 ' + gpuLag + ' 天') : '暂无观测',
      !gpuLatest || gpuLag >= 4 ? 'is-stale' : 'is-ok'
    ));
    statusEl.appendChild(statusCard('Ornn GPU 新鲜度', doc.ornn.freshness.latest_date ? doc.ornn.freshness.latest_date + ' · 滞后 ' + doc.ornn.freshness.lag_days + ' 天 · ' + statusLabel(doc.status.ornn.status) : '暂无观测', statusClass(doc.status.ornn.status === 'failed' ? 'failed' : doc.ornn.freshness.stale ? 'stale' : doc.status.ornn.status)));
    if (doc.otpi && doc.otpi.freshness) {
      var otpiKey = otpiStatusKey(doc.otpi.collection && doc.otpi.collection.status, doc.otpi.freshness);
      statusEl.appendChild(statusCard('Ornn OTPI 新鲜度', doc.otpi.freshness.latest_date ? doc.otpi.freshness.latest_date + ' · 滞后 ' + doc.otpi.freshness.lag_days + ' 天 · ' + statusLabel(otpiKey) : '暂无观测', statusClass(otpiKey)));
    }
    var pipelineKeys = Object.keys(doc.status.pipeline);
    var pipelineOk = pipelineKeys.length > 0 && pipelineKeys.every(function (k) { return doc.status.pipeline[k].status === 'ok'; });
    statusEl.appendChild(statusCard('Token/GPU 采集管道', pipelineOk ? '正常' : '存在失败，见上方口径说明', pipelineOk ? 'is-ok' : 'is-stale'));
    var ratesOverall = doc.status.rates_overall;
    statusEl.appendChild(statusCard('供应商报价状态', statusLabel(ratesOverall), statusClass(ratesOverall)));
  }

  // ── keyboard section navigation ───────────────────────────────────────
  function initKeyboardNav() {
    var map = { t: 'token', i: 'otpi', g: 'gpu', o: 'ornn', n: 'nebius', r: 'rates', m: 'method' };
    document.addEventListener('keydown', function (evt) {
      if (evt.metaKey || evt.ctrlKey || evt.altKey) return;
      var target = evt.target;
      var tag = target && target.tagName ? target.tagName.toLowerCase() : '';
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || (target && target.isContentEditable)) return;
      var key = evt.key ? evt.key.toLowerCase() : '';
      var id = map[key];
      if (!id) return;
      var section = document.getElementById(id);
      if (!section || section.hidden) return;
      section.scrollIntoView({ behavior: REDUCED_MOTION ? 'auto' : 'smooth', block: 'start' });
      section.focus({ preventScroll: true });
    });
  }

  // ── boot ─────────────────────────────────────────────────────────────
  function showFailure(message) {
    qsa('.loading-copy').forEach(function (node) {
      node.textContent = message;
      node.classList.add('error-copy');
    });
    var statusEl = document.getElementById('runtime-status');
    statusEl.textContent = '';
    statusEl.appendChild(el('p', { class: 'error-copy', text: message }));
  }

  // The full dashboard only loads after the access gate (gate.js) unlocks it,
  // so gated sections never fetch or render for anonymous visitors. gate.js
  // marks html[data-barry-unlocked] and fires barry:unlocked; either signal
  // boots exactly once, whichever arrives first.
  var UNLOCK_EVENT = (window.BarryAccess && window.BarryAccess.UNLOCK_EVENT) || 'barry:unlocked';
  var booted = false;

  function init() {
    if (booted) return;
    booted = true;
    initKeyboardNav();
    fetch(DATA_URL, { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (doc) {
        initRuntimeStatus(doc);
        initToken(doc);
        initGpu(doc);
        initOrnn(doc);
        initRates(doc);
        try { initOtpi(doc); } catch (err) { showOtpiFailure(err); }
        initComparison(doc);
      })
      .catch(function (err) {
        showFailure('数据加载失败，请稍后刷新重试。（' + (err && err.message ? err.message : '未知错误') + '）');
      });
  }

  function isUnlocked() {
    return document.documentElement.getAttribute('data-barry-unlocked') === '1';
  }

  function boot() {
    if (isUnlocked()) { init(); return; }
    window.addEventListener(UNLOCK_EVENT, init, { once: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
