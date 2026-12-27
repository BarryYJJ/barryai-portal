/* Polymarket 月均隐含租金。解锁后仅读取本站快照。 */
(function () {
  'use strict';

  const models = ['H100', 'H200', 'B200', 'B300'];
  const get = id => document.getElementById('pirp-' + id);
  const plot = get('plot');
  const tip = get('tip');
  const period = get('period');
  const status = get('status');
  const dollars = new Intl.NumberFormat('en-US', {
    useGrouping: false, minimumFractionDigits: 2, maximumFractionDigits: 2
  });

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text != null) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function svg(tag, attrs, text) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const key in attrs) node.setAttribute(key, attrs[key]);
    if (text != null) node.textContent = text;
    return node;
  }

  function snapshot(data) {
    const stamp = data && data.fetched_at_utc;
    if (!data || !Array.isArray(data.chips) ||
        typeof stamp !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?Z$/.test(stamp)) return null;
    const time = Date.parse(stamp);
    if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 16) !== stamp.slice(0, 16)) return null;

    const months = new Set(), series = new Map();
    for (const row of data.chips) {
      if (!row || !models.includes(row.chip) || series.has(row.chip) || !Array.isArray(row.points)) continue;
      const prices = new Map();
      for (const point of row.points) {
        if (!point || typeof point.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(point.month)) continue;
        const price = point.price;
        const valid = Number.isFinite(price) && price >= 0.005 && Number.isSafeInteger(Math.round(price * 100));
        prices.set(point.month, valid ? price : null);
        months.add(point.month);
      }
      if (!prices.size) continue;
      series.set(row.chip, prices);
    }
    return { time, labels: Array.from(months).sort(), series };
  }

  function quotedMonths(records) {
    const contracts = new Set();
    for (const record of records) {
      for (const prices of record.series.values()) {
        for (const [month, price] of prices) if (price != null) contracts.add(month);
      }
    }
    return contracts;
  }

  function parse(data) {
    const term = data && data.schema === 1 && snapshot(data);
    if (!term || !quotedMonths([term]).size) return null;
    const history = new Map();
    for (const entry of Array.isArray(data.history) ? data.history : []) {
      const date = entry && entry.date;
      if (typeof date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(date)) continue;
      const day = Date.parse(date + 'T00:00:00Z');
      if (!Number.isFinite(day) || new Date(day).toISOString().slice(0, 10) !== date) continue;
      const record = snapshot(entry);
      if (record) history.set(date, record);
    }
    return { term, history, contracts: quotedMonths(history.values()) };
  }

  // 以快照给出的北京时间日期为准，不用抓取时间推算交易日。
  function dailyView(history, month) {
    const series = new Map(models.map(chip => [chip, new Map()]));
    const labels = [];
    for (const [date, record] of history) {
      if (!record.labels.includes(month)) continue;
      labels.push(date);
      for (const [chip, prices] of series) {
        prices.set(date, record.series.get(chip)?.get(month) ?? null);
      }
    }
    return { labels: labels.sort(), series };
  }

  function position(label) {
    return label.length === 10 ? Date.parse(label + 'T00:00:00Z') / 86400000
      : Number(label.slice(0, 4)) * 12 + Number(label.slice(5));
  }

  function render(data) {
    if (!data) {
      status.textContent = '暂无可用租金数据';
      return;
    }
    const { term, history, contracts } = data;
    status.textContent = Date.now() - term.time > 36 * 3600000 ? '数据已超过 36 小时' : '';
    get('body').hidden = false;
    const hidden = new Set();
    let view, contract, positions, width, xs, guide, selected;
    const shown = chip => view.series.has(chip) && !hidden.has(chip);
    const consecutive = i => i > 0 && positions[i] - positions[i - 1] === 1;

    for (const month of Array.from(contracts).sort()) {
      const option = element('option', '日度 · ' + month);
      option.value = month;
      period.appendChild(option);
    }
    period.disabled = !contracts.size;
    function switchView() {
      contract = contracts.has(period.value) ? period.value : '';
      view = contract ? dailyView(history, contract) : term;
      positions = view.labels.map(position);
      selected = 0;
      plot.setAttribute('aria-label', (contract ? contract + ' 合约观测日期' : '交付月份') + '，隐含租金 USD / GPU-hour');
      plot.setAttribute('aria-valuemax', view.labels.length);
      draw();
    }
    period.addEventListener('change', switchView);

    function hide() {
      tip.hidden = true;
      guide.setAttribute('visibility', 'hidden');
    }

    function select(index, show) {
      const { labels, series } = view;
      selected = Math.max(0, Math.min(index, labels.length - 1));
      const label = labels[selected];
      const title = contract ? label + ' · ' + contract + ' 合约' : label;
      const time = contract ? history.get(label).time : term.time;
      const captured = '北京时间 ' + new Date(time + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ');
      const rows = models.filter(shown).map(chip => {
        const prices = series.get(chip);
        const price = prices.get(label);
        const row = [chip, price == null ? '—' : dollars.format(price)];
        if (contract) {
          const prior = consecutive(selected) ? prices.get(labels[selected - 1]) : null;
          let change = '—';
          if (price != null && prior != null) {
            const diff = Number(row[1]) - Number(dollars.format(prior));
            change = (diff < 0 ? '−' : '+') + dollars.format(Math.abs(diff));
          }
          row.push(change);
        }
        return row;
      });
      plot.setAttribute('aria-description', captured);
      plot.setAttribute('aria-valuenow', selected + 1);
      plot.setAttribute('aria-valuetext', [title, ...rows.map(([chip, price, change]) =>
        chip + ' ' + price + (contract ? ' 较前日 ' + change : ''))].join('，'));
      if (!show || !rows.length) return hide();
      tip.replaceChildren(element('strong', title));
      if (contract) {
        const header = tip.appendChild(element('div', null, 'pirp-tip-labels'));
        header.append(element('b', '型号'), element('span', '租金'), element('span', '较前日'));
      }
      for (const [chip, price, change] of rows) {
        const row = tip.appendChild(element('div'));
        row.setAttribute('data-series', chip);
        row.append(element('b', chip), element('span', price));
        if (contract) row.appendChild(element('span', change));
      }
      tip.appendChild(element('small', captured));
      const x = xs[selected];
      tip.style.left = x < width / 2 ? 'auto' : '.5rem';
      tip.style.right = x < width / 2 ? '.5rem' : 'auto';
      tip.hidden = false;
      guide.setAttribute('x1', x);
      guide.setAttribute('x2', x);
      guide.setAttribute('visibility', 'visible');
    }

    function draw() {
      buttons.forEach((button, i) => {
        button.disabled = !view.series.has(models[i]);
        button.setAttribute('aria-pressed', String(shown(models[i])));
      });
      width = plot.clientWidth || 255;
      const height = width < 600 ? 220 : 272;
      const { labels, series } = view;
      const left = 44, right = width - (contract ? 42 : 32), top = 12, bottom = height - 28;
      const first = positions[0], span = positions[positions.length - 1] - first;
      xs = positions.map(n => span ? left + (n - first) / span * (right - left) : (left + right) / 2);
      // 期限曲线固定共用刻度，日度视图按仍显示的型号缩放。
      let min = Infinity, max = 0;
      for (const [chip, prices] of series) {
        if (contract && !shown(chip)) continue;
        for (const price of prices.values()) {
          if (price == null) continue;
          min = Math.min(min, price);
          max = Math.max(max, price);
        }
      }
      if (!max) { min = 0; max = 1; }
      const range = Math.max(max - min, contract ? 0 : max * .04, .04);
      const base = 10 ** Math.floor(Math.log10(range / 4));
      const step = [1, 2, 2.5, 5, 10].find(n => n * base >= range / 4) * base;
      const low = Math.max(0, Math.floor((min - range * .05) / step) * step);
      const ticks = Math.ceil((max + range * .05 - low) / step);
      const y = price => bottom - (price - low) / (ticks * step) * (bottom - top);
      const chart = svg('svg', { width: '100%', height, 'aria-hidden': 'true' });
      const label = (x, y, text, anchor) => chart.appendChild(svg('text',
        { x, y, class: 'comparison-axis', 'text-anchor': anchor }, text));
      for (let i = 0; i <= ticks; i++) {
        const v = low + i * step;
        chart.appendChild(svg('line', { x1: left, x2: right, y1: y(v), y2: y(v), class: 'comparison-grid' }));
        label(left - 7, y(v) + 4, dollars.format(v), 'end');
      }
      let last = -Infinity;
      const gap = contract ? 86 : 64;
      labels.forEach((labelText, i) => {
        const x = xs[i];
        if (i && i !== labels.length - 1 && (x - last < gap || right - x < gap)) return;
        label(x, height - 7, labelText, 'middle');
        last = x;
      });
      guide = chart.appendChild(svg('line', { y1: top, y2: bottom, class: 'comparison-base-date' }));
      const dots = [];
      for (const chip of models) {
        if (!shown(chip)) continue;
        const prices = series.get(chip);
        let d = '', move = true;
        labels.forEach((key, i) => {
          // 期限曲线连接相邻合约，日度曲线只连接相邻自然日。
          if (contract && !consecutive(i)) move = true;
          if (!prices.has(key)) return;
          const price = prices.get(key);
          if (price == null) { move = true; return; }
          const cx = xs[i], cy = y(price);
          d += (move ? 'M' : 'L') + cx + ' ' + cy;
          move = false;
          dots.push(svg('circle', { cx, cy, r: 2.8, 'data-series': chip }));
        });
        if (d) chart.appendChild(svg('path', { d, class: 'comparison-path', 'data-series': chip }));
      }
      chart.append(...dots);
      plot.replaceChildren(chart);
      select(selected, false);
    }

    const buttons = models.map(chip => {
      const button = element('button', null, 'comparison-toggle');
      button.type = 'button';
      button.setAttribute('data-series', chip);
      button.setAttribute('aria-controls', 'pirp-plot');
      const swatch = element('span', null, 'comparison-swatch');
      swatch.setAttribute('aria-hidden', 'true');
      button.append(swatch, element('span', chip, 'comparison-label'));
      button.addEventListener('click', () => {
        if (hidden.has(chip)) hidden.delete(chip);
        else hidden.add(chip);
        draw();
      });
      return get('legend').appendChild(button);
    });

    function inspect(event) {
      const x = event.clientX - plot.getBoundingClientRect().left;
      const nearest = xs.reduce((best, pos, i) => Math.abs(pos - x) < Math.abs(xs[best] - x) ? i : best, 0);
      if (tip.hidden || nearest !== selected) select(nearest, true);
    }
    plot.addEventListener('pointermove', inspect);
    plot.addEventListener('pointerdown', event => {
      plot.focus({ preventScroll: true });
      inspect(event);
    });
    plot.addEventListener('pointerleave', event => { if (event.pointerType !== 'touch') hide(); });
    plot.addEventListener('pointercancel', hide);
    plot.addEventListener('focus', () => select(selected, true));
    plot.addEventListener('blur', hide);
    plot.addEventListener('keydown', event => {
      if (event.key === 'Escape') return hide();
      const keys = { ArrowLeft: selected - 1, ArrowDown: selected - 1, ArrowRight: selected + 1,
        ArrowUp: selected + 1, Home: 0, End: view.labels.length - 1 };
      if (!Object.prototype.hasOwnProperty.call(keys, event.key)) return;
      event.preventDefault();
      select(keys[event.key], true);
    });
    switchView();
    const resize = () => { if (plot.clientWidth !== width) draw(); };
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(resize).observe(plot);
    else window.addEventListener('resize', resize);
  }

  let started = false;
  async function start() {
    if (started) return;
    started = true;
    let timer;
    try {
      const request = fetch('data/pirp.json', { cache: 'no-store', mode: 'same-origin' }).then(response => {
        if (!response.ok) throw new Error('HTTP');
        return response.json();
      });
      const timeout = new Promise((_, reject) => { timer = setTimeout(reject, 12000); });
      render(parse(await Promise.race([request, timeout])));
    } catch {
      get('body').hidden = true;
      status.textContent = '租金数据暂时无法加载';
    } finally {
      clearTimeout(timer);
    }
  }

  if (document.documentElement.getAttribute('data-barry-unlocked') === '1') start();
  window.addEventListener((window.BarryAccess && window.BarryAccess.UNLOCK_EVENT) || 'barry:unlocked', start);
})();
