"use strict";

function getSafeStorefront() {
  if (typeof storefront !== "undefined" && storefront) return storefront;
  return window.storefrontData || { products: [], services: [], favorites: [] };
}

function escapeProfileText(val) {
  if (typeof escapeHTML === "function") return escapeHTML(val);
  return String(val ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

function renderProfileReviews(panel, reviews) {
  const placeholder = panel.querySelector(".profile-empty-state");
  if (placeholder) placeholder.remove();
  let list = panel.querySelector("[data-profile-reviews]");
  if (!list) {
    list = document.createElement("div");
    list.dataset.profileReviews = "";
    list.className = "profile-favorites-list";
    panel.append(list);
  }
  list.replaceChildren();
  if (!reviews.length) {
    const empty = document.createElement("p");
    empty.className = "profile-empty-state";
    empty.textContent = "You have not submitted any reviews yet.";
    list.append(empty);
    return;
  }
  const sf = getSafeStorefront();
  reviews.forEach(review => {
    const card = document.createElement("article");
    card.className = "profile-review-card";
    const product = (sf.products || []).find(item => item.id === review.productId);
    const packageOffering = (sf.services || []).find(item => item.id === review.packageId);
    const order = review.orderId ? sf.orders?.find(item => item.id === review.orderId) : null;
    const referenceImage = order?.referenceImages?.find(image => typeof image.dataUrl === "string" && image.dataUrl.startsWith("data:image/"));
    const heading = document.createElement("div");
    heading.className = "profile-review-heading";
    const identity = document.createElement("div");
    identity.className = "profile-review-product";
    const resolveProfileAssetUrl = src => {
      if (!src) return "";
      if (/^(https?:|data:|blob:|\/)/i.test(src)) return src;
      return `../assets/${src}`;
    };
    const imageUrl = referenceImage?.dataUrl
      || resolveProfileAssetUrl(review.productImage)
      || resolveProfileAssetUrl(product?.image)
      || resolveProfileAssetUrl(packageOffering?.image)
      || "../assets/brand-logo.jpg";
    const productImage = document.createElement("img");
    productImage.className = "profile-review-product-image";
    productImage.alt = "";
    productImage.loading = "lazy";
    productImage.src = imageUrl;
    productImage.addEventListener("error", () => {
      if (!productImage.src.endsWith("brand-logo.jpg")) {
        productImage.src = "../assets/brand-logo.jpg";
      }
    }, { once: true });
    const title = document.createElement("strong");
    title.textContent = product?.name || packageOffering?.title || review.productName || review.orderTitle || "Your order";
    identity.append(productImage, title);
    const rating = document.createElement("span");
    rating.className = "profile-review-rating";
    rating.setAttribute("role", "img");
    rating.setAttribute("aria-label", `${review.rating} out of 5 stars`);
    rating.textContent = `${"★".repeat(Math.max(0, Math.min(5, Number(review.rating) || 0)))}${"☆".repeat(5 - Math.max(0, Math.min(5, Number(review.rating) || 0)))}`;
    heading.append(identity, rating);
    const comment = document.createElement("p");
    comment.textContent = review.comment;
    const date = document.createElement("time");
    date.className = "profile-review-date";
    const reviewDate = review.createdAt || review.submittedAt || "";
    if (reviewDate) date.dateTime = reviewDate;
    date.textContent = reviewDate ? new Date(reviewDate).toLocaleDateString() : "";
    card.append(heading, comment, date);
    list.append(card);
  });
}

function renderProfileOrders(panel, orders, actions = {}) {
  const placeholder = panel.querySelector(".profile-empty-state");
  if (placeholder) placeholder.remove();
  let list = panel.querySelector("[data-profile-orders]");
  if (!list) {
    list = document.createElement("div");
    list.dataset.profileOrders = "";
    list.className = "profile-favorites-list profile-order-list";
    panel.append(list);
  }
  const existingPager = panel.querySelector("[data-profile-orders-pager]");
  if (existingPager) existingPager.remove();
  list.replaceChildren();
  if (!orders.length) {
    const empty = document.createElement("p");
    empty.className = "profile-empty-state";
    empty.textContent = "No orders in this section yet.";
    list.append(empty);
    return;
  }
  const PAGE_SIZE = 6;
  const totalPages = Math.max(1, Math.ceil(orders.length / PAGE_SIZE));
  const pendingKey = window.__angelizPendingOrderUpdateKey || "";
  if (pendingKey) {
    const matchIdx = orders.findIndex(o => `${o.bookingOnly ? "b" : "o"}-${o.id}` === pendingKey);
    if (matchIdx >= 0) {
      panel.dataset.ordersPage = String(Math.floor(matchIdx / PAGE_SIZE) + 1);
    }
  }
  let currentPage = Math.max(1, Math.min(totalPages, Number(panel.dataset.ordersPage || 1)));
  panel.dataset.ordersPage = String(currentPage);
  const visibleOrders = orders.length > PAGE_SIZE
    ? orders.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
    : orders;
  const sfOrders = getSafeStorefront();
  visibleOrders.forEach(order => {
    const card = document.createElement("article");
    card.className = "profile-favorite-card profile-order-card";
    card.dataset.orderTrackKey = `${order.bookingOnly ? "b" : "o"}-${order.id}`;
    const summary = document.createElement("div");
    summary.className = "profile-order-summary";
    const purchase = order.order && typeof order.order === "object" ? order.order : order;
    const linkedProduct = order.product || purchase.product || (order.productId ? (sfOrders.products || []).find(product => product.id === order.productId) : null);
    const linkedPackage = order.packageOffering || purchase.packageOffering || (order.packageId ? (sfOrders.services || []).find(service => service.id === order.packageId) : null);
    const itemName = linkedProduct?.name || linkedPackage?.title || order.title || order.orderNumber;
    const referenceImages = order.referenceImages || purchase.referenceImages || [];
    const resolveImg = src => {
      if (!src) return "";
      return /^(https?:|data:|blob:|\/)/i.test(src) ? src : `../assets/${src}`;
    };
    const itemImage = resolveImg(order.image)
      || resolveImg(linkedProduct?.image)
      || resolveImg(linkedPackage?.image)
      || referenceImages.find(image => image.dataUrl?.startsWith("data:image/"))?.dataUrl
      || referenceImages.find(image => image.assetUrl)?.assetUrl
      || "";
    const orderNumber = document.createElement("strong");
    orderNumber.className = "profile-order-number";
    orderNumber.textContent = order.orderNumber || "Order pending";
    const title = document.createElement("span");
    title.className = "profile-order-item-name";
    title.textContent = itemName;
    const reference = document.createElement("span");
    reference.className = "profile-order-reference";
    const rawRef = String(order.referenceNumber || "").trim();
    const isReadableRef = Boolean(rawRef)
      && rawRef !== String(order.orderNumber || "").trim()
      && /^(?:W|BK|AC|ORD|POS|INV|REF)-[A-Z0-9-]+$/i.test(rawRef);
    const scheduledDate = order.deliveryDate || purchase.deliveryDate || "";
    const refText = scheduledDate
      ? `Scheduled: ${scheduledDate}`
      : (isReadableRef ? rawRef : (order.createdAt ? new Date(order.createdAt).toLocaleDateString() : ""));
    reference.textContent = refText;
    const total = document.createElement("span");
    total.className = "profile-order-total";
    total.textContent = order.total || purchase.total || order.orderTotal || purchase.orderTotal || "Price to be confirmed";
    const productionStatus = order.productionStatus || ({
      "in-production-preview": "In production",
      "confirmed-preview": "Confirmed",
      "preparing-preview": "Preparing",
      "completed-preview": "Completed",
      "cancelled-preview": "Cancelled"
    }[order.status] || order.status || "Received");
    const status = document.createElement("span");
    status.className = `profile-order-status is-${String(productionStatus).toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
    status.textContent = productionStatus;
    const payStatusRawLc = String(order.paymentStatus || "").trim().toLowerCase();
    const payTagLabel = ({
      "paid": "Paid",
      "completed": "Paid",
      "paid-preview": "Paid",
      "partial_paid": "Partial Paid",
      "pending": "Unpaid",
      "pending-preview": "Unpaid",
      "unpaid": "Unpaid",
      "unpaid-preview": "Unpaid",
      "unpaid-booking": "Unpaid",
      "failed": "Payment Failed"
    }[payStatusRawLc] || (payStatusRawLc ? payStatusRawLc : "Unpaid"));
    const payTagClass = payTagLabel === "Partial Paid"
      ? "is-partial-paid"
      : (payTagLabel === "Paid" ? "is-paid" : (payTagLabel === "Payment Failed" ? "is-failed" : "is-unpaid"));
    const payTag = document.createElement("span");
    payTag.className = `profile-payment-tag ${payTagClass}`;
    payTag.textContent = payTagLabel;
    if (itemImage) {
      const photo = document.createElement("img");
      photo.className = "profile-order-photo";
      photo.src = itemImage;
      photo.alt = linkedProduct || linkedPackage ? itemName : `Customer reference photo for ${itemName}`;
      photo.loading = "lazy";
      photo.decoding = "async";
      summary.append(photo);
    } else {
      const photoPlaceholder = document.createElement("span");
      photoPlaceholder.className = "profile-order-photo-placeholder";
      photoPlaceholder.setAttribute("aria-hidden", "true");
      photoPlaceholder.textContent = "No photo";
      summary.append(photoPlaceholder);
    }
    summary.append(orderNumber, title, total, reference);
    const statusGroup = document.createElement("div");
    statusGroup.className = "profile-order-status-group";
    statusGroup.append(payTag);
    if (actions.showStatus || actions.onReceived) statusGroup.append(status);
    summary.append(statusGroup);

    const fmtPhp = val => `₱${Number(val || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    const subtotalAmount = Number(order.subtotalAmount || 0);
    const discountAmount = Number(order.discountAmount || 0);
    const deliveryFee = Number(order.deliveryFee || 0);
    const depositRequired = Number(order.depositRequired || 0);
    const depositPaid = Number(order.depositPaid || 0);
    const numericPayableRaw = order.bookingOnly
      ? Number(order.numericTotal || 0)
      : Number(order.totalAmount || 0);
    const remainingBalance = order.remainingBalance != null
      ? Number(order.remainingBalance)
      : (payStatusRawLc === "paid" || payStatusRawLc === "completed" ? 0 : Math.max(0, numericPayableRaw - depositPaid));

    const details = document.createElement("details");
    details.className = "profile-order-dropdown";
    const toggle = document.createElement("summary");
    toggle.textContent = "Order details";
    const detailList = document.createElement("dl");
    const isVenuePkg = Boolean(order.isVenuePackage || String(purchase.fulfillment || "").trim().toLowerCase().includes("venue"));
    const fields = [
      ["Production status", productionStatus],
      ["Payment status", payTagLabel],
      ["Date placed", order.createdAt ? new Date(order.createdAt).toLocaleString() : ""],
      ["Requested for", order.requestedFor || [purchase.deliveryDate, purchase.deliveryTime].filter(Boolean).join(" · ")],
      ...(order.estimatedArrivalTime ? [["Estimated arrival (ETA)", order.estimatedArrivalTime]] : []),
      [isVenuePkg ? "Event setup" : "Fulfillment", purchase.fulfillment],
      ["Payment method", purchase.paymentMethod],
      ...(subtotalAmount > 0 ? [["Base / Subtotal", fmtPhp(subtotalAmount)]] : []),
      ...(discountAmount > 0 ? [["Promo discount", `−${fmtPhp(discountAmount)}`]] : []),
      ...(!isVenuePkg && deliveryFee > 0 ? [["Delivery fee (excl. from 50% downpayment)", fmtPhp(deliveryFee)]] : []),
      ["Total", order.total || purchase.total || purchase.orderTotal],
      ...(depositPaid > 0
        ? [[isVenuePkg ? "50% Downpayment paid" : "50% Downpayment paid (excl. delivery fee)", fmtPhp(depositPaid)]]
        : (depositRequired > 0 ? [[isVenuePkg ? "50% Downpayment required" : "50% Downpayment required (excl. delivery fee)", fmtPhp(depositRequired)]] : [])),
      ...((depositPaid > 0 || depositRequired > 0) && numericPayableRaw > 0
        ? [[isVenuePkg ? "Remaining balance" : "Remaining balance (incl. delivery fee)", fmtPhp(remainingBalance)]]
        : []),
      ...(order.priceChangeNote ? [["Price change note", order.priceChangeNote]] : []),
      ["Recipient", purchase.recipientName],
      ["Recipient contact", purchase.recipientContact],
      ["Recipient address", purchase.recipientAddress],
      [isVenuePkg ? "Venue address" : "Delivery address", purchase.deliveryAddress],
      ["Dedication", purchase.dedication],
      ["Gift message", purchase.giftMessage],
      ["Additional information", purchase.additionalInformation],
      ...(String(purchase.notes || "").trim() && String(purchase.notes || "").trim().toLowerCase() !== String(purchase.additionalInformation || "").trim().toLowerCase()
        ? [["Baker notes", purchase.notes]]
        : [])
    ];
    const resolvedProductName = String(order.product?.name || linkedProduct?.name || "").trim();
    if (resolvedProductName) fields.push(["Product", resolvedProductName]);
    if (order.packageOffering) fields.push(["Package", order.packageOffering.title]);
    else if (linkedPackage) fields.push(["Package", linkedPackage.title]);
    if (Array.isArray(order.selections || purchase.selections)) {
      const seenSelectionPairs = new Set();
      const seenDimValues = new Set();
      (order.selections || purchase.selections).forEach(selection => {
        const label = String(selection.label || "").trim();
        const sizeText = (selection.sizes || []).map(tier => `Tier ${tier.tier}: ${[tier.height && `H ${tier.height} in`, tier.width && `W ${tier.width} in`].filter(Boolean).join(", ")}`).join("; ");
        const combined = [selection.value, sizeText].filter(Boolean).join(" · ").trim();
        if (!label || !combined) return;
        const pairKey = `${label.toLowerCase()}::${combined.toLowerCase()}`;
        if (seenSelectionPairs.has(pairKey)) return;
        if (/^(?:size|layers|tiers|layers\s*\/\s*tiers|tiers\s*\/\s*layers)$/i.test(label)) {
          const valKey = combined.toLowerCase();
          if (seenDimValues.has(valKey)) return;
          seenDimValues.add(valKey);
        }
        seenSelectionPairs.add(pairKey);
        fields.push([label, combined]);
      });
    }
    const packageItems = order.items || purchase.items;
    if (Array.isArray(packageItems)) {
      const items = packageItems.map(item => {
        const pid = item.productId;
        const product = pid != null && pid !== ""
          ? (sfOrders.products || []).find(candidate =>
              candidate.id === String(pid) || Number(candidate.dbId) === Number(pid)
            )
          : null;
        const resolvedName = String(item.product?.name || product?.name || item.name || item.title || "").trim();
        if (resolvedName) return resolvedName;
        return pid != null && pid !== "" ? `Item #${pid}` : "";
      }).filter(Boolean);
      const isSingleDuplicateOfProduct = items.length === 1
        && resolvedProductName
        && items[0].toLowerCase() === resolvedProductName.toLowerCase();
      if (items.length && !isSingleDuplicateOfProduct) fields.push(["Items", items.join(", ")]);
    }
    const packageInclusions = order.inclusions || purchase.inclusions;
    if (Array.isArray(packageInclusions) && packageInclusions.length) {
      fields.push(["Package inclusions", packageInclusions.map(item => String(item.name || item).trim()).filter(Boolean).join(", ")]);
    }
    fields.filter(([, value]) => value !== undefined && value !== null && value !== "").forEach(([label, value]) => {
      const row = document.createElement("div");
      const key = document.createElement("dt");
      key.textContent = label;
      const content = document.createElement("dd");
      content.textContent = String(value);
      row.append(key, content);
      detailList.append(row);
    });

    details.append(toggle, detailList);
    card.append(summary, details);

    if (order.estimatedArrivalTime || order.priceChangeNote) {
      const infoStrip = document.createElement("div");
      infoStrip.style.cssText = "margin:8px 0 4px;padding:8px 10px;border-radius:10px;background:#fff8fa;border:1px solid #f5d5de;font-size:0.82rem;color:#5a4048;display:flex;flex-direction:column;gap:4px;";
      if (order.estimatedArrivalTime) {
        const etaLine = document.createElement("div");
        etaLine.innerHTML = `<strong>Est. Arrival (ETA):</strong> ${escapeProfileText(order.estimatedArrivalTime)}`;
        infoStrip.append(etaLine);
      }
      if (order.priceChangeNote) {
        const noteLine = document.createElement("div");
        noteLine.innerHTML = `<strong>Price Update Note:</strong> ${escapeProfileText(order.priceChangeNote)}`;
        infoStrip.append(noteLine);
      }
      card.append(infoStrip);
    }

    const orderStatusLc = String(order.status || "").trim().toLowerCase();
    const prodStatusLc = String(order.productionStatus || "").trim().toLowerCase();
    const payStatusLc = payStatusRawLc;
    const isPaid = payStatusLc === "paid" || payStatusLc === "completed";
    const isPartialPaid = payStatusLc === "partial_paid";
    const isCashSelected = isPartialPaid
      ? /\bcash\b/i.test(String(order.balancePaymentMethod || ""))
      : /\bcash\b/i.test(String(order.paymentMethod || ""));
    const isCancelled = orderStatusLc === "cancelled" || prodStatusLc === "cancelled";
    const isReady = orderStatusLc === "ready" || prodStatusLc === "ready";
    const isCompleted = Boolean(order.received) || orderStatusLc === "completed" || prodStatusLc === "completed";
    const isInProgressOrReady = ["confirmed", "processing", "preparing", "ready", "completed"].includes(orderStatusLc)
      || ["confirmed", "preparing", "baking", "decorating", "ready", "completed"].includes(prodStatusLc);
    const numericPayable = numericPayableRaw;
    const isOrderConfirmed = order.bookingOnly
      ? (Boolean(order.confirmedPrice) || (isInProgressOrReady && numericPayable > 0))
      : (isInProgressOrReady && numericPayable > 0);

    if (depositPaid > 0 || depositRequired > 0 || deliveryFee > 0) {
      const breakdownStrip = document.createElement("div");
      breakdownStrip.className = "profile-payment-breakdown";
      const rows = [];
      if (subtotalAmount > 0 && (discountAmount > 0 || deliveryFee > 0 || depositRequired > 0)) {
        rows.push(`<div class="profile-breakdown-row"><span class="profile-breakdown-label">Base / Subtotal</span><strong class="profile-breakdown-val">${escapeProfileText(fmtPhp(subtotalAmount))}</strong></div>`);
      }
      if (discountAmount > 0) {
        rows.push(`<div class="profile-breakdown-row"><span class="profile-breakdown-label">Promo Discount</span><strong class="profile-breakdown-val is-paid-accent">−${escapeProfileText(fmtPhp(discountAmount))}</strong></div>`);
      }
      if (!isVenuePkg && deliveryFee > 0) {
        rows.push(`<div class="profile-breakdown-row"><span class="profile-breakdown-label">Delivery Fee<small>Excluded from 50% downpayment</small></span><strong class="profile-breakdown-val">${escapeProfileText(fmtPhp(deliveryFee))}</strong></div>`);
      }
      if (depositPaid > 0) {
        rows.push(`<div class="profile-breakdown-row is-paid-accent"><span class="profile-breakdown-label">50% Downpayment Paid${isVenuePkg ? "" : "<small>Excludes delivery fee</small>"}</span><strong class="profile-breakdown-val">${escapeProfileText(fmtPhp(depositPaid))}</strong></div>`);
        if (!isPaid && remainingBalance > 0) {
          rows.push(`<div class="profile-breakdown-row is-balance-accent"><span class="profile-breakdown-label">Remaining Balance${isVenuePkg ? "" : "<small>Includes delivery fee</small>"}</span><strong class="profile-breakdown-val">${escapeProfileText(fmtPhp(remainingBalance))}</strong></div>`);
        }
      } else if (depositRequired >= 20 && !isPaid && !isCancelled && !isCompleted) {
        rows.push(`<div class="profile-breakdown-row is-balance-accent"><span class="profile-breakdown-label">50% Downpayment Required${isVenuePkg ? "" : "<small>Excludes delivery fee</small>"}</span><strong class="profile-breakdown-val">${escapeProfileText(fmtPhp(depositRequired))}</strong></div>`);
      }
      if (isPartialPaid && !isOrderConfirmed && !isCancelled && !isCompleted) {
        rows.push(`<div class="profile-partial-wait">Awaiting bakery confirmation before remaining balance unlocks.</div>`);
      }
      if (rows.length) {
        breakdownStrip.innerHTML = rows.join("");
        card.append(breakdownStrip);
      }
    }

    const canPayDeposit = Boolean(actions.onPayBooking)
      && !isPaid
      && !isPartialPaid
      && !isOrderConfirmed
      && !isCancelled
      && !isCompleted
      && depositRequired >= 20;
    const canPayBalance = Boolean(actions.onPayBooking)
      && isPartialPaid
      && isOrderConfirmed
      && remainingBalance > 0
      && !isCashSelected
      && !isCancelled
      && !isCompleted;
    const canPayFull = Boolean(actions.onPayBooking)
      && !isPartialPaid
      && !isPaid
      && isOrderConfirmed
      && numericPayable > 0
      && !isCashSelected
      && !isCancelled
      && !isCompleted;
    const activePaymentStage = canPayDeposit ? "deposit" : (canPayBalance ? "balance" : (canPayFull ? "full" : ""));
    const activePaymentAmount = activePaymentStage === "deposit"
      ? depositRequired
      : (activePaymentStage === "balance" ? remainingBalance : numericPayable);
    const payableAmountText = activePaymentAmount > 0 ? fmtPhp(activePaymentAmount) : "";
    const canPayBooking = Boolean(activePaymentStage && payableAmountText);
    if (canPayBooking) {
      const paymentDialog = document.createElement("dialog");
      paymentDialog.className = "profile-order-dialog profile-booking-payment-dialog";
      const paymentForm = document.createElement("form");
      paymentForm.className = "profile-order-feedback";
      const dialogHeading = activePaymentStage === "deposit"
        ? `Pay 50% Downpayment · ${escapeProfileText(payableAmountText)}`
        : (activePaymentStage === "balance"
          ? `Pay Remaining Balance · ${escapeProfileText(payableAmountText)}`
          : `Pay order · ${escapeProfileText(payableAmountText)}`);
      const stageNote = activePaymentStage === "deposit"
        ? `<p style="margin:0;font-size:0.82rem;color:#7a4e5e;">A 50% downpayment of the estimated order base (excluding delivery fee) is required via secure online payment.</p>`
        : (activePaymentStage === "balance"
          ? `<p style="margin:0;font-size:0.82rem;color:#7a4e5e;">Includes remaining 50% order balance${deliveryFee > 0 ? ` + ${escapeProfileText(fmtPhp(deliveryFee))} delivery fee` : ""} after your ${escapeProfileText(fmtPhp(depositPaid))} downpayment.</p>`
          : "");
      const cashOptionHtml = activePaymentStage === "deposit"
        ? ""
        : "<option>Cash on pickup / delivery</option>";
      paymentForm.innerHTML = `<div class="profile-order-dialog-header"><h3>${dialogHeading}</h3><button type="button" data-close-payment>Cancel</button></div>${stageNote}<label>Choose payment method <select name="paymentMethod" required><option value="">Choose a method</option><option>GCash</option><option>Maya</option><option>QRPh</option><option>Tonik</option><option>BPI</option><option>GoTyme</option><option>MariBank</option><option>Credit or debit card</option>${cashOptionHtml}</select></label><button type="submit">${activePaymentStage === "deposit" ? "Pay 50% Downpayment" : (activePaymentStage === "balance" ? "Pay Remaining Balance" : "Pay now")}</button><p role="status" aria-live="polite"></p>`;
      paymentForm.querySelector("[data-close-payment]").addEventListener("click", () => paymentDialog.close());
      paymentDialog.addEventListener("click", e => { if (e.target === paymentDialog) paymentDialog.close(); });
      paymentForm.addEventListener("submit", event => {
        event.preventDefault();
        if (!paymentForm.reportValidity()) return;
        const submit = paymentForm.querySelector('button[type="submit"]');
        const message = paymentForm.querySelector('[role="status"]');
        submit.disabled = true;
        actions.onPayBooking(order, new FormData(paymentForm).get("paymentMethod"), activePaymentStage)
          .then(async paidOrder => {
            if (paidOrder && paidOrder.checkoutUrl) {
              let parsedCheckoutUrl = null;
              try {
                parsedCheckoutUrl = new URL(String(paidOrder.checkoutUrl));
              } catch {
                parsedCheckoutUrl = null;
              }
              const host = parsedCheckoutUrl ? parsedCheckoutUrl.hostname.toLowerCase() : "";
              const isAllowedGatewayHost = parsedCheckoutUrl
                && parsedCheckoutUrl.protocol === "https:"
                && (
                  host === "xendit.co" || host.endsWith(".xendit.co")
                  || host === "paymongo.com" || host.endsWith(".paymongo.com")
                  || host === "pm.link" || host.endsWith(".pm.link")
                );
              if (!isAllowedGatewayHost) {
                throw new Error("Received an invalid payment checkout URL. Please try again.");
              }
              message.textContent = "Redirecting to secure payment…";
              window.location.href = parsedCheckoutUrl.toString();
              return;
            }
            Object.assign(order, paidOrder);
            paymentDialog.close();
            await actions.onRefresh?.();
          })
          .catch(error => {
            console.error("Could not pay the order.", error);
            message.textContent = error.message || "Payment could not be completed. Please try again.";
            submit.disabled = false;
          });
      });
      paymentDialog.append(paymentForm);
      const paymentButton = document.createElement("button");
      paymentButton.type = "button";
      paymentButton.className = "profile-order-pay";
      paymentButton.textContent = activePaymentStage === "deposit"
        ? `Pay 50% Downpayment · ${payableAmountText}`
        : (activePaymentStage === "balance"
          ? `Pay Remaining Balance · ${payableAmountText}`
          : `Pay now · ${payableAmountText}`);
      paymentButton.addEventListener("click", () => {
        paymentForm.reset();
        const stEl = paymentForm.querySelector('[role="status"]');
        if (stEl) stEl.textContent = "";
        const subBtn = paymentForm.querySelector('button[type="submit"]');
        if (subBtn) subBtn.disabled = false;
        paymentDialog.showModal();
      });
      card.append(paymentButton, paymentDialog);
    }

    const canMarkReceived = Boolean(actions.onReceived)
      && !canPayBooking
      && isPaid
      && !order.received
      && isReady;
    const canLeaveHistoryReview = !canMarkReceived
      && !canPayBooking
      && Boolean(actions.onReview)
      && !order.hasFeedback
      && isCompleted;
    if (!canMarkReceived && !canLeaveHistoryReview) {
      list.append(card);
      return;
    }

    const feedbackDialog = document.createElement("dialog");
    feedbackDialog.className = "profile-order-dialog profile-order-feedback-dialog";
    const feedbackForm = document.createElement("form");
    feedbackForm.className = "profile-order-feedback";
    feedbackForm.innerHTML = `<div class="profile-order-dialog-header"><h3>How was your order?</h3><button type="button" data-close-feedback>Cancel</button></div><div class="profile-rating-field"><span class="profile-rating-label">Rate your experience</span><div class="profile-star-picker" role="radiogroup" aria-label="Rate your experience"><div class="profile-star-row">${[1, 2, 3, 4, 5].map(n => `<button type="button" class="profile-star-btn" data-star-value="${n}" role="radio" aria-checked="false" aria-label="${n} star${n === 1 ? "" : "s"}">★</button>`).join("")}</div></div><input type="hidden" name="rating" value=""></div><label>Your feedback <textarea name="comment" required maxlength="1000"></textarea></label><button type="submit">Submit feedback</button><p role="status" aria-live="polite"></p>`;
    const ratingInput = feedbackForm.querySelector('input[name="rating"]');
    const starPicker = feedbackForm.querySelector(".profile-star-picker");
    const starButtons = [...feedbackForm.querySelectorAll(".profile-star-btn")];
    let selectedStars = 0;
    let hoveredStars = 0;
    const renderStarPicker = () => {
      const displayCount = hoveredStars || selectedStars;
      starButtons.forEach(btn => {
        const val = Number(btn.dataset.starValue || 0);
        btn.classList.toggle("is-filled", val <= displayCount);
        btn.classList.toggle("is-selected", val <= selectedStars);
        btn.setAttribute("aria-checked", String(val === selectedStars));
      });
    };
    const setStarRating = val => {
      selectedStars = Math.max(0, Math.min(5, Number(val) || 0));
      hoveredStars = 0;
      if (ratingInput) ratingInput.value = selectedStars > 0 ? String(selectedStars) : "";
      renderStarPicker();
    };
    starButtons.forEach(btn => {
      const val = Number(btn.dataset.starValue || 0);
      btn.addEventListener("click", () => {
        setStarRating(val);
        const stEl = feedbackForm.querySelector('[role="status"]');
        if (stEl && /select a star rating/i.test(stEl.textContent || "")) stEl.textContent = "";
      });
      btn.addEventListener("pointerenter", e => {
        if (e.pointerType === "mouse") {
          hoveredStars = val;
          renderStarPicker();
        }
      });
      btn.addEventListener("keydown", e => {
        if (e.key === "ArrowRight" || e.key === "ArrowUp") {
          e.preventDefault();
          const next = Math.min(5, (selectedStars || 0) + 1);
          setStarRating(next);
          starButtons[next - 1]?.focus();
        } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
          e.preventDefault();
          const prev = Math.max(1, (selectedStars || 2) - 1);
          setStarRating(prev);
          starButtons[prev - 1]?.focus();
        }
      });
    });
    starPicker?.addEventListener("pointerleave", () => {
      if (hoveredStars) {
        hoveredStars = 0;
        renderStarPicker();
      }
    });
    feedbackForm.addEventListener("reset", () => {
      setStarRating(0);
    });
    feedbackForm.querySelector("[data-close-feedback]").addEventListener("click", () => feedbackDialog.close());
    feedbackDialog.addEventListener("click", e => { if (e.target === feedbackDialog) feedbackDialog.close(); });
    let receivedConfirmed = false;
    feedbackDialog.addEventListener("close", () => {
      if (receivedConfirmed) {
        actions.onRefresh?.();
      }
    });
    feedbackDialog.append(feedbackForm);
    feedbackForm.addEventListener("submit", event => {
      event.preventDefault();
      const message = feedbackForm.querySelector('[role="status"]');
      if (selectedStars < 1 || selectedStars > 5) {
        window.angelizLoadingOverlay?.hide?.();
        if (message) message.textContent = "Please select a star rating (1–5).";
        starButtons[0]?.focus();
        return;
      }
      if (!feedbackForm.reportValidity() || !actions.onReview) return;
      const formData = new FormData(feedbackForm);
      const submit = feedbackForm.querySelector('button[type="submit"]');
      submit.disabled = true;
      actions.onReview(order, { rating: selectedStars, comment: String(formData.get("comment") || "").trim() })
        .then(async result => {
          receivedConfirmed = false;
          order.hasFeedback = true;
          feedbackDialog.close();
          document.dispatchEvent(new CustomEvent("storefront:feedback-submitted", { detail: { review: result.review, order: result.order } }));
          await actions.onRefresh?.();
        })
        .catch(error => {
          console.error("Could not submit order feedback.", error);
          message.textContent = error.message || "Feedback could not be submitted. Please try again.";
          submit.disabled = false;
        });
    });

    if (canMarkReceived) {
      const receivedError = document.createElement("p");
      receivedError.className = "profile-order-error";
      receivedError.setAttribute("role", "alert");
      receivedError.hidden = true;
      const receivedButton = document.createElement("button");
      receivedButton.type = "button";
      receivedButton.className = "profile-order-received";
      receivedButton.textContent = "Received";
      receivedButton.addEventListener("click", async () => {
        receivedButton.disabled = true;
        receivedError.hidden = true;
        receivedError.textContent = "";
        try {
          const updated = await actions.onReceived(order);
          Object.assign(order, updated);
          receivedConfirmed = true;
          status.textContent = "Received";
          feedbackForm.reset();
          feedbackDialog.showModal();
        } catch (error) {
          console.error("Could not mark the order received.", error);
          receivedError.textContent = error.message || "Could not mark order as received.";
          receivedError.hidden = false;
          receivedButton.disabled = false;
        }
      });
      card.append(receivedButton, receivedError, feedbackDialog);
    } else {
      const reviewButton = document.createElement("button");
      reviewButton.type = "button";
      reviewButton.className = "profile-order-received";
      reviewButton.dataset.openDialog = "true";
      reviewButton.textContent = "Leave Feedback";
      reviewButton.addEventListener("click", () => {
        feedbackForm.reset();
        const stEl = feedbackForm.querySelector('[role="status"]');
        if (stEl) stEl.textContent = "";
        const subBtn = feedbackForm.querySelector('button[type="submit"]');
        if (subBtn) subBtn.disabled = false;
        feedbackDialog.showModal();
      });
      card.append(reviewButton, feedbackDialog);
    }
    list.append(card);
  });
  if (orders.length > PAGE_SIZE) {
    const pager = document.createElement("nav");
    pager.className = "sf-pagination-bar";
    pager.dataset.profileOrdersPager = "";
    pager.setAttribute("aria-label", "Orders pagination");
    const startItem = (currentPage - 1) * PAGE_SIZE + 1;
    const endItem = Math.min(orders.length, currentPage * PAGE_SIZE);
    pager.innerHTML = `
      <button type="button" class="sf-page-btn" data-po-prev ${currentPage <= 1 ? "disabled" : ""}>Prev</button>
      <span class="sf-page-meta">Showing ${startItem}–${endItem} of ${orders.length} · Page ${currentPage} / ${totalPages}</span>
      <button type="button" class="sf-page-btn" data-po-next ${currentPage >= totalPages ? "disabled" : ""}>Next</button>
    `;
    pager.querySelector("[data-po-prev]")?.addEventListener("click", () => {
      if (currentPage > 1) {
        panel.dataset.ordersPage = String(currentPage - 1);
        renderProfileOrders(panel, orders, actions);
      }
    });
    pager.querySelector("[data-po-next]")?.addEventListener("click", () => {
      if (currentPage < totalPages) {
        panel.dataset.ordersPage = String(currentPage + 1);
        renderProfileOrders(panel, orders, actions);
      }
    });
    list.insertAdjacentElement("afterend", pager);
  }
}

window.initializeProfileFragment = async function initializeProfileFragment(root) {
  const form = root.querySelector("#profileFragmentForm");
  if (!form) throw new TypeError("The customer profile form is missing.");

  const profileKey = "angeliz_customer_profile";
  const sessionKey = "angeliz_customer_session";
  const favoritesKey = "angeliz_header_favorites";
  const phoneNumberPattern = /^09[0-9]{9}$/;
  const fields = {
    fullName: form.elements.fullName,
    email: form.elements.email,
    phone: form.elements.phone,
    address: form.elements.address,
    notes: form.elements.notes
  };
  const saveButton = form.querySelector(".profile-save-button");
  const verifyButtons = {
    email: root.querySelector('[data-profile-verify="email"]')
  };
  const verificationCodeInputs = {
    email: root.querySelector('[data-verification-code="email"]')
  };
  const status = root.querySelector("#profileStatus");
  const content = root.querySelector(".profile-dashboard-content");
  const mobileLayout = window.matchMedia("(max-width: 800px)");
  if (!saveButton) throw new TypeError("The customer profile save button is missing.");
  if (!verifyButtons.email) {
    throw new TypeError("The customer profile email verification button is missing.");
  }
  if (!verificationCodeInputs.email) {
    throw new TypeError("The customer profile email verification input is missing.");
  }
  let activeProfileTab = "account";
  let profile = {};
  let session = null;

  try {
    const savedProfiles = await window.storefrontApi.get("/api/storefront/profiles");
    profile = savedProfiles[0] || {};
  } catch (error) {
    console.error("Could not load customer profile from the server.", error);
    status.textContent = "Your profile could not be loaded right now.";
  }

  if (window.angelizAuthenticatedCustomer) {
    profile = {
      ...profile,
      fullName: profile.fullName || window.angelizAuthenticatedCustomer.name || "",
      email: profile.email || window.angelizAuthenticatedCustomer.email || ""
    };
    session = {
      mode: "authenticated",
      email: profile.email,
      signedInAt: new Date().toISOString()
    };
  } else {
    status.textContent = "Please sign in to view and update your customer profile.";
  }

  fields.fullName.value = typeof profile.fullName === "string" ? profile.fullName : "";
  fields.email.value = typeof profile.email === "string" && profile.email
    ? profile.email
    : typeof session?.email === "string" ? session.email : "";
  fields.phone.value = typeof profile.phone === "string" ? profile.phone : "";
  fields.address.value = typeof profile.address === "string" ? profile.address : "";
  fields.notes.value = typeof profile.notes === "string" ? profile.notes : "";
  fields.email.readOnly = false;
  fields.phone.disabled = false;

  if (typeof window.angelizAttachDeliveryAutocomplete === "function" && fields.address) {
    window.angelizAttachDeliveryAutocomplete(fields.address, {
      getIsDelivery: () => true,
      enforceRange: false
    });
  }

  function readFormValues() {
    return {
      fullName: fields.fullName.value.trim(),
      email: fields.email.value.trim(),
      phone: fields.phone.value.trim(),
      address: fields.address.value.trim(),
      notes: fields.notes.value.trim()
    };
  }

  let savedFormValues = readFormValues();

  function isEmailChanged() {
    return fields.email.value.trim().toLowerCase() !== savedFormValues.email.trim().toLowerCase();
  }

  function hasUnsavedNonEmailChanges() {
    const currentValues = readFormValues();
    return Object.keys(savedFormValues).some(key => (
      key !== "email" && savedFormValues[key] !== currentValues[key]
    ));
  }

  function updateSaveButtonVisibility() {
    saveButton.hidden = !hasUnsavedNonEmailChanges();
    status.textContent = "";
  }

  let emailVerifyCodeSent = false;
  let lastVerificationEmail = "";

  function updateVerifyButtonVisibility() {
    const currentEmail = fields.email.value.trim().toLowerCase();
    if (emailVerifyCodeSent && currentEmail !== lastVerificationEmail) {
      emailVerifyCodeSent = false;
      lastVerificationEmail = "";
      if (verificationCodeInputs.email) {
      verificationCodeInputs.email.value = "";
      verificationCodeInputs.email.__agSyncOtpFromOriginal?.();
    }
      if (verifyButtons.email) verifyButtons.email.textContent = "Verify";
    }
    const needsEmailVerify = Boolean(currentEmail) && (!profile.emailVerified || isEmailChanged());
    if (verifyButtons.email) verifyButtons.email.hidden = !needsEmailVerify;
    if (verificationCodeInputs.email) verificationCodeInputs.email.hidden = !needsEmailVerify;
  }

  if (verifyButtons.email) {
    verifyButtons.email.addEventListener("click", async () => {
      const targetEmail = fields.email.value.trim();
      if (!targetEmail || !fields.email.reportValidity()) return;
      const codeInput = verificationCodeInputs.email;
      const enteredCode = String(codeInput?.value || "").trim();
      if (emailVerifyCodeSent && !enteredCode) {
        status.textContent = "Please enter the 6-digit verification code sent to your email.";
        codeInput?.focus();
        return;
      }
      verifyButtons.email.disabled = true;
      try {
        if (emailVerifyCodeSent && enteredCode) {
          const res = await window.storefrontApi.verifyEmailCode(enteredCode, targetEmail);
          const verifiedEmail = res?.email || targetEmail;
          profile.email = verifiedEmail;
          profile.emailVerified = true;
          fields.email.value = verifiedEmail;
          savedFormValues.email = verifiedEmail;
          if (window.angelizAuthenticatedCustomer) {
            window.angelizAuthenticatedCustomer.email = verifiedEmail;
          }
          localStorage.setItem(profileKey, JSON.stringify(profile));
          emailVerifyCodeSent = false;
          lastVerificationEmail = "";
          verifyButtons.email.textContent = "Verify";
          if (codeInput) codeInput.value = "";
          updateVerifyButtonVisibility();
          updateSaveButtonVisibility();
          updateCustomerSummary();
          document.dispatchEvent(new CustomEvent("customer:session-changed"));
          status.textContent = "Your email address has been verified and updated.";
        } else {
          const res = await window.storefrontApi.sendEmailVerification(targetEmail);
          if (res?.emailVerified) {
            profile.emailVerified = true;
            emailVerifyCodeSent = false;
            lastVerificationEmail = "";
            updateVerifyButtonVisibility();
            status.textContent = "Your email address is already verified.";
          } else {
            emailVerifyCodeSent = true;
            lastVerificationEmail = targetEmail.toLowerCase();
            verifyButtons.email.textContent = "Confirm OTP";
            codeInput?.focus();
            status.textContent = res.message || `6-digit OTP sent to ${targetEmail}. Enter it and click Confirm OTP.`;
          }
        }
      } catch (err) {
        status.textContent = err.message || "Could not process email verification.";
      } finally {
        verifyButtons.email.disabled = false;
      }
    });
  }

  function updateFormControls(event) {
    if (
      event?.target === verificationCodeInputs.email
      || event?.target?.classList?.contains?.("ag-otp-box")
    ) {
      return;
    }
    updateSaveButtonVisibility();
    updateVerifyButtonVisibility();
  }

  updateVerifyButtonVisibility();
  form.addEventListener("input", updateFormControls);
  form.addEventListener("change", updateFormControls);

  const profileEmailEl = root.querySelector("[data-profile-email]");

  function updateCustomerSummary() {
    const fullName = fields.fullName.value.trim() || "Customer";
    root.querySelector("[data-profile-name]").textContent = fullName;
    if (profileEmailEl) {
      profileEmailEl.textContent = fields.email.value || "";
    }
    root.querySelector("[data-profile-avatar]").textContent = fullName
      .split(/\s+/)
      .slice(0, 2)
      .map(part => part.charAt(0).toUpperCase())
      .join("");
  }

  let currentFavorites = [...(getSafeStorefront().favorites || [])];
  async function getCatalogProductsForFavorites() {
    if (typeof storefront !== "undefined" && Array.isArray(storefront.products) && storefront.products.length) {
      return storefront.products;
    }
    const safeProducts = getSafeStorefront().products;
    if (Array.isArray(safeProducts) && safeProducts.length) {
      return safeProducts;
    }
    try {
      const products = await window.storefrontApi.get("/api/storefront/products");
      if (Array.isArray(products)) {
        if (window.storefrontData && typeof window.storefrontData === "object") {
          window.storefrontData.products = products;
        }
        return products;
      }
    } catch (error) {
      console.error("Could not load catalog products for favorites.", error);
    }
    return Array.isArray(safeProducts) ? safeProducts : null;
  }

  async function readFavorites(catalog) {
    try {
      const saved = await window.storefrontApi.get("/api/storefront/favorites");
      if (!Array.isArray(saved)) throw new TypeError("Saved favorites must be an array of product IDs.");
      const productList = Array.isArray(catalog) ? catalog : (await getCatalogProductsForFavorites() || []);
      const productIds = new Set(productList.map(product => product.id));
      currentFavorites = productIds.size ? saved.filter(id => productIds.has(id)) : saved;
      return currentFavorites;
    } catch (error) {
      console.error("Could not read saved customer favorites.", error);
      return currentFavorites;
    }
  }

  async function renderFavorites() {
    const list = root.querySelector("[data-profile-favorites]");
    const catalog = await getCatalogProductsForFavorites();
    const favorites = await readFavorites(catalog);
    list.replaceChildren();

    if (!favorites || !Array.isArray(catalog)) {
      list.textContent = "Favorites could not be loaded from this browser.";
      root.querySelector("[data-profile-favorite-count]").textContent = "—";
      return;
    }

    const products = favorites
      .map(id => catalog.find(product => product.id === id))
      .filter(Boolean);
    root.querySelector("[data-profile-favorite-count]").textContent = String(products.length);

    if (products.length === 0) {
      const empty = document.createElement("p");
      empty.className = "profile-empty-state";
      empty.textContent = "Save a menu item with the heart button and it will appear here.";
      list.append(empty);
      return;
    }

    products.forEach(product => {
      const card = document.createElement("article");
      card.className = "profile-favorite-card";
      if (product.image) {
        const image = document.createElement("img");
        image.src = /^(https?:|data:|blob:|\/)/i.test(product.image) ? product.image : `../assets/${product.image}`;
        image.alt = "";
        image.loading = "lazy";
        card.append(image);
      }

      const details = document.createElement("div");
      details.className = "profile-favorite-details";
      const name = document.createElement("h4");
      name.textContent = product.name;
      const meta = document.createElement("p");
      meta.textContent = [product.category, product.price].filter(Boolean).join(" · ");
      details.append(name, meta);

      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "profile-favorite-remove";
      remove.dataset.profileRemoveFavorite = product.id;
      remove.setAttribute("aria-label", `Remove ${product.name} from favorites`);
      remove.innerHTML = '<i class="fa-solid fa-heart-crack" aria-hidden="true"></i><span>Remove</span>';
      card.append(details, remove);
      list.append(card);
    });
  }

  const PROFILE_TAB_KEY = "angeliz_profile_active_tab";
  const allowedProfileTabs = new Set(["account", "active-orders", "history", "reviews", "saved", "favorites"]);
  try {
    const storedTab = sessionStorage.getItem(PROFILE_TAB_KEY);
    if (storedTab && allowedProfileTabs.has(storedTab)) {
      activeProfileTab = storedTab;
    }
  } catch (_e) {}

  function selectProfileTab(tabName) {
    activeProfileTab = tabName;
    try {
      if (allowedProfileTabs.has(tabName)) sessionStorage.setItem(PROFILE_TAB_KEY, tabName);
    } catch (_e) {}
    root.querySelectorAll("[data-profile-tab]").forEach(button => {
      const isActive = button.dataset.profileTab === tabName;
      button.classList.toggle("is-active", isActive);
      if (isActive) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
      if (mobileLayout.matches) button.setAttribute("aria-expanded", String(isActive));
      else button.removeAttribute("aria-expanded");
    });
    root.querySelectorAll("[data-profile-panel]").forEach(panel => {
      panel.hidden = panel.dataset.profilePanel !== tabName;
    });
  }

  function syncProfileLayout() {
    root.querySelectorAll("[data-profile-panel]").forEach(panel => {
      const slot = root.querySelector(`[data-profile-slot="${panel.dataset.profilePanel}"]`);
      if (mobileLayout.matches) slot.append(panel);
      else content.append(panel);
    });
    selectProfileTab(activeProfileTab || "account");
  }

  updateCustomerSummary();
  renderFavorites();
  if (window.__angelizProfileAbort) {
    window.__angelizProfileAbort.abort();
  }
  const profileAbort = new AbortController();
  window.__angelizProfileAbort = profileAbort;

  const urlParams = new URLSearchParams(window.location.search);
  const paymongoStatus = urlParams.get("paymongo");
  const paymongoEntityType = urlParams.get("entityType");
  const paymongoEntityId = urlParams.get("entityId");
  const clearPaymongoQuery = () => {
    const cleanUrl = `${window.location.pathname}${window.location.hash || "#profile"}`;
    window.history.replaceState({}, "", cleanUrl);
  };
  const showPaymongoOrderBanner = (text, tone = "info") => {
    if (status) status.textContent = text;
    const activeOrdersPanel = root.querySelector('[data-profile-panel="active-orders"]');
    if (!activeOrdersPanel) return;
    let banner = activeOrdersPanel.querySelector("[data-paymongo-status-banner]");
    if (!banner) {
      banner = document.createElement("div");
      banner.dataset.paymongoStatusBanner = "";
      banner.setAttribute("role", "status");
      banner.setAttribute("aria-live", "polite");
      activeOrdersPanel.prepend(banner);
    }
    const isSuccess = tone === "success";
    const isWarn = tone === "warn";
    banner.style.cssText = [
      "margin:0 0 14px", "padding:11px 14px", "border-radius:12px", "font-size:13px", "font-weight:700",
      isSuccess
        ? "background:#ecfdf5;border:1px solid #6ee7b7;color:#065f46;"
        : (isWarn ? "background:#fef3c7;border:1px solid #f59e0b;color:#92400e;" : "background:#fff8fa;border:1px solid #f0c9d4;color:#7a4e5e;")
    ].join(";");
    banner.textContent = text;
  };
  let paymongoVerifyPromise = Promise.resolve();
  if (paymongoStatus === "success" && paymongoEntityType && paymongoEntityId) {
    selectProfileTab("active-orders");
    showPaymongoOrderBanner("Verifying your online payment…", "info");
    paymongoVerifyPromise = window.storefrontApi.verifyPaymongoReturn(paymongoEntityType, paymongoEntityId)
      .then(res => {
        if (res?.paymentStatus === "partial_paid" || res?.paymentStage === "deposit") {
          showPaymongoOrderBanner("50% downpayment confirmed! Status: Partial Paid. Your remaining balance will unlock once the bakery confirms your order.", "warn");
        } else if (res?.paid) {
          showPaymongoOrderBanner("Thank you! Your full payment has been confirmed.", "success");
        } else {
          showPaymongoOrderBanner("Your payment is still processing. Please refresh in a moment to see the updated status.", "info");
        }
      })
      .catch(() => {
        showPaymongoOrderBanner("We could not verify your payment right away. Please refresh in a moment.", "warn");
      })
      .finally(clearPaymongoQuery);
  } else if (paymongoStatus === "cancelled") {
    selectProfileTab("active-orders");
    showPaymongoOrderBanner("Payment was cancelled. You can retry anytime from your Active Orders.", "warn");
    clearPaymongoQuery();
  }

  paymongoVerifyPromise.then(() => Promise.all([
    window.storefrontApi.get("/api/storefront/orders"),
    window.storefrontApi.get("/api/storefront/reviews/customer"),
    window.storefrontApi.get("/api/storefront/saved-designs")
  ])).then(([orders, reviews, designs]) => {
    if (profileAbort.signal.aborted || !root.isConnected) return;
    const customerOrders = Array.isArray(orders) ? orders : [];
    const customerReviews = Array.isArray(reviews) ? reviews : [];
    const historyStatuses = ["completed", "cancelled", "completed-preview", "cancelled-preview"];
    const orderIsActive = order => !order.received && !historyStatuses.includes(String(order.status || "").toLowerCase());
    const orderIsHistory = order => Boolean(order.received) || historyStatuses.includes(String(order.status || "").toLowerCase());
    const activeOrders = customerOrders.filter(orderIsActive);
    const historyOrders = customerOrders.filter(orderIsHistory);
    root.querySelectorAll("[data-profile-order-count]").forEach(count => {
      count.textContent = String(activeOrders.length);
    });
    root.querySelector("[data-profile-review-count]").textContent = String(customerReviews.length);
    const ordersPanel = root.querySelector('[data-profile-panel="active-orders"]');
    const historyPanel = root.querySelector('[data-profile-panel="history"]');
    const savedPanel = root.querySelector('[data-profile-panel="saved"]');
    const reviewsPanel = root.querySelector('[data-profile-panel="reviews"]');
    let lastProfileActivitySig = JSON.stringify({ o: customerOrders, r: customerReviews });
    const refreshCustomerActivity = async (forceRender = true) => {
      if (!forceRender && root.querySelector("dialog[open]")) return;
      const [updatedOrders, updatedReviews] = await Promise.all([
        window.storefrontApi.get("/api/storefront/orders"),
        window.storefrontApi.get("/api/storefront/reviews/customer")
      ]);
      if (profileAbort.signal.aborted || !root.isConnected) return;
      if (!forceRender && root.querySelector("dialog[open]")) return;
      const matchingOrders = Array.isArray(updatedOrders) ? updatedOrders : [];
      const filteredReviews = Array.isArray(updatedReviews) ? updatedReviews : [];
      const nextSig = JSON.stringify({ o: matchingOrders, r: filteredReviews });
      if (!forceRender && nextSig === lastProfileActivitySig) return;
      lastProfileActivitySig = nextSig;
      const updatedActiveOrders = matchingOrders.filter(orderIsActive);
      const updatedHistoryOrders = matchingOrders.filter(orderIsHistory);
      root.querySelectorAll("[data-profile-order-count]").forEach(count => { count.textContent = String(updatedActiveOrders.length); });
      const revCount = root.querySelector("[data-profile-review-count]");
      if (revCount) revCount.textContent = String(filteredReviews.length);
      if (ordersPanel) renderProfileOrders(ordersPanel, updatedActiveOrders, orderActions);
      if (historyPanel) renderProfileOrders(historyPanel, updatedHistoryOrders, historyActions);
      if (reviewsPanel) renderProfileReviews(reviewsPanel, filteredReviews);
      window.__angelizMarkProfileUpdatesSeen?.(matchingOrders);
    };
    window.angelizRefreshProfileLive = () => refreshCustomerActivity(false);
    profileAbort.signal.addEventListener("abort", () => {
      if (window.angelizRefreshProfileLive) window.angelizRefreshProfileLive = null;
    }, { once: true });
    const orderActions = {
      showStatus: true,
      onPayBooking: (order, paymentMethod, paymentStage) => window.storefrontApi.post("/api/storefront/orders/payment", {
        orderId: order.id,
        bookingOnly: Boolean(order.bookingOnly),
        type: order.type,
        paymentMethod,
        ...(paymentStage ? { paymentStage } : {})
      }),
      onReceived: order => window.storefrontApi.post("/api/storefront/orders/received", {
        orderId: order.id,
        bookingOnly: Boolean(order.bookingOnly),
        type: order.type
      }),
      onReview: (order, feedback) => window.storefrontApi.post("/api/storefront/orders/feedback", {
        orderId: order.id,
        bookingOnly: Boolean(order.bookingOnly),
        type: order.type,
        email: fields.email.value,
        name: fields.fullName.value,
        productId: order.productId || order.product?.id || "",
        packageId: order.packageId || "",
        productName: order.product?.name || order.packageOffering?.title || order.title || "Custom cake",
        ...feedback
      }),
      onRefresh: refreshCustomerActivity
    };
    const historyActions = {
      showStatus: true,
      onReview: orderActions.onReview,
      onRefresh: refreshCustomerActivity
    };
    if (ordersPanel) renderProfileOrders(ordersPanel, activeOrders, orderActions);
    if (historyPanel) renderProfileOrders(historyPanel, historyOrders, historyActions);
    if (reviewsPanel) renderProfileReviews(reviewsPanel, customerReviews);
    const focusKey = window.__angelizPendingOrderUpdateKey || "";
    window.__angelizMarkProfileUpdatesSeen?.(customerOrders);
    if (focusKey) {
      const targetCard = root.querySelector(`[data-order-track-key="${focusKey}"]`);
      if (targetCard) {
        const parentPanel = targetCard.closest("[data-profile-panel]");
        const panelName = parentPanel?.dataset.profilePanel;
        if (panelName) {
          root.querySelector(`[data-profile-tab="${panelName}"]`)?.click();
        }
        targetCard.classList.add("is-update-highlight");
        setTimeout(() => targetCard.scrollIntoView({ behavior: "smooth", block: "center" }), 120);
      }
    }
    if (savedPanel && designs.length) {
      const designList = document.createElement("div");
      designList.className = "profile-favorites-list";
      designs.forEach(design => {
        const item = document.createElement("article");
        item.className = "profile-favorite-card profile-saved-design-card";
        const imageList = document.createElement("div");
        imageList.className = "profile-saved-design-images";
        const referenceImages = Array.isArray(design.referenceImages) ? design.referenceImages : [];
        referenceImages.forEach((reference, index) => {
          const imageUrl = typeof reference.dataUrl === "string" && reference.dataUrl.startsWith("data:image/")
            ? reference.dataUrl
            : typeof reference.assetUrl === "string" ? reference.assetUrl : "";
          if (!imageUrl) return;
          const image = document.createElement("img");
          image.src = imageUrl;
          image.alt = `Reference image ${index + 1} for ${design.name || "saved cake design"}`;
          image.loading = "lazy";
          imageList.append(image);
        });
        if (!imageList.childElementCount) {
          const placeholder = document.createElement("span");
          placeholder.className = "profile-saved-design-placeholder";
          placeholder.textContent = "No reference image";
          imageList.append(placeholder);
        }
        const details = document.createElement("div");
        details.className = "profile-saved-design-details";
        const name = document.createElement("strong");
        name.textContent = design.name || "Saved custom cake design";
        const selections = Array.isArray(design.selections) ? design.selections : [];
        const selectionList = document.createElement("dl");
        selectionList.className = "profile-saved-design-selections";
        selections.forEach(choice => {
          const row = document.createElement("div");
          const label = document.createElement("dt");
          label.textContent = choice.label || "Customization";
          const value = document.createElement("dd");
          const tierSizes = Array.isArray(choice.sizes) && choice.sizes.length
            ? choice.sizes
              .map(tier => `Tier ${tier.tier}: ${[tier.height && `H ${tier.height} in`, tier.width && `W ${tier.width} in`].filter(Boolean).join(", ")}`)
              .join("; ")
            : "";
          value.textContent = choice.letBakerDecideSizes
            ? `${choice.value} · Baker decides sizes`
            : [choice.value, tierSizes].filter(Boolean).join(" · ");
          row.append(label, value);
          selectionList.append(row);
        });
        details.append(name, selectionList);
        item.append(imageList, details);
        designList.append(item);
      });
      const designPlaceholder = savedPanel.querySelector(".profile-saved-section:last-child .profile-empty-state");
      designPlaceholder?.replaceWith(designList);
    }
  }).catch(error => console.error("Could not load customer activity from the database.", error));
  syncProfileLayout();
  mobileLayout.addEventListener("change", syncProfileLayout, { signal: profileAbort.signal });

  root.addEventListener("click", event => {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest("[data-open-signout]")) {
      root.querySelector("[data-signout-status]").textContent = "";
      root.querySelector("[data-signout-dialog]")?.showModal();
      return;
    }
    if (event.target.closest("[data-close-signout]")) {
      root.querySelector("[data-signout-dialog]")?.close();
      return;
    }
    const logoutButton = event.target.closest("[data-customer-logout]");
    if (logoutButton) {
      logoutButton.disabled = true;
      (async () => {
        const csrfRes = await fetch("/api/v1/auth/csrf", { credentials: "include" });
        const csrfData = csrfRes.ok ? await csrfRes.json() : {};
        const logoutRes = await fetch("/api/v1/auth/logout", {
          method: "POST",
          credentials: "include",
          headers: csrfData.csrfToken ? { "X-CSRF-Token": csrfData.csrfToken } : {}
        });
        if (!logoutRes.ok && logoutRes.status !== 401) {
          const errData = await logoutRes.json().catch(() => ({}));
          throw new Error(errData.error || "Could not sign out. Please try again.");
        }
        window.angelizAuthenticatedCustomer = null;
        window.storefrontApi?.invalidateAuthCache?.();
        return { ok: true };
      })()
        .then(() => {
          localStorage.setItem("angeliz_static_customer_signed_out", "true");
          localStorage.removeItem(sessionKey);
          localStorage.removeItem(profileKey);
          localStorage.removeItem(favoritesKey);
          window.location.replace(`${window.location.pathname}?signedout=${Date.now()}#home`);
        })
        .catch(error => {
          console.error("Could not sign out of the customer account.", error);
          root.querySelector("[data-signout-status]").textContent = "Could not sign out. Please try again.";
          logoutButton.disabled = false;
        });
      return;
    }
    const tabButton = event.target.closest("[data-profile-tab]");
    if (tabButton) {
      const requestedTab = tabButton.dataset.profileTab;
      if (mobileLayout.matches && activeProfileTab === requestedTab) {
        activeProfileTab = null;
        tabButton.classList.remove("is-active");
        tabButton.removeAttribute("aria-current");
        tabButton.setAttribute("aria-expanded", "false");
        root.querySelector(`[data-profile-panel="${requestedTab}"]`).hidden = true;
      } else {
        selectProfileTab(requestedTab);
      }
      return;
    }

    const removeButton = event.target.closest("[data-profile-remove-favorite]");
    if (!removeButton || removeButton.disabled) return;
    removeButton.disabled = true;
    const updatedFavorites = currentFavorites.filter(id => id !== removeButton.dataset.profileRemoveFavorite);
    window.storefrontApi.post("/api/storefront/favorites", { productIds: updatedFavorites })
      .then(saved => {
        currentFavorites = saved.productIds;
        localStorage.setItem(favoritesKey, JSON.stringify(currentFavorites));
        document.dispatchEvent(new CustomEvent("header:mock-favorites-updated", {
          detail: { favorites: currentFavorites }
        }));
        return renderFavorites();
      })
      .catch(error => {
        console.error("Could not remove the customer favorite.", error);
        status.textContent = "The favorite could not be removed. Please try again.";
        removeButton.disabled = false;
      });
  });

  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!hasUnsavedNonEmailChanges()) {
      saveButton.hidden = true;
      if (isEmailChanged()) {
        status.textContent = "Please click Verify to confirm your new email address.";
      }
      return;
    }
    if (!form.reportValidity() || saveButton.disabled) return;

    const formValues = readFormValues();
    const updatedProfile = { ...profile, ...formValues, email: savedFormValues.email };
    saveButton.disabled = true;

    try {
      window.storefrontApi.post("/api/storefront/profiles", { profile: updatedProfile })
        .then(saved => {
          localStorage.setItem(profileKey, JSON.stringify(saved));
          profile = saved;
          savedFormValues = { ...formValues, email: saved.email || savedFormValues.email };
          if (window.angelizAuthenticatedCustomer) {
            window.angelizAuthenticatedCustomer.name = saved.fullName || window.angelizAuthenticatedCustomer.name;
            window.angelizAuthenticatedCustomer.phone = saved.phone || window.angelizAuthenticatedCustomer.phone;
          }
          fields.phone.disabled = false;
          saveButton.hidden = true;
          updateCustomerSummary();
          status.textContent = isEmailChanged()
            ? "Your profile has been saved. Click Verify to confirm your new email address."
            : "Your profile has been saved.";
          document.dispatchEvent(new CustomEvent("customer:session-changed"));
        })
        .catch(error => {
          console.error("Could not save the customer profile.", error);
          status.textContent = "Your profile could not be saved. Please try again.";
        })
        .finally(() => {
          saveButton.disabled = false;
        });
    } catch (error) {
      saveButton.disabled = false;
      console.error("Could not save the customer profile.", error);
      status.textContent = "Your profile could not be saved. Please try again.";
    }
  });

  document.addEventListener("header:mock-favorites-updated", renderFavorites, { signal: profileAbort.signal });
};
