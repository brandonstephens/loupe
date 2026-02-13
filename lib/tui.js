'use strict';

function runTUI(stats) {
  const stdout = process.stdout;
  const stdin = process.stdin;

  // --- Data preparation ---
  const total = stats.total;
  const scannedAt = stats.scannedAt;
  const fmt = (n) => n.toLocaleString();
  const pct = (n) => ((n / total) * 100).toFixed(1) + '%';

  function formatRelativeTime(timestamp) {
    const now = Date.now();
    const diffMs = now - timestamp;
    const seconds = Math.floor(diffMs / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);

    if (seconds < 60) return 'scanned just now';
    if (minutes < 60) return `scanned ${minutes}m ago`;
    if (hours < 24) return `scanned ${hours}h ago`;
    if (days === 1) return 'scanned yesterday';
    return `scanned ${days}d ago`;
  }

  // Extract a numeric sort value from a row name
  function parseSortValue(name) {
    const match = name.match(/([\d.]+)/);
    return match ? parseFloat(match[1]) : 9999;
  }

  function toRows(obj, numeric) {
    return Object.entries(obj).map(([name, count]) => ({
      name,
      count,
      percent: pct(count),
      sortValue: numeric ? parseSortValue(name) : name,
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

  function sortData(rows, mode) {
    const sorted = rows.slice();
    const numeric = typeof sorted[0]?.sortValue === 'number';
    switch (mode) {
      case 'count-desc':
        sorted.sort((a, b) => b.count - a.count);
        break;
      case 'count-asc':
        sorted.sort((a, b) => a.count - b.count);
        break;
      case 'value-asc':
        if (numeric) {
          sorted.sort((a, b) => a.sortValue - b.sortValue);
        } else {
          sorted.sort((a, b) => a.sortValue.localeCompare(b.sortValue, undefined, { numeric: true }));
        }
        break;
      case 'value-desc':
        if (numeric) {
          sorted.sort((a, b) => b.sortValue - a.sortValue);
        } else {
          sorted.sort((a, b) => b.sortValue.localeCompare(a.sortValue, undefined, { numeric: true }));
        }
        break;
    }
    return sorted;
  }

  const rawRows = [
    null,
    toRows(stats.focal_lengths, true),
    toRows(stats.apertures, true),
    toRows(stats.lenses, false),
    toRows(stats.cameras, false),
  ];

  const tabSortMode = [null, 'count-desc', 'count-desc', 'count-desc', 'count-desc'];

  const tabs = [
    { label: 'Overview', data: null },
    { label: 'Focal Lengths', data: sortData(rawRows[1], 'count-desc') },
    { label: 'Apertures', data: sortData(rawRows[2], 'count-desc') },
    { label: 'Lenses', data: sortData(rawRows[3], 'count-desc') },
    { label: 'Cameras', data: sortData(rawRows[4], 'count-desc') },
  ];

  // Build overview sections: top 5 and bottom 5 per category
  function buildOverviewSections() {
    const sources = [
      { label: 'Focal Lengths', data: rawRows[1] },
      { label: 'Apertures', data: rawRows[2] },
      { label: 'Lenses', data: rawRows[3] },
      { label: 'Cameras', data: rawRows[4] },
    ];
    const sections = [];
    for (const src of sources) {
      const byCount = src.data.slice().sort((a, b) => b.count - a.count);
      if (byCount.length === 0) continue;
      const n = Math.min(5, byCount.length);
      const top = byCount.slice(0, n);
      const bottomStart = Math.max(n, byCount.length - 5);
      const bottom = byCount.slice(bottomStart);
      sections.push({ label: src.label, top, bottom, showBottom: byCount.length > n });
    }
    return sections;
  }

  const overviewSections = buildOverviewSections();

  // --- State ---
  let activeTab = 0;
  let scrollOffset = 0;

  // --- Terminal helpers ---
  const CSI = '\x1b[';
  const bold = (s) => `${CSI}1m${s}${CSI}0m`;
  const dim = (s) => `${CSI}2m${s}${CSI}0m`;
  const yellowBold = (s) => `${CSI}1;33m${s}${CSI}0m`;
  const underline = (s) => `${CSI}4m${s}${CSI}0m`;
  const yellow = (s) => `${CSI}33m${s}${CSI}0m`;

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
    const scanTime = scannedAt ? formatRelativeTime(scannedAt) : '';
    const headerRight = `${fmt(total)} images  ${scanTime} `;
    const headerPad = Math.max(0, cols - headerLeft.length - headerRight.length);
    buf.push(bold(headerLeft) + ' '.repeat(headerPad) + dim(headerRight));

    // Row 2: Tab bar
    let tabBar = ' ';
    for (let i = 0; i < tabs.length; i++) {
      const label = tabs[i].label;
      if (i === activeTab) {
        tabBar += yellowBold(underline(label));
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

  // Pre-build overview lines for scrolling
  function buildOverviewLines() {
    const lines = [];
    for (const section of overviewSections) {
      const allRows = [...section.top, ...section.bottom];
      let maxName = 0;
      let maxCount = 0;
      let maxPct = 0;
      for (const row of allRows) {
        maxName = Math.max(maxName, row.name.length);
        maxCount = Math.max(maxCount, fmt(row.count).length);
        maxPct = Math.max(maxPct, row.percent.length);
      }

      lines.push('');
      lines.push(bold(`  ${section.label}`));

      lines.push(dim('  Top'));
      for (const row of section.top) {
        lines.push(`    ${padR(row.name, maxName)}  ${padL(fmt(row.count), maxCount)}  ${padL(row.percent, maxPct)}`);
      }

      if (section.showBottom) {
        lines.push(dim('  Bottom'));
        for (const row of section.bottom) {
          lines.push(`    ${padR(row.name, maxName)}  ${padL(fmt(row.count), maxCount)}  ${padL(row.percent, maxPct)}`);
        }
      }
    }
    return lines;
  }

  const overviewLines = buildOverviewLines();

  function renderOverview(buf, cols, dataRows) {
    const needsScroll = overviewLines.length > dataRows;
    const visibleRows = needsScroll ? dataRows - 1 : dataRows;
    const maxScroll = Math.max(0, overviewLines.length - visibleRows);
    if (scrollOffset > maxScroll) scrollOffset = maxScroll;
    if (scrollOffset < 0) scrollOffset = 0;

    const visible = overviewLines.slice(scrollOffset, scrollOffset + visibleRows);
    buf.push(...visible);

    if (needsScroll) {
      buf.push(dim(` [${scrollOffset + 1}-${Math.min(scrollOffset + visibleRows, overviewLines.length)} of ${overviewLines.length}]`));
    }
  }

  function renderBarChart(buf, cols, dataRows) {
    const data = tabs[activeTab].data;

    if (data.length === 0) {
      buf.push('');
      buf.push(dim('  No data'));
      return;
    }

    // Clamp scroll (reserve 1 row for indicator when scrollable)
    const needsScroll = data.length > dataRows;
    const visibleRows = needsScroll ? dataRows - 1 : dataRows;
    const maxScroll = Math.max(0, data.length - visibleRows);
    if (scrollOffset > maxScroll) scrollOffset = maxScroll;
    if (scrollOffset < 0) scrollOffset = 0;

    const visible = data.slice(scrollOffset, scrollOffset + visibleRows);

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

    // Cap name width so bars get at least 20 columns (or half the terminal)
    const minBarWidth = Math.min(20, Math.floor(cols * 0.3));
    const metaWidth = 2 + 2 + 1 + maxCount + 2 + maxPct + 1; // padding + gaps + count + pct
    const nameLimit = Math.max(8, cols - metaWidth - minBarWidth);
    maxName = Math.min(maxName, nameLimit);

    const fixedWidth = metaWidth + maxName;
    const barWidth = Math.max(0, cols - fixedWidth);
    const narrowMode = cols < 40 || barWidth < 4;

    for (const row of visible) {
      let nameStr = row.name;
      if (nameStr.length > maxName) {
        nameStr = nameStr.slice(0, maxName - 1) + '…';
      }
      const countStr = padL(fmt(row.count), maxCount);
      const pctStr = padL(row.percent, maxPct);

      if (narrowMode) {
        buf.push(` ${padR(nameStr, maxName)}  ${countStr}  ${pctStr}`);
      } else {
        const filled = maxVal > 0 ? Math.round((row.count / maxVal) * barWidth) : 0;
        const bar = '█'.repeat(filled) + ' '.repeat(barWidth - filled);
        buf.push(` ${padR(nameStr, maxName)}  ${yellow(bar)} ${countStr}  ${pctStr}`);
      }
    }

    if (needsScroll) {
      buf.push(dim(` [${scrollOffset + 1}-${Math.min(scrollOffset + visibleRows, data.length)} of ${data.length}]`));
    }
  }

  // --- Input handling ---
  function handleKey(key) {
    const rows = stdout.rows || 24;
    const dataRows = Math.max(1, rows - 5);
    const dataLen = activeTab === 0 ? overviewLines.length : (tabs[activeTab].data || []).length;
    const visibleRows = dataLen > dataRows ? dataRows - 1 : dataRows;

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
      scrollOffset = Math.min(scrollOffset + 1, Math.max(0, dataLen - visibleRows));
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
      scrollOffset = Math.min(scrollOffset + dataRows, Math.max(0, dataLen - visibleRows));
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
      tabs[activeTab].data = sortData(rawRows[activeTab], tabSortMode[activeTab]);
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
      scrollOffset = Math.max(0, dataLen - visibleRows);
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
