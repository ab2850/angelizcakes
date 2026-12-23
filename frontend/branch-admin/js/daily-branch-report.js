(() => {
  'use strict';

  const WASTE_REASONS = [
    { v: 'expired',        t: 'Expired (past sell-by date)' },
    { v: 'spoiled',        t: 'Spoiled / Damaged' },
    { v: 'broken',         t: 'Dropped / Broken' },
    { v: 'quality',        t: 'Quality defect' },
    { v: 'return',         t: 'Customer return' },
    { v: 'overproduction', t: 'Overproduction' },
    { v: 'storage',        t: 'Storage / temperature issue' },
    { v: 'theft',          t: 'Theft / Loss' },
    { v: 'other',          t: 'Other (specify in notes)' }
  ];

  let productSeq = 0;
  let wasteSeq = 0;
  let loadedDateKey = '';
  let lastSummarySignature = '';
  let hasManualWasteEdits = false;
  let summaryRefreshInFlight = false;
  let latestAutoSummary = { posTransactions: 0, posSales: 0, deliveries: [], others: [] };

  const branchName = () => window.branchAdminApi?.state?.branchName || 'Assigned Branch';
  const managerName = () =>
    window.branchAdminApi?.state?.profile?.name ||
    document.querySelector('.ac-name')?.textContent.trim() ||
    'Branch Manager';

  function localDate(date = new Date()) {
    return [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0')
    ].join('-');
  }

  const esc = (s) => String(s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  const num = (v) => {
    const n = parseFloat(v);
    return Number.isNaN(n) ? 0 : n;
  };

  const round2 = (n) => Math.round(n * 100) / 100;

  function showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = 'toast toast-' + type;
    toast.textContent = message;
    container.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('show'));
    setTimeout(() => {
      toast.classList.remove('show');
      setTimeout(() => toast.remove(), 320);
    }, 3200);
  }

  function getWasteByProductRow() {
    const map = {};
    document.querySelectorAll('#wasteBody tr').forEach(wr => {
      const pid = wr.querySelector('.w-product')?.value;
      const qty = num(wr.querySelector('.w-qty')?.value);
      if (pid) map[pid] = (map[pid] || 0) + qty;
    });
    return map;
  }

  function addProductRow(data = {}) {
    const body = document.getElementById('movementBody');
    if (!body) return null;
    const id = 'p' + (++productSeq);
    const tr = document.createElement('tr');
    tr.dataset.id = id;
    if (data.productId != null && data.productId !== '') {
      tr.dataset.productId = String(data.productId);
    }
    const unit = data.unit || 'pcs';

    tr.innerHTML = `
      <td>
        <input type="text" class="cell-input p-name locked" readonly value="${esc(data.name || '')}">
      </td>
      <td>
        <input type="text" class="cell-input p-unit locked" readonly value="${esc(unit)}">
      </td>
      <td><input type="number" class="cell-input num p-onhand" min="0" step="any" value="${data.onhand ?? 0}" placeholder="0"></td>
      <td><input type="number" class="cell-input num p-delivered" readonly value="${data.delivered ?? 0}"></td>
      <td><input type="number" class="cell-input num p-sold" min="0" step="any" value="${data.sold ?? 0}" placeholder="0"></td>
      <td><input type="number" class="cell-input num p-closing" readonly value="0"></td>
    `;
    body.appendChild(tr);
    return tr;
  }

  function addWasteRow(data = {}) {
    const body = document.getElementById('wasteBody');
    if (!body) return null;
    const id = 'w' + (++wasteSeq);
    const tr = document.createElement('tr');
    tr.dataset.id = id;
    if (data.source) tr.dataset.source = String(data.source);

    tr.innerHTML = `
      <td><select class="cell-input w-product"></select></td>
      <td><input type="number" class="cell-input num w-qty" min="0" step="any" value="${data.qty ?? 0}"></td>
      <td>
        <select class="cell-input w-reason">
          <option value="">Select reason…</option>
          ${WASTE_REASONS.map(r => `<option value="${r.v}"${data.reason === r.v ? ' selected' : ''}>${r.t}</option>`).join('')}
        </select>
      </td>
      <td><button type="button" class="row-del" title="Remove entry">×</button></td>
    `;
    body.appendChild(tr);
    return tr;
  }

  function refreshWasteOptions() {
    const products = [...document.querySelectorAll('#movementBody tr')]
      .map(tr => {
        const nameEl = tr.querySelector('.p-name');
        if (!nameEl) return null;
        return { id: tr.dataset.id, name: nameEl.value.trim() };
      })
      .filter(p => p && p.name !== '');

    document.querySelectorAll('#wasteBody tr').forEach(wr => {
      const sel = wr.querySelector('.w-product');
      if (!sel) return;
      const prev = sel.value;
      sel.innerHTML =
        '<option value="">Select product…</option>' +
        products.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
      sel.value = products.some(p => p.id === prev) ? prev : '';
    });
  }

  function renderOthersEntries(entries, emptyMessage = 'No delivery shortages were reported for this date.') {
    const body = document.getElementById('othersBody');
    if (!body) return;
    body.replaceChildren();

    const validEntries = Array.isArray(entries)
      ? entries.filter(entry => entry && typeof entry === 'object')
      : [];
    if (!validEntries.length) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 3;
      cell.className = 'table-empty';
      cell.textContent = emptyMessage;
      row.appendChild(cell);
      body.appendChild(row);
      return;
    }

    validEntries.forEach(entry => {
      const row = document.createElement('tr');
      [entry.product || 'Product', round2(num(entry.quantity)), entry.reasonLabel || entry.reason || 'Missing']
        .forEach(value => {
          const cell = document.createElement('td');
          cell.textContent = String(value);
          row.appendChild(cell);
        });
      body.appendChild(row);
    });
  }

  function recalcAll() {
    const prodRows = [...document.querySelectorAll('#movementBody tr')];
    const wasteByProduct = getWasteByProductRow();

    let totalWasteQty = 0;
    let expiredQty = 0;

    document.querySelectorAll('#wasteBody tr').forEach(wr => {
      const pid = wr.querySelector('.w-product')?.value;
      const qty = num(wr.querySelector('.w-qty')?.value);
      const reason = wr.querySelector('.w-reason')?.value;
      if (pid) {
        totalWasteQty += qty;
        if (reason === 'expired') expiredQty += qty;
      }
    });

    let totalDelivered = 0;
    let totalSold = 0;
    let trackedProducts = 0;

    prodRows.forEach(tr => {
      const nameEl = tr.querySelector('.p-name');
      if (!nameEl) return;

      const name = nameEl.value.trim();
      const onhand = num(tr.querySelector('.p-onhand')?.value);
      const delivered = num(tr.querySelector('.p-delivered')?.value);
      const sold = num(tr.querySelector('.p-sold')?.value);
      const closing = onhand;

      const closingInput = tr.querySelector('.p-closing');
      if (closingInput) {
        closingInput.value = closing;
        closingInput.classList.toggle('neg', closing < 0);
      }

      if (name) {
        trackedProducts++;
        totalDelivered += delivered;
        totalSold += sold;
      }
    });

    const elProducts = document.getElementById('sumProducts');
    const elDelivered = document.getElementById('sumDelivered');
    const elSold = document.getElementById('sumSold');
    const elWaste = document.getElementById('sumWaste');
    const elOthers = document.getElementById('sumOthers');
    const elChip = document.getElementById('wasteTotalChip');
    const elOthersChip = document.getElementById('othersTotalChip');
    if (elProducts) elProducts.textContent = String(trackedProducts);
    if (elDelivered) elDelivered.textContent = String(round2(totalDelivered));
    if (elSold) elSold.textContent = String(round2(totalSold));
    if (elWaste) elWaste.textContent = String(round2(totalWasteQty));
    if (elOthers) {
      const totalOthers = (latestAutoSummary.others || [])
        .reduce((sum, entry) => sum + num(entry.quantity), 0);
      elOthers.textContent = String(round2(totalOthers));
      if (elOthersChip) elOthersChip.textContent = `Missing: ${round2(totalOthers)}`;
    }
    if (elChip) elChip.textContent = `Waste: ${round2(totalWasteQty)} · Expired: ${round2(expiredQty)}`;
  }

  function syncSessionFields() {
    const elBranch = document.getElementById('branchName');
    const elManager = document.getElementById('branchManager');
    if (elBranch) elBranch.value = branchName();
    if (elManager) elManager.value = managerName();
  }

  async function loadDeliveriesForDate(dateValue, forceReload = false, options = {}) {
    const body = document.getElementById('movementBody');
    if (!body) return;
    const silent = Boolean(options?.silent);
    if (silent && summaryRefreshInFlight) return;
    if (silent && document.getElementById('successOverlay')?.classList.contains('show')) return;
    syncSessionFields();

    const targetDate = dateValue || localDate();
    if (!forceReload && !silent && loadedDateKey === targetDate && body.querySelector('.p-name')) {
      return;
    }

    summaryRefreshInFlight = true;
    let deliveries = [];
    let activeInventory = [];
    let autoProducts = [];
    let autoWaste = [];
    let autoOthers = [];
    let autoNotes = '';
    let posTransactions = 0;
    let posSales = 0;
    try {
    if (window.branchAdminApi?.getBranchReportSummary) {
      try {
        const rawSummary = await window.branchAdminApi.getBranchReportSummary(targetDate, { noCache: true });
        const summary = rawSummary?.summary || rawSummary || {};
        posTransactions = Number(rawSummary?.posTransactions ?? summary.posTransactions ?? summary.totalTransactions ?? 0);
        posSales = Number(rawSummary?.posSales ?? summary.posSales ?? summary.totalSales ?? 0);
        deliveries = Array.isArray(rawSummary?.deliveries)
          ? rawSummary.deliveries
          : (Array.isArray(summary.deliveries) ? summary.deliveries : []);
        activeInventory = Array.isArray(rawSummary?.activeInventory)
          ? rawSummary.activeInventory
          : (Array.isArray(summary.activeInventory) ? summary.activeInventory : []);
        autoProducts = Array.isArray(rawSummary?.autoProducts)
          ? rawSummary.autoProducts
          : (Array.isArray(summary.autoProducts) ? summary.autoProducts : []);
        autoWaste = Array.isArray(rawSummary?.autoWaste)
          ? rawSummary.autoWaste
          : (Array.isArray(summary.autoWaste) ? summary.autoWaste : []);
        autoOthers = Array.isArray(rawSummary?.autoOthers)
          ? rawSummary.autoOthers
          : (Array.isArray(summary.autoOthers) ? summary.autoOthers : []);
        autoNotes = String(rawSummary?.autoNotes ?? summary.autoNotes ?? '').trim();
      } catch (err) {
        if (silent) return;
        body.innerHTML = `
          <tr>
            <td colspan="6" style="text-align:center;padding:24px 16px;color:#a8455f;font-size:14px;">
              Could not load deliveries for ${esc(targetDate)}: ${esc(err.message || 'Connection failed')}
            </td>
          </tr>`;
        renderOthersEntries([], `Could not load delivery shortages: ${err.message || 'Connection failed'}`);
        refreshWasteOptions();
        recalcAll();
        return;
      }
    }

    const nextSignature = JSON.stringify({
      targetDate,
      posTransactions,
      posSales,
      autoProducts,
      autoWaste,
      autoOthers,
      autoNotes,
      deliveriesCount: deliveries.length,
      activeCount: activeInventory.length
    });
    if (silent && !forceReload && loadedDateKey === targetDate && nextSignature === lastSummarySignature) {
      return;
    }
    const isSameDateMerge = silent && loadedDateKey === targetDate && Boolean(body.querySelector('.p-name'));
    lastSummarySignature = nextSignature;
    latestAutoSummary = { posTransactions, posSales, deliveries, others: autoOthers };
    renderOthersEntries(autoOthers);
    loadedDateKey = targetDate;

    const posTxnEl = document.getElementById('autoPosTxnCount');
    const posSalesEl = document.getElementById('autoPosSalesTotal');
    if (posTxnEl) posTxnEl.textContent = String(posTransactions);
    if (posSalesEl) {
      posSalesEl.textContent = `₱${Number(posSales || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }

    let list = [];
    if (autoProducts.length) {
      list = autoProducts.map(p => ({
        productId: p.productId ?? null,
        name: String(p.productName || p.name || '').trim(),
        unit: String(p.unit || 'pcs').trim() || 'pcs',
        onhand: num(p.onHandOpening ?? p.onhand ?? 0),
        delivered: num(p.delivered ?? 0),
        sold: num(p.sold ?? 0)
      })).filter(p => p.name);
    } else {
      const aggregated = new Map();
      deliveries.forEach(item => {
        const name = String(item.productName || item.name || item.reference || '').trim();
        if (!name) return;
        const key = name.toLowerCase();
        const qty = num(item.quantity ?? item.qty ?? item.delivered ?? 0);
        const unit = String(item.unit || 'pcs').trim() || 'pcs';
        const cur = aggregated.get(key) || { name, unit, onhand: 0, delivered: 0, sold: 0 };
        cur.delivered = round2(cur.delivered + qty);
        aggregated.set(key, cur);
      });

      const stockByKey = new Map();
      activeInventory.forEach(item => {
        const name = String(item.productName || item.name || '').trim();
        if (!name) return;
        const key = name.toLowerCase();
        const qty = num(item.quantity ?? item.qty ?? 0);
        const unit = String(item.unit || 'pcs').trim() || 'pcs';
        const cur = stockByKey.get(key) || { name, unit, onhand: 0 };
        cur.onhand = round2(cur.onhand + qty);
        stockByKey.set(key, cur);
      });
      stockByKey.forEach((stockItem, key) => {
        if (!aggregated.has(key)) {
          aggregated.set(key, {
            name: stockItem.name,
            unit: stockItem.unit,
            onhand: stockItem.onhand,
            delivered: 0,
            sold: 0
          });
        }
      });
      list = [...aggregated.values()];
    }

    if (isSameDateMerge && list.length) {
      const existingRows = [...body.querySelectorAll('tr')];
      const rowByKey = new Map();
      existingRows.forEach(tr => {
        const n = tr.querySelector('.p-name')?.value?.trim().toLowerCase();
        if (n) rowByKey.set(n, tr);
      });
      const incomingKeys = new Set();
      list.forEach(p => {
        const key = p.name.toLowerCase();
        incomingKeys.add(key);
        const existing = rowByKey.get(key);
        if (existing) {
          if (p.productId != null && p.productId !== '') {
            existing.dataset.productId = String(p.productId);
          }
          const unitEl = existing.querySelector('.p-unit');
          const onhandEl = existing.querySelector('.p-onhand');
          const delEl = existing.querySelector('.p-delivered');
          const soldEl = existing.querySelector('.p-sold');
          if (unitEl) unitEl.value = p.unit;
          if (delEl) delEl.value = p.delivered ?? 0;
          if (onhandEl && onhandEl.dataset.userEdited !== '1') onhandEl.value = p.onhand ?? 0;
          if (soldEl && soldEl.dataset.userEdited !== '1') soldEl.value = p.sold ?? 0;
        } else {
          addProductRow({
            productId: p.productId ?? null,
            name: p.name,
            unit: p.unit,
            onhand: p.onhand ?? 0,
            delivered: p.delivered ?? 0,
            sold: p.sold ?? 0
          });
        }
      });
      existingRows.forEach(tr => {
        const n = tr.querySelector('.p-name')?.value?.trim().toLowerCase();
        const edited = tr.querySelector('[data-user-edited="1"]');
        if (n && !incomingKeys.has(n) && !edited) {
          tr.remove();
        }
      });
    } else {
      body.innerHTML = '';

      if (!list.length) {
        body.innerHTML = `
          <tr>
            <td colspan="6" style="text-align:center;padding:26px 16px;color:var(--muted);font-size:14px;line-height:1.6;">
              No deliveries or active inventory products found for this branch on ${esc(targetDate)}.<br>
              Products will appear here automatically once a delivery or stock lot is recorded in Branch Inventory.
            </td>
          </tr>`;
      } else {
        list.forEach(p => addProductRow({
          productId: p.productId ?? null,
          name: p.name,
          unit: p.unit,
          onhand: p.onhand ?? 0,
          delivered: p.delivered ?? 0,
          sold: p.sold ?? 0
        }));
      }
    }

    const wasteBodyEl = document.getElementById('wasteBody');
    if (wasteBodyEl && (!isSameDateMerge || !hasManualWasteEdits)) {
      wasteBodyEl.innerHTML = '';
      if (autoWaste.length) {
        const prodRowList = [...document.querySelectorAll('#movementBody tr')];
        autoWaste.forEach(w => {
          const wRow = addWasteRow({
            qty: num(w.quantity),
            reason: w.reason || 'spoiled',
            source: w.source || ''
          });
          refreshWasteOptions();
          const matchProdRow = prodRowList.find(r => {
            if (w.productId != null && r.dataset.productId && String(r.dataset.productId) === String(w.productId)) {
              return true;
            }
            return String(r.querySelector('.p-name')?.value || '').trim().toLowerCase() === String(w.product || '').trim().toLowerCase();
          });
          if (wRow && matchProdRow) {
            const sel = wRow.querySelector('.w-product');
            if (sel) sel.value = matchProdRow.dataset.id;
          }
        });
      } else {
        addWasteRow();
      }
    }
    const notesEl = document.getElementById('notes');
    if (notesEl && (!notesEl.value.trim() || notesEl.dataset.autofilled === '1')) {
      if (autoNotes) {
        notesEl.value = autoNotes;
        notesEl.dataset.autofilled = '1';
      } else if (notesEl.dataset.autofilled === '1') {
        notesEl.value = '';
        delete notesEl.dataset.autofilled;
      }
    }
    refreshWasteOptions();
    recalcAll();
    } finally {
      summaryRefreshInFlight = false;
    }
  }

  function resetForm() {
    const wasteBody = document.getElementById('wasteBody');
    if (wasteBody) wasteBody.innerHTML = '';
    const notesEl = document.getElementById('notes');
    if (notesEl) {
      notesEl.value = '';
      delete notesEl.dataset.autofilled;
    }
    const confirmEl = document.getElementById('confirmCheck');
    if (confirmEl) confirmEl.checked = false;
    const dateEl = document.getElementById('closingDate');
    const today = localDate();
    if (dateEl) dateEl.value = today;

    loadedDateKey = '';
    lastSummarySignature = '';
    hasManualWasteEdits = false;
    addWasteRow();
    loadDeliveriesForDate(today, true);
  }

  async function handleSubmit(e) {
    e.preventDefault();

    const closingDate = document.getElementById('closingDate')?.value;
    if (!closingDate) {
      showToast('Please select the report date.', 'error');
      return;
    }

    const wasteByRowId = getWasteByProductRow();
    const prodRows = [...document.querySelectorAll('#movementBody tr')];
    const products = [];
    const seenNames = new Set();
    let hasRowError = false;

    prodRows.forEach(tr => {
      const nameEl = tr.querySelector('.p-name');
      if (!nameEl) return;

      const name = nameEl.value.trim();
      const onhand = num(tr.querySelector('.p-onhand')?.value);
      const delivered = num(tr.querySelector('.p-delivered')?.value);
      const sold = num(tr.querySelector('.p-sold')?.value);
      const waste = wasteByRowId[tr.dataset.id] || 0;

      const hasData = name || onhand || delivered || sold;
      if (!hasData) return;

      if (!name) {
        hasRowError = true;
        nameEl.style.borderColor = 'var(--red-500)';
        return;
      }
      nameEl.style.borderColor = '';

      if (seenNames.has(name.toLowerCase())) {
        showToast('Duplicate product: "' + name + '". Please combine it into one row.', 'error');
        hasRowError = true;
        return;
      }
      seenNames.add(name.toLowerCase());

      const closing = onhand;
      products.push({
        name,
        unit: tr.querySelector('.p-unit')?.value || 'pcs',
        onHandOpening: onhand,
        delivered,
        sold,
        waste,
        closingOnHand: closing
      });
    });

    if (hasRowError) {
      showToast('Please enter a product name for every row that has quantities.', 'error');
      return;
    }

    if (products.length === 0) {
      showToast('No products loaded from the delivery log for this branch and date yet.', 'error');
      return;
    }

    const negative = products.filter(p => p.closingOnHand < 0);
    if (negative.length > 0) {
      showToast(
        'Closing on-hand is negative for: ' + negative.map(p => p.name).join(', ') +
        '. Please re-check the delivered / sold / waste quantities.',
        'error'
      );
      return;
    }

    const wasteEntries = [];
    let wasteError = false;

    [...document.querySelectorAll('#wasteBody tr')].forEach(wr => {
      const pid = wr.querySelector('.w-product')?.value;
      const qty = num(wr.querySelector('.w-qty')?.value);
      const reason = wr.querySelector('.w-reason')?.value;

      if (!pid && !qty && !reason) return;
      if (!pid || qty <= 0 || !reason) {
        wasteError = true;
        return;
      }

      const row = prodRows.find(r => r.dataset.id === pid);
      const prodName = row?.querySelector('.p-name')
        ? row.querySelector('.p-name').value.trim()
        : '(unknown)';
      const rawDbProductId = row?.dataset.productId ? Number(row.dataset.productId) : null;

      wasteEntries.push({
        ...(Number.isInteger(rawDbProductId) && rawDbProductId > 0 ? { productId: rawDbProductId } : {}),
        product: prodName,
        quantity: qty,
        reason,
        reasonLabel: (WASTE_REASONS.find(r => r.v === reason) || {}).t || reason,
        isExpired: reason === 'expired',
        ...(wr.dataset.source ? { source: wr.dataset.source } : {})
      });
    });

    if (wasteError) {
      showToast('Each waste entry needs a product, a quantity greater than 0, and a reason.', 'error');
      return;
    }

    if (!document.getElementById('confirmCheck')?.checked) {
      showToast('Please tick the confirmation box before submitting.', 'error');
      return;
    }

    const totals = {
      productsTracked: products.length,
      totalOnHand: round2(products.reduce((s, p) => s + p.onHandOpening, 0)),
      totalDelivered: round2(products.reduce((s, p) => s + p.delivered, 0)),
      totalSold: round2(products.reduce((s, p) => s + p.sold, 0)),
      totalWaste: round2(wasteEntries.reduce((s, w) => s + w.quantity, 0)),
      totalExpired: round2(wasteEntries.filter(w => w.isExpired).reduce((s, w) => s + w.quantity, 0)),
      totalOthers: round2((latestAutoSummary.others || []).reduce((s, entry) => s + num(entry.quantity), 0)),
      totalClosing: round2(products.reduce((s, p) => s + p.closingOnHand, 0))
    };

    const reportData = {
      reportType: 'inventory',
      branchName: document.getElementById('branchName')?.value || branchName(),
      branchManager: document.getElementById('branchManager')?.value || managerName(),
      reportDate: closingDate,
      products,
      waste: wasteEntries,
      others: latestAutoSummary.others || [],
      totals,
      confirmed: true,
      sales: {
        totalSales: latestAutoSummary.posSales || 0,
        posTransactions: latestAutoSummary.posTransactions || 0,
        posSales: latestAutoSummary.posSales || 0
      },
      deliveryLog: latestAutoSummary.deliveries || [],
      notes: (document.getElementById('notes')?.value || '').trim(),
      submittedAt: new Date().toISOString()
    };

    const submitBtn = document.getElementById('submitBtn');
    if (submitBtn) submitBtn.disabled = true;

    try {
      if (!window.branchAdminApi?.submitDailyReport) {
        throw new Error('Branch Admin API is unavailable.');
      }
      const res = await window.branchAdminApi.submitDailyReport({
        reportDate: closingDate,
        reportData
      });

      const savedItem = res?.item && typeof res.item === 'object' ? res.item : null;
      const savedRd = savedItem?.reportData && typeof savedItem.reportData === 'object'
        ? savedItem.reportData
        : reportData;
      const savedProducts = Array.isArray(savedRd.products) ? savedRd.products : products;
      const savedWaste = Array.isArray(savedRd.waste) ? savedRd.waste : wasteEntries;
      const savedOthers = Array.isArray(savedRd.others) ? savedRd.others : (reportData.others || []);
      const savedTotals = savedRd.totals && typeof savedRd.totals === 'object'
        ? { ...totals, ...savedRd.totals }
        : totals;
      const savedDateIso = String(savedItem?.reportDate || savedRd.reportDate || closingDate).slice(0, 10);
      const dateDigits = savedDateIso.replace(/-/g, '');
      const savedReportCode = savedRd.reportCode || (savedItem?.id != null
        ? (dateDigits.length === 8
            ? `INV-${dateDigits.slice(0, 4)}-${dateDigits.slice(4)}-${String(savedItem.id).padStart(2, '0')}`
            : `INV-${String(savedItem.id).padStart(4, '0')}`)
        : '');

      const displayDate = new Date(savedDateIso + 'T00:00:00').toLocaleDateString('en-US', {
        month: 'long', day: 'numeric', year: 'numeric'
      });
      const successDateEl = document.getElementById('successDate');
      const successMetaEl = document.getElementById('successMeta');
      const successStatsEl = document.getElementById('successStats');
      const successDetailsEl = document.getElementById('successDetails');
      const successOverlay = document.getElementById('successOverlay');
      if (successDateEl) successDateEl.textContent = displayDate;
      if (successMetaEl) {
        const bName = savedRd.branchName || reportData.branchName;
        const mName = savedRd.branchManager || reportData.branchManager;
        successMetaEl.innerHTML = [
          savedReportCode ? `<span class="success-meta-chip">${esc(savedReportCode)}</span>` : '',
          bName ? `<span class="success-meta-chip">${esc(bName)}</span>` : '',
          mName ? `<span class="success-meta-chip">Prepared by ${esc(mName)}</span>` : ''
        ].filter(Boolean).join('');
      }
      if (successStatsEl) {
        successStatsEl.innerHTML = `
          <div class="mini-stat"><span class="ms-label">Products</span><span class="ms-val">${round2(num(savedTotals.productsTracked))}</span></div>
          <div class="mini-stat"><span class="ms-label">On Hand</span><span class="ms-val">${round2(num(savedTotals.totalOnHand))}</span></div>
          <div class="mini-stat mint"><span class="ms-label">Delivered</span><span class="ms-val">${round2(num(savedTotals.totalDelivered))}</span></div>
          <div class="mini-stat pink"><span class="ms-label">Sold</span><span class="ms-val">${round2(num(savedTotals.totalSold))}</span></div>
          <div class="mini-stat amber"><span class="ms-label">Waste</span><span class="ms-val">${round2(num(savedTotals.totalWaste))}</span></div>
          <div class="mini-stat amber"><span class="ms-label">Expired</span><span class="ms-val">${round2(num(savedTotals.totalExpired))}</span></div>
          <div class="mini-stat"><span class="ms-label">Others</span><span class="ms-val">${round2(num(savedTotals.totalOthers))}</span></div>
          <div class="mini-stat mint"><span class="ms-label">Closing</span><span class="ms-val">${round2(num(savedTotals.totalClosing))}</span></div>
        `;
      }
      if (successDetailsEl) {
        const prodRowsHtml = savedProducts.map(p => `
          <tr>
            <td>${esc(p.name)} <span style="color:#8a7780;font-size:11px;">(${esc(p.unit || 'pcs')})</span></td>
            <td class="num">${round2(num(p.onHandOpening))}</td>
            <td class="num">${round2(num(p.delivered))}</td>
            <td class="num">${round2(num(p.sold))}</td>
            <td class="num">${round2(num(p.waste))}</td>
            <td class="num">${round2(num(p.closingOnHand))}</td>
          </tr>
        `).join('');
        const wasteBlock = savedWaste.length ? `
          <div class="success-detail-box amber">
            <div class="success-detail-head">Waste &amp; Expired (${savedWaste.length})</div>
            <div class="success-detail-scroll">
              <table class="success-mini-table">
                <thead><tr><th>Product</th><th class="num">Qty</th><th>Reason</th></tr></thead>
                <tbody>
                  ${savedWaste.map(w => `<tr><td>${esc(w.product || '—')}</td><td class="num">${round2(num(w.quantity))}</td><td>${esc(w.reasonLabel || w.reason || '—')}</td></tr>`).join('')}
                </tbody>
              </table>
            </div>
          </div>
        ` : '';
        const othersBlock = savedOthers.length ? `
          <div class="success-detail-box">
            <div class="success-detail-head">Others — Delivery Shortages (${savedOthers.length})</div>
            <div class="success-detail-scroll">
              <table class="success-mini-table">
                <thead><tr><th>Product</th><th class="num">Qty</th><th>Reason</th></tr></thead>
                <tbody>
                  ${savedOthers.map(o => `<tr><td>${esc(o.product || '—')}</td><td class="num">${round2(num(o.quantity))}</td><td>${esc(o.reasonLabel || o.reason || 'Missing')}</td></tr>`).join('')}
                </tbody>
              </table>
            </div>
          </div>
        ` : '';
        const savedNotes = String(savedRd.notes ?? reportData.notes ?? '').trim();
        const notesBlock = savedNotes ? `
          <div class="success-detail-box mint">
            <div class="success-detail-head">Notes &amp; Follow-ups</div>
            <div class="success-notes-text">${esc(savedNotes)}</div>
          </div>
        ` : '';
        successDetailsEl.innerHTML = `
          <div class="success-detail-box">
            <div class="success-detail-head">Submitted Product Movement</div>
            <div class="success-detail-scroll">
              <table class="success-mini-table">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th class="num">On Hand</th>
                    <th class="num">Delivered</th>
                    <th class="num">Sold</th>
                    <th class="num">Waste</th>
                    <th class="num">Closing</th>
                  </tr>
                </thead>
                <tbody>${prodRowsHtml}</tbody>
              </table>
            </div>
          </div>
          ${wasteBlock}
          ${othersBlock}
          ${notesBlock}
        `;
      }
      if (successOverlay) successOverlay.classList.add('show');
      if (typeof window.refreshSalesFinancialReports === 'function') {
        window.refreshSalesFinancialReports();
      }
      if (typeof window.refreshBranchInventory === 'function') {
        window.refreshBranchInventory();
      }
      if (typeof window.refreshPosTerminal === 'function') {
        window.refreshPosTerminal();
      }
    } catch (err) {
      console.error('Could not submit the daily branch inventory report.', err);
      showToast(err.message || 'Report could not be saved. Please try again.', 'error');
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  }

  function initDailyReportPage() {
    const form = document.getElementById('dailyReportForm');
    if (!form || form.dataset.bound === '1') return;
    form.dataset.bound = '1';

    syncSessionFields();
    const dateInput = document.getElementById('closingDate');
    const today = localDate();
    if (dateInput && !dateInput.value) dateInput.value = today;

    addWasteRow();
    loadDeliveriesForDate(dateInput ? dateInput.value : today, true);

    dateInput?.addEventListener('change', () => {
      loadedDateKey = '';
      lastSummarySignature = '';
      hasManualWasteEdits = false;
      loadDeliveriesForDate(dateInput.value, true);
    });

    document.getElementById('addWasteBtn')?.addEventListener('click', () => {
      hasManualWasteEdits = true;
      addWasteRow();
      refreshWasteOptions();
      recalcAll();
      const rows = document.querySelectorAll('#wasteBody tr');
      const last = rows[rows.length - 1];
      last?.querySelector('.w-product')?.focus();
    });

    const notesField = document.getElementById('notes');
    notesField?.addEventListener('input', () => {
      delete notesField.dataset.autofilled;
    });

    document.getElementById('movementBody')?.addEventListener('input', (e) => {
      const target = e.target;
      if (target && (target.classList?.contains('p-onhand') || target.classList?.contains('p-sold'))) {
        target.dataset.userEdited = '1';
      }
      recalcAll();
    });

    const wasteBody = document.getElementById('wasteBody');
    wasteBody?.addEventListener('input', () => {
      hasManualWasteEdits = true;
      recalcAll();
    });
    wasteBody?.addEventListener('change', () => {
      hasManualWasteEdits = true;
      recalcAll();
    });
    wasteBody?.addEventListener('click', (e) => {
      const btn = e.target.closest('.row-del');
      if (!btn) return;
      hasManualWasteEdits = true;
      btn.closest('tr')?.remove();
      if (!document.querySelectorAll('#wasteBody tr').length) {
        addWasteRow();
        refreshWasteOptions();
      }
      recalcAll();
    });

    document.getElementById('cancelBtn')?.addEventListener('click', () => {
      if (window.confirm('Discard this report? All entered inventory data will be lost.')) {
        resetForm();
        showToast('Report discarded.', 'info');
      }
    });

    form.addEventListener('submit', handleSubmit);

    document.getElementById('successDoneBtn')?.addEventListener('click', () => {
      document.getElementById('successOverlay')?.classList.remove('show');
      resetForm();
      if (typeof window.branchAdminNavigate === 'function') {
        window.branchAdminNavigate('sales-financial-reports');
      }
    });
  }

  initDailyReportPage();

  if (window.__angelizDailyReportVisibilityHandler) {
    document.removeEventListener('visibilitychange', window.__angelizDailyReportVisibilityHandler);
    window.removeEventListener('focus', window.__angelizDailyReportVisibilityHandler);
  }
  const handleVisibilityRefresh = () => {
    if (document.hidden) return;
    if (!document.getElementById('dailyReportForm')) return;
    if (document.getElementById('successOverlay')?.classList.contains('show')) return;
    const dateVal = document.getElementById('closingDate')?.value || localDate();
    loadDeliveriesForDate(dateVal, false, { silent: true });
  };
  window.__angelizDailyReportVisibilityHandler = handleVisibilityRefresh;
  document.addEventListener('visibilitychange', handleVisibilityRefresh);
  window.addEventListener('focus', handleVisibilityRefresh);

  window.refreshDailyBranchReport = function (opts = {}) {
    if (!document.getElementById('dailyReportForm')) return;
    syncSessionFields();
    const dateVal = document.getElementById('closingDate')?.value || localDate();
    const isSilent = Boolean(opts?.silent) || loadedDateKey === dateVal;
    const force = Boolean(opts?.force) || loadedDateKey !== dateVal;
    return loadDeliveriesForDate(dateVal, force, { silent: isSilent });
  };
})();
