(function(){
  'use strict';

  const $  = (s, r=document) => r.querySelector(s);
  const $$ = (s, r=document) => Array.from(r.querySelectorAll(s));
  const esc = v => String(v==null?'':v).replace(/[&<>"']/g, c => (
    {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]
  ));
  const peso = n => (window.angelizCurrencySymbol || '₱') + Number(n || 0).toLocaleString('en-PH', {maximumFractionDigits:2});

  function formatTime12(t){
    if (!t || !String(t).includes(':')) return String(t || '—');
    const [h, m] = String(t).split(':');
    const hour = parseInt(h, 10);
    if (!Number.isFinite(hour)) return String(t);
    const ampm = hour >= 12 ? 'PM' : 'AM';
    const h12 = hour % 12 || 12;
    return `${h12}:${String(m || '00').slice(0, 2)} ${ampm}`;
  }

  function toast(msg, type){
    const wrap = $('#toasts');
    if (!wrap) return;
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

  let historyData = [];
  let branchStaff = [];
  let latestShiftRecord = null;
  let liveInventorySummary = 'No inventory alerts detected.';
  let currentHandover = null;

  function getManagerName() {
    return window.branchAdminApi?.state?.profile?.name
      || window.branchAdminApi?.state?.user?.email
      || 'Branch Manager';
  }

  function parseShiftTasks(sh) {
    if (sh?.tasks && typeof sh.tasks === 'object' && !Array.isArray(sh.tasks)) {
      return sh.tasks;
    }
    if (typeof sh?.tasks === 'string') {
      try {
        const parsed = JSON.parse(sh.tasks);
        if (parsed && typeof parsed === 'object') return parsed;
      } catch (_e) {}
    }
    return {};
  }

  function renderLatestHandoverCards() {
    const badge = $('#handoverBadge');
    const ackBtn = $('#acknowledgeBtn');
    const viewBtn = $('#viewReportBtn');
    const setText = (id, val) => { const el = $(id); if (el) el.textContent = val; };

    if (!currentHandover) {
      setText('#outStaff', 'No handover submitted yet');
      setText('#outgoingShiftDate', '—');
      setText('#outTime', '—');
      setText('#outTx', '0');
      setText('#outSales', peso(0));
      setText('#outInquiries', '0');
      setText('#outInventory', liveInventorySummary);
      setText('#inStaff', '—');
      setText('#incomingShiftDate', '—');
      setText('#inTime', '—');
      ['#inRevReport', '#inRevMatters', '#inRevInv'].forEach(sel => {
        const el = $(sel);
        if (el) { el.textContent = 'Pending'; el.className = 'status-badge badge-amber'; }
      });
      if (badge) { badge.textContent = 'No Active Handover'; badge.className = 'status-badge badge-amber'; }
      if (ackBtn) ackBtn.disabled = true;
      if (viewBtn) viewBtn.disabled = true;
      return;
    }

    const h = currentHandover;
    setText('#outStaff', h.submittedBy || '—');
    setText('#outgoingShiftDate', h.date || '—');
    setText('#outTime', `${h.start} – ${h.end}`);
    setText('#outTx', String(h.tx));
    setText('#outSales', peso(h.sales));
    setText('#outInquiries', String(h.inquiries));
    setText('#outInventory', h.inventory || 'None');
    setText('#inStaff', h.incomingManager || '—');
    setText('#incomingShiftDate', h.date || '—');
    setText('#inTime', h.end ? `Starts ${h.end}` : '—');

    const isAck = Boolean(h.acknowledged);
    ['#inRevReport', '#inRevMatters', '#inRevInv'].forEach(sel => {
      const el = $(sel);
      if (el) {
        el.textContent = isAck ? 'Confirmed' : 'Pending';
        el.className = `status-badge ${isAck ? 'badge-green' : 'badge-amber'}`;
      }
    });
    if (badge) {
      badge.textContent = isAck ? 'Acknowledged' : 'Pending Acknowledgment';
      badge.className = `status-badge ${isAck ? 'badge-green' : 'badge-amber'}`;
    }
    if (ackBtn) {
      ackBtn.disabled = isAck || !latestShiftRecord?.id;
      ackBtn.textContent = isAck ? 'Acknowledged' : 'Acknowledge Handover';
    }
    if (viewBtn) viewBtn.disabled = false;
  }

  function renderHistory(errorMsg){
    const tbody = $('#historyBody');
    if (!tbody) return;
    if (errorMsg) {
      tbody.innerHTML = '<tr><td colspan="6" role="alert" style="color:#a61d24;text-align:center;padding:16px;">Error loading shift history: ' + esc(errorMsg) + '</td></tr>';
      return;
    }
    if (!historyData.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="table-empty" style="text-align:center;padding:16px;">No shift records yet.</td></tr>';
      return;
    }
    tbody.innerHTML = historyData.map(h => (
      '<tr>' +
        '<td>' + esc(h.name) + '</td>' +
        '<td>' + esc(h.date) + '</td>' +
        '<td>' + esc(h.duration) + '</td>' +
        '<td class="num">' + h.tx + '</td>' +
        '<td class="num">' + peso(h.sales) + '</td>' +
        '<td><span class="status-badge ' + h.badge + '">' + esc(h.status) + '</span></td>' +
      '</tr>'
    )).join('');
  }

  async function loadStaffShiftsFromDb(){
    if (!window.branchAdminApi?.getShifts) {
      renderHistory();
      renderLatestHandoverCards();
      return;
    }
    const staffInput = $('#hoStaff');
    if (staffInput) staffInput.value = getManagerName();

    try {
      const [staffRes, shiftsRes, posRes, ordersRes, invRes, inqRes] = await Promise.all([
        window.branchAdminApi.getStaff().catch(() => ({ items: [] })),
        window.branchAdminApi.getShifts(),
        window.branchAdminApi.getPosSummary ? window.branchAdminApi.getPosSummary().catch(() => ({})) : Promise.resolve({}),
        window.branchAdminApi.getOrdersAndBookings ? window.branchAdminApi.getOrdersAndBookings().catch(() => ({})) : Promise.resolve({}),
        window.branchAdminApi.getInventory ? window.branchAdminApi.getInventory().catch(() => ({ items: [] })) : Promise.resolve({ items: [] }),
        window.branchAdminApi.getInquiries ? window.branchAdminApi.getInquiries().catch(() => ({ items: [] })) : Promise.resolve({ items: [] })
      ]);

      branchStaff = Array.isArray(staffRes.items) ? staffRes.items : [];
      const staffById = new Map(branchStaff.map(s => [String(s.id), s.name || s.fullName || `Staff #${s.id}`]));
      const incomingSel = $('#hoIncoming');
      if (incomingSel) {
        if (branchStaff.length) {
          incomingSel.innerHTML = branchStaff.map(s =>
            `<option value="${esc(s.name || s.fullName || `Staff #${s.id}`)}" data-staff-id="${esc(s.id)}">${esc(s.name || s.fullName || `Staff #${s.id}`)}${s.role ? ` (${esc(s.role)})` : ''}</option>`
          ).join('');
        } else {
          incomingSel.innerHTML = `<option value="${esc(getManagerName())}" data-staff-id="">${esc(getManagerName())}</option>`;
        }
      }

      const invItems = Array.isArray(invRes.items) ? invRes.items : [];
      const outOfStock = invItems.filter(i => Number(i.quantity || 0) <= 0).map(i => i.product?.name || i.productName || `Item #${i.productId}`);
      const lowStock = invItems.filter(i => {
        const q = Number(i.quantity || 0);
        const min = Number(i.lowStockThreshold ?? i.minStockLevel ?? i.minStock ?? 5);
        return q > 0 && q <= min;
      }).map(i => i.product?.name || i.productName || `Item #${i.productId}`);

      const autoBox = $('#hoAutoInventory');
      if (!outOfStock.length && !lowStock.length) {
        liveInventorySummary = 'All items stocked';
        if (autoBox) autoBox.innerHTML = '<div>All branch inventory items are adequately stocked.</div>';
      } else {
        const parts = [];
        if (lowStock.length) parts.push(`Low stock: ${lowStock.length} item${lowStock.length === 1 ? '' : 's'}`);
        if (outOfStock.length) parts.push(`Out of stock: ${outOfStock.length} item${outOfStock.length === 1 ? '' : 's'}`);
        liveInventorySummary = parts.join(' · ');
        if (autoBox) {
          autoBox.innerHTML =
            (lowStock.length ? `<div style="margin-bottom:4px;"><strong>Low Stock:</strong> ${esc(lowStock.join(', '))}</div>` : '') +
            (outOfStock.length ? `<div><strong>Out of Stock:</strong> ${esc(outOfStock.join(', '))}</div>` : '');
        }
      }

      const posSum = posRes?.summary || posRes || {};
      const posTxVal = posSum.transactions ?? posRes?.todayTransactions;
      const posSalesVal = posSum.sales ?? posRes?.todaySales;
      if ($('#hoTx') && posTxVal != null) $('#hoTx').value = String(posTxVal);
      if ($('#hoSales') && posSalesVal != null) $('#hoSales').value = String(posSalesVal);
      const pendingOrdersCount = ordersRes?.kpis?.ordersInProgress
        ?? (Array.isArray(ordersRes?.orders) ? ordersRes.orders.filter(o => !['completed', 'cancelled'].includes(String(o.status || '').toLowerCase())).length : 0);
      if ($('#hoOrders')) $('#hoOrders').value = String(pendingOrdersCount);
      const openInquiriesCount = Array.isArray(inqRes?.items)
        ? inqRes.items.filter(q => !['resolved', 'closed', 'completed', 'archived'].includes(String(q.status || '').toLowerCase())).length
        : 0;
      if ($('#hoInquiries')) $('#hoInquiries').value = String(openInquiriesCount);

      const shifts = Array.isArray(shiftsRes.items) ? shiftsRes.items : [];
      historyData = shifts.map(sh => {
        const t = parseShiftTasks(sh);
        const rawDate = sh.date || sh.shiftDate || sh.createdAt;
        const dt = rawDate ? new Date(rawDate).toLocaleDateString('en-US', { month:'short', day:'numeric', year:'numeric' }) : '—';
        const sIn = sh.timeIn || sh.scheduledIn || '08:00';
        const sOut = sh.timeOut || sh.scheduledOut || '16:00';
        const dur = `${formatTime12(sIn)} – ${formatTime12(sOut)}`;
        const isCompleted = String(sh.status || '').toLowerCase() === 'completed' || Boolean(t.acknowledged);
        const statusLabel = isCompleted ? 'Acknowledged' : (sh.status ? String(sh.status).charAt(0).toUpperCase() + String(sh.status).slice(1) : 'Pending');
        return {
          raw: sh,
          tasks: t,
          name: t.submittedBy || sh.staff?.name || staffById.get(String(sh.staffId)) || `Staff #${sh.staffId || ''}`,
          incomingManager: t.incomingManager || sh.staff?.name || staffById.get(String(sh.staffId)) || '—',
          date: dt,
          start: formatTime12(sIn),
          end: formatTime12(sOut),
          duration: dur,
          tx: Number(t.transactionsCount ?? sh.transactionsCount ?? 0),
          sales: Number(t.totalSales ?? sh.totalSales ?? 0),
          inquiries: Number(t.pendingInquiries ?? 0),
          orders: Number(t.pendingOrders ?? 0),
          inventory: t.inventorySummary || liveInventorySummary,
          remarks: t.remarks || sh.notes || 'No remarks recorded.',
          acknowledged: isCompleted,
          status: statusLabel,
          badge: isCompleted ? 'badge-green' : 'badge-amber'
        };
      });

      if (historyData.length) {
        const latest = historyData[0];
        latestShiftRecord = latest.raw;
        currentHandover = {
          submittedBy: latest.name,
          incomingManager: latest.incomingManager,
          date: latest.date,
          start: latest.start,
          end: latest.end,
          tx: latest.tx,
          sales: latest.sales,
          inquiries: latest.inquiries,
          orders: latest.orders,
          inventory: latest.inventory,
          remarks: latest.remarks,
          acknowledged: latest.acknowledged
        };
      } else {
        latestShiftRecord = null;
        currentHandover = null;
      }

      renderLatestHandoverCards();
      renderHistory();
    } catch (err) {
      renderHistory(err.message || 'Connection failed');
      renderLatestHandoverCards();
    }
  }

  function renderViewReport(){
    if (!currentHandover) return;
    const h = currentHandover;
    $('#viewReportSubtitle').textContent = 'Submitted by ' + h.submittedBy + ' · ' + h.date;
    $('#viewReportBody').innerHTML =
      '<div class="frow">' +
        '<div class="field"><label>Staff Member</label><div style="font-weight:800;font-size:13px;">' + esc(h.submittedBy) + '</div></div>' +
        '<div class="field"><label>Incoming Staff</label><div style="font-weight:800;font-size:13px;">' + esc(h.incomingManager || '—') + '</div></div>' +
      '</div>' +
      '<div class="frow">' +
        '<div class="field"><label>Shift Date</label><div style="font-weight:800;font-size:13px;">' + esc(h.date) + '</div></div>' +
        '<div class="field"><label>Shift Time</label><div style="font-weight:800;font-size:13px;">' + esc(h.start) + ' – ' + esc(h.end) + '</div></div>' +
      '</div>' +
      '<div class="frow">' +
        '<div class="field"><label>Completed POS Transactions</label><div style="font-weight:800;font-size:13px;">' + h.tx + '</div></div>' +
        '<div class="field"><label>Total Sales Collected</label><div style="font-weight:800;font-size:13px;">' + peso(h.sales) + '</div></div>' +
      '</div>' +
      '<div class="frow">' +
        '<div class="field"><label>Pending Inquiries</label><div style="font-weight:800;font-size:13px;">' + h.inquiries + '</div></div>' +
        '<div class="field"><label>Pending Orders</label><div style="font-weight:800;font-size:13px;">' + h.orders + '</div></div>' +
      '</div>' +
      '<div class="field"><label>Inventory Issues</label><div style="font-weight:800;font-size:13px;line-height:1.6;">' + esc(h.inventory) + '</div></div>' +
      '<div class="field"><label>Remarks / Other Matters</label><div style="font-weight:800;font-size:13px;line-height:1.6;">' + esc(h.remarks) + '</div></div>';
  }

  function showOverlay(sel){ const el = $(sel); if(el) el.classList.add('show'); }
  function hideOverlay(sel){ const el = $(sel); if(el) el.classList.remove('show'); }

  document.addEventListener('click', e => {
    const closer = e.target.closest('[data-close]');
    if(closer){
      const ov = closer.closest('.modal-overlay');
      if(ov) ov.classList.remove('show');
    }
  });

  $$('.modal-overlay').forEach(ov => {
    ov.addEventListener('click', e => { if(e.target === ov) ov.classList.remove('show'); });
  });

  document.addEventListener('keydown', e => {
    if(e.key !== 'Escape') return;
    const open = $$('.modal-overlay.show');
    if(open.length) open[open.length - 1].classList.remove('show');
  });

  $('#newHandoverBtn')?.addEventListener('click', () => {
    const staffInput = $('#hoStaff');
    if (staffInput) staffInput.value = getManagerName();
    showOverlay('#handoverModal');
  });

  $('#viewReportBtn')?.addEventListener('click', () => {
    if (!currentHandover) return;
    renderViewReport();
    showOverlay('#viewReportModal');
  });

  $('#submitHandoverBtn')?.addEventListener('click', async () => {
    const incomingSel = $('#hoIncoming');
    const incomingManager = incomingSel?.value || getManagerName();
    const selectedOpt = incomingSel?.options?.[incomingSel.selectedIndex];
    const staffId = String(selectedOpt?.dataset?.staffId || branchStaff[0]?.id || '').trim();
    if (!staffId) {
      toast('No branch staff member found to assign this shift.', 'warn');
      return;
    }
    const submitter = getManagerName();
    const start = ($('#hoStart')?.value || '08:00').trim();
    const end = ($('#hoEnd')?.value || '16:00').trim();
    const tx = parseInt($('#hoTx')?.value, 10) || 0;
    const sales = parseFloat($('#hoSales')?.value) || 0;
    const inquiries = parseInt($('#hoInquiries')?.value, 10) || 0;
    const orders = parseInt($('#hoOrders')?.value, 10) || 0;
    const remarks = ($('#hoRemarks')?.value || '').trim();
    const todayIso = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);

    const btn = $('#submitHandoverBtn');
    if (btn) btn.disabled = true;
    try {
      await window.branchAdminApi.createShift({
        id: `shift-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        staffId,
        date: todayIso,
        shiftType: 'handover',
        scheduledIn: start,
        scheduledOut: end,
        timeIn: start,
        timeOut: end,
        status: 'pending',
        duty: `Handover to ${incomingManager}`,
        tasks: {
          submittedBy: submitter,
          incomingManager,
          transactionsCount: tx,
          totalSales: sales,
          pendingInquiries: inquiries,
          pendingOrders: orders,
          inventorySummary: liveInventorySummary,
          remarks: remarks || 'No additional remarks.',
          acknowledged: false
        },
        notes: remarks || `Handover by ${submitter} to ${incomingManager}`
      });
      if ($('#hoRemarks')) $('#hoRemarks').value = '';
      await loadStaffShiftsFromDb();
      hideOverlay('#handoverModal');
      toast('Shift handover saved.');
    } catch (err) {
      toast(err.message || 'Could not save shift handover.', 'warn');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  $('#acknowledgeBtn')?.addEventListener('click', async () => {
    if (!latestShiftRecord?.id) return;
    const ackBtn = $('#acknowledgeBtn');
    if (ackBtn) ackBtn.disabled = true;
    try {
      const existingTasks = parseShiftTasks(latestShiftRecord);
      await window.branchAdminApi.updateShift(latestShiftRecord.id, {
        status: 'completed',
        tasks: {
          ...existingTasks,
          acknowledged: true,
          acknowledgedAt: new Date().toISOString(),
          acknowledgedBy: getManagerName()
        }
      });
      await loadStaffShiftsFromDb();
      toast('Shift handover acknowledged and saved.');
    } catch (err) {
      if (ackBtn) ackBtn.disabled = false;
      toast(err.message || 'Could not save handover acknowledgment.', 'warn');
    }
  });

  window.refreshStaffShiftManagement = loadStaffShiftsFromDb;
  loadStaffShiftsFromDb();

})();
