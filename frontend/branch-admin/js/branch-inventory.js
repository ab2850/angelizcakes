(function(){
  'use strict';

  const $  = (s, r=document) => r.querySelector(s);
  const $$ = (s, r=document) => Array.from(r.querySelectorAll(s));

  const esc = v => String(v==null?'':v).replace(/[&<>"']/g, c => (
    {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]
  ));

  const DAY = 86400000;
  const DELIVERY_MISSING_REASONS = [
    { v: 'expired',        t: 'Expired (past sell-by date)' },
    { v: 'spoiled',        t: 'Spoiled / Damaged' },
    { v: 'broken',         t: 'Dropped / Broken' },
    { v: 'quality',        t: 'Quality defect' },
    { v: 'return',         t: 'Customer return' },
    { v: 'overproduction', t: 'Overproduction' },
    { v: 'storage',        t: 'Storage / temperature issue' },
    { v: 'theft',          t: 'Theft / Loss' },
    { v: 'missing',        t: 'Missing' },
    { v: 'other',          t: 'Other (specify in notes)' }
  ];

  function isoDate(offsetDays){
    const d = new Date();
    d.setHours(0,0,0,0);
    d.setDate(d.getDate() + offsetDays);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2,'0');
    const dd = String(d.getDate()).padStart(2,'0');
    return y + '-' + m + '-' + dd;
  }

  function daysUntil(iso){
    if(!iso) return null;
    const today = new Date(); today.setHours(0,0,0,0);
    const d = new Date(iso + 'T00:00:00');
    if(isNaN(d.getTime())) return null;
    return Math.round((d - today) / DAY);
  }

  function fmtDate(iso){
    if(!iso) return '—';
    const d = new Date(iso + 'T00:00:00');
    if(isNaN(d.getTime())) return iso;
    return d.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'});
  }

  function toast(msg, type){
    const wrap = $('#toasts');
    const el = document.createElement('div');
    el.className = 'toast' + (type === 'warn' ? ' warn' : '');
    el.innerHTML = '<span class="toast-dot"></span><span>' + esc(msg) + '</span>';
    wrap.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(8px)';
      setTimeout(() => el.remove(), 320);
    }, 3800);
  }

  function genBatch(){
    return 'B-' + Math.floor(1000 + Math.random() * 9000);
  }

  const inventoryStore = window.BranchInventoryStore;
  let catalog = inventoryStore.getCatalog();

  const requests = [];

  let deliveryItems = [];
  let deliverySeq = 1;
  let requestSeq = 1;

  function totalQty(p){
    return inventoryStore.getAvailableQty(p);
  }

  function nearestExpiry(p){
    const today = isoDate(0);
    const active = p.batches.filter(b => Number(b.qty) > 0 && b.expiry >= today);
    if(!active.length) return null;
    return active.map(b => b.expiry).sort()[0];
  }

  function nearestExpiredExpiry(p){
    const today = isoDate(0);
    const expired = p.batches.filter(b => Number(b.qty) > 0 && b.expiry < today);
    if(!expired.length) return null;
    return expired.map(b => b.expiry).sort()[0];
  }

  function stockStatus(p){
    const qty = totalQty(p);
    if(qty === 0) return 'Out of Stock';
    if(qty <= p.reorder) return 'Low Stock';
    return 'In Stock';
  }

  function isExpiringSoon(p){
    const e = nearestExpiry(p);
    if(!e) return false;
    const d = daysUntil(e);
    return d !== null && d >= 0 && d <= 1;
  }

  function suggestedQty(p){
    const onHand = totalQty(p);
    return Math.max(p.reorder * 2 - onHand, p.reorder);
  }

  function renderKpis(){
    const units = catalog.reduce((sum, p) => sum + totalQty(p), 0);

    const outCount = catalog.filter(p => totalQty(p) === 0).length;
    const lowCount = catalog.filter(p => {
      const q = totalQty(p);
      return q > 0 && q <= p.reorder;
    }).length;

    const expiring = catalog.filter(p => totalQty(p) > 0 && isExpiringSoon(p));
    const earliest = expiring
      .map(p => daysUntil(nearestExpiry(p)))
      .filter(d => d !== null)
      .sort((a,b) => a - b)[0];

    $('#kpiUnits').textContent = units;
    const unitsLabelEl = $('#kpiUnits')?.nextElementSibling;
    if (unitsLabelEl) unitsLabelEl.textContent = units === 1 ? 'unit' : 'units';
    $('#kpiUnitsFoot').textContent = 'Across ' + catalog.length + ' ' + (catalog.length === 1 ? 'product' : 'products');

    const restockTotal = outCount + lowCount;
    $('#kpiRestock').textContent = restockTotal;
    const restockLabelEl = $('#kpiRestock')?.nextElementSibling;
    if (restockLabelEl) restockLabelEl.textContent = restockTotal === 1 ? 'product' : 'products';
    $('#kpiRestockFoot').textContent = outCount + ' out of stock · ' + lowCount + ' low stock';

    $('#kpiExpiring').textContent = expiring.length;
    const expiringLabelEl = $('#kpiExpiring')?.nextElementSibling;
    if (expiringLabelEl) expiringLabelEl.textContent = expiring.length === 1 ? 'product' : 'products';
    $('#kpiExpiringFoot').textContent = expiring.length
      ? 'Earliest: ' + (earliest <= 0 ? 'expires today' : 'expires tomorrow (1 day left)')
      : 'Nothing expiring within 1 day';

    renderMissingKpi();
  }

  function renderMissingKpi() {
    const valEl = $('#kpiMissing');
    const footEl = $('#kpiMissingFoot');
    if (!valEl) return;
    let totalMissing = 0;
    let discrepancyCount = 0;
    (branchStockRequests || []).forEach(r => {
      if (r.isOwnRequest === false) return;
      if (String(r.status || '').toLowerCase() !== 'received') return;
      const approved = Number(r.approvedQty ?? r.qty ?? 0);
      const received = r.receivedQty != null ? Number(r.receivedQty) : approved;
      const missing = r.missingQty != null
        ? Number(r.missingQty)
        : (r.wasteQty != null ? Number(r.wasteQty) : Math.max(0, approved - received));
      if (missing > 0) {
        totalMissing += missing;
        discrepancyCount += 1;
      }
    });
    valEl.textContent = String(totalMissing);
    if (footEl) {
      footEl.textContent = totalMissing > 0
        ? `Across ${discrepancyCount} ${discrepancyCount === 1 ? 'delivery' : 'deliveries'} (approved − received)`
        : 'No delivery shortage recorded';
    }
  }

  function renderTable(){
    const term = $('#invSearch').value.toLowerCase().trim();
    const filter = $('#invFilter').value;

    const rows = catalog.filter(p => {
      const status = stockStatus(p);
      if(filter === 'Expiring'){ if(!isExpiringSoon(p)) return false; }
      else if(filter && status !== filter) return false;

      if(term){
        const hay = (p.name + ' ' + p.category).toLowerCase();
        if(hay.indexOf(term) === -1) return false;
      }
      return true;
    });

    const tbody = $('#productBody');

    if(!rows.length){
      tbody.innerHTML = '<tr><td colspan="6" class="table-empty">No products match this search or filter.</td></tr>';
      return;
    }

    tbody.innerHTML = rows.map(p => {
      const qty = totalQty(p);
      const status = stockStatus(p);
      const expiry = nearestExpiry(p) || nearestExpiredExpiry(p);
      const days = daysUntil(expiry);

      let badgeClass = 'badge-green';
      if(status === 'Low Stock') badgeClass = 'badge-amber';
      if(status === 'Out of Stock') badgeClass = 'badge-red';

      let expiryCell = '<span class="cell-sub">No batch yet</span>';
      if(expiry){
        const timeLeft = days === null
          ? ''
          : days < 0
            ? 'Expired'
            : days + (days === 1 ? ' day left' : ' days left');
        expiryCell = '<span class="num" style="font-size:12px;">' + fmtDate(expiry) + '</span>' +
          (timeLeft ? '<div class="cell-sub">' + timeLeft + '</div>' : '');
      }

      return '' +
        '<tr>' +
          '<td class="cell-name">' + esc(p.name) +
            '<div class="cell-sub">Last delivery: ' + fmtDate(p.lastDelivery) + '</div>' +
          '</td>' +
          '<td>' + esc(p.category) + '</td>' +
          '<td class="num">' + qty + ' <span class="unit">pcs</span></td>' +
          '<td>' + expiryCell + '</td>' +
          '<td><span class="badge ' + badgeClass + '">' + status + '</span></td>' +
          '<td><button type="button" class="btn-mini" data-request="' + esc(p.id) + '">Request</button></td>' +
        '</tr>';
    }).join('');
    window.angelizPaginateTable?.(tbody, { pageSize: 12 });
  }

  function renderAll(){
    renderKpis();
    renderTable();
  }

  let otherBranches = [];

  async function loadInventoryFromDb(){
    if (!window.branchAdminApi?.getPosProducts) {
      renderAll();
      return;
    }
    try {
      const [prodRes, lotRes, catRes] = await Promise.all([
        window.branchAdminApi.getPosProducts(),
        window.branchAdminApi.getInventoryLots ? window.branchAdminApi.getInventoryLots() : Promise.resolve({ items: [] }),
        window.branchAdminApi.getCatalog ? window.branchAdminApi.getCatalog().catch(() => ({ branches: [] })) : Promise.resolve({ branches: [] })
      ]);
      const currentBranchId = Number(window.branchAdminApi?.state?.branchId || 0);
      const rawBranches = Array.isArray(catRes?.branches) ? catRes.branches : [];
      otherBranches = rawBranches.filter(b => b && b.isActive !== false && Number(b.id) !== currentBranchId);
      const prods = (Array.isArray(prodRes.items) ? prodRes.items : [])
        .filter(item => item && item.showPOS === true && !item.allowCustomization && item.isActive !== false);
      const lots = Array.isArray(lotRes.items) ? lotRes.items : [];
      if (lots.length + 1 > deliverySeq) {
        deliverySeq = lots.length + 1;
      }
      const lotsByProd = new Map();
      lots.forEach(lot => {
        const pid = Number(lot.productId);
        if (!lotsByProd.has(pid)) lotsByProd.set(pid, []);
        const rawExp = lot.expiryDate || lot.expiresAt;
        lotsByProd.get(pid).push({
          batch: lot.batchCode || lot.lotNumber || `LOT-${lot.id}`,
          qty: Number(lot.quantity || 0),
          expiry: rawExp ? String(rawExp).slice(0, 10) : '',
          receivedAt: lot.receivedAt ? String(lot.receivedAt).slice(0, 10) : ''
        });
      });
      catalog = prods.map(item => {
        const pid = Number(item.id);
        const branchInv = Array.isArray(item.branchInventories) && item.branchInventories[0] ? item.branchInventories[0] : null;
        const dbLots = lotsByProd.get(pid) || [];
        const fallbackQty = Number(branchInv?.quantity ?? item.quantity ?? 0);
        const batches = dbLots.length
          ? dbLots
          : (fallbackQty > 0 ? [{ batch: 'STOCK', qty: fallbackQty, expiry: '' }] : []);
        const latestRec = dbLots.map(l => l.receivedAt).filter(Boolean).sort().pop() || '';
        return {
          id: String(item.sku || `P-${pid}`),
          dbId: pid,
          name: item.name || `Product #${pid}`,
          category: item.subCategory || item.category || 'Catalog',
          unitCost: Number(item.unitCost ?? item.basePrice ?? 0),
          reorder: Number(branchInv?.lowStockThreshold ?? item.lowStockThreshold ?? 5),
          lastDelivery: latestRec,
          batches
        };
      });
      if ($('#productBody')) renderAll();
    } catch (err) {
      const tbody = $('#productBody');
      if (tbody) {
        tbody.innerHTML = '<tr><td colspan="6" role="alert" style="color:#a61d24;text-align:center;padding:18px;">Error loading branch inventory: ' + esc(err.message || 'Connection failed') + '</td></tr>';
      }
      toast('Could not load branch inventory.', 'warn');
    }
  }

  window.refreshBranchInventory = () => Promise.all([loadInventoryFromDb(), loadBranchStockRequests()]);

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

  function optionHtml(p, includeStockCount){
    const stockCount = includeStockCount ? ' — ' + totalQty(p) + ' in stock' : '';
    return '<option value="' + esc(p.id) + '">' + esc(p.name) + stockCount + '</option>';
  }

  function fillDeliverySelect(){
    const delivered = catalog
      .filter(p => p.lastDelivery)
      .sort((a,b) => (a.lastDelivery < b.lastDelivery ? 1 : -1));
    const others = catalog.filter(p => !p.lastDelivery);

    let html = '<option value="">Select a product…</option>';

    if(delivered.length){
      html += '<optgroup label="Previously delivered">' +
              delivered.map(p => optionHtml(p, true)).join('') + '</optgroup>';
    }
    if(others.length){
      html += '<optgroup label="' + (delivered.length ? 'Other products from the owner' : 'All products from the owner') + '">' +
              others.map(p => optionHtml(p, true)).join('') + '</optgroup>';
    }

    $('#delProduct').innerHTML = html;
  }

  function fillRequestSelect(){
    const counts = {};
    requests.forEach(r => { counts[r.productId] = (counts[r.productId] || 0) + 1; });

    const frequent = catalog
      .filter(p => counts[p.id])
      .sort((a,b) => (counts[b.id] - counts[a.id]) || a.name.localeCompare(b.name));
    const others = catalog
      .filter(p => !counts[p.id])
      .sort((a,b) => a.name.localeCompare(b.name));

    let html = '<option value="">Select a product…</option>';

    if(frequent.length){
      html += '<optgroup label="Frequently requested">' +
              frequent.map(p => optionHtml(p, false)).join('') + '</optgroup>';
    }
    if(others.length){
      html += '<optgroup label="' + (frequent.length ? 'All other products' : 'All products') + '">' +
              others.map(p => optionHtml(p, false)).join('') + '</optgroup>';
    }

    $('#reqProduct').innerHTML = html;
  }

  function openDeliveryModal(){
    deliveryItems = [];

    $('#delRef').value = 'DLV-' + String(deliverySeq).padStart(4,'0');
    $('#delDate').value = isoDate(0);
    $('#delQty').value = '';
    $('#delExpiry').value = '';
    if ($('#delMissingReason')) $('#delMissingReason').value = '';
    if ($('#delMissingReasonWrap')) $('#delMissingReasonWrap').hidden = true;

    fillDeliverySelect();
    syncDeliveryQtyLimit();
    renderDeliveryItems();
    showOverlay('#deliveryModal');
  }

  function renderDeliveryItems(){
    const box = $('#deliveryItems');

    if(!deliveryItems.length){
      box.innerHTML = '<div class="empty-mini">No products added yet. Choose a product above, then tap Add.</div>';
      return;
    }

    box.innerHTML = deliveryItems.map((it, i) => (
      '<div class="delivery-item">' +
        '<div>' +
          '<div class="delivery-item-name">' + esc(it.name) + '</div>' +
          '<div class="delivery-item-meta">Qty ' + it.qty + (it.approvedQty ? (' of ' + it.approvedQty) : '') + ' · Expires ' + fmtDate(it.expiry) + '</div>' +
          (it.shortageQty > 0
            ? '<div class="delivery-item-missing">' + it.shortageQty + ' missing (' + esc(it.missingReasonLabel || it.missingReason || 'Unspecified') + ')</div>'
            : '') +
        '</div>' +
        '<button type="button" class="btn-remove" data-remove="' + i + '">Remove</button>' +
      '</div>'
    )).join('');
  }

  function getMaxApprovedStockForProduct(product) {
    if (!product) return 0;
    const approved = (branchStockRequests || []).filter(r => {
      if (r.isOwnRequest === false) return false;
      if (String(r.status || '').toLowerCase() !== 'approved') return false;
      if (activeReceivingStockReqId && String(r.id) === String(activeReceivingStockReqId)) return true;
      const pidMatch = r.productId != null && (String(r.productId) === String(product.dbId) || String(r.productId) === String(product.id));
      const nameMatch = String(r.productName || '').trim().toLowerCase() === String(product.name || '').trim().toLowerCase();
      return pidMatch || nameMatch;
    });
    if (activeReceivingStockReqId) {
      const exact = approved.find(r => String(r.id) === String(activeReceivingStockReqId));
      if (exact) {
        const pidMatch = exact.productId != null && (String(exact.productId) === String(product.dbId) || String(exact.productId) === String(product.id));
        const nameMatch = String(exact.productName || '').trim().toLowerCase() === String(product.name || '').trim().toLowerCase();
        return (pidMatch || nameMatch) ? Math.max(0, Number(exact.approvedQty ?? exact.qty ?? 0)) : 0;
      }
    }
    return approved.reduce((maxQ, r) => Math.max(maxQ, Number(r.approvedQty ?? r.qty ?? 0)), 0);
  }

  function syncDeliveryQtyLimit() {
    const qtyInput = $('#delQty');
    const productId = $('#delProduct')?.value;
    const missingWrap = $('#delMissingReasonWrap');
    const missingTitle = $('#delMissingReasonTitle');
    const missingSub = $('#delMissingReasonSub');
    const missingSel = $('#delMissingReason');
    if (!qtyInput) return;
    const product = catalog.find(p => p.id === productId);
    const maxQty = getMaxApprovedStockForProduct(product);
    if (maxQty > 0) {
      qtyInput.max = String(maxQty);
      qtyInput.placeholder = `Max ${maxQty}`;
    } else {
      qtyInput.removeAttribute('max');
      qtyInput.placeholder = 'Qty';
    }
    if (missingWrap) {
      const rawQty = String(qtyInput.value || '').trim();
      const enteredQty = rawQty ? Number(rawQty) : 0;
      const alreadyQueued = productId
        ? deliveryItems.filter(it => it.productId === productId).reduce((sum, it) => sum + Number(it.qty || 0), 0)
        : 0;
      const combinedQty = alreadyQueued + (Number.isFinite(enteredQty) ? enteredQty : 0);
      const hasShortage = Boolean(product && maxQty > 0 && Number.isInteger(enteredQty) && enteredQty >= 1 && combinedQty < maxQty);
      missingWrap.hidden = !hasShortage;
      if (hasShortage) {
        const shortage = maxQty - combinedQty;
        if (missingTitle) {
          missingTitle.textContent = `Shortage detected: ${shortage} of ${maxQty} approved unit${maxQty === 1 ? '' : 's'} not received (${shortage} missing)`;
        }
        if (missingSub) {
          missingSub.textContent = `Select the reason for the ${shortage} missing unit${shortage === 1 ? '' : 's'}. This will be tracked under Others in your Daily Branch Report.`;
        }
      } else if (missingSel) {
        missingSel.value = '';
      }
    }
  }

  $('#delProduct')?.addEventListener('change', syncDeliveryQtyLimit);
  $('#delQty')?.addEventListener('input', syncDeliveryQtyLimit);

  $('#addItemBtn').addEventListener('click', () => {
    const productId = $('#delProduct').value;
    const rawQty = String($('#delQty').value || '').trim();
    const qty = Number(rawQty);
    const deliveryDate = $('#delDate').value || isoDate(0);
    const expiry = $('#delExpiry').value;

    if(!productId){ toast('Please choose a product first.', 'warn'); return; }
    if(!Number.isInteger(qty) || qty < 1){ toast('Please enter a valid whole-number quantity (at least 1).', 'warn'); return; }
    if(daysUntil(deliveryDate) > 0){ toast('Delivery date cannot be in the future.', 'warn'); return; }
    if(!expiry){ toast('Please enter the expiry date.', 'warn'); return; }
    if(daysUntil(expiry) < 0){ toast('Expiry date cannot be in the past.', 'warn'); return; }
    if(expiry < deliveryDate){ toast('Expiry date cannot be before the delivery date.', 'warn'); return; }

    const product = catalog.find(p => p.id === productId);
    if(!product) return;

    const maxAllowed = getMaxApprovedStockForProduct(product);
    if (maxAllowed <= 0) {
      toast(`No approved stock request found for ${product.name}. Request stock and wait for Owner approval first.`, 'warn');
      return;
    }
    const alreadyQueued = deliveryItems
      .filter(it => it.productId === productId)
      .reduce((sum, it) => sum + Number(it.qty || 0), 0);
    if (alreadyQueued + qty > maxAllowed) {
      toast(`Quantity exceeds the highest approved requested stock (${maxAllowed} max; ${alreadyQueued} already added) for ${product.name}.`, 'warn');
      return;
    }

    const shortageQty = Math.max(0, maxAllowed - (alreadyQueued + qty));
    let missingReason = '';
    let missingReasonLabel = '';
    if (shortageQty > 0) {
      missingReason = String($('#delMissingReason')?.value || '').trim();
      if (!missingReason) {
        syncDeliveryQtyLimit();
        toast(`Received quantity is below approved max (${maxAllowed}). Please select a reason for the missing units.`, 'warn');
        $('#delMissingReason')?.focus();
        return;
      }
      missingReasonLabel = (DELIVERY_MISSING_REASONS.find(r => r.v === missingReason) || {}).t || missingReason;
    }

    const existing = deliveryItems.find(it => it.productId === productId && it.expiry === expiry);
    if(existing){
      existing.qty += qty;
      existing.approvedQty = maxAllowed;
      existing.shortageQty = shortageQty;
      existing.missingReason = shortageQty > 0 ? missingReason : '';
      existing.missingReasonLabel = shortageQty > 0 ? missingReasonLabel : '';
    } else {
      deliveryItems.forEach(it => {
        if (it.productId === productId) {
          it.shortageQty = 0;
          it.missingReason = '';
          it.missingReasonLabel = '';
        }
      });
      deliveryItems.push({
        productId,
        name: product.name,
        qty,
        expiry,
        approvedQty: maxAllowed,
        shortageQty,
        missingReason,
        missingReasonLabel
      });
    }

    $('#delProduct').value = '';
    $('#delQty').value = '';
    $('#delExpiry').value = '';
    if ($('#delMissingReason')) $('#delMissingReason').value = '';
    syncDeliveryQtyLimit();

    renderDeliveryItems();
    toast('Product added to this delivery.');
  });

  $('#deliveryItems').addEventListener('click', e => {
    const btn = e.target.closest('[data-remove]');
    if(!btn) return;
    deliveryItems.splice(Number(btn.dataset.remove), 1);
    syncDeliveryQtyLimit();
    renderDeliveryItems();
  });

  $('#confirmDeliveryBtn').addEventListener('click', async () => {
    if(!deliveryItems.length){
      toast('Add at least one product before confirming.', 'warn');
      return;
    }

    const confirmBtn = $('#confirmDeliveryBtn');
    if (confirmBtn?.disabled) return;
    const deliveryDate = $('#delDate').value || isoDate(0);
    if (daysUntil(deliveryDate) > 0) {
      toast('Delivery date cannot be in the future.', 'warn');
      return;
    }
    const totalsByProduct = new Map();
    for (const item of deliveryItems) {
      const prod = catalog.find(p => p.id === item.productId);
      if (!prod) continue;
      const prev = totalsByProduct.get(prod.id) || { prod, qty: 0 };
      prev.qty += Number(item.qty || 0);
      totalsByProduct.set(prod.id, prev);
    }
    for (const { prod, qty } of totalsByProduct.values()) {
      const maxAllowed = getMaxApprovedStockForProduct(prod);
      if (maxAllowed <= 0) {
        toast(`No approved stock request found for ${prod.name}.`, 'warn');
        return;
      }
      if (qty > maxAllowed) {
        toast(`Total quantity for ${prod.name} (${qty}) exceeds highest approved requested stock (${maxAllowed}).`, 'warn');
        return;
      }
    }
    if (confirmBtn) confirmBtn.disabled = true;
    let totalUnits = 0;

    try {
      const receivedProducts = [];
      const qtyByProductId = new Map();
      while (deliveryItems.length > 0) {
        const item = deliveryItems[0];
        const product = catalog.find(p => p.id === item.productId);
        if (!product) {
          deliveryItems.shift();
          continue;
        }
        if (!window.branchAdminApi?.receiveInventory || !product.dbId) {
          throw new Error('Product record is not synced with the server yet. Please refresh and try again.');
        }
        const qtyInt = Math.round(Number(item.qty));
        let matchingReqId = activeReceivingStockReqId || undefined;
        if (!matchingReqId) {
          const matching = (branchStockRequests || [])
            .filter(r => {
              if (r.isOwnRequest === false) return false;
              if (String(r.status || '').toLowerCase() !== 'approved') return false;
              const pidMatch = r.productId != null && (String(r.productId) === String(product.dbId) || String(r.productId) === String(product.id));
              const nameMatch = String(r.productName || '').trim().toLowerCase() === String(product.name || '').trim().toLowerCase();
              return pidMatch || nameMatch;
            })
            .sort((a, b) => Number(b.approvedQty ?? b.qty ?? 0) - Number(a.approvedQty ?? a.qty ?? 0));
          if (matching.length && matching[0].id) matchingReqId = matching[0].id;
        }
        await window.branchAdminApi.receiveInventory({
          productId: Number(product.dbId),
          quantity: qtyInt,
          minStock: Math.max(0, Math.round(Number(product.reorder ?? 5))),
          unit: 'pcs',
          unitPrice: Number(product.unitCost || 0),
          expiresAt: item.expiry || undefined,
          batchCode: genBatch(),
          receivedAt: deliveryDate,
          ...(matchingReqId ? { stockRequestId: matchingReqId } : {}),
          ...(item.missingReason ? { missingReason: item.missingReason, missingReasonLabel: item.missingReasonLabel || item.missingReason } : {})
        });
        receivedProducts.push(product);
        qtyByProductId.set(String(product.dbId), (qtyByProductId.get(String(product.dbId)) || 0) + qtyInt);
        qtyByProductId.set(String(product.id), (qtyByProductId.get(String(product.id)) || 0) + qtyInt);
        qtyByProductId.set(String(product.name || '').trim().toLowerCase(), (qtyByProductId.get(String(product.name || '').trim().toLowerCase()) || 0) + qtyInt);
        totalUnits += qtyInt;
        deliveryItems.shift();
      }
      deliverySeq++;
      hideOverlay('#deliveryModal');
      activeReceivingStockReqId = null;
      await loadInventoryFromDb();
      await loadBranchStockRequests();
      toast('Delivery saved. ' + totalUnits + ' units added.');
    } catch (error) {
      renderDeliveryItems();
      await loadInventoryFromDb().catch(() => {});
      toast('Delivery could not be saved: ' + (error.message || 'Connection failed'), 'warn');
    } finally {
      if (confirmBtn) confirmBtn.disabled = false;
    }
  });

  function updateRequestInfo(){
    const productId = $('#reqProduct').value;
    const product = catalog.find(p => p.id === productId);

    if(!product){
      $('#reqQty').placeholder = 'e.g. 20';
      return;
    }

    const suggest = suggestedQty(product);
    $('#reqQty').placeholder = 'e.g. ' + suggest;
  }

  function fillRequestBranchSelect(){
    const inp = $('#reqBranch');
    if (!inp) return;
    inp.value = 'Owner / Main Supply';
  }

  function openRequestModal(productId){
    $('#reqRef').value = 'REQ-' + String(requestSeq).padStart(4,'0');
    $('#reqQty').value = '';
    $('#reqReason').value = '';
    $('#reqDate').value = isoDate(3);

    fillRequestSelect();
    fillRequestBranchSelect();

    if(productId){
      $('#reqProduct').value = productId;
    }

    updateRequestInfo();
    showOverlay('#requestModal');
  }

  $('#reqProduct').addEventListener('change', updateRequestInfo);

  $('#submitRequestBtn').addEventListener('click', async () => {
    const productId = $('#reqProduct').value;
    const rawQty = String($('#reqQty').value || '').trim();
    const qty = Number(rawQty);
    const targetBranchId = null;
    const targetBranchName = 'Owner / Main Supply';
    const prefDate = $('#reqDate').value || '';
    const reasonText = $('#reqReason').value.trim();

    if(!productId){ toast('Please choose a product first.', 'warn'); return; }
    if(!Number.isInteger(qty) || qty < 1 || qty > 10000){ toast('Enter a valid whole-number quantity between 1 and 10,000.', 'warn'); return; }
    if(!prefDate){ toast('Please select a preferred delivery date.', 'warn'); return; }
    if(daysUntil(prefDate) < 0){ toast('Preferred delivery date cannot be in the past.', 'warn'); return; }
    if(reasonText.length < 3){ toast('Please enter a brief reason for this stock request.', 'warn'); return; }

    const product = catalog.find(p => p.id === productId);
    if(!product) return;

    const reqPayload = {
      ref: 'REQ-' + String(requestSeq).padStart(4,'0'),
      productId: product.dbId || product.id,
      productName: product.name,
      qty: qty,
      targetBranchId: targetBranchId,
      targetBranchName: targetBranchName,
      date: prefDate,
      reason: reasonText,
      status: 'Submitted'
    };

    const btn = $('#submitRequestBtn');
    if (btn) btn.disabled = true;
    try {
      if (window.branchAdminApi?.submitStockRequest) {
        await window.branchAdminApi.submitStockRequest(reqPayload);
      }
      requests.unshift(reqPayload);
      requestSeq++;
      hideOverlay('#requestModal');
      await loadBranchStockRequests();
      toast('Stock request sent to ' + targetBranchName + '.');
    } catch (err) {
      toast(err.message || 'Could not submit stock request.', 'warn');
    } finally {
      if (btn) btn.disabled = false;
    }
  });

  $('#logDeliveryBtn').addEventListener('click', async () => {
    activeReceivingStockReqId = null;
    openDeliveryModal();
    syncDeliveryQtyLimit();
    await loadBranchStockRequests();
    syncDeliveryQtyLimit();
  });
  $('#requestStockBtn').addEventListener('click', () => openRequestModal(''));

  document.addEventListener('click', e => {
    const btn = e.target.closest('[data-request]');
    if(!btn) return;
    openRequestModal(btn.dataset.request);
  });

  $('#invSearch').addEventListener('input', renderTable);
  $('#invFilter').addEventListener('change', renderTable);

  let activeReceivingStockReqId = null;
  let branchStockRequests = [];

  function syncRequestSeqFromHistory() {
    const ownReqs = (branchStockRequests || []).filter(r => r.isOwnRequest !== false);
    let maxNum = ownReqs.length;
    ownReqs.forEach(r => {
      const refStr = String(r.ref || r.details?.ref || '');
      const match = refStr.match(/(\d+)\s*$/);
      if (match) {
        const parsed = parseInt(match[1], 10);
        if (Number.isFinite(parsed) && parsed > maxNum) maxNum = parsed;
      }
    });
    const nextSeq = Math.max(1, maxNum + 1);
    if (nextSeq > requestSeq) {
      requestSeq = nextSeq;
    }
    const reqRefEl = $('#reqRef');
    if (reqRefEl && $('#requestModal')?.classList.contains('show')) {
      reqRefEl.value = 'REQ-' + String(requestSeq).padStart(4, '0');
    }
  }

  async function loadBranchStockRequests() {
    const tbody = $('#branchStockRequestRows');
    if (!tbody) return;
    try {
      const res = await fetch('/api/v1/admin/stock-requests', { credentials: 'include' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load stock requests.');
      branchStockRequests = Array.isArray(data.items) ? data.items : [];
      syncRequestSeqFromHistory();
      renderBranchStockRequests();
      renderMissingKpi();
    } catch (err) {
      tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:#a61d24;padding:16px;">${String(err.message || 'Could not load stock requests.').replace(/[<>&]/g, '')}</td></tr>`;
    }
  }

  function renderBranchStockRequests() {
    const tbody = $('#branchStockRequestRows');
    if (!tbody) return;
    tbody.replaceChildren();
    if (!branchStockRequests.length) {
      tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;color:#6b5058;padding:18px;">No stock requests submitted yet.</td></tr>';
      return;
    }
    branchStockRequests.forEach(req => {
      const tr = document.createElement('tr');
      const stLower = String(req.status || 'Pending').toLowerCase();
      const approvedMax = Number(req.approvedQty ?? req.qty ?? 0);
      const rcvQty = req.receivedQty != null ? Number(req.receivedQty) : approvedMax;
      const missingQty = stLower === 'received'
        ? (req.missingQty != null
            ? Number(req.missingQty)
            : (req.wasteQty != null ? Number(req.wasteQty) : Math.max(0, approvedMax - rcvQty)))
        : 0;
      const qtyDisplay = req.qty
        ? (stLower === 'received' && missingQty > 0
            ? `${rcvQty} / ${approvedMax} received · ${missingQty} missing`
            : (['approved', 'received'].includes(stLower) && approvedMax !== Number(req.qty)
                ? `${req.qty} req · Max ${approvedMax}`
                : `${req.qty} units`))
        : '—';
      [
        req.createdAt ? String(req.createdAt).slice(0, 10) : '—',
        req.productName || 'Product',
        qtyDisplay,
        req.targetBranchName || 'Owner / Main',
        req.preferredDate || '—'
      ].forEach(val => {
        const td = document.createElement('td');
        td.textContent = val;
        tr.appendChild(td);
      });

      const statusTd = document.createElement('td');
      const badge = document.createElement('span');
      badge.style.cssText = `display:inline-block;padding:2px 9px;border-radius:999px;font-size:0.76rem;font-weight:700;${
        stLower === 'approved' ? 'background:#e8f8f5;color:#1b6b5c;'
        : stLower === 'received' ? 'background:#e3f2fd;color:#1565c0;'
        : stLower === 'rejected' ? 'background:#fdecea;color:#b71c1c;'
        : 'background:#fff3cd;color:#856404;'
      }`;
      badge.textContent = req.status || 'Pending';
      statusTd.appendChild(badge);
      tr.appendChild(statusTd);

      const noteTd = document.createElement('td');
      noteTd.textContent = req.ownerNote || '—';
      tr.appendChild(noteTd);

      const actionTd = document.createElement('td');
      if (stLower === 'approved' && req.isOwnRequest !== false) {
        const logBtn = document.createElement('button');
        logBtn.type = 'button';
        logBtn.className = 'btn-primary';
        logBtn.style.cssText = 'padding:5px 10px;font-size:0.78rem;';
        logBtn.textContent = 'Log Receipt';
        logBtn.addEventListener('click', () => {
          activeReceivingStockReqId = req.id;
          openDeliveryModal();
          const matchProd = catalog.find(p =>
            (req.productId && (String(p.id) === String(req.productId) || String(p.dbId) === String(req.productId)))
            || String(p.name || '').toLowerCase() === String(req.productName || '').toLowerCase()
          );
          if (matchProd && $('#delProduct')) $('#delProduct').value = matchProd.id;
          const maxDeliverable = Number(req.approvedQty ?? req.qty ?? 0);
          if ($('#delQty') && maxDeliverable) $('#delQty').value = String(maxDeliverable);
          syncDeliveryQtyLimit();
        });
        actionTd.appendChild(logBtn);
      } else {
        actionTd.innerHTML = `<span style="color:#6b5058;font-size:0.8rem;">${
          stLower === 'received' ? 'Completed'
          : (stLower === 'rejected' ? 'Closed'
            : (stLower === 'approved' ? 'Approved (outgoing)' : 'Awaiting owner'))
        }</span>`;
      }
      tr.appendChild(actionTd);
      tbody.appendChild(tr);
    });
  }

  loadInventoryFromDb().then(loadBranchStockRequests);

})();
