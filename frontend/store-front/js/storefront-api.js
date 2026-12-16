"use strict";

(function () {
  const API_BASE = "/api/v1";
  let catalogPromise = null;
  let csrfTokenCache = "";
  let authUserCache = undefined;

  function formatPhp(amount) {
    const num = Number(amount);
    const sym = window.angelizCurrencySymbol || "₱";
    if (!Number.isFinite(num)) return `${sym}0.00`;
    return `${sym}${num.toLocaleString("en-PH", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}`;
  }

  const DEFAULT_MAIN_BRANCH_INFO = Object.freeze({
    name: "Angeliz Cakes Main Branch",
    address: "Brgy.18 Cabangan West Casa Erin Building Ground Flr. Brgy, 570 Rizal St, Old Albay District, Legazpi City, 4500 Albay",
    phone: "0917-187-8820",
    email: "maeguiriba@gmail.com",
    hours: "8am-8pm (Mon-Sat) 8am-6pm (Sun)"
  });

  function getMainBranchInfo() {
    const s = window.angelizSystemSettings || {};
    return {
      name: String(s.mainBranchName || "").trim() || DEFAULT_MAIN_BRANCH_INFO.name,
      address: String(s.pickupAddress || "").trim() || DEFAULT_MAIN_BRANCH_INFO.address,
      phone: String(s.contactPhone || "").trim() || DEFAULT_MAIN_BRANCH_INFO.phone,
      email: String(s.contactEmail || "").trim() || DEFAULT_MAIN_BRANCH_INFO.email,
      hours: String(s.operatingHours || "").trim() || DEFAULT_MAIN_BRANCH_INFO.hours
    };
  }
  window.angelizGetMainBranchInfo = getMainBranchInfo;

  async function syncStorefrontSystemSettings(force = false) {
    try {
      const url = force ? `${API_BASE}/system-settings?_=${Date.now()}` : `${API_BASE}/system-settings`;
      const res = await fetch(url, { credentials: "include", cache: force ? "no-store" : "default" });
      if (!res.ok) return;
      const data = await res.json();
      if (!data.settings) return;
      window.angelizSystemSettings = data.settings;
      const m = String(data.settings.currency || "PHP (₱)").match(/\(([^)]+)\)/);
      window.angelizCurrencySymbol = m ? m[1] : "₱";
    } catch (_err) {}
  }
  const systemSettingsReady = syncStorefrontSystemSettings(false);

  function safeImage(url, fallback) {
    const raw = String(url || "").trim();
    if (!raw) return fallback;
    if (/^https?:\/\//i.test(raw) || raw.startsWith("data:image/")) return raw;
    if (/^\/(product-images|portfolio-images)\//i.test(raw)) return `${API_BASE}${raw}`;
    if (raw.startsWith("/")) return raw;
    return raw.replace(/^\.\.\/assets\//, "");
  }

  let customerProfileAutofillPromise = null;
  window.angelizLoadCustomerAutofill = async function angelizLoadCustomerAutofill(force = false) {
    const savedLocal = (() => {
      try {
        const parsed = JSON.parse(localStorage.getItem("angeliz_customer_profile") || "{}");
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
      } catch (_e) {
        return {};
      }
    })();
    const buildResult = (src) => {
      const addressParts = [src?.address, src?.city, src?.postalCode]
        .map(v => String(v || "").trim())
        .filter(Boolean);
      const joinedAddress = addressParts.length
        ? addressParts.join(", ")
        : String(savedLocal.address || "").trim();
      return {
        fullName: String(src?.name || src?.fullName || savedLocal.fullName || "").trim(),
        email: String(src?.email || savedLocal.email || "").trim(),
        phone: String(src?.phone || savedLocal.phone || "").trim(),
        address: joinedAddress
      };
    };

    const cachedAuth = window.angelizAuthenticatedCustomer;
    if (!force && cachedAuth && cachedAuth.__profileLoaded) {
      return buildResult(cachedAuth);
    }
    if (window.angelizAuthenticatedCustomer === null && !force) {
      return buildResult(null);
    }
    if (!customerProfileAutofillPromise || force) {
      customerProfileAutofillPromise = fetch(`${API_BASE}/customer/profile`, { credentials: "include" })
        .then(res => (res.ok ? res.json() : null))
        .then(data => {
          const prof = data?.customer || data?.profile || data?.user || data;
          if (prof && typeof prof === "object" && prof.email) {
            window.angelizAuthenticatedCustomer = {
              ...(window.angelizAuthenticatedCustomer || {}),
              ...prof,
              __profileLoaded: true
            };
            return buildResult(window.angelizAuthenticatedCustomer);
          }
          return buildResult(window.angelizAuthenticatedCustomer || {});
        })
        .catch(() => buildResult(window.angelizAuthenticatedCustomer || {}));
    }
    return customerProfileAutofillPromise;
  };
  document.addEventListener("storefront:auth-changed", () => {
    customerProfileAutofillPromise = null;
  });

  const inFlightGetRequests = new Map();
  const getResponseCache = new Map();

  function getCacheTtlForUrl(url) {
    const u = String(url || "");
    if (u.includes("/auth/")) return 0;
    if (u.includes("/catalog") || u.includes("/system-settings") || u.includes("/public/feedback")) return 15000;
    return 1800;
  }

  async function requestJson(url, options = {}) {
    const method = String(options.method || "GET").toUpperCase();
    const ttl = getCacheTtlForUrl(url);
    const canCoalesce = method === "GET" && !options.body;
    const canCache = canCoalesce && ttl > 0 && !options.noCache;
    if (canCache) {
      const cached = getResponseCache.get(url);
      if (cached && (Date.now() - cached.ts) < ttl) {
        return cached.data;
      }
    }
    if (canCoalesce && inFlightGetRequests.has(url)) {
      return inFlightGetRequests.get(url);
    }
    const run = (async () => {
      const res = await fetch(url, {
        credentials: "include",
        ...options
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = data.error || data.message || `Request failed (${res.status})`;
        if (res.status === 401 || (res.status === 403 && !/csrf/i.test(String(msg)))) {
          authUserCache = null;
          window.angelizAuthenticatedCustomer = null;
          csrfTokenCache = "";
          getResponseCache.clear();
        }
        const err = new Error(msg);
        err.status = res.status;
        err.payload = data;
        throw err;
      }
      if (canCache) {
        if (getResponseCache.size > 100) getResponseCache.clear();
        getResponseCache.set(url, { ts: Date.now(), data });
      }
      return data;
    })();
    if (!canCoalesce) return run;
    inFlightGetRequests.set(url, run);
    try {
      return await run;
    } finally {
      if (inFlightGetRequests.get(url) === run) {
        inFlightGetRequests.delete(url);
      }
    }
  }

  async function getCsrfToken(forceRefresh = false) {
    if (csrfTokenCache && !forceRefresh) return csrfTokenCache;
    const data = await requestJson(`${API_BASE}/auth/csrf`);
    csrfTokenCache = data.csrfToken || "";
    return csrfTokenCache;
  }

  async function mutateJson(method, url, body) {
    getResponseCache.clear();
    const token = await getCsrfToken();
    try {
      return await requestJson(url, {
        method,
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": token
        },
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
    } catch (err) {
      if (err.status === 403 && /csrf/i.test(String(err.message || ""))) {
        const freshToken = await getCsrfToken(true);
        return await requestJson(url, {
          method,
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": freshToken
          },
          body: body !== undefined ? JSON.stringify(body) : undefined
        });
      }
      throw err;
    } finally {
      getResponseCache.clear();
    }
  }

  async function getAuthCustomer(force = false) {
    if (authUserCache !== undefined && !force) return authUserCache;
    try {
      const data = await requestJson(`${API_BASE}/auth/me`);
      authUserCache = data.user?.role === "customer" ? data.user : null;
    } catch (_err) {
      authUserCache = null;
    }
    window.angelizAuthenticatedCustomer = authUserCache;
    return authUserCache;
  }

  async function loadCatalog(force = false, versionToken = "") {
    if (catalogPromise && !force) return catalogPromise;
    catalogPromise = (async () => {
      await systemSettingsReady;
      const suffix = versionToken
        ? `?v=${encodeURIComponent(String(versionToken))}`
        : (force ? `?fresh=${Date.now()}` : "");
      return requestJson(`${API_BASE}/catalog${suffix}`, force ? { noCache: true } : {});
    })().catch(err => {
      catalogPromise = null;
      throw err;
    });
    return catalogPromise;
  }

  function extractPromoTargets(promo) {
    const desc = String(promo?.description || "").trim();
    if (desc) {
      return desc.split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
    }
    if (Array.isArray(promo?.applicableProducts) && promo.applicableProducts.length) {
      return promo.applicableProducts.map(t => String(t || "").trim().toLowerCase()).filter(Boolean);
    }
    return [];
  }

  function findBestPromotion(promotions, targetCategory, baseAmount = 100) {
    const promos = Array.isArray(promotions) ? promotions : [];
    const candidates = (Array.isArray(targetCategory) ? targetCategory : [targetCategory])
      .map(t => String(t || "").trim().toLowerCase())
      .filter(Boolean);
    let best = null;
    let bestDiscount = 0;
    let bestLabel = "";
    promos.forEach(promo => {
      if (!promo || promo.isActive === false) return;
      const targets = extractPromoTargets(promo);
      const matches = !targets.length
        || targets.includes("all offerings")
        || candidates.some(c => targets.includes(c));
      if (!matches) return;
      const val = Number(promo.discountValue || 0);
      if (!(val > 0)) return;
      const dType = String(promo.discountType || "percentage").trim().toLowerCase();
      const isFixed = ["fixed", "fixed_amount", "amount", "flat"].includes(dType);
      const disc = isFixed
        ? Math.min(Number(baseAmount || 0), val)
        : Math.round((Number(baseAmount || 0) * Math.min(100, val) / 100) * 100) / 100;
      if (disc > bestDiscount) {
        bestDiscount = disc;
        best = promo;
        bestLabel = isFixed
          ? `-${formatPhp(val)} ${promo.name || "Promo"}`
          : `-${Math.min(100, val)}% ${promo.name || "Promo"}`;
      }
    });
    return best && bestDiscount > 0 ? { promo: best, discountAmount: bestDiscount, label: bestLabel } : null;
  }

  function mapBranches(catalog) {
    const branches = Array.isArray(catalog.branches) ? catalog.branches : [];
      const formatOperatingHours = raw => {
        if (!raw) return "";
        if (typeof raw === "string") return raw.trim();
        if (typeof raw === "object") {
          return Object.entries(raw)
            .map(([day, val]) => `${day}: ${typeof val === "string" ? val : JSON.stringify(val)}`)
            .join(" · ");
        }
        return String(raw);
      };
      const mainNameLc = String(window.angelizSystemSettings?.mainBranchName || "Angeliz Cakes Main Branch").trim().toLowerCase();
      const mapped = branches.map(branch => ({
        id: branch.id,
        name: branch.name || "Branch",
        address: branch.location || branch.address || "",
        phone: branch.phone || "",
        email: branch.email || "",
        hours: formatOperatingHours(branch.operatingHours || branch.settings?.operatingHours),
        description: branch.description || branch.location || "",
        image: safeImage(branch.imageUrl, "location.jpg"),
        mapUrl: /^https?:\/\//i.test(String(branch.mapUrl || ""))
          ? branch.mapUrl.trim()
          : ""
      }));
      const isMain = b => {
        const n = String(b.name || "").trim().toLowerCase();
        return (mainNameLc && (n === mainNameLc || n.includes(mainNameLc) || mainNameLc.includes(n))) || n.includes("main branch");
      };
      return mapped.sort((a, b) => Number(isMain(b)) - Number(isMain(a)));
  }

  function mapProducts(catalog) {
    const products = Array.isArray(catalog.products) ? catalog.products : [];
    const categoriesById = new Map((catalog.categories || []).map(c => [c.id, c.name]));
    const promotions = Array.isArray(catalog.promotions) ? catalog.promotions : [];
    return products.map(p => {
      const categoryName = p.subCategory || p.classification?.category || p.category?.name || categoriesById.get(p.categoryId) || "Birthday";
      const baseNumericPrice = Number(p.price ?? p.basePrice ?? 0);
      const bestPromo = findBestPromotion(promotions, [categoryName, p.category?.name || p.category || ""], baseNumericPrice);
      const numericPrice = bestPromo
        ? Math.max(0, Math.round((baseNumericPrice - bestPromo.discountAmount) * 100) / 100)
        : baseNumericPrice;
      const firstImageUrl = Array.isArray(p.imageUrls) && p.imageUrls.length
        ? p.imageUrls[0]
        : Array.isArray(p.productImages) && p.productImages.length
          ? p.productImages[0].imageUrl || `/api/v1/product-images/${p.productImages[0].id}/image`
          : p.imageUrl || "brand-logo.jpg";
      const allImageUrls = Array.isArray(p.imageUrls) && p.imageUrls.length
        ? p.imageUrls.map(u => safeImage(u, "brand-logo.jpg"))
        : [safeImage(firstImageUrl, "brand-logo.jpg")];
      const ingredientsStr = Array.isArray(p.ingredients)
        ? p.ingredients.map(i => (typeof i === "string" ? i : i?.name || "")).filter(Boolean).join(", ")
        : typeof p.ingredients === "string" && p.ingredients.trim()
          ? p.ingredients.trim()
          : "Flour, fresh dairy, eggs, sugar, and premium flavoring.";
      const rawAllergens = String(p.allergens || "").trim();
      const allergensStr = rawAllergens
        ? (rawAllergens.toLowerCase() === ingredientsStr.toLowerCase() ? "" : rawAllergens)
        : "Contains wheat, dairy, and eggs. May contain traces of nuts.";
      const cls = p.classification && typeof p.classification === "object" && !Array.isArray(p.classification)
        ? p.classification
        : null;
      const clsLabels = [
        ["canvas", "Size"],
        ["layers", "Layers"],
        ["flavor", "Flavor"],
        ["frosting", "Frosting"],
        ["theme", "Theme & Color"],
        ["personalize", "Personalization"]
      ];
      const mappedClassification = cls
        ? clsLabels
            .filter(([k]) => cls[k] && String(cls[k]).trim())
            .map(([k, label]) => ({ label, value: String(cls[k]).trim() }))
        : [];
      const customizationDetails = Array.isArray(p.customization) && p.customization.length
        ? p.customization
        : mappedClassification.length
          ? mappedClassification
          : [
              { label: "Size", value: p.size || "Standard" },
              { label: "Flavor", value: p.flavor || "Signature House Flavor" }
            ];
      return {
        id: String(p.sku || p.id),
        dbId: p.id,
        sku: p.sku || String(p.id),
        name: p.name || "Signature Cake",
        category: categoryName,
        price: formatPhp(numericPrice),
        numericPrice,
        originalPrice: bestPromo ? formatPhp(baseNumericPrice) : "",
        promoLabel: bestPromo ? bestPromo.label : "",
        image: safeImage(firstImageUrl, "brand-logo.jpg"),
        images: allImageUrls,
        description: p.description || `${categoryName} handcrafted cake`,
        available: p.isActive !== false,
        soldCount: Number(p.soldCount || 0),
        details: {
          description: p.description || "Handcrafted to order with fresh ingredients.",
          classification: categoryName,
          ingredients: ingredientsStr,
          allergens: allergensStr,
          customization: customizationDetails,
          reviews: []
        }
      };
    });
  }

  function mapServices(catalog) {
    const pkgs = Array.isArray(catalog.cateringPackages) ? catalog.cateringPackages : [];
    const promotions = Array.isArray(catalog.promotions) ? catalog.promotions : [];
    const categoryTargetNames = {
      grazing: "Grazing Tables",
      pastry: "Pastry Buffets",
      party: "Party Packages",
      bundle: "Food Bundles"
    };
    return pkgs.map(pkg => {
      const catRaw = String(pkg.category || pkg.type || "bundle").toLowerCase();
      const isBookingOnly = ["grazing", "pastry"].includes(catRaw) || Boolean(pkg.bookingOnly);
      const priceOptions = Array.isArray(pkg.priceOptions) ? pkg.priceOptions : [];
      const firstOptPrice = priceOptions[0]?.value ?? priceOptions[0]?.price;
      const rawBasePrice = Number(pkg.price ?? pkg.basePrice ?? firstOptPrice ?? 0);
      const promoTargets = [categoryTargetNames[catRaw] || catRaw, catRaw, pkg.title || ""];
      const bestPromo = findBestPromotion(promotions, promoTargets, rawBasePrice || 100);
      const applyDiscount = amt => {
        const bp = findBestPromotion(promotions, promoTargets, amt);
        return bp ? Math.max(0, Math.round((amt - bp.discountAmount) * 100) / 100) : amt;
      };
      const basePrice = applyDiscount(rawBasePrice);
      const rawIncludes = Array.isArray(pkg.includes) && pkg.includes.length
        ? pkg.includes
        : Array.isArray(pkg.inclusions) && pkg.inclusions.length
          ? pkg.inclusions
          : [{ name: pkg.title || pkg.name || "Package inclusion", quantity: "1 set" }];
      const formatPaxLabel = raw => {
        const text = String(raw ?? "").trim();
        if (!text) return "";
        return /\bpax\b/i.test(text) ? text : `${text} pax`;
      };
      const rawPax = pkg.pax || priceOptions[0]?.label || "";
      const mapped = {
        id: String(pkg.id),
        dbId: pkg.id,
        title: pkg.title || pkg.name || "Event Package",
        category: catRaw,
        pax: formatPaxLabel(rawPax),
        defaultPriceOptionLabel: formatPaxLabel(priceOptions[0]?.label || pkg.pax || "") || "Standard",
        allowQuantityChanges: pkg.allowQuantityChanges !== false,
        description: pkg.description || "Curated bakeshop & event catering package.",
        image: safeImage(pkg.imageUrl, "brand-logo.jpg"),
        promoLabel: bestPromo ? bestPromo.label : "",
        inclusions: rawIncludes.map(inc => ({
          name: inc.name || String(inc),
          quantity: inc.quantity || inc.qty || "1"
        }))
      };
      if (Array.isArray(pkg.itemIds) && pkg.itemIds.length > 0) {
        mapped.itemIds = pkg.itemIds;
      }
      mapped.bookingOnly = true;
      mapped.price = basePrice > 0 ? formatPhp(basePrice) : undefined;
      mapped.originalPrice = bestPromo && rawBasePrice > 0 ? formatPhp(rawBasePrice) : "";
      mapped.numericPrice = basePrice;
      if (priceOptions.length) {
        mapped.paxOptions = priceOptions.map(opt => {
          const rawOpt = Number(opt.value ?? opt.price ?? rawBasePrice);
          const discOpt = applyDiscount(rawOpt);
          return {
            label: opt.label || `${opt.pax || 30} Pax`,
            price: formatPhp(discOpt),
            originalPrice: bestPromo ? formatPhp(rawOpt) : "",
            numericPrice: discOpt
          };
        });
      }
      return mapped;
    });
  }

  function mapReviews(catalog) {
    const reviews = Array.isArray(catalog.reviews) ? catalog.reviews : [];
    return reviews.map((rev, idx) => ({
      id: rev.id || `rev-${idx + 1}`,
      orderId: rev.orderId || null,
      productId: rev.productId || "",
      productIds: Array.isArray(rev.productIds) ? rev.productIds : (rev.productId ? [rev.productId] : []),
      productName: rev.productName || "",
      productImage: rev.productImage ? safeImage(rev.productImage, "brand-logo.jpg") : "",
      name: rev.name || rev.customerName || "Verified Customer",
      rating: Math.max(1, Math.min(5, Math.round(Number(rev.rating) || 5))),
      comment: rev.message || rev.comment || "",
      createdAt: rev.submittedAt || rev.createdAt || "",
      submittedAt: rev.submittedAt || rev.createdAt || ""
    }));
  }

  function mapGallery(catalog) {
    const imgs = Array.isArray(catalog.portfolioImages) ? catalog.portfolioImages : [];
    return imgs.map(img => ({
      id: img.id,
      name: img.title || img.caption || "Portfolio Image",
      title: img.title || img.caption || "Portfolio Image",
      category: img.category || "Portfolio",
      image: safeImage(img.imageUrl || `/api/v1/portfolio-images/${img.id}/image`, "brand-logo.jpg")
    }));
  }

  function mapOrder(order) {
    const firstItem = Array.isArray(order.items) && order.items.length ? order.items[0] : null;
    const status = String(order.status || "pending").toLowerCase();
    const ret = order.retouches && typeof order.retouches === "object" ? order.retouches : {};
    const subtotalNum = Number(order.subtotal ?? 0) || 0;
    const discountNum = Number(order.discountAmount ?? 0) || 0;
    const totalNum = Number(order.totalAmount ?? order.subtotal ?? 0) || 0;
    const estimatedBaseNum = ret.estimatedBase != null
      ? Number(ret.estimatedBase) || 0
      : Math.max(0, Math.round((subtotalNum - discountNum) * 100) / 100);
    const deliveryFeeNum = order.isPickup
      ? 0
      : (Number(firstItem?.customCakeRequest?.fulfillmentFee || 0) > 0
          ? Number(firstItem.customCakeRequest.fulfillmentFee)
          : (ret.deliveryFee != null
              ? Number(ret.deliveryFee) || 0
              : Math.max(0, Math.round((totalNum - estimatedBaseNum) * 100) / 100)));
    const depositRequiredNum = ret.depositRequired != null
      ? Number(ret.depositRequired) || 0
      : (estimatedBaseNum > 0 ? Math.round(estimatedBaseNum * 50) / 100 : 0);
    const depositPaidNum = Number(ret.depositPaid || 0) || 0;
    const payStLc = String(order.paymentStatus || "pending").trim().toLowerCase();
    const remainingBalanceNum = (payStLc === "paid" || payStLc === "completed")
      ? 0
      : Math.max(0, Math.round((totalNum - depositPaidNum) * 100) / 100);
    return {
      id: order.id,
      orderNumber: order.orderNumber || `ORD-${order.id}`,
      referenceNumber: order.referenceNumber || order.orderNumber || `REF-${order.id}`,
      type: order.orderType || "menu",
      status,
      productionStatus: order.productionStatus || "Pending",
      paymentStatus: order.paymentStatus || "pending",
      paymentMethod: order.paymentMethod || "",
      received: status === "completed",
      hasFeedback: Array.isArray(order.customerFeedback) && order.customerFeedback.length > 0,
      createdAt: order.createdAt || order.orderDate,
      deliveryDate: order.deliveryDate ? String(order.deliveryDate).slice(0, 10) : "",
      deliveryTime: order.deliveryTime || "",
      fulfillment: order.isPickup ? "pickup" : "delivery",
      deliveryAddress: order.deliveryAddress || "",
      recipientName: order.recipientName || "",
      recipientContact: order.recipientPhone || "",
      recipientAddress: order.recipientAddress || "",
      giftMessage: order.giftMessage || "",
      dedication: firstItem?.customCakeRequest?.dedication || "",
      additionalInformation: order.additionalInformation || "",
      estimatedArrivalTime: ret.estimatedArrivalTime || "",
      priceChangeNote: ret.priceChangeNote || "",
      balancePaymentMethod: ret.balancePaymentMethod || "",
      subtotalAmount: subtotalNum,
      discountAmount: discountNum,
      estimatedBase: estimatedBaseNum,
      deliveryFee: deliveryFeeNum,
      depositRequired: depositRequiredNum,
      depositPaid: depositPaidNum,
      remainingBalance: remainingBalanceNum,
      notes: firstItem?.customCakeRequest?.notes || order.specialInstructions || "",
      selections: firstItem?.customCakeRequest ? [
        { label: "Occasion", value: firstItem.customCakeRequest.occasion || "" },
        { label: "Theme & Color", value: firstItem.customCakeRequest.theme || "" },
        { label: "Layers", value: firstItem.customCakeRequest.layers || "" },
        { label: "Tiers", value: firstItem.customCakeRequest.tiers || "" },
        { label: "Size", value: firstItem.customCakeRequest.size || "" },
        { label: "Flavor", value: firstItem.customCakeRequest.flavor || "" },
        { label: "Base Frosting", value: firstItem.customCakeRequest.baseFrosting || firstItem.customCakeRequest.frosting || "" },
        { label: "Outer Finish", value: firstItem.customCakeRequest.outerFinish || "" }
      ].filter(s => s.value) : undefined,
      total: formatPhp(totalNum),
      totalAmount: totalNum,
      customerEmail: order.customer?.email || window.angelizAuthenticatedCustomer?.email || "",
      customerName: order.customer?.name || window.angelizAuthenticatedCustomer?.name || "",
      productId: firstItem?.product?.sku || (firstItem?.productId ? String(firstItem.productId) : ""),
      title: firstItem?.product?.name || (firstItem?.customCakeRequest ? `Custom Cake (${firstItem.customCakeRequest.occasion || "Bespoke"})` : order.orderNumber),
      product: firstItem?.product ? {
        id: String(firstItem.product.sku || firstItem.product.id),
        name: firstItem.product.name,
        image: safeImage(firstItem.product.imageUrl || (Array.isArray(firstItem.product.imageUrls) ? firstItem.product.imageUrls[0] : ""), "brand-logo.jpg"),
        price: formatPhp(firstItem.pricePerUnit ?? firstItem.product.basePrice)
      } : null,
      referenceImages: Array.isArray(firstItem?.customCakeRequest?.referenceImages)
        ? firstItem.customCakeRequest.referenceImages.map(img => ({
            assetUrl: `/api/v1/customer/custom-cake-reference-images/${img.id}/image`,
            name: img.fileName || "Reference photo"
          }))
        : [],
      items: order.items || []
    };
  }

  async function resolveDefaultBranchId() {
    const catalog = await loadCatalog();
    const branches = Array.isArray(catalog.branches) ? catalog.branches : [];
    const active = branches.find(b => b.isActive !== false) || branches[0];
    return active?.id || 1;
  }

  async function get(path) {
    const cleanPath = String(path || "").split("?")[0];

    if (cleanPath === "/api/storefront/settings") {
      const catalog = await loadCatalog();
      const primary = mapBranches(catalog)[0] || {};
      const dbProducts = mapProducts(catalog)
        .filter(p => p.available !== false)
        .sort((a, b) => (b.soldCount || 0) - (a.soldCount || 0) || (Number(a.dbId) || 0) - (Number(b.dbId) || 0));
      const dbHeroSlides = dbProducts.slice(0, 3).map(p => ({
        productId: p.id,
        name: p.name,
        subtitle: p.description || p.category,
        image: p.image
      }));
      const mainBranch = getMainBranchInfo();
      return {
        brandName: window.angelizSystemSettings?.businessName || "Angeliz Cakes",
        brandSubtitle: "Gourmet Bakeshop",
        logo: "brand-logo.jpg",
        hours: mainBranch.hours,
        heroSlides: dbHeroSlides,
        socialLinks: [
          { name: "Facebook", url: "https://www.facebook.com/AngelizCake/", image: "facebook.svg" },
          { name: "TikTok", url: "https://www.tiktok.com/@angelizcakes", image: "tiktok.svg" }
        ]
      };
    }

    if (cleanPath === "/api/storefront/categories") {
      return [
        { id: "wedding", label: "Wedding", productCategories: ["Wedding"] },
        { id: "birthday", label: "Birthday", productCategories: ["Birthday"] },
        { id: "debut", label: "Debut", productCategories: ["Debut"] },
        { id: "anniversary", label: "Anniversary", productCategories: ["Anniversary"] },
        { id: "baptism", label: "Baptism", productCategories: ["Baptism"] },
        { id: "monthly-milestone", label: "Monthly milestone", productCategories: ["Monthly milestone"] },
        { id: "house-blessing", label: "House Blessing", productCategories: ["House Blessing"] },
        { id: "gender-reveal-cakes", label: "Gender Reveal Cakes", productCategories: ["Gender Reveal Cakes"] }
      ];
    }

    if (cleanPath === "/api/storefront/products") {
      const catalog = await loadCatalog();
      return mapProducts(catalog);
    }

    if (cleanPath === "/api/storefront/services") {
      const catalog = await loadCatalog();
      return mapServices(catalog);
    }

    if (cleanPath === "/api/storefront/service-categories") {
      return [
        { id: "grazing", label: "Grazing Table" },
        { id: "pastry", label: "Pastry Buffet" },
        { id: "party", label: "Party Package" },
        { id: "bundle", label: "Food Bundle" }
      ];
    }

    if (cleanPath === "/api/storefront/gallery") {
      const catalog = await loadCatalog();
      return mapGallery(catalog);
    }

    if (cleanPath === "/api/storefront/reviews") {
      const data = await requestJson(`${API_BASE}/public/feedback`);
      return mapReviews({ reviews: data.reviews || [] });
    }

    if (cleanPath === "/api/storefront/reviews/customer") {
      const user = await getAuthCustomer();
      if (!user) return [];
      const data = await requestJson(`${API_BASE}/customer/reviews`);
      return mapReviews({ reviews: data.reviews || [] });
    }

    if (cleanPath === "/api/storefront/locations") {
      await systemSettingsReady;
      const catalog = await loadCatalog();
      return mapBranches(catalog);
    }

    if (cleanPath === "/api/storefront/location") {
      await systemSettingsReady;
      const catalog = await loadCatalog();
      const branches = mapBranches(catalog);
      const mainBranch = getMainBranchInfo();
      return branches[0] || {
        id: null,
        name: mainBranch.name || "Angeliz Cakes Main Branch",
        address: mainBranch.address || "",
        phone: mainBranch.phone || "",
        email: mainBranch.email || "",
        hours: mainBranch.hours || "",
        description: mainBranch.address || "Branch locations will be listed here soon.",
        image: "location.jpg",
        mapUrl: ""
      };
    }

    if (cleanPath === "/api/storefront/about") {
      await systemSettingsReady;
      const mainBranch = getMainBranchInfo();
      return {
        name: window.angelizSystemSettings?.businessName || "Angeliz Cakes",
        description: "Handcrafted custom cakes, artisan pastries, and event dessert spreads baked fresh daily.",
        hours: mainBranch.hours,
        availability: "Accepting online orders, custom cake inquiries, and event bookings.",
        location: mainBranch.address,
        image: "about-us-picture.jpg"
      };
    }

    if (cleanPath === "/api/storefront/contact") {
      await systemSettingsReady;
      const mainBranch = getMainBranchInfo();
      return {
        phone: mainBranch.phone,
        email: mainBranch.email,
        address: mainBranch.address
      };
    }

    if (cleanPath === "/api/storefront/payment-methods") {
      return [
        { name: "GCash", image: "payment-gcash.svg", enabled: true },
        { name: "Maya", image: "payment-maya.svg", enabled: true },
        { name: "QR Ph", image: "payment-qrph.svg", enabled: true },
        { name: "BPI", image: "payment-bpi.svg", enabled: true },
        { name: "GoTyme", image: "payment-gotyme.svg", enabled: true },
        { name: "MariBank", image: "payment-maribank.png", enabled: true },
        { name: "Tonik", image: "payment-tonik.png", enabled: true }
      ];
    }

    if (cleanPath === "/api/storefront/customization-options") {
      const catalog = await loadCatalog();
      return Array.isArray(catalog.customizationOptions) ? catalog.customizationOptions : [];
    }

    if (cleanPath === "/api/storefront/promotions") {
      const catalog = await loadCatalog();
      return Array.isArray(catalog.promotions) ? catalog.promotions : [];
    }

    if (cleanPath === "/api/storefront/favorites") {
      const user = await getAuthCustomer();
      if (!user) return [];
      try {
        const data = await requestJson(`${API_BASE}/customer/favorites`);
        const items = Array.isArray(data.items) ? data.items : [];
        return items.map(item => String(item.sku || item.product?.sku || item.productId || item));
      } catch (_err) {
        return [];
      }
    }

    if (cleanPath === "/api/storefront/profiles") {
      const user = await getAuthCustomer();
      if (!user) return [];
      const data = await requestJson(`${API_BASE}/customer/profile`);
      const p = data.profile || {};
      return [{
        id: p.id,
        fullName: p.name || "",
        email: p.email || "",
        phone: p.phone || "",
        address: p.address || "",
        notes: p.specialRequests || "",
        emailVerified: Boolean(p.emailVerified)
      }];
    }

    if (cleanPath === "/api/storefront/orders") {
      const user = await getAuthCustomer();
      if (!user) return [];
      const data = await requestJson(`${API_BASE}/customer/orders`);
      const mappedOrders = (data.items || []).map(mapOrder);
      const mappedBookings = (data.bookings || []).map(b => {
        const bStatus = String(b.status || "pending").toLowerCase();
        const confirmed = b.confirmedPrice != null ? Number(b.confirmedPrice) : null;
        const bMenu = b.menu && typeof b.menu === "object" ? b.menu : {};
        const origTotalNum = Number(bMenu.originalTotal ?? b.total ?? 0) || 0;
        const discNum = Number(bMenu.discountAmount || 0) || 0;
        const estBaseNum = bMenu.estimatedBase != null
          ? Number(bMenu.estimatedBase) || 0
          : Math.max(0, Math.round((Number(b.total || 0)) * 100) / 100);
        const effTotalNum = confirmed ?? (Number(b.total || 0) || 0);
        const isPickupBooking = String(b.fulfillmentMethod || "").trim().toLowerCase() === "pickup";
        const isVenuePackage = String(b.fulfillmentMethod || "").trim().toLowerCase() === "venue"
          || bMenu.isFoodBundle === false;
        const delivFeeNum = (isPickupBooking || isVenuePackage)
          ? 0
          : (bMenu.deliveryFee != null
              ? Number(bMenu.deliveryFee) || 0
              : (estBaseNum > 0 && effTotalNum > estBaseNum
                  ? Math.round((effTotalNum - estBaseNum) * 100) / 100
                  : 0));
        const depReqNum = bMenu.depositRequired != null
          ? Number(bMenu.depositRequired) || 0
          : (estBaseNum > 0 ? Math.round(estBaseNum * 50) / 100 : 0);
        const depPaidNum = Math.max(Number(b.deposit || 0) || 0, Number(bMenu.depositPaid || 0) || 0);
        const payStLc = String(b.paymentStatus || "unpaid").trim().toLowerCase();
        const totalWithDeliv = Math.max(effTotalNum, Math.round((estBaseNum + delivFeeNum) * 100) / 100);
        const remBalNum = (payStLc === "paid" || payStLc === "completed")
          ? 0
          : Math.max(0, Math.round((totalWithDeliv - depPaidNum) * 100) / 100);
        return {
          id: b.id,
          orderNumber: b.bookingNumber || `PKG-${b.id}`,
          referenceNumber: b.referenceNumber || b.bookingNumber || `BK-${b.id}`,
          type: "package",
          bookingOnly: true,
          status: bStatus,
          productionStatus: b.bookingStatus || b.status || "Pending",
          paymentStatus: b.paymentStatus || "unpaid",
          paymentMethod: b.paymentMethod || "",
          received: bStatus === "completed" || String(b.bookingStatus || "").trim().toLowerCase() === "completed",
          hasFeedback: Array.isArray(b.customerFeedback) && b.customerFeedback.length > 0,
          createdAt: b.createdAt,
          deliveryDate: b.eventDate ? String(b.eventDate).slice(0, 10) : "",
          deliveryTime: b.eventTime || "",
          fulfillment: isVenuePackage ? "Venue Setup" : (b.fulfillmentMethod || "booking"),
          isVenuePackage,
          deliveryAddress: b.deliveryAddress || b.venue || "",
          recipientName: b.recipientName || "",
          recipientContact: b.recipientContact || "",
          recipientAddress: b.recipientAddress || "",
          giftMessage: b.giftMessage || "",
          additionalInformation: b.additionalInformation || "",
          estimatedArrivalTime: bMenu.estimatedArrivalTime || "",
          priceChangeNote: bMenu.priceChangeNote || "",
          balancePaymentMethod: bMenu.balancePaymentMethod || "",
          subtotalAmount: origTotalNum,
          discountAmount: discNum,
          estimatedBase: estBaseNum,
          deliveryFee: delivFeeNum,
          depositRequired: depReqNum,
          depositPaid: depPaidNum,
          remainingBalance: remBalNum,
          inclusions: Array.isArray(b.inclusions) ? b.inclusions : [],
          customerName: b.clientName || user.name || "",
          customerEmail: b.email || user.email || "",
          customerPhone: b.phone || "",
          title: b.packageTitle || b.eventType || "Event Package",
          packageId: b.packageId || "",
          image: b.packageImage ? safeImage(b.packageImage, "brand-logo.jpg") : "",
          priceStatus: b.priceStatus || (confirmed != null ? "confirmed" : ""),
          confirmedPrice: confirmed != null ? formatPhp(confirmed) : "",
          total: confirmed != null ? formatPhp(confirmed) : (b.total != null ? formatPhp(b.total) : "Price to be confirmed"),
          numericTotal: effTotalNum,
          notes: b.notes || "",
          items: []
        };
      });
      return [...mappedOrders, ...mappedBookings].sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    }

    if (cleanPath === "/api/storefront/saved-designs") {
      const user = await getAuthCustomer();
      if (!user) return [];
      const data = await requestJson(`${API_BASE}/customer/orders`);
      const orders = Array.isArray(data.items) ? data.items : [];
      const designs = [];
      orders.forEach(order => {
        (order.items || []).forEach(it => {
          if (it.customCakeRequest) {
            const req = it.customCakeRequest;
            designs.push({
              id: req.id,
              name: `${req.occasion || "Custom"} Cake (${req.theme || "Bespoke"})`,
              referenceImages: (req.referenceImages || []).map(img => ({
                assetUrl: `/api/v1/customer/custom-cake-reference-images/${img.id}/image`
              })),
              selections: [
                { label: "Occasion", value: req.occasion || "Celebration" },
                { label: "Size", value: req.size || "Standard" },
                { label: "Flavor", value: req.flavor || "Signature" },
                { label: "Base Frosting", value: req.baseFrosting || req.frosting || "Buttercream" },
                { label: "Theme", value: req.theme || "Custom" }
              ]
            });
          }
        });
      });
      return designs;
    }

    return requestJson(path);
  }

  async function post(path, payload = {}) {
    const cleanPath = String(path || "").split("?")[0];

    if (cleanPath === "/api/storefront/inquiries") {
      const branchId = await resolveDefaultBranchId();
      const subjectText = String(payload.subject || "Storefront inquiry").trim();
      const messageText = String(payload.details || payload.message || subjectText).trim();
      const data = await mutateJson("POST", `${API_BASE}/public/inquiries`, {
        branchId,
        customerName: payload.name || payload.customerName || "Guest",
        email: payload.email || undefined,
        phone: payload.phone || undefined,
        type: "website_contact",
        summary: messageText,
        details: { subject: subjectText }
      });
      return data.item || data;
    }

    if (cleanPath === "/api/storefront/favorites") {
      const user = await getAuthCustomer();
      if (!user) {
        window.angelizOpenCustomerAuth?.("login", { stayOnView: true });
        throw new Error("Please sign in to save favorites.");
      }
      const catalog = await loadCatalog();
      const products = catalog.products || [];
      const rawIds = Array.isArray(payload.productIds) ? payload.productIds : [];
      const numericIds = rawIds
        .map(id => {
          const match = products.find(p => String(p.sku) === String(id) || String(p.id) === String(id));
          return match ? Number(match.id) : Number(id);
        })
        .filter(n => Number.isInteger(n) && n > 0);
      const data = await mutateJson("PUT", `${API_BASE}/customer/favorites`, {
        productIds: numericIds
      });
      return { productIds: rawIds, savedIds: data.productIds || numericIds };
    }

    if (cleanPath === "/api/storefront/profiles") {
      const p = payload.profile || payload;
      const patchBody = {};
      if ("fullName" in p || "name" in p) patchBody.name = String(p.fullName ?? p.name ?? "").trim() || undefined;
      if ("phone" in p) patchBody.phone = String(p.phone || "").trim() || null;
      if ("address" in p) patchBody.address = String(p.address || "").trim() || null;
      if ("notes" in p || "specialRequests" in p) patchBody.specialRequests = String(p.notes ?? p.specialRequests ?? "").trim() || null;
      const data = await mutateJson("PATCH", `${API_BASE}/customer/profile`, patchBody);
      const updated = data.profile || {};
      return {
        id: updated.id,
        fullName: updated.name || "",
        email: updated.email || "",
        emailVerified: Boolean(updated.emailVerified),
        phone: updated.phone || "",
        address: updated.address || "",
        notes: updated.specialRequests || ""
      };
    }

    if (cleanPath === "/api/storefront/session") {
      return { ok: true };
    }

    if (cleanPath === "/api/storefront/saved-designs") {
      return { id: `pending-${Date.now()}`, ...payload };
    }

    if (cleanPath === "/api/storefront/package-selections") {
      return { ok: true, ...payload };
    }

    if (cleanPath === "/api/storefront/orders") {
      const branchId = Number(payload.branchId || payload.order?.branchId) || await resolveDefaultBranchId();

      const normalizePaymentMethod = raw => {
        const trimmed = String(raw || "").trim();
        return trimmed ? trimmed.slice(0, 64) : undefined;
      };

      if (payload.type === "package") {
        const user = await getAuthCustomer();
        if (!user) {
          window.angelizOpenCustomerAuth?.("login", { stayOnView: true });
          throw new Error("Please sign in to book a package.");
        }
        const orderInfo = payload.order || payload;
        const forSomeoneElse = Boolean(orderInfo.forSomeoneElse ?? orderInfo.recipientName);
        const paxLabel = (typeof payload.pax === "string" && payload.pax.trim())
          ? payload.pax.trim()
          : payload.pax?.label || payload.selectedPax?.label || payload.packageOffering?.defaultPriceOptionLabel || payload.packageOffering?.paxOptions?.[0]?.label || payload.packageOffering?.pax || "Standard";
        const resolvedInclusions = Array.isArray(payload.inclusions) && payload.inclusions.length
          ? payload.inclusions
          : (Array.isArray(payload.items) && payload.items.length
            ? payload.items.map(item => {
                if (typeof item === "string") return item;
                const label = item?.title || item?.name || item?.label || "Item";
                const qty = Number(item?.qty || item?.quantity || 0);
                return qty > 1 ? `${label} x${qty}` : label;
              })
            : undefined);
        const pkgCatRaw = String(payload.packageOffering?.category || "").trim().toLowerCase();
        const pkgCatLblRaw = String(payload.packageOffering?.categoryLabel || "").trim().toLowerCase();
        const isFoodBundlePkg = pkgCatRaw === "bundle" || pkgCatRaw === "bundles" || pkgCatRaw.includes("bundle") || pkgCatLblRaw.includes("food bundle");
        const resolvedFulfillment = isFoodBundlePkg ? (orderInfo.fulfillment || undefined) : "venue";
        const data = await mutateJson("POST", `${API_BASE}/public/catering-bookings`, {
          branchId,
          clientName: orderInfo.customerName || "Customer",
          email: orderInfo.customerEmail || "",
          phone: orderInfo.customerPhone || undefined,
          eventDate: orderInfo.deliveryDate || new Date().toISOString().slice(0, 10),
          eventTime: orderInfo.deliveryTime || undefined,
          eventType: payload.packageOffering?.title || "Event Package",
          venue: orderInfo.deliveryAddress || (isFoodBundlePkg && orderInfo.fulfillment === "pickup" ? "Branch Pickup" : "To be confirmed"),
          packageId: String(payload.packageOffering?.dbId || payload.packageOffering?.id || payload.packageId || ""),
          priceOptionLabel: paxLabel,
          fulfillmentMethod: resolvedFulfillment,
          deliveryAddress: orderInfo.deliveryAddress || undefined,
          shippingFee: (!isFoodBundlePkg || orderInfo.fulfillment === "pickup") ? 0 : (Number(orderInfo.shippingFee || 0) || undefined),
          paymentMethod: orderInfo.paymentMethod ? normalizePaymentMethod(orderInfo.paymentMethod) : undefined,
          isForSomeoneElse: forSomeoneElse,
          recipientName: forSomeoneElse ? (orderInfo.recipientName || undefined) : undefined,
          recipientContact: forSomeoneElse ? (orderInfo.recipientContact || undefined) : undefined,
          recipientAddress: forSomeoneElse ? (orderInfo.recipientAddress || undefined) : undefined,
          giftMessage: forSomeoneElse ? (orderInfo.giftMessage || undefined) : undefined,
          additionalInformation: orderInfo.additionalInformation || undefined,
          inclusions: resolvedInclusions,
          unselectedInclusions: Array.isArray(payload.unselectedInclusions) ? payload.unselectedInclusions : undefined,
          notes: orderInfo.notes || orderInfo.additionalInformation || undefined
        });
        const booking = data.item || {};
        return {
          id: booking.id,
          orderNumber: booking.bookingNumber || `PKG-${booking.id || Date.now()}`,
          referenceNumber: booking.referenceNumber || booking.bookingNumber || `BK-${booking.id || Date.now()}`,
          item: booking
        };
      }

      if (payload.type === "custom-cake") {
        const user = await getAuthCustomer();
        if (!user) {
          window.angelizOpenCustomerAuth?.("login", { stayOnView: true });
          throw new Error("Please sign in to submit a custom cake request.");
        }
        const selections = Array.isArray(payload.selections) ? payload.selections : [];
        const pick = (key, exclude = "") => {
          const found = selections.find(s => {
            const label = String(s.key || s.label || "").toLowerCase();
            return label.includes(key) && (!exclude || !label.includes(exclude));
          });
          return found?.value || "Standard";
        };
        const structureType = String(payload.structureType || pick("structure") || "Layer").trim();
        const isLayerMode = structureType.toLowerCase() === "layer";
        const cakeShape = String(payload.cakeShape || pick("shape") || "").trim();
        const sizeSelection = selections.find(s => String(s.key || "").toLowerCase() === "size")
          || selections.find(s => Array.isArray(s.sizes));
        const tierCount = isLayerMode
          ? 1
          : Math.max(1, Number(payload.tierCount || (Array.isArray(sizeSelection?.sizes) ? sizeSelection.sizes.length : 1)));
        const layersText = isLayerMode ? (sizeSelection?.value || "1 Layer") : "Standard";
        const tiersText = isLayerMode ? "1 Tier" : (sizeSelection?.value || `${tierCount} Tier${tierCount === 1 ? "" : "s"}`);
        const sizeText = String(payload.sizeSummary || sizeSelection?.value || "Standard").trim() || "Standard";
        const outerFinishSel = selections.find(s => String(s.key || s.label || "").toLowerCase().includes("outer"));
        const outerFinishText = String(outerFinishSel?.value || "").trim();
        const addOnsSel = selections.find(s => String(s.key || s.label || "").toLowerCase().includes("add_on") || String(s.label || "").toLowerCase().includes("add-on"));
        const addOnsList = Array.isArray(addOnsSel?.values)
          ? addOnsSel.values
          : (addOnsSel?.value ? String(addOnsSel.value).split(",").map(v => v.trim()).filter(Boolean) : []);
        const baseFrostingText = pick("frosting");
        const formattedImages = (Array.isArray(payload.referenceImages) ? payload.referenceImages : [])
          .map((img, idx) => {
            if (img && img.fileName && img.contentType && img.imageData) return img;
            const dataUrl = String(img?.dataUrl || "");
            const match = /^data:([^;]+);base64,(.+)$/i.exec(dataUrl);
            if (!match) return null;
            return {
              fileName: String(img.name || `reference-${idx + 1}.webp`),
              contentType: img.type || match[1],
              imageData: match[2]
            };
          })
          .filter(Boolean)
          .slice(0, 3);
        const mergedStepNotes = {
          ...(payload.stepNotes && typeof payload.stepNotes === "object" ? payload.stepNotes : {}),
          ...(cakeShape ? { "Cake Shape": cakeShape } : {})
        };
        const forSomeoneElse = Boolean(payload.recipientName);
        const data = await mutateJson("POST", `${API_BASE}/public/custom-cake-requests`, {
          branchId,
          contactName: payload.customerName || user.name || "Customer",
          contactPhone: String(payload.contactNumber || payload.customerPhone || user.phone || "").trim(),
          contactEmail: payload.customerEmail || payload.email || user.email,
          occasion: pick("occasion"),
          theme: pick("theme"),
          structureType,
          size: sizeText,
          tierDimensions: Array.isArray(sizeSelection?.sizes) ? sizeSelection.sizes : [],
          layers: isLayerMode ? layersText : undefined,
          layersCount: isLayerMode ? 1 : undefined,
          tiers: isLayerMode ? undefined : tiersText,
          tiersCount: isLayerMode ? undefined : tierCount,
          flavor: pick("flavor"),
          baseFrosting: baseFrostingText,
          outerFinish: outerFinishText || undefined,
          addOns: addOnsList.length ? addOnsList : undefined,
          stepNotes: Object.keys(mergedStepNotes).length ? mergedStepNotes : undefined,
          requestedDate: payload.dateNeeded || payload.deliveryDate || new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10),
          requestedTime: payload.timeNeeded || undefined,
          fulfillmentMethod: payload.fulfillment === "pickup" ? "pickup" : "delivery",
          shippingFee: payload.fulfillment === "delivery" && Number(payload.shippingFee) > 0 ? Number(payload.shippingFee) : undefined,
          deliveryAddress: payload.fulfillment === "delivery" ? (payload.deliveryAddress || undefined) : undefined,
          isForSomeoneElse: forSomeoneElse,
          recipientName: forSomeoneElse ? (payload.recipientName || undefined) : undefined,
          recipientContact: forSomeoneElse ? (payload.recipientContact || undefined) : undefined,
          recipientAddress: forSomeoneElse ? (payload.recipientAddress || undefined) : undefined,
          giftMessage: forSomeoneElse ? (payload.giftMessage || undefined) : undefined,
          dedication: payload.dedication || "",
          notes: payload.notes || "",
          paymentMethod: normalizePaymentMethod(payload.paymentMethod),
          referenceImages: formattedImages
        });
        const order = data.order || data.item || {};
        return {
          id: order.id,
          orderNumber: order.orderNumber || `CC-${order.id || Date.now()}`,
          referenceNumber: order.referenceNumber || order.orderNumber || `CC-${Date.now()}`,
          orderTotal: order.totalAmount != null ? formatPhp(order.totalAmount) : undefined,
          item: data.item,
          order: data.order
        };
      }

      const user = await getAuthCustomer();
      if (!user) {
        window.angelizOpenCustomerAuth?.("login", { stayOnView: true });
        throw new Error("Please sign in to place an order.");
      }
      const sku = payload.product?.sku || payload.product?.id || payload.productId;
      const forSomeoneElse = Boolean(payload.forSomeoneElse ?? payload.recipientName);
      const data = await mutateJson("POST", `${API_BASE}/customer/orders`, {
        branchId,
        items: [{
          sku: String(sku),
          quantity: Math.max(1, Number(payload.quantity) || 1)
        }],
        deliveryDate: payload.deliveryDate || undefined,
        deliveryTime: payload.deliveryTime || undefined,
        deliveryAddress: payload.deliveryAddress || undefined,
        isPickup: payload.fulfillment === "pickup",
        shippingFee: payload.fulfillment === "pickup" ? 0 : (Number(payload.shippingFee) || 0),
        paymentMethod: normalizePaymentMethod(payload.paymentMethod),
        specialInstructions: payload.additionalInformation || undefined,
        additionalInformation: payload.additionalInformation || undefined,
        isForSomeoneElse: forSomeoneElse,
        recipientName: forSomeoneElse ? (payload.recipientName || undefined) : undefined,
        recipientPhone: forSomeoneElse ? (payload.recipientContact || undefined) : undefined,
        recipientAddress: forSomeoneElse ? (payload.recipientAddress || undefined) : undefined,
        giftMessage: payload.giftMessage || undefined
      });
      const created = data.item || {};
      return {
        id: created.id,
        orderNumber: created.orderNumber || `W-${created.id || Date.now()}`,
        referenceNumber: created.referenceNumber || created.orderNumber || `REF-${created.id || Date.now()}`,
        item: created
      };
    }

    if (cleanPath === "/api/storefront/orders/payment") {
      const isBooking = Boolean(payload.bookingOnly || payload.type === "package");
      const entityId = isBooking ? String(payload.orderId || "").trim() : Number(payload.orderId);
      if (isBooking ? !entityId : !Number.isInteger(entityId)) {
        throw new Error("Invalid order ID for payment.");
      }
      const res = await mutateJson("POST", `${API_BASE}/customer/paymongo/checkout`, {
        entityType: isBooking ? "booking" : "order",
        entityId,
        paymentMethod: payload.paymentMethod,
        ...(payload.paymentStage ? { paymentStage: payload.paymentStage } : {}),
        returnUrl: `${window.location.origin}/store-front/`
      });
      return res;
    }

    if (cleanPath === "/api/storefront/orders/received") {
      const isBooking = Boolean(payload.bookingOnly || payload.type === "package");
      if (isBooking) {
        const bookingId = String(payload.orderId || "").trim();
        if (!bookingId) throw new Error("Invalid booking ID.");
        const res = await mutateJson("POST", `${API_BASE}/customer/bookings/${encodeURIComponent(bookingId)}/received`, {});
        return { ...(res.item || res), received: true, status: "completed", productionStatus: "Completed" };
      }
      const orderId = Number(payload.orderId);
      if (!Number.isInteger(orderId)) throw new Error("Invalid order ID.");
      const res = await mutateJson("POST", `${API_BASE}/customer/orders/${orderId}/received`, {});
      return res.item ? mapOrder(res.item) : res;
    }

    if (cleanPath === "/api/storefront/orders/feedback") {
      const isBooking = Boolean(payload.bookingOnly || payload.type === "package");
      const feedbackBody = {
        rating: Math.max(1, Math.min(5, Number(payload.rating) || 5)),
        message: String(payload.comment || payload.message || "").trim()
      };
      if (isBooking) {
        const bookingId = String(payload.orderId || "").trim();
        if (!bookingId) throw new Error("Invalid booking ID.");
        const res = await mutateJson("POST", `${API_BASE}/customer/bookings/${encodeURIComponent(bookingId)}/feedback`, feedbackBody);
        return { review: res.item || res, item: res.item || res };
      }
      const orderId = Number(payload.orderId);
      if (!Number.isInteger(orderId)) throw new Error("Invalid order ID.");
      const res = await mutateJson("POST", `${API_BASE}/customer/orders/${orderId}/feedback`, feedbackBody);
      return { review: res.item || res, item: res.item || res };
    }

    return mutateJson("POST", path, payload);
  }

  window.storefrontApi = {
    get,
    post,
    mutateJson,
    requestJson,
    getCsrfToken,
    getAuthCustomer,
    invalidateAuthCache() {
      authUserCache = undefined;
      csrfTokenCache = "";
    },
    invalidateCatalogCache() {
      catalogPromise = null;
      getResponseCache.clear();
    },
    async getCatalogVersion() {
      const data = await requestJson(`${API_BASE}/catalog/version`, { noCache: true });
      return String(data?.version || "");
    },
    async refreshCatalog(versionToken = "") {
      catalogPromise = null;
      getResponseCache.clear();
      await syncStorefrontSystemSettings(true);
      return loadCatalog(true, versionToken);
    },
    sendEmailVerification(email) {
      const payload = email ? { email: String(email).trim() } : {};
      return mutateJson("POST", `${API_BASE}/auth/email-verification/send`, payload);
    },
    verifyEmailCode(code, email) {
      const payload = email ? { code, email: String(email).trim() } : { code };
      return mutateJson("POST", `${API_BASE}/auth/email-verification/verify`, payload);
    },
    sendPasswordReset(email) {
      return mutateJson("POST", `${API_BASE}/auth/password-reset/send`, { email });
    },
    confirmPasswordReset({ email, code, newPassword }) {
      return mutateJson("POST", `${API_BASE}/auth/password-reset/confirm`, { email, code, newPassword });
    },
    getPaymentConfig() {
      return requestJson(`${API_BASE}/customer/payment-config`);
    },
    verifyPaymongoReturn(entityType, entityId) {
      return mutateJson("POST", `${API_BASE}/customer/paymongo/verify`, {
        entityType: String(entityType || "order"),
        entityId: String(entityId || "")
      });
    },
    async startDownpaymentCheckout({ entityType, entityId, paymentMethod }) {
      const res = await mutateJson("POST", `${API_BASE}/customer/paymongo/checkout`, {
        entityType: String(entityType || "order"),
        entityId,
        paymentMethod: String(paymentMethod || "GCash"),
        paymentStage: "deposit",
        returnUrl: `${window.location.origin}/store-front/`
      });
      if (res && res.checkoutUrl) {
        let parsed = null;
        try { parsed = new URL(String(res.checkoutUrl)); } catch { parsed = null; }
        const host = parsed ? parsed.hostname.toLowerCase() : "";
        const allowed = parsed
          && parsed.protocol === "https:"
          && (
            host === "xendit.co" || host.endsWith(".xendit.co")
            || host === "paymongo.com" || host.endsWith(".paymongo.com")
            || host === "pm.link" || host.endsWith(".pm.link")
          );
        if (!allowed) throw new Error("Received an invalid online payment URL. Please try again.");
        window.location.href = parsed.toString();
      }
      return res;
    },
    generateCustomCakePreview(payload) {
      return mutateJson("POST", `${API_BASE}/public/custom-cake-preview`, payload || {});
    },
    shippingAutocomplete(q) {
      return requestJson(`${API_BASE}/public/shipping/autocomplete?q=${encodeURIComponent(String(q || ""))}`);
    },
    shippingQuote(payload) {
      return requestJson(`${API_BASE}/public/shipping/quote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload || {})
      });
    }
  };

  window.angelizAttachDeliveryAutocomplete = function (inputEl, options = {}) {
    if (!inputEl || inputEl.dataset.sfShippingBound === "true") {
      return inputEl?.__sfShippingController || null;
    }
    inputEl.dataset.sfShippingBound = "true";
    inputEl.setAttribute("autocomplete", "off");

    const getIsDelivery = typeof options.getIsDelivery === "function" ? options.getIsDelivery : () => true;
    const onQuote = typeof options.onQuote === "function" ? options.onQuote : () => {};
    const quoteFee = options.quoteFee !== false;
    const enforceRange = quoteFee && options.enforceRange !== false;

    const wrapEl = document.createElement("div");
    wrapEl.className = "sf-addr-ac-wrap";
    if (inputEl.parentElement) {
      inputEl.parentElement.insertBefore(wrapEl, inputEl);
      wrapEl.appendChild(inputEl);
    }

    const listEl = document.createElement("div");
    listEl.className = "sf-addr-ac-list";
    listEl.setAttribute("role", "listbox");
    listEl.hidden = true;
    wrapEl.appendChild(listEl);

    const feedbackEl = document.createElement("div");
    feedbackEl.className = "sf-shipping-feedback";
    feedbackEl.setAttribute("aria-live", "polite");
    feedbackEl.hidden = true;
    wrapEl.insertAdjacentElement("afterend", feedbackEl);

    let debounceTimer = null;
    let acToken = 0;
    let quoteToken = 0;
    let lastQuotedAddress = "";
    let currentQuote = null;
    let inFlightPromise = null;
    let activeIndex = -1;
    let currentItems = [];

    const formatPeso = amt => `₱${Number(amt || 0).toLocaleString("en-PH", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}`;

    function hideList() {
      listEl.hidden = true;
      listEl.replaceChildren();
      activeIndex = -1;
      currentItems = [];
    }

    function highlightOption(idx) {
      const btns = listEl.querySelectorAll(".sf-addr-ac-item");
      btns.forEach((b, i) => b.classList.toggle("is-active", i === idx));
      activeIndex = idx;
    }

    function setFeedback(kind, text) {
      if (!text) {
        feedbackEl.hidden = true;
        feedbackEl.textContent = "";
        feedbackEl.className = "sf-shipping-feedback";
        return;
      }
      feedbackEl.hidden = false;
      feedbackEl.className = `sf-shipping-feedback is-${kind}`;
      feedbackEl.textContent = text;
    }

    function clearState() {
      window.clearTimeout(debounceTimer);
      hideList();
      currentQuote = null;
      lastQuotedAddress = "";
      inFlightPromise = null;
      inputEl.setCustomValidity("");
      setFeedback("", "");
      onQuote(null);
    }

    function selectItem(item) {
      if (!item) return;
      inputEl.value = item.label || "";
      hideList();
      inputEl.dispatchEvent(new Event("change", { bubbles: true }));
      if (quoteFee) {
        runQuote({ address: item.label, lat: item.lat, lng: item.lng });
      }
    }

    async function runQuote({ address, lat, lng }) {
      if (!quoteFee) {
        currentQuote = null;
        lastQuotedAddress = "";
        inputEl.setCustomValidity("");
        setFeedback("", "");
        onQuote(null);
        return null;
      }
      if (!getIsDelivery()) {
        clearState();
        return null;
      }
      const cleanAddr = String(address || inputEl.value || "").trim();
      if (cleanAddr.length < 2 && (lat == null || lng == null)) {
        currentQuote = null;
        lastQuotedAddress = "";
        inputEl.setCustomValidity("");
        setFeedback("", "");
        onQuote(null);
        return null;
      }
      const myToken = ++quoteToken;
      lastQuotedAddress = cleanAddr;
      setFeedback("loading", "Calculating exact delivery distance & fee (₱29/km)…");

      const p = (async () => {
        try {
          const res = await window.storefrontApi.shippingQuote({
            address: cleanAddr,
            lat: lat != null ? lat : undefined,
            lng: lng != null ? lng : undefined
          });
          if (myToken !== quoteToken || !getIsDelivery()) return null;
          currentQuote = res;
          if (res && res.inRange) {
            inputEl.setCustomValidity("");
            const kmLabel = Number(res.distanceKm || 0).toFixed(2);
            const mLabel = Number(res.distanceMeters || 0).toLocaleString("en-PH");
            const originName = res.origin?.branchName || "Main Branch";
            setFeedback(
              "ok",
              `✓ In delivery range · ${kmLabel} km (${mLabel} m) from ${originName} · Delivery Fee: ${formatPeso(res.shippingFee)} (₱29/km)`
            );
            onQuote(res);
          } else if (res && res.found === false) {
            inputEl.setCustomValidity("");
            setFeedback(
              "loading",
              res.message || "We couldn’t pinpoint that exact house/lot number on the map. Pick a nearby barangay/street suggestion above for an instant ₱29/km quote, or continue and our bakery will confirm your delivery fee."
            );
            onQuote(res);
          } else {
            const politeMsg = res?.message
              || "We’re sorry! This address is currently outside our delivery range (Sorsogon City Centro to Tiwi Centro). You may still choose Branch Pick-up or message us for special arrangements.";
            inputEl.setCustomValidity(enforceRange ? politeMsg : "");
            setFeedback("out", politeMsg);
            onQuote(res || { inRange: false, found: true, message: politeMsg });
          }
          return res;
        } catch (_err) {
          if (myToken !== quoteToken) return null;
          inputEl.setCustomValidity("");
          setFeedback("loading", "Unable to reach the map service right now. You may still continue and our bakery will confirm your delivery fee.");
          onQuote(null);
          return null;
        } finally {
          if (myToken === quoteToken) inFlightPromise = null;
        }
      })();
      inFlightPromise = p;
      return p;
    }

    inputEl.addEventListener("keydown", e => {
      if (listEl.hidden || !currentItems.length) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        highlightOption((activeIndex + 1) % currentItems.length);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        highlightOption((activeIndex - 1 + currentItems.length) % currentItems.length);
      } else if (e.key === "Enter" && activeIndex >= 0) {
        e.preventDefault();
        selectItem(currentItems[activeIndex]);
      } else if (e.key === "Escape") {
        hideList();
      }
    });

    inputEl.addEventListener("input", () => {
      if (!getIsDelivery()) {
        clearState();
        return;
      }
      inputEl.setCustomValidity("");
      const q = inputEl.value.trim();
      window.clearTimeout(debounceTimer);
      if (q.length < 2) {
        hideList();
        if (!q) {
          currentQuote = null;
          lastQuotedAddress = "";
          setFeedback("", "");
          onQuote(null);
        }
        return;
      }
      debounceTimer = window.setTimeout(async () => {
        const myAc = ++acToken;
        try {
          const res = await window.storefrontApi.shippingAutocomplete(q);
          if (myAc !== acToken || !getIsDelivery() || document.activeElement !== inputEl) return;
          const items = Array.isArray(res.items) ? res.items : [];
          if (!items.length) {
            hideList();
            return;
          }
          currentItems = items;
          activeIndex = -1;
          listEl.replaceChildren();
          items.forEach((item, idx) => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "sf-addr-ac-item";
            btn.setAttribute("role", "option");

            const main = document.createElement("span");
            main.className = "sf-addr-ac-main";
            main.textContent = item.label || "";

            if (quoteFee) {
              const badge = document.createElement("span");
              badge.className = `sf-addr-ac-pill ${item.inRange ? "is-in" : "is-out"}`;
              badge.textContent = item.inRange ? "In Range" : "Outside Range";
              btn.append(main, badge);
            } else {
              btn.append(main);
            }
            btn.addEventListener("mouseenter", () => highlightOption(idx));
            btn.addEventListener("mousedown", e => {
              e.preventDefault();
              selectItem(item);
            });
            btn.addEventListener("click", e => {
              e.preventDefault();
              selectItem(item);
            });
            listEl.append(btn);
          });
          listEl.hidden = false;
        } catch (_err) {
          hideList();
        }
      }, 320);
    });

    inputEl.addEventListener("blur", e => {
      window.clearTimeout(debounceTimer);
      if (e.relatedTarget && listEl.contains(e.relatedTarget)) return;
      window.setTimeout(() => {
        if (document.activeElement === inputEl) return;
        hideList();
        if (!quoteFee || !getIsDelivery()) return;
        const val = inputEl.value.trim();
        if (val.length >= 2 && val !== lastQuotedAddress) {
          runQuote({ address: val });
        }
      }, 150);
    });

    const controller = {
      refresh() {
        if (!quoteFee) {
          inputEl.setCustomValidity("");
          setFeedback("", "");
          onQuote(null);
          return Promise.resolve(null);
        }
        if (!getIsDelivery()) {
          clearState();
          return Promise.resolve(null);
        }
        const val = inputEl.value.trim();
        if (val.length >= 2) {
          return runQuote({ address: val });
        }
        inputEl.setCustomValidity("");
        setFeedback("", "");
        onQuote(null);
        return Promise.resolve(null);
      },
      async ensureQuoted() {
        if (!quoteFee || !getIsDelivery()) {
          inputEl.setCustomValidity("");
          return null;
        }
        const val = inputEl.value.trim();
        if (val.length < 2) return null;
        if (inFlightPromise && val === lastQuotedAddress) {
          return inFlightPromise;
        }
        if (val !== lastQuotedAddress || !currentQuote) {
          return runQuote({ address: val });
        }
        return currentQuote;
      },
      getSummaryNote() {
        if (!quoteFee || !getIsDelivery() || !currentQuote || !currentQuote.inRange) return "";
        const km = Number(currentQuote.distanceKm || 0).toFixed(2);
        const m = Number(currentQuote.distanceMeters || 0).toLocaleString("en-PH");
        const origin = currentQuote.origin?.branchName || "Main Branch";
        return `Delivery Quote: ${km} km (${m} m) from ${origin} · ${formatPeso(currentQuote.shippingFee)} (₱29/km)`;
      },
      clear: clearState,
      getQuote() {
        return currentQuote;
      }
    };
    inputEl.__sfShippingController = controller;
    return controller;
  };

  let bookedDatesCache = { ts: 0, promise: null };
  function loadBookedDates() {
    const now = Date.now();
    if (!bookedDatesCache.promise || (now - bookedDatesCache.ts) > 15000) {
      bookedDatesCache = {
        ts: now,
        promise: fetch(`${API_BASE}/public/booked-dates`, { credentials: "include" })
          .then(r => (r.ok ? r.json() : { bookedDates: {} }))
          .then(d => (d && typeof d.bookedDates === "object" ? d.bookedDates : {}))
          .catch(() => ({}))
      };
    }
    return bookedDatesCache.promise;
  }

  window.angelizAttachBookedDateIndicator = function (dateInput, hintContainer = null) {
    if (!dateInput || dateInput.dataset.bookedIndicatorBound === "1") return;
    dateInput.dataset.bookedIndicatorBound = "1";
    const hint = hintContainer || document.createElement("div");
    hint.className = `${hint.className ? `${hint.className} ` : ""}sf-booked-date-hint`;
    hint.style.cssText = "display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:6px;font-size:0.78rem;line-height:1.35;color:#6b5058;";
    if (!hintContainer) {
      dateInput.insertAdjacentElement("afterend", hint);
    }

    let bookedMap = {};
    const escHint = v => String(v ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
    const updateHint = () => {
      const val = String(dateInput.value || "").trim();
      const todayIso = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      const upcomingBusy = Object.entries(bookedMap)
        .filter(([d, c]) => d >= todayIso && Number(c) > 0)
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(0, 5);
      if (val && bookedMap[val]) {
        const cnt = Number(bookedMap[val]);
        hint.hidden = false;
        hint.innerHTML = `<span style="display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:999px;background:#fff3cd;color:#856404;font-weight:700;">● ${escHint(cnt)} booking${cnt === 1 ? "" : "s"} already scheduled on ${escHint(val)}</span>`;
        return;
      }
      if (val) {
        hint.hidden = false;
        hint.innerHTML = `<span style="display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:999px;background:#e8f8f5;color:#1b6b5c;font-weight:700;">● ${escHint(val)} is currently open</span>`;
        return;
      }
      if (upcomingBusy.length) {
        hint.hidden = false;
        const pills = upcomingBusy
          .map(([d, c]) => `<span style="display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;background:#fdf0f3;border:1px solid #f5d5de;color:#9a4560;font-weight:600;white-space:nowrap;">${escHint(d)} (${escHint(c)})</span>`)
          .join("");
        hint.innerHTML = `<span style="font-weight:600;">Booked dates:</span>${pills}`;
      } else {
        hint.textContent = "";
        hint.hidden = true;
      }
    };

    loadBookedDates().then(map => {
      bookedMap = map || {};
      updateHint();
    });
    dateInput.addEventListener("change", updateHint);
    dateInput.addEventListener("input", updateHint);
  };

  window.angelizMaskSensitive = function (value, kind = "text") {
    const s = String(value || "").trim();
    if (!s) return "Not provided";
    if (kind === "email" && s.includes("@")) {
      const [local, domain] = s.split("@");
      const vis = local.slice(0, Math.min(2, local.length));
      return `${vis}${"*".repeat(Math.max(3, local.length - vis.length))}@${domain}`;
    }
    if (kind === "phone") {
      const digits = s.replace(/\s+/g, "");
      if (digits.length <= 4) return "*".repeat(digits.length);
      return `${digits.slice(0, 2)}${"*".repeat(Math.max(4, digits.length - 4))}${digits.slice(-2)}`;
    }
    if (s.length <= 6) return "*".repeat(s.length);
    return `${s.slice(0, 4)}${"*".repeat(Math.min(8, s.length - 6))}${s.slice(-2)}`;
  };
})();
