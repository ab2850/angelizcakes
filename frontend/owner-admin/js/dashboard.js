
const _zeroArr = len => Array.from({ length: len }, () => 0);
const salesData = {
  weekly: {
    labels: ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'],
    visibleCount: 5,
    byBranch: {}
  },
  monthly: {
    labels: ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'],
    visibleCount: 5,
    byBranch: {}
  },
  yearly: {
    labels: Array.from({length:10}, (_, index) => String(new Date().getFullYear() - 9 + index)),
    visibleCount: 5,
    byBranch: {}
  }
};
const channelColors = {website:'#0e9e8b', pos:'#D47A97'};
const channelLabels = {website:'Website', pos:'POS'};

let dashboardBranches = [];
let currentPeriod = 'weekly';
let activeBranch = null;

function escSalesText(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));
}

function fmt(n){
  const sym = window.angelizCurrencySymbol || '₱';
  if(n>=1000000) return sym+(n/1000000).toFixed(1)+'M';
  if(n>=1000) return sym+(n/1000).toFixed(n>=10000?0:1)+'k';
  return sym+Math.round(n);
}
function sum(arr){return arr.reduce((a,b)=>a+b,0);}

function renderSales(key){
  const d = salesData[key];
  const n = d.labels.length;
  const emptySeries = () => ({ website: _zeroArr(n), pos: _zeroArr(n) });

  const branchSummaries = dashboardBranches.map(branch => {
    const series = d.byBranch[branch.id] || emptySeries();
    const website = sum(series.website);
    const pos = sum(series.pos);
    return {
      id: branch.id,
      name: branch.name,
      series,
      website,
      pos,
      total: website + pos
    };
  });

  const grand = branchSummaries.reduce((acc, item) => acc + item.total, 0);
  const summaryContainer = document.getElementById('salesSummary');
  if (summaryContainer) {
    if (!branchSummaries.length) {
      summaryContainer.innerHTML = '<div class="muted" style="padding:14px 4px;">No branches created yet.</div>';
    } else {
      summaryContainer.innerHTML = branchSummaries.map(item => `
        <div class="summary-tile ${activeBranch === item.id ? 'active-filter' : ''}" onclick="toggleBranch('${escSalesText(item.id)}')" role="button" tabindex="0" aria-pressed="${activeBranch === item.id}">
          <div class="summary-header">
            <div class="summary-left">
              <div class="summary-branch">${escSalesText(item.name)}</div>
              <div class="summary-value">${fmt(item.total)}</div>
              <div class="summary-share">${grand > 0 ? ((item.total / grand) * 100).toFixed(1) : '0.0'}% of total</div>
            </div>
            <div class="summary-channels">
              <span><span class="summary-dot" style="background:${channelColors.website};"></span><span class="summary-channel-name">Website</span><strong>${fmt(item.website)}</strong></span>
              <span><span class="summary-dot" style="background:${channelColors.pos};"></span><span class="summary-channel-name">POS</span><strong>${fmt(item.pos)}</strong></span>
            </div>
          </div>
        </div>`).join('');
    }
  }

  const svg = document.getElementById('salesLineChart');
  if (!svg) return;

  const W = 900, H = 280, padL = 64, padR = 24, padT = 24, padB = 44;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const selectedBranch = activeBranch ? branchSummaries.find(b => b.id === activeBranch) : null;
  const source = selectedBranch
    ? selectedBranch.series
    : branchSummaries.reduce((acc, item) => ({
        website: acc.website.map((v, i) => v + (item.series.website[i] || 0)),
        pos: acc.pos.map((v, i) => v + (item.series.pos[i] || 0))
      }), emptySeries());
  const channelKeys = ['website','pos'];
  const allValues = channelKeys.flatMap(key => source[key]);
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
    parts.push(`<line x1="${padL}" y1="${y}" x2="${W-padR}" y2="${y}" stroke="#FCE4EA" stroke-width="1"/>`);
    parts.push(`<text x="${padL-10}" y="${y+4}" text-anchor="end" font-size="11" fill="#8B6B78" font-family="Inter,sans-serif">${fmt(value)}</text>`);
  }

  d.labels.forEach((label,i) => {
    parts.push(`<text x="${xFor(i)}" y="${H-14}" text-anchor="middle" font-size="11" fill="#8B6B78" font-family="Inter,sans-serif">${label}</text>`);
  });

  const fillColors = {
    website: ['#0e9e8b', 'rgb(14, 158, 139)'],
    pos: ['#D47A97', 'rgb(212, 122, 151)']
  };

  parts.push('<defs>');
  channelKeys.forEach(key => {
    parts.push(`<linearGradient id="dashboardFill-${key}" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${fillColors[key][0]}" stop-opacity="0.24"/>
      <stop offset="100%" stop-color="${fillColors[key][0]}" stop-opacity="0"/>
    </linearGradient>`);
  });
  parts.push('</defs>');

  const branchLabel = selectedBranch
    ? selectedBranch.name
    : branchSummaries.length === 1
      ? branchSummaries[0].name
      : branchSummaries.length > 1
        ? 'All Branches'
        : 'Storefront';

  channelKeys.forEach(key => {
    const values = source[key];
    const points = values.map((v,i) => `${xFor(i)},${yFor(v)}`).join(' ');
    const baselineY = yFor(0);
    const areaPoints = `${padL},${baselineY} ${points} ${xFor(n-1)},${baselineY}`;
    parts.push(`<polygon points="${areaPoints}" fill="url(#dashboardFill-${key})"/>`);
    parts.push(`<polyline points="${points}" fill="none" stroke="${channelColors[key]}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`);
    values.forEach((v,i) => {
      const x = xFor(i);
      const y = yFor(v);
      const label = escSalesText(`${channelLabels[key]} — ${branchLabel}`);
      parts.push(`<circle class="chart-point" tabindex="0" role="button" aria-label="${label}: ${fmt(v)}" data-label="${label}" data-value="${fmt(v)}" data-x="${x}" data-y="${y}" cx="${x}" cy="${y}" r="6" fill="#FFFFFF" stroke="${channelColors[key]}" stroke-width="3"/>`);
    });
  });

  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = parts.join('');
  bindSalesChartTooltips(svg, W, H);
}

function bindSalesChartTooltips(svg, viewWidth, viewHeight) {
  const tooltip = document.getElementById('salesChartTooltip');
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
    const left = Math.min(
      box.width - tooltipWidth - 8,
      Math.max(8, pointX - tooltipWidth / 2)
    );
    const top = Math.max(8, pointY - tooltip.offsetHeight - 14);
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  };

  const hideTooltip = () => {
    tooltip.hidden = true;
  };

  svg.querySelectorAll('.chart-point').forEach(point => {
    point.addEventListener('mouseenter', () => showTooltip(point));
    point.addEventListener('mouseleave', hideTooltip);
    point.addEventListener('focus', () => showTooltip(point));
    point.addEventListener('blur', hideTooltip);
  });
}

function toggleBranch(branch){
  const branchId = String(branch);
  activeBranch = (activeBranch === branchId) ? null : branchId;
  renderSales(currentPeriod);
}

function switchSales(key, btn){
  currentPeriod = key;
  document.querySelectorAll('.chart-tab').forEach(t=>t.classList.remove('active'));
  btn.classList.add('active');
  renderSales(key);
}

const feedbackSamples = { 5: [], 4: [], 3: [], 2: [], 1: [] };

const feedbackDialog = document.getElementById('feedbackDialog');
const feedbackDialogTitle = document.getElementById('feedbackDialogTitle');
const feedbackDialogSummary = document.getElementById('feedbackDialogSummary');
const feedbackDialogList = document.getElementById('feedbackDialogList');
const feedbackDialogClose = document.getElementById('feedbackDialogClose');

document.querySelectorAll('.fb-bar').forEach(bar => {
  bar.addEventListener('click', () => {
    const rating = Number(bar.dataset.feedbackRating);
    const reviews = feedbackSamples[rating] || [];
    feedbackDialogTitle.textContent = `${rating}-star feedback`;
    feedbackDialogSummary.textContent = reviews.length
      ? `Showing ${reviews.length} review${reviews.length === 1 ? '' : 's'} received.`
      : `No ${rating}-star reviews recorded yet.`;
    if (!reviews.length) {
      feedbackDialogList.innerHTML = '<p class="muted">No customer feedback for this rating yet.</p>';
    } else {
      feedbackDialogList.replaceChildren(...reviews.map(review => {
        const item = document.createElement('article');
        item.className = 'feedback-dialog-item';

        const heading = document.createElement('div');
        heading.className = 'feedback-dialog-item-header';

        const name = document.createElement('strong');
        name.className = 'feedback-dialog-name';
        name.textContent = review.name;

        const ratingLabel = document.createElement('span');
        ratingLabel.className = 'feedback-dialog-rating';
        ratingLabel.textContent = `${rating} ★`;

        const modBtn = document.createElement('button');
        modBtn.type = 'button';
        modBtn.className = 'btn btn-outline btn-sm';
        const isHidden = String(review.status || '').toLowerCase() === 'hidden';
        modBtn.textContent = isHidden ? 'Restore to Storefront' : 'Hide from Storefront';
        if (review.id && window.ownerAdminApi?.updateFeedback) {
          modBtn.addEventListener('click', async () => {
            modBtn.disabled = true;
            try {
              const nextStatus = String(review.status || '').toLowerCase() === 'hidden' ? 'approved' : 'hidden';
              await window.ownerAdminApi.updateFeedback(review.id, { status: nextStatus });
              review.status = nextStatus;
              modBtn.textContent = nextStatus === 'hidden' ? 'Restore to Storefront' : 'Hide from Storefront';
            } catch (err) {
              alert(err.message || 'Could not update review visibility.');
            } finally {
              modBtn.disabled = false;
            }
          });
        } else {
          modBtn.hidden = true;
        }

        const feedback = document.createElement('p');
        feedback.className = 'feedback-dialog-comment';
        feedback.textContent = review.comment;

        heading.append(name, ratingLabel, modBtn);
        item.append(heading, feedback);
        return item;
      }));
    }
    feedbackDialog.showModal();
  });
});

feedbackDialogClose.addEventListener('click', () => feedbackDialog.close());
feedbackDialog.addEventListener('click', e => { if (e.target === feedbackDialog) feedbackDialog.close(); });

const addGalleryPhotoButton = document.getElementById('addGalleryPhoto');
const galleryDialog = document.getElementById('galleryDialog');
const galleryDialogClose = document.getElementById('galleryDialogClose');
const galleryDialogCancel = document.getElementById('galleryDialogCancel');
const galleryDialogSave = document.getElementById('galleryDialogSave');
const galleryTitleInput = document.getElementById('galleryTitle');
const galleryFileInput = document.getElementById('galleryFile');
const galleryFormStatus = document.getElementById('galleryFormStatus');

const GALLERY_PAGE_SIZE = 18;
let galleryPage = 1;
let galleryTotal = 0;
let galleryLoadedInitial = false;

function renderPortfolioGallerySkeleton() {
  const grid = document.getElementById('galleryGrid');
  if (!grid) return;
  grid.innerHTML = Array.from({ length: 6 }, () =>
    '<article class="gallery-card" aria-hidden="true">' +
      '<div class="oa-skel" style="width:100%;height:138px;border-radius:10px;"></div>' +
      '<div class="gallery-caption"><div class="oa-skel" style="width:70%;height:14px;"></div><div class="oa-skel" style="width:45%;height:26px;margin-top:6px;border-radius:8px;"></div></div>' +
    '</article>'
  ).join('');
}

function updateGalleryPagination(totalCount) {
  galleryTotal = Math.max(0, Number(totalCount) || 0);
  const totalPages = Math.max(1, Math.ceil(galleryTotal / GALLERY_PAGE_SIZE));
  if (galleryPage > totalPages) galleryPage = totalPages;
  const bar = document.getElementById('galleryPagination');
  const prevBtn = document.getElementById('galleryPrevBtn');
  const nextBtn = document.getElementById('galleryNextBtn');
  const info = document.getElementById('galleryPageInfo');
  if (!bar) return;
  bar.hidden = galleryTotal <= GALLERY_PAGE_SIZE;
  if (info) {
    info.textContent = `Page ${galleryPage} of ${totalPages} · ${galleryTotal} photo${galleryTotal === 1 ? '' : 's'}`;
  }
  if (prevBtn) prevBtn.disabled = galleryPage <= 1;
  if (nextBtn) nextBtn.disabled = galleryPage >= totalPages;
}

async function loadPortfolioGalleryPage(nextPage) {
  const totalPages = Math.max(1, Math.ceil(galleryTotal / GALLERY_PAGE_SIZE));
  galleryPage = Math.max(1, Math.min(totalPages, Number(nextPage) || 1));
  renderPortfolioGallerySkeleton();
  try {
    const res = await window.ownerAdminApi.getPortfolioImages(GALLERY_PAGE_SIZE, (galleryPage - 1) * GALLERY_PAGE_SIZE);
    const items = Array.isArray(res.items) ? res.items : [];
    renderPortfolioGallery(items, res.total ?? items.length);
    const grid = document.getElementById('galleryGrid');
    if (grid) grid.scrollTop = 0;
  } catch (err) {
    const grid = document.getElementById('galleryGrid');
    if (grid) {
      grid.innerHTML = `<p role="alert" style="color:#a61d24;">Error loading portfolio images: ${String(err.message || 'Connection failed').replace(/[<>&]/g, '')}</p>`;
    }
  }
}

document.getElementById('galleryPrevBtn')?.addEventListener('click', () => {
  if (galleryPage > 1) loadPortfolioGalleryPage(galleryPage - 1);
});
document.getElementById('galleryNextBtn')?.addEventListener('click', () => {
  const totalPages = Math.max(1, Math.ceil(galleryTotal / GALLERY_PAGE_SIZE));
  if (galleryPage < totalPages) loadPortfolioGalleryPage(galleryPage + 1);
});

function buildPortfolioGalleryCard(img) {
  const card = document.createElement('article');
  card.className = 'gallery-card';
  card.dataset.portfolioId = String(img.id);
  const thumbnail = document.createElement('div');
  thumbnail.className = 'gallery-thumb';
  const image = document.createElement('img');
  const rawUrl = img.imageUrl || `/portfolio-images/${img.id}/image`;
  image.src = /^\/portfolio-images\//i.test(rawUrl) ? `/api/v1${rawUrl}` : rawUrl;
  image.alt = img.title || 'Portfolio photo';
  image.loading = 'lazy';
  image.decoding = 'async';
  const caption = document.createElement('div');
  caption.className = 'gallery-caption';
  const captionTitle = document.createElement('div');
  captionTitle.className = 'strong';
  captionTitle.textContent = img.title || 'Untitled';
  const deleteBtn = document.createElement('button');
  deleteBtn.type = 'button';
  deleteBtn.className = 'btn btn-outline btn-sm';
  deleteBtn.textContent = 'Delete';
  deleteBtn.style.marginTop = '6px';
  deleteBtn.addEventListener('click', async () => {
    if (!confirm('Delete this portfolio photo from the storefront?')) return;
    deleteBtn.disabled = true;
    try {
      await window.ownerAdminApi.deletePortfolioImage(img.id);
      await loadPortfolioGalleryPage(galleryPage);
    } catch (err) {
      alert(err.message || 'Could not delete portfolio photo.');
      deleteBtn.disabled = false;
    }
  });
  thumbnail.append(image);
  caption.append(captionTitle, deleteBtn);
  card.append(thumbnail, caption);
  return card;
}

function renderPortfolioGallery(images, totalCount) {
  const grid = document.getElementById('galleryGrid');
  if (!grid) return;
  galleryLoadedInitial = true;
  const list = Array.isArray(images) ? images : [];
  updateGalleryPagination(totalCount !== undefined ? totalCount : list.length);
  if (!list.length) {
    grid.innerHTML = '<p class="muted">No portfolio photos uploaded yet. Click "+ Add Photo" to publish to the storefront gallery.</p>';
    return;
  }
  grid.replaceChildren(...list.map(buildPortfolioGalleryCard));
}

addGalleryPhotoButton.addEventListener('click', () => {
  galleryTitleInput.value = '';
  galleryFileInput.value = '';
  galleryFormStatus.textContent = '';
  galleryDialog.showModal();
});

galleryDialogClose.addEventListener('click', () => galleryDialog.close());
galleryDialogCancel.addEventListener('click', () => galleryDialog.close());
galleryDialogSave.addEventListener('click', async () => {
  const title = galleryTitleInput.value.trim();
  const file = galleryFileInput.files[0];
  if (!title) {
    galleryFormStatus.textContent = 'Enter a photo title.';
    galleryTitleInput.focus();
    return;
  }
  if (!file) {
    galleryFormStatus.textContent = 'Choose a photo to upload.';
    galleryFileInput.focus();
    return;
  }
  const optimizer = window.angelizImageOptimizer;
  const isImg = optimizer ? optimizer.isImageFile(file) : String(file.type || '').startsWith('image/');
  if (!isImg) {
    galleryFormStatus.textContent = 'Choose a valid image file.';
    galleryFileInput.focus();
    return;
  }

  galleryDialogSave.disabled = true;
  galleryFormStatus.textContent = 'Optimizing & uploading photo…';
  try {
    const uploadFile = optimizer
      ? await optimizer.optimizeToFile(file, { maxDimension: 1600, maxBytes: 900 * 1024, quality: 0.84 })
      : file;
    const formData = new FormData();
    formData.append('title', title);
    formData.append('image', uploadFile);
    await window.ownerAdminApi.uploadPortfolioImage(formData);
    galleryDialog.close();
    galleryLoadedInitial = false;
    await loadDashboardFromDb();
  } catch (err) {
    galleryFormStatus.textContent = err.message || 'Could not upload photo.';
  } finally {
    galleryDialogSave.disabled = false;
  }
});

const BIR_TAX_RATE = 0.02;
let latestReceivedOrders = [];
let latestReceivedBookings = [];

function formatDashPeso(val) {
  const sym = window.angelizCurrencySymbol || '₱';
  return `${sym}${(Number(val) || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function renderQuarterlyTaxCard() {
  const grid = document.getElementById('quarterlyTaxGrid');
  const yearSel = document.getElementById('quarterlyTaxYear');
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
      val.textContent = formatDashPeso(amt);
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
    totalVal.textContent = formatDashPeso(qTotal);
    totalRow.append(totalLbl, totalVal);

    const taxRow = document.createElement('div');
    taxRow.className = 'quarter-row is-tax';
    const taxLbl = document.createElement('span');
    taxLbl.className = 'quarter-row-label';
    taxLbl.textContent = 'BIR Tax (2%)';
    const taxVal = document.createElement('span');
    taxVal.className = 'quarter-row-val';
    taxVal.textContent = formatDashPeso(qTotal * BIR_TAX_RATE);
    taxRow.append(taxLbl, taxVal);

    col.append(totalRow, taxRow);
    return col;
  }));
}

document.getElementById('quarterlyTaxYear')?.addEventListener('change', renderQuarterlyTaxCard);

async function loadDashboardFromDb() {
  if (!window.ownerAdminApi) return;
  try {
    const settled = await Promise.allSettled([
      window.ownerAdminApi.getOrdersAndBookings(),
      window.ownerAdminApi.getCustomers(),
      window.ownerAdminApi.getPromotions(),
      window.ownerAdminApi.getFeedback(),
      window.ownerAdminApi.getInventoryLots(),
      galleryLoadedInitial
        ? Promise.resolve(null)
        : window.ownerAdminApi.getPortfolioImages(GALLERY_PAGE_SIZE, (galleryPage - 1) * GALLERY_PAGE_SIZE),
      window.ownerAdminApi.getBranches(),
    ]);
    const valOr = (res, fallback) => (res && res.status === 'fulfilled' && res.value !== undefined ? res.value : fallback);
    const [sOrders, sCust, sPromos, sFb, sLots, sGallery, sBranches] = settled;
    const allFailed = settled.every(s => s.status === 'rejected');
    if (allFailed) throw sOrders.reason || new Error('Connection failed');
    const ordersRes = valOr(sOrders, {});
    const customersRes = valOr(sCust, {});
    const promosRes = valOr(sPromos, {});
    const feedbackRes = valOr(sFb, {});
    const lotsRes = valOr(sLots, {});
    const galleryRes = valOr(sGallery, null);
    const branchesRes = valOr(sBranches, {});
    const lotsFailed = sLots.status === 'rejected';
    const galleryFailed = !galleryLoadedInitial && sGallery.status === 'rejected';

    const orders = Array.isArray(ordersRes.orders) ? ordersRes.orders : [];
    const customers = Array.isArray(customersRes.items) ? customersRes.items : [];
    const promos = Array.isArray(promosRes.items) ? promosRes.items : [];
    const feedback = Array.isArray(feedbackRes.items) ? feedbackRes.items : [];
    const lots = Array.isArray(lotsRes.items) ? lotsRes.items : [];
    const portfolio = galleryRes && Array.isArray(galleryRes.items) ? galleryRes.items : null;
    const branches = Array.isArray(branchesRes.items) ? branchesRes.items : [];

    const isReceivedSaleOrder = o => {
      const st = String(o.status || '').toLowerCase();
      const prodSt = String(o.productionStatus || '').toLowerCase();
      const paySt = String(o.paymentStatus || '').toLowerCase();
      if (st === 'cancelled' || prodSt === 'cancelled' || paySt === 'refunded' || paySt === 'failed') return false;
      return st === 'completed' || prodSt === 'completed' || paySt === 'paid' || paySt === 'completed';
    };
    const isReceivedSaleBooking = b => {
      const st = String(b.status || '').toLowerCase();
      const bSt = String(b.bookingStatus || '').toLowerCase();
      const paySt = String(b.paymentStatus || '').toLowerCase();
      if (st === 'cancelled' || bSt === 'cancelled' || paySt === 'refunded' || paySt === 'failed') return false;
      return st === 'completed' || bSt === 'completed' || paySt === 'paid' || paySt === 'completed';
    };
    const bookings = Array.isArray(ordersRes.bookings) ? ordersRes.bookings : [];
    const receivedOrders = orders.filter(isReceivedSaleOrder);
    const receivedBookings = bookings.filter(isReceivedSaleBooking);
    latestReceivedOrders = receivedOrders;
    latestReceivedBookings = receivedBookings;

    const totalSales = receivedOrders.reduce((sum, o) => sum + (Number(o.totalAmount) || 0), 0)
      + receivedBookings.reduce((sum, b) => sum + (Number(b.confirmedPrice ?? b.total ?? 0) || 0), 0);
    const birTaxedSales = totalSales * (1 - BIR_TAX_RATE);
    const nowMs = Date.now();
    const activePromos = promos.filter(p => {
      if (p.isActive === false) return false;
      if (p.startDate && new Date(p.startDate).getTime() > nowMs) return false;
      if (p.endDate && new Date(p.endDate).getTime() < nowMs) return false;
      return true;
    });
    const topCustomers = customers.filter(c => Number(c.orderCount || 0) > 0).length;

    const elSalesBeforeTax = document.getElementById('dashTotalSalesBeforeTax');
    const elSalesTaxed = document.getElementById('dashTotalSalesTaxed');
    const elSalesDelta = document.getElementById('dashTotalSalesDelta');
    const elOrders = document.getElementById('dashTotalOrders');
    const elTopCust = document.getElementById('dashTopCustomers');
    const elPromos = document.getElementById('dashActivePromos');
    if (elSalesBeforeTax) elSalesBeforeTax.textContent = formatDashPeso(totalSales);
    if (elSalesTaxed) elSalesTaxed.textContent = formatDashPeso(birTaxedSales);
    if (elSalesDelta) elSalesDelta.textContent = 'Overall sales · 2% BIR tax';
    renderQuarterlyTaxCard();
    if (elOrders) elOrders.textContent = (orders.length + bookings.length).toLocaleString();
    if (elTopCust) elTopCust.textContent = String(topCustomers);
    if (elPromos) {
      const affectedSet = new Set();
      activePromos.forEach(p => {
        const raw = String(p.appliesTo || p.description || '').replace(/^applies to:\s*/i, '');
        raw.split(',').map(s => s.trim()).filter(Boolean).forEach(item => affectedSet.add(item));
      });
      const affectedList = [...affectedSet];
      if (!affectedList.length) {
        elPromos.textContent = 'None';
      } else {
        elPromos.innerHTML = affectedList.map(item =>
          `<span class="badge badge-teal" style="margin:2px 4px 2px 0;font-size:11px;">${escSalesText(item)}</span>`
        ).join('');
      }
    }

    [1, 2, 3, 4, 5].forEach(r => { feedbackSamples[r] = []; });
    let ratingSum = 0;
    feedback.forEach(item => {
      const r = Math.max(1, Math.min(5, Math.round(Number(item.rating) || 0)));
      if (r >= 1 && r <= 5) {
        ratingSum += r;
        feedbackSamples[r].push({
          id: item.id,
          status: item.status || 'new',
          name: item.customer?.name || item.customerName || 'Customer',
          comment: item.message || item.comment || ''
        });
      }
    });
    const maxCount = Math.max(1, ...[1, 2, 3, 4, 5].map(r => feedbackSamples[r].length));
    document.querySelectorAll('.fb-bar').forEach(bar => {
      const r = Number(bar.dataset.feedbackRating);
      const count = (feedbackSamples[r] || []).length;
      bar.dataset.reviewCount = String(count);
      bar.textContent = String(count);
      bar.style.height = `${Math.max(4, Math.round((count / maxCount) * 100))}%`;
      bar.setAttribute('aria-label', `View feedback for ${r}-star rating, ${count} reviews`);
    });
    const fbSub = document.getElementById('dashFeedbackSub');
    const fbAvg = document.getElementById('dashFeedbackAvg');
    if (fbSub) fbSub.textContent = `Based on ${feedback.length} review${feedback.length === 1 ? '' : 's'} received`;
    if (fbAvg) fbAvg.textContent = feedback.length ? `${(ratingSum / feedback.length).toFixed(1)} / 5.0` : '0.0 / 5.0';

    const expBody = document.getElementById('expiringSoonRows');
    if (expBody) {
      const branchById = new Map(branches.map(b => [b.id, b.name]));
      const todayLocal = new Date();
      const todayLocalMs = new Date(todayLocal.getFullYear(), todayLocal.getMonth(), todayLocal.getDate()).getTime();
      const parseLocalDateMs = raw => {
        const s = String(raw || '').slice(0, 10);
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
        if (!m) return NaN;
        return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
      };
      const soonLots = lots
        .filter(l => l.expiresAt && Number(l.quantity || 0) > 0)
        .map(l => {
          const expMs = parseLocalDateMs(l.expiresAt);
          return { ...l, daysLeft: Number.isFinite(expMs) ? Math.round((expMs - todayLocalMs) / 86400000) : 999 };
        })
        .filter(l => l.daysLeft <= 1)
        .sort((a, b) => a.daysLeft - b.daysLeft)
        .slice(0, 8);
      if (lotsFailed) {
        expBody.innerHTML = `<tr><td colspan="4" role="alert" style="color:#a61d24;">Could not load expiring inventory lots.</td></tr>`;
      } else if (!soonLots.length) {
        expBody.innerHTML = '<tr><td colspan="4" class="muted">No inventory lots expiring within 1 day.</td></tr>';
      } else {
        expBody.replaceChildren(...soonLots.map(l => {
          const tr = document.createElement('tr');
          const expLabel = l.daysLeft <= 0 ? 'Expired / Today' : l.daysLeft === 1 ? 'Tomorrow' : `In ${l.daysLeft} days`;
          [l.product?.name || `Product #${l.productId}`, branchById.get(l.branchId) || `Branch #${l.branchId}`, expLabel, String(l.quantity)].forEach((txt, i) => {
            const td = document.createElement('td');
            if (i === 0) td.className = 'strong';
            td.textContent = txt;
            tr.append(td);
          });
          return tr;
        }));
      }
    }

    if (galleryFailed) {
      const grid = document.getElementById('galleryGrid');
      if (grid) {
        grid.innerHTML = `<p role="alert" style="color:#a61d24;">Error loading portfolio images: ${String(sGallery.reason?.message || 'Connection failed').replace(/[<>&]/g, '')}</p>`;
      }
    } else if (portfolio !== null) {
      renderPortfolioGallery(portfolio, galleryRes.total ?? portfolio.length);
    }

    const emptyArr = len => Array.from({ length: len }, () => 0);
    dashboardBranches = branches.map(b => ({
      id: String(b.id),
      name: b.name || `Branch #${b.id}`
    }));
    if (activeBranch && !dashboardBranches.some(b => b.id === activeBranch)) {
      activeBranch = null;
    }
    const branchIdSet = new Set(dashboardBranches.map(b => b.id));
    Object.keys(salesData).forEach(period => {
      const len = salesData[period].labels.length;
      const nextByBranch = {};
      dashboardBranches.forEach(b => {
        nextByBranch[b.id] = { website: emptyArr(len), pos: emptyArr(len) };
      });
      salesData[period].byBranch = nextByBranch;
    });
    const fallbackBranchId = dashboardBranches[0]?.id || null;
    const resolveBranchBucket = rawBranchId => {
      const idStr = rawBranchId != null ? String(rawBranchId) : '';
      if (idStr && branchIdSet.has(idStr)) return idStr;
      return fallbackBranchId;
    };
    const nowDate = new Date();
    const todayStartMs = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate()).getTime();
    const weekStartMs = todayStartMs - ((nowDate.getDay() + 6) % 7) * 86400000;
    const curYear = nowDate.getFullYear();
    receivedOrders.forEach(o => {
      const d = new Date(o.createdAt || o.orderDate || Date.now());
      if (Number.isNaN(d.getTime())) return;
      const bucket = resolveBranchBucket(o.branchId);
      if (!bucket) return;
      const amt = Number(o.totalAmount) || 0;
      const chRaw = String(o.channel || 'website').toLowerCase();
      const ch = chRaw === 'pos' ? 'pos' : 'website';
      if (d.getTime() >= weekStartMs) {
        const dow = (d.getDay() + 6) % 7;
        salesData.weekly.byBranch[bucket][ch][dow] += amt;
      }
      if (d.getFullYear() === curYear) {
        const monthIdx = d.getMonth();
        if (salesData.monthly.byBranch[bucket][ch][monthIdx] !== undefined) {
          salesData.monthly.byBranch[bucket][ch][monthIdx] += amt;
        }
      }
      const yearIdx = salesData.yearly.labels.indexOf(String(d.getFullYear()));
      if (yearIdx >= 0 && salesData.yearly.byBranch[bucket][ch][yearIdx] !== undefined) {
        salesData.yearly.byBranch[bucket][ch][yearIdx] += amt;
      }
    });
    receivedBookings.forEach(b => {
      const d = new Date(b.createdAt || b.eventDate || Date.now());
      if (Number.isNaN(d.getTime())) return;
      const bucket = resolveBranchBucket(b.branchId);
      if (!bucket) return;
      const amt = Number(b.confirmedPrice ?? b.total ?? 0) || 0;
      if (d.getTime() >= weekStartMs) {
        const dow = (d.getDay() + 6) % 7;
        salesData.weekly.byBranch[bucket].website[dow] += amt;
      }
      if (d.getFullYear() === curYear) {
        const monthIdx = d.getMonth();
        if (salesData.monthly.byBranch[bucket].website[monthIdx] !== undefined) {
          salesData.monthly.byBranch[bucket].website[monthIdx] += amt;
        }
      }
      const yearIdx = salesData.yearly.labels.indexOf(String(d.getFullYear()));
      if (yearIdx >= 0 && salesData.yearly.byBranch[bucket].website[yearIdx] !== undefined) {
        salesData.yearly.byBranch[bucket].website[yearIdx] += amt;
      }
    });
    renderSales(currentPeriod);
  } catch (err) {
    const expBody = document.getElementById('expiringSoonRows');
    if (expBody && !galleryLoadedInitial) {
      expBody.innerHTML = `<tr><td colspan="4" role="alert" style="color:#a61d24;">Error loading dashboard data: ${String(err.message || 'Connection failed').replace(/[<>&]/g, '')}</td></tr>`;
    }
    const grid = document.getElementById('galleryGrid');
    if (grid && !galleryLoadedInitial) {
      grid.innerHTML = `<p role="alert" style="color:#a61d24;">Error loading portfolio images: ${String(err.message || 'Connection failed').replace(/[<>&]/g, '')}</p>`;
    }
  }
}

window.refreshOwnerDashboard = loadDashboardFromDb;
loadDashboardFromDb();

function downloadCsvFile(filename, rows) {
  const escCsv = val => {
    let s = String(val ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = rows.map(r => r.map(escCsv).join(',')).join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const exportDashboardBtn = document.getElementById('exportDashboardReportBtn');
if (exportDashboardBtn) {
  exportDashboardBtn.addEventListener('click', async () => {
    exportDashboardBtn.disabled = true;
    try {
      const [productsRes, packagesRes, ordersRes, promosRes] = await Promise.all([
        window.ownerAdminApi.getProducts(),
        window.ownerAdminApi.getPackages(),
        window.ownerAdminApi.getOrdersAndBookings(),
        window.ownerAdminApi.getPromotions()
      ]);
      const products = Array.isArray(productsRes.items) ? productsRes.items : [];
      const packages = Array.isArray(packagesRes.items) ? packagesRes.items : [];
      const orders = Array.isArray(ordersRes.orders) ? ordersRes.orders : [];
      const promos = Array.isArray(promosRes.items) ? promosRes.items : [];

      const rows = [
        ['SECTION', 'NAME', 'CATEGORY / TYPE', 'PRICE / DISCOUNT', 'UNITS SOLD', 'STATUS'],
        ...products.map(p => [
          'Product',
          p.name || '',
          p.subCategory || p.category || 'Catalog',
          Number(p.basePrice || 0).toFixed(2),
          '',
          p.isActive === false ? 'Inactive' : 'Active'
        ]),
        ...packages.map(pkg => [
          'Service / Package',
          pkg.title || pkg.name || '',
          pkg.category || 'Package',
          pkg.bookingOnly ? 'Booking Only' : Number(pkg.price || 0).toFixed(2),
          '',
          pkg.isActive === false ? 'Inactive' : 'Active'
        ])
      ];

      const topMap = new Map();
      orders.filter(o => {
        const st = String(o.status || '').toLowerCase();
        const prodSt = String(o.productionStatus || '').toLowerCase();
        const paySt = String(o.paymentStatus || '').toLowerCase();
        if (st === 'cancelled' || prodSt === 'cancelled' || paySt === 'refunded' || paySt === 'failed') return false;
        return st === 'completed' || prodSt === 'completed' || paySt === 'paid' || paySt === 'completed';
      }).forEach(o => {
        (o.items || []).forEach(it => {
          const name = it.product?.name || (it.customCakeRequest ? `Custom Cake (${it.customCakeRequest.occasion || 'Bespoke'})` : 'Menu Item');
          const cur = topMap.get(name) || { name, units: 0, totalSales: 0 };
          cur.units += Number(it.quantity || 1);
          cur.totalSales += Number(it.subtotal || it.pricePerUnit || 0);
          topMap.set(name, cur);
        });
      });
      const topProducts = [...topMap.values()].sort((a, b) => b.units - a.units || b.totalSales - a.totalSales).slice(0, 15);
      rows.push([]);
      rows.push(['TOP PRODUCTS', 'NAME', 'TOTAL SALES', '', 'UNITS SOLD', 'STATUS']);
      topProducts.forEach(tp => {
        rows.push(['Top Product', tp.name, tp.totalSales.toFixed(2), '', String(tp.units), 'Active']);
      });

      rows.push([]);
      rows.push(['PROMOTIONS', 'NAME', 'APPLIES TO', 'DISCOUNT (%)', 'PERIOD', 'STATUS']);
      promos.forEach(pr => {
        const start = pr.startDate ? String(pr.startDate).slice(0, 10) : '';
        const end = pr.endDate ? String(pr.endDate).slice(0, 10) : '';
        rows.push([
          'Promotion',
          pr.name || pr.code || '',
          pr.description || 'All Offerings',
          `${Number(pr.discountValue ?? 0)}%`,
          start && end ? `${start} to ${end}` : '',
          pr.isActive === false ? 'Inactive' : 'Active'
        ]);
      });

      downloadCsvFile(`angeliz-dashboard-report-${new Date().toISOString().slice(0, 10)}.csv`, rows);
    } catch (err) {
      alert(err.message || 'Could not export dashboard report.');
    } finally {
      exportDashboardBtn.disabled = false;
    }
  });
}
