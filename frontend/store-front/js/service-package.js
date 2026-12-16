"use strict";

window.initializeServicePackageFragment = function initializeServicePackageFragment(
  root,
  packageOffering,
  products,
  imageUrl,
  onOrderPlaced
) {
  if (!(root instanceof HTMLElement)) throw new TypeError("The service package fragment is missing.");
  if (
    !packageOffering
    || typeof packageOffering.id !== "string"
    || !Array.isArray(products)
    || typeof imageUrl !== "string"
    || !imageUrl
  ) {
    throw new TypeError("The selected package is missing static storefront data.");
  }
  if (onOrderPlaced !== undefined && typeof onOrderPlaced !== "function") {
    throw new TypeError("The package order callback must be a function.");
  }

  const image = root.querySelector("[data-package-image]");
  const title = root.querySelector("[data-package-title]");
  const description = root.querySelector("[data-package-description]");
  const price = root.querySelector("[data-package-price]");
  const itemsContainer = root.querySelector("[data-package-items]");
  const includedPanel = root.querySelector("[data-package-included-panel]");
  const orderInfo = root.querySelector("[data-package-order-info]");
  const receipt = root.querySelector("[data-package-receipt]");
  const toolbar = root.querySelector(".service-package-toolbar");
  const orderForm = root.querySelector("[data-package-order-form]");
  const status = root.querySelector("[data-package-status]");
  const customerEmail = root.querySelector("#packageCustomerEmail");
  const customerPhone = root.querySelector("#packageCustomerPhone");
  const recipientContact = root.querySelector("#packageRecipientContact");
  const recipientToggle = root.querySelector("[data-recipient-toggle]");
  const recipientFields = root.querySelector("[data-recipient-fields]");
  const deliveryAddressField = root.querySelector("[data-delivery-address-field]");
  const deliveryAddressLabel = root.querySelector("[data-delivery-address-label]");
  const deliveryAddress = root.querySelector("#packageDeliveryAddress");
  const pickupLocationField = root.querySelector("[data-pickup-location-field]");
  const fulfillmentFieldset = root.querySelector("[data-package-fulfillment-fieldset]");
  const priceDisclaimerEl = root.querySelector("[data-package-price-disclaimer]");
  const estimatedNoteEl = root.querySelector("[data-package-estimated-note]");
  const placeOrderButton = root.querySelector("[data-package-place-order]");
  const receiptOrder = root.querySelector("[data-receipt-order]");
  const receiptReference = root.querySelector("[data-receipt-reference]");
  const receiptDate = root.querySelector("[data-receipt-date]");
  const receiptMethod = root.querySelector("[data-receipt-method]");
  const receiptPrice = root.querySelector("[data-receipt-price]");
  const receiptTitle = root.querySelector("#packageReceiptTitle");
  const requiredElements = [
    image, title, description, price, itemsContainer,
    includedPanel, orderInfo, receipt, toolbar, orderForm, status,
    customerEmail, customerPhone, recipientContact, recipientToggle, recipientFields,
    deliveryAddressField, deliveryAddress, pickupLocationField,
    placeOrderButton, receiptOrder, receiptReference, receiptDate, receiptMethod, receiptPrice, receiptTitle
  ];
  if (requiredElements.some(element => !element)) {
    throw new TypeError("The service package view is missing required content.");
  }

  const productById = id => products.find(product => product.id === id);
  const isValidEmail = value => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value);
  const isValidPhone = value => /^09[0-9]{9}$/.test(value);
  const parseInclusionQuantity = quantity => {
    const match = /^([1-9]\d*)(?:\s+(.+))?$/.exec(String(quantity ?? "").trim());
    if (!match || Number(match[1]) > 99) return null;
    return { quantityValue: Number(match[1]), quantityUnit: match[2] || "" };
  };
  const formatInclusionQuantity = item =>
    `${item.quantityValue}${item.quantityUnit ? ` ${item.quantityUnit}` : ""}`;
  const validItemIds = Array.isArray(packageOffering.itemIds)
    ? packageOffering.itemIds.filter(id => typeof id === "string" && Boolean(productById(id)))
    : [];
  const hasProductItems = validItemIds.length > 0;
  const fixedInclusions = packageOffering.inclusions || [];
  const inclusionIsQuantityEditable = index => Boolean(packageOffering.allowQuantityChanges && parseInclusionQuantity(fixedInclusions[index]?.quantity));
  if (!hasProductItems && (
    !Array.isArray(fixedInclusions)
    || fixedInclusions.length === 0
    || fixedInclusions.some(item => !item || typeof item.name !== "string" || !item.name.trim())
  )) {
    throw new TypeError("The package is missing valid included item data.");
  }

  const formatPaxText = raw => {
    const text = String(raw ?? "").trim();
    if (!text) return "";
    return /\bpax\b/i.test(text) ? text : `${text} pax`;
  };
  const paxDisplay = formatPaxText(packageOffering.pax);
  image.src = imageUrl;
  image.alt = packageOffering.title;
  title.textContent = paxDisplay
    ? `${packageOffering.title} · ${paxDisplay}`
    : packageOffering.title;
  description.textContent = packageOffering.description;
  const bookingOnly = true;
  const priceRow = price.closest(".service-package-price");
  if (priceRow) priceRow.hidden = !packageOffering.price;
  price.textContent = packageOffering.price || "Price to be confirmed";
  const symPkg = window.angelizCurrencySymbol || "₱";
  const fmtPkg = n => `${symPkg}${Number(n || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const rawPriceMatch = String(packageOffering.price || "").match(/[\d,]+(?:\.\d{1,2})?/);
  const rawPkgNum = rawPriceMatch ? Number(rawPriceMatch[0].replace(/,/g, "")) : NaN;
  let pkgDiscountAmt = 0;
  let pkgPromoLabel = "";
  const origPkgMatch = String(packageOffering.originalPrice || "").match(/[\d,]+(?:\.\d{1,2})?/);
  const origPkgNum = origPkgMatch ? Number(origPkgMatch[0].replace(/,/g, "")) : Number.NaN;
  let pkgOriginalBase = Number.isFinite(origPkgNum) && Number.isFinite(rawPkgNum) && origPkgNum > rawPkgNum
    ? origPkgNum
    : (Number.isFinite(rawPkgNum) && rawPkgNum > 0 ? rawPkgNum : 0);
  let pkgEstimatedBase = Number.isFinite(rawPkgNum) && rawPkgNum > 0 ? rawPkgNum : 0;
  const discountBreakdownEl = root.querySelector("[data-package-discount-breakdown]");
  const escPkgHtml = val => String(val ?? "").replace(/[&<>"']/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[ch]));
  const parsePromoEndMs = raw => {
    const s = String(raw || "").trim();
    if (!s) return Infinity;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date(`${s}T23:59:59.999Z`).getTime();
    const t = new Date(s).getTime();
    return Number.isFinite(t) ? t : Infinity;
  };
  const parsePromoTokens = pr => {
    const raw = String(pr?.appliesTo || pr?.description || "").trim().toLowerCase();
    const body = raw.includes("applies to:") ? raw.split("applies to:").pop() : raw;
    return String(body || "")
      .split(/[,;|/]+/)
      .map(s => s.trim().toLowerCase())
      .filter(Boolean);
  };
  if (Number.isFinite(origPkgNum) && Number.isFinite(rawPkgNum) && origPkgNum > rawPkgNum) {
    pkgDiscountAmt = Math.round((origPkgNum - rawPkgNum) * 100) / 100;
    const pct = origPkgNum > 0 ? Math.round((pkgDiscountAmt / origPkgNum) * 100) : 0;
    pkgPromoLabel = packageOffering.promoLabel || (pct > 0 ? `Promo (${pct}% off)` : "Promotion");
    if (discountBreakdownEl) {
      discountBreakdownEl.hidden = false;
      discountBreakdownEl.textContent = `Original: ${fmtPkg(pkgOriginalBase)} · Discount (${pkgPromoLabel}): −${fmtPkg(pkgDiscountAmt)} · Estimated After Discount: ${fmtPkg(pkgEstimatedBase)}`;
    }
  } else if (pkgEstimatedBase > 0) {
    const promos = Array.isArray(window.storefrontData?.promotions) ? window.storefrontData.promotions : [];
    const nowMs = Date.now();
    const pkgTargets = new Set(
      [packageOffering.title, packageOffering.category, packageOffering.categoryLabel]
        .map(v => String(v || "").trim().toLowerCase())
        .filter(Boolean)
    );
    let bestPromo = null;
    let bestDisc = 0;
    promos.forEach(pr => {
      if (!pr || pr.isActive === false) return;
      if (pr.startDate && new Date(pr.startDate).getTime() > nowMs) return;
      if (pr.endDate && parsePromoEndMs(pr.endDate) < nowMs) return;
      const tokens = parsePromoTokens(pr);
      const isMatch = !tokens.length
        || tokens.some(tok => tok === "all" || tok === "all offerings" || tok === "all products" || tok === "all packages" || pkgTargets.has(tok));
      if (!isMatch) return;
      const dType = String(pr.discountType || "percentage").toLowerCase();
      const dVal = Number(pr.discountValue ?? pr.percent ?? 0);
      if (!Number.isFinite(dVal) || dVal <= 0) return;
      const isFixed = ["fixed", "fixed_amount", "amount", "flat"].includes(dType);
      const disc = isFixed
        ? Math.min(rawPkgNum, dVal)
        : Math.round(rawPkgNum * (Math.min(100, dVal) / 100) * 100) / 100;
      if (disc > bestDisc) {
        bestDisc = disc;
        bestPromo = pr;
      }
    });
    if (bestPromo && bestDisc > 0) {
      pkgDiscountAmt = bestDisc;
      pkgOriginalBase = rawPkgNum;
      pkgEstimatedBase = Math.max(0, Math.round((rawPkgNum - pkgDiscountAmt) * 100) / 100);
      pkgPromoLabel = bestPromo.name || "Promotion";
      if (discountBreakdownEl) {
        discountBreakdownEl.hidden = false;
        discountBreakdownEl.textContent = `Original: ${fmtPkg(pkgOriginalBase)} · Discount (${pkgPromoLabel}): −${fmtPkg(pkgDiscountAmt)} · Estimated After Discount: ${fmtPkg(pkgEstimatedBase)}`;
      }
    }
  }
  const pkgCatNorm = String(packageOffering.category || "").trim().toLowerCase();
  const pkgCatLabelNorm = String(packageOffering.categoryLabel || "").trim().toLowerCase();
  const isFoodBundle = pkgCatNorm === "bundle" || pkgCatNorm === "bundles" || pkgCatNorm.includes("bundle") || pkgCatLabelNorm.includes("food bundle");
  if (!isFoodBundle) {
    if (priceDisclaimerEl) {
      priceDisclaimerEl.textContent = "Disclaimer: Package prices are starting estimates and not fixed. Final pricing may vary based on guest count (pax), selected items, and add-ons, subject to bakery confirmation.";
    }
    if (estimatedNoteEl) {
      estimatedNoteEl.textContent = "Note: All prices shown are estimated and subject to final confirmation. Priced packages require an online 50% downpayment; packages without a price estimation require no upfront downpayment.";
    }
    if (fulfillmentFieldset) {
      fulfillmentFieldset.hidden = true;
      fulfillmentFieldset.querySelectorAll('input[name="fulfillment"]').forEach(el => { el.required = false; });
    }
    if (pickupLocationField) pickupLocationField.hidden = true;
    if (deliveryAddressField) {
      deliveryAddressField.hidden = false;
      deliveryAddressField.classList.add("service-package-field-wide");
    }
    if (deliveryAddressLabel) {
      deliveryAddressLabel.innerHTML = 'Venue address <span aria-hidden="true">*</span>';
    }
    if (deliveryAddress) {
      deliveryAddress.placeholder = "Venue name, street, barangay, city";
      deliveryAddress.required = true;
    }
  }
  const pkgDepositDueNow = pkgEstimatedBase > 0 ? Math.round(pkgEstimatedBase * 50) / 100 : 0;
  const pkgRequiresDownpayment = pkgDepositDueNow >= 20;
  const pkgBreakdownEl = root.querySelector("[data-package-payment-breakdown]");
  const pkgMethodWrap = root.querySelector("[data-package-downpayment-method-wrap]");
  const pkgMethodSelect = root.querySelector("#packageDownpaymentMethod");
  let activePackageQuote = null;
  if (pkgMethodWrap) pkgMethodWrap.hidden = !pkgRequiresDownpayment;
  function renderPackageBreakdown() {
    if (!pkgBreakdownEl) return;
    if (pkgEstimatedBase > 0) {
      if (!isFoodBundle) {
        const remNoDelivery = Math.max(0, Math.round((pkgEstimatedBase - pkgDepositDueNow) * 100) / 100);
        pkgBreakdownEl.innerHTML = `<dl class="pkg-breakdown-dl">${[
          pkgDiscountAmt > 0
            ? `<div><dt>Original Package Estimate</dt><dd>${fmtPkg(pkgOriginalBase)}</dd></div><div><dt>Promo Discount (${escPkgHtml(pkgPromoLabel)})</dt><dd class="is-discount">−${fmtPkg(pkgDiscountAmt)}</dd></div>`
            : "",
          `<div><dt>${pkgDiscountAmt > 0 ? "Discounted Package Estimate" : "Estimated Package Price"}</dt><dd>${fmtPkg(pkgEstimatedBase)}</dd></div>`,
          `<div><dt>Estimated Total</dt><dd>${fmtPkg(pkgEstimatedBase)}</dd></div>`,
          `<div class="is-deposit"><dt>50% Downpayment Due Now<small class="pkg-line-sub">Based on discounted estimate</small></dt><dd>${fmtPkg(pkgDepositDueNow)}</dd></div>`,
          `<div class="is-balance"><dt>Estimated Remaining Balance<small class="pkg-line-sub">Due after confirmation</small></dt><dd>${fmtPkg(remNoDelivery)}</dd></div>`
        ].filter(Boolean).join("")}</dl>`;
        return;
      }
      const isPickupNow = orderForm?.elements?.fulfillment?.value === "pickup";
      const hasQuotedFee = !isPickupNow && activePackageQuote && activePackageQuote.inRange && Number(activePackageQuote.shippingFee) > 0;
      const feeNum = isPickupNow ? 0 : (hasQuotedFee ? Number(activePackageQuote.shippingFee) : 0);
      const deliveryValueText = isPickupNow
        ? "₱0.00 (Branch Pick-up)"
        : (hasQuotedFee
            ? `${fmtPkg(feeNum)} (${Number(activePackageQuote.distanceKm || 0).toFixed(2)} km)`
            : (activePackageQuote && activePackageQuote.inRange === false ? "Out of delivery range" : "By distance (enter address)"));
      const totalWithDelivery = Math.round((pkgEstimatedBase + feeNum) * 100) / 100;
      const remWithDelivery = Math.max(0, Math.round(((pkgEstimatedBase - pkgDepositDueNow) + feeNum) * 100) / 100);
      const remValueText = !isPickupNow && !hasQuotedFee
        ? `${fmtPkg(remWithDelivery)} + delivery fee`
        : fmtPkg(remWithDelivery);
      pkgBreakdownEl.innerHTML = `<dl class="pkg-breakdown-dl">${[
        pkgDiscountAmt > 0
          ? `<div><dt>Original Package Estimate</dt><dd>${fmtPkg(pkgOriginalBase)}</dd></div><div><dt>Promo Discount (${escPkgHtml(pkgPromoLabel)})</dt><dd class="is-discount">−${fmtPkg(pkgDiscountAmt)}</dd></div>`
          : "",
        `<div><dt>${pkgDiscountAmt > 0 ? "Discounted Package Estimate" : "Estimated Package Price"}</dt><dd>${fmtPkg(pkgEstimatedBase)}</dd></div>`,
        `<div><dt>Delivery Fee<small class="pkg-line-sub">Excluded from 50% downpayment; included in remaining balance</small></dt><dd>${deliveryValueText}</dd></div>`,
        `<div><dt>Estimated Total</dt><dd>${!isPickupNow && !hasQuotedFee ? `${fmtPkg(totalWithDelivery)} + delivery fee` : fmtPkg(totalWithDelivery)}</dd></div>`,
        `<div class="is-deposit"><dt>50% Downpayment Due Now<small class="pkg-line-sub">Based on discounted estimate · excludes delivery fee</small></dt><dd>${fmtPkg(pkgDepositDueNow)}</dd></div>`,
        `<div class="is-balance"><dt>Estimated Remaining Balance<small class="pkg-line-sub">Includes delivery fee · due after confirmation</small></dt><dd>${remValueText}</dd></div>`
      ].filter(Boolean).join("")}</dl>`;
    } else {
      pkgBreakdownEl.innerHTML = `<dl class="pkg-breakdown-dl"><div><dt>Downpayment Due Now<small class="pkg-line-sub">No fixed estimation yet; full payment unlocks after quote confirmation</small></dt><dd>₱0.00</dd></div></dl>`;
    }
  }
  renderPackageBreakdown();
  if (placeOrderButton) {
    placeOrderButton.textContent = pkgRequiresDownpayment
      ? `Book & Pay 50% Downpayment (${fmtPkg(pkgDepositDueNow)})`
      : "Book Package";
  }
  const storageKey = `angeliz_service_package_${packageOffering.id}`;
  const mainBranchInfo = window.angelizGetMainBranchInfo?.() || {};
  const DEFAULT_PICKUP_BRANCH_NAME = mainBranchInfo.name || "Angeliz Cakes Main Branch";
  const DEFAULT_PICKUP_BRANCH_ADDRESS = mainBranchInfo.address || "Brgy.18 Cabangan West Casa Erin Building Ground Flr. Brgy, 570 Rizal St, Old Albay District, Legazpi City, 4500 Albay";
  const pickupNameEl = root.querySelector("[data-pickup-branch-name]");
  const pickupAddrEl = root.querySelector("[data-pickup-branch-address]");
  if (pickupNameEl) pickupNameEl.textContent = DEFAULT_PICKUP_BRANCH_NAME;
  if (pickupAddrEl) pickupAddrEl.textContent = DEFAULT_PICKUP_BRANCH_ADDRESS;

  let savedItems = hasProductItems
    ? validItemIds.map(productId => ({ productId, quantity: 1 }))
    : [];
  let draftItems = savedItems.map(item => ({ ...item }));
  let savedInclusions = !hasProductItems
    ? fixedInclusions.map((item, index) => ({
      ...item,
      quantityEditable: inclusionIsQuantityEditable(index),
      ...(inclusionIsQuantityEditable(index) ? parseInclusionQuantity(item.quantity) : {})
    }))
    : [];
  let draftInclusions = savedInclusions.map(item => ({ ...item }));

  try {
    const stored = localStorage.getItem(storageKey);
    if (stored !== null) {
      const parsed = JSON.parse(stored);
      if (hasProductItems) {
        if (
          !Array.isArray(parsed)
          || parsed.length !== packageOffering.itemIds.length
          || parsed.some(item =>
            !item
            || typeof item.productId !== "string"
            || !productById(item.productId)
            || !Number.isInteger(item.quantity)
            || item.quantity < 1
            || item.quantity > 99
          )
        ) {
          throw new TypeError("Saved package selections are invalid.");
        }
        savedItems = parsed.map(item => ({ ...item }));
        draftItems = savedItems.map(item => ({ ...item }));
      } else {
        if (
          !Array.isArray(parsed)
          || parsed.length !== fixedInclusions.length
          || parsed.some(quantity => !Number.isInteger(quantity) || quantity < 1 || quantity > 99)
        ) {
          throw new TypeError("Saved package quantities are invalid.");
        }
        savedInclusions = fixedInclusions.map((item, index) => ({
          ...item,
          ...parseInclusionQuantity(item.quantity),
          quantityValue: parsed[index]
        }));
        draftInclusions = savedInclusions.map(item => ({ ...item }));
      }
    }
  } catch (error) {
    console.error("Could not read saved package selections.", error);
    status.textContent = "Saved package choices could not be loaded. Showing the original items.";
    status.classList.add("is-error");
  }

  function makeItem(item) {
    const product = productById(item.productId);
    const card = document.createElement("article");
    card.className = "service-package-item is-selected";

    const resolvePkgImg = src => {
      const s = String(src || "").trim();
      if (!s) return "";
      if (/^(https?:|data:|blob:|\/)/i.test(s)) return s;
      return `../assets/${s.replace(/^\.\.\/assets\//, "")}`;
    };
    const imageWrap = document.createElement("div");
    imageWrap.className = "service-package-item-image";
    if (product.image) {
      const productImage = document.createElement("img");
      productImage.src = resolvePkgImg(product.image);
      productImage.alt = "";
      productImage.loading = "lazy";
      imageWrap.append(productImage);
    } else {
      imageWrap.innerHTML = '<i class="fa-solid fa-cake-candles" aria-hidden="true"></i>';
    }

    const copy = document.createElement("div");
    copy.className = "service-package-item-copy";
    const name = document.createElement("strong");
    name.textContent = product.name;
    const itemDescription = document.createElement("p");
    itemDescription.textContent = product.details?.description || product.category || "Menu item";
    copy.append(name, itemDescription);

    const meta = document.createElement("div");
    meta.className = "service-package-item-meta";
    const itemPrice = document.createElement("span");
    itemPrice.textContent = `Qty: depends on pax (${paxDisplay || "selected pax"}) · Est. ${product.price || "To be confirmed"}`;
    meta.append(itemPrice);

    card.append(imageWrap, copy, meta);
    return card;
  }

  function makeFixedInclusion(item) {
    const card = document.createElement("article");
    card.className = "service-package-item service-package-fixed-item is-selected";

    const imageWrap = document.createElement("div");
    imageWrap.className = "service-package-item-image";
    imageWrap.setAttribute("aria-hidden", "true");
    const icon = document.createElement("i");
    icon.className = "fa-solid fa-box";
    imageWrap.append(icon);

    const copy = document.createElement("div");
    copy.className = "service-package-item-copy";
    const name = document.createElement("strong");
    name.textContent = item.name;
    const itemDescription = document.createElement("p");
    itemDescription.textContent = paxDisplay
      ? `Included in this package · Qty depends on pax (${paxDisplay})`
      : "Included in this package · Qty depends on selected pax";
    copy.append(name, itemDescription);

    card.append(imageWrap, copy);
    return card;
  }

  function renderItems() {
    if (!hasProductItems) {
      itemsContainer.replaceChildren(...draftInclusions.map(item => makeFixedInclusion(item)));
      const count = `${draftInclusions.length} item${draftInclusions.length === 1 ? "" : "s"}`;
      root.querySelectorAll("[data-package-count]").forEach(element => { element.textContent = count; });
      return;
    }

    itemsContainer.replaceChildren(...draftItems.map(item => makeItem(item)));
    const count = `${draftItems.length} item${draftItems.length === 1 ? "" : "s"}`;
    root.querySelectorAll("[data-package-count]").forEach(element => { element.textContent = count; });
  }

  function showPanel(panel) {
    includedPanel.hidden = panel !== "included";
    orderInfo.hidden = panel !== "order";
    receipt.hidden = panel !== "receipt";
    title.closest(".service-package-summary").hidden = panel === "order" || panel === "receipt";
    status.hidden = panel === "receipt";
    toolbar.hidden = panel === "receipt";
    root.setAttribute("aria-labelledby", panel === "receipt" ? "packageReceiptTitle" : "servicePackageTitle");
  }

  function updateRecipientFields() {
    const isForSomeoneElse = recipientToggle.checked;
    recipientFields.hidden = !isForSomeoneElse;
    orderForm.elements.recipientName.required = isForSomeoneElse;
    recipientContact.required = isForSomeoneElse;
    orderForm.elements.recipientAddress.required = isForSomeoneElse;
    updateRecipientContactValidity();
  }

  const packageShippingCtrl = window.angelizAttachDeliveryAutocomplete?.(deliveryAddress, {
    quoteFee: isFoodBundle,
    enforceRange: isFoodBundle,
    getIsDelivery: () => (isFoodBundle ? orderForm.elements.fulfillment.value !== "pickup" : true),
    onQuote: quote => {
      activePackageQuote = isFoodBundle ? quote : null;
      renderPackageBreakdown();
    }
  });

  function updateFulfillmentFields() {
    if (!isFoodBundle) {
      deliveryAddressField.hidden = false;
      pickupLocationField.hidden = true;
      deliveryAddress.required = true;
      activePackageQuote = null;
      renderPackageBreakdown();
      return;
    }
    const pickup = orderForm.elements.fulfillment.value === "pickup";
    deliveryAddressField.hidden = pickup;
    pickupLocationField.hidden = !pickup;
    deliveryAddress.required = !pickup;
    if (pickup) {
      activePackageQuote = null;
      packageShippingCtrl?.clear?.();
    } else {
      packageShippingCtrl?.refresh?.();
    }
    renderPackageBreakdown();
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

  function updateCustomerContactValidity() {
    setFormatValidity(customerEmail, isValidEmail, "Enter a valid email address.");
    setFormatValidity(
      customerPhone,
      isValidPhone,
      "Enter an 11-digit Philippine mobile number starting with 09."
    );
  }

  function updateRecipientContactValidity() {
    setFormatValidity(
      recipientContact,
      value => isValidEmail(value) || isValidPhone(value),
      "Enter a valid email address or an 11-digit Philippine mobile number starting with 09."
    );
  }

  renderItems();
  showPanel("included");
  updateRecipientFields();
  updateFulfillmentFields();

  root.addEventListener("click", event => {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest("[data-package-avail]")) {
      const selectionPayload = {
        packageId: packageOffering.id,
        pax: packageOffering.pax || "",
        bookingOnly,
        packagePrice: bookingOnly ? "Booking · Price confirmed by bakery" : packageOffering.price || "To be confirmed",
        selectedInclusions: draftInclusions.map(item => ({
          name: item.name,
          quantity: item.quantityEditable ? formatInclusionQuantity(item) : item.quantity
        })),
        unselectedInclusions: [],
        selectedItems: draftItems.map(item => ({ ...item }))
      };
      window.storefrontApi.post("/api/storefront/package-selections", selectionPayload)
        .then(() => {
          showPanel("order");
          root.querySelector("#packageOrderTitle").focus({ preventScroll: true });
        })
        .catch(error => {
          console.error("Could not save selected package items.", error);
          status.classList.add("is-error");
          status.textContent = "Package selections could not be saved. Please try again.";
        });
    } else {
      if (event.target.closest("[data-package-place-order]")) {
        placeOrderButton.disabled = true;
        Promise.resolve(packageShippingCtrl?.ensureQuoted?.()).then(() => {
          if (!orderForm.reportValidity()) {
            placeOrderButton.disabled = false;
            return;
          }
          const placedAt = new Date();
          const fulfillment = isFoodBundle
            ? (orderForm.elements.fulfillment.value === "pickup" ? "Pickup" : "Delivery")
            : "Venue Setup";
          const orderValues = Object.fromEntries(new FormData(orderForm).entries());
          if (!isFoodBundle) {
            orderValues.fulfillment = "venue";
            orderValues.venue = String(orderValues.deliveryAddress || "").trim();
          }
          const pkgShippingNote = isFoodBundle ? (packageShippingCtrl?.getSummaryNote?.() || "") : "";
          if (pkgShippingNote) {
            orderValues.additionalInformation = [String(orderValues.additionalInformation || "").trim(), pkgShippingNote]
              .filter(Boolean)
              .join(" | ");
          }
          orderValues.forSomeoneElse = recipientToggle.checked;
          orderValues.pax = packageOffering.pax || "";
          orderValues.bookingOnly = bookingOnly;
          orderValues.priceStatus = bookingOnly ? "pending-bakery-confirmation" : "fixed-package-price";
          orderValues.paymentStatus = "unpaid";
          orderValues.packagePrice = bookingOnly ? "" : packageOffering.price || "";
          orderValues.total = bookingOnly ? "Price to be confirmed" : packageOffering.price || "Price to be confirmed";
          const chosenPkgMethod = pkgRequiresDownpayment
            ? String(pkgMethodSelect?.value || "GCash")
            : "";
          if (chosenPkgMethod) orderValues.paymentMethod = chosenPkgMethod;
          orderValues.shippingFee = isFoodBundle && fulfillment === "Delivery" && activePackageQuote?.inRange
            ? Number(activePackageQuote.shippingFee || 0)
            : 0;
          Promise.resolve(onOrderPlaced?.({
            packageOffering,
            pax: packageOffering.pax || "",
            bookingOnly,
            priceStatus: orderValues.priceStatus,
            paymentStatus: orderValues.paymentStatus,
            packagePrice: orderValues.packagePrice,
            total: orderValues.total,
            items: draftItems.map(item => {
              const matchedProd = productById(item.productId);
              return {
                ...item,
                name: item.name || item.title || matchedProd?.name || matchedProd?.title || "Package Item"
              };
            }),
            inclusions: draftInclusions.map(item => ({
              name: item.name,
              quantity: item.quantityEditable ? formatInclusionQuantity(item) : item.quantity
            })),
            unselectedInclusions: [],
            order: orderValues,
            placedAt
          })).then(async placement => {
            let packagePaymentWarning = "";
            if (pkgRequiresDownpayment && placement?.id && window.storefrontApi?.startDownpaymentCheckout) {
              try {
                status.classList.remove("is-error");
                status.textContent = `Package booking ${placement.orderNumber || ""} created! Redirecting to secure online payment for your 50% downpayment (${fmtPkg(pkgDepositDueNow)})…`;
                const payRes = await window.storefrontApi.startDownpaymentCheckout({
                  entityType: "booking",
                  entityId: placement.id,
                  paymentMethod: chosenPkgMethod
                });
                if (payRes?.checkoutUrl) return;
              } catch (payErr) {
                console.error("Could not start 50% downpayment checkout.", payErr);
                packagePaymentWarning = payErr?.message || "Online payment is temporarily unavailable. Please try again from Profile -> Active Orders.";
                status.classList.add("is-error");
                status.textContent = `Booking saved (${placement.orderNumber || ""}). ${packagePaymentWarning}`;
              }
            }
            let receiptWarnBanner = receipt.querySelector("[data-package-payment-warning]");
            if (packagePaymentWarning) {
              if (!receiptWarnBanner) {
                receiptWarnBanner = document.createElement("div");
                receiptWarnBanner.dataset.packagePaymentWarning = "";
                receiptWarnBanner.setAttribute("role", "alert");
                receiptWarnBanner.style.cssText = "margin:12px 0;padding:12px 14px;border-radius:12px;background:#fef3c7;border:1px solid #f59e0b;color:#92400e;font-size:13px;font-weight:600;line-height:1.5;";
                receiptTitle.insertAdjacentElement("afterend", receiptWarnBanner);
              }
              receiptWarnBanner.textContent = `Your booking was saved, but online payment could not be opened right now: ${packagePaymentWarning} You can settle your 50% downpayment (${fmtPkg(pkgDepositDueNow)}) anytime from Profile → Active Orders.`;
              receiptWarnBanner.hidden = false;
            } else if (receiptWarnBanner) {
              receiptWarnBanner.hidden = true;
            }
            receiptOrder.textContent = placement?.orderNumber || "Pending confirmation";
            receiptReference.textContent = placement?.referenceNumber || "Pending confirmation";
            receiptDate.textContent = new Intl.DateTimeFormat("en-PH", {
              dateStyle: "medium",
              timeStyle: "short"
            }).format(placedAt);
            receiptMethod.textContent = `${fulfillment} · Pay in Profile after owner confirmation`;
            const pkgReceiptFee = isFoodBundle && orderForm.elements.fulfillment.value !== "pickup" && activePackageQuote?.inRange
              ? Number(activePackageQuote.shippingFee || 0)
              : 0;
            const pkgReceiptFinal = pkgEstimatedBase > 0 ? Math.round((pkgEstimatedBase + pkgReceiptFee) * 100) / 100 : 0;
            receiptPrice.textContent = pkgReceiptFinal > 0
              ? `${fmtPkg(pkgReceiptFinal)} (estimated · confirmed by bakery before final balance)`
              : (packageOffering.price ? `${packageOffering.price} (confirmed by bakery before payment)` : "Price to be confirmed · Unpaid");
            showPanel("receipt");
            receiptTitle.focus({ preventScroll: true });
            receiptTitle.scrollIntoView({ behavior: "instant", block: "center" });
          }).catch(error => {
            console.error("Could not save the package order.", error);
            status.classList.add("is-error");
            status.textContent = error?.message || "The package order could not be saved. Please try again.";
            placeOrderButton.disabled = false;
          });
        });
      }
    }
  });

  root.addEventListener("change", event => {
    if (!(event.target instanceof HTMLInputElement)) return;
    if (event.target === recipientToggle) {
      updateRecipientFields();
      return;
    }
    if (event.target.name === "fulfillment") {
      updateFulfillmentFields();
      return;
    }
    if (event.target.matches("[data-package-inclusion-quantity]")) {
      const slot = Number(event.target.dataset.packageInclusionQuantity);
      const quantity = Number(event.target.value);
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) {
        event.target.value = String(draftInclusions[slot].quantityValue);
        return;
      }
      draftInclusions[slot].quantityValue = quantity;
      return;
    }
    if (!event.target.matches("[data-package-quantity]")) return;
    const targetProductId = event.target.dataset.packageProductId;
    const slot = targetProductId
      ? draftItems.findIndex(item => String(item.productId) === String(targetProductId))
      : Number(event.target.dataset.packageQuantity);
    if (slot < 0 || !draftItems[slot]) return;
    const quantity = Number(event.target.value);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
      event.target.value = String(draftItems[slot].quantity);
      return;
    }
    draftItems[slot].quantity = quantity;
    renderItems();
  });

  customerEmail.addEventListener("input", updateCustomerContactValidity);
  customerPhone.addEventListener("input", updateCustomerContactValidity);
  recipientContact.addEventListener("input", updateRecipientContactValidity);

  const todayIso = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  if (orderForm.elements.deliveryDate) {
    orderForm.elements.deliveryDate.min = todayIso;
    window.angelizAttachBookedDateIndicator?.(orderForm.elements.deliveryDate);
  }
  orderForm.addEventListener("submit", event => event.preventDefault());

  function applyPackageCustomerAutofill(profileData) {
    if (!profileData || typeof profileData !== "object") return;
    if (orderForm.elements.customerName && !orderForm.elements.customerName.value.trim() && profileData.fullName) {
      orderForm.elements.customerName.value = profileData.fullName;
    }
    if (orderForm.elements.customerEmail && !orderForm.elements.customerEmail.value.trim() && profileData.email) {
      orderForm.elements.customerEmail.value = profileData.email;
    }
    if (orderForm.elements.customerPhone && !orderForm.elements.customerPhone.value.trim() && profileData.phone) {
      orderForm.elements.customerPhone.value = profileData.phone;
    }
    if (deliveryAddress && !deliveryAddress.value.trim() && profileData.address) {
      deliveryAddress.value = profileData.address;
      if (isFoodBundle && orderForm.elements.fulfillment.value !== "pickup") {
        packageShippingCtrl?.refresh?.();
      }
    }
    updateCustomerContactValidity();
  }

  const authUser = window.angelizAuthenticatedCustomer;
  if (authUser) {
    applyPackageCustomerAutofill({
      fullName: authUser.name || "",
      email: authUser.email || "",
      phone: authUser.phone || "",
      address: [authUser.address, authUser.city, authUser.postalCode].filter(Boolean).join(", ")
    });
  }
  window.angelizLoadCustomerAutofill?.().then(applyPackageCustomerAutofill).catch(() => {});
  const pkgAbort = new AbortController();
  document.addEventListener("storefront:auth-changed", () => {
    if (!root.isConnected) {
      pkgAbort.abort();
      return;
    }
    window.angelizLoadCustomerAutofill?.(true).then(applyPackageCustomerAutofill).catch(() => {});
  }, { signal: pkgAbort.signal });
  document.addEventListener("storefront:view-changed", ev => {
    if (ev.detail?.view && ev.detail.view !== "service-package") pkgAbort.abort();
  }, { signal: pkgAbort.signal });
};
