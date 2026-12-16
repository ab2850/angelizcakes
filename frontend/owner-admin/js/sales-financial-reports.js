
(function () {
  'use strict';

  const channels = [
    { key:'cakes', label:'Custom Cakes', color:'#E8A0B5' },
    { key:'grazing', label:'Grazing Tables', color:'#0e9e8b' },
    { key:'pastry', label:'Pastry Buffets', color:'#32d4be' },
    { key:'party', label:'Party Packages', color:'#D47A97' },
    { key:'bundles', label:'Food Bundles', color:'#0a6357' }
  ];

  const chartData = {
    today: [0, 0, 0, 0, 0],
    weekly: [0, 0, 0, 0, 0],
    monthly: [0, 0, 0, 0, 0],
    yearly: [0, 0, 0, 0, 0]
  };

  const BIR_TAX_RATE = 0.02;
  let latestReceivedOrders = [];
  let latestReceivedBookings = [];

  const kpiData = {
    today:   { overallBeforeTax:'₱0.00', overallTaxed:'₱0.00', overallDelta:'From today\'s orders · 2% BIR tax', cakes:'₱0', cakesDelta:'Custom cake orders', packages:'₱0', packagesDelta:'Package bookings', posSales:'₱0', posSalesDelta:'Walk-in POS sales' },
    weekly:  { overallBeforeTax:'₱0.00', overallTaxed:'₱0.00', overallDelta:'Last 7 days · 2% BIR tax', cakes:'₱0', cakesDelta:'Custom cake orders', packages:'₱0', packagesDelta:'Package bookings', posSales:'₱0', posSalesDelta:'Walk-in POS sales' },
    monthly: { overallBeforeTax:'₱0.00', overallTaxed:'₱0.00', overallDelta:'Current month · 2% BIR tax', cakes:'₱0', cakesDelta:'Custom cake orders', packages:'₱0', packagesDelta:'Package bookings', posSales:'₱0', posSalesDelta:'Walk-in POS sales' },
    yearly:  { overallBeforeTax:'₱0.00', overallTaxed:'₱0.00', overallDelta:'Current year · 2% BIR tax', cakes:'₱0', cakesDelta:'Custom cake orders', packages:'₱0', packagesDelta:'Package bookings', posSales:'₱0', posSalesDelta:'Walk-in POS sales' }
  };

  let reportPeriod = 'today';

  const _sym = () => window.angelizCurrencySymbol || '₱';
  const fmtShort = n => {
    if (n >= 1000000) return _sym() + (n/1000000).toFixed(1) + 'M';
    if (n >= 1000)    return _sym() + (n/1000).toFixed(1) + 'k';
    return _sym() + Math.round(n);
  };
  const fmtFull = n => _sym() + Number(n || 0).toLocaleString('en-PH');
  const fmtPeso = n => _sym() + (Number(n) || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function renderSalesQuarterlyTaxCard() {
    const grid = document.getElementById('salesQuarterlyTaxGrid');
    const yearSel = document.getElementById('salesQuarterlyTaxYear');
    if (!grid) return;

    const curYear = new Date().getFullYear();
    const yearsSet = new Set([curYear]);
    const extractYearMonth = raw => {
      if (!raw) return null;
      const d = new Date(raw);
      if (Number.isNaN(d.getTime())) return null;
      return { year: d.getFullYear(), month: d.getMonth() };
    };

    latestReceivedOrders.forEach(o => {
      const ym = extractYearMonth(o.createdAt || o.orderDate);
      if (ym) yearsSet.add(ym.year);
    });
    latestReceivedBookings.forEach(b => {
      const ym = extractYearMonth(b.createdAt || b.eventDate);
      if (ym) yearsSet.add(ym.year);
    });

    const sortedYears = [...yearsSet].sort((a, b) => b - a);
    let selectedYear = curYear;
    if (yearSel) {
      const prevYear = Number(yearSel.value);
      const sig = sortedYears.join(',');
      if (yearSel.dataset.yearSig !== sig) {
        yearSel.dataset.yearSig = sig;
        yearSel.replaceChildren(...sortedYears.map(y => {
          const opt = document.createElement('option');
          opt.value = String(y);
          opt.textContent = String(y);
          return opt;
        }));
      }
      if (prevYear && sortedYears.includes(prevYear)) {
        yearSel.value = String(prevYear);
        selectedYear = prevYear;
      } else {
        yearSel.value = String(curYear);
        selectedYear = curYear;
      }
    }

    const monthTotals = Array.from({ length: 12 }, () => 0);
    latestReceivedOrders.forEach(o => {
      const ym = extractYearMonth(o.createdAt || o.orderDate);
      if (ym && ym.year === selectedYear) {
        monthTotals[ym.month] += Number(o.totalAmount || 0);
      }
    });
    latestReceivedBookings.forEach(b => {
      const ym = extractYearMonth(b.createdAt || b.eventDate);
      if (ym && ym.year === selectedYear) {
        monthTotals[ym.month] += Number(b.confirmedPrice ?? b.total ?? 0);
      }
    });

    const quarters = [
      { label: 'Q1', months: [[0, 'January'], [1, 'February'], [2, 'March']] },
      { label: 'Q2', months: [[3, 'April'], [4, 'May'], [5, 'June']] },
      { label: 'Q3', months: [[6, 'July'], [7, 'August'], [8, 'September']] },
      { label: 'Q4', months: [[9, 'October'], [10, 'November'], [11, 'December']] },
    ];

    grid.replaceChildren(...quarters.map(q => {
      const col = document.createElement('div');
      col.className = 'quarter-col';

      const head = document.createElement('div');
      head.className = 'quarter-col-head';
      head.textContent = `${q.label} · ${selectedYear}`;
      col.append(head);

      let qTotal = 0;
      q.months.forEach(([mIdx, mName]) => {
        const amt = monthTotals[mIdx] || 0;
        qTotal += amt;
        const row = document.createElement('div');
        row.className = 'quarter-row';
        const lbl = document.createElement('span');
        lbl.className = 'quarter-row-label';
        lbl.textContent = mName;
        const val = document.createElement('span');
        val.className = 'quarter-row-val';
        val.textContent = fmtPeso(amt);
        row.append(lbl, val);
        col.append(row);
      });

      const divider = document.createElement('div');
      divider.className = 'quarter-divider';
      col.append(divider);

      const totalRow = document.createElement('div');
      totalRow.className = 'quarter-row is-total';
      const totalLbl = document.createElement('span');
      totalLbl.className = 'quarter-row-label';
      totalLbl.textContent = 'Total';
      const totalVal = document.createElement('span');
      totalVal.className = 'quarter-row-val';
      totalVal.textContent = fmtPeso(qTotal);
      totalRow.append(totalLbl, totalVal);

      const taxRow = document.createElement('div');
      taxRow.className = 'quarter-row is-tax';
      const taxLbl = document.createElement('span');
      taxLbl.className = 'quarter-row-label';
      taxLbl.textContent = 'BIR Tax (2%)';
      const taxVal = document.createElement('span');
      taxVal.className = 'quarter-row-val';
      taxVal.textContent = fmtPeso(qTotal * BIR_TAX_RATE);
      taxRow.append(taxLbl, taxVal);

      col.append(totalRow, taxRow);
      return col;
    }));
  }

  document.getElementById('salesQuarterlyTaxYear')?.addEventListener('change', renderSalesQuarterlyTaxCard);

  const svg = document.getElementById('lineChart');
  const W = 800, H = 300;
  const padL = 64, padR = 24, padT = 24, padB = 44;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  function renderChart() {
    const offeringItems = channels.map((channel, index) => ({
      label: channel.label,
      value: chartData[reportPeriod][index],
      color: channel.color
    }));
    const maxVal = Math.max(...offeringItems.map(item => item.value), 1);
    const step = niceStep(maxVal);
    const yMax = Math.ceil(maxVal / step) * step;
    const yFor = v => padT + plotH - (v / yMax) * plotH;
    const groupW = plotW / offeringItems.length;
    const groupStart = i => padL + i * groupW;
    let parts = [];

    const gridCount = 4;
    for (let g = 0; g <= gridCount; g++) {
      const val = (yMax / gridCount) * g;
      const y = yFor(val);
      parts.push(`<line x1="${padL}" y1="${y}" x2="${W-padR}" y2="${y}" stroke="#FCE4EA" stroke-width="1"/>`);
      parts.push(`<text x="${padL-10}" y="${y+4}" text-anchor="end" font-size="11" fill="#8B6B78" font-family="Inter,sans-serif">${fmtShort(val)}</text>`);
    }

    offeringItems.forEach((item, i) => {
      const center = groupStart(i) + groupW / 2;
      const barWidth = Math.min(groupW * 0.42, 90);
      const x = center - barWidth / 2;
      const y = yFor(item.value);
      const height = yFor(0) - y;

      parts.push(`<text x="${center}" y="${H-14}" text-anchor="middle" font-size="11" fill="#8B6B78" font-family="Inter,sans-serif">${item.label}</text>`);
      parts.push(`<rect x="${x}" y="${y}" width="${barWidth}" height="${height}" rx="7" fill="${item.color}"/>`);
      parts.push(`<text x="${center}" y="${y-9}" text-anchor="middle" font-size="10" font-weight="700" fill="#3A2830" font-family="Inter,sans-serif">${fmtFull(item.value)}</text>`);
    });

    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = parts.join('');

  }

  function niceStep(max) {
    const raw = max / 4;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const norm = raw / mag;
    let nice;
    if (norm <= 1) nice = 1;
    else if (norm <= 2) nice = 2;
    else if (norm <= 5) nice = 5;
    else nice = 10;
    return nice * mag;
  }

  const periodButtons = document.querySelectorAll('#periodBar .btn');
  function setPeriod(period) {
    reportPeriod = period;
    periodButtons.forEach(b => b.classList.toggle('active', b.dataset.period === period));

    const k = kpiData[period];
    const elBefore = document.getElementById('kpiOverallBeforeTax');
    const elTaxed = document.getElementById('kpiOverallTaxed');
    if (elBefore) elBefore.textContent = k.overallBeforeTax;
    if (elTaxed) elTaxed.textContent = k.overallTaxed;
    document.getElementById('kpiOverallDelta').textContent = k.overallDelta;
    document.getElementById('kpiCakes').textContent = k.cakes;
    document.getElementById('kpiCakesDelta').textContent = k.cakesDelta;
    document.getElementById('kpiPackages').textContent = k.packages;
    document.getElementById('kpiPackagesDelta').textContent = k.packagesDelta;
    document.getElementById('kpiPosSales').textContent = k.posSales;
    document.getElementById('kpiPosSalesDelta').textContent = k.posSalesDelta;

    renderChart();
  }
  periodButtons.forEach(btn => btn.addEventListener('click', () => setPeriod(btn.dataset.period)));

  async function loadSalesReportsFromDb() {
    if (!window.ownerAdminApi?.getOrdersAndBookings) return;
    const topTableBody = document.querySelector('.table tbody');
    try {
      const data = await window.ownerAdminApi.getOrdersAndBookings();
      const orders = (Array.isArray(data.orders) ? data.orders : []).filter(o => {
        const st = String(o.status || '').toLowerCase();
        const prodSt = String(o.productionStatus || '').toLowerCase();
        const paySt = String(o.paymentStatus || '').toLowerCase();
        if (st === 'cancelled' || prodSt === 'cancelled' || paySt === 'refunded' || paySt === 'failed') return false;
        return st === 'completed' || prodSt === 'completed' || paySt === 'paid' || paySt === 'completed';
      });
      const bookings = (Array.isArray(data.bookings) ? data.bookings : []).filter(b => {
        const st = String(b.status || '').toLowerCase();
        const bSt = String(b.bookingStatus || '').toLowerCase();
        const paySt = String(b.paymentStatus || '').toLowerCase();
        if (st === 'cancelled' || bSt === 'cancelled' || paySt === 'refunded' || paySt === 'failed') return false;
        return st === 'completed' || bSt === 'completed' || paySt === 'paid' || paySt === 'completed';
      });
      latestReceivedOrders = orders;
      latestReceivedBookings = bookings;
      renderSalesQuarterlyTaxCard();
      const now = new Date();
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      const startOfWeek = startOfToday - 6 * 86400000;
      const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
      const startOfYear = new Date(now.getFullYear(), 0, 1).getTime();

      const windows = {
        today: startOfToday,
        weekly: startOfWeek,
        monthly: startOfMonth,
        yearly: startOfYear
      };

      const itemStats = new Map();
      orders.forEach(o => {
        (o.items || []).forEach(it => {
          const label = it.product?.name || (it.customCakeRequest ? `Custom Cake (${it.customCakeRequest.occasion || 'Bespoke'})` : 'Menu Item');
          const cur = itemStats.get(label) || { name: label, category: it.customCakeRequest ? 'Custom Cake' : (o.channel === 'pos' ? 'POS' : 'Website'), qty: 0, sales: 0 };
          cur.qty += Number(it.quantity || 1);
          cur.sales += Number(it.subtotal || it.pricePerUnit || 0);
          itemStats.set(label, cur);
        });
      });
      bookings.forEach(b => {
        const label = b.eventType || b.packageTitle || 'Event Package';
        const cur = itemStats.get(label) || { name: label, category: 'Package', qty: 0, sales: 0 };
        cur.qty += 1;
        cur.sales += Number(b.confirmedPrice ?? b.total ?? 0);
        itemStats.set(label, cur);
      });

      Object.entries(windows).forEach(([period, cutoff]) => {
        let overall = 0, cakes = 0, packages = 0, pos = 0;
        let grazing = 0, pastry = 0, party = 0, bundles = 0;
        orders.forEach(o => {
          const ts = new Date(o.createdAt || o.orderDate || 0).getTime();
          if (ts < cutoff) return;
          const amt = Number(o.totalAmount || 0);
          overall += amt;
          const isPos = String(o.channel || '').toLowerCase() === 'pos' || String(o.orderType || '').toLowerCase() === 'pos';
          if (isPos) {
            pos += amt;
          } else {
            cakes += amt;
          }
        });
        bookings.forEach(b => {
          const ts = new Date(b.createdAt || b.eventDate || 0).getTime();
          if (ts < cutoff) return;
          const amt = Number(b.confirmedPrice ?? b.total ?? 0);
          overall += amt;
          packages += amt;
          const pkgKey = String(b.packageId || b.packageDetails?.id || b.package?.id || '').toLowerCase();
          const cat = String(b.packageDetails?.category || b.package?.category || b.packageTitle || b.eventType || '').toLowerCase();
          if (pkgKey.startsWith('graz') || cat.includes('graz')) grazing += amt;
          else if (pkgKey.startsWith('pastry') || cat.includes('pastry')) pastry += amt;
          else if (pkgKey.startsWith('party') || cat.includes('party')) party += amt;
          else bundles += amt;
        });
        chartData[period] = [cakes, grazing, pastry, party, bundles];
        kpiData[period].overallBeforeTax = fmtPeso(overall);
        kpiData[period].overallTaxed = fmtPeso(overall * (1 - BIR_TAX_RATE));
        kpiData[period].cakes = fmtFull(cakes);
        kpiData[period].packages = fmtFull(packages);
        kpiData[period].posSales = fmtFull(pos);
      });

      const yestStart = startOfToday - 86400000;
      const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime();
      const lastYearStart = new Date(now.getFullYear() - 1, 0, 1).getTime();
      const lastYearSameDateEnd = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate() + 1).getTime();
      const allSales = [
        ...orders.map(o => ({ ts: new Date(o.createdAt || o.orderDate || 0).getTime(), amt: Number(o.totalAmount || 0) })),
        ...bookings.map(b => ({ ts: new Date(b.createdAt || b.eventDate || 0).getTime(), amt: Number(b.confirmedPrice ?? b.total ?? 0) }))
      ];
      const sumBetween = (a, b) => allSales.filter(s => s.ts >= a && s.ts < b).reduce((acc, s) => acc + s.amt, 0);
      const cmp = {
        today: sumBetween(startOfToday, Infinity),
        yesterday: sumBetween(yestStart, startOfToday),
        thisMonth: sumBetween(startOfMonth, Infinity),
        lastMonth: sumBetween(lastMonthStart, startOfMonth),
        thisYear: sumBetween(startOfYear, Infinity),
        lastYear: sumBetween(lastYearStart, lastYearSameDateEnd)
      };
      latestSalesSnapshot.comparisons = cmp;
      updateComparisonCard(cmp.today, cmp.yesterday, 'compTodayVal', 'compYesterdayVal', 'compDayBadge', 'compDayDelta', 'compTodayBar', 'compYesterdayBar');
      updateComparisonCard(cmp.thisMonth, cmp.lastMonth, 'compThisMonthVal', 'compLastMonthVal', 'compMonthBadge', 'compMonthDelta', 'compThisMonthBar', 'compLastMonthBar');
      updateComparisonCard(cmp.thisYear, cmp.lastYear, 'compThisYearVal', 'compLastYearVal', 'compYearBadge', 'compYearDelta', 'compThisYearBar', 'compLastYearBar');

      if (topTableBody) {
        const topList = [...itemStats.values()].sort((a, b) => b.sales - a.sales).slice(0, 10);
        if (!topList.length) {
          topTableBody.innerHTML = '<tr><td colspan="6" class="muted">No completed sales recorded yet.</td></tr>';
        } else {
          topTableBody.replaceChildren(...topList.map((rowItem, idx) => {
            const tr = document.createElement('tr');
            [String(idx + 1), rowItem.name, rowItem.category, String(rowItem.qty), fmtFull(rowItem.sales), 'Live'].forEach((txt, i) => {
              const td = document.createElement('td');
              if (i === 1) td.className = 'strong';
              td.textContent = txt;
              tr.append(td);
            });
            return tr;
          }));
        }
      }
      setPeriod(reportPeriod);
    } catch (err) {
      if (topTableBody) {
        topTableBody.innerHTML = `<tr><td colspan="6" role="alert" style="color:#a61d24;">Error loading sales report: ${String(err.message || 'Connection failed').replace(/[<>&]/g, '')}</td></tr>`;
      }
    }
  }

  let latestSalesSnapshot = {
    comparisons: { today: 0, yesterday: 0, thisMonth: 0, lastMonth: 0, thisYear: 0, lastYear: 0 },
    topList: []
  };

  function updateComparisonCard(cur, prev, curElId, prevElId, badgeElId, deltaElId, curBarId, prevBarId) {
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
    if (elCur) elCur.textContent = fmtFull(cur);
    if (elPrev) elPrev.textContent = fmtFull(prev);
    if (elBadge) {
      elBadge.textContent = `${diff >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
      elBadge.className = `badge ${diff < 0 ? 'badge-pink' : 'badge-teal'}`;
    }
    if (elDelta) elDelta.textContent = `${sign}${fmtFull(Math.abs(diff))} (${diff >= 0 ? '+' : ''}${pct.toFixed(1)}%)`;
    if (elCurBar) elCurBar.style.width = `${cur > 0 ? Math.round((cur / maxV) * 100) : 0}%`;
    if (elPrevBar) elPrevBar.style.width = `${prev > 0 ? Math.round((prev / maxV) * 100) : 0}%`;
  }

  window.refreshOwnerSalesReports = loadSalesReportsFromDb;
  renderSalesQuarterlyTaxCard();
  setPeriod('today');
  loadSalesReportsFromDb();

  const exportSalesBtn = document.getElementById('exportSalesCsvBtn');
  if (exportSalesBtn) {
    exportSalesBtn.addEventListener('click', () => {
      const escCsv = val => {
        let s = String(val ?? '');
        if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
        return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const k = kpiData[reportPeriod] || {};
      const cmp = latestSalesSnapshot.comparisons;
      const rows = [
        ['SALES KPI SUMMARY', 'PERIOD', reportPeriod.toUpperCase()],
        ['Overall Sales (Before Tax)', k.overallBeforeTax || '0'],
        ['Overall Sales (BIR Taxed - 2%)', k.overallTaxed || '0'],
        ['Custom Cakes', k.cakes || '0'],
        ['Packages', k.packages || '0'],
        ['POS Sales', k.posSales || '0'],
        [],
        ['OFFERING BREAKDOWN', 'SALES'],
        ...channels.map((ch, idx) => [ch.label, String(chartData[reportPeriod]?.[idx] ?? 0)]),
        [],
        ['SALES COMPARISON', 'CURRENT', 'PREVIOUS'],
        ['Today vs Yesterday', String(cmp.today), String(cmp.yesterday)],
        ['This Month vs Last Month', String(cmp.thisMonth), String(cmp.lastMonth)],
        ['This Year vs Last Year', String(cmp.thisYear), String(cmp.lastYear)],
        [],
        ['TOP-SELLING PRODUCTS AND SERVICES', 'NAME', 'CATEGORY', 'UNITS SOLD', 'SALES']
      ];
      document.querySelectorAll('.table tbody tr').forEach(tr => {
        const cells = Array.from(tr.cells).map(td => td.textContent.trim());
        if (cells.length >= 5) rows.push([cells[0], cells[1], cells[2], cells[3], cells[4]]);
      });
      const csv = rows.map(r => r.map(escCsv).join(',')).join('\r\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `angeliz-sales-report-${reportPeriod}-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    });
  }
})();
