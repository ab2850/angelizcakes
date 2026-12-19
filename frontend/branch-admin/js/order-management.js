(function(){
  'use strict';

  const $  = (s, r=document) => r.querySelector(s);
  const $$ = (s, r=document) => Array.from(r.querySelectorAll(s));

  const esc = v => String(v==null?'':v).replace(/[&<>"']/g, c => (
    {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]
  ));

  function fmtDate(v){
    if(!v) return '';
    const d = new Date(v + 'T00:00:00');
    if(isNaN(d.getTime())) return v;
    return d.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'});
  }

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
    }, 3800);
  }

  const bookingRows = $('#bookingRows');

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

  const q = $('#ordSearch');
  const s = $('#ordStatus');
  const payFilter = $('#ordPayment');
  const p = $('#ordPeriod');
  const orderDetailsSections = $('#orderDetailsSections');

  const BRANCH_ORDER_FILTERS_KEY = 'angeliz_branch_order_filters';
  function restoreBranchFilters() {
    try {
      const raw = sessionStorage.getItem(BRANCH_ORDER_FILTERS_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw) || {};
      if (q && typeof saved.search === 'string') q.value = saved.search;
      if (p && typeof saved.period === 'string') p.value = saved.period;
      if (payFilter && typeof saved.payment === 'string') payFilter.value = saved.payment;
      if (s && typeof saved.status === 'string') s.value = saved.status;
    } catch (_) {}
  }
  function persistBranchFilters() {
    try {
      sessionStorage.setItem(BRANCH_ORDER_FILTERS_KEY, JSON.stringify({
        search: String(q?.value || ''),
        period: String(p?.value || ''),
        payment: String(payFilter?.value || ''),
        status: String(s?.value || '')
      }));
    } catch (_) {}
  }
  restoreBranchFilters();

  let backendOrders = [];
  let backendBookings = [];

  function formatDateValue(value) {
    if (!value) return 'Not provided';
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return String(value);
    return parsed.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function createOrderDetailCard(title, fields) {
    const card = document.createElement('section');
    card.className = 'storefront-order-card';
    const heading = document.createElement('h3');
    heading.textContent = title;
    card.append(heading);
    const list = document.createElement('dl');
    list.className = 'storefront-order-fields';
    fields.forEach(field => {
      const row = document.createElement('div');
      const label = document.createElement('dt');
      const value = document.createElement('dd');
      label.textContent = field.label;
      value.textContent = field.value || 'Not provided';
      row.append(label, value);
      list.append(row);
    });
    card.append(list);
    return card;
  }

  function formatOrderTypeLabel(rawType, rawChannel) {
    const raw = String(rawType || rawChannel || 'Website Order').trim();
    const lc = raw.toLowerCase();
    if (lc === 'menu' || lc === 'product') return 'Menu';
    if (lc === 'custom-cake' || lc === 'custom_cake' || lc === 'custom') return 'Custom Cake';
    if (lc === 'pos' || lc === 'walk-in' || lc === 'walk_in') return 'POS';
    if (lc === 'package' || lc === 'catering') return 'Package';
    return raw.charAt(0).toUpperCase() + raw.slice(1);
  }

  function renderBranchOrderDetails(order) {
    const orderNum = order.orderNumber || `#ORD-${order.id}`;
    const customerName = order.customer?.name || 'Customer';
    const orderTypeLabel = formatOrderTypeLabel(order.orderType, order.channel);
    $('#orderDetailsTitle').textContent = `Order ${orderNum}`;
    $('#orderDetailsSubtitle').textContent = `${customerName} · ${orderTypeLabel}`;

    const combineUniqueNotes = (...values) => {
      const seen = new Set();
      return values.map(v => String(v || '').trim()).filter(t => {
        if (!t) return false;
        const k = t.toLowerCase();
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      }).join(' | ');
    };

    orderDetailsSections.replaceChildren();
    orderDetailsSections.append(createOrderDetailCard('Order Summary', [
      { label: 'Order #', value: orderNum },
      ...(order.referenceNumber && order.referenceNumber !== orderNum ? [{ label: 'Reference #', value: order.referenceNumber }] : []),
      { label: 'Order Type', value: orderTypeLabel },
      { label: 'Status', value: order.productionStatus || order.status || 'Preparing' },
      { label: 'Payment Status', value: formatBranchPaymentLabel(order.paymentStatus) },
      ...(order.paymentMethod ? [{ label: 'Payment Method', value: order.paymentMethod }] : []),
      { label: 'Ordered On', value: formatDateValue(order.createdAt) }
    ]));

    const items = Array.isArray(order.items) ? order.items : [];
    const customItem = items.find(i => i.customCakeRequest)?.customCakeRequest || null;

    orderDetailsSections.append(createOrderDetailCard('Customer Information', [
      { label: 'Full Name', value: customItem?.contactName || customerName },
      { label: 'Email', value: customItem?.contactEmail || order.customer?.email || 'Not provided' },
      { label: 'Phone', value: customItem?.contactPhone || order.customer?.phone || 'Not provided' }
    ]));
    if (items.length) {
      const formatListField = val => {
        if (val == null) return '';
        if (Array.isArray(val)) return val.map(v => String(v || '').trim()).filter(Boolean).join(', ');
        if (typeof val === 'object') {
          return Object.entries(val)
            .filter(([, v]) => v != null && String(v).trim())
            .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`)
            .join(' · ');
        }
        return String(val).trim();
      };
      const formatCustomizations = raw => {
        if (!raw) return '';
        if (typeof raw === 'string') {
          const trimmed = raw.trim();
          if (!trimmed) return '';
          if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
            try {
              return formatListField(JSON.parse(trimmed));
            } catch (_) {
              return trimmed;
            }
          }
          return trimmed;
        }
        return formatListField(raw);
      };

      const itemFields = [];
      items.forEach((item, idx) => {
        const prod = item.product || null;
        const baseName = prod?.name || (item.customCakeRequest ? `Custom Cake (${item.customCakeRequest.occasion})` : `Item #${idx + 1}`);
        const qty = Number(item.quantity || 1);
        const unitPrice = Number(item.pricePerUnit ?? prod?.basePrice ?? item.subtotal ?? 0);
        const prefix = items.length > 1 ? `Item ${idx + 1} · ` : '';
        itemFields.push({
          label: `${prefix}Product`,
          value: baseName
        });
        itemFields.push({
          label: `${prefix}Quantity & Price`,
          value: `${qty} × ${fmtMoney(unitPrice)} = ${fmtMoney(item.subtotal)}`
        });
        if (prod?.sku) {
          itemFields.push({ label: `${prefix}SKU`, value: prod.sku });
        }
        const categoryParts = [prod?.category, prod?.subCategory, prod?.tag]
          .map(v => String(v || '').trim())
          .filter((v, i, arr) => v && arr.findIndex(x => x.toLowerCase() === v.toLowerCase()) === i);
        if (categoryParts.length) {
          itemFields.push({ label: `${prefix}Category`, value: categoryParts.join(' · ') });
        }
        const customText = formatCustomizations(item.customizations);
        if (customText) {
          itemFields.push({ label: `${prefix}Selected Option / Flavor`, value: customText });
        }
        if (prod?.description && String(prod.description).trim()) {
          itemFields.push({ label: `${prefix}Description / Specs`, value: String(prod.description).trim() });
        }
        const classificationText = formatListField(prod?.classification);
        if (classificationText) {
          itemFields.push({ label: `${prefix}Classification`, value: classificationText });
        }
        const flavorsText = formatListField(prod?.flavors);
        if (flavorsText) {
          itemFields.push({ label: `${prefix}Flavors`, value: flavorsText });
        }
        const ingredientsText = formatListField(prod?.ingredients);
        if (ingredientsText) {
          itemFields.push({ label: `${prefix}Ingredients`, value: ingredientsText });
        }
        const allergensText = String(prod?.allergens || '').trim();
        if (allergensText && allergensText.toLowerCase() !== ingredientsText.trim().toLowerCase()) {
          itemFields.push({ label: `${prefix}Allergens`, value: allergensText });
        }
      });
      orderDetailsSections.append(createOrderDetailCard('Order Items', itemFields));

      if (customItem) {
        const rawStepNotes = (customItem.stepNotes && typeof customItem.stepNotes === 'object') ? customItem.stepNotes : {};
        const cakeShapeValue = String(rawStepNotes['Cake Shape'] || '').trim();
        const stepNotesText = Object.entries(rawStepNotes)
          .filter(([k, v]) => k !== 'Cake Shape' && String(v || '').trim())
          .map(([k, v]) => `${k}: ${v}`)
          .join(' | ');
        const addOnsText = Array.isArray(customItem.addOns)
          ? customItem.addOns.filter(Boolean).join(', ')
          : String(customItem.addOns || '').trim();
        const tierDimsText = Array.isArray(customItem.tierDimensions) && customItem.tierDimensions.length
          ? customItem.tierDimensions.map((td, i) => {
              const tNum = td?.tier || (i + 1);
              const tPrefix = `Tier ${tNum}${tNum === 1 ? ' (Bottom)' : ''}`;
              if (td?.label) return `${tPrefix}: ${td.label}`;
              const parts = [
                td?.length ? `L ${td.length}"` : '',
                td?.width ? `W ${td.width}"` : '',
                td?.height ? `H ${td.height}"` : ''
              ].filter(Boolean);
              return parts.length ? `${tPrefix}: ${parts.join(' × ')}` : '';
            }).filter(Boolean).join(' | ')
          : '';
        const sizeVal = customItem.size || 'Standard';
        const showLayers = Boolean(customItem.layers && customItem.layers !== sizeVal);
        const showTiers = Boolean(customItem.tiers && customItem.tiers !== sizeVal);
        orderDetailsSections.append(createOrderDetailCard('Custom Cake Details', [
          { label: 'Occasion', value: customItem.occasion || 'Not provided' },
          { label: 'Theme & Color', value: customItem.theme || 'Not provided' },
          { label: 'Structure', value: customItem.structureType || 'Tier' },
          ...(cakeShapeValue ? [{ label: 'Cake Shape', value: cakeShapeValue }] : []),
          ...(showLayers ? [{ label: 'Layers', value: customItem.layers }] : []),
          ...(showTiers ? [{ label: 'Tiers', value: customItem.tiers }] : []),
          { label: 'Size / Dimensions', value: sizeVal },
          ...(tierDimsText ? [{ label: 'Tier Breakdown', value: tierDimsText }] : []),
          { label: 'Flavor', value: customItem.flavor || 'Standard' },
          { label: 'Base Frosting', value: customItem.baseFrosting || customItem.frosting || 'Standard' },
          { label: 'Outer Finish', value: customItem.outerFinish || 'Standard' },
          { label: 'Add-ons', value: addOnsText || 'None' },
          { label: 'Dedication', value: customItem.dedication || 'None' },
          ...(stepNotesText ? [{ label: 'Additional Step Notes', value: stepNotesText }] : []),
          ...(customItem.notes ? [{ label: 'Special Notes', value: customItem.notes }] : [])
        ]));

        const refImgs = Array.isArray(customItem.referenceImages) ? customItem.referenceImages : [];
        if (refImgs.length) {
          const refCard = document.createElement('section');
          refCard.className = 'storefront-order-card storefront-order-custom-preview';
          const refHeading = document.createElement('h3');
          refHeading.textContent = 'Customer Reference Images';
          const refGallery = document.createElement('div');
          refGallery.className = 'storefront-order-reference-gallery';
          refImgs.forEach((img, idx) => {
            const src = img.imageUrl || (img.id ? `/api/v1/admin/custom-cake-reference-images/${img.id}/image` : '');
            if (!src) return;
            const imgEl = document.createElement('img');
            imgEl.src = src;
            imgEl.alt = img.fileName || `Reference image ${idx + 1}`;
            imgEl.loading = 'lazy';
            imgEl.addEventListener('error', () => imgEl.remove(), { once: true });
            refGallery.append(imgEl);
          });
          if (refGallery.childElementCount) {
            refCard.append(refHeading, refGallery);
            orderDetailsSections.append(refCard);
          }
        }
      }
    }

    const INTERNAL_RETOUCH_KEYS = new Set([
      'estimatedBase', 'deliveryFee', 'depositRequired', 'depositPaid', 'depositPaidAt',
      'depositPaymentRef', 'depositSessionId', 'lastCheckoutSessionId', 'pendingPaymentStage', 'balancePaid', 'balancePaidAt',
      'balancePaymentRef', 'balancePaymentMethod', 'priceChangeNote', 'priceConfirmed',
      'estimatedArrivalTime', 'paymongoRef', 'paymongoCheckoutId', 'paymongoPaidAt',
      'paymentMethod', 'paymentProvider', 'cashSelectedAt', 'paymentStatus', 'cancelledByCustomer'
    ]);
    if (order.retouches) {
      const retouchEntries = typeof order.retouches === 'object'
        ? Object.entries(order.retouches)
            .filter(([key, value]) => !INTERNAL_RETOUCH_KEYS.has(key) && value !== null && value !== undefined && String(value).trim() !== '')
            .map(([label, value]) => ({ label, value: String(value) }))
        : [{ label: 'Retouches', value: String(order.retouches) }];
      if (retouchEntries.length) orderDetailsSections.append(createOrderDetailCard('Cake Retouches', retouchEntries));
    }

    const deliveryFullAddress = [order.deliveryAddress, order.deliveryCity, order.deliveryPostalCode].filter(Boolean).join(', ');
    const hasGiftRecipient = Boolean(order.isForSomeoneElse || order.recipientName || order.recipientPhone || order.recipientAddress || order.giftMessage);
    orderDetailsSections.append(createOrderDetailCard('Schedule & Fulfillment', [
      { label: 'Requested Date', value: formatDateValue(order.deliveryDate) },
      { label: 'Requested Time', value: order.deliveryTime || 'Not provided' },
      { label: 'Fulfillment', value: order.isPickup ? 'Pickup' : 'Delivery' },
      ...(!order.isPickup ? [{ label: 'Delivery Address', value: deliveryFullAddress || 'Not provided' }] : []),
      ...(hasGiftRecipient ? [
        { label: 'Recipient Name', value: order.recipientName || 'Not provided' },
        ...(order.recipientPhone ? [{ label: 'Recipient Phone', value: order.recipientPhone }] : []),
        ...(order.recipientAddress ? [{ label: 'Recipient Address', value: order.recipientAddress }] : []),
        ...(order.giftMessage ? [{ label: 'Gift Message', value: order.giftMessage }] : [])
      ] : [{ label: 'Recipient', value: 'Self' }])
    ]));

    const orderNotes = combineUniqueNotes(order.specialInstructions, order.additionalInformation);
    const retouchesObj = order.retouches && typeof order.retouches === 'object' ? order.retouches : {};
    const derivedDeliveryFee = !order.isPickup
      ? Math.max(0, Math.round((Number(order.totalAmount || 0) - Math.max(0, Number(order.subtotal || 0) - Number(order.discountAmount || 0))) * 100) / 100)
      : 0;
    const fulfillmentFeeNum = Number(retouchesObj.deliveryFee || 0) > 0
      ? Number(retouchesObj.deliveryFee)
      : (Number(customItem?.fulfillmentFee || 0) > 0 ? Number(customItem.fulfillmentFee) : derivedDeliveryFee);
    const basePriceNum = Number(customItem?.selectionBasePrice ?? customItem?.sizePrice ?? 0);
    const estimatedBaseNum = Number(retouchesObj.estimatedBase || 0) > 0
      ? Number(retouchesObj.estimatedBase)
      : Math.max(0, Math.round((Number(order.subtotal || 0) - Number(order.discountAmount || 0)) * 100) / 100);
    const orderDepositReq = Number(retouchesObj.depositRequired || 0) > 0
      ? Number(retouchesObj.depositRequired)
      : (estimatedBaseNum > 0 ? Math.round(estimatedBaseNum * 0.5 * 100) / 100 : 0);
    const orderDepositPaid = Number(retouchesObj.depositPaid || 0);
    const orderPayBucket = normalizeBranchPaymentBucket(order.paymentStatus);
    const orderRemaining = orderPayBucket === 'paid'
      ? 0
      : Math.max(0, Math.round((Number(order.totalAmount || 0) - orderDepositPaid) * 100) / 100);
    const orderPriceNote = String(retouchesObj.priceChangeNote || '').trim();
    orderDetailsSections.append(createOrderDetailCard('Pricing & Notes', [
      ...(customItem ? [{ label: 'Base Price', value: basePriceNum > 0 ? fmtMoney(basePriceNum) : '---- (Owner to quote)' }] : []),
      { label: 'Subtotal', value: fmtMoney(order.subtotal) },
      ...(Number(order.discountAmount || 0) > 0 ? [{ label: 'Discount', value: `-${fmtMoney(order.discountAmount)}` }] : []),
      ...(fulfillmentFeeNum > 0 ? [{ label: 'Delivery Fee (excl. from 50% downpayment)', value: fmtMoney(fulfillmentFeeNum) }] : []),
      ...(Number(order.taxAmount || 0) > 0 ? [{ label: 'Tax', value: fmtMoney(order.taxAmount) }] : []),
      { label: 'Total Amount', value: fmtMoney(order.totalAmount) },
      ...(orderDepositPaid > 0
        ? [{ label: '50% Downpayment Paid (excl. delivery fee)', value: fmtMoney(orderDepositPaid) }]
        : (orderDepositReq > 0 ? [{ label: '50% Downpayment Required (excl. delivery fee)', value: fmtMoney(orderDepositReq) }] : [])),
      ...((orderDepositPaid > 0 || orderDepositReq > 0) && Number(order.totalAmount || 0) > 0
        ? [{ label: 'Remaining Balance Due (incl. delivery fee)', value: fmtMoney(orderRemaining) }]
        : []),
      ...(orderPriceNote ? [{ label: 'Price Change Note', value: orderPriceNote }] : []),
      { label: 'Notes', value: orderNotes || 'None' }
    ]));
  }

  function renderBranchBookingDetails(booking) {
    const bookingNum = booking.bookingNumber || booking.id;
    const pkgTitle = booking.packageTitle || booking.menu?.packageTitle || booking.eventType || 'Package / Event';
    $('#orderDetailsTitle').textContent = `Booking ${bookingNum}`;
    $('#orderDetailsSubtitle').textContent = `${booking.clientName || 'Customer'} · ${pkgTitle}`;

    const formatInclusionList = raw => {
      if (!raw) return [];
      if (Array.isArray(raw)) {
        return raw.map(entry => {
          if (typeof entry === 'string') return entry.trim();
          if (entry && typeof entry === 'object') {
            const label = String(entry.name || entry.title || entry.label || entry.item || '').trim();
            const qty = Number(entry.quantity ?? entry.qty ?? 0);
            if (!label) return '';
            return qty > 1 ? `${label} (×${qty})` : label;
          }
          return '';
        }).filter(Boolean);
      }
      if (typeof raw === 'object') {
        if (Array.isArray(raw.inclusions)) return formatInclusionList(raw.inclusions);
        if (Array.isArray(raw.items)) return formatInclusionList(raw.items);
        if (Array.isArray(raw.selectedItems)) return formatInclusionList(raw.selectedItems);
      }
      return [];
    };

    const combineNotes = (...values) => {
      const seen = new Set();
      return values.map(v => String(v || '').trim()).filter(t => {
        if (!t) return false;
        const k = t.toLowerCase();
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      }).join(' | ');
    };

    const bookingMenuForCat = booking.menu && typeof booking.menu === 'object' ? booking.menu : {};
    const bCatNorm = String(bookingMenuForCat.packageCategory || booking.packageDetails?.category || '').trim().toLowerCase();
    const bCatLblNorm = String(booking.packageDetails?.categoryLabel || '').trim().toLowerCase();
    const venueOnlyBooking = String(booking.fulfillmentMethod || '').trim().toLowerCase() === 'venue'
      || bookingMenuForCat.isFoodBundle === false
      || (bookingMenuForCat.isFoodBundle !== true && (bCatNorm || bCatLblNorm) && !(bCatNorm === 'bundle' || bCatNorm === 'bundles' || bCatNorm.includes('bundle') || bCatLblNorm.includes('food bundle')));
    const isBookingPickup = !venueOnlyBooking && String(booking.fulfillmentMethod || '').trim().toLowerCase() === 'pickup';
    const paxText = booking.guestCount != null
      ? `${booking.guestCount} pax`
      : (booking.menu?.priceOption?.label || '');
    const fulfillmentLabel = venueOnlyBooking
      ? 'Venue Setup'
      : (isBookingPickup
          ? 'Pickup'
          : (booking.fulfillmentMethod ? String(booking.fulfillmentMethod).replace(/^\w/, c => c.toUpperCase()) : 'Delivery'));

    orderDetailsSections.replaceChildren();
    orderDetailsSections.append(createOrderDetailCard('Booking Summary', [
      { label: 'Booking #', value: bookingNum },
      ...(booking.referenceNumber && booking.referenceNumber !== bookingNum ? [{ label: 'Reference #', value: booking.referenceNumber }] : []),
      { label: 'Package', value: pkgTitle },
      ...(paxText ? [{ label: 'Pax', value: paxText }] : []),
      { label: 'Status', value: booking.bookingStatus || booking.status || 'Booking Requested' },
      { label: 'Payment Status', value: formatBranchPaymentLabel(booking.paymentStatus) },
      ...(booking.paymentMethod ? [{ label: 'Payment Method', value: booking.paymentMethod }] : []),
      { label: 'Booked On', value: formatDateValue(booking.createdAt) }
    ]));

    orderDetailsSections.append(createOrderDetailCard('Customer Information', [
      { label: 'Full Name', value: booking.clientName || booking.customer?.name || 'Not provided' },
      { label: 'Email', value: booking.email || booking.customer?.email || 'Not provided' },
      { label: 'Phone', value: booking.phone || booking.customer?.phone || 'Not provided' }
    ]));

    const includedList = formatInclusionList(booking.inclusions?.length ? booking.inclusions : booking.menu);
    const unselectedList = formatInclusionList(booking.unselectedInclusions);
    const pkgDetails = booking.packageDetails && typeof booking.packageDetails === 'object' ? booking.packageDetails : null;
    const pkgCategory = pkgDetails?.categoryLabel || pkgDetails?.category || '';
    const pkgPax = paxText || pkgDetails?.pax || '';
    const pkgBasePrice = booking.menu?.originalTotal ?? pkgDetails?.price ?? booking.total;
    const pkgDiscount = Number(booking.menu?.discountAmount || 0);
    const packageItemFields = [
      { label: 'Package', value: pkgTitle },
      ...(pkgCategory ? [{ label: 'Category', value: pkgCategory }] : []),
      ...(booking.packageId ? [{ label: 'Package ID', value: booking.packageId }] : []),
      ...(pkgPax ? [{ label: 'Pax / Serving', value: pkgPax }] : []),
      ...(pkgBasePrice != null && Number(pkgBasePrice) > 0 ? [{ label: 'Starting Price', value: fmtMoney(pkgBasePrice) }] : []),
      ...(pkgDiscount > 0 ? [{ label: 'Promo Discount', value: `-${fmtMoney(pkgDiscount)}` }] : []),
      ...(pkgDetails?.description && String(pkgDetails.description).trim() ? [{ label: 'Description', value: String(pkgDetails.description).trim() }] : []),
      ...(booking.setupTime ? [{ label: 'Setup Time', value: booking.setupTime }] : []),
      { label: 'Included Items', value: includedList.length ? `${includedList.length} item${includedList.length === 1 ? '' : 's'}` : 'Standard package inclusions' },
      ...(unselectedList.length ? [{ label: 'Removed / Unselected', value: unselectedList.join(', ') }] : [])
    ];
    const packageItemCard = createOrderDetailCard('Package Details & Inclusions', packageItemFields);
    if (includedList.length) {
      const ul = document.createElement('ul');
      ul.className = 'storefront-order-inclusions';
      includedList.forEach(itemText => {
        const li = document.createElement('li');
        li.textContent = itemText;
        ul.append(li);
      });
      packageItemCard.append(ul);
    }
    orderDetailsSections.append(packageItemCard);

    const addressText = String(booking.deliveryAddress || '').trim();
    const venueText = String(booking.venue || '').trim();
    const showVenue = venueText && venueText.toLowerCase() !== addressText.toLowerCase() && venueText.toLowerCase() !== 'branch pickup' && venueText.toLowerCase() !== 'to be confirmed';
    const hasBookingRecipient = Boolean(booking.isForSomeoneElse || booking.recipientName || booking.recipientContact || booking.recipientAddress || booking.giftMessage);

    orderDetailsSections.append(createOrderDetailCard(venueOnlyBooking ? 'Schedule & Venue' : 'Schedule & Fulfillment', [
      { label: 'Event Date', value: formatDateValue(booking.eventDate) },
      { label: 'Event Time', value: booking.eventTime || 'Not provided' },
      ...(venueOnlyBooking
        ? [
            { label: 'Event Setup', value: 'Venue Setup' },
            { label: 'Venue Address', value: addressText || venueText || 'Not provided' }
          ]
        : [
            { label: 'Fulfillment', value: fulfillmentLabel },
            ...(!isBookingPickup ? [{ label: 'Delivery Address', value: addressText || venueText || 'Not provided' }] : []),
            ...(showVenue ? [{ label: 'Venue', value: venueText }] : [])
          ]),
      ...(hasBookingRecipient ? [
        { label: 'Recipient Name', value: booking.recipientName || 'Not provided' },
        ...(booking.recipientContact ? [{ label: 'Recipient Contact', value: booking.recipientContact }] : []),
        ...(booking.recipientAddress ? [{ label: 'Recipient Address', value: booking.recipientAddress }] : []),
        ...(booking.giftMessage ? [{ label: 'Gift Message', value: booking.giftMessage }] : [])
      ] : [{ label: 'Recipient', value: 'Self' }])
    ]));

    const bookingNotes = combineNotes(booking.notes, booking.additionalInformation);
    const origPriceNum = Number(pkgBasePrice || 0);
    const afterDiscountNum = Math.max(0, Math.round((origPriceNum - pkgDiscount) * 100) / 100);
    const finalBookingNum = Number(booking.confirmedPrice ?? booking.total ?? 0);
    const derivedBookingDelivery = (!venueOnlyBooking && !isBookingPickup && origPriceNum > 0 && finalBookingNum > afterDiscountNum)
      ? Math.round((finalBookingNum - afterDiscountNum) * 100) / 100
      : 0;
    const menuObj = booking.menu && typeof booking.menu === 'object' ? booking.menu : {};
    const priceNoteText = String(menuObj.priceChangeNote || '').trim();
    const bookingDepositPaid = Number(booking.deposit || menuObj.depositPaid || 0);
    const bookingEstimatedBase = Number(menuObj.estimatedBase || 0) > 0
      ? Number(menuObj.estimatedBase)
      : afterDiscountNum;
    const bookingDepositReq = Number(menuObj.depositRequired || 0) > 0
      ? Number(menuObj.depositRequired)
      : (bookingEstimatedBase > 0 ? Math.round(bookingEstimatedBase * 0.5 * 100) / 100 : 0);
    const bookingPayBucket = normalizeBranchPaymentBucket(booking.paymentStatus);
    const bookingRemaining = bookingPayBucket === 'paid'
      ? 0
      : Math.max(0, Math.round((finalBookingNum - bookingDepositPaid) * 100) / 100);
    orderDetailsSections.append(createOrderDetailCard('Pricing & Notes', [
      ...(origPriceNum > 0 ? [{ label: 'Original / Base Price', value: fmtMoney(origPriceNum) }] : []),
      ...(pkgDiscount > 0 ? [
        { label: 'Promo Discount', value: `-${fmtMoney(pkgDiscount)}` },
        { label: 'After Discount', value: fmtMoney(afterDiscountNum) }
      ] : []),
      ...(!venueOnlyBooking && derivedBookingDelivery > 0 ? [{ label: 'Delivery Fee (excl. from 50% downpayment)', value: fmtMoney(derivedBookingDelivery) }] : []),
      ...(booking.confirmedPrice != null
        ? [{ label: 'Confirmed Price', value: fmtMoney(booking.confirmedPrice) }]
        : [{ label: 'Estimated Total', value: booking.total != null && Number(booking.total) > 0 ? fmtMoney(booking.total) : 'To be confirmed' }]),
      ...(bookingDepositPaid > 0
        ? [{ label: venueOnlyBooking ? '50% Downpayment Paid' : '50% Downpayment Paid (excl. delivery fee)', value: fmtMoney(bookingDepositPaid) }]
        : (bookingDepositReq > 0 ? [{ label: venueOnlyBooking ? '50% Downpayment Required' : '50% Downpayment Required (excl. delivery fee)', value: fmtMoney(bookingDepositReq) }] : [])),
      ...((bookingDepositPaid > 0 || bookingDepositReq > 0) && finalBookingNum > 0
        ? [{ label: venueOnlyBooking ? 'Remaining Balance Due' : 'Remaining Balance Due (incl. delivery fee)', value: fmtMoney(bookingRemaining) }]
        : []),
      ...(priceNoteText ? [{ label: 'Price Change Note', value: priceNoteText }] : []),
      { label: 'Notes', value: bookingNotes || 'None' }
    ]));
  }

  const openOrderDetails = event => {
    if (!(event.target instanceof Element)) return;
    const viewButton = event.target.closest('[data-view-order]');
    if (!viewButton) return;
    const row = viewButton.closest('tr');
    if (!row) return;

    const isBooking = row.dataset.booking === 'true';
    if (isBooking) {
      const booking = backendBookings.find(b => String(b.id) === String(row.dataset.backendBookingId));
      if (!booking) return;
      renderBranchBookingDetails(booking);
    } else {
      const order = backendOrders.find(o => String(o.id) === String(row.dataset.backendOrderId));
      if (!order) return;
      renderBranchOrderDetails(order);
    }
    showOverlay('#orderDetailsModal');
    $('#orderDetailsModal [data-close]')?.focus();
  };
  $('#ordTable tbody')?.addEventListener('click', openOrderDetails);
  bookingRows?.addEventListener('click', openOrderDetails);

  function matchesPeriodFilter(isoDateStr, period) {
    if (!period) return true;
    if (!isoDateStr || !/^\d{4}-\d{2}-\d{2}$/.test(isoDateStr)) return false;
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    const todayIso = `${y}-${m}-${d}`;
    if (period === 'today') return isoDateStr === todayIso;
    if (period === 'month') return isoDateStr.slice(0, 7) === `${y}-${m}`;
    if (period === 'week') {
      const startOfToday = new Date(y, now.getMonth(), now.getDate());
      const dow = (startOfToday.getDay() + 6) % 7;
      const weekStart = new Date(startOfToday);
      weekStart.setDate(weekStart.getDate() - dow);
      const weekEnd = new Date(weekStart);
      weekEnd.setDate(weekEnd.getDate() + 6);
      const toIso = dt => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      return isoDateStr >= toIso(weekStart) && isoDateStr <= toIso(weekEnd);
    }
    return true;
  }

  function toBranchLocalIsoDate(raw) {
    if (!raw) return '';
    const str = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
    const dt = new Date(str);
    if (Number.isNaN(dt.getTime())) return str.slice(0, 10);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }

  function normalizeBranchPaymentBucket(rawPayment) {
    const val = String(rawPayment || '').trim().toLowerCase();
    if (val === 'paid' || val === 'completed' || val === 'succeeded') return 'paid';
    if (val === 'partial_paid') return 'partial_paid';
    return 'unpaid';
  }

  function formatBranchPaymentLabel(rawPayment) {
    const val = String(rawPayment || '').trim().toLowerCase();
    if (val === 'paid' || val === 'completed' || val === 'succeeded') return 'Paid';
    if (val === 'partial_paid') return 'Partial Paid';
    if (val === 'failed') return 'Failed';
    return 'Unpaid';
  }

  function createBranchPaymentBadge(rawPayment) {
    const label = formatBranchPaymentLabel(rawPayment);
    const span = document.createElement('span');
    const cls = label === 'Partial Paid'
      ? 'badge-amber'
      : (label === 'Paid' ? 'badge-green' : (label === 'Failed' ? 'badge-red' : 'badge-pink'));
    span.className = `status-badge ${cls}`;
    span.textContent = label;
    return span;
  }

  function normalizeBranchStatusBucket(rawStatus) {
    const val = String(rawStatus || '').trim().toLowerCase();
    if (!val || val === 'pending' || val === 'booking requested' || val === 'quote requested' || val === 'under review' || val === 'awaiting confirmation') return 'pending';
    if (val === 'processing' || val === 'preparing' || val === 'baking' || val === 'decorating') return 'preparing';
    return val;
  }

  function applyFilters(resetPage = false){
    const term = String(q?.value || '').toLowerCase().trim();
    const st = String(s?.value || '').toLowerCase().trim();
    const pay = String(payFilter?.value || '').toLowerCase().trim();
    const pr = String(p?.value || '').toLowerCase().trim();
    const hasFilter = Boolean(term || st || pay || pr);

    [
      { sel: '#ordTable tbody', cols: 7, label: 'No cake orders match your filters.' },
      { sel: '#bookingRows', cols: 8, label: 'No package bookings match your filters.' },
      { sel: '#branchPosRows', cols: 5, label: 'No POS orders match your filters.' }
    ].forEach(tbl => {
      const tbody = $(tbl.sel);
      if (!tbody) return;
      tbody.querySelector('tr[data-filter-empty]')?.remove();
      const dataRows = [...tbody.querySelectorAll('tr')].filter(tr => tr.dataset.type || tr.dataset.status);
      if (!dataRows.length) return;
      let visibleCount = 0;
      dataRows.forEach(tr => {
        const rowStatus = String(tr.dataset.status || '').toLowerCase();
        const rowStatusBucket = normalizeBranchStatusBucket(rowStatus);
        const rowPay = String(tr.dataset.paymentStatus || '').toLowerCase();
        const paymentMatches = !pay || rowPay === pay;
        const statusMatches = !st || rowStatus === st || rowStatusBucket === st || rowStatus.includes(st);
        const periodMatches = !pr
          || matchesPeriodFilter(tr.dataset.createdIsoDate || '', pr)
          || matchesPeriodFilter(tr.dataset.scheduledIsoDate || '', pr)
          || matchesPeriodFilter(tr.dataset.isoDate || '', pr);
        const ok =
          (!term || (tr.dataset.search || tr.textContent).toLowerCase().indexOf(term) !== -1) &&
          statusMatches &&
          paymentMatches &&
          periodMatches;
        tr.style.display = ok ? '' : 'none';
        if (ok) visibleCount += 1;
      });
      if (hasFilter && visibleCount === 0) {
        const emptyTr = document.createElement('tr');
        emptyTr.dataset.filterEmpty = 'true';
        emptyTr.innerHTML = `<td colspan="${tbl.cols}" class="table-empty">${tbl.label}</td>`;
        tbody.append(emptyTr);
      }
      window.angelizPaginateTable?.(tbody, { pageSize: 10, resetPage });
    });
  }

  const onBranchFilterChange = () => {
    persistBranchFilters();
    applyFilters(true);
  };
  q?.addEventListener('input', onBranchFilterChange);
  s?.addEventListener('change', onBranchFilterChange);
  payFilter?.addEventListener('change', onBranchFilterChange);
  p?.addEventListener('change', onBranchFilterChange);

  function fmtMoney(v) {
    if (v === null || v === undefined || v === '') return 'To be confirmed';
    const n = Number(v);
    const sym = window.angelizCurrencySymbol || '₱';
    return Number.isFinite(n) ? `${sym}${n.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : String(v);
  }

  function statusBadgeClass(status) {
    const sLower = String(status || '').toLowerCase();
    if (sLower === 'cancelled') return 'badge-red';
    if (sLower === 'completed' || sLower === 'confirmed' || sLower === 'ready') return 'badge-green';
    if (sLower === 'preparing' || sLower === 'baking' || sLower === 'decorating' || sLower === 'processing') return 'badge-blue';
    return 'badge-amber';
  }

  let lastBranchOrdersFingerprint = '';

  async function loadBranchOrdersAndBookings(options = {}) {
    try {
      const payload = window.branchAdminApi?.getOrdersAndBookings
        ? await window.branchAdminApi.getOrdersAndBookings()
        : await fetch('/api/v1/admin/orders-and-bookings', { credentials: 'include' }).then(async r => {
            if (!r.ok) throw new Error('Could not load orders and bookings.');
            return r.json();
          });
      const allOrders = Array.isArray(payload.orders) ? payload.orders : [];
      const orders = allOrders.filter(o => String(o.channel || '').toLowerCase() !== 'pos' && String(o.orderType || '').toLowerCase() !== 'pos');
      const posOrders = allOrders
        .filter(o => String(o.channel || '').toLowerCase() === 'pos' || String(o.orderType || '').toLowerCase() === 'pos')
        .slice()
        .sort((a, b) => {
          const ta = new Date(a.createdAt || a.orderDate || 0).getTime() || 0;
          const tb = new Date(b.createdAt || b.orderDate || 0).getTime() || 0;
          if (tb !== ta) return tb - ta;
          return (Number(b.id) || 0) - (Number(a.id) || 0);
        });
      const bookings = Array.isArray(payload.bookings) ? payload.bookings : [];
      const fingerprint = JSON.stringify({
        o: orders.map(o => [o.id, o.status, o.productionStatus, o.paymentStatus, o.totalAmount, o.updatedAt, o.priceConfirmed]),
        p: posOrders.map(o => [o.id, o.status, o.paymentStatus, o.totalAmount]),
        b: bookings.map(b => [b.id, b.status, b.bookingStatus, b.paymentStatus, b.confirmedPrice, b.total, b.updatedAt, b.priceConfirmed])
      });
      backendOrders = orders;
      backendBookings = bookings;
      if (options?.silent && fingerprint === lastBranchOrdersFingerprint) {
        return;
      }
      lastBranchOrdersFingerprint = fingerprint;
      const viewBtnLabel = 'View';

      const orderTbody = $('#ordTable tbody');
      if (orderTbody) {
        if (!orders.length) {
          orderTbody.innerHTML = '<tr><td colspan="7" class="table-empty">No booked cake orders found.</td></tr>';
        } else {
          orderTbody.replaceChildren(...orders.map(order => {
            const tr = document.createElement('tr');
            tr.dataset.backendOrderId = String(order.id);
            const orderNum = order.orderNumber || `#ORD-${order.id}`;
            const customerName = order.customer?.name || 'Customer';
            const orderType = formatOrderTypeLabel(order.orderType, order.channel);
            const amountText = fmtMoney(order.totalAmount);
            const paymentText = formatBranchPaymentLabel(order.paymentStatus);
            const prodStatus = order.productionStatus || order.status || 'Preparing';
            const itemSummary = (order.items || []).map(i => i.product?.name || (i.customCakeRequest ? `Custom Cake ${i.customCakeRequest.occasion || ''} ${i.customCakeRequest.theme || ''}` : 'Item')).join(', ');
            tr.dataset.type = orderType;
            tr.dataset.status = prodStatus;
            tr.dataset.paymentStatus = normalizeBranchPaymentBucket(order.paymentStatus);
            tr.dataset.createdIsoDate = toBranchLocalIsoDate(order.createdAt || order.orderDate);
            tr.dataset.scheduledIsoDate = toBranchLocalIsoDate(order.deliveryDate);
            tr.dataset.isoDate = tr.dataset.createdIsoDate || tr.dataset.scheduledIsoDate;
            tr.dataset.search = `${orderNum} ${order.referenceNumber || ''} ${customerName} ${order.customer?.email || ''} ${order.customer?.phone || ''} ${itemSummary} ${orderType} ${prodStatus} ${order.paymentStatus || ''} ${paymentText} ${order.isPickup ? 'pickup' : 'delivery'}`.toLowerCase();

            [orderNum, customerName, orderType, amountText].forEach((val, idx) => {
              const td = document.createElement('td');
              td.textContent = val;
              if (idx === 0) td.className = 'order-id-cell';
              tr.append(td);
            });
            const payTd = document.createElement('td');
            payTd.append(createBranchPaymentBadge(order.paymentStatus));
            tr.append(payTd);
            const statusTd = document.createElement('td');
            const badge = document.createElement('span');
            badge.className = `status-badge ${statusBadgeClass(prodStatus)}`;
            badge.textContent = prodStatus;
            statusTd.append(badge);
            tr.append(statusTd);
            const actionTd = document.createElement('td');
            const btn = document.createElement('button');
            btn.className = 'order-view-button';
            btn.type = 'button';
            btn.dataset.viewOrder = '';
            btn.textContent = viewBtnLabel;
            actionTd.append(btn);
            tr.append(actionTd);
            return tr;
          }));
        }
      }

      if (bookingRows) {
        if (!bookings.length) {
          bookingRows.innerHTML = '<tr><td colspan="8" class="table-empty">No booked package orders have been submitted.</td></tr>';
        } else {
          bookingRows.replaceChildren(...bookings.map(booking => {
            const tr = document.createElement('tr');
            tr.dataset.backendBookingId = String(booking.id);
            const bNum = booking.bookingNumber || booking.id;
            const cName = booking.clientName || booking.customer?.name || 'Customer';
            const pkgTitle = booking.packageTitle || booking.menu?.packageTitle || booking.eventType || 'Package';
            const reqDate = fmtDate((booking.eventDate || '').slice(0, 10));
            const reqFor = [reqDate, booking.eventTime].filter(Boolean).join(' ') || 'Not provided';
            const amountText = fmtMoney(booking.confirmedPrice ?? booking.total);
            const paymentText = formatBranchPaymentLabel(booking.paymentStatus);
            const bStatus = booking.bookingStatus || booking.status || 'Booking Requested';

            tr.dataset.booking = 'true';
            tr.dataset.type = 'Package';
            tr.dataset.status = bStatus;
            tr.dataset.paymentStatus = normalizeBranchPaymentBucket(booking.paymentStatus);
            tr.dataset.createdIsoDate = toBranchLocalIsoDate(booking.createdAt);
            tr.dataset.scheduledIsoDate = toBranchLocalIsoDate(booking.eventDate);
            tr.dataset.isoDate = tr.dataset.createdIsoDate || tr.dataset.scheduledIsoDate;
            tr.dataset.search = `${bNum} ${booking.referenceNumber || ''} ${cName} ${booking.email || ''} ${booking.phone || ''} ${pkgTitle} ${booking.eventType || ''} ${reqFor} ${bStatus} ${booking.paymentStatus || ''} ${paymentText} ${booking.fulfillmentMethod || ''}`.toLowerCase();

            [bNum, cName, pkgTitle, reqFor, amountText].forEach((val, idx) => {
              const td = document.createElement('td');
              td.textContent = val || '—';
              if (idx === 0) td.className = 'order-id-cell';
              tr.append(td);
            });
            const payTd = document.createElement('td');
            payTd.append(createBranchPaymentBadge(booking.paymentStatus));
            tr.append(payTd);
            const statusTd = document.createElement('td');
            const badge = document.createElement('span');
            badge.className = `status-badge ${statusBadgeClass(bStatus)}`;
            badge.textContent = bStatus;
            statusTd.append(badge);
            tr.append(statusTd);
            const actionTd = document.createElement('td');
            const btn = document.createElement('button');
            btn.className = 'order-view-button';
            btn.type = 'button';
            btn.dataset.viewOrder = '';
            btn.textContent = viewBtnLabel;
            actionTd.append(btn);
            tr.append(actionTd);
            return tr;
          }));
        }
      }
      const posTbody = $('#branchPosRows');
      if (posTbody) {
        if (!posOrders.length) {
          posTbody.innerHTML = '<tr><td colspan="5" class="table-empty">No POS orders recorded yet.</td></tr>';
        } else {
          posTbody.replaceChildren(...posOrders.map(order => {
            const tr = document.createElement('tr');
            const posNum = order.orderNumber || `#POS-${order.id}`;
            const posCust = order.customer?.name || 'Walk-in Guest';
            const posBranch = order.branch?.name || (order.branchId ? `Branch #${order.branchId}` : 'Branch');
            const posStatus = order.paymentStatus === 'completed' ? 'Completed' : String(order.status || 'Pending');
            const posStatusLabel = order.paymentStatus === 'completed' ? 'Paid / Completed' : String(order.status || 'Pending');
            tr.dataset.type = 'POS';
            tr.dataset.status = posStatus;
            tr.dataset.paymentStatus = normalizeBranchPaymentBucket(order.paymentStatus || (posStatus === 'Completed' ? 'paid' : 'unpaid'));
            tr.dataset.createdIsoDate = toBranchLocalIsoDate(order.createdAt || order.orderDate);
            tr.dataset.scheduledIsoDate = '';
            tr.dataset.isoDate = tr.dataset.createdIsoDate;
            tr.dataset.search = `${posNum} ${posCust} ${posBranch} pos ${posStatus} ${posStatusLabel}`.toLowerCase();
            [posNum, posCust, posBranch, fmtMoney(order.totalAmount)].forEach((val, idx) => {
              const td = document.createElement('td');
              td.textContent = val;
              if (idx === 0) td.className = 'order-id-cell';
              tr.append(td);
            });
            const statusTd = document.createElement('td');
            const badge = document.createElement('span');
            badge.className = `status-badge ${statusBadgeClass(posStatus)}`;
            badge.textContent = posStatusLabel;
            statusTd.append(badge);
            tr.append(statusTd);
            return tr;
          }));
        }
      }

      const isTerminal = val => ['completed', 'cancelled'].includes(String(val || '').trim().toLowerCase());
      const isAwaitingStatus = val => {
        const sv = String(val || '').trim().toLowerCase();
        return !sv || sv === 'pending' || sv === 'booking requested' || sv === 'awaiting confirmation' || sv === 'quote requested' || sv === 'under review';
      };
      const awaitingOrders = orders.filter(o => {
        if (isTerminal(o.status) || isTerminal(o.productionStatus)) return false;
        return o.priceConfirmed === false || isAwaitingStatus(o.status) || isAwaitingStatus(o.productionStatus);
      }).length;
      const awaitingBookings = bookings.filter(b => {
        if (isTerminal(b.status) || isTerminal(b.bookingStatus)) return false;
        return b.priceConfirmed === false || isAwaitingStatus(b.status) || isAwaitingStatus(b.bookingStatus);
      }).length;
      const unpaidOrders = orders.filter(o => {
        if (String(o.status || '').trim().toLowerCase() === 'cancelled' || String(o.productionStatus || '').trim().toLowerCase() === 'cancelled') return false;
        return normalizeBranchPaymentBucket(o.paymentStatus) !== 'paid';
      }).length;
      const unpaidBookings = bookings.filter(b => {
        if (String(b.status || '').trim().toLowerCase() === 'cancelled' || String(b.bookingStatus || '').trim().toLowerCase() === 'cancelled') return false;
        return normalizeBranchPaymentBucket(b.paymentStatus) !== 'paid';
      }).length;
      const elAwaiting = $('#kpiAwaitingConfirmation');
      const elUnpaid = $('#kpiUnpaidService');
      if (elAwaiting) elAwaiting.textContent = String(awaitingOrders + awaitingBookings);
      if (elUnpaid) elUnpaid.textContent = String(unpaidOrders + unpaidBookings);
      applyFilters();
    } catch (error) {
      console.error('Could not load branch orders and bookings from database:', error);
      const errText = String(error.message || 'Could not load records.').replace(/[<>&]/g, '');
      const ordBody = $('#ordTable tbody');
      if (ordBody) {
        ordBody.innerHTML = `<tr><td colspan="7" role="alert" style="color:#a61d24;text-align:center;padding:18px;">Error loading orders: ${errText}</td></tr>`;
      }
      const bookingBody = $('#bookingRows');
      if (bookingBody) {
        bookingBody.innerHTML = `<tr><td colspan="8" role="alert" style="color:#a61d24;text-align:center;padding:18px;">Error loading bookings: ${errText}</td></tr>`;
      }
      const posErrBody = $('#branchPosRows');
      if (posErrBody) {
        posErrBody.innerHTML = `<tr><td colspan="5" role="alert" style="color:#a61d24;text-align:center;padding:18px;">Error loading POS orders: ${errText}</td></tr>`;
      }
      toast('Could not load orders and bookings.', 'warn');
    }
  }

  window.refreshBranchOrders = loadBranchOrdersAndBookings;
  loadBranchOrdersAndBookings();
})();
