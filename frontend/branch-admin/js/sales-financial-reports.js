(function(){
  'use strict';

  const $  = (s, r=document) => r.querySelector(s);
  const $$ = (s, r=document) => Array.from(r.querySelectorAll(s));
  const esc = v => String(v==null?'':v).replace(/[&<>"']/g, c => (
    {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]
  ));
  const peso = n => (window.angelizCurrencySymbol || '₱') + Number(n || 0).toLocaleString('en-PH', {maximumFractionDigits:0});

  function toast(msg, type){
    const wrap = $('#toasts');
    if (!wrap) return;
    if ([...wrap.querySelectorAll('.toast')].some(t => t.textContent.trim() === String(msg || '').trim())) return;
    const el = document.createElement('div');
    el.className = 'toast' + (type === 'warn' ? ' warn' : '');
    el.innerHTML = '<span class="toast-dot"></span><span>' + esc(msg) + '</span>';
    wrap.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(8px)';
      setTimeout(() => el.remove(), 320);
    }, 3600);
  }

  let baseDate = new Date();
  baseDate.setHours(12, 0, 0, 0);
  const iso = d => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };
  const shift = (days) => {
    const d = new Date(baseDate);
    d.setDate(d.getDate() - days);
    return iso(d);
  };

  let SALES = [];

  const PERIODS = {
    today: { label: "today's verified branch sales", days: 1 },
    week:  { label: "this week’s verified branch sales (last 7 days)", days: 7 },
    month: { label: "this month’s verified branch sales (last 30 days)", days: 30 },
    year:  { label: "this year’s verified branch sales (last 365 days)", days: 365 }
  };
  let currentPeriod = 'week';

  function inPeriod(record, period){
    if(period === 'today') return record.date === iso(baseDate);
    const days = PERIODS[period].days;
    const cutoff = new Date(baseDate);
    cutoff.setDate(cutoff.getDate() - (days - 1));
    return record.date >= iso(cutoff);
  }

  function previousPeriodRecords(period){
    const days = PERIODS[period].days;
    const end = new Date(baseDate);
    end.setDate(end.getDate() - days);
    const start = new Date(end);
    start.setDate(start.getDate() - (days - 1));
    return SALES.filter(r => r.date >= iso(start) && r.date <= iso(end));
  }

  function aggregate(records){
    const byProduct = {};
    let totalSales = 0;
    let totalOrders = 0;
    const byPayment = {};

    records.forEach(r => {
      totalSales += r.sales;
      totalOrders += r.qty;

      if(!byProduct[r.product]){
        byProduct[r.product] = { product: r.product, category: r.category, orders: 0, sales: 0 };
      }
      byProduct[r.product].orders += r.qty;
      byProduct[r.product].sales += r.sales;

      if(!byPayment[r.payment]) byPayment[r.payment] = { amount: 0, count: 0 };
      byPayment[r.payment].amount += r.sales;
      byPayment[r.payment].count += r.qty;
    });

    return { byProduct, totalSales, totalOrders, byPayment };
  }

  function renderKPIs(records){
    const posRecords = records.filter(r => r.type === 'POS');
    const agg = aggregate(posRecords);
    const currentTotal = agg.totalSales;

    const prev = aggregate(previousPeriodRecords(currentPeriod).filter(r => r.type === 'POS'));
    const prevTotal = prev.totalSales;

    let trendText = '—';
    let trendClass = 'kpi-trend';
    if(prevTotal > 0){
      const diff = ((currentTotal - prevTotal) / prevTotal) * 100;
      const up = diff >= 0;
      trendClass += up ? '' : ' down';
      trendText = (up ? '▲' : '▼') + ' ' + Math.abs(diff).toFixed(1) + '%';
    }

    $('#kpiSales').textContent = peso(currentTotal);
    $('#kpiSalesTrend').className = trendClass;
    $('#kpiSalesTrend').textContent = trendText;

    let topProduct = '—', topUnits = 0;
    Object.values(agg.byProduct).forEach(p => {
      if(p.orders > topUnits){ topUnits = p.orders; topProduct = p.product; }
    });
    $('#kpiTopProduct').textContent = topProduct;
    $('#kpiTopProductVal').textContent = topUnits > 0 ? topUnits : '—';
  }

  function renderStrip(records){
    let pos = 0, web = 0;
    records.forEach(r => {
      if(r.type === 'POS') pos += r.sales;
      else web += r.sales;
    });
    const days = PERIODS[currentPeriod].days;
    const avgDay = pos > 0 ? Math.round(pos / days) : 0;

    $('#stripPos').textContent = peso(pos);
    $('#stripWeb').textContent = peso(web);
    $('#stripAvgDay').textContent = peso(avgDay);
  }

  let chartData = { labels: [], pos: [], web: [] };
  let chartAnim = 1;
  let chartRafId = 0;

  function buildChartData(period){
    if(period === 'today'){
      const labels = ['POS', 'Web'];
      let p = 0, w = 0;
      const todayISO = iso(baseDate);
      SALES.filter(r => r.date === todayISO).forEach(r => {
        if(r.type === 'POS') p += r.sales;
        else w += r.sales;
      });
      return { labels, isBar: true, bars: [p, w], pos: [p], web: [w] };
    }

    const days = PERIODS[period].days;
    const labels = [];
    const pos = [], web = [];

    const step = days <= 7 ? 1 : (days <= 30 ? 5 : 30);
    const offsets = [];
    for(let i = days - 1; i >= 0; i -= step){
      offsets.push(i);
    }
    if(offsets[offsets.length - 1] !== 0) offsets.push(0);

    offsets.forEach((endOffset, idx) => {
      const startOffset = idx === 0 ? days - 1 : offsets[idx - 1] - 1;
      const startDate = new Date(baseDate);
      startDate.setDate(startDate.getDate() - Math.max(startOffset, endOffset));
      const endDate = new Date(baseDate);
      endDate.setDate(endDate.getDate() - endOffset);

      labels.push(endDate.toLocaleDateString('en-US', { month:'short', day:'numeric' }));

      const startISO = iso(startDate);
      const endISO = iso(endDate);

      let p = 0, w = 0;
      SALES.forEach(r => {
        if(r.date >= startISO && r.date <= endISO){
          if(r.type === 'POS') p += r.sales;
          else w += r.sales;
        }
      });
      pos.push(p); web.push(w);
    });
    return { labels, isBar: false, pos, web };
  }

  function drawChart(animate){
    const canvas = $('#salesChart');
    if(!canvas) return;
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.parentElement.getBoundingClientRect();
    const W = Math.floor(rect.width), H = Math.floor(rect.height);
    if (!W || !H || W < 10 || H < 10) return;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    ctx.scale(dpr, dpr);

    const data = chartData;
    if(!data.labels.length) return;

    const padL = 52, padR = 18, padT = 18, padB = 34;
    const cw = W - padL - padR;
    const ch = H - padT - padB;

    const allVals = [...data.pos, ...data.web];
    const maxVal = Math.max(...allVals, 1);
    const niceMax = Math.ceil(maxVal / 1000) * 1000 || 1000;

    ctx.clearRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(245,213,222,0.65)';
    ctx.lineWidth = 1;
    ctx.font = '10px Inter, sans-serif';
    ctx.fillStyle = '#8A7780';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    const gridLines = 4;
    for(let i = 0; i <= gridLines; i++){
      const y = padT + (ch / gridLines) * i;
      const val = niceMax - (niceMax / gridLines) * i;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(W - padR, y);
      ctx.stroke();
      ctx.fillText(peso(val), padL - 8, y);
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const n = data.labels.length;
    const stepX = n > 1 ? cw / (n - 1) : cw;

    const progress = animate ? chartAnim : 1;

    if (data.isBar && Array.isArray(data.bars)) {
      const barColors = ['#C56F91', '#0e9e8b'];
      const slotW = cw / data.bars.length;
      const barW = Math.min(64, slotW * 0.45);
      data.bars.forEach((v, i) => {
        const cx = padL + slotW * i + slotW / 2;
        const barH = (v / niceMax) * ch * progress;
        const y = padT + ch - barH;
        ctx.fillStyle = barColors[i] || '#0e9e8b';
        ctx.beginPath();
        ctx.roundRect ? ctx.roundRect(cx - barW / 2, y, barW, Math.max(barH, 2), [6, 6, 0, 0]) : ctx.rect(cx - barW / 2, y, barW, Math.max(barH, 2));
        ctx.fill();
        ctx.fillStyle = '#3A2830';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(peso(v), cx, Math.max(padT + 10, y - 4));
        ctx.fillStyle = '#8A7780';
        ctx.textBaseline = 'top';
        ctx.fillText(data.labels[i], cx, H - padB + 8);
      });
      return;
    }

    data.labels.forEach((lbl, i) => {
      const x = padL + stepX * i;
      if(n <= 14 || i % Math.ceil(n / 7) === 0){
        ctx.fillStyle = '#8A7780';
        ctx.fillText(lbl, x, H - padB + 8);
      }
    });

    function drawSeries(arr, color, fillColor){
      const pts = arr.map((v, i) => {
        const x = padL + stepX * i;
        const y = padT + ch - (v / niceMax) * ch * progress;
        return { x, y };
      });
      if(!pts.length) return;

      ctx.beginPath();
      ctx.moveTo(pts[0].x, padT + ch);
      pts.forEach(p => ctx.lineTo(p.x, p.y));
      ctx.lineTo(pts[pts.length - 1].x, padT + ch);
      ctx.closePath();
      ctx.fillStyle = fillColor;
      ctx.fill();

      ctx.beginPath();
      pts.forEach((p, i) => {
        if(i === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.2;
      ctx.lineJoin = 'round';
      ctx.stroke();

      pts.forEach(p => {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
        ctx.fillStyle = '#fff';
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.8;
        ctx.stroke();
      });
    }

    drawSeries(data.web, '#0e9e8b', 'rgba(14, 158, 139, 0.12)');
    drawSeries(data.pos, '#C56F91', 'rgba(197, 111, 145, 0.12)');
  }

  function animateChart(){
    if (chartRafId) {
      cancelAnimationFrame(chartRafId);
      chartRafId = 0;
    }
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      chartAnim = 1;
      drawChart(false);
      return;
    }
    chartAnim = 0;
    const start = performance.now();
    const dur = 260;
    function tick(now){
      const rawT = Math.min((now - start) / dur, 1);
      chartAnim = 1 - Math.pow(1 - rawT, 3);
      drawChart(true);
      if (rawT < 1) {
        chartRafId = requestAnimationFrame(tick);
      } else {
        chartRafId = 0;
        chartAnim = 1;
        drawChart(false);
      }
    }
    chartRafId = requestAnimationFrame(tick);
  }

  function renderProductTable(records){
    const agg = aggregate(records.filter(r => r.type === 'POS'));
    let items = Object.values(agg.byProduct);

    items.sort((a,b) => b.orders - a.orders);
    items = items.slice(0, 5);

    const total = agg.totalSales || 1;
    const tbody = $('#productBody');
    tbody.innerHTML = items.map(p => {
      const barW = Math.min((p.sales / total) * 100, 100);
      return '<tr>' +
        '<td>' + esc(p.product) + '</td>' +
        '<td><span class="status-badge badge-pink" style="font-size:10px;">' + esc(p.category) + '</span></td>' +
        '<td class="num">' + p.orders + '</td>' +
        '<td class="num">' + peso(p.sales) + '</td>' +
        '<td><div class="row-bar"><span style="width:' + barW + '%"></span></div></td>' +
      '</tr>';
    }).join('');

    $('#tableCount').textContent = items.length + ' item' + (items.length === 1 ? '' : 's');
    $('#productEmpty').style.display = items.length ? 'none' : 'block';
    $('#productTable').style.display = items.length ? '' : 'none';
  }

  let hasAnimatedChartOnce = false;
  function refresh(animate = true){
    const records = SALES.filter(r => inPeriod(r, currentPeriod));
    renderKPIs(records);
    renderStrip(records);
    chartData = buildChartData(currentPeriod);
    if (animate || !hasAnimatedChartOnce) {
      hasAnimatedChartOnce = true;
      animateChart();
    } else {
      if (chartRafId) {
        cancelAnimationFrame(chartRafId);
        chartRafId = 0;
      }
      chartAnim = 1;
      drawChart(false);
    }
    renderProductTable(records);
  }

  $('#periodPills').addEventListener('click', e => {
    const pill = e.target.closest('.chart-period-pill');
    if(!pill) return;
    $$('.chart-period-pill').forEach(p => p.classList.remove('active'));
    pill.classList.add('active');
    currentPeriod = pill.dataset.period;
    refresh();
  });

  let resizeTimer;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (chartRafId) {
        cancelAnimationFrame(chartRafId);
        chartRafId = 0;
      }
      chartAnim = 1;
      drawChart(false);
    }, 120);
  });

  $('#exportBtn').addEventListener('click', () => {
    const records = SALES.filter(r => r.type === 'POS' && inPeriod(r, currentPeriod));
    const agg = aggregate(records);
    const rows = [['Product','Category','Units Sold','Total Sales (PHP)']];
    Object.values(agg.byProduct)
      .sort((a,b) => b.orders - a.orders)
      .forEach(p => {
        rows.push([p.product, p.category, p.orders, p.sales]);
      });

    const escCsvCell = v => {
      let s = String(v ?? '');
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
      return '"' + s.replace(/"/g, '""') + '"';
    };
    const csv = rows.map(r => r.map(escCsvCell).join(',')).join('\n');
    const blob = new Blob([csv], { type:'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'angeliz-sales-' + currentPeriod + '-' + iso(baseDate) + '.csv';
    a.click();
    URL.revokeObjectURL(url);
    toast('CSV exported for ' + currentPeriod + ' sales.');
  });

  async function loadBranchSalesFromDb(animateChartNow = false){
    baseDate = new Date();
    baseDate.setHours(12, 0, 0, 0);
    if (!window.branchAdminApi?.getOrdersAndBookings) {
      refresh(animateChartNow);
      return;
    }
    try {
      const data = await window.branchAdminApi.getOrdersAndBookings();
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
      const toLocalDateStr = raw => {
        if (!raw) return iso(baseDate);
        const s = String(raw).trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
        const parsed = new Date(s);
        return Number.isNaN(parsed.getTime()) ? s.slice(0, 10) : iso(parsed);
      };
      const myBranchId = Number(window.branchAdminApi?.state?.branchId || 0);
      const rows = [];
      orders.forEach(o => {
        const dt = toLocalDateStr(o.createdAt || o.orderDate);
        const isPos = String(o.channel || '').toLowerCase() === 'pos' || String(o.orderType || '').toLowerCase() === 'pos';
        if (isPos && myBranchId > 0 && Number(o.branchId || 0) !== myBranchId) return;
        const type = isPos ? 'POS' : 'Web';
        const payment = o.paymentMethod || 'Cash';
        const items = Array.isArray(o.items) && o.items.length ? o.items : null;
        if (items) {
          items.forEach(it => {
            rows.push({
              id: o.orderNumber || `ORD-${o.id}`,
              date: dt,
              product: it.product?.name || (it.customCakeRequest ? `Custom Cake (${it.customCakeRequest.occasion || 'Bespoke'})` : 'Menu Item'),
              category: it.customCakeRequest ? 'Custom Cakes' : (it.product?.category || 'Catalog'),
              qty: Number(it.quantity || 1),
              sales: Number(it.subtotal || it.pricePerUnit || 0),
              payment,
              type
            });
          });
        } else {
          rows.push({
            id: o.orderNumber || `ORD-${o.id}`,
            date: dt,
            product: o.orderType || 'Branch Order',
            category: o.orderType || 'Order',
            qty: 1,
            sales: Number(o.totalAmount || 0),
            payment,
            type
          });
        }
      });
      bookings.forEach(b => {
        const dt = toLocalDateStr(b.createdAt || b.eventDate);
        rows.push({
          id: b.bookingNumber || `PKG-${b.id}`,
          date: dt,
          product: b.packageTitle || b.eventType || 'Event Package',
          category: 'Web',
          qty: 1,
          sales: Number(b.confirmedPrice ?? b.total ?? 0),
          payment: b.paymentMethod || 'Paid',
          type: 'Web'
        });
      });
      SALES = rows;
      refresh(animateChartNow);
    } catch (err) {
      SALES = [];
      refresh(false);
      toast('Could not load branch sales: ' + (err.message || 'Connection failed'), 'warn');
    }
  }

  let submittedReportsCache = [];

  const toNum = v => {
    const n = parseFloat(v);
    return Number.isNaN(n) ? 0 : n;
  };

  function fmtReportDate(isoStr) {
    if (!isoStr) return '—';
    const d = new Date(String(isoStr).slice(0, 10) + 'T00:00:00');
    return Number.isNaN(d.getTime()) ? String(isoStr) : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function normalizeSubmittedReport(item) {
    const rd = item.reportData && typeof item.reportData === 'object' ? item.reportData : {};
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
      if (key) legacyMissingByProduct.set(key, (legacyMissingByProduct.get(key) || 0) + toNum(w.quantity));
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
      const onHandOpening = toNum(p.onHandOpening);
      const delivered = Math.max(0, toNum(p.delivered) - missingQty);
      const productWaste = Math.max(0, toNum(p.waste) - missingQty);
      return {
        ...p,
        delivered,
        waste: productWaste,
        closingOnHand: onHandOpening
      };
    });
    const rawTotals = rd.totals && typeof rd.totals === 'object' ? rd.totals : {};
    const computedOnHand = products.reduce((s, p) => s + toNum(p.onHandOpening), 0);
    const computedDelivered = products.reduce((s, p) => s + toNum(p.delivered), 0);
    const computedSold = products.reduce((s, p) => s + toNum(p.sold), 0);
    const computedWaste = waste.reduce((s, w) => s + toNum(w.quantity), 0)
      || products.reduce((s, p) => s + toNum(p.waste), 0);
    const computedExpired = waste.filter(w => w.isExpired || String(w.reason || '').toLowerCase() === 'expired')
      .reduce((s, w) => s + toNum(w.quantity), 0);
    const computedOthers = others.reduce((s, entry) => s + toNum(entry.quantity), 0);
    const computedClosing = products.reduce((s, p) => s + toNum(p.closingOnHand), 0);
    const totals = {
      productsTracked: Number(rawTotals.productsTracked ?? products.length) || 0,
      totalOnHand: Number(rawTotals.totalOnHand ?? computedOnHand) || 0,
      totalDelivered: Number(hasLegacyMissing ? computedDelivered : (rawTotals.totalDelivered ?? computedDelivered)) || 0,
      totalSold: Number(rawTotals.totalSold ?? computedSold) || 0,
      totalWaste: Number(hasLegacyMissing ? computedWaste : (rawTotals.totalWaste ?? computedWaste)) || 0,
      totalExpired: Number(hasLegacyMissing ? computedExpired : (rawTotals.totalExpired ?? computedExpired)) || 0,
      totalOthers: Number(rawTotals.totalOthers ?? computedOthers) || 0,
      totalClosing: Number(hasLegacyMissing ? computedClosing : (rawTotals.totalClosing ?? computedClosing)) || 0
    };
    const dateIso = String(item.reportDate || rd.reportDate || '').slice(0, 10);
    const dateDigits = dateIso.replace(/-/g, '');
    const formattedReportCode = rd.reportCode || (dateDigits.length === 8
      ? `INV-${dateDigits.slice(0, 4)}-${dateDigits.slice(4)}-${String(item.id).padStart(2, '0')}`
      : `INV-${String(item.id).padStart(4, '0')}`);
    const rawStatus = String(rd.status || item.status || 'Submitted').trim();
    return {
      id: item.id,
      reportCode: formattedReportCode,
      branchName: rd.branchName || item.branch?.name || window.branchAdminApi?.state?.branchName || 'Assigned Branch',
      branchManager: rd.branchManager || item.managerName || window.branchAdminApi?.state?.profile?.name || 'Branch Manager',
      reportDate: dateIso,
      submittedAt: item.submittedAt || rd.submittedAt || item.createdAt || '',
      status: rawStatus,
      products,
      waste,
      others,
      totals,
      notes: rd.notes || ''
    };
  }

  function openBranchReportDetailModal(reportId) {
    const report = submittedReportsCache.find(r => String(r.id) === String(reportId));
    const modal = document.getElementById('branchReportViewModal');
    const meta = document.getElementById('brViewMeta');
    const content = document.getElementById('brViewContent');
    const footMeta = document.getElementById('brViewFootMeta');
    if (!report || !modal || !content) return;
    const t = report.totals;
    if (meta) {
      meta.innerHTML = `
        <span class="sbr-meta-item">${esc(report.branchName)}</span>
        <span class="sbr-meta-item">${esc(fmtReportDate(report.reportDate))}</span>
        <span class="sbr-meta-item">Prepared by <strong>${esc(report.branchManager)}</strong></span>
        <span class="sbr-meta-item">${esc(report.reportCode)}</span>
      `;
    }
    const unitByName = {};
    report.products.forEach(p => { if (p?.name) unitByName[p.name] = p.unit || 'pcs'; });
    const prodRowsHtml = report.products.length
      ? report.products.map(p => `<tr>
          <td>${esc(p.name)}</td>
          <td>${esc(p.unit || 'pcs')}</td>
          <td>${toNum(p.onHandOpening)}</td>
          <td>${toNum(p.delivered)}</td>
          <td>${toNum(p.sold)}</td>
          <td>${toNum(p.waste)}</td>
          <td>${toNum(p.closingOnHand)}</td>
        </tr>`).join('')
      : '<tr><td colspan="7" class="sbr-empty">No product movement rows recorded.</td></tr>';
    const wasteRowsHtml = report.waste.length
      ? report.waste.map(w => {
          const u = unitByName[w.product] || '';
          return `<tr>
            <td>${esc(w.product || '—')}</td>
            <td>${toNum(w.quantity)}${u ? ' ' + esc(u) : ''}</td>
            <td>${esc(w.reasonLabel || w.reason || '—')}</td>
          </tr>`;
        }).join('')
      : '<tr><td colspan="3" class="sbr-empty">No waste or expired entries recorded.</td></tr>';
    const othersRowsHtml = (report.others || []).length
      ? report.others.map(entry => {
          const u = unitByName[entry.product] || '';
          return `<tr>
            <td>${esc(entry.product || '—')}</td>
            <td>${toNum(entry.quantity)}${u ? ' ' + esc(u) : ''}</td>
            <td>${esc(entry.reasonLabel || entry.reason || 'Missing')}</td>
          </tr>`;
        }).join('')
      : '<tr><td colspan="3" class="sbr-empty">No delivery shortages were reported under Others for this report.</td></tr>';

    content.innerHTML = `
      <div class="sbr-summary-grid">
        <div class="sbr-stat-card"><span class="sc-label">Products</span><span class="sc-value">${t.productsTracked}</span></div>
        <div class="sbr-stat-card"><span class="sc-label">On Hand</span><span class="sc-value">${t.totalOnHand}</span></div>
        <div class="sbr-stat-card mint"><span class="sc-label">Delivered</span><span class="sc-value">${t.totalDelivered}</span></div>
        <div class="sbr-stat-card pink"><span class="sc-label">Sold</span><span class="sc-value">${t.totalSold}</span></div>
        <div class="sbr-stat-card amber"><span class="sc-label">Waste</span><span class="sc-value">${t.totalWaste}</span></div>
        <div class="sbr-stat-card amber"><span class="sc-label">Expired</span><span class="sc-value">${t.totalExpired}</span></div>
        <div class="sbr-stat-card"><span class="sc-label">Others</span><span class="sc-value">${t.totalOthers}</span></div>
        <div class="sbr-stat-card mint"><span class="sc-label">Closing</span><span class="sc-value">${t.totalClosing}</span></div>
      </div>
      <div class="sbr-section accent-blue">
        <div class="sbr-section-head">
          Product Inventory &amp; Movement
          <span class="sbr-badge blue">${t.productsTracked} product${t.productsTracked === 1 ? '' : 's'}</span>
        </div>
        <div class="sbr-section-body">
          <div class="sbr-detail-wrap">
            <table class="sbr-data-table">
              <thead><tr><th>Product Name</th><th>Unit</th><th>On Hand</th><th>Delivered</th><th>Sold</th><th>Waste</th><th>Closing</th></tr></thead>
              <tbody>${prodRowsHtml}</tbody>
              <tfoot><tr><td colspan="2">TOTALS</td><td>${t.totalOnHand}</td><td>${t.totalDelivered}</td><td>${t.totalSold}</td><td>${t.totalWaste}</td><td>${t.totalClosing}</td></tr></tfoot>
            </table>
          </div>
        </div>
      </div>
      <div class="sbr-section accent-amber">
        <div class="sbr-section-head">
          Waste &amp; Expired Report
          <span class="sbr-badge amber">Waste: ${t.totalWaste} · Expired: ${t.totalExpired}</span>
        </div>
        <div class="sbr-section-body">
          <div class="sbr-detail-wrap amber">
            <table class="sbr-data-table amber">
              <thead><tr><th>Product</th><th>Quantity</th><th>Reason</th></tr></thead>
              <tbody>${wasteRowsHtml}</tbody>
            </table>
          </div>
        </div>
      </div>
      <div class="sbr-section accent-blue">
        <div class="sbr-section-head">
          Others — Delivery Shortages
          <span class="sbr-badge blue">Missing: ${t.totalOthers}</span>
        </div>
        <div class="sbr-section-body">
          <div class="sbr-detail-wrap">
            <table class="sbr-data-table">
              <thead><tr><th>Product</th><th>Quantity</th><th>Reason</th></tr></thead>
              <tbody>${othersRowsHtml}</tbody>
            </table>
          </div>
        </div>
      </div>
      <div class="sbr-section accent-mint">
        <div class="sbr-section-head">Notes &amp; Follow-ups</div>
        <div class="sbr-section-body">
          <div class="sbr-notes-box ${report.notes ? '' : 'empty'}">${esc(report.notes || 'No notes or follow-ups were added for this report.')}</div>
        </div>
      </div>
    `;
    if (footMeta) {
      footMeta.textContent = `Status: ${/ack|review/i.test(report.status) ? 'Acknowledged by Owner' : report.status}`;
    }
    modal.classList.add('show');
  }

  async function loadSubmittedReportsSummary() {
    const tbody = document.getElementById('branchSubmittedReportRows');
    const countEl = document.getElementById('branchSubmittedReportCount');
    if (!tbody || !window.branchAdminApi?.getDailyReports) return;
    try {
      const res = await window.branchAdminApi.getDailyReports();
      const items = Array.isArray(res?.items) ? res.items : [];
      submittedReportsCache = items
        .map(normalizeSubmittedReport)
        .sort((a, b) => String(b.submittedAt || b.reportDate).localeCompare(String(a.submittedAt || a.reportDate)));
      if (countEl) countEl.textContent = `${submittedReportsCache.length} report${submittedReportsCache.length === 1 ? '' : 's'}`;
      if (!submittedReportsCache.length) {
        tbody.innerHTML = '<tr><td colspan="11" class="sbr-empty">No daily reports submitted yet.</td></tr>';
        return;
      }
      tbody.innerHTML = submittedReportsCache.map(r => {
        const isAck = /ack|review/i.test(r.status);
        const t = r.totals;
        return `<tr>
          <td><span class="sbr-id">${esc(r.reportCode)}</span></td>
          <td>${esc(fmtReportDate(r.reportDate))}</td>
          <td class="sbr-num">${t.productsTracked}</td>
          <td class="sbr-num">${t.totalOnHand}</td>
          <td class="sbr-num mint">${t.totalDelivered}</td>
          <td class="sbr-num pink">${t.totalSold}</td>
          <td class="sbr-num ${t.totalWaste > 0 ? 'amber' : 'zero'}">${t.totalWaste}${t.totalExpired ? ' · ' + t.totalExpired + ' exp' : ''}</td>
          <td class="sbr-num ${t.totalOthers > 0 ? 'blue' : 'zero'}">${t.totalOthers}</td>
          <td class="sbr-num mint">${t.totalClosing}</td>
          <td><span class="sbr-st ${isAck ? 'reviewed' : 'pending'}">${esc(isAck ? 'Acknowledged' : r.status)}</span></td>
          <td><button type="button" class="sbr-view-btn" data-view-br-report="${esc(r.id)}">View</button></td>
        </tr>`;
      }).join('');
      tbody.querySelectorAll('[data-view-br-report]').forEach(btn => {
        btn.addEventListener('click', () => openBranchReportDetailModal(btn.dataset.viewBrReport));
      });
      window.angelizPaginateTable?.(tbody, { pageSize: 10 });
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="11" class="sbr-empty" style="color:#a8455f;">Could not load submitted reports: ${esc(err.message || 'Connection failed')}</td></tr>`;
    }
  }

  const brModal = document.getElementById('branchReportViewModal');
  const closeBrModal = () => brModal?.classList.remove('show');
  document.getElementById('brViewCloseTop')?.addEventListener('click', closeBrModal);
  document.getElementById('brViewCloseFoot')?.addEventListener('click', closeBrModal);
  brModal?.addEventListener('click', e => { if (e.target === brModal) closeBrModal(); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && brModal?.classList.contains('show')) closeBrModal();
  });

  document.getElementById('submitReportBtn')?.addEventListener('click', () => {
    if (typeof window.branchAdminNavigate === 'function') {
      window.branchAdminNavigate('daily-branch-report').then(() => {
        document.getElementById('closingDate')?.focus();
      });
    } else {
      window.location.hash = '#daily-branch-report';
    }
  });

  window.refreshSalesFinancialReports = (opts = {}) => Promise.all([
    loadBranchSalesFromDb(!opts?.silent),
    loadSubmittedReportsSummary()
  ]);
  window.refreshSalesFinancialReports({ silent: false });

})();
