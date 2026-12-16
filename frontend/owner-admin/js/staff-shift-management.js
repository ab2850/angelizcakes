(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  function formatPhp(n) {
    const sym = window.angelizCurrencySymbol || '₱';
    return sym + Number(n || 0).toLocaleString('en-PH', { maximumFractionDigits: 2 });
  }

  function formatTime12(val) {
    const raw = String(val || '').trim();
    if (!raw) return '—';
    if (/[ap]m/i.test(raw)) return raw;
    const m = raw.match(/^(\d{1,2}):(\d{2})/);
    if (!m) return raw;
    let h = parseInt(m[1], 10);
    const min = m[2];
    const ap = h >= 12 ? 'PM' : 'AM';
    h = h % 12 || 12;
    return `${h}:${min} ${ap}`;
  }

  function parseShiftTasks(sh) {
    if (!sh) return {};
    if (sh.tasks && typeof sh.tasks === 'object') return sh.tasks;
    if (typeof sh.tasks === 'string') {
      try { return JSON.parse(sh.tasks); } catch (_e) { return {}; }
    }
    return {};
  }

  let allShifts = [];
  let filteredShifts = [];

  function setText(id, text) {
    const el = $(id);
    if (el) el.textContent = text;
  }

  function setBadge(id, text, cls) {
    const el = $(id);
    if (!el) return;
    el.textContent = text;
    el.className = `badge ${cls}`;
  }

  function openReportModal(shift) {
    if (!shift) return;
    setText('oaShiftReportSubtitle', `${shift.branchName} · Submitted by ${shift.submittedBy} · ${shift.date}`);
    const body = $('oaShiftReportBody');
    if (body) {
      const ackDetail = shift.acknowledged
        ? `Acknowledged${shift.acknowledgedBy ? ` by ${shift.acknowledgedBy}` : ''}${shift.acknowledgedAt ? ` on ${new Date(shift.acknowledgedAt).toLocaleString('en-PH')}` : ''}`
        : 'Pending incoming staff acknowledgment';
      body.innerHTML = `
        <div class="report-grid">
          <div class="report-item">
            <div class="report-item-label">Branch</div>
            <div class="report-item-val">${esc(shift.branchName)}</div>
          </div>
          <div class="report-item">
            <div class="report-item-label">Status</div>
            <div class="report-item-val"><span class="badge ${shift.acknowledged ? 'badge-teal' : 'badge-amber'}">${esc(shift.status)}</span></div>
          </div>
          <div class="report-item">
            <div class="report-item-label">Outgoing Staff</div>
            <div class="report-item-val">${esc(shift.submittedBy)}</div>
          </div>
          <div class="report-item">
            <div class="report-item-label">Incoming Staff</div>
            <div class="report-item-val">${esc(shift.incomingManager)}</div>
          </div>
          <div class="report-item">
            <div class="report-item-label">Shift Date</div>
            <div class="report-item-val">${esc(shift.date)}</div>
          </div>
          <div class="report-item">
            <div class="report-item-label">Shift Time</div>
            <div class="report-item-val">${esc(shift.duration)}</div>
          </div>
          <div class="report-item">
            <div class="report-item-label">POS Transactions</div>
            <div class="report-item-val">${esc(String(shift.tx))}</div>
          </div>
          <div class="report-item">
            <div class="report-item-label">Total Sales Collected</div>
            <div class="report-item-val">${esc(formatPhp(shift.sales))}</div>
          </div>
          <div class="report-item">
            <div class="report-item-label">Pending Orders</div>
            <div class="report-item-val">${esc(String(shift.orders))}</div>
          </div>
          <div class="report-item">
            <div class="report-item-label">Pending Inquiries</div>
            <div class="report-item-val">${esc(String(shift.inquiries))}</div>
          </div>
          <div class="report-item report-item-full">
            <div class="report-item-label">Inventory Summary</div>
            <div class="report-item-val">${esc(shift.inventory)}</div>
          </div>
          <div class="report-item report-item-full">
            <div class="report-item-label">Acknowledgment Details</div>
            <div class="report-item-val">${esc(ackDetail)}</div>
          </div>
          <div class="report-item report-item-full">
            <div class="report-item-label">Handover Remarks</div>
            <div class="report-item-val">${esc(shift.remarks)}</div>
          </div>
        </div>
      `;
    }
    const modal = $('oaShiftReportModal');
    if (modal) {
      modal.classList.add('open');
      document.body.style.overflow = 'hidden';
    }
  }

  function closeReportModal() {
    const modal = $('oaShiftReportModal');
    if (modal) modal.classList.remove('open');
    document.body.style.overflow = '';
  }

  function renderLatestHandover(list) {
    const latest = list[0] || null;
    const viewBtn = $('oaViewLatestReportBtn');
    if (!latest) {
      setBadge('oaHandoverBadge', 'No Handovers', 'badge-muted');
      setText('oaOutBranch', '—');
      setText('oaOutStaff', 'No handover submitted yet');
      setText('oaOutDate', '—');
      setText('oaOutTime', '—');
      setText('oaOutTx', '0');
      setText('oaOutSales', formatPhp(0));
      setText('oaOutInquiries', '0');
      setText('oaOutInventory', '—');
      setText('oaInStaff', '—');
      setText('oaInOrders', '0');
      setBadge('oaInPosCheck', 'No Data', 'badge-muted');
      setBadge('oaInInvCheck', 'No Data', 'badge-muted');
      setBadge('oaInOrderCheck', 'No Data', 'badge-muted');
      setBadge('oaInAckStatus', 'No Data', 'badge-muted');
      setText('oaOutRemarks', 'No handover remarks recorded yet.');
      if (viewBtn) {
        viewBtn.disabled = true;
        viewBtn.onclick = null;
      }
      return;
    }

    setBadge('oaHandoverBadge', latest.acknowledged ? 'Acknowledged' : 'Pending Acknowledgment', latest.acknowledged ? 'badge-teal' : 'badge-amber');
    setText('oaOutBranch', latest.branchName);
    setText('oaOutStaff', latest.submittedBy);
    setText('oaOutDate', latest.date);
    setText('oaOutTime', latest.duration);
    setText('oaOutTx', String(latest.tx));
    setText('oaOutSales', formatPhp(latest.sales));
    setText('oaOutInquiries', String(latest.inquiries));
    setText('oaOutInventory', latest.inventory);
    setText('oaInStaff', latest.incomingManager);
    setText('oaInOrders', String(latest.orders));
    setBadge('oaInPosCheck', latest.tx > 0 ? 'Logged' : 'No Sales', latest.tx > 0 ? 'badge-teal' : 'badge-muted');
    const invOk = !/low|out/i.test(latest.inventory);
    setBadge('oaInInvCheck', invOk ? 'All Stocked' : 'Needs Review', invOk ? 'badge-teal' : 'badge-amber');
    setBadge('oaInOrderCheck', latest.orders > 0 ? `${latest.orders} Pending` : 'Clear', latest.orders > 0 ? 'badge-amber' : 'badge-teal');
    setBadge('oaInAckStatus', latest.acknowledged ? 'Confirmed' : 'Awaiting Confirmation', latest.acknowledged ? 'badge-teal' : 'badge-amber');
    setText('oaOutRemarks', `Remarks: ${latest.remarks}`);

    if (viewBtn) {
      viewBtn.disabled = false;
      viewBtn.onclick = () => openReportModal(latest);
    }
  }

  function renderKpis(list) {
    const total = list.length;
    const ack = list.filter(s => s.acknowledged).length;
    const pending = total - ack;
    const sales = list.reduce((sum, s) => sum + Number(s.sales || 0), 0);
    setText('oaShiftKpiTotal', String(total));
    setText('oaShiftKpiPending', String(pending));
    setText('oaShiftKpiAck', String(ack));
    setText('oaShiftKpiSales', formatPhp(sales));
  }

  function renderTable(list, errorMsg) {
    const tbody = $('oaShiftHistoryBody');
    if (!tbody) return;
    if (errorMsg) {
      tbody.innerHTML = `<tr><td colspan="9" role="alert" style="color:#a61d24;">Error loading shift handovers: ${esc(errorMsg)}</td></tr>`;
      return;
    }
    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="9" class="muted">No shift handovers match the current filter.</td></tr>';
      return;
    }
    tbody.replaceChildren(...list.map(shift => {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td class="strong">${esc(shift.branchName)}</td>
        <td>${esc(shift.submittedBy)}</td>
        <td>${esc(shift.incomingManager)}</td>
        <td>${esc(shift.date)}</td>
        <td>${esc(shift.duration)}</td>
        <td class="num">${esc(String(shift.tx))}</td>
        <td class="num strong">${esc(formatPhp(shift.sales))}</td>
        <td><span class="badge ${shift.acknowledged ? 'badge-teal' : 'badge-amber'}">${esc(shift.status)}</span></td>
        <td><button class="btn btn-outline btn-sm" type="button">View Report</button></td>
      `;
      tr.querySelector('button')?.addEventListener('click', () => openReportModal(shift));
      return tr;
    }));
  }

  function applyFilters() {
    const q = String($('oaShiftSearch')?.value || '').trim().toLowerCase();
    const branchId = String($('oaShiftBranchFilter')?.value || '');
    const status = String($('oaShiftStatusFilter')?.value || '');

    filteredShifts = allShifts.filter(s => {
      if (branchId && String(s.branchId || '') !== branchId) return false;
      if (status === 'acknowledged' && !s.acknowledged) return false;
      if (status === 'pending' && s.acknowledged) return false;
      if (q) {
        const hay = `${s.branchName} ${s.submittedBy} ${s.incomingManager} ${s.date} ${s.remarks} ${s.inventory}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    renderKpis(filteredShifts);
    renderLatestHandover(filteredShifts);
    renderTable(filteredShifts);
  }

  async function loadOwnerStaffShifts() {
    if (!window.ownerAdminApi?.getStaffShifts) return;
    try {
      const [shiftsRes, branchesRes] = await Promise.all([
        window.ownerAdminApi.getStaffShifts(),
        window.ownerAdminApi.getBranches ? window.ownerAdminApi.getBranches().catch(() => ({ items: [] })) : Promise.resolve({ items: [] })
      ]);

      const branches = Array.isArray(branchesRes?.items)
        ? branchesRes.items
        : Array.isArray(branchesRes?.branches) ? branchesRes.branches : [];
      const branchMap = new Map(branches.map(b => [String(b.id), b.name || `Branch #${b.id}`]));

      const branchSelect = $('oaShiftBranchFilter');
      if (branchSelect) {
        const prev = branchSelect.value;
        branchSelect.innerHTML = '<option value="">All Branches</option>' + branches.map(b => (
          `<option value="${esc(b.id)}">${esc(b.name || `Branch #${b.id}`)}</option>`
        )).join('');
        branchSelect.value = prev;
      }

      const rawItems = Array.isArray(shiftsRes?.items) ? shiftsRes.items : [];
      allShifts = rawItems.map(sh => {
        const t = parseShiftTasks(sh);
        const rawDate = sh.date || sh.shiftDate || sh.createdAt;
        const dt = rawDate
          ? new Date(rawDate).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
          : '—';
        const sIn = sh.timeIn || sh.scheduledIn || '08:00';
        const sOut = sh.timeOut || sh.scheduledOut || '16:00';
        const isCompleted = String(sh.status || '').toLowerCase() === 'completed' || Boolean(t.acknowledged);
        const statusLabel = isCompleted
          ? 'Acknowledged'
          : (sh.status ? String(sh.status).charAt(0).toUpperCase() + String(sh.status).slice(1) : 'Pending');
        const bId = sh.branchId ?? sh.branch?.id ?? '';
        const bName = sh.branch?.name || branchMap.get(String(bId)) || (bId ? `Branch #${bId}` : 'Unassigned Branch');

        return {
          id: sh.id,
          branchId: bId,
          branchName: bName,
          submittedBy: t.submittedBy || sh.staff?.name || `Staff #${sh.staffId || ''}`,
          incomingManager: t.incomingManager || sh.staff?.name || '—',
          date: dt,
          duration: `${formatTime12(sIn)} – ${formatTime12(sOut)}`,
          tx: Number(t.transactionsCount ?? sh.transactionsCount ?? 0),
          sales: Number(t.totalSales ?? sh.totalSales ?? 0),
          inquiries: Number(t.pendingInquiries ?? 0),
          orders: Number(t.pendingOrders ?? 0),
          inventory: t.inventorySummary || 'Not specified',
          remarks: t.remarks || sh.notes || 'No remarks recorded.',
          acknowledged: isCompleted,
          acknowledgedBy: t.acknowledgedBy || '',
          acknowledgedAt: t.acknowledgedAt || '',
          status: statusLabel
        };
      });

      applyFilters();
    } catch (err) {
      renderTable([], err.message || 'Connection failed');
    }
  }

  $('oaShiftSearch')?.addEventListener('input', applyFilters);
  $('oaShiftBranchFilter')?.addEventListener('change', applyFilters);
  $('oaShiftStatusFilter')?.addEventListener('change', applyFilters);
  $('oaShiftReportDone')?.addEventListener('click', closeReportModal);
  $('oaShiftReportModal')?.addEventListener('click', e => {
    if (e.target === $('oaShiftReportModal')) closeReportModal();
  });
  document.addEventListener('keydown', e => {
    const modal = $('oaShiftReportModal');
    if (e.key === 'Escape' && modal && modal.classList.contains('open')) {
      closeReportModal();
    }
  });

  window.refreshOwnerStaffShifts = loadOwnerStaffShifts;
  loadOwnerStaffShifts();
})();
