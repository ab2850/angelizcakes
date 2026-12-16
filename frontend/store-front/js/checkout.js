"use strict";

window.initializeCheckoutFragment = function initializeCheckoutFragment(root, product, imageUrl, options = {}) {
  if (!(root instanceof HTMLElement)) throw new TypeError("The checkout fragment is missing.");
  if (!product || typeof product.id !== "string" || typeof product.name !== "string") {
    throw new TypeError("The selected product is missing checkout information.");
  }
  if (typeof imageUrl !== "string" || !imageUrl) {
    throw new TypeError("The selected product image is missing.");
  }
  if (!options || typeof options !== "object" || Array.isArray(options)) {
    throw new TypeError("Checkout options must be an object.");
  }
  if (options.onPlaceOrder && typeof options.onPlaceOrder !== "function") {
    throw new TypeError("The checkout order callback must be a function.");
  }

  const form = root.querySelector("[data-checkout-form]");
  const productImage = root.querySelector("[data-checkout-image]");
  const deliveryAddressField = root.querySelector("[data-delivery-address-field]");
  const pickupLocationField = root.querySelector("[data-pickup-location-field]");
  const deliveryAddress = root.querySelector("#deliveryAddress");
  const recipientToggle = root.querySelector("#forSomeoneElse");
  const recipientToggleGroup = root.querySelector("[data-recipient-toggle-group]");
  const recipientFields = root.querySelector("[data-recipient-fields]");
  const productName = root.querySelector("[data-checkout-name]");
  const productPrice = root.querySelector("[data-checkout-price]");
  const placeOrderButton = root.querySelector(".checkout-submit-button");
  const checkoutToolbar = root.querySelector(".checkout-toolbar");
  const pageTitle = root.querySelector(".checkout-page-title");
  const receipt = root.querySelector("[data-order-receipt]");
  const receiptTitle = root.querySelector("#receiptTitle");
  const receiptOrder = root.querySelector("[data-receipt-order]");
  const receiptReference = root.querySelector("[data-receipt-reference]");
  const receiptDate = root.querySelector("[data-receipt-date]");
  const receiptMethod = root.querySelector("[data-receipt-method]");
  const receiptPrice = root.querySelector("[data-receipt-price]");
  const shippingTotal = root.querySelector("[data-checkout-shipping]");
  const orderTotal = root.querySelector("[data-checkout-total]");
  const priceNote = root.querySelector("[data-checkout-price-note]");
  const originalRow = root.querySelector("[data-checkout-original-row]");
  const originalPriceEl = root.querySelector("[data-checkout-original-price]");
  const discountRow = root.querySelector("[data-checkout-discount-row]");
  const discountLabelEl = root.querySelector("[data-checkout-discount-label]");
  const discountEl = root.querySelector("[data-checkout-discount]");
  const priceLabelEl = root.querySelector("[data-checkout-price-label]");
  const disclaimerEl = root.querySelector("[data-checkout-disclaimer]");
  const depositRow = root.querySelector("[data-checkout-deposit-row]");
  const depositEl = root.querySelector("[data-checkout-deposit]");
  const balanceRow = root.querySelector("[data-checkout-balance-row]");
  const balanceEl = root.querySelector("[data-checkout-balance]");
  const downpaymentMethodWrap = root.querySelector("[data-checkout-downpayment-method-wrap]");
  const downpaymentMethodSelect = root.querySelector("#checkoutDownpaymentMethod");
  const placeOrderBtnLabel = placeOrderButton?.querySelector("span");
  if (
    !form || !productImage || !deliveryAddressField || !pickupLocationField
    || !deliveryAddress || !recipientToggle || !recipientToggleGroup || !recipientFields
    || !form.elements.recipientName || !form.elements.recipientContact || !form.elements.recipientAddress
    || !productName || !productPrice || !shippingTotal
    || !orderTotal || !priceNote || !form.elements.customerName
    || !form.elements.customerEmail || !form.elements.customerPhone
    || !form.elements.deliveryDate || !form.elements.deliveryTime || !form.elements.fulfillment
    || !placeOrderButton || !checkoutToolbar || !pageTitle || !receipt || !receiptTitle
    || !receiptOrder || !receiptReference || !receiptDate || !receiptMethod || !receiptPrice
  ) {
    throw new TypeError("The checkout form is missing required fields.");
  }

  const formatPrice = amount => `${window.angelizCurrencySymbol || "₱"}${amount.toLocaleString("en-PH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
  const priceMatch = String(product.price || "").match(/[\d,]+(?:\.\d{1,2})?/);
  const rawPriceValue = priceMatch ? Number(priceMatch[0].replace(/,/g, "")) : Number.NaN;
  const origMatch = String(product.originalPrice || "").match(/[\d,]+(?:\.\d{1,2})?/);
  const origPriceNum = origMatch ? Number(origMatch[0].replace(/,/g, "")) : Number.NaN;
  let originalAmount = Number.isFinite(origPriceNum) && origPriceNum > rawPriceValue ? origPriceNum : rawPriceValue;
  let discountAmount = 0;
  let discountLabel = "Promotion Discount";
  let priceValue = rawPriceValue;
  if (Number.isFinite(origPriceNum) && Number.isFinite(rawPriceValue) && origPriceNum > rawPriceValue) {
    discountAmount = Math.round((origPriceNum - rawPriceValue) * 100) / 100;
    const pct = origPriceNum > 0 ? Math.round((discountAmount / origPriceNum) * 100) : 0;
    discountLabel = product.promoLabel || (pct > 0 ? `Promo (${pct}% off)` : "Promotion Discount");
  } else if (Number.isFinite(rawPriceValue) && rawPriceValue > 0) {
    const promos = Array.isArray(window.storefrontData?.promotions) ? window.storefrontData.promotions : [];
    const nowMs = Date.now();
    const prodTargets = new Set(
      [product.name, product.category, product.subCategory]
        .map(v => String(v || "").trim().toLowerCase())
        .filter(Boolean)
    );
    let bestPromo = null;
    let bestDisc = 0;
    let bestIsFixed = false;
    let bestVal = 0;
    promos.forEach(pr => {
      if (!pr || pr.isActive === false) return;
      if (pr.startDate && new Date(pr.startDate).getTime() > nowMs) return;
      if (pr.endDate) {
        const s = String(pr.endDate).trim();
        const endMs = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T23:59:59.999Z`).getTime() : new Date(s).getTime();
        if (Number.isFinite(endMs) && endMs < nowMs) return;
      }
      const raw = String(pr.appliesTo || pr.description || "").trim().toLowerCase();
      const body = raw.includes("applies to:") ? raw.split("applies to:").pop() : raw;
      const tokens = String(body || "").split(/[,;|/]+/).map(t => t.trim()).filter(Boolean);
      const isMatch = !tokens.length
        || tokens.some(tok => tok === "all" || tok === "all offerings" || tok === "all products" || prodTargets.has(tok));
      if (!isMatch) return;
      const dType = String(pr.discountType || "percentage").toLowerCase();
      const dVal = Number(pr.discountValue ?? pr.percent ?? 0);
      if (!Number.isFinite(dVal) || dVal <= 0) return;
      const isFixed = ["fixed", "fixed_amount", "amount", "flat"].includes(dType);
      const disc = isFixed
        ? Math.min(rawPriceValue, dVal)
        : Math.round(rawPriceValue * (Math.min(100, dVal) / 100) * 100) / 100;
      if (disc > bestDisc) {
        bestDisc = disc;
        bestPromo = pr;
        bestIsFixed = isFixed;
        bestVal = dVal;
      }
    });
    if (bestPromo && bestDisc > 0) {
      discountAmount = bestDisc;
      originalAmount = rawPriceValue;
      priceValue = Math.max(0, Math.round((rawPriceValue - discountAmount) * 100) / 100);
      discountLabel = `${bestPromo.name || "Promotion"} (${bestIsFixed ? `−${formatPrice(bestVal)}` : `${bestVal}% off`})`;
    }
  }
  const hasPrice = Number.isFinite(priceValue) && priceValue > 0;
  const depositAmount = hasPrice ? Math.round(priceValue * 0.5 * 100) / 100 : 0;
  const needsDownpayment = depositAmount >= 20;
  const isValidEmail = value => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value);
  const isValidPhone = value => /^09[0-9]{9}$/.test(value);

  productImage.src = imageUrl;
  productImage.alt = product.name;
  productName.textContent = product.name;
  if (discountAmount > 0 && hasPrice) {
    if (originalRow) originalRow.hidden = false;
    if (originalPriceEl) originalPriceEl.textContent = formatPrice(originalAmount);
    if (discountRow) discountRow.hidden = false;
    if (discountLabelEl) discountLabelEl.textContent = discountLabel;
    if (discountEl) discountEl.textContent = `−${formatPrice(discountAmount)}`;
    if (priceLabelEl) priceLabelEl.textContent = "Discounted Price";
    productPrice.textContent = formatPrice(priceValue);
  } else {
    if (originalRow) originalRow.hidden = true;
    if (discountRow) discountRow.hidden = true;
    if (priceLabelEl) priceLabelEl.textContent = "Price";
    productPrice.textContent = hasPrice ? formatPrice(priceValue) : (product.price || "To be confirmed");
  }
  if (disclaimerEl) {
    disclaimerEl.textContent = !hasPrice || product.bookingOnly
      ? "Disclaimer: This price is not fixed and is subject to bakery review and confirmation (including any applicable delivery fee)."
      : "Disclaimer: Delivery fee is calculated by distance and may vary for special/custom requests pending bakery confirmation.";
  }

  const mainBranchInfo = window.angelizGetMainBranchInfo?.() || {};
  const DEFAULT_PICKUP_BRANCH_NAME = mainBranchInfo.name || "Angeliz Cakes Main Branch";
  const DEFAULT_PICKUP_BRANCH_ADDRESS = mainBranchInfo.address || "Brgy.18 Cabangan West Casa Erin Building Ground Flr. Brgy, 570 Rizal St, Old Albay District, Legazpi City, 4500 Albay";
  const pickupNameEl = pickupLocationField.querySelector("[data-pickup-branch-name]");
  const pickupAddrEl = pickupLocationField.querySelector("[data-pickup-branch-address]");
  if (pickupNameEl) pickupNameEl.textContent = DEFAULT_PICKUP_BRANCH_NAME;
  if (pickupAddrEl) pickupAddrEl.textContent = DEFAULT_PICKUP_BRANCH_ADDRESS;

  let activeShippingQuote = null;
  const deliveryShippingCtrl = window.angelizAttachDeliveryAutocomplete?.(deliveryAddress, {
    getIsDelivery: () => form.elements.fulfillment.value !== "pickup",
    onQuote: quote => {
      activeShippingQuote = quote;
      renderShippingAndTotal();
    }
  });

  function applyCustomerAutofill(profileData) {
    if (!profileData || typeof profileData !== "object") return;
    if (!form.elements.customerName.value.trim() && profileData.fullName) {
      form.elements.customerName.value = profileData.fullName;
    }
    if (!form.elements.customerEmail.value.trim() && profileData.email) {
      form.elements.customerEmail.value = profileData.email;
    }
    if (!form.elements.customerPhone.value.trim() && profileData.phone) {
      form.elements.customerPhone.value = profileData.phone;
    }
    if (!deliveryAddress.value.trim() && profileData.address) {
      deliveryAddress.value = profileData.address;
      if (form.elements.fulfillment.value !== "pickup") {
        deliveryShippingCtrl?.refresh?.();
      }
    }
    updateCustomerContactValidity();
  }

  const checkoutAbort = new AbortController();
  document.addEventListener("storefront:auth-changed", () => {
    if (!root.isConnected) {
      checkoutAbort.abort();
      return;
    }
    updateFulfillment();
    window.angelizLoadCustomerAutofill?.(true).then(applyCustomerAutofill).catch(() => {});
  }, { signal: checkoutAbort.signal });
  document.addEventListener("storefront:view-changed", ev => {
    if (ev.detail?.view && ev.detail.view !== "checkout") checkoutAbort.abort();
  }, { signal: checkoutAbort.signal });

  const authCustomer = window.angelizAuthenticatedCustomer;
  const savedProfile = readSavedProfile();
  applyCustomerAutofill({
    fullName: authCustomer?.name || savedProfile.fullName || "",
    email: authCustomer?.email || savedProfile.email || "",
    phone: authCustomer?.phone || savedProfile.phone || "",
    address: [authCustomer?.address, authCustomer?.city, authCustomer?.postalCode].filter(Boolean).join(", ") || savedProfile.address || ""
  });
  window.angelizLoadCustomerAutofill?.().then(applyCustomerAutofill).catch(() => {});

  const localDate = new Date();
  const timezoneOffset = localDate.getTimezoneOffset() * 60000;
  form.elements.deliveryDate.min = new Date(localDate.getTime() - timezoneOffset).toISOString().slice(0, 10);
  window.angelizAttachBookedDateIndicator?.(form.elements.deliveryDate);
  placeOrderButton.addEventListener("click", async () => {
    placeOrderButton.disabled = true;
    await deliveryShippingCtrl?.ensureQuoted?.();
    if (!form.reportValidity()) {
      placeOrderButton.disabled = false;
      return;
    }
    const placedAt = new Date();
    const fulfillmentMethod = form.elements.fulfillment.value === "pickup" ? "Pickup" : "Delivery";
    const shippingSummaryNote = deliveryShippingCtrl?.getSummaryNote?.() || "";
    const extraInfoRaw = form.elements.additionalInformation.value.trim();
    const combinedAdditionalInfo = [extraInfoRaw, shippingSummaryNote].filter(Boolean).join(" | ");
    try {
      const chosenDownpaymentMethod = needsDownpayment
        ? (downpaymentMethodSelect?.value || "GCash")
        : "";
      const placement = await options.onPlaceOrder?.({
        product,
        customerName: form.elements.customerName.value.trim(),
        customerEmail: form.elements.customerEmail.value.trim(),
        customerPhone: form.elements.customerPhone.value.trim(),
        forSomeoneElse: Boolean(recipientToggle.checked),
        recipientName: recipientToggle.checked ? form.elements.recipientName.value.trim() : "",
        recipientContact: recipientToggle.checked ? form.elements.recipientContact.value.trim() : "",
        recipientAddress: recipientToggle.checked ? form.elements.recipientAddress.value.trim() : "",
        giftMessage: recipientToggle.checked ? form.elements.giftMessage.value.trim() : "",
        deliveryDate: form.elements.deliveryDate.value,
        deliveryTime: form.elements.deliveryTime.value,
        fulfillment: form.elements.fulfillment.value,
        shippingFee: form.elements.fulfillment.value !== "pickup" && activeShippingQuote?.inRange
          ? Number(activeShippingQuote.shippingFee || 0)
          : 0,
        deliveryAddress: deliveryAddress.value.trim(),
        paymentMethod: chosenDownpaymentMethod,
        orderTotal: orderTotal.textContent.trim(),
        additionalInformation: combinedAdditionalInfo
      });
      const createdId = placement?.id || placement?.item?.id;
      let checkoutPayWarning = "";
      if (needsDownpayment && createdId && window.storefrontApi?.startDownpaymentCheckout) {
        if (placeOrderBtnLabel) {
          placeOrderBtnLabel.textContent = "Redirecting to secure online payment...";
        }
        try {
          const payRes = await window.storefrontApi.startDownpaymentCheckout({
            entityType: "order",
            entityId: createdId,
            paymentMethod: chosenDownpaymentMethod
          });
          if (payRes?.checkoutUrl) return;
        } catch (payErr) {
          console.error("Could not start online 50% downpayment checkout.", payErr);
          checkoutPayWarning = payErr?.message || "Online payment is temporarily unavailable. Please try again.";
        }
      }
      let warnBanner = receipt.querySelector("[data-checkout-payment-warning]");
      if (checkoutPayWarning) {
        if (!warnBanner) {
          warnBanner = document.createElement("div");
          warnBanner.dataset.checkoutPaymentWarning = "";
          warnBanner.setAttribute("role", "alert");
          warnBanner.style.cssText = "margin:12px 0;padding:12px 14px;border-radius:12px;background:#fef3c7;border:1px solid #f59e0b;color:#92400e;font-size:13px;font-weight:600;line-height:1.5;";
          receiptTitle.insertAdjacentElement("afterend", warnBanner);
        }
        warnBanner.textContent = `Your booking was saved, but online payment could not be opened right now: ${checkoutPayWarning} You can retry your 50% downpayment (${formatPrice(depositAmount)}) anytime from Profile → Active Orders.`;
        warnBanner.hidden = false;
      } else if (warnBanner) {
        warnBanner.hidden = true;
      }
      receiptOrder.textContent = placement?.orderNumber || "Pending confirmation";
      receiptReference.textContent = placement?.referenceNumber || "Pending confirmation";
      receiptDate.textContent = new Intl.DateTimeFormat("en-PH", {
        dateStyle: "medium",
        timeStyle: "short"
      }).format(placedAt);
      receiptMethod.textContent = fulfillmentMethod;
      receiptPrice.textContent = orderTotal.textContent.trim();
      checkoutToolbar.hidden = true;
      pageTitle.hidden = true;
      form.hidden = true;
      receipt.hidden = false;
      root.setAttribute("aria-labelledby", "receiptTitle");
      receiptTitle.focus({ preventScroll: true });
      receiptTitle.scrollIntoView({ behavior: "instant", block: "center" });
    } catch (error) {
      console.error("Could not save order to the database.", error);
      placeOrderButton.disabled = false;
      renderShippingAndTotal();
      const errText = error?.message || "Order could not be saved. Please try again.";
      root.querySelectorAll("[data-checkout-price-note]").forEach(el => {
        el.textContent = errText;
      });
    }
  });
  form.addEventListener("submit", event => event.preventDefault());

  function renderShippingAndTotal() {
    const isPickup = form.elements.fulfillment.value === "pickup";
    let fee = 0;
    if (isPickup) {
      shippingTotal.textContent = "₱0.00 (Branch Pick-up)";
      orderTotal.textContent = !hasPrice ? "To be confirmed" : formatPrice(priceValue);
    } else if (activeShippingQuote && activeShippingQuote.inRange) {
      fee = Number(activeShippingQuote.shippingFee || 0);
      const km = Number(activeShippingQuote.distanceKm || 0).toFixed(2);
      shippingTotal.textContent = `${formatPrice(fee)} (${km} km)`;
      orderTotal.textContent = !hasPrice ? "To be confirmed" : formatPrice(priceValue + fee);
    } else if (activeShippingQuote && activeShippingQuote.inRange === false) {
      shippingTotal.textContent = "Out of delivery range";
      orderTotal.textContent = !hasPrice ? "To be confirmed" : formatPrice(priceValue);
    } else {
      shippingTotal.textContent = "₱29/km (enter address)";
      orderTotal.textContent = !hasPrice ? "To be confirmed" : formatPrice(priceValue);
    }
    if (depositRow) depositRow.hidden = !needsDownpayment;
    if (balanceRow) balanceRow.hidden = !needsDownpayment;
    if (downpaymentMethodWrap) downpaymentMethodWrap.hidden = !needsDownpayment;
    if (needsDownpayment) {
      const remaining = Math.max(0, Math.round(((priceValue - depositAmount) + fee) * 100) / 100);
      if (depositEl) depositEl.textContent = formatPrice(depositAmount);
      if (balanceEl) {
        balanceEl.textContent = !isPickup && !(activeShippingQuote && activeShippingQuote.inRange)
          ? `${formatPrice(remaining)} + delivery fee`
          : formatPrice(remaining);
      }
      if (placeOrderBtnLabel) {
        placeOrderBtnLabel.textContent = `Book & Pay 50% Downpayment (${formatPrice(depositAmount)})`;
      }
    } else if (placeOrderBtnLabel) {
      placeOrderBtnLabel.textContent = "Book Order";
    }
  }

  function updateFulfillment() {
    const isPickup = form.elements.fulfillment.value === "pickup";
    deliveryAddressField.hidden = isPickup;
    pickupLocationField.hidden = !isPickup;
    deliveryAddress.required = !isPickup;
    if (isPickup) {
      activeShippingQuote = null;
      deliveryShippingCtrl?.clear?.();
    } else {
      deliveryShippingCtrl?.refresh?.();
    }
    renderShippingAndTotal();
    priceNote.textContent = "";
  }

  function updateRecipientDetails() {
    const isForSomeoneElse = recipientToggle.checked;
    recipientToggleGroup.dataset.value = isForSomeoneElse ? "yes" : "no";
    recipientFields.hidden = !isForSomeoneElse;
    form.elements.recipientName.required = isForSomeoneElse;
    form.elements.recipientContact.required = isForSomeoneElse;
    form.elements.recipientAddress.required = isForSomeoneElse;
    updateRecipientContactValidity();
  }

  function updateRecipientContactValidity() {
    setFormatValidity(
      form.elements.recipientContact,
      value => isValidEmail(value) || isValidPhone(value),
      "Enter a valid email address or an 11-digit Philippine mobile number starting with 09."
    );
  }

  function updateCustomerContactValidity() {
    setFormatValidity(form.elements.customerEmail, isValidEmail, "Enter a valid email address.");
    setFormatValidity(
      form.elements.customerPhone,
      isValidPhone,
      "Enter an 11-digit Philippine mobile number starting with 09."
    );
  }

  function setFormatValidity(input, isValid, message) {
    if (!input.required) {
      input.setCustomValidity("");
      return;
    }

    const value = input.value.trim();
    if (!value) {
      input.setCustomValidity(input.value ? message : "");
      return;
    }
    input.setCustomValidity(isValid(value) ? "" : message);
  }

  recipientToggle.addEventListener("change", updateRecipientDetails);
  form.elements.recipientContact.addEventListener("input", updateRecipientContactValidity);
  form.elements.customerEmail.addEventListener("input", updateCustomerContactValidity);
  form.elements.customerPhone.addEventListener("input", updateCustomerContactValidity);
  form.querySelectorAll('input[name="fulfillment"]').forEach(input => {
    input.addEventListener("change", updateFulfillment);
  });
  updateFulfillment();
  updateRecipientDetails();
};

function readSavedProfile() {
  let profile = {};
  let session = {};

  try {
    const saved = JSON.parse(localStorage.getItem("angeliz_customer_profile") || "{}");
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) {
      throw new TypeError("The saved customer profile must be an object.");
    }
    profile = saved;
  } catch (error) {
    console.error("Could not read the saved customer profile.", error);
  }

  try {
    const savedSession = JSON.parse(localStorage.getItem("angeliz_customer_session") || "{}");
    if (savedSession && typeof savedSession === "object" && !Array.isArray(savedSession)) {
      session = savedSession;
    }
  } catch (error) {
    console.error("Could not read the customer session.", error);
  }

  return {
    fullName: typeof profile.fullName === "string" ? profile.fullName : "",
    email: typeof profile.email === "string" ? profile.email : typeof session.email === "string" ? session.email : "",
    phone: typeof profile.phone === "string" ? profile.phone : "",
    address: typeof profile.address === "string" ? profile.address : ""
  };
}
