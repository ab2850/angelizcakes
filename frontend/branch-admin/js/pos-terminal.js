const products = [];

const inventoryStore = window.BranchInventoryStore;

function syncBatchProductStock() {
  const stockCounts = inventoryStore.getPosStockCounts();
  products.forEach(product => {
    if (inventoryStore.hasPosMapping(product.id)) {
      product.stock = stockCounts[product.id];
    }
  });
}

function refreshPosInventoryStock() {
  try {
    syncBatchProductStock();
    if (document.getElementById('productGrid')) renderProducts();
  } catch (error) {
    showToast(`Perishable stock could not be refreshed: ${error.message}`, 'error');
  }
}

window.refreshPosInventoryStock = refreshPosInventoryStock;

let cart = [];
let searchQuery = '';

const TXN_STORAGE_KEY = 'angeliz_pos_transactions';
const POS_VAT_RATE = 0.12;
let transactions = [];

function loadTransactions() {
  try {
    const raw = localStorage.getItem(TXN_STORAGE_KEY);
    if (raw) transactions = JSON.parse(raw);
  } catch (e) { transactions = []; }
}
function saveTransactions() {
  try { localStorage.setItem(TXN_STORAGE_KEY, JSON.stringify(transactions)); } catch (e) {}
}
function isToday(iso) {
  const d = new Date(iso);
  const n = new Date();
  return d.getFullYear() === n.getFullYear() &&
         d.getMonth() === n.getMonth() &&
         d.getDate() === n.getDate();
}
function todayTransactions() {
  return transactions.filter(t => isToday(t.timestamp));
}

function productIcon(type) {
  if (type === 'cake') return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-8a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8"/><path d="M4 16s.5-1 2-1 2.5 2 4 2 2.5-2 4-2 2.5 2 4 2 2-1 2-1"/><path d="M2 21h20"/><path d="M7 8v3"/><path d="M12 5v6"/><path d="M17 8v3"/></svg>';
  if (type === 'slice') return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 2 10 20H2L12 2z"/></svg>';
  if (type === 'pastry') return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M8 12h8"/></svg>';
  if (type === 'bread') return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 11v3a4 4 0 0 0 4 4h8a4 4 0 0 0 4-4v-3a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2z"/><path d="M9 7c1 1 2 2 5 2s4-1 5-2"/></svg>';
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/></svg>';
}

function showToast(message, type = 'info') {
  const container = document.getElementById('toastContainer');
  const toast = document.createElement('div');
  toast.className = `toast toast-${type} show`;
  toast.textContent = message;
  container.appendChild(toast);
  setTimeout(() => {
    toast.classList.remove('show');
    setTimeout(() => toast.remove(), 300);
  }, 3000);
}

function renderProducts() {
  const grid = document.getElementById('productGrid');
  grid.innerHTML = '';

  const filtered = products.filter(p => {
    const matchesSearch = p.name.toLowerCase().includes(searchQuery.toLowerCase()) || p.id.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesSearch;
  });

  filtered.forEach(p => {
    const tile = document.createElement('div');
    tile.className = `product-tile ${p.stock <= 0 ? 'out-of-stock' : ''}`;

    let stockBadgeClass = 'in-stock';
    let stockLabel = `${p.stock} in stock`;
    if (p.stock <= 0) {
      stockBadgeClass = 'out';
      stockLabel = 'Out of Stock';
    } else if (p.stock <= 3) {
      stockBadgeClass = 'low';
      stockLabel = `Low: ${p.stock}`;
    }

    const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
    const safeImg = url => {
      const s = String(url || '').trim();
      return /^(https?:\/\/|\/|\.\.\/assets\/|data:image\/)/i.test(s) ? s : '../assets/brand-logo.jpg';
    };
    tile.innerHTML = `
      <div class="tile-image">
        <div class="tile-svg-fallback" style="background:linear-gradient(135deg, ${esc(p.c1)}, ${esc(p.c2)}); color:#fff">
          ${productIcon(p.icon)}
        </div>
        <img class="tile-photo" src="${esc(safeImg(p.img))}" alt="${esc(p.name)}" loading="lazy" onerror="this.style.display='none'">
        <span class="stock-badge ${esc(stockBadgeClass)}">${esc(stockLabel)}</span>
      </div>
      <div class="tile-body">
        <span class="tile-name">${esc(p.name)}</span>
        <span class="tile-price">₱${Number(p.price || 0).toLocaleString()}</span>
      </div>
    `;

    if (p.stock > 0) {
      tile.addEventListener('click', () => addToCart(p));
    }
    grid.appendChild(tile);
  });
}

function addToCart(product, qty = 1) {
  const existing = cart.find(item => item.id === product.id);
  if (existing) {
    if (existing.quantity >= product.stock) {
      showToast(`Cannot add more. Stock limit reached (${product.stock}).`, 'error');
      return;
    }
    existing.quantity += qty;
  } else {
    cart.push({
      id: product.id,
      dbId: product.dbId,
      productId: product.id,
      name: product.name,
      price: product.price,
      quantity: qty,
      img: product.img,
      c1: product.c1,
      c2: product.c2,
      icon: product.icon
    });
  }
  renderCart();
}

function renderCart() {
  const list = document.getElementById('cartList');
  const countSpan = document.getElementById('cartCount');
  const totalItems = cart.reduce((sum, i) => sum + i.quantity, 0);

  countSpan.textContent = `${totalItems} item${totalItems === 1 ? '' : 's'}`;

  if (cart.length === 0) {
    list.innerHTML = `
      <div class="cart-empty">
        <svg class="ico" viewBox="0 0 24 24"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>
        <h4>Cart is empty</h4>
        <p>Tap a product to add it to this order.</p>
      </div>
    `;
    document.getElementById('chargeBtn').disabled = true;
    updateTotals();
    return;
  }

  document.getElementById('chargeBtn').disabled = false;

  const escCart = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  const safeCartImg = url => {
    const s = String(url || '').trim();
    return /^(https?:\/\/|\/|\.\.\/assets\/|data:image\/)/i.test(s) ? s : '../assets/brand-logo.jpg';
  };
  list.innerHTML = '';
  cart.forEach(item => {
    const div = document.createElement('div');
    div.className = 'cart-item';
    div.innerHTML = `
      <div class="cart-item-img" style="background:linear-gradient(135deg, ${escCart(item.c1)}, ${escCart(item.c2)}); color:#fff">
        ${productIcon(item.icon)}
        <img src="${escCart(safeCartImg(item.img))}" alt="" loading="lazy" onerror="this.style.display='none'">
      </div>
      <div class="cart-item-info">
        <div class="cart-item-name" title="${escCart(item.name)}">${escCart(item.name)}</div>
        <div class="cart-item-price">₱${(Number(item.price || 0) * Number(item.quantity || 0)).toLocaleString()}</div>
      </div>
      <div class="qty-control">
        <button class="qty-btn" type="button" data-qty-delta="-1">-</button>
        <span class="qty-num">${Number(item.quantity || 0)}</span>
        <button class="qty-btn" type="button" data-qty-delta="1">+</button>
      </div>
      <button class="cart-item-remove" type="button" title="Remove">
        <svg class="ico" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>
      </button>
    `;
    div.querySelector('[data-qty-delta="-1"]').addEventListener('click', () => updateQty(item.id, -1));
    div.querySelector('[data-qty-delta="1"]').addEventListener('click', () => updateQty(item.id, 1));
    div.querySelector('.cart-item-remove').addEventListener('click', () => removeFromCart(item.id));
    list.appendChild(div);
  });

  updateTotals();
}

function updateQty(id, delta) {
  const item = cart.find(i => i.id === id);
  if (!item) return;

  if (item.productId) {
    const prod = products.find(p => p.id === item.productId);
    if (delta > 0 && prod && item.quantity >= prod.stock) {
      showToast(`Stock limit reached (${prod.stock}).`, 'error');
      return;
    }
  }

  item.quantity += delta;
  if (item.quantity <= 0) {
    removeFromCart(id);
  } else {
    renderCart();
  }
}

function removeFromCart(id) {
  cart = cart.filter(i => i.id !== id);
  renderCart();
}

function calcSubtotal() {
  const raw = cart.reduce((sum, i) => sum + (Number(i.price || 0) * Number(i.quantity || 0)), 0);
  return Math.round(raw * 100) / 100;
}

function calcIncludedVat(total) {
  const totalCents = Math.round(Number(total || 0) * 100);
  return Math.round(totalCents * POS_VAT_RATE / (1 + POS_VAT_RATE)) / 100;
}

let isCheckingOut = false;

function formatPosPeso(val) {
  return `₱${Number(val || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function updatePaymentSummary() {
  const total = calcSubtotal();
  const receivedInput = document.getElementById('amountReceived');
  const changeEl = document.getElementById('changeAmount');
  const chargeBtn = document.getElementById('chargeBtn');
  const exactBtn = document.getElementById('exactCashBtn');
  const hasCart = cart.length > 0 && total > 0;

  if (exactBtn) exactBtn.disabled = !hasCart || isCheckingOut;

  const raw = String(receivedInput?.value ?? '').trim();
  const received = raw === '' ? NaN : Math.round(Number(raw) * 100) / 100;
  const totalCents = Math.round(total * 100);
  const receivedCents = Number.isFinite(received) ? Math.round(received * 100) : NaN;

  if (changeEl) {
    changeEl.classList.remove('is-positive', 'is-short');
    if (!hasCart || raw === '' || !Number.isFinite(received)) {
      changeEl.textContent = '₱0.00';
    } else if (receivedCents < totalCents) {
      changeEl.textContent = `Short ${formatPosPeso((totalCents - receivedCents) / 100)}`;
      changeEl.classList.add('is-short');
    } else {
      changeEl.textContent = formatPosPeso((receivedCents - totalCents) / 100);
      changeEl.classList.add('is-positive');
    }
  }

  if (chargeBtn) {
    const canCheckout = hasCart && !isCheckingOut && Number.isFinite(receivedCents) && receivedCents >= totalCents;
    chargeBtn.disabled = !canCheckout;
  }
}

function updateTotals() {
  const total = calcSubtotal();
  const vatEl = document.getElementById('vatAmount');
  if (vatEl) vatEl.textContent = formatPosPeso(calcIncludedVat(total));
  document.getElementById('totalAmount').textContent = formatPosPeso(total);
  updatePaymentSummary();
}

async function updateKPIs() {
  if (window.branchAdminApi?.getPosSummary) {
    try {
      const res = await window.branchAdminApi.getPosSummary();
      const summary = res.summary || res || {};
      const sales = Number(summary.sales ?? summary.todaySales ?? summary.totalSales ?? 0);
      const txnCount = Number(summary.transactions ?? summary.todayTransactions ?? summary.transactionCount ?? 0);
      const itemsSold = Number(summary.itemsSold ?? summary.todayItemsSold ?? 0);
      document.getElementById('kpiSales').textContent = sales.toLocaleString();
      document.getElementById('kpiTxn').textContent = String(txnCount);
      document.getElementById('kpiItems').textContent = String(itemsSold);
      return;
    } catch (_err) {
    }
  }
  const todays = todayTransactions();
  const sales = todays.reduce((sum, t) => sum + t.total, 0);
  const txnCount = todays.length;
  const itemsSold = todays.reduce((sum, t) => sum + t.itemsCount, 0);

  document.getElementById('kpiSales').textContent = sales.toLocaleString();
  document.getElementById('kpiTxn').textContent = txnCount;
  document.getElementById('kpiItems').textContent = itemsSold;
}

function openModal(title, bodyHTML, footerHTML = '') {
  document.getElementById('modalTitle').textContent = title;
  document.getElementById('modalBody').innerHTML = bodyHTML;
  document.getElementById('modalFooter').innerHTML = footerHTML;
  document.getElementById('modalBackdrop').classList.add('show');
  document.getElementById('genericModal').classList.add('show');
}

function closeModal() {
  document.getElementById('modalBackdrop').classList.remove('show');
  document.getElementById('genericModal').classList.remove('show');
}

document.getElementById('modalBackdrop').addEventListener('click', closeModal);

async function checkoutOrder() {
  if (cart.length === 0 || isCheckingOut) return;
  const chargeBtn = document.getElementById('chargeBtn');
  const receivedInput = document.getElementById('amountReceived');
  const receiptEmailInput = document.getElementById('receiptEmail');
  const receiptEmail = String(receiptEmailInput?.value || '').trim();
  const totalCheck = calcSubtotal();
  if (totalCheck <= 0) {
    showToast('Cart total must be greater than ₱0.00.', 'error');
    return;
  }
  for (const item of cart) {
    const qty = Number(item.quantity || 0);
    if (!Number.isInteger(qty) || qty < 1) {
      showToast(`Invalid quantity for ${item.name}.`, 'error');
      return;
    }
    const prod = products.find(p => p.id === item.productId);
    const available = Number(prod?.stock ?? 0);
    if (!prod || available <= 0) {
      showToast(`${item.name} is out of stock. Remove it before checkout.`, 'error');
      return;
    }
    if (qty > available) {
      showToast(`Only ${available} left in stock for ${item.name} (${qty} in cart).`, 'error');
      return;
    }
  }
  const rawReceived = String(receivedInput?.value ?? '').trim();
  const amountReceived = rawReceived === '' ? NaN : Number(rawReceived);
  if (!Number.isFinite(amountReceived) || amountReceived < totalCheck) {
    showToast('Please enter the amount received (must be at least the total).', 'error');
    receivedInput?.focus();
    return;
  }
  const changeAmount = Math.max(0, amountReceived - totalCheck);
  if (receiptEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(receiptEmail)) {
    showToast('Please enter a valid receipt email address.', 'error');
    receiptEmailInput?.focus();
    return;
  }
  isCheckingOut = true;
  if (chargeBtn) chargeBtn.disabled = true;

  try {
    const sub = calcSubtotal();
    const total = sub;
    const itemsCount = cart.reduce((sum, i) => sum + i.quantity, 0);
    const cartSnapshot = JSON.parse(JSON.stringify(cart));

    let serverOrderNumber = null;
    let serverSale = null;
    let receiptEmailSent = false;
    let receiptEmailError = '';
    if (window.branchAdminApi?.createPosSale) {
      const payload = {
        paymentMethod: 'cash',
        cashierConfirmed: true,
        discountType: 'none',
        discountValue: 0,
        items: cartSnapshot.map(item => ({
          productId: Number(item.dbId),
          quantity: Number(item.quantity)
        }))
      };
      if (receiptEmail) payload.receiptEmail = receiptEmail;
      const apiRes = await window.branchAdminApi.createPosSale(payload);
      serverSale = apiRes.item || null;
      serverOrderNumber = apiRes.item?.orderNumber || (apiRes.item?.id ? `POS-${apiRes.item.id}` : null);
      receiptEmailSent = Boolean(apiRes.receiptEmailSent);
      receiptEmailError = apiRes.receiptEmailError || '';
    }

    cart.forEach(item => {
      const product = products.find(p => p.id === item.productId);
      if (!product) return;
      product.stock = Math.max(0, Number(product.stock || 0) - Number(item.quantity || 0));
    });

    const txn = {
      id: serverOrderNumber || ('TXN-' + Math.floor(100000 + Math.random() * 900000)),
      timestamp: new Date().toISOString(),
      items: cartSnapshot,
      subtotal: Number(serverSale?.subtotal ?? sub),
      discount: Number(serverSale?.discountAmount ?? 0),
      discountType: 'none',
      taxAmount: Number(serverSale?.taxAmount ?? calcIncludedVat(total)),
      total: Number(serverSale?.totalAmount ?? total),
      amountReceived: amountReceived,
      changeAmount: changeAmount,
      paymentMethod: 'Cash',
      customer: 'Walk-in Customer',
      cashier: window.branchAdminApi?.state?.profile?.name || 'Branch Manager',
      branchName: window.branchAdminApi?.state?.branchName || 'Angeliz Cakes Branch',
      itemsCount: itemsCount,
      receiptEmail: receiptEmail,
      receiptEmailSent: receiptEmailSent,
      receiptEmailError: receiptEmailError
    };

    transactions.unshift(txn);
    saveTransactions();

    showReceiptModal(txn);

    cart = [];
    if (receiptEmailInput) receiptEmailInput.value = '';
    if (receivedInput) receivedInput.value = '';
    renderCart();
    renderProducts();
    updateKPIs();
    if (receiptEmail && receiptEmailSent) {
      showToast(`Transaction ${txn.id} recorded & receipt emailed to ${receiptEmail}!`, 'success');
    } else if (receiptEmail && receiptEmailError) {
      showToast(`Transaction ${txn.id} recorded, but receipt email failed to send.`, 'error');
    } else {
      showToast(`Transaction ${txn.id} recorded!`, 'success');
    }
  } catch (error) {
    showToast(`POS sale failed: ${error.message || 'Please try again.'}`, 'error');
  } finally {
    isCheckingOut = false;
    updatePaymentSummary();
  }
}

function showReceiptModal(txn) {
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  const dateStr = new Date(txn.timestamp).toLocaleString();
  let itemsHtml = '';
  txn.items.forEach(i => {
    itemsHtml += `
      <div class="receipt-row">
        <span class="item">${esc(i.name)} x${Number(i.quantity || 0)}</span>
        <span>₱${(Number(i.price || 0) * Number(i.quantity || 0)).toLocaleString()}</span>
      </div>
    `;
  });

  const body = `
    <div class="receipt" id="printableReceipt">
      <div class="receipt-head">
        <div class="brand">ANGELIZ CAKES</div>
        <div class="sub">${esc(txn.branchName || 'Angeliz Cakes Branch')}</div>
        <div class="sub">TIN: 000-123-456-000</div>
      </div>
      <div class="receipt-row"><span>Txn ID:</span><span>${esc(txn.id)}</span></div>
      <div class="receipt-row"><span>Date:</span><span>${esc(dateStr)}</span></div>
      <div class="receipt-row"><span>Customer:</span><span>${esc(txn.customer)}</span></div>
      <div class="receipt-row"><span>Cashier:</span><span>${esc(txn.cashier || 'Branch Manager')}</span></div>
      <div style="border-bottom:2px dashed var(--pink-300); margin:8px 0"></div>
      ${itemsHtml}
      <div style="border-bottom:2px dashed var(--pink-300); margin:8px 0"></div>
      <div class="receipt-row"><span>Subtotal:</span><span>₱${Number(txn.subtotal || 0).toLocaleString(undefined, {minimumFractionDigits:2})}</span></div>
      ${txn.discount > 0 ? `<div class="receipt-row"><span>Discount (${esc(txn.discountType)}):</span><span>-₱${Number(txn.discount || 0).toLocaleString(undefined, {minimumFractionDigits:2})}</span></div>` : ''}
      <div class="receipt-row"><span>VAT (12% included):</span><span>${formatPosPeso(txn.taxAmount ?? calcIncludedVat(txn.total))}</span></div>
      <div class="receipt-row total-row"><span>TOTAL:</span><span>₱${Number(txn.total || 0).toLocaleString(undefined, {minimumFractionDigits:2})}</span></div>
      <div class="receipt-row" style="margin-top:6px"><span>Received (${esc(txn.paymentMethod)}):</span><span>₱${Number(txn.amountReceived ?? txn.total ?? 0).toLocaleString(undefined, {minimumFractionDigits:2})}</span></div>
      <div class="receipt-row"><span>Change:</span><span>₱${Number(txn.changeAmount ?? 0).toLocaleString(undefined, {minimumFractionDigits:2})}</span></div>
      ${txn.receiptEmail ? `<div class="receipt-row" style="margin-top:6px"><span>Receipt Email:</span><span>${esc(txn.receiptEmail)} (${txn.receiptEmailSent ? 'Sent' : 'Not sent'})</span></div>` : ''}
      <div class="receipt-footer">
        <p>Thank you for choosing Angeliz Cakes!</p>
        <p>Please come again.</p>
      </div>
    </div>
  `;

  const footer = `
    <button class="btn" onclick="closeModal()">Close</button>
    <button class="btn btn-primary" type="button" onclick="printPosReceipt()"><i class="fa-solid fa-print"></i> Print Receipt</button>
  `;

  openModal('Transaction Receipt', body, footer);
}

function printPosReceipt() {
  const receiptEl = document.getElementById('printableReceipt');
  if (!receiptEl) return;
  const win = window.open('', '_blank', 'width=380,height=640');
  if (!win) {
    window.print();
    return;
  }
  win.document.write(
    '<!doctype html><html><head><title>Angeliz Cakes Receipt</title>' +
    '<style>body{font-family:monospace;padding:16px;color:#222;max-width:320px;margin:0 auto;}' +
    '.receipt-head{text-align:center;margin-bottom:10px;}.brand{font-weight:800;font-size:16px;}' +
    '.sub{font-size:11px;color:#555;}.receipt-row{display:flex;justify-content:space-between;font-size:12px;margin:3px 0;}' +
    '.total-row{font-weight:800;font-size:14px;margin-top:6px;}.receipt-footer{text-align:center;margin-top:12px;font-size:11px;}</style>' +
    '</head><body>' + receiptEl.outerHTML + '</body></html>'
  );
  win.document.close();
  win.focus();
  win.print();
}

function initializePosTerminal() {
  loadTransactions();
  products.forEach(product => {
    if (inventoryStore.hasPosMapping(product.id)) product.stock = 0;
  });
  async function syncOwnerCatalogProductsToPos() {
    const grid = document.getElementById('productGrid');
    try {
      const payload = window.branchAdminApi?.getPosProducts
        ? await window.branchAdminApi.getPosProducts()
        : await fetch('/api/v1/admin/branch-inventory/products', { credentials: 'include' }).then(async r => {
            if (!r.ok) throw new Error(`Could not load POS products.`);
            return r.json();
          });
      const apiItems = Array.isArray(payload.items) ? payload.items : [];
      products.length = 0;
      apiItems.filter(item => item && item.showPOS === true && !item.allowCustomization && item.isActive !== false).forEach(item => {
        const sku = item.sku || `P-${item.id}`;
        const rawImg = Array.isArray(item.imageUrls) && item.imageUrls[0]
          ? item.imageUrls[0]
          : item.imageUrl || '../assets/brand-logo.jpg';
        const resolvedImg = /^\/(product-images|portfolio-images)\//i.test(rawImg)
          ? `/api/v1${rawImg}`
          : rawImg;
        const branchInv = Array.isArray(item.branchInventories) && item.branchInventories[0]
          ? item.branchInventories[0]
          : null;
        const unitPrice = Number(branchInv?.price ?? item.price ?? item.basePrice ?? 0);
        const stockQty = Number(item.posAvailableQuantity ?? branchInv?.quantity ?? item.quantity ?? item.stock ?? 0);
        products.push({
          id: sku,
          dbId: Number(item.id),
          name: item.name,
          price: unitPrice,
          stock: stockQty,
          img: resolvedImg,
          icon: 'cake',
          c1: '#ffd1da',
          c2: '#b65272'
        });
      });
      renderProducts();
      if (!products.length && grid) {
        grid.innerHTML = '<div class="cart-empty" style="grid-column:1/-1;padding:32px;text-align:center;"><h4>No POS products available</h4><p>Add active POS-enabled products from Owner Admin.</p></div>';
      }
    } catch (err) {
      products.length = 0;
      if (grid) {
        grid.innerHTML = `<div class="cart-empty" role="alert" style="grid-column:1/-1;padding:32px;text-align:center;color:#a61d24;"><h4>Connection Error</h4><p>${String(err.message || 'Could not load POS products.').replace(/[<>&]/g, '')}</p></div>`;
      }
      showToast(err.message || 'Could not load POS products.', 'error');
    }
  }

  function syncPosFooterBranch() {
    const footerBranch = document.getElementById('posFooterBranch');
    const branchName = window.branchAdminApi?.state?.branchName;
    if (footerBranch && branchName) {
      footerBranch.textContent = `© ${new Date().getFullYear()} Angeliz Cakes · ${branchName}`;
    }
  }

  window.refreshPosTerminal = async () => {
    syncPosFooterBranch();
    await syncOwnerCatalogProductsToPos();
    await updateKPIs();
  };
  syncPosFooterBranch();
  syncOwnerCatalogProductsToPos();
  renderProducts();
  renderCart();
  updateKPIs();

  document.getElementById('posSearch').addEventListener('input', (e) => {
    searchQuery = e.target.value;
    renderProducts();
  });

  document.getElementById('chargeBtn').addEventListener('click', checkoutOrder);
  document.getElementById('amountReceived')?.addEventListener('input', updatePaymentSummary);
  document.getElementById('exactCashBtn')?.addEventListener('click', () => {
    const receivedInput = document.getElementById('amountReceived');
    const total = calcSubtotal();
    if (!receivedInput || total <= 0) return;
    receivedInput.value = total.toFixed(2);
    updatePaymentSummary();
    receivedInput.focus();
  });

  document.querySelectorAll('.footer-links a').forEach(a => {
    a.addEventListener('click', e => {
      if (a.getAttribute('href') && !a.getAttribute('href').startsWith('#')) return;
      e.preventDefault();
      const title = a.getAttribute('data-footer') || 'Information';
      let text = `Information regarding ${title} for Angeliz Cakes. All rights reserved.`;
      if (title === 'Support') text = 'For system assistance or branch inquiries, contact IT Support or the manager on duty.';
      openModal(title, `<p>${text}</p>`, `<button class="btn btn-primary" onclick="closeModal()">OK</button>`);
    });
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initializePosTerminal, { once: true });
} else {
  initializePosTerminal();
}


(function initPosPrinterPairing() {
  const btn = document.getElementById('posPairPrinterBtn');
  const statusEl = document.getElementById('posPrinterStatus');
  if (!btn || !statusEl || btn.dataset.bound === '1') return;
  btn.dataset.bound = '1';

  const setStatus = (label, connected) => {
    statusEl.textContent = label;
    statusEl.style.background = connected ? '#e8f8f5' : '#fdf0f3';
    statusEl.style.color = connected ? '#1b6b5c' : '#6b5058';
    statusEl.style.borderColor = connected ? '#9ae3d3' : '#f5d5de';
  };

  const savedName = localStorage.getItem('angeliz_pos_printer_name');
  if (savedName) setStatus(`Printer: ${savedName}`, true);

  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      if (navigator.bluetooth && typeof navigator.bluetooth.requestDevice === 'function') {
        const device = await navigator.bluetooth.requestDevice({
          acceptAllDevices: true,
          optionalServices: ['000018f0-0000-1000-8000-00805f9b34fb']
        });
        const name = device?.name || 'Bluetooth Thermal Printer';
        window.__angelizPairedPrinter = { type: 'bluetooth', device, name };
        localStorage.setItem('angeliz_pos_printer_name', name);
        setStatus(`Printer: ${name}`, true);
        return;
      }
      if (navigator.usb && typeof navigator.usb.requestDevice === 'function') {
        const device = await navigator.usb.requestDevice({ filters: [] });
        const name = device?.productName || 'USB Thermal Printer';
        window.__angelizPairedPrinter = { type: 'usb', device, name };
        localStorage.setItem('angeliz_pos_printer_name', name);
        setStatus(`Printer: ${name}`, true);
        return;
      }
      setStatus('Printer: System Print Ready', true);
      localStorage.setItem('angeliz_pos_printer_name', 'System Print Ready');
      alert('Direct Bluetooth/USB pairing is not supported in this browser. System / browser receipt printing is ready.');
    } catch (err) {
      if (err && err.name === 'NotFoundError') return;
      setStatus('Printer: Pairing cancelled', false);
    } finally {
      btn.disabled = false;
    }
  });
})();
