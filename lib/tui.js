'use strict';

function runTUI(stats) {
  const stdout = process.stdout;
  const stdin = process.stdin;

  // --- Data preparation ---
  const total = stats.total;
  const fmt = (n) => n.toLocaleString();
  const pct = (n) => ((n / total) * 100).toFixed(1) + '%';

  function toRows(obj) {
    return Object.entries(obj).map(([name, count]) => ({
      name,
      count,
      percent: pct(count),
    }));
  }

  // Sort modes: each tab can cycle through different orderings
  const SORT_MODES = ['count-desc', 'value-asc', 'value-desc', 'count-asc'];
  const SORT_LABELS = {
    'count-desc': 'Most used',
    'count-asc': 'Least used',
    'value-asc': 'Value ↑',
    'value-desc': 'Value ↓',
  };

  // Numeric sort extractors per tab
  function numericValue(tabIndex, name) {
    if (tabIndex === 1) return parseInt(name) || 9999;        // focal length: "56mm" → 56
    if (tabIndex === 2) return parseFloat(name.replace('f/', '')) || 9999; // aperture: "f/2.8" → 2.8
    return 0;
  }

  function sortData(rows, tabIndex, mode) {
    const sorted = rows.slice();
    const isNumeric = tabIndex === 1 || tabIndex === 2;
    switch (mode) {
      case 'count-desc':
        sorted.sort((a, b) => b.count - a.count);
        break;
      case 'count-asc':
        sorted.sort((a, b) => a.count - b.count);
        break;
      case 'value-asc':
        if (isNumeric) {
          sorted.sort((a, b) => numericValue(tabIndex, a.name) - numericValue(tabIndex, b.name));
        } else {
          sorted.sort((a, b) => a.name.localeCompare(b.name));
        }
        break;
      case 'value-desc':
        if (isNumeric) {
          sorted.sort((a, b) => numericValue(tabIndex, b.name) - numericValue(tabIndex, a.name));
        } else {
          sorted.sort((a, b) => b.name.localeCompare(a.name));
        }
        break;
    }
    return sorted;
  }

  const rawRows = [
    null,
    toRows(stats.focal_lengths),
    toRows(stats.apertures),
    toRows(stats.lenses),
    toRows(stats.cameras),
  ];

  const tabSortMode = [null, 'count-desc', 'count-desc', 'count-desc', 'count-desc'];

  const tabs = [
    { label: 'Overview', data: null },
    { label: 'Focal Lengths', data: sortData(rawRows[1], 1, 'count-desc') },
    { label: 'Apertures', data: sortData(rawRows[2], 2, 'count-desc') },
    { label: 'Lenses', data: sortData(rawRows[3], 3, 'count-desc') },
    { label: 'Cameras', data: sortData(rawRows[4], 4, 'count-desc') },
  ];

  // Build overview data from first/last of each sorted category
  function buildOverview() {
    const categories = [
      { label: 'focal length', data: tabs[1].data },
      { label: 'aperture', data: tabs[2].data },
      { label: 'lens', data: tabs[3].data },
      { label: 'camera', data: tabs[4].data },
    ];
    const lines = [];
    for (const cat of categories) {
      if (cat.data.length === 0) continue;
      const most = cat.data[0];
      const least = cat.data[cat.data.length - 1];
      lines.push({ prefix: 'Most used ' + cat.label, name: most.name, count: most.count, percent: most.percent });
      lines.push({ prefix: 'Least used ' + cat.label, name: least.name, count: least.count, percent: least.percent });
      lines.push(null); // spacer
    }
    return lines;
  }

  const overviewLines = buildOverview();

  // --- State ---
  let activeTab = 0;
  let scrollOffset = 0;

  // --- Terminal helpers ---
  const CSI = '\x1b[';
  const bold = (s) => `${CSI}1m${s}${CSI}0m`;
  const dim = (s) => `${CSI}2m${s}${CSI}0m`;
  const cyan = (s) => `${CSI}36m${s}${CSI}0m`;
  const cyanBold = (s) => `${CSI}1;36m${s}${CSI}0m`;
  const underline = (s) => `${CSI}4m${s}${CSI}0m`;
  const cyanBar = (s) => `${CSI}36m${s}${CSI}0m`;

  function enter() {
    stdout.write('\x1b[?1049h'); // alternate screen
    stdout.write('\x1b[?25l');   // hide cursor
    if (stdin.isTTY) {
      stdin.setRawMode(true);
      stdin.resume();
      stdin.setEncoding('utf-8');
    }
  }

  function leave() {
    stdout.write('\x1b[?25h');   // show cursor
    stdout.write('\x1b[?1049l'); // leave alternate screen
    if (stdin.isTTY) {
      stdin.setRawMode(false);
      stdin.pause();
    }
  }

  // --- Rendering helpers ---
  const padR = (s, w) => {
    if (s.length >= w) return s.slice(0, w);
    return s + ' '.repeat(w - s.length);
  };
  const padL = (s, w) => {
    if (s.length >= w) return s.slice(0, w);
    return ' '.repeat(w - s.length) + s;
  };

  function render() {
    const cols = stdout.columns || 80;
    const rows = stdout.rows || 24;
    const buf = [];

    // Row 1: Header
    const headerLeft = ` loupe`;
    const headerRight = `${fmt(total)} images `;
    const headerPad = Math.max(0, cols - headerLeft.length - headerRight.length);
    buf.push(bold(headerLeft) + ' '.repeat(headerPad) + dim(headerRight));

    // Row 2: Tab bar
    let tabBar = ' ';
    for (let i = 0; i < tabs.length; i++) {
      const label = tabs[i].label;
      if (i === activeTab) {
        tabBar += cyanBold(underline(label));
      } else {
        tabBar += dim(label);
      }
      if (i < tabs.length - 1) tabBar += dim(' │ ');
    }
    buf.push(tabBar);

    // Row 3: Separator
    buf.push(' ' + dim('─'.repeat(Math.max(0, cols - 2))));

    // Status bar (last row)
    const sortHint = activeTab > 0 ? `  s: sort (${SORT_LABELS[tabSortMode[activeTab]]})` : '';
    const statusText = ` tab: switch view  j/k: scroll${sortHint}  q: quit`;
    const statusLine = dim(statusText);
    const statusSep = ' ' + dim('─'.repeat(Math.max(0, cols - 2)));

    // Available data rows = total rows - header(1) - tabbar(1) - separator(1) - statusSep(1) - status(1) = rows - 5
    const dataRows = Math.max(1, rows - 5);

    if (activeTab === 0) {
      // Overview tab
      renderOverview(buf, cols, dataRows);
    } else {
      renderBarChart(buf, cols, dataRows);
    }

    // Pad to fill screen
    const currentLines = buf.length;
    const neededPad = Math.max(0, rows - 2 - currentLines); // -2 for statusSep + status
    for (let i = 0; i < neededPad; i++) {
      buf.push('');
    }

    buf.push(statusSep);
    buf.push(statusLine);

    // Write entire frame
    stdout.write(`${CSI}H` + buf.map(line => line + `${CSI}K`).join('\n'));
  }

  function renderOverview(buf, cols, dataRows) {
    // Title line
    buf.push('');
    buf.push(bold(' YOUR SHOOTING PREFERENCES'));
    buf.push('');

    // Compute column widths
    let maxPrefix = 0;
    let maxName = 0;
    let maxCount = 0;
    let maxPct = 0;
    for (const line of overviewLines) {
      if (!line) continue;
      maxPrefix = Math.max(maxPrefix, line.prefix.length);
      maxName = Math.max(maxName, line.name.length);
      maxCount = Math.max(maxCount, fmt(line.count).length);
      maxPct = Math.max(maxPct, line.percent.length);
    }

    for (const line of overviewLines) {
      if (!line) {
        buf.push('');
        continue;
      }
      const prefix = padR(line.prefix, maxPrefix);
      const name = padR(line.name, maxName);
      const count = padL(fmt(line.count), maxCount);
      const percent = padL(line.percent, maxPct);
      buf.push(`  ${dim(prefix)}     ${bold(name)}  ${count}  ${percent}`);
    }
  }

  function renderBarChart(buf, cols, dataRows) {
    const data = tabs[activeTab].data;

    if (data.length === 0) {
      buf.push('');
      buf.push(dim('  No data'));
      return;
    }

    // Clamp scroll
    const maxScroll = Math.max(0, data.length - dataRows);
    if (scrollOffset > maxScroll) scrollOffset = maxScroll;
    if (scrollOffset < 0) scrollOffset = 0;

    const visible = data.slice(scrollOffset, scrollOffset + dataRows);

    // Compute column widths from ALL data (not just visible) for consistency
    let maxName = 0;
    let maxCount = 0;
    let maxPct = 0;
    for (const row of data) {
      maxName = Math.max(maxName, row.name.length);
      maxCount = Math.max(maxCount, fmt(row.count).length);
      maxPct = Math.max(maxPct, row.percent.length);
    }

    // Max value for bar scaling (relative to max count across all rows)
    let maxVal = 0;
    for (const row of data) {
      if (row.count > maxVal) maxVal = row.count;
    }

    // Bar width: cols - padding(2) - name - gap(2) - bar - gap(1) - count - gap(2) - pct - padding(1)
    // bar = cols - 2 - maxName - 2 - 1 - maxCount - 2 - maxPct - 1
    const fixedWidth = 2 + maxName + 2 + 1 + maxCount + 2 + maxPct + 1;
    const barWidth = Math.max(0, cols - fixedWidth);
    const narrowMode = cols < 40 || barWidth < 4;

    for (const row of visible) {
      let nameStr = row.name;
      const countStr = padL(fmt(row.count), maxCount);
      const pctStr = padL(row.percent, maxPct);

      if (narrowMode) {
        // Skip bars, truncate names
        const maxNameNarrow = Math.max(8, cols - maxCount - maxPct - 8);
        if (nameStr.length > maxNameNarrow) {
          nameStr = nameStr.slice(0, maxNameNarrow - 1) + '…';
        }
        buf.push(` ${padR(nameStr, maxNameNarrow)}  ${countStr}  ${pctStr}`);
      } else {
        const filled = maxVal > 0 ? Math.round((row.count / maxVal) * barWidth) : 0;
        const bar = '█'.repeat(filled) + ' '.repeat(barWidth - filled);
        buf.push(` ${padR(nameStr, maxName)}  ${cyanBar(bar)} ${countStr}  ${pctStr}`);
      }
    }

    // Scroll indicator
    if (data.length > dataRows) {
      const indicator = dim(` [${scrollOffset + 1}-${Math.min(scrollOffset + dataRows, data.length)} of ${data.length}]`);
      // Replace last padding line or add
      buf.push(indicator);
    }
  }

  // --- Input handling ---
  function handleKey(key) {
    const data = activeTab === 0 ? [] : (tabs[activeTab].data || []);
    const rows = stdout.rows || 24;
    const dataRows = Math.max(1, rows - 5);

    // Ctrl+C
    if (key === '\x03') { leave(); process.exit(0); }
    // q
    if (key === 'q') { leave(); process.exit(0); }

    // Tab
    if (key === '\t') {
      activeTab = (activeTab + 1) % tabs.length;
      scrollOffset = 0;
      render();
      return;
    }
    // Shift+Tab (ESC [ Z)
    if (key === '\x1b[Z') {
      activeTab = (activeTab - 1 + tabs.length) % tabs.length;
      scrollOffset = 0;
      render();
      return;
    }
    // l / Right arrow
    if (key === 'l' || key === '\x1b[C') {
      activeTab = (activeTab + 1) % tabs.length;
      scrollOffset = 0;
      render();
      return;
    }
    // h / Left arrow
    if (key === 'h' || key === '\x1b[D') {
      activeTab = (activeTab - 1 + tabs.length) % tabs.length;
      scrollOffset = 0;
      render();
      return;
    }

    // Number keys 1-5
    if (key >= '1' && key <= '5') {
      const idx = parseInt(key) - 1;
      if (idx < tabs.length) {
        activeTab = idx;
        scrollOffset = 0;
        render();
      }
      return;
    }

    // j / Down
    if (key === 'j' || key === '\x1b[B') {
      scrollOffset = Math.min(scrollOffset + 1, Math.max(0, data.length - dataRows));
      render();
      return;
    }
    // k / Up
    if (key === 'k' || key === '\x1b[A') {
      scrollOffset = Math.max(0, scrollOffset - 1);
      render();
      return;
    }

    // Space / PageDown
    if (key === ' ' || key === '\x1b[6~') {
      scrollOffset = Math.min(scrollOffset + dataRows, Math.max(0, data.length - dataRows));
      render();
      return;
    }
    // PageUp
    if (key === '\x1b[5~') {
      scrollOffset = Math.max(0, scrollOffset - dataRows);
      render();
      return;
    }

    // s: cycle sort mode
    if (key === 's' && activeTab > 0) {
      const currentIdx = SORT_MODES.indexOf(tabSortMode[activeTab]);
      tabSortMode[activeTab] = SORT_MODES[(currentIdx + 1) % SORT_MODES.length];
      tabs[activeTab].data = sortData(rawRows[activeTab], activeTab, tabSortMode[activeTab]);
      scrollOffset = 0;
      render();
      return;
    }

    // g / Home
    if (key === 'g' || key === '\x1b[H') {
      scrollOffset = 0;
      render();
      return;
    }
    // G / End
    if (key === 'G' || key === '\x1b[F') {
      scrollOffset = Math.max(0, data.length - dataRows);
      render();
      return;
    }
  }

  // --- Start ---
  enter();
  render();

  stdin.on('data', handleKey);
  stdout.on('resize', render);

  // Graceful cleanup on signals
  const cleanup = () => { leave(); process.exit(0); };
  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
}

module.exports = { runTUI };
