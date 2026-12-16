(function(){
  'use strict';

  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => (
    {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]
  ));
  const peso = n => (window.angelizCurrencySymbol || '₱') + Math.round(Number(n) || 0).toLocaleString('en-PH');
  const currentYear = new Date().getFullYear();

  const salesData = {
    weekly: {
      currentLegend: 'This week',
      previousLegend: 'Last week',
      rows: ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].map(label => ({ label, cur: 0, prev: 0 }))
    },
    monthly: {
      currentLegend: 'This year',
      previousLegend: 'Last year',
      rows: ['January','February','March','April','May','June','July','August','September','October','November','December'].map(label => ({ label, cur: 0, prev: 0 }))
    },
    yearly: {
      currentLegend: 'Year shown',
      previousLegend: 'Previous year',
      rows: Array.from({ length: 5 }, (_, i) => ({ label: String(currentYear - 4 + i), cur: 0, prev: 0 }))
    }
  };

  let activeRange = 'weekly';
  const compareEl = document.getElementById('salesCompare');
  const currentLegendEl = document.getElementById('salesCurrentLegend');
  const previousLegendEl = document.getElementById('salesPreviousLegend');

  function renderCompare(range){
    activeRange = range;
    const data = salesData[range];
    if (!compareEl || !data) return;
    compareEl.dataset.range = range;
    compareEl.classList.toggle('is-scrollable', range !== 'weekly');

    let max = 1;
    data.rows.forEach(r => {
      if (r.cur  > max) max = r.cur;
      if (r.prev > max) max = r.prev;
    });

    compareEl.innerHTML = data.rows.map(r => {
      const wCur  = (r.cur  / max) * 100;
      const wPrev = (r.prev / max) * 100;
      return '' +
        '<div class="cmp-row">' +
          '<span class="cmp-label">' + esc(r.label) + '</span>' +
          '<div class="cmp-bars">' +
            '<div class="cmp-track"><div class="cmp-fill cur"  style="width:' + wCur.toFixed(1)  + '%"></div></div>' +
            '<div class="cmp-track"><div class="cmp-fill prev" style="width:' + wPrev.toFixed(1) + '%"></div></div>' +
          '</div>' +
          '<div class="cmp-vals">' +
            '<span class="cmp-cur">'  + peso(r.cur)  + '</span>' +
            '<span class="cmp-prev">' + peso(r.prev) + '</span>' +
          '</div>' +
        '</div>';
    }).join('');

    if (currentLegendEl) currentLegendEl.textContent = data.currentLegend;
    if (previousLegendEl) previousLegendEl.textContent = data.previousLegend;
  }

  function renderFeedback(reviews){
    const counts = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    let sum = 0;
    reviews.forEach(r => {
      const s = Math.max(1, Math.min(5, Math.round(Number(r.rating) || 0)));
      if (s >= 1 && s <= 5) {
        counts[s] += 1;
        sum += s;
      }
    });
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const avg = total > 0 ? sum / total : 0;
    const scoreEl = document.getElementById('fbScore');
    const subEl = document.getElementById('fbSub');
    if (scoreEl) scoreEl.textContent = avg.toFixed(1);
    if (subEl) subEl.textContent = total > 0 ? `Average of ${total} rating${total === 1 ? '' : 's'}` : 'No ratings recorded yet';

    const starsEl = document.getElementById('fbStars');
    if (starsEl) {
      starsEl.innerHTML = [1,2,3,4,5].map(i => {
        const fill = avg >= i ? '#EA9AB2' : '#F5D5DE';
        return '<svg viewBox="0 0 24 24" fill="' + fill + '">' +
               '<path d="M12 2l2.9 6.2 6.6.9-4.8 4.6 1.2 6.6L12 17.1 6.1 20.3l1.2-6.6L2.5 9.1l6.6-.9z"/></svg>';
      }).join('');
    }

    const ratings = [
      { stars:5, count:counts[5], color:'linear-gradient(90deg, #b6fff4 0%, #69ffe8 28%, #32d4be 52%, #0e9e8b 78%, #0b8575 100%)' },
      { stars:4, count:counts[4], color:'linear-gradient(90deg, #b6fff4 0%, #69ffe8 28%, #32d4be 52%, #0e9e8b 78%, #0b8575 100%)' },
      { stars:3, count:counts[3], color:'linear-gradient(90deg,#FCD34D,#D97706)' },
      { stars:2, count:counts[2], color:'linear-gradient(90deg,#FCA5A5,#DC2626)' },
      { stars:1, count:counts[1], color:'linear-gradient(90deg,#F87171,#B91C1C)' }
    ];
    const maxCount = Math.max(...ratings.map(r => r.count), 1);
    const rowsEl = document.getElementById('fbRows');
    if (rowsEl) {
      rowsEl.innerHTML = ratings.map(r => {
        const pct = (r.count / maxCount) * 100;
        const share = total > 0 ? Math.round((r.count / total) * 100) : 0;
        return '' +
          '<div class="fb-row">' +
            '<span class="fb-star">' + r.stars + ' ★</span>' +
            '<div class="fb-track">' +
              '<div class="fb-fill" style="width:' + pct.toFixed(1) + '%;background:' + r.color + '"></div>' +
            '</div>' +
            '<span class="fb-count">' + r.count + '</span>' +
            '<span class="fb-pct">' + share + '%</span>' +
          '</div>';
      }).join('');
    }
  }

  async function loadBranchDashboardFromDb(){
    if (!window.branchAdminApi) return;
    try {
      const [obRes, prodRes, lotRes, catRes] = await Promise.all([
        window.branchAdminApi.getOrdersAndBookings(),
        window.branchAdminApi.getPosProducts().catch(() => ({ items: [] })),
        window.branchAdminApi.getInventoryLots().catch(() => ({ items: [] })),
        window.branchAdminApi.getCatalog().catch(() => ({}))
      ]);
      const orders = Array.isArray(obRes.orders) ? obRes.orders : [];
      const bookings = Array.isArray(obRes.bookings) ? obRes.bookings : [];
      const products = Array.isArray(prodRes.items) ? prodRes.items : [];
      const lots = Array.isArray(lotRes.items) ? lotRes.items : [];
      const reviews = Array.isArray(catRes.reviews) ? catRes.reviews : [];

      const nowLocal = new Date();
      const todayStr = `${nowLocal.getFullYear()}-${String(nowLocal.getMonth() + 1).padStart(2, '0')}-${String(nowLocal.getDate()).padStart(2, '0')}`;
      const customCakes = orders.filter(o => String(o.orderType || '').toLowerCase().includes('custom'));
      const pickupToday = customCakes.filter(o => String(o.deliveryDate || '').slice(0, 10) === todayStr).length;
      const kpiCustom = document.getElementById('kpiCustomCakes');
      const kpiCustomFoot = document.getElementById('kpiCustomCakesFoot');
      if (kpiCustom) kpiCustom.innerHTML = `${customCakes.length} <span class="unit">orders</span>`;
      if (kpiCustomFoot) kpiCustomFoot.textContent = `${pickupToday} scheduled for today`;

      const kpiPkg = document.getElementById('kpiPackages');
      const kpiPkgFoot = document.getElementById('kpiPackagesFoot');
      if (kpiPkg) kpiPkg.innerHTML = `${bookings.length} <span class="unit">combined</span>`;
      if (kpiPkgFoot) kpiPkgFoot.textContent = `${bookings.length} storewide package booking${bookings.length === 1 ? '' : 's'} recorded`;

      salesData.weekly.rows.forEach(r => { r.cur = 0; r.prev = 0; });
      salesData.monthly.rows.forEach(r => { r.cur = 0; r.prev = 0; });
      salesData.yearly.rows.forEach(r => { r.cur = 0; r.prev = 0; });

      const now = new Date();
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      const yestStart = todayStart - 86400000;
      const weekStart = todayStart - ((now.getDay() + 6) % 7) * 86400000;
      const lastWeekStart = weekStart - 7 * 86400000;

      const myBranchId = Number(window.branchAdminApi?.state?.branchId || 0);
      const isMyBranchPosOrder = o => {
        const isPos = String(o.channel || '').toLowerCase() === 'pos' || String(o.orderType || '').toLowerCase() === 'pos';
        if (!isPos) return false;
        if (myBranchId > 0 && o.branchId != null && Number(o.branchId) !== myBranchId) return false;
        return true;
      };
      const isReceivedSaleOrder = o => {
        if (!isMyBranchPosOrder(o)) return false;
        const st = String(o.status || '').toLowerCase();
        const prodSt = String(o.productionStatus || '').toLowerCase();
        const paySt = String(o.paymentStatus || '').toLowerCase();
        if (st === 'cancelled' || prodSt === 'cancelled' || paySt === 'refunded' || paySt === 'failed') return false;
        return st === 'completed' || prodSt === 'completed' || paySt === 'paid' || paySt === 'completed';
      };
      const receivedOrders = orders.filter(isReceivedSaleOrder);

      let todayTotal = 0, yesterdayTotal = 0;
      const customerTotals = new Map();
      const productTotals = new Map();
      let grandProductSales = 0;

      const allEntries = receivedOrders.map(o => ({
        ts: new Date(o.createdAt || o.orderDate || 0).getTime(),
        amt: Number(o.totalAmount || 0)
      }));
      allEntries.forEach(({ ts, amt }) => {
        if (!Number.isFinite(ts) || ts <= 0) return;
        const d = new Date(ts);
        if (ts >= todayStart) todayTotal += amt;
        else if (ts >= yestStart && ts < todayStart) yesterdayTotal += amt;

        const dow = (d.getDay() + 6) % 7;
        if (ts >= weekStart) salesData.weekly.rows[dow].cur += amt;
        else if (ts >= lastWeekStart && ts < weekStart) salesData.weekly.rows[dow].prev += amt;

        if (d.getFullYear() === currentYear) salesData.monthly.rows[d.getMonth()].cur += amt;
        else if (d.getFullYear() === currentYear - 1) salesData.monthly.rows[d.getMonth()].prev += amt;

        const yrIdx = salesData.yearly.rows.findIndex(r => r.label === String(d.getFullYear()));
        if (yrIdx >= 0) salesData.yearly.rows[yrIdx].cur += amt;
        const prevYrIdx = salesData.yearly.rows.findIndex(r => r.label === String(d.getFullYear() + 1));
        if (prevYrIdx >= 0) salesData.yearly.rows[prevYrIdx].prev += amt;
      });

      const pct = yesterdayTotal > 0 ? (((todayTotal - yesterdayTotal) / yesterdayTotal) * 100) : (todayTotal > 0 ? 100 : 0);
      const maxToday = Math.max(todayTotal, yesterdayTotal, 1);
      const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
      setTxt('todaySalesVal', peso(todayTotal));
      setTxt('todaySalesNote', `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}% vs yesterday`);
      setTxt('todayAmt', peso(todayTotal));
      setTxt('yesterdayAmt', peso(yesterdayTotal));
      const todayBar = document.getElementById('todayBar');
      const yestBar = document.getElementById('yesterdayBar');
      if (todayBar) todayBar.style.width = `${todayTotal > 0 ? Math.round((todayTotal / maxToday) * 100) : 0}%`;
      if (yestBar) yestBar.style.width = `${yesterdayTotal > 0 ? Math.round((yesterdayTotal / maxToday) * 100) : 0}%`;

      receivedOrders.forEach(o => {
        const cName = o.customer?.name || 'Walk-in Customer';
        const curC = customerTotals.get(cName) || { name: cName, count: 0, total: 0 };
        curC.count += 1;
        curC.total += Number(o.totalAmount || 0);
        customerTotals.set(cName, curC);

        (o.items || []).forEach(it => {
          const pName = it.product?.name || (it.customCakeRequest ? `Custom Cake (${it.customCakeRequest.occasion || 'Bespoke'})` : 'Menu Item');
          const curP = productTotals.get(pName) || { name: pName, qty: 0, total: 0 };
          curP.qty += Number(it.quantity || 1);
          const salesAmt = Number(it.subtotal || it.pricePerUnit || 0);
          curP.total += salesAmt;
          grandProductSales += salesAmt;
          productTotals.set(pName, curP);
        });
      });

      const parseLocalDateMs = raw => {
        const s = String(raw || '').slice(0, 10);
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
        if (!m) return NaN;
        return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
      };
      const todayMs = todayStart;
      const allExpiringLots = lots.filter(l => {
        const exp = parseLocalDateMs(l.expiryDate || l.expiresAt);
        return Number(l.quantity || 0) > 0 && Number.isFinite(exp) && exp <= todayMs + 1 * 86400000;
      });
      const expiringLots = allExpiringLots.slice(0, 6);
      setTxt('expiringCountBadge', `${allExpiringLots.length} item${allExpiringLots.length === 1 ? '' : 's'}`);
      const expList = document.getElementById('expiringAlertList');
      if (expList) {
        expList.innerHTML = expiringLots.length
          ? expiringLots.map(l => `<div class="alert-item warn"><span><strong>${esc(l.product?.name || `Product #${l.productId}`)}</strong> · ${Number(l.quantity)} pcs left</span><span class="meta">Expires ${esc(String(l.expiryDate || l.expiresAt || '').slice(0, 10))}</span></div>`).join('')
          : '<div class="alert-item"><span>No stock expiring within 1 day.</span></div>';
      }

      const allOutProds = products.filter(p => {
        const inv = Array.isArray(p.branchInventories) && p.branchInventories[0] ? p.branchInventories[0] : null;
        return Number(inv?.quantity ?? p.quantity ?? 0) <= 0;
      });
      const outProds = allOutProds.slice(0, 6);
      setTxt('outOfStockCountBadge', `${allOutProds.length} item${allOutProds.length === 1 ? '' : 's'}`);
      const outList = document.getElementById('outOfStockAlertList');
      if (outList) {
        outList.innerHTML = outProds.length
          ? outProds.map(p => `<div class="alert-item danger"><span><strong>${esc(p.name)}</strong> · 0 left</span><span class="meta">Restock</span></div>`).join('')
          : '<div class="alert-item"><span>All branch products are in stock.</span></div>';
      }

      const topCustomers = [...customerTotals.values()].sort((a, b) => b.total - a.total).slice(0, 3);
      const custPanel = document.getElementById('topCustomerPanel');
      if (custPanel) {
        if (!topCustomers.length) {
          custPanel.innerHTML = '<div class="hl-sub">No customer orders recorded for this branch yet.</div>';
        } else {
          const [first, ...rest] = topCustomers;
          const initials = first.name.split(/\s+/).map(s => s[0] || '').join('').slice(0, 2).toUpperCase() || 'CU';
          custPanel.innerHTML =
            `<div class="hl-block"><div class="avatar">${esc(initials)}</div><div><div class="hl-name">${esc(first.name)}</div><div class="hl-sub">${first.count} order${first.count === 1 ? '' : 's'}</div></div><div class="hl-amt"><div class="big">${peso(first.total)}</div><div class="hl-sub">total spent</div></div></div>` +
            rest.map((c, idx) => `<div class="rank"><div class="pos">${idx + 2}</div><div><div class="rname">${esc(c.name)}</div><div class="rsub">${c.count} order${c.count === 1 ? '' : 's'}</div></div><div class="rval">${peso(c.total)}</div></div>`).join('');
        }
      }

      const topProducts = [...productTotals.values()].sort((a, b) => b.total - a.total).slice(0, 3);
      const prodPanel = document.getElementById('topProductPanel');
      if (prodPanel) {
        if (!topProducts.length) {
          prodPanel.innerHTML = '<div class="hl-sub">No product sales recorded for this branch yet.</div>';
        } else {
          const [first, ...rest] = topProducts;
          const share = grandProductSales > 0 ? Math.round((first.total / grandProductSales) * 100) : 0;
          prodPanel.innerHTML =
            `<div class="hl-block tealish"><div class="prod-ico"><svg class="ico" viewBox="0 0 24 24"><path d="M4 20h16M5 20v-6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v6"/><path d="M12 12V9.5"/><circle cx="12" cy="7.5" r="1.6"/></svg></div><div><div class="hl-name">${esc(first.name)}</div><div class="hl-sub">${first.qty} sold</div></div><div class="hl-amt"><div class="big">${peso(first.total)}</div><div class="hl-sub">${share}% of sales</div></div></div>` +
            rest.map((p, idx) => `<div class="rank"><div class="pos">${idx + 2}</div><div><div class="rname">${esc(p.name)}</div><div class="rsub">${p.qty} sold</div></div><div class="rval">${peso(p.total)}</div></div>`).join('');
        }
      }

      renderCompare(activeRange);
      renderFeedback(reviews);
    } catch (err) {
      const msg = esc(err.message || 'Connection failed');
      if (compareEl) compareEl.innerHTML = `<div role="alert" style="color:#a61d24;padding:12px;">Error loading branch dashboard: ${msg}</div>`;
      ['kpiSalesFoot', 'kpiCustomCakesFoot', 'kpiPackagesFoot'].forEach(id => {
        const el = document.getElementById(id);
        if (el && /loading/i.test(el.textContent || '')) el.textContent = 'Unavailable';
      });
      const expList = document.getElementById('expiringAlertList');
      if (expList) expList.innerHTML = '<div class="alert-item"><span>Unable to load expiring stock right now.</span></div>';
      const outList = document.getElementById('outOfStockAlertList');
      if (outList) outList.innerHTML = '<div class="alert-item"><span>Unable to load stock levels right now.</span></div>';
      const custPanel = document.getElementById('topCustomerPanel');
      if (custPanel) custPanel.innerHTML = '<div class="hl-sub">Unable to load customer activity right now.</div>';
      const prodPanel = document.getElementById('topProductPanel');
      if (prodPanel) prodPanel.innerHTML = '<div class="hl-sub">Unable to load product sales right now.</div>';
    }
  }

  document.querySelectorAll('.seg-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.seg-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      renderCompare(btn.dataset.range);
    });
  });

  window.refreshBranchDashboard = loadBranchDashboardFromDb;
  renderCompare('weekly');
  renderFeedback([]);
  loadBranchDashboardFromDb();
})();
