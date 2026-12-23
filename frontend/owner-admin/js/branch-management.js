
function openModal(id){
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.add('show');
  document.body.style.overflow = 'hidden';
}
function closeModal(id){
  const el = document.getElementById(id);
  if (el) el.classList.remove('show');
  if (!document.querySelector('.modal-overlay.show')) {
    document.body.style.overflow = '';
  }
}
document.querySelectorAll('.modal-overlay').forEach(ov => {
  ov.addEventListener('click', e => {
    if (e.target === ov) closeModal(ov.id);
  });
});
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  const open = [...document.querySelectorAll('.modal-overlay.show')];
  if (open.length) closeModal(open[open.length - 1].id);
});

const branchList = document.getElementById('branchList');
const branchCount = document.getElementById('branchCount');
const branchStatusSummary = document.getElementById('branchStatusSummary');
const branchEmptyState = document.getElementById('branchEmptyState');
let branchSequence = 0;
let editingBranchId = null;
let nextBranchCodeNumber = Math.max(
  0,
  ...[...branchList.querySelectorAll('.branch-card')].map(card => {
    const match = /^BR-(\d+)$/.exec(card.dataset.branchCode || '');
    return match ? Number(match[1]) : 0;
  })
) + 1;

function nextBranchCode(){
  return `BR-${String(nextBranchCodeNumber).padStart(3, '0')}`;
}

function updateBranchListLayout(){
  const count = branchList.querySelectorAll('.branch-card').length;
  branchList.dataset.branchCount = String(count);
  branchList.classList.toggle('is-scrollable', count > 3);
  if (branchCount) branchCount.textContent = String(count);
  if (branchStatusSummary) {
    const openCount = [...branchList.querySelectorAll('.branch-status')]
      .filter(status => status.textContent.replace(/^●\s*/, '') === 'Open').length;
    branchStatusSummary.textContent = count > 0 && openCount === count
      ? 'All branches open today'
      : openCount === 0
        ? 'No branches open today'
        : `${openCount} ${openCount === 1 ? 'branch' : 'branches'} open today`;
  }
  branchEmptyState.hidden = count !== 0;
}

function isDateInCurrentWeek(rawDate) {
  if (!rawDate) return false;
  const s = String(rawDate).trim();
  let dt;
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (isoMatch) {
    dt = new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]));
  } else {
    dt = new Date(s);
  }
  if (Number.isNaN(dt.getTime())) return false;
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dow = (startOfToday.getDay() + 6) % 7;
  const weekStart = new Date(startOfToday);
  weekStart.setDate(weekStart.getDate() - dow);
  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekEnd.getDate() + 6);
  const dayOnly = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
  return dayOnly >= weekStart && dayOnly <= weekEnd;
}

const _bmZeroArr = len => Array.from({ length: len }, () => 0);
const bmSalesData = {
  weekly: { labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], byBranch: {} },
  monthly: { labels: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], byBranch: {} },
  yearly: { labels: Array.from({ length: 10 }, (_, idx) => String(new Date().getFullYear() - 9 + idx)), byBranch: {} }
};
const bmChannelColors = { website: '#0e9e8b', pos: '#D47A97' };
const bmChannelLabels = { website: 'Website', pos: 'POS' };
const BM_FILTER_STORAGE_KEY = 'angeliz_bm_filters';
function loadBmFilterState() {
  try {
    const raw = sessionStorage.getItem(BM_FILTER_STORAGE_KEY);
    return raw ? (JSON.parse(raw) || {}) : {};
  } catch (_) {
    return {};
  }
}
function saveBmFilterState(patch) {
  try {
    const next = { ...loadBmFilterState(), ...patch };
    sessionStorage.setItem(BM_FILTER_STORAGE_KEY, JSON.stringify(next));
  } catch (_) {}
}
const _savedBmFilters = loadBmFilterState();
let bmSalesBranches = [];
let bmAllReceivedSales = [];
let bmCurrentPeriod = ['weekly', 'monthly', 'yearly'].includes(_savedBmFilters.period) ? _savedBmFilters.period : 'weekly';
let bmActiveBranchId = _savedBmFilters.activeBranchId ? String(_savedBmFilters.activeBranchId) : null;
let bmSelectedReportBranch = String(_savedBmFilters.reportBranch || '');
let bmSelectedStockBranch = String(_savedBmFilters.stockBranch || '');

function syncBmSalesPeriodTabs() {
  const map = { weekly: 'weekly', monthly: 'monthly', yearly: 'yearly' };
  document.querySelectorAll('#bmSalesTabs .chart-tab').forEach(btn => {
    const key = String(btn.textContent || '').trim().toLowerCase();
    btn.classList.toggle('active', map[key] === bmCurrentPeriod);
  });
}
syncBmSalesPeriodTabs();

function bmEsc(val) {
  return String(val ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
function bmFmtShort(n) {
  const sym = window.angelizCurrencySymbol || '₱';
  const v = Number(n) || 0;
  if (v >= 1000000) return sym + (v / 1000000).toFixed(1) + 'M';
  if (v >= 1000) return sym + (v / 1000).toFixed(v >= 10000 ? 0 : 1) + 'k';
  return sym + Math.round(v);
}
function bmFmtFull(n) {
  const sym = window.angelizCurrencySymbol || '₱';
  return sym + Number(n || 0).toLocaleString('en-PH');
}
function bmSum(arr) { return arr.reduce((a, b) => a + b, 0); }

function getBranchListForSales() {
  if (bmSalesBranches.length) return bmSalesBranches;
  return [...document.querySelectorAll('#branchList .branch-card')].map(card => ({
    id: String(card.dataset.branchId || ''),
    name: card.querySelector('.branch-name')?.textContent?.trim() || `Branch #${card.dataset.branchId}`
  })).filter(b => b.id);
}

function renderBranchSalesChart(periodKey = bmCurrentPeriod) {
  const d = bmSalesData[periodKey] || bmSalesData.weekly;
  const n = d.labels.length;
  const emptySeries = () => ({ website: _bmZeroArr(n), pos: _bmZeroArr(n) });
  const branchListRef = getBranchListForSales();

  const branchSummaries = branchListRef.map(br => {
    const series = d.byBranch[br.id] || emptySeries();
    const website = bmSum(series.website);
    const pos = bmSum(series.pos);
    return { id: br.id, name: br.name, series, website, pos, total: website + pos };
  });

  if (bmActiveBranchId && !branchSummaries.some(b => b.id === bmActiveBranchId)) {
    bmActiveBranchId = null;
  }

  const grand = branchSummaries.reduce((acc, item) => acc + item.total, 0);
  const summaryContainer = document.getElementById('bmSalesSummary');
  if (summaryContainer) {
    if (!branchSummaries.length) {
      summaryContainer.innerHTML = '<div class="muted" style="padding:14px 4px;">No branches created yet.</div>';
    } else {
      summaryContainer.innerHTML = branchSummaries.map(item => `
        <div class="summary-tile ${bmActiveBranchId === item.id ? 'active-filter' : ''}" onclick="toggleBranchSalesFilter('${bmEsc(item.id)}')" role="button" tabindex="0" aria-pressed="${bmActiveBranchId === item.id}">
          <div class="summary-header">
            <div class="summary-left">
              <div class="summary-branch">${bmEsc(item.name)}</div>
              <div class="summary-value">${bmFmtShort(item.total)}</div>
              <div class="summary-share">${grand > 0 ? ((item.total / grand) * 100).toFixed(1) : '0.0'}% of total</div>
            </div>
            <div class="summary-channels">
              <span><span class="summary-dot" style="background:${bmChannelColors.website};"></span><span class="summary-channel-name">Website</span><strong>${bmFmtShort(item.website)}</strong></span>
              <span><span class="summary-dot" style="background:${bmChannelColors.pos};"></span><span class="summary-channel-name">POS</span><strong>${bmFmtShort(item.pos)}</strong></span>
            </div>
          </div>
        </div>`).join('');
    }
  }

  const svg = document.getElementById('bmSalesLineChart');
  if (!svg) return;
  const W = 900, H = 280, padL = 64, padR = 24, padT = 24, padB = 44;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const selectedBranch = bmActiveBranchId ? branchSummaries.find(b => b.id === bmActiveBranchId) : null;
  const source = selectedBranch
    ? selectedBranch.series
    : branchSummaries.reduce((acc, item) => ({
        website: acc.website.map((v, i) => v + (item.series.website[i] || 0)),
        pos: acc.pos.map((v, i) => v + (item.series.pos[i] || 0))
      }), emptySeries());

  const channelKeys = ['website', 'pos'];
  const allValues = channelKeys.flatMap(k => source[k]);
  const rawMax = Math.max(...allValues, 1);
  const rawStep = rawMax / 4;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const normalized = rawStep / magnitude;
  const niceNormalized = normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10;
  const step = niceNormalized * magnitude;
  const yMax = Math.ceil(rawMax / step) * step;
  const xStep = plotW / Math.max(n - 1, 1);
  const xFor = i => padL + i * xStep;
  const yFor = v => padT + plotH - (v / yMax) * plotH;
  const parts = [];

  for (let g = 0; g <= 4; g++) {
    const value = (yMax / 4) * g;
    const y = yFor(value);
    parts.push(`<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="#FCE4EA" stroke-width="1"/>`);
    parts.push(`<text x="${padL - 10}" y="${y + 4}" text-anchor="end" font-size="11" fill="#8B6B78" font-family="Inter,sans-serif">${bmFmtShort(value)}</text>`);
  }
  d.labels.forEach((label, i) => {
    parts.push(`<text x="${xFor(i)}" y="${H - 14}" text-anchor="middle" font-size="11" fill="#8B6B78" font-family="Inter,sans-serif">${label}</text>`);
  });

  parts.push('<defs>');
  channelKeys.forEach(k => {
    parts.push(`<linearGradient id="bmSalesFill-${k}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${bmChannelColors[k]}" stop-opacity="0.24"/>
      <stop offset="100%" stop-color="${bmChannelColors[k]}" stop-opacity="0"/>
    </linearGradient>`);
  });
  parts.push('</defs>');

  const branchLabel = selectedBranch
    ? selectedBranch.name
    : (branchSummaries.length === 1 ? branchSummaries[0].name : 'All Branches');

  channelKeys.forEach(k => {
    const values = source[k];
    const points = values.map((v, i) => `${xFor(i)},${yFor(v)}`).join(' ');
    const baselineY = yFor(0);
    const areaPoints = `${padL},${baselineY} ${points} ${xFor(n - 1)},${baselineY}`;
    parts.push(`<polygon points="${areaPoints}" fill="url(#bmSalesFill-${k})"/>`);
    parts.push(`<polyline points="${points}" fill="none" stroke="${bmChannelColors[k]}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`);
    values.forEach((v, i) => {
      const x = xFor(i);
      const y = yFor(v);
      const lbl = bmEsc(`${bmChannelLabels[k]} — ${branchLabel}`);
      parts.push(`<circle class="chart-point" tabindex="0" role="button" aria-label="${lbl}: ${bmFmtShort(v)}" data-label="${lbl}" data-value="${bmFmtShort(v)}" data-x="${x}" data-y="${y}" cx="${x}" cy="${y}" r="6" fill="#FFFFFF" stroke="${bmChannelColors[k]}" stroke-width="3"/>`);
    });
  });

  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = parts.join('');
  bindBranchSalesTooltips(svg, W, H);
}

function bindBranchSalesTooltips(svg, viewWidth, viewHeight) {
  const tooltip = document.getElementById('bmSalesChartTooltip');
  const chartBox = tooltip ? tooltip.parentElement : null;
  if (!tooltip || !chartBox) return;

  const showTooltip = point => {
    const box = chartBox.getBoundingClientRect();
    const svgRect = svg.getBoundingClientRect();
    const pointX = Number(point.dataset.x) / viewWidth * svgRect.width;
    const pointY = Number(point.dataset.y) / viewHeight * svgRect.height;
    tooltip.replaceChildren();
    const strongLabel = document.createElement('strong');
    strongLabel.textContent = String(point.dataset.label || '');
    tooltip.append(strongLabel, document.createTextNode(String(point.dataset.value || '')));
    tooltip.hidden = false;
    const tooltipWidth = tooltip.offsetWidth;
    const left = Math.min(box.width - tooltipWidth - 8, Math.max(8, pointX - tooltipWidth / 2));
    const top = Math.max(8, pointY - tooltip.offsetHeight - 14);
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  };
  const hideTooltip = () => { tooltip.hidden = true; };

  svg.querySelectorAll('.chart-point').forEach(point => {
    point.addEventListener('mouseenter', () => showTooltip(point));
    point.addEventListener('mouseleave', hideTooltip);
    point.addEventListener('focus', () => showTooltip(point));
    point.addEventListener('blur', hideTooltip);
  });
}

function updateBranchComparisonCard(cur, prev, curElId, prevElId, badgeElId, deltaElId, curBarId, prevBarId) {
  const maxV = Math.max(cur, prev, 1);
  const diff = cur - prev;
  const pct = prev > 0 ? ((diff / prev) * 100) : (cur > 0 ? 100 : 0);
  const sign = diff > 0 ? '+' : diff < 0 ? '-' : '';
  const elCur = document.getElementById(curElId);
  const elPrev = document.getElementById(prevElId);
  const elBadge = document.getElementById(badgeElId);
  const elDelta = document.getElementById(deltaElId);
  const elCurBar = document.getElementById(curBarId);
  const elPrevBar = document.getElementById(prevBarId);
  if (elCur) elCur.textContent = bmFmtFull(cur);
  if (elPrev) elPrev.textContent = bmFmtFull(prev);
  if (elBadge) {
    elBadge.textContent = `${diff > 0 ? '+' : ''}${pct.toFixed(1).replace(/\.0$/, '')}%`;
    elBadge.className = `badge ${diff < 0 ? 'badge-pink' : 'badge-teal'}`;
  }
  if (elDelta) elDelta.textContent = `${sign}${bmFmtFull(Math.abs(diff))} (${diff > 0 ? '+' : ''}${pct.toFixed(1).replace(/\.0$/, '')}%)`;
  if (elCurBar) elCurBar.style.width = `${cur > 0 ? Math.round((cur / maxV) * 100) : 0}%`;
  if (elPrevBar) elPrevBar.style.width = `${prev > 0 ? Math.round((prev / maxV) * 100) : 0}%`;
}

function renderBranchSalesComparison() {
  const scopeBadge = document.getElementById('bmCompScopeBadge');
  const branchListRef = getBranchListForSales();
  const activeBranchObj = bmActiveBranchId ? branchListRef.find(b => b.id === bmActiveBranchId) : null;
  if (scopeBadge) {
    scopeBadge.textContent = activeBranchObj ? activeBranchObj.name : 'All Branches';
  }

  const scopedSales = bmActiveBranchId
    ? bmAllReceivedSales.filter(s => String(s.branchId || '') === String(bmActiveBranchId))
    : bmAllReceivedSales;

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yestStart = startOfToday - 86400000;
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime();
  const startOfYear = new Date(now.getFullYear(), 0, 1).getTime();
  const lastYearStart = new Date(now.getFullYear() - 1, 0, 1).getTime();
  const lastYearSameDateEnd = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate() + 1).getTime();
  const sumBetween = (a, b) => scopedSales.filter(s => s.ts >= a && s.ts < b).reduce((acc, s) => acc + s.amt, 0);

  updateBranchComparisonCard(
    sumBetween(startOfToday, Infinity),
    sumBetween(yestStart, startOfToday),
    'bmCompTodayVal', 'bmCompYesterdayVal', 'bmCompDayBadge', 'bmCompDayDelta', 'bmCompTodayBar', 'bmCompYesterdayBar'
  );
  updateBranchComparisonCard(
    sumBetween(startOfMonth, Infinity),
    sumBetween(lastMonthStart, startOfMonth),
    'bmCompThisMonthVal', 'bmCompLastMonthVal', 'bmCompMonthBadge', 'bmCompMonthDelta', 'bmCompThisMonthBar', 'bmCompLastMonthBar'
  );
  updateBranchComparisonCard(
    sumBetween(startOfYear, Infinity),
    sumBetween(lastYearStart, lastYearSameDateEnd),
    'bmCompThisYearVal', 'bmCompLastYearVal', 'bmCompYearBadge', 'bmCompYearDelta', 'bmCompThisYearBar', 'bmCompLastYearBar'
  );
}

function toggleBranchSalesFilter(branchId) {
  const idStr = String(branchId);
  bmActiveBranchId = (bmActiveBranchId === idStr) ? null : idStr;
  saveBmFilterState({ activeBranchId: bmActiveBranchId || '' });
  renderBranchSalesChart(bmCurrentPeriod);
  renderBranchSalesComparison();
}

function switchBranchSales(periodKey, btn) {
  bmCurrentPeriod = periodKey;
  saveBmFilterState({ period: bmCurrentPeriod });
  document.querySelectorAll('#bmSalesTabs .chart-tab').forEach(t => t.classList.remove('active'));
  if (btn) btn.classList.add('active');
  else syncBmSalesPeriodTabs();
  renderBranchSalesChart(periodKey);
}

async function loadWeeklyCombinedSales() {
  const combinedEl = document.getElementById('combinedSalesKpi');
  try {
    const [payload, branchesRes] = await Promise.all([
      window.ownerAdminApi?.getOrdersAndBookings
        ? window.ownerAdminApi.getOrdersAndBookings()
        : fetch('/api/v1/admin/orders-and-bookings', { credentials: 'include' }).then(r => r.ok ? r.json() : {}),
      window.ownerAdminApi?.getBranches
        ? window.ownerAdminApi.getBranches().catch(() => ({ items: [] }))
        : Promise.resolve({ items: [] })
    ]);
    const orders = Array.isArray(payload?.orders) ? payload.orders : [];
    const bookings = Array.isArray(payload?.bookings) ? payload.bookings : [];
    const branchItems = Array.isArray(branchesRes?.items) ? branchesRes.items : [];
    if (branchItems.length) {
      bmSalesBranches = branchItems.map(b => ({ id: String(b.id), name: b.name || `Branch #${b.id}` }));
    }

    const branchIds = new Set(getBranchListForSales().map(b => b.id));
    ['weekly', 'monthly', 'yearly'].forEach(pKey => {
      const len = bmSalesData[pKey].labels.length;
      bmSalesData[pKey].byBranch = {};
      branchIds.forEach(bid => {
        bmSalesData[pKey].byBranch[bid] = { website: _bmZeroArr(len), pos: _bmZeroArr(len) };
      });
    });

    const now = new Date();
    const curYear = now.getFullYear();
    const startOfToday = new Date(curYear, now.getMonth(), now.getDate());
    const dow = (startOfToday.getDay() + 6) % 7;
    const weekStart = new Date(startOfToday);
    weekStart.setDate(weekStart.getDate() - dow);
    const weekStartMs = weekStart.getTime();
    const weekEndMs = weekStartMs + 7 * 86400000;

    let weeklyTotal = 0;
    const receivedSales = [];

    const addBucketSale = (rawDate, amt, branchId, channel) => {
      const dt = new Date(rawDate || 0);
      if (Number.isNaN(dt.getTime())) return;
      const ts = dt.getTime();
      const bid = branchId != null ? String(branchId) : (bmSalesBranches[0]?.id || '');
      receivedSales.push({ ts, amt, branchId: bid });

      if (bid && !bmSalesData.weekly.byBranch[bid]) {
        bmSalesData.weekly.byBranch[bid] = { website: _bmZeroArr(7), pos: _bmZeroArr(7) };
        bmSalesData.monthly.byBranch[bid] = { website: _bmZeroArr(12), pos: _bmZeroArr(12) };
        bmSalesData.yearly.byBranch[bid] = { website: _bmZeroArr(10), pos: _bmZeroArr(10) };
      }
      if (!bid) return;
      const ch = channel === 'pos' ? 'pos' : 'website';
      if (ts >= weekStartMs && ts < weekEndMs) {
        const dayIdx = (dt.getDay() + 6) % 7;
        bmSalesData.weekly.byBranch[bid][ch][dayIdx] += amt;
      }
      if (dt.getFullYear() === curYear) {
        bmSalesData.monthly.byBranch[bid][ch][dt.getMonth()] += amt;
      }
      const yearIdx = bmSalesData.yearly.labels.indexOf(String(dt.getFullYear()));
      if (yearIdx >= 0) {
        bmSalesData.yearly.byBranch[bid][ch][yearIdx] += amt;
      }
    };

    orders.forEach(o => {
      const st = String(o.status || '').toLowerCase();
      const prodSt = String(o.productionStatus || '').toLowerCase();
      const paySt = String(o.paymentStatus || '').toLowerCase();
      if (st === 'cancelled' || prodSt === 'cancelled' || paySt === 'refunded' || paySt === 'failed') return;
      const isSale = st === 'completed' || prodSt === 'completed' || paySt === 'paid' || paySt === 'completed';
      if (!isSale) return;
      const amt = Number(o.totalAmount ?? o.total ?? 0) || 0;
      const ch = String(o.channel || '').toLowerCase() === 'pos' ? 'pos' : 'website';
      addBucketSale(o.createdAt || o.orderDate, amt, o.branchId, ch);
      if (isDateInCurrentWeek(o.createdAt || o.orderDate)) {
        weeklyTotal += amt;
      }
    });

    bookings.forEach(b => {
      const st = String(b.status || '').toLowerCase();
      const bSt = String(b.bookingStatus || '').toLowerCase();
      const paySt = String(b.paymentStatus || '').toLowerCase();
      if (st === 'cancelled' || bSt === 'cancelled' || paySt === 'refunded' || paySt === 'failed') return;
      const isSale = st === 'completed' || bSt === 'completed' || paySt === 'paid' || paySt === 'completed';
      if (!isSale) return;
      const amt = Number(b.confirmedPrice ?? b.total ?? 0) || 0;
      addBucketSale(b.createdAt || b.eventDate, amt, b.branchId, 'website');
      if (isDateInCurrentWeek(b.createdAt || b.eventDate)) {
        weeklyTotal += amt;
      }
    });

    bmAllReceivedSales = receivedSales;
    if (combinedEl) {
      combinedEl.textContent = `₱${weeklyTotal.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }
    renderBranchSalesChart(bmCurrentPeriod);
    renderBranchSalesComparison();
  } catch (_err) {
    renderBranchSalesChart(bmCurrentPeriod);
    renderBranchSalesComparison();
  }
}

function branchStatusClass(status){
  if(status === 'Open') return 'badge-teal';
  if(status === 'Closed') return 'badge-gray';
  return 'badge-amber';
}

function appendBranchAction(actions, action, label, name){
  const button = document.createElement('button');
  button.className = 'btn btn-outline btn-sm';
  button.type = 'button';
  button.dataset.branchAction = action;
  button.setAttribute('aria-label', `${label} ${name}`);
  button.textContent = label;
  actions.appendChild(button);
}

function appendBranchStat(container, label, value){
  const item = document.createElement('div');
  const itemLabel = document.createElement('div');
  itemLabel.className = 'kpi-label';
  itemLabel.textContent = label;
  const itemValue = document.createElement('div');
  itemValue.className = 'strong';
  itemValue.style.fontSize = '16px';
  itemValue.textContent = value;
  item.append(itemLabel, itemValue);
  container.appendChild(item);
}

function createBranchCard(branch){
  const card = document.createElement('article');
  card.className = 'card branch-card';
  card.dataset.branchId = branch.id;
  card.dataset.branchCode = branch.code || '';
  card.dataset.branchPhone = branch.phone || '';
  card.dataset.branchEmail = branch.email || '';
  card.dataset.branchHours = branch.hours || '';
  card.dataset.branchDate = branch.date || '';
  card.dataset.branchDescription = branch.description || '';
  card.dataset.branchImageUrl = branch.imageUrl || '';
  card.dataset.branchMapUrl = branch.mapUrl || '';
  card.dataset.branchLatitude = branch.latitude != null ? String(branch.latitude) : '';
  card.dataset.branchLongitude = branch.longitude != null ? String(branch.longitude) : '';

  const header = document.createElement('div');
  header.className = 'branch-card-header';
  const details = document.createElement('div');
  details.className = 'branch-main-details';
  const name = document.createElement('div');
  name.className = 'strong branch-name';
  name.textContent = branch.name;
  const code = document.createElement('div');
  code.className = 'branch-code';
  code.textContent = branch.code;
  const address = document.createElement('div');
  address.className = 'muted branch-address';
  address.textContent = branch.address;
  const extra = document.createElement('div');
  extra.className = 'branch-extra';
  extra.textContent = [branch.phone, branch.hours].filter(Boolean).join(' · ');
  extra.hidden = !extra.textContent;
  details.append(name, code, address, extra);

  const actions = document.createElement('div');
  actions.className = 'branch-card-actions';
  const status = document.createElement('span');
  status.className = `badge ${branchStatusClass(branch.status)} branch-status`;
  status.textContent = `● ${branch.status}`;
  actions.appendChild(status);
  appendBranchAction(actions, 'edit', 'Edit', branch.name);
  appendBranchAction(actions, 'remove', 'Remove', branch.name);
  header.append(details, actions);

  const divider = document.createElement('div');
  divider.className = 'divider';
  const stats = document.createElement('div');
  stats.className = 'branch-card-stats';
  appendBranchStat(stats, 'Manager', branch.manager || 'Unassigned');

  card.append(header, divider, stats);
  return card;
}

function findBranchCard(id){
  return [...branchList.querySelectorAll('.branch-card')].find(card => card.dataset.branchId === id);
}

let pendingCreateBranchImage = '';
let pendingEditBranchImage = '';

async function previewBranchPhoto(event, previewId, mode) {
  const file = event.target?.files?.[0];
  const preview = document.getElementById(previewId);
  if (!file) return;
  const optimizer = window.angelizImageOptimizer;
  try {
    const dataUrl = optimizer
      ? await optimizer.optimizeToDataUrl(file, { maxDimension: 1200, maxBytes: 700 * 1024, quality: 0.82 })
      : await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = ev => resolve(String(ev.target?.result || ''));
          reader.onerror = () => reject(new Error('Could not read selected image.'));
          reader.readAsDataURL(file);
        });
    if (mode === 'create') pendingCreateBranchImage = dataUrl;
    else pendingEditBranchImage = dataUrl;
    if (preview) {
      preview.innerHTML = `<img src="${dataUrl.replace(/"/g, '&quot;')}" alt="Branch preview" style="max-height:90px;border-radius:8px;object-fit:cover;">`;
    }
  } catch (err) {
    alert(err?.message || 'Could not process branch photo.');
    event.target.value = '';
  }
}

function openBranchEdit(id){
  const card = findBranchCard(id);
  if(!card) throw new RangeError(`Unknown branch ID: ${id}`);
  editingBranchId = id;
  pendingEditBranchImage = card.dataset.branchImageUrl || '';
  document.getElementById('editBranchTitle').textContent = `Edit ${card.querySelector('.branch-name').textContent}`;
  document.getElementById('editBranchName').value = card.querySelector('.branch-name').textContent;
  document.getElementById('editBranchCode').value = card.dataset.branchCode || '';
  document.getElementById('editBranchAddress').value = card.querySelector('.branch-address').textContent;
  document.getElementById('editBranchDescription').value = card.dataset.branchDescription || '';
  document.getElementById('editBranchPhone').value = card.dataset.branchPhone || '';
  document.getElementById('editBranchEmail').value = card.dataset.branchEmail || '';
  document.getElementById('editBranchHours').value = card.dataset.branchHours || '';
  document.getElementById('editBranchDate').value = card.dataset.branchDate || '';
  document.getElementById('editBranchMapUrl').value = card.dataset.branchMapUrl || '';
  const editLatEl = document.getElementById('editBranchLatitude');
  const editLngEl = document.getElementById('editBranchLongitude');
  if (editLatEl) editLatEl.value = card.dataset.branchLatitude || '';
  if (editLngEl) editLngEl.value = card.dataset.branchLongitude || '';
  const photoInput = document.getElementById('editBranchPhoto');
  if (photoInput) photoInput.value = '';
  const photoPrev = document.getElementById('editBranchPhotoPreview');
  if (photoPrev) {
    photoPrev.innerHTML = pendingEditBranchImage
      ? `<img src="${pendingEditBranchImage.replace(/"/g, '&quot;')}" alt="Branch preview" style="max-height:90px;border-radius:8px;object-fit:cover;">`
      : 'No photo selected';
  }
  document.getElementById('editBranchStatus').value =
    card.querySelector('.branch-status').textContent.replace(/^●\s*/, '');
  openModal('editBranchModal');
}

let isSavingBranchEdits = false;
async function saveBranchEdits(){
  if (isSavingBranchEdits) return;
  const card = findBranchCard(editingBranchId);
  if(!card) return;

  const name = document.getElementById('editBranchName').value.trim();
  const address = document.getElementById('editBranchAddress').value.trim();
  const emailEl = document.getElementById('editBranchEmail');
  if(!name || !address){
    alert('Please enter a branch name and full address.');
    return;
  }
  if(emailEl.value.trim() && !emailEl.checkValidity()){
    alert('Please enter a valid branch email address.');
    return;
  }

  const status = document.getElementById('editBranchStatus').value;
  isSavingBranchEdits = true;
  try {
    await window.ownerAdminApi.updateBranch(editingBranchId, {
      name,
      location: address,
      description: document.getElementById('editBranchDescription')?.value?.trim() || null,
      operatingHours: document.getElementById('editBranchHours')?.value?.trim() || null,
      mapUrl: document.getElementById('editBranchMapUrl')?.value?.trim() || null,
      latitude: document.getElementById('editBranchLatitude')?.value?.trim() !== '' ? Number(document.getElementById('editBranchLatitude').value) : null,
      longitude: document.getElementById('editBranchLongitude')?.value?.trim() !== '' ? Number(document.getElementById('editBranchLongitude').value) : null,
      imageUrl: pendingEditBranchImage || null,
      phone: document.getElementById('editBranchPhone').value.trim() || null,
      email: emailEl.value.trim() || null,
      isActive: status !== 'Closed'
    });
    closeModal('editBranchModal');
    editingBranchId = null;
    await loadBranchesFromDb();
  } catch (err) {
    alert(err.message || 'Could not update branch.');
  } finally {
    isSavingBranchEdits = false;
  }
}

async function removeBranch(card){
  const name = card.querySelector('.branch-name').textContent;
  const branchId = card.dataset.branchId;
  if(!confirm(`Remove ${name}?`)) return;
  try {
    await window.ownerAdminApi.deleteBranch(branchId);
    if(editingBranchId === branchId){
      closeModal('editBranchModal');
      editingBranchId = null;
    }
    await loadBranchesFromDb();
  } catch (err) {
    alert(err.message || 'Could not remove branch.');
  }
}

branchList.addEventListener('click', event => {
  if(!(event.target instanceof Element)) return;
  const button = event.target.closest('[data-branch-action]');
  const card = button?.closest('.branch-card');
  if(!button || !card) return;
  if(button.dataset.branchAction === 'edit') openBranchEdit(card.dataset.branchId);
  if(button.dataset.branchAction === 'remove') removeBranch(card);
});

function openBranchModal(){
  ['branchName','branchAddress','branchDescription','branchPhone','branchEmail','branchHours','branchDate','branchMapUrl','branchLatitude','branchLongitude'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  pendingCreateBranchImage = '';
  const photoInput = document.getElementById('branchPhoto');
  if (photoInput) photoInput.value = '';
  const photoPrev = document.getElementById('branchPhotoPreview');
  if (photoPrev) photoPrev.textContent = 'No photo selected';
  document.getElementById('branchCode').value = nextBranchCode();
  document.getElementById('branchStatus').value='Open';
  openModal('branchModal');
}

let isSavingBranch = false;
async function saveBranch(){
  if (isSavingBranch) return;
  const name=document.getElementById('branchName').value.trim();
  const addr=document.getElementById('branchAddress').value.trim();
  const description=document.getElementById('branchDescription')?.value?.trim() || '';
  const phone=document.getElementById('branchPhone').value.trim();
  const email=document.getElementById('branchEmail').value.trim();
  const hours=document.getElementById('branchHours')?.value?.trim() || '';
  const mapUrl=document.getElementById('branchMapUrl')?.value?.trim() || '';
  const status=document.getElementById('branchStatus').value;

  if(!name||!addr){
    alert('Please fill in branch name and address.');return;
  }
  isSavingBranch = true;
  try {
    await window.ownerAdminApi.createBranch({
      name,
      location: addr,
      description: description || undefined,
      operatingHours: hours || undefined,
      mapUrl: mapUrl || undefined,
      latitude: document.getElementById('branchLatitude')?.value?.trim() !== '' ? Number(document.getElementById('branchLatitude').value) : undefined,
      longitude: document.getElementById('branchLongitude')?.value?.trim() !== '' ? Number(document.getElementById('branchLongitude').value) : undefined,
      imageUrl: pendingCreateBranchImage || undefined,
      phone: phone || undefined,
      email: email || undefined,
      isActive: status !== 'Closed'
    });
    closeModal('branchModal');
    await loadBranchesFromDb();
    alert('Branch saved!');
  } catch (err) {
    alert(err.message || 'Could not save branch.');
  } finally {
    isSavingBranch = false;
  }
}

async function loadBranchesFromDb() {
  if (!window.ownerAdminApi?.getBranches) return;
  try {
    const res = await window.ownerAdminApi.getBranches();
    const items = Array.isArray(res.items) ? res.items : [];
    branchList.querySelectorAll('.branch-card').forEach(c => c.remove());
    let combinedSales = 0;
    const branchSelect = document.getElementById('adminBranch');
    if (branchSelect) branchSelect.replaceChildren();
    items.forEach((b, idx) => {
      combinedSales += Number(b.totalSales || b.sales || 0);
      const card = createBranchCard({
        id: String(b.id),
        name: b.name || `Branch #${b.id}`,
        code: `BR-${String(b.id).padStart(3, '0')}`,
        address: b.location || b.address || '',
        description: b.description || '',
        imageUrl: b.imageUrl || '',
        mapUrl: b.mapUrl || '',
        latitude: b.latitude != null ? b.latitude : null,
        longitude: b.longitude != null ? b.longitude : null,
        phone: b.phone || '',
        email: b.email || '',
        hours: b.operatingHours || '',
        date: b.createdAt ? String(b.createdAt).slice(0, 10) : '',
        status: b.isActive === false ? 'Closed' : 'Open',
        manager: b.managerName || 'Unassigned',
        canControlProductionStatus: Boolean(b.canControlProductionStatus)
      });
      branchList.insertBefore(card, branchEmptyState);
      if (branchSelect) {
        const opt = document.createElement('option');
        opt.value = b.name || `Branch #${b.id}`;
        opt.textContent = b.name || `Branch #${b.id}`;
        branchSelect.append(opt);
      }
      if (idx + 1 >= nextBranchCodeNumber) nextBranchCodeNumber = idx + 2;
    });
    const assignBranchSelect = document.getElementById('assignAdminBranch');
    if (assignBranchSelect && branchSelect) {
      const prevVal = assignBranchSelect.value;
      assignBranchSelect.replaceChildren(...[...branchSelect.options].map(o => o.cloneNode(true)));
      if (prevVal && [...assignBranchSelect.options].some(o => o.value === prevVal)) {
        assignBranchSelect.value = prevVal;
      }
    }
    updateBranchListLayout();
  } catch (err) {
    branchEmptyState.hidden = false;
    branchEmptyState.textContent = `Error loading branches: ${err.message || 'Connection failed'}`;
    branchEmptyState.style.color = '#a61d24';
  }
}

let editingAdminEmail = null;
let adminModalMode = 'create';
let branchAdminsCache = [];

function setAdminModalMode(mode) {
  adminModalMode = mode === 'assign' ? 'assign' : 'create';
  const isAssign = adminModalMode === 'assign';
  const createPanel = document.getElementById('adminCreatePanel');
  const assignPanel = document.getElementById('adminAssignPanel');
  const tabCreate = document.getElementById('adminTabCreate');
  const tabAssign = document.getElementById('adminTabAssign');
  const submitBtn = document.getElementById('adminModalSubmitBtn');
  if (createPanel) createPanel.hidden = isAssign;
  if (assignPanel) assignPanel.hidden = !isAssign;
  if (tabCreate) {
    tabCreate.classList.toggle('is-active', !isAssign);
    tabCreate.setAttribute('aria-selected', String(!isAssign));
  }
  if (tabAssign) {
    tabAssign.classList.toggle('is-active', isAssign);
    tabAssign.setAttribute('aria-selected', String(isAssign));
  }
  if (submitBtn) submitBtn.textContent = isAssign ? 'Assign Admin' : 'Create Account';
  if (isAssign) populateAssignAdminSelect();
}

function populateAssignAdminSelect() {
  const select = document.getElementById('assignAdminSelect');
  if (!select) return;
  const prev = select.value;
  select.replaceChildren();
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = branchAdminsCache.length ? 'Select an existing admin…' : 'No existing admin accounts found';
  select.append(placeholder);
  branchAdminsCache.forEach(admin => {
    const opt = document.createElement('option');
    opt.value = admin.email || String(admin.id || '');
    const currentBranch = admin.branchName || 'Unassigned';
    opt.textContent = `${admin.name || admin.email} (${admin.email}) — ${currentBranch}`;
    select.append(opt);
  });
  if (prev && [...select.options].some(o => o.value === prev)) {
    select.value = prev;
  }
}

document.getElementById('assignAdminSelect')?.addEventListener('change', event => {
  const email = event.target.value;
  const admin = branchAdminsCache.find(a => (a.email || String(a.id || '')) === email);
  if (!admin) return;
  const branchSel = document.getElementById('assignAdminBranch');
  const roleSel = document.getElementById('assignAdminRole');
  const statusSel = document.getElementById('assignAdminStatus');
  if (roleSel && admin.role) roleSel.value = admin.role;
  if (statusSel && admin.status) statusSel.value = admin.status;
  if (branchSel) {
    const target = String(admin.branchName || '').trim().toLowerCase();
    const matchOpt = [...branchSel.options].find(opt =>
      opt.value.toLowerCase() === target || opt.textContent.trim().toLowerCase() === target
    );
    branchSel.value = matchOpt ? matchOpt.value : '';
  }
});

function openAdminModal(initialMode = 'create'){
  editingAdminEmail = null;
  ['adminFName','adminLName','adminEmail','adminPhone','adminPassword','adminConfirmPassword'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  const roleEl = document.getElementById('adminRole');
  const statusEl = document.getElementById('adminStatus');
  if (roleEl) roleEl.value = 'Branch Manager';
  if (statusEl) statusEl.value = 'Active';
  setAdminModalMode(initialMode);
  openModal('adminModal');
}

async function loadBranchAdmins() {
  try {
    const res = await fetch('/api/v1/admin/branch-admins', { credentials: 'include' });
    if (!res.ok) throw new Error('Could not load branch admin accounts.');
    const payload = await res.json();
    branchAdminsCache = Array.isArray(payload.items) ? payload.items : [];
    populateAssignAdminSelect();
  } catch (_err) {
  }
}

async function saveAdmin(){
  let adminRequestBody;

  if (adminModalMode === 'assign') {
    const selectedEmail = document.getElementById('assignAdminSelect')?.value || '';
    const targetBranch = document.getElementById('assignAdminBranch')?.value || '';
    const targetRole = document.getElementById('assignAdminRole')?.value || 'Branch Manager';
    const targetStatus = document.getElementById('assignAdminStatus')?.value || 'Active';
    const admin = branchAdminsCache.find(a => (a.email || String(a.id || '')) === selectedEmail);
    if (!admin) {
      alert('Please select an existing admin account to assign.');
      return;
    }
    if (!targetBranch) {
      alert('Please select a branch to assign this admin to.');
      return;
    }
    const nameParts = String(admin.name || admin.email || 'Branch Admin').trim().split(/\s+/);
    const firstName = nameParts[0] || 'Branch';
    const lastName = nameParts.slice(1).join(' ') || 'Admin';
    adminRequestBody = {
      firstName,
      lastName,
      email: admin.email,
      previousEmail: admin.email,
      phone: admin.phone || '',
      role: targetRole,
      branchName: targetBranch,
      status: targetStatus,
      password: ''
    };
  } else {
    const fname = document.getElementById('adminFName').value.trim();
    const lname = document.getElementById('adminLName').value.trim();
    const email = document.getElementById('adminEmail').value.trim();
    const phone = document.getElementById('adminPhone').value.trim();
    const pass = document.getElementById('adminPassword').value;
    const confirmPass = document.getElementById('adminConfirmPassword').value;

    const role = document.getElementById('adminRole').value;
    const branch = document.getElementById('adminBranch').value;
    const status = document.getElementById('adminStatus').value;

    const isEditing = Boolean(editingAdminEmail);
    if (!fname || !lname || !email || !phone || !branch || (!isEditing && !pass)) {
      alert('Please fill in all required fields including Assigned Branch.'); return;
    }
    if (pass && pass.length < 12) {
      alert('Temporary password must be at least 12 characters.'); return;
    }
    if (pass && pass !== confirmPass) {
      alert('Passwords do not match.'); return;
    }

    adminRequestBody = {
      firstName: fname,
      lastName: lname,
      email,
      ...(editingAdminEmail ? { previousEmail: editingAdminEmail } : {}),
      phone,
      role,
      branchName: branch,
      status,
      password: pass
    };
  }

  try {
    if (window.ownerAdminApi?.createBranchAdmin) {
      await window.ownerAdminApi.createBranchAdmin(adminRequestBody);
    } else {
      const csrfRes = await fetch('/api/v1/auth/csrf', { credentials: 'include' });
      const csrfData = csrfRes.ok ? await csrfRes.json() : {};
      const res = await fetch('/api/v1/admin/branch-admins', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(csrfData.csrfToken ? { 'X-CSRF-Token': csrfData.csrfToken } : {})
        },
        body: JSON.stringify(adminRequestBody)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not save branch admin account.');
    }
  } catch (err) {
    alert(err.message || 'Could not save branch admin account.');
    return;
  }

  await Promise.all([loadBranchAdmins(), loadBranchesFromDb()]);
  closeModal('adminModal');
  alert(adminModalMode === 'assign' ? 'Admin assigned to branch!' : 'Branch admin account created!');
}

let dbBranchReportsCache = [];
let currentReportId = null;

function readBranchReports() {
  return dbBranchReportsCache;
}

async function loadBranchReportsFromDb() {
  const tbody = document.getElementById('branchReportRows');
  if (!window.ownerAdminApi?.getBranchReports) return;
  try {
    const res = await window.ownerAdminApi.getBranchReports();
    const items = Array.isArray(res.items) ? res.items : [];
    dbBranchReportsCache = items.map(item => {
      const rd = (item.reportData && typeof item.reportData === 'object') ? item.reportData : {};
      const legacyOrders = rd.successfulOrders && typeof rd.successfulOrders === 'object' ? rd.successfulOrders : {};
      const branchOrders = rd.orders && typeof rd.orders === 'object' ? rd.orders : {};
      const mergedOrders = {
        customCakes: legacyOrders.customCakes ?? branchOrders.successCake ?? 0,
        grazingTables: legacyOrders.grazingTables ?? branchOrders.successGrazing ?? 0,
        pastryBuffets: legacyOrders.pastryBuffets ?? branchOrders.successBuffet ?? 0,
        foodBundles: legacyOrders.foodBundles ?? branchOrders.successBundles ?? 0,
        partyPackages: legacyOrders.partyPackages ?? branchOrders.successPackages ?? 0
      };
      const rawSales = rd.sales && typeof rd.sales === 'object' ? rd.sales : {};
      const rawCash = rd.cashChecking && typeof rd.cashChecking === 'object' ? rd.cashChecking : {};
      const mergedSales = {
        ...rawSales,
        totalSales: rawSales.totalSales ?? 0,
        actualCash: rawSales.actualCash ?? rawCash.actualCash ?? 0,
        cashVariance: rawSales.cashVariance ?? rawCash.cashVariance ?? 0,
        posTransactions: rawSales.posTransactions ?? 0,
        posSales: rawSales.posSales ?? 0
      };
      const rawProducts = Array.isArray(rd.products) ? rd.products : [];
      const rawWaste = Array.isArray(rd.waste) ? rd.waste : [];
      const legacyMissingWaste = rawWaste.filter(w =>
        String(w.source || '').toLowerCase() === 'delivery_shortage'
        || String(w.reason || '').toLowerCase() === 'missing'
      );
      const waste = rawWaste.filter(w => !legacyMissingWaste.includes(w));
      const legacyMissingByProduct = new Map();
      legacyMissingWaste.forEach(w => {
        const key = String(w.product || '').trim().toLowerCase();
        if (key) legacyMissingByProduct.set(key, (legacyMissingByProduct.get(key) || 0) + (Number(w.quantity) || 0));
      });
      const storedOthers = Array.isArray(rd.others) ? rd.others : [];
      const others = [
        ...storedOthers,
        ...legacyMissingWaste.map(w => ({
          ...w,
          reason: w.reason || 'missing',
          reasonLabel: w.reasonLabel || 'Missing',
          source: 'delivery_shortage'
        }))
      ];
      const hasLegacyMissing = legacyMissingWaste.length > 0;
      const products = rawProducts.map(p => {
        const missingQty = legacyMissingByProduct.get(String(p.name || '').trim().toLowerCase()) || 0;
        if (missingQty <= 0) return p;
        const onHandOpening = Number(p.onHandOpening) || 0;
        const delivered = Math.max(0, (Number(p.delivered) || 0) - missingQty);
        const productWaste = Math.max(0, (Number(p.waste) || 0) - missingQty);
        return {
          ...p,
          delivered,
          waste: productWaste,
          closingOnHand: onHandOpening
        };
      });
      const rawTotals = rd.totals && typeof rd.totals === 'object' ? rd.totals : {};
      const computedOnHand = products.reduce((sum, p) => sum + (Number(p.onHandOpening) || 0), 0);
      const computedDelivered = products.reduce((sum, p) => sum + (Number(p.delivered) || 0), 0);
      const computedSold = products.reduce((sum, p) => sum + (Number(p.sold) || 0), 0);
      const computedWaste = waste.reduce((sum, w) => sum + (Number(w.quantity) || 0), 0)
        || products.reduce((sum, p) => sum + (Number(p.waste) || 0), 0);
      const computedExpired = waste.filter(w => w.isExpired || String(w.reason || '').toLowerCase() === 'expired')
        .reduce((sum, w) => sum + (Number(w.quantity) || 0), 0);
      const computedOthers = others.reduce((sum, entry) => sum + (Number(entry.quantity) || 0), 0);
      const computedClosing = products.reduce((sum, p) => sum + (Number(p.closingOnHand) || 0), 0);
      const mergedTotals = {
        productsTracked: Number(rawTotals.productsTracked ?? products.length) || 0,
        totalOnHand: Number(rawTotals.totalOnHand ?? computedOnHand) || 0,
        totalDelivered: Number(hasLegacyMissing ? computedDelivered : (rawTotals.totalDelivered ?? computedDelivered)) || 0,
        totalSold: Number(rawTotals.totalSold ?? computedSold) || 0,
        totalWaste: Number(hasLegacyMissing ? computedWaste : (rawTotals.totalWaste ?? computedWaste)) || 0,
        totalExpired: Number(hasLegacyMissing ? computedExpired : (rawTotals.totalExpired ?? computedExpired)) || 0,
        totalOthers: Number(rawTotals.totalOthers ?? computedOthers) || 0,
        totalClosing: Number(hasLegacyMissing ? computedClosing : (rawTotals.totalClosing ?? computedClosing)) || 0
      };
      const dateIso = item.reportDate ? String(item.reportDate).slice(0, 10) : (rd.reportDate || '');
      const dateDigits = dateIso.replace(/-/g, '');
      const formattedReportCode = rd.reportCode || (dateDigits.length === 8
        ? `INV-${dateDigits.slice(0, 4)}-${dateDigits.slice(4)}-${String(item.id).padStart(2, '0')}`
        : `INV-${String(item.id).padStart(4, '0')}`);
      return {
        id: String(item.id),
        reportCode: formattedReportCode,
        reportType: rd.reportType || (products.length ? 'inventory' : 'legacy'),
        branchName: rd.branchName || item.branch?.name || `Branch #${item.branchId}`,
        branchManager: rd.branchManager || item.managerName || 'Branch Manager',
        reportDate: dateIso,
        submittedAt: item.submittedAt || rd.submittedAt || item.createdAt || '',
        status: rd.status || 'Submitted',
        products,
        waste,
        others,
        totals: mergedTotals,
        successfulOrders: mergedOrders,
        sales: mergedSales,
        deliveryLog: Array.isArray(rd.deliveryLog) ? rd.deliveryLog : [],
        notes: rd.notes || '',
        rawReportData: rd
      };
    });
    const reportsWeekEl = document.getElementById('branchReportsWeekKpi');
    if (reportsWeekEl) {
      const weeklyReports = dbBranchReportsCache.filter(r => isDateInCurrentWeek(r.reportDate || r.submittedAt)).length;
      reportsWeekEl.textContent = String(weeklyReports);
    }
    renderBranchReports();
  } catch (err) {
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="10" role="alert" style="color:#a61d24;">Error loading daily branch reports: ${String(err.message || 'Connection failed').replace(/[<>&]/g, '')}</td></tr>`;
    }
  }
}

let dbStockRequestsCache = [];

async function loadStockRequestsFromDb() {
  const tbody = document.getElementById('stockRequestRows');
  if (!tbody) return;
  try {
    const res = await fetch('/api/v1/admin/stock-requests', { credentials: 'include' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Could not load stock requests.');
    const items = Array.isArray(data?.items) ? data.items : [];
    dbStockRequestsCache = items.map(n => ({
      id: String(n.id),
      createdAt: n.createdAt ? String(n.createdAt).slice(0, 10) : '',
      sourceBranchName: n.sourceBranchName || 'Branch',
      targetBranchName: n.targetBranchName || 'Owner / Main',
      productName: n.productName || n.title || 'Product',
      qty: Number(n.qty || 0),
      approvedQty: n.approvedQty != null ? Number(n.approvedQty) : Number(n.qty || 0),
      receivedQty: n.receivedQty != null ? Number(n.receivedQty) : null,
      missingQty: Number(n.missingQty || 0),
      missingReasonLabel: n.missingReasonLabel || n.missingReason || '',
      neededBy: n.preferredDate || '—',
      reason: n.ownerNote ? `${n.reason || 'Restock'} (Owner: ${n.ownerNote})` : (n.reason || n.message || ''),
      status: n.status || 'Pending',
      rawDetails: n.details || {}
    }));
    const stockWeekEl = document.getElementById('stockRequestsWeekKpi');
    if (stockWeekEl) {
      const weeklyStockReqs = dbStockRequestsCache.filter(r => isDateInCurrentWeek(r.createdAt)).length;
      stockWeekEl.textContent = String(weeklyStockReqs);
    }
    renderStockRequests();
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="9" role="alert" style="color:#a61d24;">Error loading stock requests: ${String(err.message || 'Connection failed').replace(/[<>&]/g, '')}</td></tr>`;
  }
}

async function updateStockRequestStatus(reqId, nextStatus) {
  const item = dbStockRequestsCache.find(r => r.id === String(reqId));
  if (!item || !window.ownerAdminApi?.mutateJson) return;
  let approvedQty;
  if (nextStatus === 'Approved') {
    const qtyInput = window.prompt(
      `Maximum delivery quantity for ${item.sourceBranchName} (${item.productName} — requested ${item.qty} units):`,
      String(item.qty || 1)
    );
    if (qtyInput === null) return;
    const parsedQty = Number(String(qtyInput).trim());
    if (!Number.isInteger(parsedQty) || parsedQty < 1 || parsedQty > 100000) {
      alert('Please enter a valid whole-number maximum delivery quantity (1 to 100,000).');
      return;
    }
    approvedQty = parsedQty;
  }
  const noteInput = window.prompt(
    nextStatus === 'Approved'
      ? `Optional delivery/dispatch note for ${item.sourceBranchName}:`
      : `Optional reason for rejecting ${item.sourceBranchName}'s request:`,
    ''
  );
  if (noteInput === null) return;
  try {
    const payload = { status: nextStatus, ownerNote: String(noteInput || '').trim() };
    if (approvedQty !== undefined) payload.approvedQty = approvedQty;
    await window.ownerAdminApi.mutateJson(
      'PATCH',
      `/api/v1/admin/stock-requests/${encodeURIComponent(item.id)}/decision`,
      payload
    );
    await loadStockRequestsFromDb();
  } catch (err) {
    alert(err.message || 'Could not update stock request status.');
  }
}

function renderStockRequests() {
  const tbody = document.getElementById('stockRequestRows');
  if (!tbody) return;
  const branchSelect = document.getElementById('stockRequestBranchFilter');
  if (branchSelect) {
    const prev = branchSelect.dataset.bound ? branchSelect.value : bmSelectedStockBranch;
    const knownBranches = getBranchListForSales().map(b => b.name).filter(Boolean);
    const branchNames = [...new Set([
      ...knownBranches,
      ...dbStockRequestsCache.map(r => r.sourceBranchName).filter(Boolean)
    ])].sort();
    branchSelect.replaceChildren();
    const allOpt = document.createElement('option');
    allOpt.value = '';
    allOpt.textContent = 'All Branches';
    branchSelect.append(allOpt);
    branchNames.forEach(name => {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      branchSelect.append(opt);
    });
    if (prev && branchNames.includes(prev)) {
      branchSelect.value = prev;
    } else if (!branchNames.length && prev) {
      const pendingOpt = document.createElement('option');
      pendingOpt.value = prev;
      pendingOpt.textContent = prev;
      branchSelect.append(pendingOpt);
      branchSelect.value = prev;
    }
    if (!branchSelect.dataset.bound) {
      branchSelect.dataset.bound = '1';
      branchSelect.addEventListener('change', () => {
        bmSelectedStockBranch = branchSelect.value;
        saveBmFilterState({ stockBranch: bmSelectedStockBranch });
        renderStockRequests();
      });
    }
  }
  const selectedBranch = branchSelect ? branchSelect.value : bmSelectedStockBranch;
  const list = selectedBranch
    ? dbStockRequestsCache.filter(r => r.sourceBranchName === selectedBranch)
    : dbStockRequestsCache;

  tbody.replaceChildren();
  if (!list.length) {
    const tr = document.createElement('tr');
    const td = document.createElement('td');
    td.colSpan = 9;
    td.className = 'muted';
    td.textContent = selectedBranch ? `No stock requests from ${selectedBranch}.` : 'No branch stock requests have been submitted yet.';
    tr.appendChild(td);
    tbody.appendChild(tr);
    return;
  }

  list.forEach(req => {
    const tr = document.createElement('tr');
    [
      req.createdAt || '—',
      req.sourceBranchName,
      req.targetBranchName,
      req.productName,
      req.qty
        ? (String(req.status || '').toLowerCase() === 'received'
            ? `${req.receivedQty == null ? Math.max(0, req.approvedQty - req.missingQty) : req.receivedQty} / ${req.approvedQty} received${req.missingQty > 0 ? ` · ${req.missingQty} missing${req.missingReasonLabel ? ` (${req.missingReasonLabel})` : ''}` : ''}`
            : (req.approvedQty && req.approvedQty !== req.qty && String(req.status || '').toLowerCase() === 'approved'
                ? `${req.qty} units (Max ${req.approvedQty})`
                : `${req.qty} units`))
        : '—',
      req.neededBy,
      req.reason
    ].forEach(val => {
      const td = document.createElement('td');
      td.textContent = val;
      tr.appendChild(td);
    });

    const statusTd = document.createElement('td');
    const badge = document.createElement('span');
    const stLower = String(req.status || 'Pending').toLowerCase();
    badge.className = `badge ${stLower === 'approved' ? 'badge-teal' : stLower === 'rejected' ? 'badge-red' : (stLower === 'received' || stLower === 'reviewed') ? 'badge-blue' : 'badge-amber'}`;
    badge.textContent = req.status || 'Pending';
    statusTd.appendChild(badge);
    tr.appendChild(statusTd);

    const actionTd = document.createElement('td');
    if (stLower === 'pending') {
      const approveBtn = document.createElement('button');
      approveBtn.type = 'button';
      approveBtn.className = 'btn btn-teal btn-sm';
      approveBtn.textContent = 'Approve';
      approveBtn.style.marginRight = '6px';
      approveBtn.addEventListener('click', () => updateStockRequestStatus(req.id, 'Approved'));

      const rejectBtn = document.createElement('button');
      rejectBtn.type = 'button';
      rejectBtn.className = 'btn btn-outline btn-sm';
      rejectBtn.textContent = 'Reject';
      rejectBtn.addEventListener('click', () => updateStockRequestStatus(req.id, 'Rejected'));

      actionTd.append(approveBtn, rejectBtn);
    } else {
      const doneSpan = document.createElement('span');
      doneSpan.className = 'muted';
      doneSpan.textContent = req.status;
      actionTd.appendChild(doneSpan);
    }
    tr.appendChild(actionTd);
    tbody.appendChild(tr);
  });
}

window.refreshOwnerBranchManagement = function () {
  loadBranchesFromDb();
  loadWeeklyCombinedSales();
  loadBranchAdmins();
  loadBranchReportsFromDb();
  loadStockRequestsFromDb();
};

window.refreshOwnerBranchManagement();

function reportMoney(value) {
  return `₱${(Number(value) || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function reportCell(value) {
  const cell = document.createElement('td');
  cell.textContent = value;
  return cell;
}

function reportOrderSummary(report) {
  const labels = [
    ['Custom cakes', report.successfulOrders?.customCakes],
    ['Grazing tables', report.successfulOrders?.grazingTables],
    ['Pastry buffets', report.successfulOrders?.pastryBuffets],
    ['Food bundles', report.successfulOrders?.foodBundles],
    ['Party packages', report.successfulOrders?.partyPackages]
  ].filter(([, quantity]) => Number(quantity) > 0);
  return labels.length ? labels.map(([label, quantity]) => `${quantity} ${label}`).join(' / ') : 'No completed orders reported';
}

const sbrEsc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

const sbrFmt = n => (Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });

const sbrFmtDate = iso => {
  if (!iso) return '—';
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

const sbrFmtDateTime = iso => {
  if (!iso) return 'Not available';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-US', { month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
};

function isReportAcknowledged(status) {
  const s = String(status || '').toLowerCase();
  return s === 'acknowledged' || s === 'reviewed';
}

function sbrStatusChip(status) {
  if (isReportAcknowledged(status)) {
    return `<span class="sbr-st sbr-st-acknowledged">
      <svg class="sbr-ico" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>
      Acknowledged
    </span>`;
  }
  return `<span class="sbr-st sbr-st-submitted">
    <svg class="sbr-ico" viewBox="0 0 24 24"><path d="M12 8v4l3 2"/><circle cx="12" cy="12" r="9"/></svg>
    Submitted
  </span>`;
}

function showBranchReportToast(message, type = 'success') {
  const container = document.getElementById('branchReportToastContainer');
  if (!container) return;
  const toast = document.createElement('div');
  toast.className = `sbr-toast sbr-toast-${type}`;
  toast.textContent = message;
  container.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add('show'));
  setTimeout(() => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 320);
  }, 3200);
}

function renderBranchReports() {
  const tbody = document.getElementById('branchReportRows');
  if (!tbody) return;
  const allReports = readBranchReports().sort((a, b) => String(b.submittedAt || b.reportDate).localeCompare(String(a.submittedAt || a.reportDate)));
  const branchSelect = document.getElementById('branchReportBranchFilter');
  if (branchSelect) {
    const prev = branchSelect.dataset.bound ? branchSelect.value : bmSelectedReportBranch;
    const knownBranches = getBranchListForSales().map(b => b.name).filter(Boolean);
    const branchNames = [...new Set([
      ...knownBranches,
      ...allReports.map(r => r.branchName).filter(Boolean)
    ])].sort();
    branchSelect.replaceChildren();
    const allOpt = document.createElement('option');
    allOpt.value = '';
    allOpt.textContent = 'All Branches';
    branchSelect.append(allOpt);
    branchNames.forEach(name => {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      branchSelect.append(opt);
    });
    if (prev && branchNames.includes(prev)) {
      branchSelect.value = prev;
    } else if (!branchNames.length && prev) {
      const pendingOpt = document.createElement('option');
      pendingOpt.value = prev;
      pendingOpt.textContent = prev;
      branchSelect.append(pendingOpt);
      branchSelect.value = prev;
    }
    if (!branchSelect.dataset.bound) {
      branchSelect.dataset.bound = '1';
      branchSelect.addEventListener('change', () => {
        bmSelectedReportBranch = branchSelect.value;
        saveBmFilterState({ reportBranch: bmSelectedReportBranch });
        renderBranchReports();
      });
    }
  }
  const selectedBranch = branchSelect ? branchSelect.value : bmSelectedReportBranch;
  const reports = selectedBranch
    ? allReports.filter(r => String(r.branchName || '') === selectedBranch)
    : allReports;

  const countEl = document.getElementById('branchReportCount');
  if (countEl) countEl.textContent = `${reports.length} report${reports.length === 1 ? '' : 's'}`;

  tbody.replaceChildren();
  if (!reports.length) {
    const row = document.createElement('tr');
    const cell = reportCell(selectedBranch ? `No daily reports submitted for ${selectedBranch}.` : 'No branch reports have been submitted yet.');
    cell.colSpan = 10;
    cell.className = 'muted';
    row.appendChild(cell);
    tbody.appendChild(row);
    return;
  }

  reports.forEach(report => {
    const row = document.createElement('tr');
    row.className = 'sbr-row';
    row.dataset.reportId = report.id;
    const isInventory = report.reportType === 'inventory' || (Array.isArray(report.products) && report.products.length > 0);
    const t = report.totals || {};

    const legacyDelivered = Array.isArray(report.deliveryLog)
      ? report.deliveryLog.reduce((sum, delivery) => {
          if (!delivery || typeof delivery !== 'object') return sum;
          if (Array.isArray(delivery.items)) return sum + delivery.items.reduce((s, it) => s + (Number(it.qty) || 0), 0);
          return sum + (Number(delivery.quantity ?? delivery.qty ?? 1) || 0);
        }, 0)
      : 0;
    const legacySold = Object.values(report.successfulOrders || {}).reduce((s, v) => s + (Number(v) || 0), 0);

    const productsCount = isInventory ? Number(t.productsTracked || 0) : (Array.isArray(report.deliveryLog) ? report.deliveryLog.length : 0);
    const deliveredVal = isInventory ? Number(t.totalDelivered || 0) : legacyDelivered;
    const soldVal = isInventory ? Number(t.totalSold || 0) : legacySold;
    const wasteVal = isInventory ? Number(t.totalWaste || 0) : 0;
    const othersVal = isInventory ? Number(t.totalOthers || 0) : 0;
    const expiredVal = isInventory ? Number(t.totalExpired || 0) : 0;

    row.innerHTML = `
      <td><span class="sbr-id">${sbrEsc(report.reportCode || report.id)}</span></td>
      <td><span class="sbr-branch">${sbrEsc(report.branchName || '—')}</span></td>
      <td>${sbrEsc(sbrFmtDate(report.reportDate))}</td>
      <td><span class="sbr-num">${sbrFmt(productsCount)}</span></td>
      <td><span class="sbr-num mint">${sbrFmt(deliveredVal)}</span></td>
      <td><span class="sbr-num pink">${sbrFmt(soldVal)}</span></td>
      <td><span class="sbr-num ${wasteVal === 0 ? 'zero' : 'amber'}">${sbrFmt(wasteVal)}${expiredVal ? ' · ' + sbrFmt(expiredVal) + ' exp' : ''}</span></td>
      <td><span class="sbr-num ${othersVal === 0 ? 'zero' : 'blue'}">${sbrFmt(othersVal)}</span></td>
      <td>${sbrStatusChip(report.status)}</td>
      <td>
        <button type="button" class="sbr-btn-view" data-view-report="${sbrEsc(report.id)}">
          <svg class="sbr-ico" viewBox="0 0 24 24"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
          View
        </button>
      </td>
    `;

    row.addEventListener('click', e => {
      if (e.target.closest('.sbr-btn-view')) return;
      openReportView(report.id);
    });
    row.querySelector('.sbr-btn-view')?.addEventListener('click', e => {
      e.stopPropagation();
      openReportView(report.id);
    });
    tbody.appendChild(row);
  });
  window.angelizPaginateTable?.(tbody, { pageSize: 10 });
}

function appendReportMetric(container, label, value) {
  const row = document.createElement('div');
  row.className = 'metric-row';
  const labelElement = document.createElement('span');
  labelElement.className = 'metric-label';
  labelElement.textContent = label;
  const valueElement = document.createElement('span');
  valueElement.className = 'metric-value';
  valueElement.textContent = value;
  row.append(labelElement, valueElement);
  container.appendChild(row);
}

function appendReportBlock(container, title) {
  const block = document.createElement('section');
  block.className = 'report-block';
  const heading = document.createElement('div');
  heading.className = 'report-block-title';
  heading.textContent = title;
  block.appendChild(heading);
  container.appendChild(block);
  return block;
}

function buildSbrProductsTable(report) {
  const products = Array.isArray(report.products) ? report.products : [];
  const wrap = document.createElement('div');
  wrap.className = 'sbr-detail-wrap';

  if (!products.length) {
    wrap.innerHTML = '<div class="sbr-empty">No products were included in this report.</div>';
    return wrap;
  }

  const table = document.createElement('table');
  table.className = 'sbr-data-table';
  table.innerHTML = `
    <thead>
      <tr>
        <th style="min-width:170px">Product Name</th>
        <th>Unit</th>
        <th class="col-onhand">On Hand<small>opening</small></th>
        <th class="col-delivered">Delivered<small>received</small></th>
        <th class="col-sold">Sold<small>today</small></th>
        <th class="col-waste">Waste<small>logged</small></th>
        <th class="col-closing">Closing<small>on hand</small></th>
      </tr>
    </thead>
    <tbody></tbody>
    <tfoot></tfoot>
  `;

  const tbody = table.querySelector('tbody');
  products.forEach(p => {
    const waste = Number(p.waste) || 0;
    const closing = Number(p.closingOnHand) || 0;
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><span class="sbr-cell product">${sbrEsc(p.name)}</span></td>
      <td><span class="sbr-cell">${sbrEsc(p.unit || 'pcs')}</span></td>
      <td><span class="sbr-cell num">${sbrFmt(p.onHandOpening)}</span></td>
      <td><span class="sbr-cell num mint">${sbrFmt(p.delivered)}</span></td>
      <td><span class="sbr-cell num pink">${sbrFmt(p.sold)}</span></td>
      <td><span class="sbr-cell num ${waste === 0 ? 'zero' : 'amber'}">${sbrFmt(waste)}</span></td>
      <td><span class="sbr-cell num ${closing < 0 ? 'neg' : 'mint'}">${sbrFmt(closing)}</span></td>
    `;
    tbody.appendChild(tr);
  });

  const sum = k => products.reduce((s, p) => s + (Number(p[k]) || 0), 0);
  table.querySelector('tfoot').innerHTML = `
    <tr>
      <td colspan="2"><span class="sbr-cell label">Totals</span></td>
      <td><span class="sbr-cell num">${sbrFmt(sum('onHandOpening'))}</span></td>
      <td><span class="sbr-cell num">${sbrFmt(sum('delivered'))}</span></td>
      <td><span class="sbr-cell num">${sbrFmt(sum('sold'))}</span></td>
      <td><span class="sbr-cell num">${sbrFmt(sum('waste'))}</span></td>
      <td><span class="sbr-cell num">${sbrFmt(sum('closingOnHand'))}</span></td>
    </tr>
  `;

  wrap.appendChild(table);
  return wrap;
}

function buildSbrWasteTable(report) {
  const waste = Array.isArray(report.waste) ? report.waste : [];
  const wrap = document.createElement('div');
  wrap.className = 'sbr-detail-wrap amber';

  if (!waste.length) {
    wrap.innerHTML = '<div class="sbr-empty"><strong>No waste or expired items were logged</strong> for this report.</div>';
    return wrap;
  }

  const unitByName = {};
  (report.products || []).forEach(p => { unitByName[p.name] = p.unit; });

  const table = document.createElement('table');
  table.className = 'sbr-data-table amber';
  table.innerHTML = `
    <thead>
      <tr>
        <th style="min-width:170px">Product</th>
        <th>Quantity</th>
        <th>Reason</th>
      </tr>
    </thead>
    <tbody></tbody>
  `;

  const tbody = table.querySelector('tbody');
  waste.forEach(w => {
    const unit = unitByName[w.product] || '';
    const qty = sbrFmt(w.quantity) + (unit ? ' ' + sbrEsc(unit) : '');
    const isExp = Boolean(w.isExpired || String(w.reason || '').toLowerCase() === 'expired');
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><span class="sbr-cell product">${sbrEsc(w.product)}</span></td>
      <td><span class="sbr-cell num amber">${qty}</span></td>
      <td><span class="sbr-cell ${isExp ? 'neg' : 'amber'}">${sbrEsc(w.reasonLabel || w.reason || '—')}</span></td>
    `;
    tbody.appendChild(tr);
  });

  wrap.appendChild(table);
  return wrap;
}

function buildSbrOthersTable(report) {
  const others = Array.isArray(report.others) ? report.others : [];
  const wrap = document.createElement('div');
  wrap.className = 'sbr-detail-wrap';

  if (!others.length) {
    wrap.innerHTML = '<div class="sbr-empty"><strong>No delivery shortages were reported under Others</strong> for this report.</div>';
    return wrap;
  }

  const unitByName = {};
  (report.products || []).forEach(p => { unitByName[p.name] = p.unit; });

  const table = document.createElement('table');
  table.className = 'sbr-data-table';
  table.innerHTML = `
    <thead>
      <tr>
        <th style="min-width:170px">Product</th>
        <th>Quantity</th>
        <th>Reason</th>
      </tr>
    </thead>
    <tbody></tbody>
  `;

  const tbody = table.querySelector('tbody');
  others.forEach(entry => {
    const unit = unitByName[entry.product] || '';
    const qty = sbrFmt(entry.quantity) + (unit ? ' ' + sbrEsc(unit) : '');
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><span class="sbr-cell product">${sbrEsc(entry.product)}</span></td>
      <td><span class="sbr-cell num blue">${qty}</span></td>
      <td><span class="sbr-cell">${sbrEsc(entry.reasonLabel || entry.reason || 'Missing')}</span></td>
    `;
    tbody.appendChild(tr);
  });

  wrap.appendChild(table);
  return wrap;
}

function buildSbrReasonChips(report) {
  const waste = Array.isArray(report.waste) ? report.waste : [];
  if (!waste.length) return null;

  const byReason = {};
  waste.forEach(w => {
    const key = w.reasonLabel || w.reason || 'Other';
    const isExp = Boolean(w.isExpired || String(w.reason || '').toLowerCase() === 'expired');
    if (!byReason[key]) byReason[key] = { qty: 0, expired: isExp };
    byReason[key].qty += Number(w.quantity) || 0;
  });

  const chips = document.createElement('div');
  chips.className = 'sbr-reason-chips';
  Object.entries(byReason).forEach(([label, info]) => {
    const chip = document.createElement('span');
    chip.className = 'sbr-reason-chip' + (info.expired ? ' expired' : '');
    chip.innerHTML = `${sbrEsc(label)} <span class="count">${sbrFmt(info.qty)}</span>`;
    chips.appendChild(chip);
  });
  return chips;
}

function renderReportModalFooter(report) {
  const footMeta = document.getElementById('reportViewFootMeta');
  if (footMeta) {
    footMeta.innerHTML = `Submitted by <strong>${sbrEsc(report.branchManager || 'Branch Manager')}</strong> · ${sbrEsc(sbrFmtDateTime(report.submittedAt))}`;
  }
  const ackBtn = document.getElementById('markReportReviewedBtn');
  if (!ackBtn) return;
  if (isReportAcknowledged(report.status)) {
    ackBtn.disabled = true;
    ackBtn.classList.add('acknowledged');
    ackBtn.innerHTML = '<svg class="sbr-ico" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg> Report Acknowledged';
  } else {
    ackBtn.disabled = false;
    ackBtn.classList.remove('acknowledged');
    ackBtn.innerHTML = '<svg class="sbr-ico" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg> Acknowledge Report';
  }
}

function openReportView(reportId) {
  const report = readBranchReports().find(item => item.id === reportId);
  if (!report) return;
  currentReportId = report.id;

  const meta = document.getElementById('reportViewMeta');
  if (meta) {
    meta.innerHTML = `
      <span class="sbr-meta-item">
        <svg class="sbr-ico" viewBox="0 0 24 24"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0z"/><circle cx="12" cy="10" r="3"/></svg>
        ${sbrEsc(report.branchName || 'Branch')}
      </span>
      <span class="sbr-meta-item">
        <svg class="sbr-ico" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/></svg>
        ${sbrEsc(sbrFmtDate(report.reportDate))}
      </span>
      <span class="sbr-meta-item">
        <svg class="sbr-ico" viewBox="0 0 24 24"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
        Prepared by <strong>${sbrEsc(report.branchManager || 'Branch Manager')}</strong>
      </span>
      <span class="sbr-meta-item">
        <svg class="sbr-ico" viewBox="0 0 24 24"><path d="M9 3h6"/><path d="M9 21h6"/><path d="M6 6h12v12H6z"/></svg>
        ${sbrEsc(report.reportCode || report.id)}
      </span>
    `;
  }

  const content = document.getElementById('reportViewContent');
  content.replaceChildren();

  const isInventory = report.reportType === 'inventory' || (Array.isArray(report.products) && report.products.length > 0);
  const t = report.totals || {};

  if (isInventory) {
    const stats = document.createElement('div');
    stats.className = 'sbr-summary-grid';
    stats.innerHTML = `
      <div class="sbr-stat-card"><span class="sc-label">Products</span><span class="sc-value">${sbrFmt(t.productsTracked)}</span></div>
      <div class="sbr-stat-card"><span class="sc-label">On Hand</span><span class="sc-value">${sbrFmt(t.totalOnHand)}</span></div>
      <div class="sbr-stat-card mint"><span class="sc-label">Delivered</span><span class="sc-value">${sbrFmt(t.totalDelivered)}</span></div>
      <div class="sbr-stat-card pink"><span class="sc-label">Sold</span><span class="sc-value">${sbrFmt(t.totalSold)}</span></div>
      <div class="sbr-stat-card amber"><span class="sc-label">Waste</span><span class="sc-value">${sbrFmt(t.totalWaste)}</span></div>
      <div class="sbr-stat-card"><span class="sc-label">Others</span><span class="sc-value">${sbrFmt(t.totalOthers)}</span></div>
      <div class="sbr-stat-card amber"><span class="sc-label">Expired</span><span class="sc-value">${sbrFmt(t.totalExpired)}</span></div>
      <div class="sbr-stat-card mint"><span class="sc-label">Closing</span><span class="sc-value">${sbrFmt(t.totalClosing)}</span></div>
    `;
    content.appendChild(stats);

    const invSection = document.createElement('div');
    invSection.className = 'sbr-section accent-blue';
    invSection.innerHTML = `
      <div class="sbr-section-head">
        <svg class="sbr-ico" viewBox="0 0 24 24"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><path d="M3.27 6.96 12 12.01l8.73-5.05"/><path d="M12 22.08V12"/></svg>
        Product Inventory &amp; Movement
        <span class="sbr-badge blue">${t.productsTracked} product${t.productsTracked === 1 ? '' : 's'}</span>
      </div>
      <div class="sbr-section-body"></div>
    `;
    invSection.querySelector('.sbr-section-body').appendChild(buildSbrProductsTable(report));
    content.appendChild(invSection);

    const wasteSection = document.createElement('div');
    wasteSection.className = 'sbr-section accent-amber';
    wasteSection.innerHTML = `
      <div class="sbr-section-head">
        <svg class="sbr-ico" viewBox="0 0 24 24"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>
        Waste &amp; Expired Report
        <span class="sbr-badge amber">Waste: ${sbrFmt(t.totalWaste)} · Expired: ${sbrFmt(t.totalExpired)}</span>
      </div>
      <div class="sbr-section-body"></div>
    `;
    const wasteBody = wasteSection.querySelector('.sbr-section-body');
    wasteBody.appendChild(buildSbrWasteTable(report));
    const chips = buildSbrReasonChips(report);
    if (chips) wasteBody.appendChild(chips);
    content.appendChild(wasteSection);

    const othersSection = document.createElement('div');
    othersSection.className = 'sbr-section accent-blue';
    othersSection.innerHTML = `
      <div class="sbr-section-head">
        <svg class="sbr-ico" viewBox="0 0 24 24"><path d="M12 8v4"/><path d="M12 16h.01"/><circle cx="12" cy="12" r="10"/></svg>
        Others — Delivery Shortages
        <span class="sbr-badge blue">Missing: ${sbrFmt(t.totalOthers)}</span>
      </div>
      <div class="sbr-section-body"></div>
    `;
    othersSection.querySelector('.sbr-section-body').appendChild(buildSbrOthersTable(report));
    content.appendChild(othersSection);
  } else {
    const operations = appendReportBlock(content, 'Successful Orders');
    const orders = report.successfulOrders || {};
    [['Custom cakes', orders.customCakes], ['Grazing tables', orders.grazingTables], ['Pastry buffets', orders.pastryBuffets], ['Food bundles', orders.foodBundles], ['Party packages', orders.partyPackages]].forEach(([label, quantity]) => appendReportMetric(operations, label, String(Number(quantity) || 0)));

    const sales = report.sales || {};
    const finance = appendReportBlock(content, 'Sales & Cash Reconciliation');
    appendReportMetric(finance, 'Total sales reported', reportMoney(sales.totalSales));
    appendReportMetric(finance, 'Actual cash counted', reportMoney(sales.actualCash));
    appendReportMetric(finance, 'Cash variance (cash − sales)', reportMoney(sales.cashVariance));
    appendReportMetric(finance, 'POS transactions', String(Number(sales.posTransactions) || 0));
    appendReportMetric(finance, 'POS sales total', reportMoney(sales.posSales));

    const deliveryBlock = appendReportBlock(content, 'Deliveries Received');
    const deliveries = Array.isArray(report.deliveryLog) ? report.deliveryLog : [];
    if (!deliveries.length) appendReportMetric(deliveryBlock, 'Delivery log', 'No deliveries recorded for this date.');
    deliveries.forEach(delivery => {
      if (!delivery || typeof delivery !== 'object') return;
      const itemLabel = delivery.productName || delivery.name || 'Delivered Batch';
      const qtyPart = `${Number(delivery.quantity ?? delivery.qty ?? 0)} pcs`;
      appendReportMetric(deliveryBlock, itemLabel, qtyPart);
    });
  }

  const notesSection = document.createElement('div');
  notesSection.className = 'sbr-section accent-mint';
  notesSection.innerHTML = `
    <div class="sbr-section-head">
      <svg class="sbr-ico" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M16 13H8"/><path d="M16 17H8"/></svg>
      Notes &amp; Follow-ups
    </div>
    <div class="sbr-section-body"></div>
  `;
  const notesBox = document.createElement('div');
  const notesText = String(report.notes || '').trim();
  notesBox.className = 'sbr-notes-box' + (notesText ? '' : ' empty');
  notesBox.textContent = notesText || 'No notes or follow-ups were added for this report.';
  notesSection.querySelector('.sbr-section-body').appendChild(notesBox);
  content.appendChild(notesSection);

  const verifySection = document.createElement('div');
  verifySection.className = 'sbr-section accent-mint';
  verifySection.innerHTML = `
    <div class="sbr-section-head">
      <svg class="sbr-ico" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>
      Manager Verification
    </div>
    <div class="sbr-section-body">
      <div class="sbr-verify-box">
        <div class="sbr-verify-icon">
          <svg class="sbr-ico" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>
        </div>
        <div>
          <div class="sbr-verify-title">Confirmed &amp; physically counted</div>
          <p class="sbr-verify-text">
            I confirm that the on-hand stock, received items, sold items, waste/expired entries, and delivery shortages under Others above
            have been physically counted and verified for this branch.
          </p>
          <div class="sbr-verify-meta">${sbrEsc(report.branchManager || 'Branch Manager')} <span>· Admin · Branch Manager</span></div>
        </div>
      </div>
    </div>
  `;
  content.appendChild(verifySection);

  renderReportModalFooter(report);
  openModal('reportViewModal');
}

async function markCurrentReportReviewed() {
  const reports = readBranchReports();
  const report = reports.find(item => item.id === currentReportId);
  if (!report || isReportAcknowledged(report.status)) return;
  const ackBtn = document.getElementById('markReportReviewedBtn');
  if (ackBtn) ackBtn.disabled = true;
  try {
    if (window.ownerAdminApi?.mutateJson) {
      await window.ownerAdminApi.mutateJson(
        'PATCH',
        `/api/v1/admin/branch-reports/${encodeURIComponent(report.id)}/acknowledge`,
        {}
      );
    } else {
      const baseData = (report.rawReportData && typeof report.rawReportData === 'object') ? report.rawReportData : {};
      const updated = { ...baseData, status: 'Acknowledged', acknowledgedAt: new Date().toISOString() };
      await window.ownerAdminApi.updateBranchReport(report.id, { reportData: updated });
    }
    await loadBranchReportsFromDb();
    const refreshed = readBranchReports().find(item => item.id === report.id) || { ...report, status: 'Acknowledged' };
    renderReportModalFooter(refreshed);
    showBranchReportToast(`Report acknowledged. ${refreshed.branchManager || 'Branch manager'} has been notified.`, 'success');
  } catch (error) {
    console.error('Could not acknowledge branch report.', error);
    if (ackBtn) ackBtn.disabled = false;
    showBranchReportToast(error.message || 'The report status could not be saved.', 'error');
  }
}
