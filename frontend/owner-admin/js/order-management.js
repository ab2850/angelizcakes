"use strict";

(() => {
  const websiteOrders = [];

  const productionStatuses = [
    { value: "Pending", badgeClass: "badge-amber" },
    { value: "Confirmed", badgeClass: "badge-blue" },
    { value: "Preparing", badgeClass: "badge-blue" },
    { value: "Ready", badgeClass: "badge-teal" },
    { value: "Completed", badgeClass: "badge-teal" },
    { value: "Cancelled", badgeClass: "badge-red" }
  ];
  const bookingStatuses = [
    "Pending",
    "Confirmed",
    "Preparing",
    "Ready",
    "Completed",
    "Cancelled"
  ];
  let initialOrderQuotePrice = "";
  let initialBookingQuotePrice = "";
  function buildDefaultPriceChangeNote(itemName) {
    const label = String(itemName || "").trim() || "selected product / service";
    return [
      "Hello! The Owner has now confirmed the final price of your order.",
      "",
      `The final price is based on the ${label} you chose.`,
      "",
      "Any additional decors, add-ons, or upgrades will have an additional charge.",
      "",
      "Down Payment Policy: Down payment is non-refundable and orders cannot be cancelled. However, your down payment is consumable — you may rebook to another date or use it to purchase other products / services equivalent to the down payment amount.",
      "",
      "Please confirm if you would like to proceed.",
      "Thank you! - Angeliz Cakes"
    ].join("\n");
  }

  function getOrderItemDisplayName(order) {
    const items = Array.isArray(order?.items) ? order.items : [];
    const customReq = items.find(i => i.customCakeRequest)?.customCakeRequest;
    if (customReq) {
      return customReq.occasion ? `Custom ${customReq.occasion} Cake` : "Custom Cake";
    }
    const prodNames = items.map(i => i.product?.name || i.productName || "").filter(Boolean);
    if (prodNames.length) return prodNames.join(", ");
    return order?.orderType === "custom-cake" ? "Custom Cake" : "selected product";
  }
  const sharedDatabase = window.AngelizSharedDatabase || null;
  const rows = document.getElementById("websiteOrderRows");
  const bookingRows = document.getElementById("ownerBookingRows");
  const posOrderRows = document.getElementById("posOrderRows");
  const kpiAwaitingConfirmation = document.getElementById("kpiAwaitingConfirmation");
  const kpiUnpaidService = document.getElementById("kpiUnpaidService");
  const orderStatusUpdater = document.getElementById("orderStatusUpdater");
  const bookingStatusUpdater = document.getElementById("bookingStatusUpdater");
  const bookingStatusSelect = document.getElementById("bookingStatusSelect");
  const updateBookingStatusButton = document.getElementById("updateBookingStatus");
  const bookingStatusFeedback = document.getElementById("bookingStatusFeedback");
  const modal = document.getElementById("websiteOrderModal");
  const modalTitle = document.getElementById("websiteOrderTitle");
  const modalSubtitle = document.getElementById("websiteOrderSubtitle");
  const details = document.getElementById("websiteOrderDetails");
  const productionStatusSelect = document.getElementById("websiteOrderProductionStatus");
  const updateProductionStatusButton = document.getElementById("updateWebsiteOrderStatus");
  const statusFeedback = document.getElementById("websiteOrderStatusFeedback");
  const closeButtons = [...document.querySelectorAll("[data-close-website-order]")];
  if (
    !rows || !modal || !modalTitle || !modalSubtitle || !details
    || !orderStatusUpdater || !productionStatusSelect || !updateProductionStatusButton || !statusFeedback
    || !bookingRows || !bookingStatusUpdater || !bookingStatusSelect || !updateBookingStatusButton || !bookingStatusFeedback
    || closeButtons.length === 0
  ) {
    throw new TypeError("The website order table or details dialog is missing required elements.");
  }

  productionStatuses.forEach(status => {
    const option = document.createElement("option");
    option.value = status.value;
    option.textContent = status.value;
    productionStatusSelect.append(option);
  });
  bookingStatuses.forEach(status => {
    const option = document.createElement("option");
    option.value = status;
    option.textContent = status;
    bookingStatusSelect.append(option);
  });

  const assetBase = new URL("../../assets/", document.currentScript?.src || window.location.href);
  let activeTrigger = null;
  let activeOrder = null;
  let activeSharedRecord = null;
  let activeBackendOrder = null;
  let activeBackendBooking = null;
  let backendOrders = [];
  let backendBookings = [];
  let usingBackendData = false;

  function formatMoney(value) {
    if (value === null || value === undefined || value === "") return "To be confirmed";
    const num = Number(value);
    if (Number.isFinite(num)) {
      const sym = window.angelizCurrencySymbol || "₱";
      return `${sym}${num.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }
    return String(value);
  }

  function formatDateValue(value) {
    if (!value) return "Not provided";
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return String(value);
    return parsed.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }

  async function fetchCsrfToken() {
    const response = await fetch("/api/v1/auth/csrf", { credentials: "include" });
    if (!response.ok) throw new Error("Unable to fetch CSRF token.");
    const payload = await response.json();
    return payload.csrfToken || payload.csrf_token || "";
  }

  function getStatusStyle(statusValue) {
    const status = productionStatuses.find(item => item.value.toLowerCase() === String(statusValue || "").toLowerCase());
    return status ? status.badgeClass : "badge-blue";
  }

  function createFieldList(fields) {
    const list = document.createElement("dl");
    list.className = "storefront-order-fields";
    fields.forEach(field => {
      const row = document.createElement("div");
      const label = document.createElement("dt");
      const value = document.createElement("dd");
      label.textContent = field.label;
      value.textContent = field.value || "Not provided";
      row.append(label, value);
      list.append(row);
    });
    return list;
  }

  function createOrderCard(title, fields, note) {
    const card = document.createElement("section");
    card.className = "storefront-order-card";
    const heading = document.createElement("h3");
    heading.textContent = title;
    card.append(heading);
    if (fields.length) card.append(createFieldList(fields));
    if (note) {
      const noteElement = document.createElement("p");
      noteElement.className = "storefront-order-note";
      noteElement.textContent = note;
      card.append(noteElement);
    }
    return card;
  }

  function createProductSummary(product, includeDescription = false) {
    const card = document.createElement("section");
    card.className = "storefront-order-card storefront-order-product";
    const image = document.createElement("img");
    const imageSource = product.image || '';
    image.src = imageSource.startsWith('data:') || /^https?:/.test(imageSource)
      ? imageSource
      : new URL(imageSource.replace(/^\.\.\/assets\//, ''), assetBase).href;
    image.alt = product.name;
    const content = document.createElement("div");
    const category = document.createElement("p");
    category.className = "storefront-order-eyebrow";
    category.textContent = product.category;
    const name = document.createElement("h3");
    name.textContent = product.name;
    content.append(category, name);
    if (includeDescription && product.description) {
      const description = document.createElement("p");
      description.className = "storefront-order-description";
      description.textContent = product.description;
      content.append(description);
    }
    card.append(image, content);
    return card;
  }

  function createInclusionList(inclusions) {
    const list = document.createElement("ul");
    list.className = "storefront-order-inclusions";
    inclusions.forEach(inclusion => {
      const item = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = inclusion.name || inclusion;
      item.append(name);
      list.append(item);
    });
    return list;
  }

  function appendRecipientCard(order) {
    const fields = [{ label: "Ordering for someone else?", value: order.recipient.value }];
    if (order.recipient.value === "Yes") fields.push(...order.recipient.fields);
    details.append(createOrderCard("Recipient", fields));
  }

  function renderCustomCake(order) {
    const referenceImages = Array.isArray(order.referenceImages) ? order.referenceImages : [order.referenceImage].filter(Boolean);
    const previewCard = document.createElement("section");
    previewCard.className = "storefront-order-card storefront-order-custom-preview";
    const previewContent = document.createElement("div");
    const heading = document.createElement("h3");
    heading.textContent = "Reference Images";
    const reference = document.createElement("p");
    reference.textContent = `Use as reference: ${order.previewUsedAsReference ? "Yes" : "No"}`;
    previewContent.append(heading, reference);
    const imageGallery = document.createElement('div');
    imageGallery.className = 'storefront-order-reference-gallery';
    referenceImages.forEach((referenceImage, index) => {
      const source = typeof referenceImage === 'string' ? referenceImage : referenceImage.dataUrl || referenceImage.assetUrl || referenceImage.asset;
      if (!source) return;
      const image = document.createElement('img');
      image.alt = `${(typeof referenceImage === 'object' && referenceImage.name) || 'Cake'} reference image ${index + 1}`;
      image.src = source.startsWith('data:') || /^https?:/.test(source) ? source : new URL(source.replace(/^\.\.\/assets\//, ''), assetBase).href;
      image.addEventListener('error', () => image.remove(), { once: true });
      imageGallery.appendChild(image);
    });
    if (!imageGallery.childElementCount) return;
    previewCard.append(previewContent, imageGallery);
    details.append(
      createOrderCard("Cake Customization", order.selections),
      previewCard,
      createOrderCard("Personalize & Schedule", order.contact)
    );
    appendRecipientCard(order);
    details.append(createOrderCard("Order Schedule", order.schedule));
    details.append(createOrderCard("Pricing", [
      { label: "Amount", value: "To be confirmed" }
    ]));
  }

  function renderPackage(order) {
    const packageCard = createProductSummary(order.package, true);
    const inclusionCard = createOrderCard("Package Inclusions", [
      { label: "Package price", value: order.package.price },
      { label: "Included items", value: `${order.package.inclusions.length} items` }
    ], order.package.priceNote);
    inclusionCard.append(createInclusionList(order.package.inclusions));
    details.append(packageCard, inclusionCard);
    details.append(createOrderCard("Customer Information", order.contact));
    appendRecipientCard(order);
    details.append(createOrderCard("Order Schedule", order.schedule));
  }

  function renderMenuOrder(order) {
    details.append(createProductSummary(order.product));
    details.append(createOrderCard("Product Information", [
      { label: "Classification", value: order.product.classification },
      { label: "Ingredients", value: order.product.ingredients },
      { label: "Allergens", value: order.product.allergens }
    ]));
    details.append(createOrderCard("Product Options", order.product.customization));
    details.append(createOrderCard("Price Summary", order.pricing, order.priceNote));
    if (Array.isArray(order.retouches) && order.retouches.some(r => String(r?.value || "").trim())) {
      details.append(createOrderCard("Cake Retouches", order.retouches));
    }
    details.append(createOrderCard("Customer Information", order.contact));
    appendRecipientCard(order);
    details.append(createOrderCard("Order Schedule", order.schedule));
  }

  function renderOrderDetails(order) {
    activeSharedRecord = null;
    activeBackendOrder = null;
    activeBackendBooking = null;
    orderStatusUpdater.hidden = false;
    bookingStatusUpdater.hidden = true;
    modalTitle.textContent = `Order ${order.id}`;
    modalSubtitle.textContent = `${order.customer} · ${order.type}`;
    productionStatusSelect.value = order.productionStatus;
    statusFeedback.textContent = "";
    details.replaceChildren();

    if (order.flow === "customized") renderCustomCake(order);
    else if (order.flow === "package") renderPackage(order);
    else if (order.flow === "menu") renderMenuOrder(order);
    else throw new RangeError(`Unknown website order flow: ${order.flow}`);
  }

  function closeOrderDetails() {
    if (!modal.classList.contains("show")) return;
    modal.classList.remove("show");
    if (activeTrigger && activeTrigger.isConnected) activeTrigger.focus();
    activeTrigger = null;
    activeOrder = null;
    activeSharedRecord = null;
    activeBackendOrder = null;
    activeBackendBooking = null;
    orderStatusUpdater.hidden = false;
    bookingStatusUpdater.hidden = true;
  }

  function renderBackendOrderDetails(order) {
    activeBackendOrder = order;
    activeBackendBooking = null;
    activeSharedRecord = null;
    activeOrder = null;
    orderStatusUpdater.hidden = false;
    bookingStatusUpdater.hidden = true;
    const orderNum = order.orderNumber || `#ORD-${order.id}`;
    const customerName = order.customer?.name || "Customer";
    const orderTypeLabel = order.orderType || order.channel || "Website Order";
    modalTitle.textContent = `Order ${orderNum}`;
    modalSubtitle.textContent = `${customerName} · ${orderTypeLabel}`;
    const currentProdStatus = productionStatuses.find(
      s => s.value.toLowerCase() === String(order.productionStatus || order.status || "Pending").toLowerCase()
    )?.value || "Pending";
    productionStatusSelect.value = currentProdStatus;
    const orderQuoteInput = document.getElementById("orderQuotePrice");
    const orderShippingInput = document.getElementById("orderShippingFee");
    const orderFulfSelect = document.getElementById("orderFulfillmentSelect");
    const orderEtaInput = document.getElementById("orderEtaInput");
    const orderNoteWrap = document.getElementById("orderPriceChangeNoteWrap");
    const orderNoteInput = document.getElementById("orderPriceChangeNote");
    const customReqForFee = Array.isArray(order.items) ? order.items.find(i => i.customCakeRequest)?.customCakeRequest : null;
    const orderRetObj = order.retouches && typeof order.retouches === "object" ? order.retouches : {};
    const totalAmtRaw = Number(order.totalAmount || 0);
    const subAmtRaw = Number(order.subtotal || 0);
    const discAmtRaw = Number(order.discountAmount || 0);
    const inferredShip = Math.max(0, Math.round((totalAmtRaw - Math.max(0, subAmtRaw - discAmtRaw)) * 100) / 100);
    const existingShipping = order.isPickup
      ? 0
      : Math.max(
          0,
          Number(customReqForFee?.fulfillmentFee || 0)
            || Number(orderRetObj.deliveryFee || 0)
            || inferredShip
        );
    if (orderFulfSelect) orderFulfSelect.value = order.isPickup ? "pickup" : "delivery";
    if (orderEtaInput) orderEtaInput.value = orderRetObj.estimatedArrivalTime || "";
    if (orderNoteInput) orderNoteInput.value = orderRetObj.priceChangeNote || buildDefaultPriceChangeNote(getOrderItemDisplayName(order));
    if (orderNoteWrap) orderNoteWrap.hidden = true;
    if (orderQuoteInput) {
      const depPaidRaw = Math.max(0, Number(orderRetObj.depositPaid || 0));
      const orderPriceLabel = document.getElementById("orderQuotePriceLabel");
      if (depPaidRaw > 0) {
        const discountedBase = totalAmtRaw > 0
          ? Math.max(0, Math.round((totalAmtRaw - existingShipping) * 100) / 100)
          : Math.max(0, Math.round((subAmtRaw - discAmtRaw) * 100) / 100);
        const remBaseAmt = Math.max(0, Math.round((discountedBase - depPaidRaw) * 100) / 100);
        if (orderPriceLabel) orderPriceLabel.textContent = "Remaining Balance (₱) + extra fees";
        orderQuoteInput.min = "0";
        orderQuoteInput.placeholder = "Remaining Balance (₱)";
        orderQuoteInput.value = Number.isFinite(remBaseAmt) ? String(remBaseAmt) : "0";
      } else {
        const baseAmt = subAmtRaw > 0
          ? subAmtRaw
          : (existingShipping > 0 && totalAmtRaw >= existingShipping
              ? Math.round((totalAmtRaw - existingShipping) * 100) / 100
              : totalAmtRaw);
        if (orderPriceLabel) orderPriceLabel.textContent = "Price (₱) + extra fees";
        orderQuoteInput.min = "1";
        orderQuoteInput.placeholder = "Price (₱)";
        orderQuoteInput.value = Number.isFinite(baseAmt) && baseAmt > 0 ? String(baseAmt) : "";
      }
      initialOrderQuotePrice = orderQuoteInput.value;
    }
    if (orderShippingInput) {
      orderShippingInput.value = String(existingShipping.toFixed(2));
    }
    updateOrderFinalTotalPreview();
    const orderAddrForQuote = [order.deliveryAddress, order.deliveryCity, order.deliveryPostalCode].filter(Boolean).join(", ")
      || [order.customer?.address, order.customer?.city, order.customer?.postalCode].filter(Boolean).join(", ");
    if (!order.isPickup && existingShipping === 0 && orderAddrForQuote) {
      fetch("/api/v1/public/shipping/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: orderAddrForQuote })
      })
        .then(r => (r.ok ? r.json() : null))
        .then(q => {
          if (activeBackendOrder?.id === order.id && q?.inRange && Number(q.shippingFee) > 0 && orderShippingInput) {
            orderShippingInput.value = String(Number(q.shippingFee).toFixed(2));
            updateOrderFinalTotalPreview();
          }
        })
        .catch(() => {});
    }
    statusFeedback.textContent = "";
    details.replaceChildren();

    const formatReadableList = raw => {
      if (!raw) return "";
      if (Array.isArray(raw)) {
        return raw.map(entry => {
          if (typeof entry === "string") return entry.trim();
          if (entry && typeof entry === "object") {
            const label = String(entry.name || entry.title || entry.label || entry.item || "").trim();
            const qty = Number(entry.quantity ?? entry.qty ?? 0);
            if (!label) return "";
            return qty > 1 ? `${label} (×${qty})` : label;
          }
          return "";
        }).filter(Boolean).join(" · ");
      }
      if (typeof raw === "object") {
        if (Array.isArray(raw.inclusions)) return formatReadableList(raw.inclusions);
        if (Array.isArray(raw.items)) return formatReadableList(raw.items);
        if (Array.isArray(raw.selectedItems)) return formatReadableList(raw.selectedItems);
        return "";
      }
      return String(raw).trim();
    };

    const combineUniqueNotes = (...values) => {
      const seen = new Set();
      const out = [];
      values.forEach(v => {
        const text = String(v || "").trim();
        if (!text) return;
        const key = text.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        out.push(text);
      });
      return out.join(" | ");
    };

    const isPosOrder = String(order.channel || "").toLowerCase() === "pos"
      || ["pos", "walk-in", "walk_in"].includes(String(order.orderType || "").toLowerCase());
    details.append(createOrderCard("Order Summary", [
      { label: "Order #", value: orderNum },
      ...(order.referenceNumber && order.referenceNumber !== orderNum ? [{ label: "Reference #", value: order.referenceNumber }] : []),
      ...(isPosOrder ? [{ label: "Branch", value: order.branch?.name || `Branch #${order.branchId}` }] : []),
      { label: "Order Type", value: orderTypeLabel },
      { label: "Status", value: order.productionStatus || order.status || "Preparing" },
      { label: "Payment Status", value: formatPaymentStatusLabel(order.paymentStatus) },
      ...(order.paymentMethod ? [{ label: "Payment Method", value: order.paymentMethod }] : []),
      { label: "Ordered On", value: formatDateValue(order.createdAt) }
    ]));

    const items = Array.isArray(order.items) ? order.items : [];
    const customItem = items.find(i => i.customCakeRequest)?.customCakeRequest || null;

    details.append(createOrderCard("Customer Information", [
      { label: "Full Name", value: customItem?.contactName || customerName },
      { label: "Email", value: customItem?.contactEmail || order.customer?.email || "Not provided" },
      { label: "Phone", value: customItem?.contactPhone || order.customer?.phone || "Not provided" }
    ]));

    if (items.length) {
      const formatListField = val => {
        if (val == null) return "";
        if (Array.isArray(val)) return val.map(v => String(v || "").trim()).filter(Boolean).join(", ");
        if (typeof val === "object") {
          return Object.entries(val)
            .filter(([, v]) => v != null && String(v).trim())
            .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`)
            .join(" · ");
        }
        return String(val).trim();
      };
      const formatCustomizations = raw => {
        if (!raw) return "";
        if (typeof raw === "string") {
          const trimmed = raw.trim();
          if (!trimmed) return "";
          if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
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
        const prefix = items.length > 1 ? `Item ${idx + 1} · ` : "";
        itemFields.push({
          label: `${prefix}Product`,
          value: baseName
        });
        itemFields.push({
          label: `${prefix}Quantity & Price`,
          value: `${qty} × ${formatMoney(unitPrice)} = ${formatMoney(item.subtotal)}`
        });
        if (prod?.sku) {
          itemFields.push({ label: `${prefix}SKU`, value: prod.sku });
        }
        const categoryParts = [prod?.category, prod?.subCategory, prod?.tag]
          .map(v => String(v || "").trim())
          .filter((v, i, arr) => v && arr.findIndex(x => x.toLowerCase() === v.toLowerCase()) === i);
        if (categoryParts.length) {
          itemFields.push({ label: `${prefix}Category`, value: categoryParts.join(" · ") });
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
        if (prod?.allergens && String(prod.allergens).trim()) {
          itemFields.push({ label: `${prefix}Allergens`, value: String(prod.allergens).trim() });
        }
      });
      details.append(createOrderCard("Order Items", itemFields));

      if (customItem) {
        const rawStepNotes = (customItem.stepNotes && typeof customItem.stepNotes === "object") ? customItem.stepNotes : {};
        const cakeShapeValue = String(rawStepNotes["Cake Shape"] || "").trim();
        const stepNotesText = Object.entries(rawStepNotes)
          .filter(([k, v]) => k !== "Cake Shape" && String(v || "").trim())
          .map(([k, v]) => `${k}: ${v}`)
          .join(" | ");
        const addOnsText = Array.isArray(customItem.addOns)
          ? customItem.addOns.filter(Boolean).join(", ")
          : String(customItem.addOns || "").trim();
        const tierDimsText = Array.isArray(customItem.tierDimensions) && customItem.tierDimensions.length
          ? customItem.tierDimensions.map((td, i) => {
              const tNum = td?.tier || (i + 1);
              const tPrefix = `Tier ${tNum}${tNum === 1 ? " (Bottom)" : ""}`;
              if (td?.label) return `${tPrefix}: ${td.label}`;
              const parts = [
                td?.length ? `L ${td.length}"` : "",
                td?.width ? `W ${td.width}"` : "",
                td?.height ? `H ${td.height}"` : ""
              ].filter(Boolean);
              return parts.length ? `${tPrefix}: ${parts.join(" × ")}` : "";
            }).filter(Boolean).join(" | ")
          : "";
        const sizeVal = customItem.size || "Standard";
        const showLayers = Boolean(customItem.layers && customItem.layers !== sizeVal);
        const showTiers = Boolean(customItem.tiers && customItem.tiers !== sizeVal);
        details.append(createOrderCard("Custom Cake Details", [
          { label: "Occasion", value: customItem.occasion || "Not provided" },
          { label: "Theme & Color", value: customItem.theme || "Not provided" },
          { label: "Structure", value: customItem.structureType || "Tier" },
          ...(cakeShapeValue ? [{ label: "Cake Shape", value: cakeShapeValue }] : []),
          ...(showLayers ? [{ label: "Layers", value: customItem.layers }] : []),
          ...(showTiers ? [{ label: "Tiers", value: customItem.tiers }] : []),
          { label: "Size / Dimensions", value: sizeVal },
          ...(tierDimsText ? [{ label: "Tier Breakdown", value: tierDimsText }] : []),
          { label: "Flavor", value: customItem.flavor || "Standard" },
          { label: "Base Frosting", value: customItem.baseFrosting || customItem.frosting || "Standard" },
          { label: "Outer Finish", value: customItem.outerFinish || "Standard" },
          { label: "Add-ons", value: addOnsText || "None" },
          { label: "Dedication", value: customItem.dedication || "None" },
          ...(stepNotesText ? [{ label: "Additional Step Notes", value: stepNotesText }] : []),
          ...(customItem.notes ? [{ label: "Special Notes", value: customItem.notes }] : [])
        ]));

        const refImgs = Array.isArray(customItem.referenceImages) ? customItem.referenceImages : [];
        if (refImgs.length) {
          const refCard = document.createElement("section");
          refCard.className = "storefront-order-card storefront-order-custom-preview";
          const refHeading = document.createElement("h3");
          refHeading.textContent = "Customer Reference Images";
          const refGallery = document.createElement("div");
          refGallery.className = "storefront-order-reference-gallery";
          refImgs.forEach((img, idx) => {
            const src = img.imageUrl || (img.id ? `/api/v1/admin/custom-cake-reference-images/${img.id}/image` : "");
            if (!src) return;
            const imgEl = document.createElement("img");
            imgEl.src = src;
            imgEl.alt = img.fileName || `Reference image ${idx + 1}`;
            imgEl.loading = "lazy";
            imgEl.addEventListener("error", () => imgEl.remove(), { once: true });
            refGallery.append(imgEl);
          });
          if (refGallery.childElementCount) {
            refCard.append(refHeading, refGallery);
            details.append(refCard);
          }
        }
      }
    }

    const INTERNAL_RETOUCH_KEYS = new Set([
      "estimatedBase", "deliveryFee", "depositRequired", "depositPaid", "depositPaidAt",
      "depositPaymentRef", "depositSessionId", "lastCheckoutSessionId", "pendingPaymentStage", "balancePaid", "balancePaidAt",
      "balancePaymentRef", "balancePaymentMethod", "priceChangeNote", "priceConfirmed",
      "estimatedArrivalTime", "paymongoRef", "paymongoCheckoutId", "paymongoPaidAt",
      "paymentMethod", "paymentProvider", "cashSelectedAt", "paymentStatus", "cancelledByCustomer"
    ]);
    if (order.retouches) {
      const retouchEntries = typeof order.retouches === "object"
        ? Object.entries(order.retouches)
            .filter(([key, value]) => !INTERNAL_RETOUCH_KEYS.has(key) && value !== null && value !== undefined && String(value).trim() !== "")
            .map(([label, value]) => ({ label, value: String(value) }))
        : [{ label: "Retouches", value: String(order.retouches) }];
      if (retouchEntries.length) details.append(createOrderCard("Cake Retouches", retouchEntries));
    }

    const deliveryFullAddress = [order.deliveryAddress, order.deliveryCity, order.deliveryPostalCode].filter(Boolean).join(", ");
    const hasGiftRecipient = Boolean(order.isForSomeoneElse || order.recipientName || order.recipientPhone || order.recipientAddress || order.giftMessage);
    details.append(createOrderCard("Schedule & Fulfillment", [
      { label: "Requested Date", value: formatDateValue(order.deliveryDate) },
      { label: "Requested Time", value: order.deliveryTime || "Not provided" },
      { label: "Fulfillment", value: order.isPickup ? "Pickup" : "Delivery" },
      ...(!order.isPickup ? [{ label: "Delivery Address", value: deliveryFullAddress || "Not provided" }] : []),
      ...(hasGiftRecipient ? [
        { label: "Recipient Name", value: order.recipientName || "Not provided" },
        ...(order.recipientPhone ? [{ label: "Recipient Phone", value: order.recipientPhone }] : []),
        ...(order.recipientAddress ? [{ label: "Recipient Address", value: order.recipientAddress }] : []),
        ...(order.giftMessage ? [{ label: "Gift Message", value: order.giftMessage }] : [])
      ] : [{ label: "Recipient", value: "Self" }])
    ]));

    const orderNotes = combineUniqueNotes(order.specialInstructions, order.additionalInformation);
    const retouchesObj = order.retouches && typeof order.retouches === "object" ? order.retouches : {};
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
    const orderPayBucket = normalizePaymentBucket(order.paymentStatus);
    const orderRemaining = orderPayBucket === "paid"
      ? 0
      : Math.max(0, Math.round((Number(order.totalAmount || 0) - orderDepositPaid) * 100) / 100);
    details.append(createOrderCard("Pricing & Notes", [
      ...(customItem ? [{ label: "Base Price", value: basePriceNum > 0 ? formatMoney(basePriceNum) : "---- (Owner to quote)" }] : []),
      { label: "Subtotal", value: formatMoney(order.subtotal) },
      ...(Number(order.discountAmount || 0) > 0 ? [{ label: "Discount", value: `-${formatMoney(order.discountAmount)}` }] : []),
      ...(fulfillmentFeeNum > 0 ? [{ label: "Delivery Fee (excl. from 50% downpayment)", value: formatMoney(fulfillmentFeeNum) }] : []),
      ...(Number(order.taxAmount || 0) > 0 ? [{ label: "Tax", value: formatMoney(order.taxAmount) }] : []),
      { label: "Total Amount", value: formatMoney(order.totalAmount) },
      ...(orderDepositPaid > 0
        ? [{ label: "50% Downpayment Paid (excl. delivery fee)", value: formatMoney(orderDepositPaid) }]
        : (orderDepositReq > 0 ? [{ label: "50% Downpayment Required (excl. delivery fee)", value: formatMoney(orderDepositReq) }] : [])),
      ...((orderDepositPaid > 0 || orderDepositReq > 0) && Number(order.totalAmount || 0) > 0
        ? [{ label: "Remaining Balance Due (incl. delivery fee)", value: formatMoney(orderRemaining) }]
        : []),
      { label: "Notes", value: orderNotes || "None" }
    ]));
  }

  function isVenueOnlyBooking(booking) {
    if (!booking || typeof booking !== "object") return false;
    const fm = String(booking.fulfillmentMethod || "").trim().toLowerCase();
    if (fm === "venue") return true;
    const menuObj = booking.menu && typeof booking.menu === "object" ? booking.menu : {};
    if (menuObj.isFoodBundle === false) return true;
    if (menuObj.isFoodBundle === true) return false;
    const cat = String(menuObj.packageCategory || booking.packageDetails?.category || "").trim().toLowerCase();
    const catLbl = String(booking.packageDetails?.categoryLabel || "").trim().toLowerCase();
    if (!cat && !catLbl) return false;
    return !(cat === "bundle" || cat === "bundles" || cat.includes("bundle") || catLbl.includes("food bundle"));
  }

  function renderBackendBookingDetails(booking) {
    activeBackendBooking = booking;
    activeBackendOrder = null;
    activeSharedRecord = null;
    activeOrder = null;
    orderStatusUpdater.hidden = true;
    bookingStatusUpdater.hidden = false;
    const bookingNum = booking.bookingNumber || booking.id;
    const pkgTitle = booking.packageTitle || booking.menu?.packageTitle || booking.eventType || "Package / Event";
    modalTitle.textContent = `Booking ${bookingNum}`;
    modalSubtitle.textContent = `${booking.clientName || "Customer"} · ${pkgTitle}`;
    bookingStatusSelect.value = bookingStatuses.includes(booking.bookingStatus) ? booking.bookingStatus : "Pending";
    const quoteInput = document.getElementById("bookingQuotePrice");
    const bookingShippingInput = document.getElementById("bookingShippingFee");
    const bookingShippingWrap = document.getElementById("bookingShippingFeeWrap");
    const bookingFulfSelect = document.getElementById("bookingFulfillmentSelect");
    const bookingFulfWrap = document.getElementById("bookingFulfillmentWrap");
    const bookingEtaInput = document.getElementById("bookingEtaInput");
    const bookingNoteWrap = document.getElementById("bookingPriceChangeNoteWrap");
    const bookingNoteInput = document.getElementById("bookingPriceChangeNote");
    const venueOnlyBooking = isVenueOnlyBooking(booking);
    const isBookingPickup = !venueOnlyBooking && String(booking.fulfillmentMethod || "").trim().toLowerCase() === "pickup";
    const bookingMenuObj = booking.menu && typeof booking.menu === "object" ? booking.menu : {};
    const existingBookingShip = (isBookingPickup || venueOnlyBooking)
      ? 0
      : Math.max(0, Number(bookingMenuObj.deliveryFee || 0));
    if (bookingFulfWrap) bookingFulfWrap.hidden = venueOnlyBooking;
    if (bookingShippingWrap) bookingShippingWrap.hidden = venueOnlyBooking;
    if (bookingFulfSelect) bookingFulfSelect.value = isBookingPickup ? "pickup" : "delivery";
    if (bookingEtaInput) bookingEtaInput.value = bookingMenuObj.estimatedArrivalTime || "";
    if (bookingNoteInput) bookingNoteInput.value = bookingMenuObj.priceChangeNote || buildDefaultPriceChangeNote(pkgTitle);
    if (bookingNoteWrap) bookingNoteWrap.hidden = true;
    if (quoteInput) {
      const effBookTotal = booking.confirmedPrice != null ? Number(booking.confirmedPrice) : (booking.total != null ? Number(booking.total) : 0);
      const baseBookAmt = existingBookingShip > 0 && effBookTotal >= existingBookingShip
        ? Math.round((effBookTotal - existingBookingShip) * 100) / 100
        : effBookTotal;
      const depPaidBook = Math.max(Number(booking.deposit || 0) || 0, Number(bookingMenuObj.depositPaid || 0) || 0);
      const bookingPriceLabel = document.getElementById("bookingQuotePriceLabel");
      if (depPaidBook > 0) {
        const remBookBase = Math.max(0, Math.round((baseBookAmt - depPaidBook) * 100) / 100);
        if (bookingPriceLabel) bookingPriceLabel.textContent = "Remaining Balance (₱) + extra fees";
        quoteInput.min = "0";
        quoteInput.placeholder = "Remaining Balance (₱)";
        quoteInput.value = Number.isFinite(remBookBase) ? String(remBookBase) : "0";
      } else {
        if (bookingPriceLabel) bookingPriceLabel.textContent = "Price (₱) + extra fees";
        quoteInput.min = "1";
        quoteInput.placeholder = "Price (₱)";
        quoteInput.value = Number.isFinite(baseBookAmt) && baseBookAmt > 0 ? String(baseBookAmt) : "";
      }
      initialBookingQuotePrice = quoteInput.value;
    }
    if (bookingShippingInput) {
      bookingShippingInput.value = String(existingBookingShip.toFixed(2));
    }
    updateBookingFinalTotalPreview();
    const bAddr = booking.deliveryAddress || [booking.customer?.address, booking.customer?.city, booking.customer?.postalCode].filter(Boolean).join(", ");
    if (!venueOnlyBooking && !isBookingPickup && existingBookingShip === 0 && bAddr) {
      fetch("/api/v1/public/shipping/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: bAddr })
      })
        .then(r => (r.ok ? r.json() : null))
        .then(q => {
          if (activeBackendBooking?.id === booking.id && q?.inRange && Number(q.shippingFee) > 0 && bookingShippingInput) {
            bookingShippingInput.value = String(Number(q.shippingFee).toFixed(2));
            updateBookingFinalTotalPreview();
          }
        })
        .catch(() => {});
    }
    bookingStatusFeedback.textContent = "";
    details.replaceChildren();

    const formatInclusionList = raw => {
      if (!raw) return [];
      if (Array.isArray(raw)) {
        return raw.map(entry => {
          if (typeof entry === "string") return entry.trim();
          if (entry && typeof entry === "object") {
            const label = String(entry.name || entry.title || entry.label || entry.item || "").trim();
            const qty = Number(entry.quantity ?? entry.qty ?? 0);
            if (!label) return "";
            return qty > 1 ? `${label} (×${qty})` : label;
          }
          return "";
        }).filter(Boolean);
      }
      if (typeof raw === "object") {
        if (Array.isArray(raw.inclusions)) return formatInclusionList(raw.inclusions);
        if (Array.isArray(raw.items)) return formatInclusionList(raw.items);
        if (Array.isArray(raw.selectedItems)) return formatInclusionList(raw.selectedItems);
      }
      return [];
    };

    const combineNotes = (...values) => {
      const seen = new Set();
      return values.map(v => String(v || "").trim()).filter(t => {
        if (!t) return false;
        const k = t.toLowerCase();
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      }).join(" | ");
    };

    const paxText = booking.guestCount != null
      ? `${booking.guestCount} pax`
      : (booking.menu?.priceOption?.label || "");
    const fulfillmentLabel = venueOnlyBooking
      ? "Venue Setup"
      : (isBookingPickup
          ? "Pickup"
          : (booking.fulfillmentMethod ? String(booking.fulfillmentMethod).replace(/^\w/, c => c.toUpperCase()) : "Delivery"));

    details.append(createOrderCard("Booking Summary", [
      { label: "Booking #", value: bookingNum },
      ...(booking.referenceNumber && booking.referenceNumber !== bookingNum ? [{ label: "Reference #", value: booking.referenceNumber }] : []),
      { label: "Package", value: pkgTitle },
      ...(paxText ? [{ label: "Pax", value: paxText }] : []),
      { label: "Status", value: booking.bookingStatus || booking.status || "Booking Requested" },
      { label: "Payment Status", value: formatPaymentStatusLabel(booking.paymentStatus) },
      ...(booking.paymentMethod ? [{ label: "Payment Method", value: booking.paymentMethod }] : []),
      { label: "Booked On", value: formatDateValue(booking.createdAt) }
    ]));

    details.append(createOrderCard("Customer Information", [
      { label: "Full Name", value: booking.clientName || booking.customer?.name || "Not provided" },
      { label: "Email", value: booking.email || booking.customer?.email || "Not provided" },
      { label: "Phone", value: booking.phone || booking.customer?.phone || "Not provided" }
    ]));

    const includedList = formatInclusionList(booking.inclusions?.length ? booking.inclusions : booking.menu);
    const unselectedList = formatInclusionList(booking.unselectedInclusions);
    const pkgDetails = booking.packageDetails && typeof booking.packageDetails === "object" ? booking.packageDetails : null;
    const pkgCategory = pkgDetails?.categoryLabel || pkgDetails?.category || "";
    const pkgPax = paxText || pkgDetails?.pax || "";
    const pkgBasePrice = booking.menu?.originalTotal ?? pkgDetails?.price ?? booking.total;
    const pkgDiscount = Number(booking.menu?.discountAmount || 0);
    const packageItemFields = [
      { label: "Package", value: pkgTitle },
      ...(pkgCategory ? [{ label: "Category", value: pkgCategory }] : []),
      ...(booking.packageId ? [{ label: "Package ID", value: booking.packageId }] : []),
      ...(pkgPax ? [{ label: "Pax / Serving", value: pkgPax }] : []),
      ...(pkgBasePrice != null && Number(pkgBasePrice) > 0 ? [{ label: "Starting Price", value: formatMoney(pkgBasePrice) }] : []),
      ...(pkgDiscount > 0 ? [{ label: "Promo Discount", value: `-${formatMoney(pkgDiscount)}` }] : []),
      ...(pkgDetails?.description && String(pkgDetails.description).trim() ? [{ label: "Description", value: String(pkgDetails.description).trim() }] : []),
      ...(booking.setupTime ? [{ label: "Setup Time", value: booking.setupTime }] : []),
      { label: "Included Items", value: includedList.length ? `${includedList.length} item${includedList.length === 1 ? "" : "s"}` : "Standard package inclusions" },
      ...(unselectedList.length ? [{ label: "Removed / Unselected", value: unselectedList.join(", ") }] : [])
    ];
    const packageItemCard = createOrderCard("Package Details & Inclusions", packageItemFields);
    if (includedList.length) {
      const ul = document.createElement("ul");
      ul.className = "storefront-order-inclusions";
      includedList.forEach(itemText => {
        const li = document.createElement("li");
        li.textContent = itemText;
        ul.append(li);
      });
      packageItemCard.append(ul);
    }
    details.append(packageItemCard);

    const addressText = String(booking.deliveryAddress || "").trim();
    const venueText = String(booking.venue || "").trim();
    const showVenue = venueText && venueText.toLowerCase() !== addressText.toLowerCase() && venueText.toLowerCase() !== "branch pickup" && venueText.toLowerCase() !== "to be confirmed";
    const hasBookingRecipient = Boolean(booking.isForSomeoneElse || booking.recipientName || booking.recipientContact || booking.recipientAddress || booking.giftMessage);

    details.append(createOrderCard(venueOnlyBooking ? "Schedule & Venue" : "Schedule & Fulfillment", [
      { label: "Event Date", value: formatDateValue(booking.eventDate) },
      { label: "Event Time", value: booking.eventTime || "Not provided" },
      ...(venueOnlyBooking
        ? [
            { label: "Event Setup", value: "Venue Setup" },
            { label: "Venue Address", value: addressText || venueText || "Not provided" }
          ]
        : [
            { label: "Fulfillment", value: fulfillmentLabel },
            ...(!isBookingPickup ? [{ label: "Delivery Address", value: addressText || venueText || "Not provided" }] : []),
            ...(showVenue ? [{ label: "Venue", value: venueText }] : [])
          ]),
      ...(hasBookingRecipient ? [
        { label: "Recipient Name", value: booking.recipientName || "Not provided" },
        ...(booking.recipientContact ? [{ label: "Recipient Contact", value: booking.recipientContact }] : []),
        ...(booking.recipientAddress ? [{ label: "Recipient Address", value: booking.recipientAddress }] : []),
        ...(booking.giftMessage ? [{ label: "Gift Message", value: booking.giftMessage }] : [])
      ] : [{ label: "Recipient", value: "Self" }])
    ]));

    const bookingNotes = combineNotes(booking.notes, booking.additionalInformation);
    const origPriceNum = Number(pkgBasePrice || 0);
    const afterDiscountNum = Math.max(0, Math.round((origPriceNum - pkgDiscount) * 100) / 100);
    const finalBookingNum = Number(booking.confirmedPrice ?? booking.total ?? 0);
    const derivedBookingDelivery = (!venueOnlyBooking && !isBookingPickup && origPriceNum > 0 && finalBookingNum > afterDiscountNum)
      ? Math.round((finalBookingNum - afterDiscountNum) * 100) / 100
      : 0;
    const priceNoteText = booking.menu && typeof booking.menu === "object" ? String(booking.menu.priceChangeNote || "").trim() : "";
    const menuObj = booking.menu && typeof booking.menu === "object" ? booking.menu : {};
    const bookingDepositPaid = Number(booking.deposit || menuObj.depositPaid || 0);
    const bookingEstimatedBase = Number(menuObj.estimatedBase || 0) > 0
      ? Number(menuObj.estimatedBase)
      : afterDiscountNum;
    const bookingDepositReq = Number(menuObj.depositRequired || 0) > 0
      ? Number(menuObj.depositRequired)
      : (bookingEstimatedBase > 0 ? Math.round(bookingEstimatedBase * 0.5 * 100) / 100 : 0);
    const bookingPayBucket = normalizePaymentBucket(booking.paymentStatus);
    const bookingRemaining = bookingPayBucket === "paid"
      ? 0
      : Math.max(0, Math.round((finalBookingNum - bookingDepositPaid) * 100) / 100);
    details.append(createOrderCard("Pricing & Notes", [
      ...(origPriceNum > 0 ? [{ label: "Original / Base Price", value: formatMoney(origPriceNum) }] : []),
      ...(pkgDiscount > 0 ? [
        { label: "Promo Discount", value: `-${formatMoney(pkgDiscount)}` },
        { label: "After Discount", value: formatMoney(afterDiscountNum) }
      ] : []),
      ...(!venueOnlyBooking && derivedBookingDelivery > 0 ? [{ label: "Delivery Fee (excl. from 50% downpayment)", value: formatMoney(derivedBookingDelivery) }] : []),
      ...(booking.confirmedPrice != null
        ? [{ label: "Confirmed Price", value: formatMoney(booking.confirmedPrice) }]
        : [{ label: "Estimated Total", value: booking.total != null && Number(booking.total) > 0 ? formatMoney(booking.total) : "To be confirmed" }]),
      ...(bookingDepositPaid > 0
        ? [{ label: venueOnlyBooking ? "50% Downpayment Paid" : "50% Downpayment Paid (excl. delivery fee)", value: formatMoney(bookingDepositPaid) }]
        : (bookingDepositReq > 0 ? [{ label: venueOnlyBooking ? "50% Downpayment Required" : "50% Downpayment Required (excl. delivery fee)", value: formatMoney(bookingDepositReq) }] : [])),
      ...((bookingDepositPaid > 0 || bookingDepositReq > 0) && finalBookingNum > 0
        ? [{ label: venueOnlyBooking ? "Remaining Balance Due" : "Remaining Balance Due (incl. delivery fee)", value: formatMoney(bookingRemaining) }]
        : []),
      ...(priceNoteText ? [{ label: "Price Change Note", value: priceNoteText }] : []),
      { label: "Notes", value: bookingNotes || "None" }
    ]));
  }

  function renderSampleOrderRow(order) {
    const row = document.createElement('tr');
    row.dataset.websiteOrderId = order.id;
    [order.id, order.customer, order.branchName || order.branch || 'Main Branch', order.type, order.amount, 'Pending'].forEach((value, index) => {
      const cell = document.createElement('td');
      cell.textContent = value;
      if (index === 0) cell.className = 'strong';
      row.append(cell);
    });
    const statusCell = document.createElement('td');
    const badge = document.createElement('span');
    badge.className = `badge ${getStatusStyle(order.productionStatus)}`;
    badge.dataset.productionStatus = '';
    badge.textContent = order.productionStatus;
    statusCell.appendChild(badge);
    row.appendChild(statusCell);
    const actionCell = document.createElement('td');
    const button = document.createElement('button');
    button.className = 'btn btn-outline btn-sm';
    button.type = 'button';
    button.dataset.viewWebsiteOrder = order.id;
    button.textContent = 'View';
    actionCell.appendChild(button);
    row.appendChild(actionCell);
    return row;
  }

  function normalizePaymentBucket(rawPayment) {
    const p = String(rawPayment || "").trim().toLowerCase();
    if (p === "paid" || p === "completed" || p === "succeeded") return "paid";
    if (p === "partial_paid") return "partial_paid";
    return "unpaid";
  }

  function formatPaymentStatusLabel(rawPayment) {
    const p = String(rawPayment || "").trim().toLowerCase();
    if (p === "paid" || p === "completed" || p === "succeeded") return "Paid";
    if (p === "partial_paid") return "Partial Paid";
    if (p === "failed") return "Failed";
    return "Unpaid";
  }

  function createPaymentBadge(rawPayment) {
    const label = formatPaymentStatusLabel(rawPayment);
    const span = document.createElement("span");
    const cls = label === "Partial Paid"
      ? "badge-amber"
      : (label === "Paid" ? "badge-teal" : (label === "Failed" ? "badge-red" : "badge-pink"));
    span.className = `badge ${cls}`;
    span.textContent = label;
    return span;
  }

  function renderBackendTables() {
    const webOrders = backendOrders.filter(o => o.channel !== "pos" && o.orderType !== "pos");
    const posOrders = backendOrders
      .filter(o => o.channel === "pos" || o.orderType === "pos")
      .slice()
      .sort((a, b) => {
        const ta = new Date(a.createdAt || a.orderDate || 0).getTime() || 0;
        const tb = new Date(b.createdAt || b.orderDate || 0).getTime() || 0;
        if (tb !== ta) return tb - ta;
        return (Number(b.id) || 0) - (Number(a.id) || 0);
      });

    if (!webOrders.length) {
      rows.innerHTML = '<tr><td colspan="7">No booked cake orders found.</td></tr>';
    } else {
      rows.replaceChildren(...webOrders.map(order => {
        const row = document.createElement("tr");
        row.dataset.backendOrderId = String(order.id);
        const orderNum = order.orderNumber || `#ORD-${order.id}`;
        const customerName = order.customer?.name || "Customer";
        const typeLabel = order.orderType || order.channel || "Order";
        const prodStatus = order.productionStatus || order.status || "Preparing";
        const itemSummary = (order.items || []).map(i => i.product?.name || (i.customCakeRequest ? `Custom Cake ${i.customCakeRequest.occasion || ""} ${i.customCakeRequest.theme || ""}` : "")).filter(Boolean).join(" ");
        row.dataset.type = typeLabel;
        row.dataset.status = prodStatus;
        row.dataset.paymentStatus = normalizePaymentBucket(order.paymentStatus);
        row.dataset.createdIsoDate = toOwnerLocalIsoDate(order.createdAt || order.orderDate);
        row.dataset.scheduledIsoDate = toOwnerLocalIsoDate(order.deliveryDate);
        row.dataset.isoDate = row.dataset.createdIsoDate || row.dataset.scheduledIsoDate;
        row.dataset.search = `${orderNum} ${order.referenceNumber || ""} ${customerName} ${order.customer?.email || ""} ${order.customer?.phone || ""} ${itemSummary} ${typeLabel} ${prodStatus} ${order.paymentStatus || ""} ${formatPaymentStatusLabel(order.paymentStatus)} ${order.isPickup ? "pickup" : "delivery"}`.toLowerCase();
        [orderNum, customerName, typeLabel, formatMoney(order.totalAmount)].forEach((val, idx) => {
          const cell = document.createElement("td");
          cell.textContent = val;
          if (idx === 0) cell.className = "strong";
          row.append(cell);
        });
        const payCell = document.createElement("td");
        payCell.append(createPaymentBadge(order.paymentStatus));
        row.append(payCell);
        const statusCell = document.createElement("td");
        const badge = document.createElement("span");
        badge.className = `badge ${getStatusStyle(prodStatus)}`;
        badge.dataset.productionStatus = "";
        badge.textContent = prodStatus;
        statusCell.append(badge);
        row.append(statusCell);
        const actionCell = document.createElement("td");
        const btn = document.createElement("button");
        btn.className = "btn btn-outline btn-sm";
        btn.type = "button";
        btn.dataset.viewBackendOrder = String(order.id);
        btn.textContent = "View / Update";
        actionCell.append(btn);
        row.append(actionCell);
        return row;
      }));
    }

    if (!backendBookings.length) {
      bookingRows.innerHTML = '<tr><td colspan="8">No booked package orders have been submitted.</td></tr>';
    } else {
      bookingRows.replaceChildren(...backendBookings.map(booking => {
        const row = document.createElement("tr");
        row.dataset.backendBookingId = String(booking.id);
        const bookingNum = booking.bookingNumber || booking.id;
        const pkgTitle = booking.packageTitle || booking.menu?.packageTitle || booking.eventType || "Package";
        const reqFor = [formatDateValue(booking.eventDate), booking.eventTime].filter(v => v && v !== "Not provided").join(" ");
        const bStatus = booking.bookingStatus || booking.status || "Booking Requested";
        const bCustomer = booking.clientName || booking.customer?.name || "Customer";
        row.dataset.type = "Package";
        row.dataset.status = bStatus;
        row.dataset.paymentStatus = normalizePaymentBucket(booking.paymentStatus);
        row.dataset.createdIsoDate = toOwnerLocalIsoDate(booking.createdAt);
        row.dataset.scheduledIsoDate = toOwnerLocalIsoDate(booking.eventDate);
        row.dataset.isoDate = row.dataset.createdIsoDate || row.dataset.scheduledIsoDate;
        row.dataset.search = `${bookingNum} ${booking.referenceNumber || ""} ${bCustomer} ${booking.email || ""} ${booking.phone || ""} ${pkgTitle} ${booking.eventType || ""} ${reqFor || ""} ${bStatus} ${booking.paymentStatus || ""} ${formatPaymentStatusLabel(booking.paymentStatus)} ${booking.fulfillmentMethod || ""}`.toLowerCase();
        [
          bookingNum,
          booking.clientName || booking.customer?.name || "Customer",
          pkgTitle,
          reqFor || "Not provided",
          formatMoney(booking.confirmedPrice ?? booking.total)
        ].forEach((val, idx) => {
          const cell = document.createElement("td");
          cell.textContent = val;
          if (idx === 0) cell.className = "strong";
          row.append(cell);
        });
        const payCell = document.createElement("td");
        payCell.append(createPaymentBadge(booking.paymentStatus));
        row.append(payCell);
        const statusCell = document.createElement("td");
        const badge = document.createElement("span");
        badge.className = `badge ${bStatus === "Cancelled" ? "badge-red" : bStatus === "Confirmed" || bStatus === "Completed" ? "badge-teal" : "badge-amber"}`;
        badge.textContent = bStatus;
        statusCell.append(badge);
        row.append(statusCell);
        const actionCell = document.createElement("td");
        const btn = document.createElement("button");
        btn.className = "btn btn-outline btn-sm";
        btn.type = "button";
        btn.dataset.viewBackendBooking = String(booking.id);
        btn.textContent = "View / Update";
        actionCell.append(btn);
        row.append(actionCell);
        return row;
      }));
    }

    if (posOrderRows) {
      populatePosBranchFilter(posOrders);
      if (!posOrders.length) {
        posOrderRows.innerHTML = '<tr><td colspan="5" class="muted">No POS orders recorded yet.</td></tr>';
      } else {
        posOrderRows.replaceChildren(...posOrders.map(order => {
          const row = document.createElement("tr");
          const posNum = order.orderNumber || `#POS-${order.id}`;
          const posCust = order.customer?.name || "Walk-in Guest";
          const posBranch = order.branch?.name || `Branch #${order.branchId}`;
          const posStatus = order.paymentStatus === "completed" ? "Completed" : String(order.status || "Pending");
          const posStatusLabel = order.paymentStatus === "completed" ? "Paid / Completed" : String(order.status || "Pending");
          row.dataset.type = "POS";
          row.dataset.status = posStatus;
          row.dataset.paymentStatus = normalizePaymentBucket(order.paymentStatus || (posStatus === "Completed" ? "paid" : "unpaid"));
          row.dataset.branchId = order.branchId != null ? String(order.branchId) : "";
          row.dataset.branchName = posBranch.toLowerCase();
          row.dataset.createdIsoDate = toOwnerLocalIsoDate(order.createdAt || order.orderDate);
      row.dataset.scheduledIsoDate = "";
      row.dataset.isoDate = row.dataset.createdIsoDate;
          row.dataset.search = `${posNum} ${posCust} ${posBranch} pos ${posStatus} ${posStatusLabel}`.toLowerCase();
          [
            posNum,
            posCust,
            posBranch,
            formatMoney(order.totalAmount)
          ].forEach((val, idx) => {
            const cell = document.createElement("td");
            cell.textContent = val;
            if (idx === 0) cell.className = "strong";
            row.append(cell);
          });
          const statusCell = document.createElement("td");
          const badge = document.createElement("span");
          badge.className = "badge badge-teal";
          badge.textContent = order.paymentStatus === "completed" ? "Paid / Completed" : String(order.status || "Pending");
          statusCell.append(badge);
          row.append(statusCell);
          return row;
        }));
      }
    }
    applyOwnerOrderFilters();
  }

  function toOwnerLocalIsoDate(raw) {
    if (!raw) return "";
    const s = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const dt = new Date(s);
    if (Number.isNaN(dt.getTime())) return s.slice(0, 10);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
  }

  function matchesOwnerPeriodFilter(isoDateStr, period) {
    if (!period) return true;
    if (!isoDateStr || !/^\d{4}-\d{2}-\d{2}$/.test(isoDateStr)) return false;
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    const todayIso = `${y}-${m}-${d}`;
    if (period === "today") return isoDateStr === todayIso;
    if (period === "month") return isoDateStr.slice(0, 7) === `${y}-${m}`;
    if (period === "week") {
      const startOfToday = new Date(y, now.getMonth(), now.getDate());
      const dow = (startOfToday.getDay() + 6) % 7;
      const weekStart = new Date(startOfToday);
      weekStart.setDate(weekStart.getDate() - dow);
      const weekEnd = new Date(weekStart);
      weekEnd.setDate(weekEnd.getDate() + 6);
      const toIso = dt => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
      return isoDateStr >= toIso(weekStart) && isoDateStr <= toIso(weekEnd);
    }
    return true;
  }

  const OWNER_ORDER_FILTERS_KEY = "angeliz_owner_order_filters";
  let persistedPosBranchId = "";

  function restoreOwnerOrderFilters() {
    try {
      const raw = sessionStorage.getItem(OWNER_ORDER_FILTERS_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw) || {};
      const searchEl = document.getElementById("ownerOrdSearch");
      const periodEl = document.getElementById("ownerOrdPeriod");
      const paymentEl = document.getElementById("ownerOrdPayment");
      const statusEl = document.getElementById("ownerOrdStatus");
      if (searchEl && typeof saved.search === "string") searchEl.value = saved.search;
      if (periodEl && typeof saved.period === "string") periodEl.value = saved.period;
      if (paymentEl && typeof saved.payment === "string") paymentEl.value = saved.payment;
      if (statusEl && typeof saved.status === "string") statusEl.value = saved.status;
      if (typeof saved.posBranchId === "string") persistedPosBranchId = saved.posBranchId;
    } catch (_) {}
  }

  function persistOwnerOrderFilters() {
    try {
      const posBranchEl = document.getElementById("posBranchFilter");
      if (posBranchEl && posBranchEl.dataset.branchSig) {
        persistedPosBranchId = String(posBranchEl.value || "");
      }
      sessionStorage.setItem(OWNER_ORDER_FILTERS_KEY, JSON.stringify({
        search: String(document.getElementById("ownerOrdSearch")?.value || ""),
        period: String(document.getElementById("ownerOrdPeriod")?.value || ""),
        payment: String(document.getElementById("ownerOrdPayment")?.value || ""),
        status: String(document.getElementById("ownerOrdStatus")?.value || ""),
        posBranchId: persistedPosBranchId
      }));
    } catch (_) {}
  }
  restoreOwnerOrderFilters();

  let cachedPosBranches = [];
  let posBranchesFetched = false;

  function populatePosBranchFilter(posOrdersList) {
    const sel = document.getElementById("posBranchFilter");
    if (!sel) return;
    const prev = sel.dataset.branchSig ? (sel.value || "") : (persistedPosBranchId || sel.value || "");
    const branchMap = new Map();
    cachedPosBranches.forEach(b => {
      if (b && b.id != null) {
        branchMap.set(String(b.id), b.name || `Branch #${b.id}`);
      }
    });
    (posOrdersList || []).forEach(o => {
      if (o && o.branchId != null && !branchMap.has(String(o.branchId))) {
        branchMap.set(String(o.branchId), o.branch?.name || `Branch #${o.branchId}`);
      }
    });
    const nextSig = [...branchMap.entries()].map(([k, v]) => `${k}:${v}`).join("|");
    if (sel.dataset.branchSig === nextSig) return;
    sel.dataset.branchSig = nextSig;
    sel.replaceChildren();
    const allOpt = document.createElement("option");
    allOpt.value = "";
    allOpt.textContent = "All Branches";
    sel.append(allOpt);
    [...branchMap.entries()]
      .sort((a, b) => a[1].localeCompare(b[1]))
      .forEach(([id, name]) => {
        const opt = document.createElement("option");
        opt.value = id;
        opt.textContent = name;
        sel.append(opt);
      });
    if (prev && [...sel.options].some(o => o.value === prev)) {
      sel.value = prev;
    } else if (prev && branchMap.size === 0) {
      const pendingOpt = document.createElement("option");
      pendingOpt.value = prev;
      pendingOpt.textContent = `Branch #${prev}`;
      sel.append(pendingOpt);
      sel.value = prev;
    } else {
      sel.value = "";
    }
  }

  function normalizeOwnerStatusBucket(rawStatus) {
    const val = String(rawStatus || "").trim().toLowerCase();
    if (!val || val === "pending" || val === "booking requested" || val === "quote requested" || val === "under review" || val === "awaiting confirmation") return "pending";
    if (val === "processing" || val === "preparing" || val === "baking" || val === "decorating") return "preparing";
    return val;
  }

  function applyOwnerOrderFilters(resetPage = false) {
    const searchEl = document.getElementById("ownerOrdSearch");
    const statusEl = document.getElementById("ownerOrdStatus");
    const paymentEl = document.getElementById("ownerOrdPayment");
    const periodEl = document.getElementById("ownerOrdPeriod");
    const posBranchEl = document.getElementById("posBranchFilter");
    const term = String(searchEl?.value || "").toLowerCase().trim();
    const st = String(statusEl?.value || "").toLowerCase().trim();
    const pay = String(paymentEl?.value || "").toLowerCase().trim();
    const pr = String(periodEl?.value || "").toLowerCase().trim();
    const posBranchId = String(posBranchEl?.value || persistedPosBranchId || "").trim();

    [
      { id: "websiteOrderRows", cols: 7, label: "No cake orders match your filters." },
      { id: "ownerBookingRows", cols: 8, label: "No package bookings match your filters." },
      { id: "posOrderRows", cols: 5, label: "No POS orders match your filters." }
    ].forEach(tbl => {
      const tbody = document.getElementById(tbl.id);
      if (!tbody) return;
      const isPosTable = tbl.id === "posOrderRows";
      const hasActiveFilter = Boolean(term || st || pay || pr || (isPosTable && posBranchId));
      tbody.querySelector("tr[data-filter-empty]")?.remove();
      const dataRows = [...tbody.querySelectorAll("tr")].filter(tr => tr.dataset.type || tr.dataset.status);
      if (!dataRows.length) return;
      let visibleCount = 0;
      dataRows.forEach(tr => {
        const rowStatus = String(tr.dataset.status || "").toLowerCase();
        const rowStatusBucket = normalizeOwnerStatusBucket(rowStatus);
        const rowPay = String(tr.dataset.paymentStatus || "").toLowerCase();
        const statusOk = !st || rowStatus === st || rowStatusBucket === st || rowStatus.includes(st);
        const periodOk = !pr
          || matchesOwnerPeriodFilter(tr.dataset.createdIsoDate || "", pr)
          || matchesOwnerPeriodFilter(tr.dataset.scheduledIsoDate || "", pr)
          || matchesOwnerPeriodFilter(tr.dataset.isoDate || "", pr);
        const branchOk = !isPosTable || !posBranchId || String(tr.dataset.branchId || "") === posBranchId;
        const ok =
          (!term || (tr.dataset.search || tr.textContent).toLowerCase().includes(term)) &&
          statusOk &&
          (!pay || rowPay === pay) &&
          periodOk &&
          branchOk;
        tr.style.display = ok ? "" : "none";
        if (ok) visibleCount += 1;
      });
      if (hasActiveFilter && visibleCount === 0) {
        const emptyTr = document.createElement("tr");
        emptyTr.dataset.filterEmpty = "true";
        emptyTr.innerHTML = `<td colspan="${tbl.cols}" class="muted">${tbl.label}</td>`;
        tbody.append(emptyTr);
      }
      window.angelizPaginateTable?.(tbody, { pageSize: 10, resetPage });
    });
  }

  const onOwnerFilterChange = () => {
    persistOwnerOrderFilters();
    applyOwnerOrderFilters(true);
  };
  document.getElementById("ownerOrdSearch")?.addEventListener("input", onOwnerFilterChange);
  document.getElementById("ownerOrdStatus")?.addEventListener("change", onOwnerFilterChange);
  document.getElementById("ownerOrdPayment")?.addEventListener("change", onOwnerFilterChange);
  document.getElementById("ownerOrdPeriod")?.addEventListener("change", onOwnerFilterChange);
  document.getElementById("posBranchFilter")?.addEventListener("change", () => {
    const posBranchEl = document.getElementById("posBranchFilter");
    persistedPosBranchId = String(posBranchEl?.value || "");
    persistOwnerOrderFilters();
    applyOwnerOrderFilters(true);
  });

  function renderSharedBooking(record) {
    activeBackendOrder = null;
    activeBackendBooking = null;
    activeSharedRecord = record;
    details.replaceChildren();
    modalTitle.textContent = `Booking ${record.orderNumber}`;
    modalSubtitle.textContent = `${record.customerName || 'Customer'} · ${record.title}`;
    orderStatusUpdater.hidden = true;
    bookingStatusUpdater.hidden = false;
    bookingStatusSelect.value = record.bookingStatus || 'Booking Requested';
    bookingStatusFeedback.textContent = '';
    statusFeedback.textContent = '';
    const fields = [
      ['Order number', record.orderNumber], ['Reference', record.referenceNumber],
      ['Branch', record.branchName], ['Customer', record.customerName], ['Email', record.customerEmail], ['Phone', record.customerPhone],
      ['Package / event', record.title], ['Package ID', record.packageId], ['Pax', record.pax],
      ['Selected items', JSON.stringify(record.items || [])], ['Included items', JSON.stringify(record.inclusions || [])],
      ['Unselected items', JSON.stringify(record.unselectedInclusions || [])], ['Booking status', record.bookingStatus],
      ['Payment status', record.paymentStatus], ['Payment method', record.paymentMethod], ['Price status', record.priceStatus],
      ['Confirmed price', record.confirmedPrice], ['Total', record.total], ['Requested date', record.deliveryDate],
      ['Requested time', record.deliveryTime], ['Fulfillment', record.fulfillment], ['Delivery address', record.deliveryAddress],
      ['Recipient', [record.recipientName, record.recipientContact, record.recipientAddress].filter(Boolean).join(' · ')],
      ['Additional information', record.additionalInformation], ['Gift message', record.giftMessage], ['Notes', record.notes], ['Created', record.createdAt]
    ];
    details.append(createOrderCard('Complete Booking Details', fields.map(([label, value]) => ({ label, value: value || 'Not provided' }))));
    if (record.packageOffering?.image) {
      const image = document.createElement('img');
      image.className = 'shared-order-image';
      image.alt = record.title || 'Package image';
      image.src = new URL(record.packageOffering.image, assetBase).href;
      details.append(image);
    }
  }

  function renderSharedOrderDetails(record) {
    activeSharedRecord = record;
    activeOrder = record;
    modalTitle.textContent = `Order ${record.orderNumber}`;
    modalSubtitle.textContent = `${record.customerName || 'Customer'} · ${record.title || record.type}`;
    productionStatusSelect.value = productionStatuses.some(status => status.value === record.productionStatus) ? record.productionStatus : 'Preparing';
    statusFeedback.textContent = '';
    bookingStatusUpdater.hidden = true;
    details.replaceChildren(createOrderCard('Complete Order Details', Object.entries(record).filter(([, value]) => value !== undefined && value !== null && value !== '').map(([label, value]) => ({ label, value: typeof value === 'object' ? JSON.stringify(value, null, 2) : value }))));
  }

  function renderSharedBookings() {
    const records = sharedDatabase.list('orders').filter(record => record.recordSource === 'branch-admin' && (record.recordType === 'booking' || record.bookingOnly));
    bookingRows.replaceChildren();
    if (!records.length) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 9;
      cell.textContent = 'No branch bookings have been submitted.';
      row.appendChild(cell);
      bookingRows.appendChild(row);
      return;
    }
    records.forEach(record => {
      const row = document.createElement('tr');
      row.dataset.sharedBookingId = record.id;
      const values = [record.orderNumber, record.customerName, record.branchName, record.title, record.requestedFor, record.confirmedPrice || record.total, record.paymentStatus];
      values.forEach(value => {
        const cell = document.createElement('td');
        cell.textContent = value || 'Not provided';
        row.appendChild(cell);
      });
      const statusCell = document.createElement('td');
      const badge = document.createElement('span');
      badge.className = `badge ${record.bookingStatus === 'Cancelled' ? 'badge-red' : record.bookingStatus === 'Confirmed' ? 'badge-teal' : 'badge-amber'}`;
      badge.textContent = record.bookingStatus || 'Booking Requested';
      statusCell.appendChild(badge);
      row.appendChild(statusCell);
      const actionCell = document.createElement('td');
      const button = document.createElement('button');
      button.className = 'btn btn-outline btn-sm';
      button.type = 'button';
      button.textContent = 'View / Update';
      button.dataset.viewSharedBooking = record.id;
      actionCell.appendChild(button);
      row.appendChild(actionCell);
      bookingRows.appendChild(row);
    });
  }

  function renderSharedOrders() {
    const records = sharedDatabase.list('orders').filter(record => record.recordType !== 'booking' && !record.bookingOnly);
    if (!records.length) {
      rows.replaceChildren(...websiteOrders.map(renderSampleOrderRow));
      return;
    }
    rows.replaceChildren(...records.map(record => {
      const row = document.createElement('tr');
      row.dataset.sharedOrderId = record.id;
      row.dataset.websiteOrderId = record.orderNumber || record.id;
      const values = [record.orderNumber || record.id, record.customerName || 'Customer', record.branchName || 'Unassigned', record.type || record.title || 'Order', record.total || record.orderTotal || record.amount || 'Price to be confirmed', record.paymentStatus || 'Not provided'];
      values.forEach((value, index) => {
        const cell = document.createElement('td');
        cell.textContent = value;
        if (index === 0) cell.className = 'strong';
        row.appendChild(cell);
      });
      const statusCell = document.createElement('td');
      const badge = document.createElement('span');
      badge.className = `badge ${getStatusStyle(record.productionStatus || 'Preparing')}`;
      badge.dataset.productionStatus = '';
      badge.textContent = record.productionStatus || 'Preparing';
      statusCell.appendChild(badge);
      row.appendChild(statusCell);
      const actionCell = document.createElement('td');
      const button = document.createElement('button');
      button.className = 'btn btn-outline btn-sm';
      button.type = 'button';
      button.dataset.viewSharedOrder = record.id;
      button.textContent = 'View';
      actionCell.appendChild(button);
      row.appendChild(actionCell);
      return row;
    }));
  }

  function updateOrderAndBookingKpis() {
    const cakeOrdersList = backendOrders.filter(
      o => String(o.channel || '').toLowerCase() !== 'pos' && String(o.orderType || '').toLowerCase() !== 'pos'
    );
    const isTerminal = val => ['completed', 'cancelled'].includes(String(val || '').trim().toLowerCase());
    const isAwaitingStatus = val => {
      const s = String(val || '').trim().toLowerCase();
      return !s || s === 'pending' || s === 'booking requested' || s === 'awaiting confirmation' || s === 'quote requested' || s === 'under review';
    };

    const awaitingOrders = cakeOrdersList.filter(o => {
      if (isTerminal(o.status) || isTerminal(o.productionStatus)) return false;
      return o.priceConfirmed === false || isAwaitingStatus(o.status) || isAwaitingStatus(o.productionStatus);
    }).length;
    const awaitingBookings = backendBookings.filter(b => {
      if (isTerminal(b.status) || isTerminal(b.bookingStatus)) return false;
      return b.priceConfirmed === false || isAwaitingStatus(b.status) || isAwaitingStatus(b.bookingStatus);
    }).length;

    const unpaidOrders = cakeOrdersList.filter(o => {
      if (String(o.status || '').trim().toLowerCase() === 'cancelled' || String(o.productionStatus || '').trim().toLowerCase() === 'cancelled') return false;
      return normalizePaymentBucket(o.paymentStatus) !== 'paid';
    }).length;
    const unpaidBookings = backendBookings.filter(b => {
      if (String(b.status || '').trim().toLowerCase() === 'cancelled' || String(b.bookingStatus || '').trim().toLowerCase() === 'cancelled') return false;
      return normalizePaymentBucket(b.paymentStatus) !== 'paid';
    }).length;

    if (kpiAwaitingConfirmation) kpiAwaitingConfirmation.textContent = String(awaitingOrders + awaitingBookings);
    if (kpiUnpaidService) kpiUnpaidService.textContent = String(unpaidOrders + unpaidBookings);
  }

  async function loadFromBackend() {
    try {
      const response = await fetch("/api/v1/admin/orders-and-bookings", { credentials: "include" });
      if (!response.ok) throw new Error('Could not load orders and bookings.');
      const payload = await response.json();
      if (!posBranchesFetched && window.ownerAdminApi?.getBranches) {
        posBranchesFetched = true;
        window.ownerAdminApi.getBranches().then(res => {
          cachedPosBranches = Array.isArray(res?.items) ? res.items : [];
          populatePosBranchFilter(backendOrders.filter(o => o.channel === "pos" || o.orderType === "pos"));
          applyOwnerOrderFilters();
        }).catch(() => { posBranchesFetched = false; });
      }
      usingBackendData = true;
      backendOrders = Array.isArray(payload.orders) ? payload.orders : [];
      backendBookings = Array.isArray(payload.bookings) ? payload.bookings : [];
      updateOrderAndBookingKpis();
      renderBackendTables();
    } catch (error) {
      usingBackendData = false;
      const errText = String(error.message || 'Could not load records.').replace(/[<>&]/g, '');
      rows.innerHTML = `<tr><td colspan="7" role="alert" style="color:#a61d24;text-align:center;padding:18px;">Error loading orders: ${errText}</td></tr>`;
      if (bookingRows) {
        bookingRows.innerHTML = `<tr><td colspan="8" role="alert" style="color:#a61d24;text-align:center;padding:18px;">Error loading bookings: ${errText}</td></tr>`;
      }
      if (posOrderRows) {
        posOrderRows.innerHTML = `<tr><td colspan="5" role="alert" style="color:#a61d24;text-align:center;padding:18px;">Error loading POS orders: ${errText}</td></tr>`;
      }
    }
  }

  rows.addEventListener('click', event => {
    const backendButton = event.target.closest('[data-view-backend-order]');
    if (backendButton) {
      const order = backendOrders.find(item => String(item.id) === backendButton.dataset.viewBackendOrder);
      if (!order) return;
      activeTrigger = backendButton;
      renderBackendOrderDetails(order);
      modal.classList.add('show');
      productionStatusSelect.focus();
      return;
    }
    const sharedButton = event.target.closest('[data-view-shared-order]');
    if (sharedButton && sharedDatabase) {
      activeTrigger = sharedButton;
      activeOrder = null;
      activeSharedRecord = sharedDatabase.get('orders', sharedButton.dataset.viewSharedOrder);
      if (!activeSharedRecord) return;
      renderSharedOrderDetails(activeSharedRecord);
      modal.classList.add('show');
      productionStatusSelect.focus();
      return;
    }
    const trigger = event.target.closest('[data-view-website-order]');
    if (!trigger) return;
    const order = websiteOrders.find(item => item.id === trigger.dataset.viewWebsiteOrder);
    if (!order) return;
    activeTrigger = trigger;
    activeOrder = order;
    activeSharedRecord = null;
    renderOrderDetails(order);
    modal.classList.add('show');
    productionStatusSelect.focus();
  });

  bookingRows.addEventListener('click', event => {
    const backendButton = event.target.closest('[data-view-backend-booking]');
    if (backendButton) {
      const booking = backendBookings.find(item => String(item.id) === backendButton.dataset.viewBackendBooking);
      if (!booking) return;
      activeTrigger = backendButton;
      renderBackendBookingDetails(booking);
      modal.classList.add('show');
      bookingStatusSelect.focus();
      return;
    }
    const button = event.target.closest('[data-view-shared-booking]');
    if (!button || !sharedDatabase) return;
    activeTrigger = button;
    activeOrder = null;
    activeSharedRecord = sharedDatabase.get('orders', button.dataset.viewSharedBooking);
    if (!activeSharedRecord) return;
    renderSharedBooking(activeSharedRecord);
    modal.classList.add('show');
    bookingStatusSelect.focus();
  });

  function updateOrderFinalTotalPreview() {
    const el = document.getElementById("orderQuoteFinalTotal");
    if (!el) return;
    const rawStr = String(document.getElementById("orderQuotePrice")?.value ?? "").trim();
    const inputVal = Math.max(0, Number(rawStr) || 0);
    const ship = Math.max(0, Number(document.getElementById("orderShippingFee")?.value) || 0);
    const disc = Math.max(0, Number(activeBackendOrder?.discountAmount || 0));
    const ret = activeBackendOrder?.retouches && typeof activeBackendOrder.retouches === "object" ? activeBackendOrder.retouches : {};
    const depPaid = Math.max(0, Number(ret.depositPaid || 0));
    const payBucket = normalizePaymentBucket(activeBackendOrder?.paymentStatus);
    if (depPaid > 0 && rawStr !== "") {
      const remDue = Math.max(0, Math.round((inputVal + ship) * 100) / 100);
      const total = Math.max(0, Math.round((depPaid + inputVal + ship) * 100) / 100);
      const discNote = disc > 0 ? ` · Discount applied: −${formatMoney(disc)}` : "";
      el.textContent = payBucket === "paid"
        ? `Paid in Full · Final Total: ${formatMoney(total)} (Partial Payment Paid ${formatMoney(depPaid)} + Balance ${formatMoney(inputVal)} + Delivery Fee ${formatMoney(ship)})${discNote}`
        : `Auto Remaining Balance Due: ${formatMoney(remDue)} (Balance ${formatMoney(inputVal)} + Delivery Fee ${formatMoney(ship)}) · Partial Payment Paid: ${formatMoney(depPaid)} · Final Total: ${formatMoney(total)}${discNote}`;
    } else if (inputVal > 0) {
      const total = Math.max(0, Math.round((Math.max(0, inputVal - disc) + ship) * 100) / 100);
      const discText = disc > 0 ? ` − Discount ${formatMoney(disc)}` : "";
      el.textContent = `Final Total: ${formatMoney(total)} (Price ${formatMoney(inputVal)}${discText} + Delivery Fee ${formatMoney(ship)}) · Remaining Balance: ${formatMoney(total)} (no partial payment yet)`;
    } else {
      el.textContent = "";
    }
  }

  function updateBookingFinalTotalPreview() {
    const el = document.getElementById("bookingQuoteFinalTotal");
    if (!el) return;
    const rawStr = String(document.getElementById("bookingQuotePrice")?.value ?? "").trim();
    const inputVal = Math.max(0, Number(rawStr) || 0);
    const venueOnly = isVenueOnlyBooking(activeBackendBooking);
    const ship = venueOnly ? 0 : Math.max(0, Number(document.getElementById("bookingShippingFee")?.value) || 0);
    const menuObj = activeBackendBooking?.menu && typeof activeBackendBooking.menu === "object" ? activeBackendBooking.menu : {};
    const depPaid = Math.max(Number(activeBackendBooking?.deposit || 0) || 0, Number(menuObj.depositPaid || 0) || 0);
    const payBucket = normalizePaymentBucket(activeBackendBooking?.paymentStatus);
    if (depPaid > 0 && rawStr !== "") {
      const remDue = Math.max(0, Math.round((inputVal + ship) * 100) / 100);
      const total = Math.max(0, Math.round((depPaid + inputVal + ship) * 100) / 100);
      const feePart = venueOnly ? "" : ` + Delivery Fee ${formatMoney(ship)}`;
      el.textContent = payBucket === "paid"
        ? `Paid in Full · Final Total: ${formatMoney(total)} (Partial Payment Paid ${formatMoney(depPaid)} + Balance ${formatMoney(inputVal)}${feePart})`
        : `Auto Remaining Balance Due: ${formatMoney(remDue)}${venueOnly ? "" : ` (Balance ${formatMoney(inputVal)} + Delivery Fee ${formatMoney(ship)})`} · Partial Payment Paid: ${formatMoney(depPaid)} · Final Total: ${formatMoney(total)}`;
    } else if (inputVal > 0) {
      const total = Math.round((inputVal + ship) * 100) / 100;
      el.textContent = venueOnly
        ? `Final Total: ${formatMoney(total)} · Remaining Balance: ${formatMoney(total)} (no partial payment yet)`
        : `Final Total: ${formatMoney(total)} (Price ${formatMoney(inputVal)} + Delivery Fee ${formatMoney(ship)}) · Remaining Balance: ${formatMoney(total)} (no partial payment yet)`;
    } else {
      el.textContent = "";
    }
  }

  document.getElementById("orderQuotePrice")?.addEventListener("input", () => {
    updateOrderFinalTotalPreview();
    const wrap = document.getElementById("orderPriceChangeNoteWrap");
    const noteInput = document.getElementById("orderPriceChangeNote");
    const curVal = String(document.getElementById("orderQuotePrice")?.value || "").trim();
    const changed = Boolean(curVal && curVal !== initialOrderQuotePrice);
    if (wrap) wrap.hidden = !changed;
    if (changed && noteInput && !noteInput.value.trim()) noteInput.value = buildDefaultPriceChangeNote(getOrderItemDisplayName(activeBackendOrder));
  });
  document.getElementById("orderShippingFee")?.addEventListener("input", updateOrderFinalTotalPreview);
  document.getElementById("bookingQuotePrice")?.addEventListener("input", () => {
    updateBookingFinalTotalPreview();
    const wrap = document.getElementById("bookingPriceChangeNoteWrap");
    const noteInput = document.getElementById("bookingPriceChangeNote");
    const curVal = String(document.getElementById("bookingQuotePrice")?.value || "").trim();
    const changed = Boolean(curVal && curVal !== initialBookingQuotePrice);
    if (wrap) wrap.hidden = !changed;
    const pkgTitle = activeBackendBooking?.packageTitle || activeBackendBooking?.menu?.packageTitle || activeBackendBooking?.eventType || "selected package";
    if (changed && noteInput && !noteInput.value.trim()) noteInput.value = buildDefaultPriceChangeNote(pkgTitle);
  });
  document.getElementById("bookingShippingFee")?.addEventListener("input", updateBookingFinalTotalPreview);

  document.getElementById("orderFulfillmentSelect")?.addEventListener("change", async e => {
    const shipInput = document.getElementById("orderShippingFee");
    if (!shipInput || !activeBackendOrder) return;
    if (e.target.value === "pickup") {
      shipInput.value = "0.00";
      updateOrderFinalTotalPreview();
      return;
    }
    const addr = [activeBackendOrder.deliveryAddress, activeBackendOrder.deliveryCity, activeBackendOrder.deliveryPostalCode].filter(Boolean).join(", ")
      || [activeBackendOrder.customer?.address, activeBackendOrder.customer?.city, activeBackendOrder.customer?.postalCode].filter(Boolean).join(", ");
    if (!addr) {
      statusFeedback.textContent = "No registered customer address found for delivery quote.";
      return;
    }
    try {
      const r = await fetch("/api/v1/public/shipping/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: addr })
      });
      const q = r.ok ? await r.json() : null;
      shipInput.value = q?.inRange && Number(q.shippingFee) > 0 ? String(Number(q.shippingFee).toFixed(2)) : "0.00";
      updateOrderFinalTotalPreview();
    } catch (_err) {}
  });

  document.getElementById("bookingFulfillmentSelect")?.addEventListener("change", async e => {
    const shipInput = document.getElementById("bookingShippingFee");
    if (!shipInput || !activeBackendBooking) return;
    if (e.target.value === "pickup") {
      shipInput.value = "0.00";
      updateBookingFinalTotalPreview();
      return;
    }
    const addr = activeBackendBooking.deliveryAddress
      || [activeBackendBooking.customer?.address, activeBackendBooking.customer?.city, activeBackendBooking.customer?.postalCode].filter(Boolean).join(", ");
    if (!addr) {
      bookingStatusFeedback.textContent = "No registered customer address found for delivery quote.";
      return;
    }
    try {
      const r = await fetch("/api/v1/public/shipping/quote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: addr })
      });
      const q = r.ok ? await r.json() : null;
      shipInput.value = q?.inRange && Number(q.shippingFee) > 0 ? String(Number(q.shippingFee).toFixed(2)) : "0.00";
      updateBookingFinalTotalPreview();
    } catch (_err) {}
  });

  updateBookingStatusButton.addEventListener('click', async () => {
    if (activeBackendBooking) {
      if (updateBookingStatusButton.disabled) return;
      updateBookingStatusButton.disabled = true;
      try {
        const csrfToken = await fetchCsrfToken();
        const nextStatus = bookingStatusSelect.value;
        const quoteVal = String(document.getElementById("bookingQuotePrice")?.value || "").trim();
        const venueOnly = isVenueOnlyBooking(activeBackendBooking);
        const shipAmt = venueOnly ? 0 : Math.max(0, Number(document.getElementById("bookingShippingFee")?.value) || 0);
        const fulfVal = venueOnly ? "venue" : (document.getElementById("bookingFulfillmentSelect")?.value || "delivery");
        const effShipAmt = (venueOnly || fulfVal === "pickup") ? 0 : shipAmt;
        const etaVal = String(document.getElementById("bookingEtaInput")?.value || "").trim();
        const noteVal = String(document.getElementById("bookingPriceChangeNote")?.value || "").trim();
        const priceChanged = Boolean(quoteVal && quoteVal !== initialBookingQuotePrice);
        const body = {
          bookingStatus: nextStatus,
          fulfillmentMethod: fulfVal,
          shippingFee: effShipAmt,
          estimatedArrivalTime: etaVal
        };
        const bookMenu = activeBackendBooking?.menu && typeof activeBackendBooking.menu === "object" ? activeBackendBooking.menu : {};
        const bookDepPaid = Math.max(Number(activeBackendBooking?.deposit || 0) || 0, Number(bookMenu.depositPaid || 0) || 0);
        if (bookDepPaid > 0 && quoteVal !== "" && Number.isFinite(Number(quoteVal)) && Number(quoteVal) >= 0) {
          body.remainingBalance = Math.round(Number(quoteVal) * 100) / 100;
          body.confirmedPrice = Math.round((bookDepPaid + Number(quoteVal) + effShipAmt) * 100) / 100;
          body.priceStatus = "confirmed";
        } else if (quoteVal && Number(quoteVal) > 0) {
          body.confirmedPrice = Math.round((Number(quoteVal) + effShipAmt) * 100) / 100;
          body.priceStatus = "confirmed";
        }
        if (priceChanged && noteVal) body.priceChangeNote = noteVal;
        const response = await fetch(`/api/v1/admin/bookings/${encodeURIComponent(activeBackendBooking.id)}/status`, {
          method: "PATCH",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": csrfToken
          },
          body: JSON.stringify(body)
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || "Could not update booking.");
        const updated = {
          ...(payload.item || {}),
          packageDetails: payload.item?.packageDetails || activeBackendBooking?.packageDetails || null
        };
        await loadFromBackend();
        if (modal.classList.contains('show')) {
          renderBackendBookingDetails(updated);
          bookingStatusFeedback.textContent = payload.readyEmailSent
            ? "Booking updated. Ready notification email sent to customer."
            : payload.emailSent
              ? "Booking updated. Confirmation email sent to customer."
              : "Booking updated successfully.";
        }
      } catch (error) {
        bookingStatusFeedback.textContent = error.message || "Could not update booking.";
      } finally {
        updateBookingStatusButton.disabled = false;
      }
      return;
    }
    if (!activeSharedRecord || !sharedDatabase) return;
    try {
      const nextStatus = bookingStatusSelect.value;
      const nextState = nextStatus === 'Cancelled' ? 'cancelled-preview' : nextStatus === 'Confirmed' ? 'confirmed-preview' : `${nextStatus.toLowerCase().replace(/\s+/g, '-')}-preview`;
      activeSharedRecord = sharedDatabase.updateOrder(activeSharedRecord.id, { bookingStatus: nextStatus, status: nextState, productionStatus: nextStatus });
      renderSharedBookings();
      renderSharedBooking(activeSharedRecord);
      bookingStatusFeedback.textContent = `Booking status updated to ${bookingStatusSelect.value}.`;
    } catch (error) {
      bookingStatusFeedback.textContent = error.message;
    }
  });

  updateProductionStatusButton.addEventListener('click', async () => {
    const status = productionStatuses.find(item => item.value === productionStatusSelect.value);
    if (!status) return;
    if (activeBackendOrder) {
      if (updateProductionStatusButton.disabled) return;
      updateProductionStatusButton.disabled = true;
      try {
        const csrfToken = await fetchCsrfToken();
        const quoteVal = String(document.getElementById("orderQuotePrice")?.value || "").trim();
        const shipAmt = Math.max(0, Number(document.getElementById("orderShippingFee")?.value) || 0);
        const fulfVal = document.getElementById("orderFulfillmentSelect")?.value || "delivery";
        const isPickup = fulfVal === "pickup";
        const etaVal = String(document.getElementById("orderEtaInput")?.value || "").trim();
        const noteVal = String(document.getElementById("orderPriceChangeNote")?.value || "").trim();
        const priceChanged = Boolean(quoteVal && quoteVal !== initialOrderQuotePrice);
        const body = {
          productionStatus: status.value,
          isPickup,
          shippingFee: isPickup ? 0 : shipAmt,
          estimatedArrivalTime: etaVal
        };
        const orderRet = activeBackendOrder?.retouches && typeof activeBackendOrder.retouches === "object" ? activeBackendOrder.retouches : {};
        const orderDepPaid = Math.max(0, Number(orderRet.depositPaid || 0));
        if (orderDepPaid > 0 && quoteVal !== "" && Number.isFinite(Number(quoteVal)) && Number(quoteVal) >= 0) {
          body.remainingBalance = Math.round(Number(quoteVal) * 100) / 100;
          body.totalAmount = Math.round((orderDepPaid + Number(quoteVal) + (isPickup ? 0 : shipAmt)) * 100) / 100;
        } else if (quoteVal && Number(quoteVal) > 0) {
          const orderDisc = Math.max(0, Number(activeBackendOrder?.discountAmount || 0));
          body.basePrice = Number(quoteVal);
          body.totalAmount = Math.round((Math.max(0, Number(quoteVal) - orderDisc) + (isPickup ? 0 : shipAmt)) * 100) / 100;
        }
        if (priceChanged && noteVal) body.priceChangeNote = noteVal;
        const response = await fetch(`/api/v1/admin/orders/${encodeURIComponent(activeBackendOrder.id)}/status`, {
          method: "PATCH",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": csrfToken
          },
          body: JSON.stringify(body)
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || "Could not update order.");
        const updated = payload.item;
        await loadFromBackend();
        if (modal.classList.contains('show')) {
          renderBackendOrderDetails(updated);
          statusFeedback.textContent = payload.readyEmailSent
            ? "Order updated. Ready notification email sent to customer."
            : payload.emailSent
              ? "Order updated. Confirmation email sent to customer."
              : "Order updated successfully.";
        }
      } catch (error) {
        statusFeedback.textContent = error.message || "Could not update order.";
      } finally {
        updateProductionStatusButton.disabled = false;
      }
      return;
    }
    if (activeSharedRecord?.recordType === 'order' && sharedDatabase) {
      activeSharedRecord = sharedDatabase.updateOrder(activeSharedRecord.id, { productionStatus: status.value });
      renderSharedOrders();
      renderSharedOrderDetails(activeSharedRecord);
      statusFeedback.textContent = `Production status updated to ${status.value}.`;
      return;
    }
    if (!activeOrder) throw new Error("A website order must be open before updating its production status.");
    const row = [...rows.querySelectorAll("tr")]
      .find(item => item.dataset.websiteOrderId === activeOrder.id);
    const statusBadge = row?.querySelector("[data-production-status]");
    if (!statusBadge) throw new Error(`The production status cell for ${activeOrder.id} is missing.`);

    activeOrder.productionStatus = status.value;
    statusBadge.className = `badge ${status.badgeClass}`;
    statusBadge.textContent = status.value;
    statusFeedback.textContent = `Production status updated to ${status.value}.`;
  });

  function renderBranchBookings() {
    if (usingBackendData || !sharedDatabase) return;
    renderSharedOrders();
    renderSharedBookings();
  }
  window.refreshOwnerOrderManagement = loadFromBackend;
  loadFromBackend();
  if (sharedDatabase) {
    window.addEventListener(sharedDatabase.eventName, renderBranchBookings);
    window.addEventListener('storage', event => {
      if (event.key === sharedDatabase.key) renderBranchBookings();
    });
  }
  closeButtons.forEach(button => button.addEventListener("click", closeOrderDetails));
  modal.addEventListener("click", event => {
    if (event.target === modal) closeOrderDetails();
  });
  document.addEventListener("keydown", event => {
    if (!modal.classList.contains("show")) return;
    if (event.key === "Escape") {
      closeOrderDetails();
      return;
    }
    if (event.key !== "Tab") return;

    const focusableElements = [...modal.querySelectorAll(
      'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )].filter(element => !element.hidden && element.getClientRects().length > 0);
    if (focusableElements.length === 0) return;
    const first = focusableElements[0];
    const last = focusableElements[focusableElements.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
})();
