"use strict";

window.initializeCustomizationWizard = function initializeCustomizationWizard(root, options = {}) {

  const FIXED_SHAPES = ["Round", "Heart", "Square"];
  const SHAPE_FIELD_MAP = {
    Round: "size_round",
    Heart: "size_heart",
    Square: "size_quadrilateral"
  };
  const CUSTOM_PRICE_NOTE = "*** Your price will be confirmed after you submit ***";
  const CUSTOM_SHAPE_PRICE_NOTE = "Custom shapes are priced by the owner. Your base price will be confirmed after you submit.";

  const onPlaceOrder = typeof options.onPlaceOrder === "function" ? options.onPlaceOrder : null;
  const stepper = root.querySelector("[data-wizard-stepper]");
  const stage = root.querySelector("[data-wizard-content]");
  const summary = root.querySelector("[data-wizard-summary]");
  if (!stepper || !stage || !summary) return;

  const esc = v => String(v ?? "").replace(/[&<>"']/g, ch => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[ch]));

  function getCurrencySymbol() {
    return window.angelizCurrencySymbol || "₱";
  }

  function formatMoney(amount) {
    const num = Number(amount);
    if (!Number.isFinite(num)) return `${getCurrencySymbol()}0.00`;
    return `${getCurrencySymbol()}${num.toLocaleString("en-PH", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}`;
  }

  function getTodayIso() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function normalizePhPhone(raw) {
    const digits = String(raw || "").replace(/\D+/g, "");
    if (digits.startsWith("639") && digits.length === 12) return "0" + digits.slice(2);
    if (digits.startsWith("9") && digits.length === 10) return "0" + digits;
    return digits;
  }

  function getCatalogOptions() {
    return Array.isArray(window.storefrontData?.customizationOptions)
      ? window.storefrontData.customizationOptions
      : [];
  }

  function getOptionsForFields(fields) {
    const set = new Set(fields.map(f => String(f || "").toLowerCase()));
    return getCatalogOptions()
      .filter(o => o && o.isActive !== false && set.has(String(o.field || "").toLowerCase()))
      .sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0))
      .map(o => ({
        id: o.id,
        label: String(o.displayName || o.value || "").replace(/^(Layer|Tier):\s*/i, "").trim(),
        value: String(o.value || o.displayName || "").trim(),
        description: String(o.description || "").trim(),
        price: Number(o.price ?? 0),
        count: o.count != null ? Number(o.count) : null
      }))
      .filter(o => o.label && !/^size:\s*per inch/i.test(o.label));
  }

  function getPredefinedSizesFor(shape, structure) {
    const fieldsToCheck = (shape === "Round" || shape === "Heart")
      ? ["size_round", "size_heart"]
      : SHAPE_FIELD_MAP[shape] ? [SHAPE_FIELD_MAP[shape]] : [];
    if (!fieldsToCheck.length) return [];
    const seen = new Set();
    const exact = getOptionsForFields(fieldsToCheck).filter(o => {
      const desc = o.description.toLowerCase();
      if (desc && desc !== structure.toLowerCase()) return false;
      const key = `${o.label.toLowerCase()}|${o.price}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (exact.length) return exact;
    if (structure === "Tier") {
      const layerFallback = getOptionsForFields(fieldsToCheck).filter(o => {
        const desc = o.description.toLowerCase();
        return !desc || desc === "layer";
      });
      if (layerFallback.length) return layerFallback;
    }
    if (shape === "Round" || shape === "Heart") {
      const legacyField = structure === "Tier" ? "tiers" : "layers";
      return getOptionsForFields([legacyField]);
    }
    return [];
  }

  function getPrimaryBranch() {
    const info = window.angelizGetMainBranchInfo?.() || {};
    return {
      name: info.name || "Angeliz Cakes Main Branch",
      address: info.address || "Brgy.18 Cabangan West Casa Erin Building Ground Flr. Brgy, 570 Rizal St, Old Albay District, Legazpi City, 4500 Albay"
    };
  }

  const STEP_LABELS = [
    "Occasion",
    "Theme & Color",
    "Structure & Shape",
    "Sizes",
    "Flavors",
    "Base Frosting",
    "Outer Finish",
    "Add-ons",
    "Details & Schedule"
  ];

  let currentStep = 0;
  let inSummary = false;
  let step4OptionsSignature = "";

  const state = {
    occasion: "",
    occasionCustom: "",
    theme: "",
    themeCustom: "",
    structure: "",
    shape: "",
    shapeCustom: "",
    sizeMode: "predefined",
    useCustomSize: false,
    predefinedSize: null,
    predefinedTiers: [null, null],
    customLayerDims: { length: "", width: "", height: "" },
    customTiers: [
      { length: "", width: "", height: "" },
      { length: "", width: "", height: "" }
    ],
    optionalShapeDims: { length: "", width: "", height: "", note: "" },
    optionalShapeTiers: [
      { length: "", width: "", height: "" },
      { length: "", width: "", height: "" }
    ],
    optionalShapeRef: null,
    flavorApplyAll: true,
    flavorSingle: "",
    flavorPerTier: [],
    flavorCustom: "",
    frostingApplyAll: true,
    frostingSingle: "",
    frostingPerTier: [],
    frostingCustom: "",
    outerFinish: "",
    outerFinishCustom: "",
    addOns: [],
    addOnsCustom: "",
    addOnsSkipped: false,
    details: {
      dedication: "",
      customerName: "",
      customerEmail: "",
      contactNumber: "",
      isForSomeoneElse: false,
      recipientName: "",
      recipientContact: "",
      recipientAddress: "",
      giftMessage: "",
      dateNeeded: "",
      timeNeeded: "",
      fulfillment: "delivery",
      deliveryAddress: "",
      notes: ""
    },
    referenceImages: [],
    liveShippingFee: 0
  };

  let aiPreviewImages = [];
  let aiSelectedIndex = 0;
  let aiPreviewSignature = "";
  let aiUseAsReference = false;
  let aiPreviewReqId = 0;
  let refUploadReqId = 0;
  let shippingController = null;
  let stepErrorEl = null;

  function getSelectedAiPreviewUrl() {
    return aiPreviewImages[aiSelectedIndex] || aiPreviewImages[0] || "";
  }

  function buildAiPreviewSignature() {
    const refMeta = isOptionalShape()
      ? (state.optionalShapeRef?.file ? [`opt:${state.optionalShapeRef.file.name}:${state.optionalShapeRef.file.size}`] : [])
      : state.referenceImages.map(it => `${it?.file?.name || ""}:${it?.file?.size || 0}`);
    return JSON.stringify({
      occasion: state.occasion,
      occasionCustom: state.occasionCustom.trim(),
      theme: state.theme,
      themeCustom: state.themeCustom.trim(),
      structure: state.structure,
      shape: getActiveShapeValue(),
      size: getSizeSummaryText(),
      shapeNote: state.optionalShapeDims.note.trim(),
      flavor: getFlavorSummaryText(),
      frosting: getFrostingSummaryText(),
      outerFinish: state.outerFinish,
      outerFinishCustom: state.outerFinishCustom.trim(),
      addOns: state.addOns,
      addOnsCustom: state.addOnsCustom.trim(),
      dedication: state.details.dedication.trim(),
      notes: state.details.notes.trim(),
      refMeta
    });
  }

  function clearObjectUrls() {
    state.referenceImages.forEach(item => {
      try { if (item?.url) URL.revokeObjectURL(item.url); } catch (_e) {}
    });
    state.referenceImages = [];
    if (state.optionalShapeRef?.url) {
      try { URL.revokeObjectURL(state.optionalShapeRef.url); } catch (_e) {}
      state.optionalShapeRef = null;
    }
  }

  function resetAllState() {
    clearObjectUrls();
    window.__angelizGeneratedCakePreview = null;
    aiPreviewImages = [];
    aiSelectedIndex = 0;
    aiPreviewSignature = "";
    aiUseAsReference = false;
    currentStep = 0;
    inSummary = false;
    state.occasion = "";
    state.occasionCustom = "";
    state.theme = "";
    state.themeCustom = "";
    state.structure = "";
    state.shape = "";
    state.shapeCustom = "";
    state.sizeMode = "predefined";
    state.useCustomSize = false;
    state.predefinedSize = null;
    state.predefinedTiers = [null, null];
    state.customLayerDims = { length: "", width: "", height: "" };
    state.customTiers = [{ length: "", width: "", height: "" }, { length: "", width: "", height: "" }];
    state.optionalShapeDims = { length: "", width: "", height: "", note: "" };
    state.optionalShapeTiers = [{ length: "", width: "", height: "" }, { length: "", width: "", height: "" }];
    state.flavorApplyAll = true;
    state.flavorSingle = "";
    state.flavorPerTier = [];
    state.flavorCustom = "";
    state.frostingApplyAll = true;
    state.frostingSingle = "";
    state.frostingPerTier = [];
    state.frostingCustom = "";
    state.outerFinish = "";
    state.outerFinishCustom = "";
    state.addOns = [];
    state.addOnsCustom = "";
    state.addOnsSkipped = false;
    state.liveShippingFee = 0;
    state.details.dedication = "";
    state.details.isForSomeoneElse = false;
    state.details.recipientName = "";
    state.details.recipientContact = "";
    state.details.recipientAddress = "";
    state.details.giftMessage = "";
    state.details.dateNeeded = "";
    state.details.timeNeeded = "";
    state.details.fulfillment = "delivery";
    state.details.notes = "";
    hydrateCustomerAutofill();
  }

  function hydrateCustomerAutofill() {
    if (typeof window.angelizLoadCustomerAutofill === "function") {
      window.angelizLoadCustomerAutofill().then(profile => {
        if (!profile) return;
        if (!state.details.customerName && profile.fullName) state.details.customerName = profile.fullName;
        if (!state.details.customerEmail && profile.email) state.details.customerEmail = profile.email;
        if (!state.details.contactNumber && profile.phone) state.details.contactNumber = normalizePhPhone(profile.phone);
        if (!state.details.deliveryAddress && profile.address) state.details.deliveryAddress = profile.address;
        if (currentStep === 8 && !inSummary) renderCurrentStep();
      }).catch(() => {});
    }
  }

  function isOptionalShape() {
    return Boolean(state.shapeCustom.trim());
  }

  function isCustomShapeRound() {
    return /\b(round|circle|circular)\b/i.test(state.shapeCustom.trim());
  }

  function isQuadShape() {
    return state.shape === "Square";
  }

  function formatShapeDisplay(shapeName) {
    return String(shapeName || "");
  }

  function getActiveShapeLabel() {
    return state.shapeCustom.trim() || formatShapeDisplay(state.shape) || "";
  }

  function getActiveShapeValue() {
    return state.shapeCustom.trim() || state.shape || "";
  }

  function getActiveTierCount() {
    if (state.structure !== "Tier") return 1;
    if (isOptionalShape()) return Math.max(1, state.optionalShapeTiers.length);
    if (state.useCustomSize || state.sizeMode === "custom_tier") return Math.max(1, state.customTiers.length);
    return Math.max(1, state.predefinedTiers.length);
  }

  function syncPerTierArrays() {
    const count = getActiveTierCount();
    while (state.flavorPerTier.length < count) state.flavorPerTier.push("");
    if (state.flavorPerTier.length > count) state.flavorPerTier.length = count;
    while (state.frostingPerTier.length < count) state.frostingPerTier.push("");
    if (state.frostingPerTier.length > count) state.frostingPerTier.length = count;
  }

  function getStep4OptionsSignature() {
    return JSON.stringify(getPredefinedSizesFor(state.shape, state.structure)
      .map(({ id, label, value, description, price }) => ({ id, label, value, description, price })));
  }

  function refreshPredefinedSelections() {
    if (state.useCustomSize || state.sizeMode !== "predefined" || isOptionalShape()) return false;

    const options = getPredefinedSizesFor(state.shape, state.structure);
    let changed = false;
    const refreshSelection = selected => {
      if (!selected) return selected;
      const updated = options.find(option =>
        option.label === selected.label
        && option.value === selected.value
        && option.description === selected.description
      ) || options.find(option => option.label === selected.label);
      if (!updated) {
        changed = true;
        return null;
      }
      if (Number(selected.price) !== Number(updated.price)) changed = true;
      return updated;
    };

    if (state.structure === "Tier") {
      state.predefinedTiers = state.predefinedTiers.map(refreshSelection);
    } else {
      state.predefinedSize = refreshSelection(state.predefinedSize);
    }
    return changed;
  }

  function isCustomPriced() {
    if (isOptionalShape()) return true;
    if (state.useCustomSize || state.sizeMode !== "predefined") return true;
    if (state.structure === "Tier") {
      return !state.predefinedTiers.length || state.predefinedTiers.some(t => !t);
    }
    return !state.predefinedSize;
  }

  function formatDimPart(obj, includeLength) {
    const parts = [];
    if (includeLength && obj.length) parts.push(`L ${obj.length}"`);
    if (obj.width) parts.push(`W ${obj.width}"`);
    if (obj.height) parts.push(`H ${obj.height}"`);
    return parts.join(" × ");
  }

  function getSizeSummaryText() {
    if (isOptionalShape()) {
      const includeLen = !isCustomShapeRound();
      if (state.structure === "Tier") {
        const tiersDesc = state.optionalShapeTiers
          .map((t, idx) => {
            const dimStr = formatDimPart(t, includeLen);
            return `Tier ${idx + 1}${idx === 0 ? " (Bottom)" : ""}${dimStr ? `: ${dimStr}` : ""}`;
          })
          .join("; ");
        return `Custom ${getActiveShapeLabel()} Tiered${tiersDesc ? ` (${tiersDesc})` : ""}`;
      }
      const dims = formatDimPart(state.optionalShapeDims, includeLen);
      return `Custom ${getActiveShapeLabel()}${dims ? ` (${dims})` : ""}`;
    }
    if (!state.useCustomSize && state.sizeMode === "predefined") {
      if (state.structure === "Tier") {
        const tiersDesc = state.predefinedTiers
          .map((t, idx) => `Tier ${idx + 1}${idx === 0 ? " (Bottom)" : ""}: ${t?.label || "Not selected"}`)
          .join("; ");
        return `${state.shape} Tiered (${tiersDesc})`;
      }
      if (state.predefinedSize) {
        return `${state.shape} ${state.structure} — ${state.predefinedSize.label}`;
      }
    }
    const includeLen = isQuadShape();
    if (state.structure === "Layer") {
      const dims = formatDimPart(state.customLayerDims, includeLen);
      return `Custom ${state.shape} Layer${dims ? ` (${dims})` : ""}`;
    }
    const tiersDesc = state.customTiers
      .map((t, idx) => {
        const dimStr = formatDimPart(t, includeLen);
        return `Tier ${idx + 1}${idx === 0 ? " (Bottom)" : ""}: ${dimStr || "Custom"}`;
      })
      .join("; ");
    return `Custom ${state.shape} Tiered (${tiersDesc})`;
  }

  function getTierDimensionsPayload() {
    if (isOptionalShape()) {
      const includeLen = !isCustomShapeRound();
      if (state.structure === "Tier") {
        return state.optionalShapeTiers.map((t, idx) => ({
          tier: idx + 1,
          ...(includeLen ? { length: Number(t.length) || 0 } : {}),
          width: Number(t.width) || 0,
          height: Number(t.height) || 0
        }));
      }
      const { length, width, height } = state.optionalShapeDims;
      return [{
        tier: 1,
        ...(includeLen ? { length: Number(length) || 0 } : {}),
        width: Number(width) || 0,
        height: Number(height) || 0
      }];
    }
    if (!state.useCustomSize && state.sizeMode === "predefined") {
      if (state.structure === "Tier") {
        return state.predefinedTiers.map((t, idx) => ({
          tier: idx + 1,
          label: t?.label || "",
          price: Number(t?.price || 0)
        }));
      }
      return [];
    }
    const includeLen = isQuadShape();
    if (state.structure === "Layer") {
      return [{
        tier: 1,
        ...(includeLen ? { length: Number(state.customLayerDims.length) || 0 } : {}),
        width: Number(state.customLayerDims.width) || 0,
        height: Number(state.customLayerDims.height) || 0
      }];
    }
    return state.customTiers.map((t, idx) => ({
      tier: idx + 1,
      ...(includeLen ? { length: Number(t.length) || 0 } : {}),
      width: Number(t.width) || 0,
      height: Number(t.height) || 0
    }));
  }

  function getFlavorSummaryText() {
    const tierCount = getActiveTierCount();
    const usePerTier = state.structure === "Tier" && tierCount > 1 && !state.flavorApplyAll;
    const base = usePerTier
      ? state.flavorPerTier.map((v, i) => `Tier ${i + 1}${i === 0 ? " (Bottom)" : ""}: ${v || "Standard"}`).join("; ")
      : state.flavorSingle;
    const extra = state.flavorCustom.trim();
    if (base && extra) return `${base} (${extra})`;
    return extra || base || "";
  }

  function getFrostingSummaryText() {
    const tierCount = getActiveTierCount();
    const usePerTier = state.structure === "Tier" && tierCount > 1 && !state.frostingApplyAll;
    const base = usePerTier
      ? state.frostingPerTier.map((v, i) => `Tier ${i + 1}${i === 0 ? " (Bottom)" : ""}: ${v || "Standard"}`).join("; ")
      : state.frostingSingle;
    const extra = state.frostingCustom.trim();
    if (base && extra) return `${base} (${extra})`;
    return extra || base || "";
  }

  function getActivePromotion(basePrice) {
    if (!Number.isFinite(basePrice) || basePrice <= 0) return null;
    const promos = Array.isArray(window.storefrontData?.promotions) ? window.storefrontData.promotions : [];
    const now = Date.now();
    const occasion = (state.occasionCustom.trim() || state.occasion || "").toLowerCase();
    let best = null;
    promos.forEach(p => {
      if (!p || p.isActive === false) return;
      if (p.startDate && new Date(p.startDate).getTime() > now) return;
      if (p.endDate) {
        const endStr = String(p.endDate).trim();
        const endMs = /^\d{4}-\d{2}-\d{2}$/.test(endStr)
          ? new Date(`${endStr}T23:59:59.999Z`).getTime()
          : new Date(endStr).getTime();
        if (Number.isFinite(endMs) && endMs < now) return;
      }
      const desc = String(p.appliesTo || p.description || "").trim().toLowerCase();
      const rawTargets = desc.includes("applies to:")
        ? desc.split("applies to:").pop()
        : desc;
      const targets = rawTargets
        ? rawTargets.split(/[,;|/]+/).map(s => s.trim().toLowerCase()).filter(Boolean)
        : ["all offerings"];
      const matches = targets.some(t =>
        t === "all" || t === "all offerings" || t === "all products"
        || t === "custom" || t === "custom cakes" || t === "custom cake"
        || (occasion && t === occasion)
      );
      if (!matches) return;
      const dType = String(p.discountType || "percentage").toLowerCase();
      const dVal = Number(p.discountValue || 0);
      if (dVal <= 0) return;
      const isFixed = ["fixed", "fixed_amount", "amount", "flat"].includes(dType);
      const discountAmount = isFixed
        ? Math.min(basePrice, dVal)
        : Math.round(basePrice * Math.min(100, dVal) / 100 * 100) / 100;
      if (!best || discountAmount > best.discountAmount) {
        best = {
          name: p.name || "Promotion",
          code: p.code || "",
          discountAmount
        };
      }
    });
    return best;
  }

  function computePricing() {
    const customPriced = isCustomPriced();
    let basePrice = 0;
    if (!customPriced) {
      basePrice = state.structure === "Tier"
        ? state.predefinedTiers.reduce((sum, t) => sum + Number(t?.price || 0), 0)
        : Number(state.predefinedSize?.price || 0);
    }
    const shippingFee = state.details.fulfillment === "delivery" ? Number(state.liveShippingFee || 0) : 0;
    const promo = !customPriced && basePrice > 0 ? getActivePromotion(basePrice) : null;
    const discountAmount = promo ? promo.discountAmount : 0;
    const total = customPriced ? 0 : Math.max(0, Math.round((basePrice - discountAmount + shippingFee) * 100) / 100);
    return { customPriced, basePrice, shippingFee, promo, discountAmount, total };
  }

  function renderStepper() {
    stepper.innerHTML = STEP_LABELS.map((label, idx) => {
      const isCurrent = !inSummary && idx === currentStep;
      const cls = inSummary || idx < currentStep
        ? "is-complete"
        : isCurrent ? "is-current" : "";
      const ariaCurrent = isCurrent ? ' aria-current="step"' : "";
      return `<li class="customization-wizard-step-item ${cls}"${ariaCurrent}><span>${idx + 1}</span><small>${esc(label)}</small></li>`;
    }).join("");
  }

  function setStepError(msg) {
    if (stepErrorEl) stepErrorEl.textContent = msg || "";
  }

  function validateStep(stepIdx) {
    if (stepIdx === 0) {
      if (!state.occasion && !state.occasionCustom.trim()) {
        return "Please choose an occasion or enter a custom occasion.";
      }
      return "";
    }
    if (stepIdx === 1) {
      if (!state.theme && !state.themeCustom.trim()) {
        return "Please choose a theme & color or enter a custom theme.";
      }
      return "";
    }
    if (stepIdx === 2) {
      if (!state.structure) return "Please select Cake Structure (Layer or Tier).";
      if (!state.shape && !state.shapeCustom.trim()) return "Please choose a cake shape (Round, Heart, Square) or enter a custom shape.";
      return "";
    }
    if (stepIdx === 3) {
      if (isOptionalShape()) {
        return "";
      }
      if (!state.useCustomSize) {
        if (state.structure === "Tier") {
          if (!state.predefinedTiers.length) return "Add at least one tier.";
          for (let i = 0; i < state.predefinedTiers.length; i++) {
            if (!state.predefinedTiers[i]) {
              return `Please select a predefined size for Tier ${i + 1}${i === 0 ? " (Bottom)" : ""}.`;
            }
          }
          return "";
        }
        if (state.sizeMode === "predefined" && state.predefinedSize) return "";
        return "Please choose a predefined size, or toggle Custom sizes on.";
      }
      const needLen = isQuadShape();
      if (state.structure === "Layer") {
        const w = Number(state.customLayerDims.width);
        const h = Number(state.customLayerDims.height);
        const l = Number(state.customLayerDims.length);
        const lenOk = !needLen || (Number.isFinite(l) && l > 0 && l <= 100);
        if (!lenOk || !Number.isFinite(w) || w <= 0 || w > 100 || !Number.isFinite(h) || h <= 0 || h > 100) {
          return needLen
            ? "Enter valid Length, Width, and Total Height in inches (1–100)."
            : "Enter valid Width and Total Height in inches (1–100).";
        }
        return "";
      }
      if (!state.customTiers.length) return "Add at least one tier.";
      for (let i = 0; i < state.customTiers.length; i++) {
        const w = Number(state.customTiers[i].width);
        const h = Number(state.customTiers[i].height);
        const l = Number(state.customTiers[i].length);
        const lenOk = !needLen || (Number.isFinite(l) && l > 0 && l <= 100);
        if (!lenOk || !Number.isFinite(w) || w <= 0 || w > 100 || !Number.isFinite(h) || h <= 0 || h > 100) {
          return needLen
            ? `Enter valid Length, Width, and Height (1–100 in) for Tier ${i + 1}${i === 0 ? " (Bottom)" : ""}.`
            : `Enter valid Width and Height (1–100 in) for Tier ${i + 1}${i === 0 ? " (Bottom)" : ""}.`;
        }
      }
      return "";
    }
    if (stepIdx === 4) {
      const tierCount = getActiveTierCount();
      if (state.structure === "Tier" && tierCount > 1 && !state.flavorApplyAll) {
        if (state.flavorPerTier.some(v => !v) && !state.flavorCustom.trim()) {
          return "Please pick a flavor for every tier (or enter a custom flavor).";
        }
        return "";
      }
      if (!state.flavorSingle && !state.flavorCustom.trim()) {
        return "Please choose a flavor or enter a custom flavor.";
      }
      return "";
    }
    if (stepIdx === 5) {
      const tierCount = getActiveTierCount();
      if (state.structure === "Tier" && tierCount > 1 && !state.frostingApplyAll) {
        if (state.frostingPerTier.some(v => !v) && !state.frostingCustom.trim()) {
          return "Please pick a base frosting for every tier (or enter a custom frosting).";
        }
        return "";
      }
      if (!state.frostingSingle && !state.frostingCustom.trim()) {
        return "Please choose a base frosting or enter a custom frosting.";
      }
      return "";
    }
    if (stepIdx === 6) {
      if (!state.outerFinish && !state.outerFinishCustom.trim()) {
        return "Please choose an outer finish or enter a custom finish.";
      }
      return "";
    }
    if (stepIdx === 7) {
      return "";
    }
    if (stepIdx === 8) {
      const d = state.details;
      if (!d.customerName.trim()) return "Please enter your full name.";
      if (!d.customerEmail.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.customerEmail.trim())) {
        return "Please enter a valid email address.";
      }
      const normPhone = normalizePhPhone(d.contactNumber);
      if (!/^09[0-9]{9}$/.test(normPhone)) {
        return "Please enter a valid 11-digit Philippine mobile number starting with 09.";
      }
      d.contactNumber = normPhone;
      if (d.isForSomeoneElse) {
        if (!d.recipientName.trim()) return "Please enter the recipient's name.";
        const rc = d.recipientContact.trim();
        if (!rc) return "Please enter the recipient's contact.";
        const isRcEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rc);
        const normRcPhone = normalizePhPhone(rc);
        const isRcPhone = /^09[0-9]{9}$/.test(normRcPhone);
        if (!isRcEmail && !isRcPhone) {
          return "Please enter a valid recipient email or 11-digit Philippine mobile number starting with 09.";
        }
        if (isRcPhone) d.recipientContact = normRcPhone;
      }
      if (!d.dateNeeded) return "Please choose the date needed.";
      if (d.dateNeeded < getTodayIso()) return "Date needed cannot be in the past.";
      if (!d.timeNeeded) return "Please choose the time needed.";
      if (d.fulfillment === "delivery") {
        if (!d.deliveryAddress.trim()) return "Please enter the delivery address.";
        const q = shippingController?.getQuote?.();
        if (q && q.inRange === false) {
          return q.message || "Delivery address is outside our delivery area.";
        }
      }
      return "";
    }
    return "";
  }

  function buildOptionalInput(label, placeholder, value, onInput) {
    const wrap = document.createElement("div");
    wrap.className = "customization-wizard-custom-note";
    const lbl = document.createElement("label");
    lbl.textContent = label;
    const input = document.createElement("input");
    input.type = "text";
    input.maxLength = 160;
    input.placeholder = placeholder;
    input.value = value || "";
    input.addEventListener("input", () => {
      onInput(input.value);
      setStepError("");
    });
    wrap.append(lbl, input);
    return wrap;
  }

  function buildApplyAllToggle(labelText, checked, onChange) {
    const wrap = document.createElement("div");
    wrap.className = "customization-wizard-recipient-toggle";
    wrap.dataset.value = checked ? "yes" : "no";

    const copy = document.createElement("div");
    copy.className = "customization-wizard-recipient-copy";
    const title = document.createElement("span");
    title.className = "customization-wizard-recipient-title";
    title.textContent = labelText;
    copy.append(title);

    const switchLabel = document.createElement("label");
    switchLabel.className = "customization-wizard-recipient-switch";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = checked;
    const track = document.createElement("span");
    track.className = "customization-wizard-recipient-switch-track";
    const knob = document.createElement("span");
    track.append(knob);
    switchLabel.append(cb, track);

    cb.addEventListener("change", () => {
      onChange(cb.checked);
    });

    wrap.append(copy, switchLabel);
    return wrap;
  }

  function buildFooterActions({ showPrev = true, showSkip = false, nextLabel = "Next", onNext }) {
    const actions = document.createElement("div");
    actions.className = "customization-wizard-actions";

    if (showPrev) {
      const prevBtn = document.createElement("button");
      prevBtn.type = "button";
      prevBtn.className = "customization-wizard-prev";
      prevBtn.textContent = "Previous";
      prevBtn.addEventListener("click", () => {
        if (currentStep > 0) {
          currentStep -= 1;
          renderCurrentStep();
        }
      });
      actions.append(prevBtn);
    }

    const rightGroup = document.createElement("div");
    rightGroup.className = "customization-wizard-actions-right";

    if (showSkip) {
      const skipBtn = document.createElement("button");
      skipBtn.type = "button";
      skipBtn.className = "customization-wizard-prev";
      skipBtn.textContent = "Skip";
      skipBtn.addEventListener("click", () => {
        state.addOns = [];
        state.addOnsCustom = "";
        state.addOnsSkipped = true;
        currentStep += 1;
        renderCurrentStep();
      });
      rightGroup.append(skipBtn);
    }

    const nextBtn = document.createElement("button");
    nextBtn.type = "button";
    nextBtn.className = "customization-wizard-next customization-next";
    nextBtn.textContent = nextLabel;
    nextBtn.addEventListener("click", async () => {
      const err = validateStep(currentStep);
      if (err) {
        setStepError(err);
        return;
      }
      if (onNext) {
        await onNext();
      } else {
        currentStep += 1;
        renderCurrentStep();
      }
    });
    rightGroup.append(nextBtn);
    actions.append(rightGroup);

    return actions;
  }

  function renderSimpleChoiceStep({ stepNum, title, subtitle, fields, selectedValue, customValue, customLabel, customPlaceholder, onSelect, onCustom }) {
    const panel = document.createElement("div");
    panel.className = "customization-step-panel";
    panel.innerHTML = `
      <p class="customization-wizard-step-eyebrow">Step ${stepNum} of 9</p>
      <h2 class="customization-wizard-step-title">${esc(title)}</h2>
      <p class="customization-wizard-step-subtitle">${esc(subtitle)}</p>
    `;

    const opts = getOptionsForFields(fields);
    const grid = document.createElement("div");
    grid.className = "customization-wizard-options";
    if (!opts.length) {
      grid.innerHTML = `<p class="customization-wizard-empty">No options configured yet. Enter a custom option below.</p>`;
    } else {
      opts.forEach(opt => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "customization-wizard-option" + (selectedValue === opt.label ? " is-selected" : "");
        btn.textContent = opt.label;
        btn.addEventListener("click", () => {
          onSelect(opt.label);
          setStepError("");
          renderCurrentStep();
        });
        grid.append(btn);
      });
    }
    panel.append(grid);

    panel.append(buildOptionalInput(customLabel, customPlaceholder, customValue, val => {
      onCustom(val);
    }));

    stepErrorEl = document.createElement("p");
    stepErrorEl.className = "customization-wizard-form-status";
    stepErrorEl.setAttribute("role", "alert");
    panel.append(stepErrorEl);

    panel.append(buildFooterActions({ showPrev: stepNum > 1 }));
    stage.replaceChildren(panel);
  }

  function renderStep3StructureAndShape() {
    const panel = document.createElement("div");
    panel.className = "customization-step-panel";
    panel.innerHTML = `
      <p class="customization-wizard-step-eyebrow">Step 3 of 9</p>
      <h2 class="customization-wizard-step-title">Cake Structure &amp; Shape</h2>
      <p class="customization-wizard-step-subtitle">Choose whether your cake is a single Layer or multi-Tier, then pick a shape or enter a custom shape.</p>
    `;

    const structBlock = document.createElement("div");
    structBlock.className = "customization-wizard-subblock";
    structBlock.innerHTML = `<div class="customization-wizard-sublabel">Cake Structure</div>`;
    const structGrid = document.createElement("div");
    structGrid.className = "customization-wizard-options customization-wizard-options--compact";
    ["Layer", "Tier"].forEach(mode => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "customization-wizard-option" + (state.structure === mode ? " is-selected" : "");
      btn.textContent = mode;
      btn.addEventListener("click", () => {
        if (state.structure !== mode) {
          state.structure = mode;
          state.predefinedSize = null;
          state.predefinedTiers = [null, null];
          state.useCustomSize = false;
          state.sizeMode = isOptionalShape() ? "optional_shape" : "predefined";
          state.flavorApplyAll = true;
          state.flavorPerTier = [];
          state.frostingApplyAll = true;
          state.frostingPerTier = [];
        }
        setStepError("");
        renderCurrentStep();
      });
      structGrid.append(btn);
    });
    structBlock.append(structGrid);
    panel.append(structBlock);

    const shapeBlock = document.createElement("div");
    shapeBlock.className = "customization-wizard-subblock";
    shapeBlock.innerHTML = `<div class="customization-wizard-sublabel">Cake Shape</div>`;
    const shapeGrid = document.createElement("div");
    shapeGrid.className = "customization-wizard-options customization-wizard-options--compact";
    FIXED_SHAPES.forEach(shapeName => {
      const isSelected = !isOptionalShape() && state.shape === shapeName;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "customization-wizard-option" + (isSelected ? " is-selected" : "");
      btn.textContent = formatShapeDisplay(shapeName);
      btn.addEventListener("click", () => {
        state.shape = shapeName;
        state.shapeCustom = "";
        state.predefinedSize = null;
        state.predefinedTiers = [null, null];
        state.useCustomSize = false;
        state.sizeMode = "predefined";
        setStepError("");
        renderCurrentStep();
      });
      shapeGrid.append(btn);
    });
    shapeBlock.append(shapeGrid);
    panel.append(shapeBlock);

    panel.append(buildOptionalInput(
      "Other / custom shape (optional)",
      "e.g., Star, Number 18, Guitar, Custom silhouette…",
      state.shapeCustom,
      val => {
        state.shapeCustom = val;
        if (val.trim()) {
          state.shape = "";
          state.predefinedSize = null;
          state.sizeMode = "optional_shape";
          shapeGrid.querySelectorAll(".is-selected").forEach(b => b.classList.remove("is-selected"));
        } else {
          state.sizeMode = "predefined";
        }
      }
    ));

    stepErrorEl = document.createElement("p");
    stepErrorEl.className = "customization-wizard-form-status";
    stepErrorEl.setAttribute("role", "alert");
    panel.append(stepErrorEl);

    panel.append(buildFooterActions({ showPrev: true }));
    stage.replaceChildren(panel);
  }

  function renderStep4Sizes() {
    step4OptionsSignature = getStep4OptionsSignature();
    const panel = document.createElement("div");
    panel.className = "customization-step-panel";
    const shapeLabel = getActiveShapeLabel();

    if (isOptionalShape()) {
      const includeLength = !isCustomShapeRound();
      const isTiered = state.structure === "Tier";
      panel.innerHTML = `
        <p class="customization-wizard-step-eyebrow">Step 4 of 9</p>
        <h2 class="customization-wizard-step-title">Custom Shape Size (${esc(shapeLabel)})</h2>
        <p class="customization-wizard-step-subtitle">Optionally provide your preferred dimensions, reference photo, and notes for your custom shape.</p>
      `;

      const box = document.createElement("div");
      box.className = "customization-wizard-custom-dims";

      const dimSpecs = includeLength
        ? [
            { key: "width", label: "Width (inches)", placeholder: "e.g. 8" },
            { key: "length", label: "Length (inches)", placeholder: "e.g. 10" },
            { key: "height", label: "Height (inches)", placeholder: "e.g. 5" }
          ]
        : [
            { key: "width", label: "Width (inches)", placeholder: "e.g. 8" },
            { key: "height", label: "Height (inches)", placeholder: "e.g. 5" }
          ];

      if (isTiered) {
        const head = document.createElement("div");
        head.className = "customization-wizard-dims-head";
        head.innerHTML = `
          <div class="customization-wizard-sublabel">Custom Shape Tiers (optional)</div>
          <span class="customization-wizard-top-rule">Rule: Tier 1 is bottom</span>
        `;
        box.append(head);

        const tierList = document.createElement("div");
        tierList.style.cssText = "display:flex;flex-direction:column;gap:10px;";

        const drawOptTiers = () => {
          tierList.replaceChildren();
          state.optionalShapeTiers.forEach((tierObj, idx) => {
            const card = document.createElement("div");
            card.className = "customization-wizard-tier-card";
            const cardHead = document.createElement("div");
            cardHead.className = "customization-wizard-tier-card-head";
            const title = document.createElement("span");
            title.className = "customization-wizard-tier-card-title";
            title.textContent = idx === 0 ? "Tier 1 (Bottom)" : `Tier ${idx + 1}`;
            cardHead.append(title);
            if (state.optionalShapeTiers.length > 1) {
              const rmBtn = document.createElement("button");
              rmBtn.type = "button";
              rmBtn.className = "customization-wizard-tier-remove";
              rmBtn.textContent = "Remove";
              rmBtn.addEventListener("click", () => {
                state.optionalShapeTiers.splice(idx, 1);
                syncPerTierArrays();
                drawOptTiers();
              });
              cardHead.append(rmBtn);
            }
            card.append(cardHead);

            const row = document.createElement("div");
            row.className = "customization-wizard-dims-row" + (includeLength ? " customization-wizard-dims-row--three" : "");
            row.style.alignItems = "start";
            dimSpecs.forEach(spec => {
              const f = document.createElement("label");
              f.className = "customization-wizard-detail";
              f.innerHTML = `<span>${spec.label}</span>`;
              const inp = document.createElement("input");
              inp.type = "number";
              inp.min = "1";
              inp.max = "100";
              inp.step = "0.5";
              inp.placeholder = spec.key === "width" ? (idx === 0 ? "e.g. 8" : "e.g. 6") : spec.placeholder;
              inp.value = tierObj[spec.key] || "";
              inp.addEventListener("input", () => {
                tierObj[spec.key] = inp.value;
                setStepError("");
              });
              f.append(inp);
              if (spec.key === "length") {
                const lenHint = document.createElement("small");
                lenHint.style.cssText = "font-size:0.72rem;font-weight:600;color:#6b5058;line-height:1.3;";
                lenHint.textContent = "Please note: only put a value in length if the shape is not round.";
                f.append(lenHint);
              }
              row.append(f);
            });
            card.append(row);
            tierList.append(card);
          });
        };
        drawOptTiers();
        box.append(tierList);

        const addTierBtn = document.createElement("button");
        addTierBtn.type = "button";
        addTierBtn.className = "customization-wizard-tier-add";
        addTierBtn.textContent = "+ Add Tier";
        addTierBtn.addEventListener("click", () => {
          if (state.optionalShapeTiers.length >= 6) {
            setStepError("Maximum of 6 tiers supported.");
            return;
          }
          state.optionalShapeTiers.push({ length: "", width: "", height: "" });
          syncPerTierArrays();
          drawOptTiers();
        });
        box.append(addTierBtn);
      } else {
        const dimsRow = document.createElement("div");
        dimsRow.className = "customization-wizard-dims-row" + (includeLength ? " customization-wizard-dims-row--three" : "");
        dimsRow.style.alignItems = "start";
        dimSpecs.forEach(spec => {
          const f = document.createElement("label");
          f.className = "customization-wizard-detail";
          f.innerHTML = `<span>${spec.label}</span>`;
          const inp = document.createElement("input");
          inp.type = "number";
          inp.min = "1";
          inp.max = "100";
          inp.step = "0.5";
          inp.placeholder = spec.placeholder;
          inp.value = state.optionalShapeDims[spec.key] || "";
          inp.addEventListener("input", () => {
            state.optionalShapeDims[spec.key] = inp.value;
            setStepError("");
          });
          f.append(inp);
          if (spec.key === "length") {
            const lenHint = document.createElement("small");
            lenHint.style.cssText = "font-size:0.72rem;font-weight:600;color:#6b5058;line-height:1.3;";
            lenHint.textContent = "Please note: only put a value in length if the shape is not round.";
            f.append(lenHint);
          }
          dimsRow.append(f);
        });
        box.append(dimsRow);
      }

      const refField = document.createElement("div");
      refField.className = "customization-wizard-detail";
      const refLbl = document.createElement("label");
      refLbl.textContent = "Reference Image (optional)";
      const refInput = document.createElement("input");
      refInput.type = "file";
      refInput.accept = "image/*";
      const refPreview = document.createElement("div");
      refPreview.className = "customization-wizard-detail-preview";

      const drawOptRef = () => {
        refPreview.replaceChildren();
        if (!state.optionalShapeRef?.url) return;
        const wrap = document.createElement("div");
        wrap.style.cssText = "display:flex;align-items:center;gap:10px;margin-top:6px;";
        const img = document.createElement("img");
        img.src = state.optionalShapeRef.url;
        img.alt = "Custom shape reference";
        img.style.cssText = "width:64px;height:64px;object-fit:cover;border-radius:10px;border:1px solid #f5d5de;";
        const rm = document.createElement("button");
        rm.type = "button";
        rm.className = "customization-wizard-tier-remove";
        rm.textContent = "Remove";
        rm.addEventListener("click", () => {
          if (state.optionalShapeRef?.url) URL.revokeObjectURL(state.optionalShapeRef.url);
          state.optionalShapeRef = null;
          refInput.value = "";
          drawOptRef();
        });
        wrap.append(img, rm);
        refPreview.append(wrap);
      };
      drawOptRef();

      refInput.addEventListener("change", async () => {
        const file = refInput.files?.[0];
        if (!file) return;
        const opt = window.angelizImageOptimizer;
        try {
          const optimized = opt
            ? await opt.optimizeToFile(file, { maxDimension: 1200, maxBytes: 480 * 1024, quality: 0.82 })
            : file;
          if (state.optionalShapeRef?.url) URL.revokeObjectURL(state.optionalShapeRef.url);
          state.optionalShapeRef = { file: optimized, url: URL.createObjectURL(optimized) };
          drawOptRef();
          setStepError("");
        } catch (err) {
          refInput.value = "";
          setStepError(err?.message || "Could not process reference image.");
        }
      });

      refField.append(refLbl, refInput, refPreview);
      box.append(refField);

      const noteField = document.createElement("label");
      noteField.className = "customization-wizard-detail";
      noteField.innerHTML = `<span>Additional Info / Note (optional)</span>`;
      const noteInput = document.createElement("textarea");
      noteInput.rows = 2;
      noteInput.maxLength = 400;
      noteInput.placeholder = "Describe any special shape curves, cut-outs, or structural details…";
      noteInput.value = state.optionalShapeDims.note || "";
      noteInput.addEventListener("input", () => {
        state.optionalShapeDims.note = noteInput.value;
      });
      noteField.append(noteInput);
      box.append(noteField);

      panel.append(box);

      const priceNote = document.createElement("div");
      priceNote.className = "customization-wizard-price-confirm-note";
      priceNote.textContent = CUSTOM_SHAPE_PRICE_NOTE;
      panel.append(priceNote);

      stepErrorEl = document.createElement("p");
      stepErrorEl.className = "customization-wizard-form-status";
      stepErrorEl.setAttribute("role", "alert");
      panel.append(stepErrorEl);

      panel.append(buildFooterActions({
        showPrev: true,
        onNext: () => {
          syncPerTierArrays();
          currentStep += 1;
          renderCurrentStep();
        }
      }));
      stage.replaceChildren(panel);
      return;
    }

    panel.innerHTML = `
      <p class="customization-wizard-step-eyebrow">Step 4 of 9</p>
      <h2 class="customization-wizard-step-title">${esc(shapeLabel)} ${esc(state.structure)} Sizes</h2>
      <p class="customization-wizard-step-subtitle">Choose a predefined size, or toggle Custom sizes on to enter your own dimensions.</p>
    `;

    const predefined = getPredefinedSizesFor(state.shape, state.structure);

    panel.append(buildApplyAllToggle(
      "Custom sizes",
      state.useCustomSize,
      checked => {
        state.useCustomSize = checked;
        if (checked) {
          state.predefinedSize = null;
          state.sizeMode = state.structure === "Tier" ? "custom_tier" : "custom_layer";
        } else {
          state.sizeMode = "predefined";
        }
        syncPerTierArrays();
        setStepError("");
        renderCurrentStep();
      }
    ));

    if (!state.useCustomSize) {
      if (state.structure === "Tier") {
        const preBox = document.createElement("div");
        preBox.className = "customization-wizard-custom-dims";

        const head = document.createElement("div");
        head.className = "customization-wizard-dims-head";
        head.innerHTML = `
          <div class="customization-wizard-sublabel">Predefined ${esc(shapeLabel)} Tier Sizes</div>
          <span class="customization-wizard-top-rule">Rule: Tier 1 is bottom</span>
        `;
        preBox.append(head);

        const livePriceBar = document.createElement("div");
        livePriceBar.className = "customization-wizard-live-price";
        livePriceBar.setAttribute("aria-live", "polite");
        livePriceBar.style.cssText = "margin:8px 0 12px;font-size:0.9rem;font-weight:400;color:#6e4b56;";
        const updateTierLivePrice = () => {
          const p = computePricing();
          if (p.basePrice > 0) {
            livePriceBar.textContent = p.promo && p.discountAmount > 0
              ? `Estimated Base Price: ${formatMoney(p.basePrice)} (−${formatMoney(p.discountAmount)} promo → ${formatMoney(Math.max(0, p.basePrice - p.discountAmount))})`
              : `Estimated Base Price: ${formatMoney(p.basePrice)}`;
          } else {
            livePriceBar.textContent = "Select a size for each tier to see the estimated base price.";
          }
        };
        updateTierLivePrice();
        preBox.append(livePriceBar);

        if (!predefined.length) {
          const empty = document.createElement("p");
          empty.className = "customization-wizard-empty";
          empty.textContent = 'No predefined sizes configured yet. Toggle "Custom sizes" on above to enter your own dimensions.';
          preBox.append(empty);
        } else {
          const tierList = document.createElement("div");
          tierList.style.cssText = "display:flex;flex-direction:column;gap:10px;";

          const drawPredefinedTiers = () => {
            tierList.replaceChildren();
            state.predefinedTiers.forEach((selectedOpt, idx) => {
              const card = document.createElement("div");
              card.className = "customization-wizard-tier-card";
              const cardHead = document.createElement("div");
              cardHead.className = "customization-wizard-tier-card-head";
              const title = document.createElement("span");
              title.className = "customization-wizard-tier-card-title";
              title.textContent = idx === 0 ? "Tier 1 (Bottom)" : `Tier ${idx + 1}`;
              cardHead.append(title);
              if (state.predefinedTiers.length > 1) {
                const rmBtn = document.createElement("button");
                rmBtn.type = "button";
                rmBtn.className = "customization-wizard-tier-remove";
                rmBtn.textContent = "Remove";
                rmBtn.addEventListener("click", () => {
                  state.predefinedTiers.splice(idx, 1);
                  syncPerTierArrays();
                  drawPredefinedTiers();
                  updateTierLivePrice();
                  setStepError("");
                });
                cardHead.append(rmBtn);
              }
              card.append(cardHead);

              const field = document.createElement("label");
              field.className = "customization-wizard-detail";
              field.innerHTML = `<span>Predefined Size</span>`;
              const sel = document.createElement("select");
              const placeholderOpt = document.createElement("option");
              placeholderOpt.value = "";
              placeholderOpt.textContent = `Select size for Tier ${idx + 1}${idx === 0 ? " (Bottom)" : ""}`;
              sel.append(placeholderOpt);
              predefined.forEach(opt => {
                const o = document.createElement("option");
                o.value = opt.label;
                o.textContent = opt.price > 0 ? `${opt.label} · Est. ${formatMoney(opt.price)}` : opt.label;
                if (selectedOpt?.label === opt.label) o.selected = true;
                sel.append(o);
              });
              sel.addEventListener("change", () => {
                const match = predefined.find(opt => opt.label === sel.value) || null;
                state.predefinedTiers[idx] = match ? { label: match.label, price: match.price } : null;
                state.sizeMode = "predefined";
                syncPerTierArrays();
                updateTierLivePrice();
                setStepError("");
              });
              field.append(sel);
              card.append(field);
              tierList.append(card);
            });
          };
          drawPredefinedTiers();
          preBox.append(tierList);

          const addTierBtn = document.createElement("button");
          addTierBtn.type = "button";
          addTierBtn.className = "customization-wizard-tier-add";
          addTierBtn.textContent = "+ Add Tier";
          addTierBtn.addEventListener("click", () => {
            if (state.predefinedTiers.length >= 6) {
              setStepError("Maximum of 6 tiers supported.");
              return;
            }
            state.predefinedTiers.push(null);
            state.sizeMode = "predefined";
            syncPerTierArrays();
            drawPredefinedTiers();
            updateTierLivePrice();
            setStepError("");
          });
          preBox.append(addTierBtn);
        }
        panel.append(preBox);
      } else {
        const preLabel = document.createElement("div");
        preLabel.className = "customization-wizard-sublabel";
        preLabel.style.marginTop = "12px";
        preLabel.textContent = `Predefined ${shapeLabel} ${state.structure} Sizes`;
        panel.append(preLabel);

        const layerPriceBar = document.createElement("div");
        layerPriceBar.className = "customization-wizard-live-price";
        layerPriceBar.setAttribute("aria-live", "polite");
        layerPriceBar.style.cssText = "margin:6px 0 10px;font-size:0.9rem;font-weight:400;color:#6e4b56;";
        const lp = computePricing();
        if (lp.basePrice > 0) {
          layerPriceBar.textContent = lp.promo && lp.discountAmount > 0
            ? `Estimated Base Price: ${formatMoney(lp.basePrice)} (−${formatMoney(lp.discountAmount)} promo → ${formatMoney(Math.max(0, lp.basePrice - lp.discountAmount))})`
            : `Estimated Base Price: ${formatMoney(lp.basePrice)}`;
        }
        if (layerPriceBar.textContent) panel.append(layerPriceBar);

        const grid = document.createElement("div");
        grid.className = "customization-wizard-options";
        if (!predefined.length) {
          grid.innerHTML = `<p class="customization-wizard-empty">No predefined sizes configured yet. Toggle "Custom sizes" on above to enter your own dimensions.</p>`;
        } else {
          predefined.forEach(opt => {
            const isSel = state.sizeMode === "predefined" && state.predefinedSize?.label === opt.label;
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "customization-wizard-option" + (isSel ? " is-selected" : "");
            btn.innerHTML = `<span>${esc(opt.label)}</span>${opt.price > 0 ? `<span class="customization-wizard-option-price" style="display:block;font-size:0.84rem;font-weight:400;color:#6e4b56;margin-top:2px;">Est. ${esc(formatMoney(opt.price))}</span>` : ""}`;
            btn.addEventListener("click", () => {
              state.sizeMode = "predefined";
              state.predefinedSize = { label: opt.label, price: opt.price, count: opt.count };
              syncPerTierArrays();
              setStepError("");
              renderCurrentStep();
            });
            grid.append(btn);
          });
        }
        panel.append(grid);
      }
    } else {
      const includeLength = isQuadShape();
      const customBox = document.createElement("div");
      customBox.className = "customization-wizard-custom-dims";

      if (state.structure === "Layer") {
        const head = document.createElement("div");
        head.className = "customization-wizard-dims-head";
        head.innerHTML = `<div class="customization-wizard-sublabel">Custom ${esc(state.shape)} Layer Dimensions</div>`;
        customBox.append(head);

        const layerSpecs = includeLength
          ? [
              { key: "length", label: "Length (inches)", placeholder: "e.g. 10" },
              { key: "width", label: "Width (inches)", placeholder: "e.g. 8" },
              { key: "height", label: "Total Height (inches)", placeholder: "e.g. 5" }
            ]
          : [
              { key: "width", label: "Width (inches)", placeholder: "e.g. 8" },
              { key: "height", label: "Total Height (inches)", placeholder: "e.g. 5" }
            ];

        const row = document.createElement("div");
        row.className = "customization-wizard-dims-row" + (includeLength ? " customization-wizard-dims-row--three" : "");
        layerSpecs.forEach(spec => {
          const f = document.createElement("label");
          f.className = "customization-wizard-detail";
          f.innerHTML = `<span>${spec.label}</span>`;
          const inp = document.createElement("input");
          inp.type = "number";
          inp.min = "1";
          inp.max = "100";
          inp.step = "0.5";
          inp.placeholder = spec.placeholder;
          inp.value = state.customLayerDims[spec.key] || "";
          inp.addEventListener("input", () => {
            state.customLayerDims[spec.key] = inp.value;
            state.sizeMode = "custom_layer";
            setStepError("");
          });
          f.append(inp);
          row.append(f);
        });
        customBox.append(row);
      } else {
        const head = document.createElement("div");
        head.className = "customization-wizard-dims-head";
        head.innerHTML = `
          <div class="customization-wizard-sublabel">Custom ${esc(state.shape)} Tiers</div>
          <span class="customization-wizard-top-rule">Rule: Tier 1 is bottom</span>
        `;
        customBox.append(head);

        const tierSpecs = includeLength
          ? [
              { key: "length", label: "Length (inches)", placeholder: "e.g. 10" },
              { key: "width", label: "Width (inches)", placeholder: "e.g. 8" },
              { key: "height", label: "Height (inches)", placeholder: "e.g. 5" }
            ]
          : [
              { key: "width", label: "Width (inches)", placeholder: "e.g. 8" },
              { key: "height", label: "Height (inches)", placeholder: "e.g. 5" }
            ];

        const tierList = document.createElement("div");
        tierList.style.cssText = "display:flex;flex-direction:column;gap:10px;";

        const drawTiers = () => {
          tierList.replaceChildren();
          state.customTiers.forEach((tierObj, idx) => {
            const card = document.createElement("div");
            card.className = "customization-wizard-tier-card";
            const cardHead = document.createElement("div");
            cardHead.className = "customization-wizard-tier-card-head";
            const title = document.createElement("span");
            title.className = "customization-wizard-tier-card-title";
            title.textContent = idx === 0 ? "Tier 1 (Bottom)" : `Tier ${idx + 1}`;
            cardHead.append(title);
            if (state.customTiers.length > 1) {
              const rmBtn = document.createElement("button");
              rmBtn.type = "button";
              rmBtn.className = "customization-wizard-tier-remove";
              rmBtn.textContent = "Remove";
              rmBtn.addEventListener("click", () => {
                state.customTiers.splice(idx, 1);
                syncPerTierArrays();
                drawTiers();
              });
              cardHead.append(rmBtn);
            }
            card.append(cardHead);

            const row = document.createElement("div");
            row.className = "customization-wizard-dims-row" + (includeLength ? " customization-wizard-dims-row--three" : "");
            tierSpecs.forEach(spec => {
              const f = document.createElement("label");
              f.className = "customization-wizard-detail";
              f.innerHTML = `<span>${spec.label}</span>`;
              const inp = document.createElement("input");
              inp.type = "number";
              inp.min = "1";
              inp.max = "100";
              inp.step = "0.5";
              inp.placeholder = spec.key === "width" ? (idx === 0 ? "e.g. 8" : "e.g. 6") : spec.placeholder;
              inp.value = tierObj[spec.key] || "";
              inp.addEventListener("input", () => {
                tierObj[spec.key] = inp.value;
                state.sizeMode = "custom_tier";
                setStepError("");
              });
              f.append(inp);
              row.append(f);
            });
            card.append(row);
            tierList.append(card);
          });
        };
        drawTiers();
        customBox.append(tierList);

        const addTierBtn = document.createElement("button");
        addTierBtn.type = "button";
        addTierBtn.className = "customization-wizard-tier-add";
        addTierBtn.textContent = "+ Add Tier";
        addTierBtn.addEventListener("click", () => {
          if (state.customTiers.length >= 6) {
            setStepError("Maximum of 6 tiers supported.");
            return;
          }
          state.customTiers.push({ length: "", width: "", height: "" });
          state.sizeMode = "custom_tier";
          syncPerTierArrays();
          drawTiers();
        });
        customBox.append(addTierBtn);
      }

      panel.append(customBox);
    }

    stepErrorEl = document.createElement("p");
    stepErrorEl.className = "customization-wizard-form-status";
    stepErrorEl.setAttribute("role", "alert");
    panel.append(stepErrorEl);

    panel.append(buildFooterActions({
      showPrev: true,
      onNext: () => {
        syncPerTierArrays();
        currentStep += 1;
        renderCurrentStep();
      }
    }));
    stage.replaceChildren(panel);
  }

  function renderTierAwareStep({ stepNum, title, subtitle, fields, applyAllKey, singleKey, perTierKey, customKey, customLabel, customPlaceholder }) {
    syncPerTierArrays();
    const panel = document.createElement("div");
    panel.className = "customization-step-panel";
    panel.innerHTML = `
      <p class="customization-wizard-step-eyebrow">Step ${stepNum} of 9</p>
      <h2 class="customization-wizard-step-title">${esc(title)}</h2>
      <p class="customization-wizard-step-subtitle">${esc(subtitle)}</p>
    `;

    const opts = getOptionsForFields(fields);
    const tierCount = getActiveTierCount();
    const showToggle = state.structure === "Tier" && tierCount > 1;
    if (!showToggle) state[applyAllKey] = true;

    if (showToggle) {
      const toggleLabel = stepNum === 5
        ? "Apply flavor for all tiers"
        : `Apply ${title.toLowerCase()} for all tiers`;
      panel.append(buildApplyAllToggle(
        toggleLabel,
        state[applyAllKey],
        checked => {
          state[applyAllKey] = checked;
          renderCurrentStep();
        }
      ));
    }

    if (showToggle && !state[applyAllKey]) {
      const perTierWrap = document.createElement("div");
      perTierWrap.style.cssText = "display:flex;flex-direction:column;gap:14px;margin-top:12px;";
      for (let i = 0; i < tierCount; i++) {
        const card = document.createElement("div");
        card.className = "customization-wizard-tier-card";
        const heading = document.createElement("div");
        heading.className = "customization-wizard-tier-card-title";
        heading.textContent = i === 0 ? "Tier 1 (Bottom)" : `Tier ${i + 1}`;
        card.append(heading);

        const grid = document.createElement("div");
        grid.className = "customization-wizard-options";
        opts.forEach(opt => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "customization-wizard-option" + (state[perTierKey][i] === opt.label ? " is-selected" : "");
          btn.textContent = opt.label;
          btn.addEventListener("click", () => {
            state[perTierKey][i] = opt.label;
            setStepError("");
            renderCurrentStep();
          });
          grid.append(btn);
        });
        card.append(grid);
        perTierWrap.append(card);
      }
      panel.append(perTierWrap);
    } else {
      const grid = document.createElement("div");
      grid.className = "customization-wizard-options";
      if (!opts.length) {
        grid.innerHTML = `<p class="customization-wizard-empty">No options configured yet. Enter a custom option below.</p>`;
      } else {
        opts.forEach(opt => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "customization-wizard-option" + (state[singleKey] === opt.label ? " is-selected" : "");
          btn.textContent = opt.label;
          btn.addEventListener("click", () => {
            state[singleKey] = opt.label;
            setStepError("");
            renderCurrentStep();
          });
          grid.append(btn);
        });
      }
      panel.append(grid);
    }

    panel.append(buildOptionalInput(customLabel, customPlaceholder, state[customKey], val => {
      state[customKey] = val;
    }));

    stepErrorEl = document.createElement("p");
    stepErrorEl.className = "customization-wizard-form-status";
    stepErrorEl.setAttribute("role", "alert");
    panel.append(stepErrorEl);

    panel.append(buildFooterActions({ showPrev: true }));
    stage.replaceChildren(panel);
  }

  function renderStep8AddOns() {
    const panel = document.createElement("div");
    panel.className = "customization-step-panel";
    panel.innerHTML = `
      <p class="customization-wizard-step-eyebrow">Step 8 of 9</p>
      <h2 class="customization-wizard-step-title">Add-ons (Optional)</h2>
      <p class="customization-wizard-step-subtitle">Select any toppers, macarons, floral accents, or extra decorations — or skip this step.</p>
    `;

    const opts = getOptionsForFields(["add_ons"]);
    const grid = document.createElement("div");
    grid.className = "customization-wizard-options";
    if (!opts.length) {
      grid.innerHTML = `<p class="customization-wizard-empty">No add-ons listed. Enter custom add-ons below or click Skip.</p>`;
    } else {
      opts.forEach(opt => {
        const isSel = state.addOns.includes(opt.label);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "customization-wizard-option" + (isSel ? " is-selected" : "");
        btn.textContent = opt.label;
        btn.addEventListener("click", () => {
          state.addOnsSkipped = false;
          if (state.addOns.includes(opt.label)) {
            state.addOns = state.addOns.filter(v => v !== opt.label);
          } else {
            state.addOns = [...state.addOns, opt.label];
          }
          renderCurrentStep();
        });
        grid.append(btn);
      });
    }
    panel.append(grid);

    panel.append(buildOptionalInput(
      "Other add-ons (optional)",
      "e.g., Custom acrylic topper, fresh roses, gold foil…",
      state.addOnsCustom,
      val => {
        state.addOnsCustom = val;
        if (val.trim()) state.addOnsSkipped = false;
      }
    ));

    stepErrorEl = document.createElement("p");
    stepErrorEl.className = "customization-wizard-form-status";
    stepErrorEl.setAttribute("role", "alert");
    panel.append(stepErrorEl);

    panel.append(buildFooterActions({ showPrev: true, showSkip: true }));
    stage.replaceChildren(panel);
  }

  function renderStep9Details() {
    const d = state.details;
    const customShapeFlow = isOptionalShape();
    const panel = document.createElement("div");
    panel.className = "customization-step-panel";
    panel.innerHTML = `
      <p class="customization-wizard-step-eyebrow">Step 9 of 9</p>
      <h2 class="customization-wizard-step-title">Personalize &amp; Schedule</h2>
      <p class="customization-wizard-step-subtitle">${customShapeFlow ? "Add your dedication, contact details, and delivery/pickup schedule." : "Add your dedication, contact details, delivery/pickup schedule, and any reference photos."}</p>
    `;

    const grid = document.createElement("div");
    grid.className = "customization-wizard-details-grid";

    const addInputField = (label, key, type, opts = {}) => {
      const f = document.createElement("label");
      f.className = "customization-wizard-detail" + (opts.wide ? " is-wide" : "");
      f.innerHTML = `<span>${esc(label)}</span>`;
      const el = type === "textarea" ? document.createElement("textarea") : document.createElement("input");
      if (type !== "textarea") el.type = type;
      else el.rows = opts.rows || 2;
      if (opts.placeholder) el.placeholder = opts.placeholder;
      if (opts.maxLength) el.maxLength = opts.maxLength;
      if (opts.min) el.min = opts.min;
      el.value = d[key] || "";
      const syncVal = () => {
        d[key] = el.value;
        setStepError("");
      };
      el.addEventListener("input", syncVal);
      el.addEventListener("change", syncVal);
      f.append(el);
      grid.append(f);
      return { field: f, input: el };
    };

    addInputField("Dedication message (optional)", "dedication", "text", {
      placeholder: "e.g., Happy 18th Birthday, Maria! 💗",
      maxLength: 120,
      wide: true
    });
    addInputField("Full name *", "customerName", "text", { placeholder: "Your full name" });
    addInputField("Email address *", "customerEmail", "email", { placeholder: "name@example.com" });
    addInputField("Mobile number (09XXXXXXXXX) *", "contactNumber", "tel", { placeholder: "09171234567", maxLength: 16 });

    const recToggle = buildApplyAllToggle("Ordering for someone else?", d.isForSomeoneElse, checked => {
      d.isForSomeoneElse = checked;
      renderCurrentStep();
    });
    recToggle.classList.add("is-wide");
    grid.append(recToggle);

    if (d.isForSomeoneElse) {
      addInputField("Recipient name *", "recipientName", "text", { placeholder: "Recipient full name" });
      addInputField("Recipient contact *", "recipientContact", "text", { placeholder: "Phone or email" });
      addInputField("Recipient address (optional)", "recipientAddress", "text", { placeholder: "Street, barangay, city", wide: true });
      addInputField("Gift message (optional)", "giftMessage", "text", { placeholder: "Short note for the recipient", maxLength: 200, wide: true });
    }

    const dateFieldObj = addInputField("Date needed *", "dateNeeded", "date", { min: getTodayIso() });
    addInputField("Time needed *", "timeNeeded", "time");
    const bookedHintRow = document.createElement("div");
    bookedHintRow.className = "customization-wizard-detail is-wide";
    bookedHintRow.style.marginTop = "-6px";
    bookedHintRow.hidden = true;
    grid.append(bookedHintRow);
    if (dateFieldObj?.input) window.angelizAttachBookedDateIndicator?.(dateFieldObj.input, bookedHintRow);

    const fulfWrap = document.createElement("div");
    fulfWrap.className = "customization-wizard-detail is-wide";
    fulfWrap.innerHTML = `<span>Delivery or pickup *</span>`;
    const fulfRow = document.createElement("div");
    fulfRow.className = "cw-fulfillment-grid";
    [
      { val: "delivery", label: "Delivery", icon: "fa-truck" },
      { val: "pickup", label: "Pick up", icon: "fa-store" }
    ].forEach(opt => {
      const lbl = document.createElement("label");
      lbl.className = `cw-fulfillment-choice${d.fulfillment === opt.val ? " is-selected" : ""}`;
      const r = document.createElement("input");
      r.type = "radio";
      r.name = "wizardFulfillment";
      r.value = opt.val;
      r.checked = d.fulfillment === opt.val;
      r.addEventListener("change", () => {
        d.fulfillment = opt.val;
        if (opt.val === "pickup") state.liveShippingFee = 0;
        renderCurrentStep();
      });
      const content = document.createElement("span");
      content.innerHTML = `<i class="fa-solid ${opt.icon}" aria-hidden="true"></i> ${esc(opt.label)}`;
      lbl.append(r, content);
      fulfRow.append(lbl);
    });
    fulfWrap.append(fulfRow);
    grid.append(fulfWrap);

    if (d.fulfillment === "delivery") {
      const addrObj = addInputField("Delivery address *", "deliveryAddress", "text", {
        placeholder: "Start typing barangay, street, or city…",
        wide: true
      });
      if (typeof window.angelizAttachDeliveryAutocomplete === "function") {
        shippingController = window.angelizAttachDeliveryAutocomplete(addrObj.input, {
          getIsDelivery: () => state.details.fulfillment === "delivery",
          enforceRange: true,
          onQuote: quote => {
            state.liveShippingFee = quote && quote.inRange && Number(quote.shippingFee) > 0
              ? Number(quote.shippingFee)
              : 0;
          }
        });
        if (addrObj.input.value.trim().length >= 2) {
          shippingController?.refresh?.();
        }
      }
    } else {
      shippingController = null;
      const branch = getPrimaryBranch();
      const pickupBox = document.createElement("div");
      pickupBox.className = "customization-wizard-detail is-wide";
      pickupBox.innerHTML = `
        <span>Pickup Location</span>
        <div style="padding:10px 12px;border-radius:10px;background:#fff8fa;border:1px solid #f5d5de;font-size:0.88rem;color:#3a2830;">
          <strong>${esc(branch.name)}</strong> — ${esc(branch.address)}
        </div>
      `;
      grid.append(pickupBox);
    }

    if (!customShapeFlow) {
      const refWrap = document.createElement("div");
      refWrap.className = "customization-wizard-detail is-wide";
      const refLbl = document.createElement("label");
      refLbl.textContent = "Insert image for reference (optional, up to 3)";
      const refInput = document.createElement("input");
      refInput.type = "file";
      refInput.accept = "image/*";
      refInput.multiple = true;
      const refPreview = document.createElement("div");
      refPreview.className = "customization-wizard-detail-preview";

      const renderRefs = () => {
        refPreview.replaceChildren();
        state.referenceImages.forEach((item, idx) => {
          const card = document.createElement("div");
          card.style.cssText = "display:inline-flex;flex-direction:column;align-items:center;gap:4px;margin:6px 8px 0 0;";
          const img = document.createElement("img");
          img.src = item.url;
          img.alt = item.file?.name || `Reference ${idx + 1}`;
          img.style.cssText = "width:68px;height:68px;object-fit:cover;border-radius:10px;border:1px solid #f5d5de;";
          const rm = document.createElement("button");
          rm.type = "button";
          rm.className = "customization-wizard-tier-remove";
          rm.textContent = "Remove";
          rm.addEventListener("click", () => {
            try { URL.revokeObjectURL(item.url); } catch (_e) {}
            state.referenceImages.splice(idx, 1);
            renderRefs();
          });
          card.append(img, rm);
          refPreview.append(card);
        });
      };
      renderRefs();

      refInput.addEventListener("change", async () => {
        const files = [...(refInput.files || [])];
        if (!files.length) return;
        const myReq = ++refUploadReqId;
        const maxAllowed = 3;
        if (files.length > maxAllowed) {
          refInput.value = "";
          setStepError(`Choose up to ${maxAllowed} reference images.`);
          return;
        }
        const opt = window.angelizImageOptimizer;
        setStepError("Optimizing images…");
        try {
          const optimized = await Promise.all(
            files.map(f => (opt ? opt.optimizeToFile(f, { maxDimension: 1200, maxBytes: 480 * 1024, quality: 0.82 }) : Promise.resolve(f)))
          );
          if (myReq !== refUploadReqId) return;
          state.referenceImages.forEach(it => { try { URL.revokeObjectURL(it.url); } catch (_e) {} });
          state.referenceImages = optimized.map(file => ({ file, url: URL.createObjectURL(file) }));
          renderRefs();
          setStepError("");
        } catch (err) {
          if (myReq !== refUploadReqId) return;
          refInput.value = "";
          setStepError(err?.message || "Could not process the selected image.");
        }
      });

      refWrap.append(refLbl, refInput, refPreview);
      grid.append(refWrap);
    }

    addInputField("Extra notes (optional)", "notes", "textarea", {
      placeholder: "Allergy concerns, texture preferences, special requests…",
      maxLength: 1000,
      rows: 2,
      wide: true
    });

    panel.append(grid);

    stepErrorEl = document.createElement("p");
    stepErrorEl.className = "customization-wizard-form-status";
    stepErrorEl.setAttribute("role", "alert");
    panel.append(stepErrorEl);

    panel.append(buildFooterActions({
      showPrev: true,
      nextLabel: "Review Order",
      onNext: async () => {
        if (state.details.fulfillment === "delivery" && shippingController?.ensureQuoted) {
          const q = await shippingController.ensureQuoted();
          if (q && q.inRange === false) {
            setStepError(q.message || "Delivery address is outside our delivery area.");
            return;
          }
          state.liveShippingFee = q && q.inRange && Number(q.shippingFee) > 0 ? Number(q.shippingFee) : 0;
        }
        inSummary = true;
        renderSummary();
      }
    }));

    stage.replaceChildren(panel);
  }

  function renderCurrentStep() {
    inSummary = false;
    stage.hidden = false;
    summary.hidden = true;
    renderStepper();

    if (currentStep === 0) {
      renderSimpleChoiceStep({
        stepNum: 1,
        title: "What's the occasion?",
        subtitle: "Pick an occasion for your custom cake or write your own below.",
        fields: ["occasion"],
        selectedValue: state.occasion,
        customValue: state.occasionCustom,
        customLabel: "Other occasion (optional)",
        customPlaceholder: "e.g., Graduation, Golden Anniversary…",
        onSelect: v => { state.occasion = v; },
        onCustom: v => { state.occasionCustom = v; }
      });
    } else if (currentStep === 1) {
      renderSimpleChoiceStep({
        stepNum: 2,
        title: "Theme & Color",
        subtitle: "Choose a theme or color palette for your cake.",
        fields: ["theme"],
        selectedValue: state.theme,
        customValue: state.themeCustom,
        customLabel: "Other theme or color (optional)",
        customPlaceholder: "e.g., Pastel blush & gold, Minimalist floral…",
        onSelect: v => { state.theme = v; },
        onCustom: v => { state.themeCustom = v; }
      });
    } else if (currentStep === 2) {
      renderStep3StructureAndShape();
    } else if (currentStep === 3) {
      renderStep4Sizes();
    } else if (currentStep === 4) {
      renderTierAwareStep({
        stepNum: 5,
        title: "Flavors",
        subtitle: state.structure === "Tier" && getActiveTierCount() > 1
          ? "Apply one flavor to all tiers or customize each tier individually."
          : "Choose your cake flavor.",
        fields: ["flavor"],
        applyAllKey: "flavorApplyAll",
        singleKey: "flavorSingle",
        perTierKey: "flavorPerTier",
        customKey: "flavorCustom",
        customLabel: "Other flavor (optional)",
        customPlaceholder: "e.g., Ube macapuno, Red velvet cream cheese…"
      });
    } else if (currentStep === 5) {
      renderTierAwareStep({
        stepNum: 6,
        title: "Base Frosting",
        subtitle: state.structure === "Tier" && getActiveTierCount() > 1
          ? "Apply one base frosting to all tiers or customize each tier."
          : "Choose your base frosting.",
        fields: ["base_frosting", "frosting"],
        applyAllKey: "frostingApplyAll",
        singleKey: "frostingSingle",
        perTierKey: "frostingPerTier",
        customKey: "frostingCustom",
        customLabel: "Other base frosting (optional)",
        customPlaceholder: "e.g., Swiss meringue buttercream, whipped cream…"
      });
    } else if (currentStep === 6) {
      renderSimpleChoiceStep({
        stepNum: 7,
        title: "Outer Finish",
        subtitle: "Select the outer texture or finish for your cake.",
        fields: ["outer_finish"],
        selectedValue: state.outerFinish,
        customValue: state.outerFinishCustom,
        customLabel: "Other outer finish (optional)",
        customPlaceholder: "e.g., Semi-naked, Ombre ruffles, Fondant wrap…",
        onSelect: v => { state.outerFinish = v; },
        onCustom: v => { state.outerFinishCustom = v; }
      });
    } else if (currentStep === 7) {
      renderStep8AddOns();
    } else {
      renderStep9Details();
    }
  }

  function renderAiPreviewChoices(gridEl, noteEl, useRefWrap) {
    if (!gridEl) return;
    gridEl.replaceChildren();
    if (!aiPreviewImages.length) {
      gridEl.hidden = true;
      if (useRefWrap) useRefWrap.hidden = true;
      return;
    }
    if (aiSelectedIndex >= aiPreviewImages.length) aiSelectedIndex = 0;
    window.__angelizGeneratedCakePreview = getSelectedAiPreviewUrl();

    const safeDataImageRe = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
    aiPreviewImages.forEach((src, idx) => {
      if (typeof src !== "string" || !safeDataImageRe.test(src.trim())) return;
      const btn = document.createElement("button");
      btn.type = "button";
      const isSelected = idx === aiSelectedIndex;
      btn.className = "customization-wizard-ai-choice" + (isSelected ? " is-selected" : "");
      btn.setAttribute("aria-pressed", String(isSelected));
      const img = document.createElement("img");
      img.src = src.trim();
      img.alt = `AI cake preview option ${idx + 1}`;
      const labelSpan = document.createElement("span");
      labelSpan.className = "customization-wizard-ai-choice-label";
      labelSpan.textContent = isSelected ? `Option ${idx + 1} · Selected` : `Choose Option ${idx + 1}`;
      btn.append(img, labelSpan);
      btn.addEventListener("click", () => {
        aiSelectedIndex = idx;
        window.__angelizGeneratedCakePreview = getSelectedAiPreviewUrl();
        renderAiPreviewChoices(gridEl, noteEl, useRefWrap);
      });
      gridEl.append(btn);
    });
    gridEl.hidden = false;
    if (useRefWrap) useRefWrap.hidden = false;
    if (noteEl) {
      noteEl.textContent = aiPreviewImages.length > 1
        ? "Choose your preferred AI preview option above."
        : "AI preview ready.";
    }
  }

  async function fetchSingleAiPreview(variationIndex = 1, csrfToken = "") {
    const addOnsCombined = [
      ...state.addOns,
      ...(state.addOnsCustom.trim() ? [state.addOnsCustom.trim()] : [])
    ];
    const tierDetails = state.structure === "Tier"
      ? getTierDimensionsPayload().map(tier => ({
          tier: Number(tier.tier),
          size: String(tier.label || "").trim() || [
            Number(tier.length) > 0 ? `L ${Number(tier.length)}"` : "",
            Number(tier.width) > 0 ? `W ${Number(tier.width)}"` : "",
            Number(tier.height) > 0 ? `H ${Number(tier.height)}"` : ""
          ].filter(Boolean).join(" × ")
        }))
      : [];
    const body = {
      occasion: state.occasionCustom.trim() || state.occasion || "",
      theme: state.themeCustom.trim() || state.theme || "",
      structure: state.structure || "",
      shape: getActiveShapeValue() || "",
      size: getSizeSummaryText() || "",
      tierDetails,
      flavor: getFlavorSummaryText() || "",
      frosting: getFrostingSummaryText() || "",
      outerFinish: state.outerFinishCustom.trim() || state.outerFinish || "",
      addOns: addOnsCombined,
      dedication: state.details?.dedication || "",
      notes: [state.optionalShapeDims?.note, state.details?.notes].filter(Boolean).join(". "),
      variationIndex
    };
    const res = await fetch("/api/v1/public/custom-cake-preview", {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        "X-CSRF-Token": csrfToken || ""
      },
      body: JSON.stringify(body)
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok || !payload.imageDataUrl) {
      throw new Error(payload.error || "Could not generate AI preview.");
    }
    return String(payload.imageDataUrl);
  }

  async function loadAiCakePreviews(gridEl, loaderEl, noteEl, useRefWrap) {
    aiPreviewImages = [];
    aiSelectedIndex = 0;
    window.__angelizGeneratedCakePreview = "";
    if (loaderEl) {
      loaderEl.textContent = "Generating 2 AI preview options…";
      loaderEl.hidden = false;
    }
    if (gridEl) {
      gridEl.replaceChildren();
      gridEl.hidden = true;
    }
    if (useRefWrap) useRefWrap.hidden = true;
    if (noteEl) noteEl.textContent = "";

    const reqSig = aiPreviewSignature;
    try {
      const csrfRes = await fetch("/api/v1/auth/csrf", { credentials: "include" });
      const csrfData = await csrfRes.json().catch(() => ({}));
      const csrfToken = csrfData.csrfToken || "";

      const results = await Promise.allSettled([
        fetchSingleAiPreview(1, csrfToken),
        fetchSingleAiPreview(2, csrfToken)
      ]);
      if (aiPreviewSignature !== reqSig) return;

      const generated = results
        .filter(r => r.status === "fulfilled" && typeof r.value === "string" && r.value.startsWith("data:image/"))
        .map(r => r.value);

      if (loaderEl) loaderEl.hidden = true;
      if (generated.length) {
        aiPreviewImages = generated;
        aiSelectedIndex = 0;
        renderAiPreviewChoices(gridEl, noteEl, useRefWrap);
      } else {
        const firstErr = results.find(r => r.status === "rejected")?.reason?.message;
        if (noteEl) {
          noteEl.textContent = firstErr || "AI cake preview is temporarily unavailable. You can still submit your custom cake order.";
        }
      }
    } catch (err) {
      if (aiPreviewSignature !== reqSig) return;
      if (loaderEl) loaderEl.hidden = true;
      if (noteEl) {
        noteEl.textContent = err?.message || "AI cake preview is temporarily unavailable. You can still submit your custom cake order.";
      }
    }
  }

  function buildPayloadSelections() {
    const addOnsCombined = [
      ...state.addOns,
      ...(state.addOnsCustom.trim() ? [state.addOnsCustom.trim()] : [])
    ];
    return [
      { key: "occasion", label: "Occasion", value: state.occasionCustom.trim() || state.occasion },
      { key: "theme", label: "Theme & Color", value: state.themeCustom.trim() || state.theme },
      { key: "structure", label: "Cake Structure", value: state.structure },
      { key: "shape", label: "Cake Shape", value: getActiveShapeLabel() },
      { key: "size", label: "Size", value: getSizeSummaryText(), sizes: getTierDimensionsPayload() },
      { key: "flavor", label: "Flavor", value: getFlavorSummaryText() },
      { key: "frosting", label: "Base Frosting", value: getFrostingSummaryText() },
      { key: "outer_finish", label: "Outer Finish", value: state.outerFinishCustom.trim() || state.outerFinish },
      { key: "add_ons", label: "Add-ons", value: addOnsCombined.join(", ") || "None", values: addOnsCombined }
    ];
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("Could not read reference image."));
      reader.readAsDataURL(file);
    });
  }

  async function optimizeDataUrlToImageObj(dataUrl, fileName) {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    const rawFile = new File([blob], fileName, { type: blob.type || "image/png" });
    const opt = window.angelizImageOptimizer;
    const finalFile = opt
      ? await opt.optimizeToFile(rawFile, { maxDimension: 1200, maxBytes: 480 * 1024, quality: 0.8 })
      : rawFile;
    const finalUrl = await fileToDataUrl(finalFile);
    return { name: finalFile.name, type: finalFile.type, dataUrl: finalUrl };
  }

  function renderSummary() {
    stage.hidden = true;
    summary.hidden = false;
    renderStepper();

    const pricing = computePricing();
    const selections = buildPayloadSelections().map(selection =>
      selection.key === "shape"
        ? { ...selection, value: getActiveShapeValue() }
        : selection
    );
    const d = state.details;
    const basePriceDisplay = (!pricing.customPriced && pricing.basePrice > 0)
      ? formatMoney(pricing.basePrice)
      : "----";
    const shippingDisplay = d.fulfillment === "delivery"
      ? (pricing.shippingFee > 0 ? formatMoney(pricing.shippingFee) : "----")
      : "Pickup (Free)";

    summary.innerHTML = `
      <div class="customization-wizard-summary-card">
        <p class="customization-wizard-step-eyebrow">Review Your Custom Cake</p>
        <h2 class="customization-wizard-step-title">Order Summary</h2>

        <div class="customization-wizard-cake-preview">
          <div class="customization-wizard-cake-preview-loader" id="cwPreviewLoader">Generating 2 AI preview options…</div>
          <div class="customization-wizard-ai-choices" id="cwPreviewChoices" hidden></div>
          <p class="customization-wizard-cake-preview-note" id="cwPreviewNote" aria-live="polite"></p>
          <p class="customization-wizard-ai-disclaimer">AI-generated preview for visual reference only and may make mistakes.</p>
          <div id="cwUsePreviewWrap" style="display:flex;align-items:center;justify-content:center;gap:14px;flex-wrap:wrap;margin-top:8px;" hidden>
            <label class="customization-wizard-cake-preview-reference" style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;font-size:0.85rem;font-weight:700;">
              <input type="checkbox" id="cwUsePreviewRef"${aiUseAsReference ? " checked" : ""}>
              Use selected AI preview as reference
            </label>
          </div>
        </div>

        <dl class="customization-wizard-summary-list">
          ${selections.map(s => `<div><dt>${esc(s.label)}</dt><dd>${esc(s.value || "—")}</dd></div>`).join("")}
          ${state.optionalShapeDims.note ? `<div><dt>Shape Note</dt><dd>${esc(state.optionalShapeDims.note)}</dd></div>` : ""}
          ${d.dedication ? `<div><dt>Dedication</dt><dd>${esc(d.dedication)}</dd></div>` : ""}
          <div><dt>Customer</dt><dd>${esc(d.customerName)} · ${esc(d.customerEmail)} · ${esc(d.contactNumber)}</dd></div>
          <div><dt>Schedule</dt><dd>${esc(d.dateNeeded)} at ${esc(d.timeNeeded)} (${d.fulfillment === "pickup" ? "Branch Pickup" : "Delivery"})</dd></div>
          ${d.fulfillment === "delivery" ? `<div><dt>Delivery Address</dt><dd>${esc(d.deliveryAddress)}</dd></div>` : ""}
          <div><dt>Base Price</dt><dd><strong>${esc(basePriceDisplay)}</strong></dd></div>
          ${pricing.promo && pricing.discountAmount > 0 ? `<div><dt>Discount (${esc(pricing.promo.name || pricing.promo.label || "Promotion")})</dt><dd><strong style="color:#0d7a6c;">−${esc(formatMoney(pricing.discountAmount))}</strong> <span style="color:#7a5c66;font-size:0.8em;">(Subtotal: ${esc(formatMoney(Math.max(0, pricing.basePrice - pricing.discountAmount)))})</span></dd></div>` : ""}
          <div><dt>Delivery Fee<small class="cw-line-sub">Excluded from 50% downpayment</small></dt><dd><strong>${esc(shippingDisplay)}</strong></dd></div>
          <div><dt>Estimated Total</dt><dd><strong>${!pricing.customPriced && pricing.total > 0 ? esc(formatMoney(pricing.total)) : "To be confirmed"}</strong></dd></div>
          ${(() => {
            const estBase = !pricing.customPriced ? Math.max(0, Math.round((pricing.basePrice - pricing.discountAmount) * 100) / 100) : 0;
            const depNow = estBase > 0 ? Math.round(estBase * 50) / 100 : 0;
            const remAfter = estBase > 0 ? Math.max(0, Math.round((estBase - depNow + (pricing.shippingFee || 0)) * 100) / 100) : 0;
            if (depNow > 0) {
              return `
                <div><dt style="color:#9a4560;font-weight:800;">50% Downpayment Due Now<small class="cw-line-sub">Excludes delivery fee</small></dt><dd><strong style="color:#9a4560;">${esc(formatMoney(depNow))}</strong></dd></div>
                <div><dt>Estimated Remaining Balance<small class="cw-line-sub">Incl. delivery fee, due after confirmation</small></dt><dd><strong>${esc(formatMoney(remAfter))}</strong>${d.fulfillment === "delivery" && !(pricing.shippingFee > 0) ? " + delivery fee" : ""}</dd></div>
              `;
            }
            return `<div><dt>Downpayment Due Now</dt><dd><strong>₱0.00</strong> <span style="color:#7a5c66;font-size:0.82em;">(No fixed estimation yet)</span></dd></div>`;
          })()}
          ${d.isForSomeoneElse ? `<div><dt>Recipient</dt><dd>${esc([d.recipientName, d.recipientContact, d.recipientAddress].filter(Boolean).join(" · "))}</dd></div>` : ""}
          ${d.notes ? `<div><dt>Special Notes</dt><dd>${esc(d.notes)}</dd></div>` : ""}
        </dl>

        ${(() => {
          const estBase = !pricing.customPriced ? Math.max(0, Math.round((pricing.basePrice - pricing.discountAmount) * 100) / 100) : 0;
          const depNow = estBase > 0 ? Math.round(estBase * 50) / 100 : 0;
          if (depNow >= 20) {
            return `
              <div style="margin:14px 0 6px;padding:12px 14px;border-radius:12px;background:#fff8fa;border:1px solid #f0c9d4;">
                <label for="cwDownpaymentMethod" style="display:block;font-size:0.84rem;font-weight:700;color:#5a4048;margin-bottom:6px;">Online Payment Method for 50% Downpayment (${esc(formatMoney(depNow))}) *</label>
                <select id="cwDownpaymentMethod" style="width:100%;max-width:380px;height:42px;padding:0 12px;border:1px solid #e4c5d0;border-radius:10px;background:#fff;color:#3a2830;font:inherit;font-size:0.9rem;">
                  <option value="GCash">GCash</option>
                  <option value="Maya">Maya</option>
                  <option value="QRPh">QRPh</option>
                  <option value="Tonik">Tonik</option>
                  <option value="BPI">BPI</option>
                  <option value="GoTyme">GoTyme</option>
                  <option value="MariBank">MariBank</option>
                  <option value="Credit or debit card">Credit or debit card</option>
                </select>
              </div>
            `;
          }
          return "";
        })()}

        <p style="margin:12px 0 4px;font-size:0.84rem;color:#7a4e5e;font-weight:600;">Disclaimer: Custom cake prices are estimates and not fixed. Final pricing may vary based on design complexity, add-ons, and delivery fee, subject to confirmation. Priced estimates require an online 50% downpayment (excluding delivery fee); orders without a price estimation require no upfront downpayment.</p>
        <p class="customization-wizard-detail-status" id="cwSummaryStatus" role="alert"></p>

        <div class="customization-wizard-actions" style="margin-top:16px;">
          <button type="button" class="customization-wizard-prev" id="cwEditBtn">Back / Edit</button>
          <button type="button" class="customization-wizard-prev" id="cwRestartBtn">Start over</button>
          <button type="button" class="customization-wizard-next customization-next" id="cwBookBtn">${(() => {
            const estBase = !pricing.customPriced ? Math.max(0, Math.round((pricing.basePrice - pricing.discountAmount) * 100) / 100) : 0;
            const depNow = estBase > 0 ? Math.round(estBase * 50) / 100 : 0;
            return depNow >= 20 ? `Book &amp; Pay 50% Downpayment (${esc(formatMoney(depNow))})` : "Book Order";
          })()}</button>
        </div>
      </div>
    `;

    const choicesEl = summary.querySelector("#cwPreviewChoices");
    const loaderEl = summary.querySelector("#cwPreviewLoader");
    const noteEl = summary.querySelector("#cwPreviewNote");
    const useRefWrap = summary.querySelector("#cwUsePreviewWrap");
    const useRefCb = summary.querySelector("#cwUsePreviewRef");
    const statusEl = summary.querySelector("#cwSummaryStatus");
    const editBtn = summary.querySelector("#cwEditBtn");
    const restartBtn = summary.querySelector("#cwRestartBtn");
    const bookBtn = summary.querySelector("#cwBookBtn");

    const currentSig = buildAiPreviewSignature();
    if (aiPreviewImages.length && aiPreviewSignature === currentSig) {
      loaderEl.hidden = true;
      renderAiPreviewChoices(choicesEl, noteEl, useRefWrap);
    } else {
      aiPreviewImages = [];
      aiSelectedIndex = 0;
      aiPreviewSignature = currentSig;
      loadAiCakePreviews(choicesEl, loaderEl, noteEl, useRefWrap);
    }

    useRefCb.addEventListener("change", () => {
      aiUseAsReference = useRefCb.checked;
    });

    editBtn.addEventListener("click", () => {
      inSummary = false;
      currentStep = 8;
      renderCurrentStep();
    });

    restartBtn.addEventListener("click", () => {
      resetAllState();
      renderCurrentStep();
    });

    let isBooking = false;
    bookBtn.addEventListener("click", async () => {
      if (isBooking) return;
      isBooking = true;
      bookBtn.disabled = true;
      bookBtn.textContent = "Submitting…";
      statusEl.textContent = "";

      try {
        const refImagesPayload = [];
        const selectedAiUrl = getSelectedAiPreviewUrl();
        if (aiUseAsReference && selectedAiUrl) {
          const optPreview = await optimizeDataUrlToImageObj(selectedAiUrl, "ai-cake-preview.webp");
          refImagesPayload.push(optPreview);
        }
        if (isOptionalShape() && state.optionalShapeRef?.file && refImagesPayload.length < 3) {
          const url = await fileToDataUrl(state.optionalShapeRef.file);
          refImagesPayload.push({
            name: state.optionalShapeRef.file.name || "shape-reference.webp",
            type: state.optionalShapeRef.file.type || "image/webp",
            dataUrl: url
          });
        }
        if (!isOptionalShape()) {
          for (const item of state.referenceImages) {
            if (refImagesPayload.length >= 3) break;
            const url = await fileToDataUrl(item.file);
            refImagesPayload.push({
              name: item.file.name || "reference.webp",
              type: item.file.type || "image/webp",
              dataUrl: url
            });
          }
        }

        const stepNotes = {};
        if (state.optionalShapeDims.note.trim()) stepNotes["Custom Shape Note"] = state.optionalShapeDims.note.trim();
        if (state.flavorCustom.trim()) stepNotes["Custom Flavor"] = state.flavorCustom.trim();
        if (state.frostingCustom.trim()) stepNotes["Custom Frosting"] = state.frostingCustom.trim();
        if (state.outerFinishCustom.trim()) stepNotes["Custom Outer Finish"] = state.outerFinishCustom.trim();
        if (state.addOnsCustom.trim()) stepNotes["Custom Add-ons"] = state.addOnsCustom.trim();

        const estCakeBase = !pricing.customPriced ? Math.max(0, Math.round((pricing.basePrice - pricing.discountAmount) * 100) / 100) : 0;
        const depositDueNow = estCakeBase > 0 ? Math.round(estCakeBase * 50) / 100 : 0;
        const chosenCwMethod = depositDueNow >= 20
          ? String(summary.querySelector("#cwDownpaymentMethod")?.value || "GCash")
          : "";
        const payload = {
          type: "custom-cake",
          structureType: state.structure,
          cakeShape: getActiveShapeValue(),
          tierCount: getActiveTierCount(),
          sizeSummary: getSizeSummaryText(),
          selections,
          stepNotes,
          customerName: d.customerName.trim(),
          customerEmail: d.customerEmail.trim(),
          contactNumber: d.contactNumber.trim(),
          dedication: d.dedication.trim(),
          dateNeeded: d.dateNeeded,
          timeNeeded: d.timeNeeded,
          fulfillment: d.fulfillment,
          deliveryAddress: d.fulfillment === "delivery" ? d.deliveryAddress.trim() : "",
          shippingFee: pricing.shippingFee,
          recipientName: d.isForSomeoneElse ? d.recipientName.trim() : "",
          recipientContact: d.isForSomeoneElse ? d.recipientContact.trim() : "",
          recipientAddress: d.isForSomeoneElse ? d.recipientAddress.trim() : "",
          giftMessage: d.isForSomeoneElse ? d.giftMessage.trim() : "",
          notes: d.notes.trim(),
          paymentMethod: chosenCwMethod,
          referenceImages: refImagesPayload
        };

        const placement = onPlaceOrder
          ? await onPlaceOrder(payload)
          : await window.storefrontApi.post("/api/storefront/orders", payload);

        clearObjectUrls();
        window.__angelizGeneratedCakePreview = null;
        let paymentWarning = "";
        if (depositDueNow >= 20 && placement?.id && window.storefrontApi?.startDownpaymentCheckout) {
          try {
            statusEl.textContent = `Custom cake request saved! Redirecting to secure online payment for your 50% downpayment (${formatMoney(depositDueNow)})…`;
            const payRes = await window.storefrontApi.startDownpaymentCheckout({
              entityType: "order",
              entityId: placement.id,
              paymentMethod: chosenCwMethod
            });
            if (payRes?.checkoutUrl) return;
          } catch (payErr) {
            console.error("Could not start 50% downpayment checkout.", payErr);
            paymentWarning = payErr?.message || "Online payment is temporarily unavailable. You can complete your 50% downpayment from Profile -> Active Orders.";
            statusEl.textContent = `Request saved. ${paymentWarning}`;
          }
        }
        renderReceipt(placement, pricing, paymentWarning);
      } catch (err) {
        statusEl.textContent = err?.message || "Could not submit your custom cake request. Please try again.";
      } finally {
        isBooking = false;
        bookBtn.disabled = false;
        bookBtn.textContent = depositDueNow >= 20
          ? `Book & Pay 50% Downpayment (${formatMoney(depositDueNow)})`
          : "Book Order";
      }
    });
  }

  function renderReceipt(placement, pricing, paymentWarning = "") {
    const orderNumber = placement?.orderNumber || placement?.item?.requestNumber || "Submitted";
    const d = state.details;
    const isPickup = d.fulfillment === "pickup";
    const branch = getPrimaryBranch();
    const fulfillmentText = isPickup
      ? `Branch Pickup — ${branch.name} (${branch.address})`
      : `Delivery — ${d.deliveryAddress || "Address provided"}`;
    const scheduleText = [d.dateNeeded, d.timeNeeded].filter(Boolean).join(" at ") || "As requested";
    const estimateText = placement?.orderTotal
      ? `${placement.orderTotal} (subject to confirmation)`
      : (pricing && pricing.total > 0
        ? `${formatMoney(pricing.total)} (subject to confirmation)`
        : "To be quoted");
    const paymentWarningHtml = paymentWarning
      ? `<div role="alert" style="margin:12px 0 0;padding:12px 14px;border-radius:12px;background:#fef3c7;border:1px solid #f59e0b;color:#92400e;font-size:13px;font-weight:600;line-height:1.5;">Your request has been saved, but online payment could not be completed right now: ${esc(paymentWarning)} You may retry your 50% downpayment anytime under <strong>Profile → Active Orders</strong>.</div>`
      : "";

    summary.innerHTML = `
      <div class="customization-wizard-summary-card">
        <p class="customization-wizard-step-eyebrow">Request Received</p>
        <h2 class="customization-wizard-step-title">Custom Cake Request Submitted</h2>
        <p class="customization-wizard-step-subtitle">Your custom cake request has been received and is now queued for review by the Angeliz Cakes team. An email notification will be sent once your design and final price are confirmed.</p>
        ${paymentWarningHtml}
        <dl class="customization-wizard-summary-dl" style="margin-top:16px;">
          <div><dt>Reference Number</dt><dd><strong>${esc(orderNumber)}</strong></dd></div>
          <div><dt>Order Status</dt><dd>Pending Review &amp; Price Confirmation</dd></div>
          <div><dt>Requested Schedule</dt><dd>${esc(scheduleText)}</dd></div>
          <div><dt>Fulfillment</dt><dd>${esc(fulfillmentText)}</dd></div>
          <div><dt>Tax</dt><dd>₱0.00</dd></div>
          <div><dt>Estimated Amount</dt><dd>${esc(estimateText)}</dd></div>
          <div><dt>Next Steps</dt><dd>Once confirmed, visit your <strong>Profile</strong> to review the finalized price and proceed with payment.</dd></div>
        </dl>
        <div class="customization-wizard-actions" style="margin-top:18px;">
          <button type="button" class="customization-wizard-prev" id="cwNewCakeBtn">Customize Another Cake</button>
          <a class="customization-wizard-next customization-next" href="#profile" style="text-decoration:none;">View Order in Profile</a>
        </div>
      </div>
    `;
    summary.querySelector("#cwNewCakeBtn")?.addEventListener("click", () => {
      resetAllState();
      renderCurrentStep();
    });
  }

  const handleViewChange = event => {
    if (event.detail?.view && event.detail.view !== "customization-wizard") {
      clearObjectUrls();
      window.__angelizGeneratedCakePreview = null;
      document.removeEventListener("storefront:view-changed", handleViewChange);
      document.removeEventListener("storefront:catalog-updated", handleCatalogUpdate);
    }
  };
  const handleCatalogUpdate = () => {
    const selectionsChanged = refreshPredefinedSelections();
    const optionsChanged = step4OptionsSignature !== getStep4OptionsSignature();

    if (!inSummary && currentStep === 3 && optionsChanged) {
      renderCurrentStep();
    } else if (inSummary && selectionsChanged) {
      const bookBtn = summary.querySelector("#cwBookBtn");
      if (!bookBtn || bookBtn.disabled) return;
      const paymentMethod = summary.querySelector("#cwDownpaymentMethod")?.value;
      renderSummary();
      const paymentMethodSelect = summary.querySelector("#cwDownpaymentMethod");
      if (paymentMethodSelect && paymentMethod) paymentMethodSelect.value = paymentMethod;
    }
  };
  document.addEventListener("storefront:view-changed", handleViewChange);
  document.addEventListener("storefront:catalog-updated", handleCatalogUpdate);

  hydrateCustomerAutofill();
  renderCurrentStep();
};
