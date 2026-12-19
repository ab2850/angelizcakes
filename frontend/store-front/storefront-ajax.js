"use strict";

(async function initializeStorefront() {
  const mount = document.getElementById("storefrontBodyMount");
  const profileTrigger = document.getElementById("profileIcon");
  if (!mount || !profileTrigger) throw new Error("The storefront body mount or profile button is missing.");

  const connectionBanner = document.getElementById("storefrontConnectionBanner");
  const connectionText = document.getElementById("storefrontConnectionText");

  document.getElementById("storefrontRetryBtn")?.addEventListener("click", () => {
    window.location.reload();
  });

  function showConnectionBanner(message) {
    if (!connectionBanner) return;
    if (connectionText) {
      connectionText.textContent = message || "Couldn't load data. Please check your internet connection and try again.";
    }
    connectionBanner.hidden = false;
  }

  function hideConnectionBanner() {
    if (connectionBanner) connectionBanner.hidden = true;
  }

  let lastSessionError = "";

  async function fetchCustomerSession() {
    lastSessionError = "";
    try {
      const res = await fetch("/api/v1/auth/me", { credentials: "include" });
      if (!res.ok) {
        if (res.status === 403) {
          const errData = await res.json().catch(() => ({}));
          lastSessionError = errData.error || "Your account has been suspended. Please contact us.";
        }
        return null;
      }
      const data = await res.json();
      return data.user?.role === "customer" ? data.user : null;
    } catch (_err) {
      return null;
    }
  }

  function openCustomerAuthPage(mode = "login", options = {}) {
    const basePage = mode === "register" ? "html/register.html" : "html/login.html";
    const params = new URLSearchParams();
    if (options?.nextHash && /^#(?:[A-Za-z0-9_-]+|(?:checkout|package)\/[A-Za-z0-9._~-]+)$/.test(String(options.nextHash))) {
      params.set("next", String(options.nextHash));
    } else if (!options?.stayOnView) {
      params.set("next", "profile");
    } else if (window.location.hash && /^#(?:[A-Za-z0-9_-]+|(?:checkout|package)\/[A-Za-z0-9._~-]+)$/.test(window.location.hash)) {
      params.set("next", window.location.hash);
    }
    if (options?.statusMessage) {
      params.set("status", String(options.statusMessage));
    }
    const queryStr = params.toString();
    window.location.href = queryStr ? `${basePage}?${queryStr}` : basePage;
  }

  let bootStorefrontDataPromise = null;
  async function ensureBootStorefrontData() {
    if (window.storefrontData && Array.isArray(window.storefrontData.products) && window.storefrontData.customizationOptions) {
      return window.storefrontData;
    }
    if (bootStorefrontDataPromise) return bootStorefrontDataPromise;
    bootStorefrontDataPromise = (async () => {
      try {
        const [
          settings,
          categories,
          products,
          serviceCategories,
          services,
          reviews,
          customizationOptions,
          promotions,
          favorites
        ] = await Promise.all([
          window.storefrontApi.get("/api/storefront/settings").catch(() => ({})),
          window.storefrontApi.get("/api/storefront/categories").catch(() => []),
          window.storefrontApi.get("/api/storefront/products").catch(() => []),
          window.storefrontApi.get("/api/storefront/service-categories").catch(() => []),
          window.storefrontApi.get("/api/storefront/services").catch(() => []),
          window.storefrontApi.get("/api/storefront/reviews").catch(() => []),
          window.storefrontApi.get("/api/storefront/customization-options").catch(() => ({})),
          window.storefrontApi.get("/api/storefront/promotions").catch(() => []),
          window.storefrontApi.get("/api/storefront/favorites").catch(() => [])
        ]);
        const nextData = {
          ...(window.storefrontData || {}),
          settings: settings || {},
          heroSlides: settings?.heroSlides || window.storefrontData?.heroSlides || [],
          categories: Array.isArray(categories) ? categories : [],
          products: Array.isArray(products) ? products : [],
          serviceCategories: Array.isArray(serviceCategories) ? serviceCategories : [],
          services: Array.isArray(services) ? services : [],
          reviews: Array.isArray(reviews) ? reviews : [],
          branches: Array.isArray(settings?.branches) ? settings.branches : (window.storefrontData?.branches || []),
          customizationOptions: customizationOptions || {},
          promotions: Array.isArray(promotions) ? promotions : [],
          favorites: Array.isArray(favorites) ? favorites : []
        };
        window.storefrontData = nextData;
        return nextData;
      } finally {
        bootStorefrontDataPromise = null;
      }
    })();
    return bootStorefrontDataPromise;
  }

  function ensureCoreStorefrontFavorites() {
    if (window.storefrontFavorites && typeof window.storefrontFavorites.isFavorite === "function") {
      return window.storefrontFavorites;
    }
    const favoritesStorageKey = "angeliz_header_favorites";
    let fallbackFavs = Array.isArray(window.storefrontData?.favorites)
      ? [...window.storefrontData.favorites]
      : [];
    const syncBadge = () => {
      const badge = document.getElementById("favCount");
      if (!badge) return;
      const loggedIn = Boolean(window.angelizAuthenticatedCustomer);
      const count = loggedIn ? fallbackFavs.length : 0;
      badge.textContent = String(count);
      badge.hidden = !loggedIn || count === 0;
    };
    const coreManager = {
      isFavorite(productId) {
        if (Array.isArray(window.storefrontData?.favorites)) {
          fallbackFavs = [...window.storefrontData.favorites];
        }
        return fallbackFavs.includes(productId);
      },
      toggle(productId) {
        if (!window.angelizAuthenticatedCustomer) {
          openCustomerAuthPage("login", { stayOnView: true, statusMessage: "Please sign in to save favorite treats." });
          return false;
        }
        const prev = [...fallbackFavs];
        fallbackFavs = fallbackFavs.includes(productId)
          ? fallbackFavs.filter(id => id !== productId)
          : [...fallbackFavs, productId];
        if (window.storefrontData) window.storefrontData.favorites = [...fallbackFavs];
        syncBadge();
        document.dispatchEvent(new CustomEvent("storefront:favorites-changed", { detail: { favorites: [...fallbackFavs] } }));
        window.storefrontApi.post("/api/storefront/favorites", { productIds: [...fallbackFavs] })
          .then(saved => {
            fallbackFavs = Array.isArray(saved) ? saved : (Array.isArray(saved?.productIds) ? saved.productIds : fallbackFavs);
            if (window.storefrontData) window.storefrontData.favorites = [...fallbackFavs];
            try { localStorage.setItem(favoritesStorageKey, JSON.stringify(fallbackFavs)); } catch (_e) {}
            syncBadge();
            document.dispatchEvent(new CustomEvent("storefront:favorites-changed", { detail: { favorites: [...fallbackFavs] } }));
          })
          .catch(() => {
            fallbackFavs = prev;
            if (window.storefrontData) window.storefrontData.favorites = [...fallbackFavs];
            syncBadge();
            document.dispatchEvent(new CustomEvent("storefront:favorites-changed", { detail: { favorites: [...fallbackFavs] } }));
          });
        return fallbackFavs.includes(productId);
      }
    };
    window.storefrontFavorites = coreManager;
    syncBadge();
    return coreManager;
  }

  window.angelizOpenCustomerAuth = openCustomerAuthPage;
  window.angelizFetchCustomerSession = fetchCustomerSession;

  (function bindCoreHeaderControls() {
    if (window.__storefrontCoreHeaderBound) return;
    window.__storefrontCoreHeaderBound = true;

    const navHeader = document.querySelector(".navbar");
    const navMenu = document.getElementById("navMenu");
    const navToggle = document.getElementById("navToggle");
    const navSearchBox = document.getElementById("navSearchBox");
    const navSearchToggle = document.getElementById("navSearchToggle");
    const headerSearch = document.getElementById("headerSearch");
    const searchResults = document.getElementById("searchResults");
    const favoritesTrigger = document.getElementById("navFavIcon");
    const favoritesOverlay = document.getElementById("favOverlay");
    const favoritesList = document.getElementById("favItemsList");
    const favoritesBadge = document.getElementById("favCount");

    function setNavOpen(isOpen) {
      if (!navMenu || !navToggle) return;
      navMenu.classList.toggle("is-open", isOpen);
      navToggle.setAttribute("aria-expanded", String(isOpen));
      navToggle.setAttribute("aria-label", isOpen ? "Close navigation menu" : "Open navigation menu");
      const icon = navToggle.querySelector("i");
      if (icon) icon.className = isOpen ? "fa-solid fa-xmark" : "fa-solid fa-bars";
    }

    function closeSearch(restoreFocus = false) {
      if (!navSearchBox || !navSearchBox.classList.contains("is-open")) return;
      navSearchBox.classList.remove("is-open");
      navSearchToggle?.setAttribute("aria-expanded", "false");
      navSearchToggle?.setAttribute("aria-label", "Open search");
      navHeader?.classList.remove("search-expanded");
      if (searchResults) searchResults.hidden = true;
      if (restoreFocus) navSearchToggle?.focus();
    }

    function renderFallbackSearch() {
      if (window.__storefrontInteractionsLoaded) return;
      if (!headerSearch || !searchResults) return;
      const q = headerSearch.value.trim().toLowerCase();
      if (!q) {
        searchResults.hidden = true;
        return;
      }
      const products = window.storefrontData?.products || [];
      const services = window.storefrontData?.services || [];
      const productMatches = products.filter(p => (
        `${p.name || ""} ${p.category || ""} ${p.subCategory || ""} ${p.details?.description || ""}`.toLowerCase().includes(q)
      ));
      const packageMatches = services.filter(s => {
        const incText = Array.isArray(s.inclusions)
          ? s.inclusions.map(inc => (typeof inc === "string" ? inc : inc?.name || "")).join(" ")
          : "";
        return `${s.title || ""} ${s.categoryLabel || s.category || ""} ${s.description || ""} ${s.pax || ""} ${incText}`
          .toLowerCase()
          .includes(q);
      });
      searchResults.hidden = false;
      const totalMatches = productMatches.length + packageMatches.length;
      searchResults.classList.toggle("is-message", totalMatches === 0);
      if (!totalMatches) {
        searchResults.textContent = (products.length || services.length) ? "No matching treats or packages found." : "Catalog is unavailable right now.";
        return;
      }
      searchResults.replaceChildren();
      productMatches.forEach(p => {
        const row = document.createElement("div");
        row.className = "search-result";
        row.setAttribute("role", "listitem");
        const a = document.createElement("a");
        a.className = "search-result-details";
        a.href = "#menu";
        a.dataset.viewProduct = p.id;
        const strong = document.createElement("strong");
        strong.textContent = p.name;
        const span = document.createElement("span");
        span.textContent = `${p.category} · ${p.price}`;
        a.append(strong, span);
        row.append(a);
        searchResults.append(row);
      });
      packageMatches.forEach(s => {
        const row = document.createElement("div");
        row.className = "search-result";
        row.setAttribute("role", "listitem");
        const a = document.createElement("a");
        a.className = "search-result-details";
        a.href = "#services";
        a.dataset.viewPackage = s.id;
        const strong = document.createElement("strong");
        strong.textContent = s.pax ? `${s.title} · ${/\bpax\b/i.test(String(s.pax)) ? s.pax : `${s.pax} pax`}` : s.title;
        const span = document.createElement("span");
        span.textContent = `${s.categoryLabel || s.category || "Package"} · ${s.price || "Price to be confirmed"}`;
        a.append(strong, span);
        row.append(a);
        searchResults.append(row);
      });
    }

    function openFavPanel() {
      if (!favoritesOverlay || !favoritesTrigger) return;
      if (!window.__storefrontInteractionsLoaded && favoritesList && !favoritesList.children.length) {
        favoritesList.innerHTML = '<div class="favorites-empty"><i class="fa-regular fa-heart" aria-hidden="true"></i><strong>No favorites yet</strong><span>Save a treat you love and it will appear here.</span></div>';
        if (favoritesBadge) {
          favoritesBadge.textContent = "0";
          favoritesBadge.hidden = true;
        }
      }
      favoritesOverlay.classList.add("is-open");
      favoritesOverlay.setAttribute("aria-hidden", "false");
      favoritesTrigger.setAttribute("aria-expanded", "true");
      document.body.classList.add("panel-open");
      favoritesOverlay.querySelector("[data-close-panel]")?.focus();
    }

    function closeFavPanel() {
      if (!favoritesOverlay) return;
      favoritesOverlay.classList.remove("is-open");
      favoritesOverlay.setAttribute("aria-hidden", "true");
      favoritesTrigger?.setAttribute("aria-expanded", "false");
      if (!document.querySelector(".panel-overlay.is-open")) {
        document.body.classList.remove("panel-open");
      }
    }

    window.__angelizCloseHeaderPanels = function (exceptPanel) {
      closeAllDropdowns();
      setNavOpen(false);
      if (exceptPanel !== navSearchBox) closeSearch();
      if (exceptPanel !== favoritesOverlay) closeFavPanel();
      const msgEl = document.getElementById("msgOverlay");
      if (msgEl && exceptPanel !== msgEl) {
        msgEl.classList.remove("is-open");
        msgEl.setAttribute("aria-hidden", "true");
        document.getElementById("navMsgIcon")?.setAttribute("aria-expanded", "false");
      }
      if (!document.querySelector(".panel-overlay.is-open")) {
        document.body.classList.remove("panel-open");
      }
    };

    navToggle?.addEventListener("click", () => {
      const opening = !navMenu?.classList.contains("is-open");
      if (opening) {
        window.__angelizCloseHeaderPanels();
      }
      setNavOpen(Boolean(opening));
    });

    const navDropdowns = [...(navMenu?.querySelectorAll(".nav-dropdown") || [])];
    function setDropdownOpen(dropdown, isOpen) {
      dropdown.classList.toggle("is-open", isOpen);
      dropdown.querySelector(".nav-dropdown-toggle")?.setAttribute("aria-expanded", String(isOpen));
    }
    function closeAllDropdowns(except) {
      navDropdowns.forEach(dd => { if (dd !== except) setDropdownOpen(dd, false); });
    }
    const canHover = () => window.matchMedia("(hover: hover) and (min-width: 961px)").matches;
    navDropdowns.forEach(dropdown => {
      const toggle = dropdown.querySelector(".nav-dropdown-toggle");
      toggle?.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        const willOpen = !dropdown.classList.contains("is-open");
        closeAllDropdowns(dropdown);
        setDropdownOpen(dropdown, willOpen);
      });
      dropdown.addEventListener("mouseenter", () => {
        if (!canHover()) return;
        closeAllDropdowns(dropdown);
        setDropdownOpen(dropdown, true);
      });
      dropdown.addEventListener("mouseleave", () => {
        if (!canHover()) return;
        setDropdownOpen(dropdown, false);
      });
      dropdown.addEventListener("focusout", event => {
        if (event.relatedTarget instanceof Node && dropdown.contains(event.relatedTarget)) return;
        setDropdownOpen(dropdown, false);
      });
    });
    window.__angelizCloseNavDropdowns = () => closeAllDropdowns();

    navMenu?.querySelectorAll("a.nav-link[href]").forEach(link => {
      link.addEventListener("click", () => {
        closeAllDropdowns();
        setNavOpen(false);
        if (link.classList.contains("nav-sublink")) link.blur();
      });
    });
    document.addEventListener("keydown", event => {
      if (event.key === "Escape") closeAllDropdowns();
    });

    navSearchToggle?.addEventListener("click", event => {
      event.stopPropagation();
      if (!navSearchBox) return;
      if (navSearchBox.classList.contains("is-open")) {
        closeSearch();
        return;
      }
      window.__angelizCloseHeaderPanels?.(navSearchBox);
      navSearchBox.classList.add("is-open");
      navSearchToggle.setAttribute("aria-expanded", "true");
      navSearchToggle.setAttribute("aria-label", "Close search");
      navHeader?.classList.add("search-expanded");
      setTimeout(() => headerSearch?.focus(), 0);
      renderFallbackSearch();
    });

    headerSearch?.addEventListener("input", renderFallbackSearch);
    searchResults?.addEventListener("click", event => {
      if (window.__storefrontInteractionsLoaded) return;
      if (!(event.target instanceof Element)) return;
      const pkgLink = event.target.closest("a[data-view-package]");
      if (pkgLink) {
        const packageOffering = (window.storefrontData?.services || []).find(item => item.id === pkgLink.dataset.viewPackage);
        if (!packageOffering) return;
        event.preventDefault();
        event.stopPropagation();
        closeSearch();
        const rawImg = String(packageOffering.image || "").trim();
        const imgUrl = /^(https?:\/\/|\/|data:image\/)/i.test(rawImg)
          ? rawImg
          : new URL(`../assets/${rawImg || "brand-logo.jpg"}`, document.baseURI).href;
        document.dispatchEvent(new CustomEvent("storefront:show-service-package", {
          detail: { packageOffering, imageUrl: imgUrl, products: window.storefrontData?.products || [] }
        }));
        return;
      }
      const link = event.target.closest("a[data-view-product]");
      if (!link) return;
      const product = (window.storefrontData?.products || []).find(item => item.id === link.dataset.viewProduct);
      if (!product) return;
      event.preventDefault();
      event.stopPropagation();
      closeSearch();
      const rawImg = String(product.image || "").trim();
      const imgUrl = /^(https?:\/\/|\/|data:image\/)/i.test(rawImg)
        ? rawImg
        : new URL(`../assets/${rawImg || "brand-logo.jpg"}`, document.baseURI).href;
      document.dispatchEvent(new CustomEvent("storefront:show-product-detail", {
        detail: { product, imageUrl: imgUrl }
      }));
    });
    headerSearch?.addEventListener("keydown", event => {
      if (event.key !== "Escape") return;
      headerSearch.value = "";
      if (searchResults) searchResults.hidden = true;
      closeSearch(true);
    });

    navSearchBox?.addEventListener("focusout", event => {
      if (!navSearchBox.classList.contains("is-open")) return;
      if (event.relatedTarget instanceof Node && !navSearchBox.contains(event.relatedTarget)) {
        closeSearch();
      }
    });

    document.addEventListener("keydown", event => {
      if (event.key !== "Escape") return;
      if (favoritesOverlay?.classList.contains("is-open")) {
        closeFavPanel();
        favoritesTrigger?.focus();
      }
      const msgEl = document.getElementById("msgOverlay");
      if (msgEl?.classList.contains("is-open")) {
        closeMsgPanel();
        document.getElementById("navMsgIcon")?.focus();
      }
    });

    document.addEventListener("pointerdown", event => {
      if (navSearchBox?.classList.contains("is-open") && !navSearchBox.contains(event.target)) {
        closeSearch();
      }
      if (navMenu?.classList.contains("is-open") && !navHeader?.contains(event.target)) {
        setNavOpen(false);
      }
      if (!navMenu?.contains(event.target)) {
        navDropdowns.forEach(dd => setDropdownOpen(dd, false));
      }
    });

    favoritesTrigger?.addEventListener("click", () => {
      window.__angelizCloseHeaderPanels?.(favoritesOverlay);
      if (!window.__storefrontInteractionsLoaded) {
        if (favoritesOverlay?.classList.contains("is-open")) closeFavPanel();
        else openFavPanel();
      }
    });

    favoritesOverlay?.addEventListener("click", event => {
      if (window.__storefrontInteractionsLoaded) return;
      if (
        event.target === favoritesOverlay
        || event.target.closest("[data-close-panel]")
        || event.target.closest('a[href^="#"]')
      ) {
        closeFavPanel();
      }
    });

    profileTrigger.addEventListener("click", () => {
      window.__angelizCloseHeaderPanels?.();
      const pendingKey = window.__angelizPendingOrderUpdateKey || "";
      document.dispatchEvent(new CustomEvent("storefront:show-profile", {
        detail: pendingKey ? { focusOrderKey: pendingKey, forceOpen: true } : undefined
      }));
    });

    const firstNameEl = document.getElementById("profileFirstName");
    const profileUserIconEl = document.getElementById("profileUserIcon");
    const profileInitialEl = document.getElementById("profileInitial");
    const updateBadgeEl = document.getElementById("profileUpdateBadge");
    const SEEN_UPDATES_KEY = "angeliz_seen_order_updates_v1";

    function buildOrderUpdateSig(o) {
      return [
        o.status || "",
        o.productionStatus || "",
        o.paymentStatus || "",
        o.totalAmount ?? o.numericTotal ?? o.total ?? "",
        o.estimatedArrivalTime || "",
        o.priceChangeNote || ""
      ].join("|");
    }

    function readSeenSnapshot() {
      try {
        const parsed = JSON.parse(localStorage.getItem(SEEN_UPDATES_KEY) || "null");
        return parsed && typeof parsed === "object" ? parsed : null;
      } catch (_e) {
        return null;
      }
    }

    window.__angelizMarkProfileUpdatesSeen = function (ordersList) {
      if (!Array.isArray(ordersList)) return;
      const snap = {};
      ordersList.forEach(o => {
        snap[`${o.bookingOnly ? "b" : "o"}-${o.id}`] = buildOrderUpdateSig(o);
      });
      try { localStorage.setItem(SEEN_UPDATES_KEY, JSON.stringify(snap)); } catch (_e) {}
      window.__angelizPendingOrderUpdateKey = "";
      if (updateBadgeEl) {
        updateBadgeEl.textContent = "0";
        updateBadgeEl.hidden = true;
      }
    };

    async function syncHeaderCustomerState() {
      const user = await fetchCustomerSession();
      window.angelizAuthenticatedCustomer = user;
      if (firstNameEl) {
        firstNameEl.textContent = "";
        firstNameEl.hidden = true;
      }
      const rawName = String(user?.name || user?.email || "").trim();
      const initial = user && rawName ? rawName.charAt(0).toUpperCase() : "";
      if (profileInitialEl && profileUserIconEl) {
        profileInitialEl.textContent = initial;
        profileInitialEl.hidden = !initial;
        profileUserIconEl.hidden = Boolean(initial);
      }
      if (typeof window.__angelizSyncFavBadge === "function") {
        window.__angelizSyncFavBadge();
      } else if (favoritesBadge && !user) {
        favoritesBadge.textContent = "0";
        favoritesBadge.hidden = true;
      }
      if (!user) {
        window.__angelizPendingOrderUpdateKey = "";
        if (updateBadgeEl) {
          updateBadgeEl.textContent = "0";
          updateBadgeEl.hidden = true;
        }
        return;
      }
      try {
        const orders = await window.storefrontApi.get("/api/storefront/orders");
        if (!Array.isArray(orders)) return;
        const seen = readSeenSnapshot();
        if (!seen) {
          window.__angelizMarkProfileUpdatesSeen(orders);
          return;
        }
        const changedKeys = [];
        orders.forEach(o => {
          const key = `${o.bookingOnly ? "b" : "o"}-${o.id}`;
          const sig = buildOrderUpdateSig(o);
          if (seen[key] && seen[key] !== sig) changedKeys.push(key);
        });
        window.__angelizPendingOrderUpdateKey = changedKeys[0] || "";
        if (updateBadgeEl) {
          updateBadgeEl.textContent = String(changedKeys.length);
          updateBadgeEl.hidden = changedKeys.length === 0;
        }
      } catch (_e) {}
    }

    window.angelizCheckOrderUpdates = syncHeaderCustomerState;
    syncHeaderCustomerState();
    document.addEventListener("storefront:auth-changed", syncHeaderCustomerState);
    document.addEventListener("customer:session-changed", syncHeaderCustomerState);

    const msgTrigger = document.getElementById("navMsgIcon");
    const msgBadge = document.getElementById("msgCount");
    const msgOverlay = document.getElementById("msgOverlay");
    const msgRecipientSelect = document.getElementById("sfMsgRecipientSelect");
    const msgThreadList = document.getElementById("sfMsgThreadList");
    const msgSendForm = document.getElementById("sfMsgSendForm");
    const msgInput = document.getElementById("sfMsgInput");
    let directMsgState = { branches: [], conversations: [] };

    function getMsgSeenStorageKey() {
      const uid = window.angelizAuthenticatedCustomer?.id;
      return uid ? `angeliz_sf_msg_seen_v1_${uid}` : "";
    }

    function readMsgSeenMap() {
      const key = getMsgSeenStorageKey();
      if (!key) return {};
      try {
        const parsed = JSON.parse(localStorage.getItem(key) || "{}");
        return parsed && typeof parsed === "object" ? parsed : {};
      } catch (_e) {
        return {};
      }
    }

    function writeMsgSeenMap(map) {
      const key = getMsgSeenStorageKey();
      if (!key) return;
      try { localStorage.setItem(key, JSON.stringify(map)); } catch (_e) {}
    }

    function msgTimestampMs(m) {
      const raw = m?.sentAt || m?.createdAt || "";
      const ts = raw ? new Date(raw).getTime() : 0;
      return Number.isFinite(ts) ? ts : 0;
    }

    function convThreadKey(conv) {
      return conv?.branchId == null ? "owner" : String(conv.branchId);
    }

    function countUnreadRepliesForConv(conv, seenMap) {
      const msgs = Array.isArray(conv?.messages) ? conv.messages : [];
      if (!msgs.length) return 0;
      const key = convThreadKey(conv);
      const seenTs = Number(seenMap[key] || 0);
      let lastCustomerTs = 0;
      msgs.forEach(m => {
        const dir = String(m.direction || "").toLowerCase();
        if (dir === "incoming" || dir === "in") {
          lastCustomerTs = Math.max(lastCustomerTs, msgTimestampMs(m));
        }
      });
      const cutoffTs = Math.max(seenTs, lastCustomerTs);
      let unread = 0;
      msgs.forEach(m => {
        const dir = String(m.direction || "").toLowerCase();
        const isAdminReply = dir === "out" || dir === "outgoing";
        if (isAdminReply && msgTimestampMs(m) > cutoffTs) {
          unread += 1;
        }
      });
      return unread;
    }

    function markThreadSeen(targetVal) {
      const targetBranchId = targetVal === "owner" ? null : Number(targetVal);
      const conv = (directMsgState.conversations || []).find(c =>
        targetBranchId === null ? (c.branchId == null) : (Number(c.branchId) === targetBranchId)
      );
      const msgs = Array.isArray(conv?.messages) ? conv.messages : [];
      let maxTs = Date.now();
      msgs.forEach(m => { maxTs = Math.max(maxTs, msgTimestampMs(m)); });
      const seenMap = readMsgSeenMap();
      seenMap[targetVal || "owner"] = maxTs;
      writeMsgSeenMap(seenMap);
      syncMsgBadge();
    }

    function syncMsgBadge() {
      if (!msgBadge) return;
      if (!window.angelizAuthenticatedCustomer) {
        msgBadge.textContent = "0";
        msgBadge.hidden = true;
        return;
      }
      const seenMap = readMsgSeenMap();
      let totalUnread = 0;
      (directMsgState.conversations || []).forEach(conv => {
        totalUnread += countUnreadRepliesForConv(conv, seenMap);
      });
      msgBadge.textContent = totalUnread > 99 ? "99+" : String(totalUnread);
      msgBadge.hidden = totalUnread === 0;
    }

    function closeMsgPanel() {
      if (!msgOverlay) return;
      msgOverlay.classList.remove("is-open");
      msgOverlay.setAttribute("aria-hidden", "true");
      msgTrigger?.setAttribute("aria-expanded", "false");
      if (!document.querySelector(".panel-overlay.is-open")) document.body.classList.remove("panel-open");
    }

    function renderDirectMsgThread() {
      if (!msgThreadList || !msgRecipientSelect) return;
      const targetVal = msgRecipientSelect.value || "owner";
      const targetBranchId = targetVal === "owner" ? null : Number(targetVal);
      const conv = (directMsgState.conversations || []).find(c =>
        targetBranchId === null ? (c.branchId == null) : (Number(c.branchId) === targetBranchId)
      );
      msgThreadList.replaceChildren();
      const msgs = Array.isArray(conv?.messages) ? conv.messages : [];
      if (!msgs.length) {
        const empty = document.createElement("p");
        empty.style.cssText = "font-size:0.86rem;color:#6b5058;";
        empty.textContent = `Start a conversation with ${(msgRecipientSelect.options[msgRecipientSelect.selectedIndex]?.textContent || "Owner").replace(/\s*\(\d+\s+new\)$/i, "")}.`;
        msgThreadList.append(empty);
        return;
      }
      msgs.forEach(m => {
        const dir = String(m.direction || "").toLowerCase();
        const isCustomer = dir === "incoming" || dir === "in";
        const bubble = document.createElement("div");
        bubble.style.cssText = isCustomer
          ? "align-self:flex-end;max-width:82%;padding:9px 12px;border-radius:12px 12px 2px 12px;background:#8c4e60;color:#fff;font-size:0.86rem;line-height:1.4;"
          : "align-self:flex-start;max-width:82%;padding:9px 12px;border-radius:12px 12px 12px 2px;background:#fdf0f3;border:1px solid #f5d5de;color:#3a2830;font-size:0.86rem;line-height:1.4;";
        bubble.textContent = m.content || "";
        msgThreadList.append(bubble);
      });
      msgThreadList.scrollTop = msgThreadList.scrollHeight;
      if (msgOverlay?.classList.contains("is-open")) {
        markThreadSeen(targetVal);
      }
    }

    function syncRecipientOptions(autoSelectUnread = false) {
      if (!msgRecipientSelect) return;
      const prev = msgRecipientSelect.value || "owner";
      const seenMap = readMsgSeenMap();
      const unreadByKey = {};
      (directMsgState.conversations || []).forEach(conv => {
        unreadByKey[convThreadKey(conv)] = countUnreadRepliesForConv(conv, seenMap);
      });
      msgRecipientSelect.replaceChildren();
      const ownerOpt = document.createElement("option");
      ownerOpt.value = "owner";
      ownerOpt.textContent = unreadByKey.owner ? `Owner (Main Cake Shop) (${unreadByKey.owner} new)` : "Owner (Main Cake Shop)";
      msgRecipientSelect.append(ownerOpt);
      directMsgState.branches.forEach(b => {
        const opt = document.createElement("option");
        const k = String(b.id);
        opt.value = k;
        opt.textContent = unreadByKey[k] ? `${b.name} (${unreadByKey[k]} new)` : b.name;
        msgRecipientSelect.append(opt);
      });
      let nextVal = [...msgRecipientSelect.options].some(o => o.value === prev) ? prev : "owner";
      if (autoSelectUnread && !unreadByKey[nextVal]) {
        const unreadKey = Object.keys(unreadByKey).find(k => unreadByKey[k] > 0);
        if (unreadKey && [...msgRecipientSelect.options].some(o => o.value === unreadKey)) {
          nextVal = unreadKey;
        }
      }
      msgRecipientSelect.value = nextVal;
    }

    async function loadDirectMessages(silent = false, { autoSelectUnread = false } = {}) {
      if (!window.angelizAuthenticatedCustomer) {
        directMsgState = { branches: [], conversations: [] };
        syncMsgBadge();
        return;
      }
      const isOpen = Boolean(msgOverlay?.classList.contains("is-open"));
      if (!silent && isOpen && msgThreadList) {
        msgThreadList.innerHTML = '<div class="sf-skeleton-card" aria-hidden="true" style="gap:8px;padding:12px;"><div class="sf-skel sf-skel-line" style="width:62%;height:14px;"></div><div class="sf-skel sf-skel-line" style="width:48%;height:14px;align-self:flex-end;"></div><div class="sf-skel sf-skel-line" style="width:70%;height:14px;"></div></div>';
      }
      try {
        const res = await fetch("/api/v1/customer/messages", { credentials: "include" });
        if (!res.ok) throw new Error("Could not load messages.");
        const data = await res.json();
        directMsgState = {
          branches: Array.isArray(data.branches) ? data.branches : [],
          conversations: Array.isArray(data.conversations) ? data.conversations : []
        };
        if (isOpen) {
          syncRecipientOptions(autoSelectUnread);
          renderDirectMsgThread();
          syncRecipientOptions(false);
        }
        syncMsgBadge();
      } catch (err) {
        if (isOpen && !silent && msgThreadList) {
          const errP = document.createElement("p");
          errP.style.cssText = "font-size:0.86rem;color:#b71c1c;";
          errP.textContent = err?.message || "Could not load messages.";
          msgThreadList.replaceChildren(errP);
        }
      }
    }

    msgTrigger?.addEventListener("click", async () => {
      if (msgOverlay?.classList.contains("is-open")) {
        closeMsgPanel();
        return;
      }
      window.__angelizCloseHeaderPanels?.(msgOverlay);
      const user = await fetchCustomerSession();
      if (!user) {
        openCustomerAuthPage("login", { stayOnView: true });
        return;
      }
      window.angelizAuthenticatedCustomer = user;
      if (!msgOverlay) return;
      msgOverlay.classList.add("is-open");
      msgOverlay.setAttribute("aria-hidden", "false");
      msgTrigger.setAttribute("aria-expanded", "true");
      document.body.classList.add("panel-open");
      loadDirectMessages(false, { autoSelectUnread: true });
      msgInput?.focus();
    });

    msgOverlay?.addEventListener("click", e => {
      if (e.target === msgOverlay || e.target.closest("[data-close-msg-panel]")) closeMsgPanel();
    });
    msgRecipientSelect?.addEventListener("change", () => {
      renderDirectMsgThread();
      syncRecipientOptions(false);
    });
    msgSendForm?.addEventListener("submit", async e => {
      e.preventDefault();
      const text = String(msgInput?.value || "").trim();
      if (!text) return;
      const submitBtn = msgSendForm.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = true;
      try {
        const csrfRes = await fetch("/api/v1/auth/csrf", { credentials: "include" });
        const csrfData = await csrfRes.json().catch(() => ({}));
        const rawTarget = msgRecipientSelect?.value || "owner";
        const res = await fetch("/api/v1/customer/messages", {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": csrfData.csrfToken || ""
          },
          body: JSON.stringify({
            branchId: rawTarget === "owner" ? null : Number(rawTarget),
            content: text
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || "Could not send message.");
        if (msgInput) msgInput.value = "";
        if (data.conversation) {
          const idx = directMsgState.conversations.findIndex(c => c.id === data.conversation.id);
          if (idx >= 0) directMsgState.conversations[idx] = data.conversation;
          else directMsgState.conversations.unshift(data.conversation);
        }
        renderDirectMsgThread();
      } catch (err) {
        if (msgThreadList) {
          const errNote = document.createElement("p");
          errNote.setAttribute("role", "alert");
          errNote.style.cssText = "font-size:0.84rem;color:#b71c1c;margin:4px 0;";
          errNote.textContent = err?.message || "Could not send message. Please try again.";
          msgThreadList.appendChild(errNote);
          msgThreadList.scrollTop = msgThreadList.scrollHeight;
        }
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });
      window.angelizRefreshCustomerMessages = () => loadDirectMessages(true);
      document.addEventListener("storefront:auth-changed", () => loadDirectMessages(true));
      document.addEventListener("customer:session-changed", () => loadDirectMessages(true));
      fetchCustomerSession().then(u => {
        if (u) {
          window.angelizAuthenticatedCustomer = u;
          loadDirectMessages(true);
        } else {
          syncMsgBadge();
        }
      }).catch(() => {});
    })();

  function syncViewUrl(hash, { stripPaymongo = false } = {}) {
    try {
      const url = new URL(window.location.href);
      if (stripPaymongo) {
        url.searchParams.delete("paymongo");
        url.searchParams.delete("provider");
        url.searchParams.delete("order_id");
        url.searchParams.delete("booking_id");
        url.searchParams.delete("session_id");
        url.searchParams.delete("entityType");
        url.searchParams.delete("entityId");
        url.searchParams.delete("stage");
      }
      if (hash) {
        url.hash = hash.startsWith("#") ? hash : `#${hash}`;
      }
      const nextUrl = `${url.pathname}${url.search}${url.hash}`;
      if (nextUrl !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
        window.history.replaceState(null, "", nextUrl);
      }
    } catch (_e) {}
  }

  const fragmentViews = {
    profile: {
      event: "storefront:show-profile",
      label: "the customer profile",
      fragment: { path: "html/profile.html", selector: "main#storefrontProfile" },
      stylesheet: { path: "css/profile.css", id: "storefrontProfileStylesheet" },
      script: {
        path: "js/profile.js",
        id: "storefrontProfileScript",
        initializer: "initializeProfileFragment"
      },
      errorMessage: "The customer profile could not be loaded. Please try again.",
      toggleToPrevious: true,
      backFallbackHash: "#home",
      homeNavigation: "restore",
      onEnter(root) {
        root.querySelector("h1")?.focus();
        profileTrigger.setAttribute("aria-expanded", "true");
        profileTrigger.setAttribute("aria-label", "Close customer profile");
        syncViewUrl("#profile");
      },
      onError: closeProfileTrigger,
      onLeave() {
        window.__angelizProfileAbort?.abort();
        closeProfileTrigger();
      }
    },
    "product-detail": {
      event: "storefront:show-product-detail",
      label: "the product details",
      fragment: { path: "html/product-detail.html", selector: "main#storefrontProductDetail" },
      stylesheet: { path: "css/product-detail.css", id: "storefrontProductDetailStylesheet" },
      script: {
        path: "js/product-detail.js",
        id: "storefrontProductDetailScript",
        initializer: "initializeProductDetailFragment"
      },
      errorMessage: "The product details could not be loaded. Please try again.",
      homeNavigation: "restore",
      backFallbackHash: "#menu",
      canOpen() {
        return true;
      },
      validate(detail) {
        if (!detail?.product || typeof detail.product.id !== "string" || !detail.product.details) {
          throw new TypeError("The selected product is missing static detail data.");
        }
        if (typeof detail.imageUrl !== "string" || !detail.imageUrl) {
          throw new TypeError("The selected product image is missing.");
        }
      },
      async initialize(root, detail) {
        await ensureBootStorefrontData();
        ensureCoreStorefrontFavorites();
        return window.initializeProductDetailFragment(root, detail.product, detail.imageUrl);
      },
      onEnter(_root, detail) {
        if (detail?.product?.id) {
          syncViewUrl(`#product/${encodeURIComponent(detail.product.id)}`, { stripPaymongo: true });
        }
      }
    },
    "customization-wizard": {
      event: "storefront:show-customization-wizard",
      label: "the cake customization wizard",
      fragment: { path: "html/customization.html", selector: "main#storefrontCustomizationWizard" },
      stylesheet: { path: "css/customization.css", id: "storefrontCustomizationStylesheet" },
      script: {
        path: "js/customization.js",
        id: "storefrontCustomizationScript",
        initializer: "initializeCustomizationWizard"
      },
      errorMessage: "The cake customization wizard could not be loaded. Please try again.",
      homeNavigation: "restore",
      backFallbackHash: "#customize",
      canOpen() {
        return true;
      },
      onEnter() {
        syncViewUrl("#custom-cake", { stripPaymongo: true });
      },
      async initialize(root) {
        await ensureBootStorefrontData();
        await window.initializeCustomizationWizard(root, {
          onPlaceOrder: async order => {
            const resolvedEmail = order.customerEmail || order.email || "";
            const design = await window.storefrontApi.post("/api/storefront/saved-designs", {
              name: order.designName || `${order.cakeShape || "Custom"} Cake`,
              email: resolvedEmail,
              selections: order.selections,
              referenceImages: order.referenceImages,
              dedication: order.dedication,
              notes: order.notes
            });
            const placedOrder = await window.storefrontApi.post("/api/storefront/orders", {
              ...order,
              type: "custom-cake",
              customerEmail: resolvedEmail,
              savedDesignId: design.id,
              referenceImages: order.referenceImages
            });
            return { ...placedOrder, savedDesign: design };
          }
        });
      }
    },
    "service-package": {
      event: "storefront:show-service-package",
      label: "the service package",
      fragment: { path: "html/service-package.html", selector: "main#storefrontServicePackage" },
      stylesheet: { path: "css/service-package.css", id: "storefrontServicePackageStylesheet" },
      script: {
        path: "js/service-package.js",
        id: "storefrontServicePackageScript",
        initializer: "initializeServicePackageFragment"
      },
      errorMessage: "The package details could not be loaded. Please try again.",
      homeNavigation: "restore",
      backFallbackHash: "#services",
      canOpen() {
        return true;
      },
      onEnter(_root, detail) {
        if (detail?.packageOffering?.id) {
          syncViewUrl(`#package/${encodeURIComponent(detail.packageOffering.id)}`, { stripPaymongo: true });
        }
      },
      validate(detail) {
        const offering = detail?.packageOffering;
        const hasProductItems = Array.isArray(offering?.itemIds) && offering.itemIds.length > 0;
        const hasFixedInclusions = Array.isArray(offering?.inclusions) && offering.inclusions.length > 0;
        if (
          !offering
          || typeof offering.id !== "string"
          || typeof offering.title !== "string"
          || (!hasProductItems && !hasFixedInclusions)
          || !Array.isArray(detail.products)
        ) {
          throw new TypeError("The selected package is missing static package data.");
        }
        if (typeof detail.imageUrl !== "string" || !detail.imageUrl) {
          throw new TypeError("The selected package image is missing.");
        }
      },
      initialize(root, detail) {
        window.initializeServicePackageFragment(
          root,
          detail.packageOffering,
          detail.products,
          detail.imageUrl,
          order => window.storefrontApi.post("/api/storefront/orders", {
            ...order,
            type: "package",
            packageId: detail.packageOffering.id,
            customerEmail: order.order?.customerEmail
          })
        );
      }
    },
    checkout: {
      event: "storefront:show-checkout",
      label: "checkout",
      fragment: { path: "html/checkout.html", selector: "main#storefrontCheckout" },
      stylesheet: { path: "css/checkout.css", id: "storefrontCheckoutStylesheet" },
      script: {
        path: "js/checkout.js",
        id: "storefrontCheckoutScript",
        initializer: "initializeCheckoutFragment"
      },
      errorMessage: "Checkout could not be loaded. Please try again.",
      homeNavigation: "restore",
      backFallbackHash: "#menu",
      canOpen() {
        return true;
      },
      onEnter(_root, detail) {
        if (detail?.product?.id) {
          syncViewUrl(`#checkout/${encodeURIComponent(detail.product.id)}`, { stripPaymongo: true });
        }
      },
      validate(detail) {
        if (!detail?.product || typeof detail.product.id !== "string" || typeof detail.product.name !== "string") {
          throw new TypeError("The selected product is missing checkout information.");
        }
        if (typeof detail.imageUrl !== "string" || !detail.imageUrl) {
          throw new TypeError("The selected product image is missing.");
        }
      },
      initialize(root, detail) {
        window.initializeCheckoutFragment(root, detail.product, detail.imageUrl, {
          onPlaceOrder: order => window.storefrontApi.post("/api/storefront/orders", {
            ...order,
            type: "product",
            productId: detail.product.id,
            customerEmail: order.customerEmail
          })
        });
      }
    }
  };

  let activeView = "home";
  let activeViewDetail = null;
  let homepageMain = null;
  let homepageInitialized = false;
  let homepageLoadPromise = null;
  let viewRequest = null;
  const viewHistory = [];
  const stylesheetPromises = new Map();
  const scriptPromises = new Map();

  function closeProfileTrigger() {
    profileTrigger.setAttribute("aria-expanded", "false");
    profileTrigger.setAttribute("aria-label", "Open customer profile");
  }

  function announceViewChange() {
    document.dispatchEvent(new CustomEvent("storefront:view-changed", {
      detail: { view: activeView }
    }));
  }

  async function fetchMain(path, selector) {
    const response = await fetch(path);
    if (!response.ok) throw new Error(`${path} request failed with status ${response.status}.`);

    const page = new DOMParser().parseFromString(await response.text(), "text/html");
    const main = page.querySelector(selector);
    if (!main) throw new Error(`${path} is missing ${selector}.`);

    return document.importNode(main, true);
  }

  function loadStylesheet(asset) {
    if (stylesheetPromises.has(asset.id)) return stylesheetPromises.get(asset.id);
    const existing = document.getElementById(asset.id);
    if (existing) return Promise.resolve(existing);

    const stylesheet = document.createElement("link");
    stylesheet.id = asset.id;
    stylesheet.rel = "stylesheet";
    stylesheet.href = asset.path;

    const request = new Promise((resolve, reject) => {
      stylesheet.addEventListener("load", () => resolve(stylesheet), { once: true });
      stylesheet.addEventListener("error", () => reject(new Error(`Could not load ${asset.path}.`)), { once: true });
      document.head.append(stylesheet);
    }).catch(error => {
      stylesheet.remove();
      stylesheetPromises.delete(asset.id);
      throw error;
    });

    stylesheetPromises.set(asset.id, request);
    return request;
  }

  function loadScript(asset) {
    if (typeof window[asset.initializer] === "function") return Promise.resolve();
    if (scriptPromises.has(asset.id)) return scriptPromises.get(asset.id);

    const script = document.createElement("script");
    script.id = asset.id;
    script.src = asset.path;
    const request = new Promise((resolve, reject) => {
      script.addEventListener("load", () => resolve(), { once: true });
      script.addEventListener("error", () => reject(new Error(`Could not load ${asset.path}.`)), { once: true });
      document.body.append(script);
    }).then(() => {
      if (typeof window[asset.initializer] !== "function") {
        throw new Error(`${asset.path} did not expose ${asset.initializer}.`);
      }
    }).catch(error => {
      script.remove();
      scriptPromises.delete(asset.id);
      throw error;
    });

    scriptPromises.set(asset.id, request);
    return request;
  }

  function showViewError(name, error) {
    const view = fragmentViews[name];
    console.error(`Could not display ${view.label}.`, error);
    activeView = "home";
    activeViewDetail = null;
    viewHistory.length = 0;
    mount.setAttribute("aria-busy", "false");
    if (homepageMain) mount.replaceChildren(homepageMain);
    announceViewChange();

    const status = document.createElement("p");
    status.setAttribute("role", "alert");
    status.textContent = view.errorMessage;
    mount.append(status);

    if (view.stylesheet) {
      document.getElementById(view.stylesheet.id)?.remove();
      stylesheetPromises.delete(view.stylesheet.id);
    }
    view.onError?.();
  }

  function createStorefrontHomeSkeleton() {
    const wrap = document.createElement("div");
    wrap.className = "sf-skeleton-page";
    wrap.setAttribute("aria-hidden", "true");
    wrap.innerHTML =
      '<div class="sf-skeleton-hero">' +
        '<div class="sf-skeleton-hero-copy">' +
          '<div class="sf-skel sf-skel-pill" style="width:140px;height:22px;"></div>' +
          '<div class="sf-skel sf-skel-line" style="width:82%;height:42px;"></div>' +
          '<div class="sf-skel sf-skel-line" style="width:65%;height:42px;"></div>' +
          '<div class="sf-skel sf-skel-line" style="width:90%;height:16px;margin-top:8px;"></div>' +
          '<div class="sf-skel sf-skel-line" style="width:72%;height:16px;"></div>' +
          '<div class="sf-skeleton-actions">' +
            '<div class="sf-skel sf-skel-pill" style="width:150px;height:44px;"></div>' +
            '<div class="sf-skel sf-skel-pill" style="width:140px;height:44px;"></div>' +
          '</div>' +
        '</div>' +
        '<div class="sf-skel sf-skeleton-hero-media"></div>' +
      '</div>' +
      '<div class="sf-skeleton-section">' +
        '<div class="sf-skel sf-skel-line" style="width:220px;height:28px;margin:0 auto 22px;"></div>' +
        '<div class="sf-skeleton-grid">' +
          '<div class="sf-skeleton-card"><div class="sf-skel sf-skeleton-card-img"></div><div class="sf-skel sf-skel-line" style="width:72%;height:18px;"></div><div class="sf-skel sf-skel-line" style="width:92%;height:13px;"></div><div class="sf-skel sf-skel-line" style="width:45%;height:16px;"></div></div>' +
          '<div class="sf-skeleton-card"><div class="sf-skel sf-skeleton-card-img"></div><div class="sf-skel sf-skel-line" style="width:68%;height:18px;"></div><div class="sf-skel sf-skel-line" style="width:88%;height:13px;"></div><div class="sf-skel sf-skel-line" style="width:42%;height:16px;"></div></div>' +
          '<div class="sf-skeleton-card"><div class="sf-skel sf-skeleton-card-img"></div><div class="sf-skel sf-skel-line" style="width:74%;height:18px;"></div><div class="sf-skel sf-skel-line" style="width:84%;height:13px;"></div><div class="sf-skel sf-skel-line" style="width:48%;height:16px;"></div></div>' +
        '</div>' +
      '</div>';
    return wrap;
  }

  function createStorefrontViewSkeleton(name) {
    const wrap = document.createElement("div");
    wrap.className = "sf-skeleton-view";
    wrap.setAttribute("aria-hidden", "true");
    if (name === "profile") {
      wrap.innerHTML =
        '<div class="sf-skel sf-skel-pill" style="width:130px;height:36px;"></div>' +
        '<div style="display:grid;gap:16px;margin-top:16px;">' +
          '<div class="sf-skel" style="width:100%;height:120px;border-radius:16px;"></div>' +
          '<div class="sf-skel" style="width:100%;height:220px;border-radius:16px;"></div>' +
        '</div>';
      return wrap;
    }
    wrap.innerHTML =
      '<div class="sf-skel sf-skel-pill" style="width:110px;height:36px;"></div>' +
      '<div class="sf-skeleton-view-body">' +
        '<div class="sf-skel" style="width:100%;height:260px;border-radius:16px;"></div>' +
        '<div style="display:flex;flex-direction:column;gap:14px;">' +
          '<div class="sf-skel sf-skel-line" style="width:120px;height:14px;"></div>' +
          '<div class="sf-skel sf-skel-line" style="width:68%;height:34px;"></div>' +
          '<div class="sf-skel sf-skel-line" style="width:92%;height:16px;"></div>' +
          '<div class="sf-skel sf-skel-line" style="width:84%;height:16px;"></div>' +
          '<div class="sf-skel sf-skel-line" style="width:40%;height:24px;margin-top:8px;"></div>' +
          '<div class="sf-skel sf-skel-pill" style="width:180px;height:44px;margin-top:8px;"></div>' +
        '</div>' +
      '</div>';
    return wrap;
  }

  async function injectView(name, detail, recordHistory = true, token = navToken) {
    const view = fragmentViews[name];
    if (!view) throw new RangeError(`Unknown storefront view: ${name}`);

    try {
      view.validate?.(detail);
      mount.setAttribute("aria-busy", "true");
      mount.replaceChildren(createStorefrontViewSkeleton(name));
      window.scrollTo({ top: 0, behavior: "instant" });

      const assets = [
        fetchMain(view.fragment.path, view.fragment.selector),
        view.stylesheet ? loadStylesheet(view.stylesheet) : Promise.resolve(),
        view.script ? loadScript(view.script) : Promise.resolve()
      ];
      const [fragment] = await Promise.all(assets);
      if (token !== navToken) return;
      const previousView = {
        name: activeView,
        detail: activeViewDetail,
        hash: window.location.hash || "#home",
        scrollY: window.scrollY
      };
      fragmentViews[activeView]?.onLeave?.();
      mount.replaceChildren(fragment);
      window.scrollTo({ top: 0, behavior: "instant" });

      if (view.initialize) await view.initialize(fragment, detail);
      else if (view.script) await window[view.script.initializer](fragment, detail);
      if (token !== navToken) return;
      view.onEnter?.(fragment, detail);
      if (recordHistory) viewHistory.push(previousView);
      activeView = name;
      activeViewDetail = detail;
      mount.setAttribute("aria-busy", "false");
      announceViewChange();
    } catch (error) {
      if (token !== navToken) return;
      showViewError(name, error);
    }
  }

  let navToken = 0;

  async function loadHomepage(token, destinationHash = "", scrollY) {
    if (homepageMain && homepageInitialized) {
      if (token !== navToken) return;
      mount.replaceChildren(homepageMain);
      mount.setAttribute("aria-busy", "false");
      if (destinationHash) syncViewUrl(destinationHash);
      if (Number.isFinite(scrollY)) {
        window.scrollTo({ top: scrollY, behavior: "instant" });
      } else if (destinationHash) {
        document.getElementById(destinationHash.slice(1))?.scrollIntoView();
      }
      announceViewChange();
      return;
    }

    mount.setAttribute("aria-busy", "true");
    mount.replaceChildren(createStorefrontHomeSkeleton());

    if (!homepageLoadPromise) {
      homepageLoadPromise = (async () => {
        if (!homepageMain) {
          homepageMain = await fetchMain("html/homepage.html", "main#storefrontHome");
        }
        const [settings, categories, products, services, serviceCategories, gallery, feedbacks, location, locations, about, contact, paymentMethods, favorites, customizationOptions, promotions] = await Promise.all([
          "/api/storefront/settings",
          "/api/storefront/categories",
          "/api/storefront/products",
          "/api/storefront/services",
          "/api/storefront/service-categories",
          "/api/storefront/gallery",
          "/api/storefront/reviews",
          "/api/storefront/location",
          "/api/storefront/locations",
          "/api/storefront/about",
          "/api/storefront/contact",
          "/api/storefront/payment-methods",
          "/api/storefront/favorites",
          "/api/storefront/customization-options",
          "/api/storefront/promotions"
        ].map(path => window.storefrontApi.get(path)));

        const dbCategories = Array.isArray(categories) && categories.length
          ? categories.map(cat => ({
              id: cat.id,
              label: cat.label || cat.name || "Menu",
              productCategories: Array.isArray(cat.productCategories) && cat.productCategories.length
                ? cat.productCategories
                : [cat.label || cat.name || "Menu"]
            }))
          : [];
        const mergedProducts = Array.isArray(products) ? products : [];

        window.storefrontData = {
          settings,
          heroSlides: settings.heroSlides,
          categories: dbCategories,
          products: mergedProducts,
          services,
          serviceCategories,
          gallery,
          feedbacks,
          location,
          locations,
          about,
          contact,
          paymentMethods,
          favorites,
          customizationOptions,
          promotions: Array.isArray(promotions) ? promotions : []
        };
      })().catch(err => {
        homepageLoadPromise = null;
        throw err;
      });
    }

    try {
      await homepageLoadPromise;
      if (token !== navToken) return;
      mount.replaceChildren(homepageMain);
      hideConnectionBanner();
      if (!homepageInitialized) {
        const script = document.createElement("script");
        script.id = "storefrontInteractionsScript";
        script.src = "index.js";
        await new Promise((resolve, reject) => {
          script.addEventListener("load", resolve, { once: true });
          script.addEventListener("error", () => reject(new Error("Could not load index.js.")), { once: true });
          document.body.append(script);
        });
        homepageInitialized = true;
      }
      if (token !== navToken) return;
      mount.setAttribute("aria-busy", "false");
      if (destinationHash) syncViewUrl(destinationHash);
      if (Number.isFinite(scrollY)) {
        window.scrollTo({ top: scrollY, behavior: "instant" });
      } else if (destinationHash) {
        document.getElementById(destinationHash.slice(1))?.scrollIntoView();
      }
      announceViewChange();
    } catch (error) {
      if (token !== navToken) return;
      console.error("Could not load storefront homepage.", error);
      mount.setAttribute("aria-busy", "false");
      showConnectionBanner(error?.message || "Couldn't load data. Please check your internet connection and try again.");
    }
  }

  function restoreHomepage(hash, scrollY) {
    const token = ++navToken;
    viewRequest = null;
    fragmentViews[activeView]?.onLeave?.();
    activeView = "home";
    activeViewDetail = null;
    viewHistory.length = 0;
    const destinationHash = hash || "#home";
    if (!homepageMain || !homepageInitialized) {
      loadHomepage(token, destinationHash, scrollY);
      return;
    }
    mount.replaceChildren(homepageMain);
    mount.setAttribute("aria-busy", "false");
    syncViewUrl(destinationHash, { stripPaymongo: true });
    if (Number.isFinite(scrollY)) {
      window.scrollTo({ top: scrollY, behavior: "instant" });
    } else {
      document.getElementById(destinationHash.slice(1))?.scrollIntoView();
    }
    announceViewChange();
  }

  function restorePreviousView(fallbackHash) {
    if (viewRequest) return;
    const previousView = viewHistory.pop();
    if (!previousView || previousView.name === "home") {
      restoreHomepage(previousView?.hash || fallbackHash, previousView?.scrollY);
      return;
    }

    const token = ++navToken;
    viewRequest = injectView(previousView.name, previousView.detail, false, token).finally(() => {
      if (token === navToken) viewRequest = null;
    });
  }

  Object.entries(fragmentViews).forEach(([name, view]) => {
    document.addEventListener(view.event, async event => {
      if (viewRequest) return;
      const token = ++navToken;
      if ((name === "profile" || name === "customization-wizard" || name === "checkout" || name === "service-package") && activeView !== name) {
        viewRequest = Promise.resolve();
        const authUser = await fetchCustomerSession();
        if (token !== navToken) return;
        window.angelizAuthenticatedCustomer = authUser;
        if (!authUser && !event.detail?.allowPreview) {
          viewRequest = null;
          openCustomerAuthPage("login", {
            ...(name === "customization-wizard" ? { nextHash: "#custom-cake" } : {}),
            ...(name === "checkout" && event.detail?.product?.id
              ? { nextHash: `#checkout/${encodeURIComponent(String(event.detail.product.id))}` }
              : {}),
            ...(name === "service-package" && event.detail?.packageOffering?.id
              ? { nextHash: `#package/${encodeURIComponent(String(event.detail.packageOffering.id))}` }
              : {}),
            statusMessage: name === "customization-wizard"
              ? "Please sign in to create a custom cake."
              : name === "checkout"
                ? (lastSessionError || "Please sign in to book this product.")
                : name === "service-package"
                  ? (lastSessionError || "Please sign in to book this package.")
                : (lastSessionError || "")
          });
          return;
        }
        viewRequest = null;
      }
      if (view.toggleToPrevious && activeView === name) {
        if (event.detail?.forceOpen) return;
        restorePreviousView(view.backFallbackHash);
        return;
      }
      if (view.canOpen && !view.canOpen(activeView, event.detail)) return;
      if (viewRequest) return;

      viewRequest = injectView(name, event.detail, true, token).finally(() => {
        if (token === navToken) viewRequest = null;
      });
    });
  });

  document.addEventListener("click", event => {
    if (!(event.target instanceof Element)) return;
    const customizeButton = event.target.closest("#startCustomizingBtn");
    if (customizeButton) {
      event.preventDefault();
      document.dispatchEvent(new CustomEvent("storefront:show-customization-wizard"));
      return;
    }
    if (activeView === "home") return;
    const view = fragmentViews[activeView];
    const backLink = event.target.closest("[data-storefront-back]");
    if (backLink) {
      event.preventDefault();
      restorePreviousView(view.backFallbackHash || "#home");
      return;
    }
    const hashLink = event.target.closest('a[href^="#"]');
    const destinationHash = hashLink?.getAttribute("href");
    if (!destinationHash) return;

    event.preventDefault();
    if (destinationHash === "#profile") {
      document.dispatchEvent(new CustomEvent("storefront:show-profile", { detail: { trigger: hashLink } }));
      return;
    }
    if (view.homeNavigation === "restore") {
      restoreHomepage(destinationHash);
    } else {
      window.location.href = `index.html${destinationHash}`;
    }
  });

  const initialParams = new URLSearchParams(window.location.search);
  const initialHash = String(window.location.hash || "").trim();
  const resolveBootImageUrl = rawImg => {
    const s = String(rawImg || "").trim();
    if (!s) return new URL("../assets/brand-logo.jpg", document.baseURI).href;
    if (/^(https?:\/\/|\/|data:image\/)/i.test(s)) return s;
    return new URL(`../assets/${s.replace(/^\.\.\/assets\//, "")}`, document.baseURI).href;
  };
  function routeToHash(rawHash, { isInitial = false, forceProfile = false } = {}) {
    const hash = String(rawHash || "").trim();
    const goHome = fallbackHash => {
      if (isInitial) loadHomepage(navToken, fallbackHash || "");
      else restoreHomepage(fallbackHash || "#home");
    };
    if (hash === "#profile" || forceProfile) {
      if (!isInitial && activeView === "profile") return;
      ensureBootStorefrontData().then(() => ensureCoreStorefrontFavorites()).catch(() => {});
      document.dispatchEvent(new CustomEvent("storefront:show-profile", { detail: { forceOpen: true } }));
      return;
    }
    if (hash === "#custom-cake") {
      if (!isInitial && activeView === "customization-wizard") return;
      ensureBootStorefrontData().then(() => ensureCoreStorefrontFavorites()).catch(() => {});
      document.dispatchEvent(new CustomEvent("storefront:show-customization-wizard"));
      return;
    }
    if (/^#(product|checkout)\/(.+)$/i.test(hash)) {
      const [, routeKind, rawId] = hash.match(/^#(product|checkout)\/(.+)$/i);
      const targetId = decodeURIComponent(rawId);
      const targetView = routeKind.toLowerCase() === "checkout" ? "checkout" : "product-detail";
      if (!isInitial && activeView === targetView && String(activeViewDetail?.product?.id || "") === targetId) {
        return;
      }
      ensureBootStorefrontData()
        .then(data => {
          ensureCoreStorefrontFavorites();
          const list = Array.isArray(data?.products) ? data.products : [];
          const product = list.find(p => String(p.id) === targetId || String(p.sku || "") === targetId);
          if (!product) {
            goHome("#menu");
            return;
          }
          const evName = targetView === "checkout"
            ? "storefront:show-checkout"
            : "storefront:show-product-detail";
          document.dispatchEvent(new CustomEvent(evName, {
            detail: { product, imageUrl: resolveBootImageUrl(product.image) }
          }));
        })
        .catch(() => goHome("#menu"));
      return;
    }
    if (/^#package\/(.+)$/i.test(hash)) {
      const targetId = decodeURIComponent(hash.replace(/^#package\//i, ""));
      if (!isInitial && activeView === "service-package" && String(activeViewDetail?.packageOffering?.id || "") === targetId) {
        return;
      }
      ensureBootStorefrontData()
        .then(data => {
          ensureCoreStorefrontFavorites();
          const pkgList = Array.isArray(data?.services) ? data.services : [];
          const prodList = Array.isArray(data?.products) ? data.products : [];
          const packageOffering = pkgList.find(s => String(s.id) === targetId);
          if (!packageOffering) {
            goHome("#services");
            return;
          }
          document.dispatchEvent(new CustomEvent("storefront:show-service-package", {
            detail: {
              packageOffering,
              imageUrl: resolveBootImageUrl(packageOffering.image),
              products: prodList
            }
          }));
        })
        .catch(() => goHome("#services"));
      return;
    }
    if (isInitial) {
      loadHomepage(navToken, hash || "");
    } else if (activeView !== "home") {
      restoreHomepage(hash || "#home");
    } else if (hash.length > 1) {
      document.getElementById(hash.slice(1))?.scrollIntoView();
    }
  }
  routeToHash(initialHash, { isInitial: true, forceProfile: initialParams.has("paymongo") });
  window.addEventListener("hashchange", () => {
    routeToHash(window.location.hash, { isInitial: false });
  });

  let storefrontPollInFlight = false;
  let lastCatalogVersion = "";
  let catalogPollCounter = 0;

  async function syncStorefrontCatalogLive(nextVersion) {
    if (!window.storefrontApi?.refreshCatalog) return;
    await window.storefrontApi.refreshCatalog(nextVersion);
    const [
      settings,
      categories,
      products,
      services,
      serviceCategories,
      gallery,
      feedbacks,
      location,
      locations,
      about,
      contact,
      customizationOptions,
      promotions
    ] = await Promise.all([
      "/api/storefront/settings",
      "/api/storefront/categories",
      "/api/storefront/products",
      "/api/storefront/services",
      "/api/storefront/service-categories",
      "/api/storefront/gallery",
      "/api/storefront/reviews",
      "/api/storefront/location",
      "/api/storefront/locations",
      "/api/storefront/about",
      "/api/storefront/contact",
      "/api/storefront/customization-options",
      "/api/storefront/promotions"
    ].map(path => window.storefrontApi.get(path)));
    const dbCategories = Array.isArray(categories) && categories.length
      ? categories.map(cat => ({
          id: cat.id,
          label: cat.label || cat.name || "Menu",
          productCategories: Array.isArray(cat.productCategories) && cat.productCategories.length
            ? cat.productCategories
            : [cat.label || cat.name || "Menu"]
        }))
      : [];
    const nextData = {
      ...(window.storefrontData || {}),
      settings,
      heroSlides: settings?.heroSlides || window.storefrontData?.heroSlides || [],
      categories: dbCategories,
      products: Array.isArray(products) ? products : [],
      services: Array.isArray(services) ? services : [],
      serviceCategories: Array.isArray(serviceCategories) ? serviceCategories : [],
      gallery: Array.isArray(gallery) ? gallery : [],
      feedbacks: Array.isArray(feedbacks) ? feedbacks : [],
      location,
      locations,
      about,
      contact,
      customizationOptions: Array.isArray(customizationOptions) ? customizationOptions : [],
      promotions: Array.isArray(promotions) ? promotions : []
    };
    window.storefrontData = nextData;
    window.angelizApplyLiveCatalogUpdate?.(nextData);
    document.dispatchEvent(new CustomEvent("storefront:catalog-updated", { detail: { version: nextVersion, data: nextData } }));
  }

  window.setInterval(async () => {
    if (document.hidden || storefrontPollInFlight) return;
    const activeEl = document.activeElement;
    const isTyping = Boolean(activeEl && activeEl.matches && activeEl.matches("input, textarea, select"));
    const hasOpenDialog = Boolean(document.querySelector("dialog[open]"));
    storefrontPollInFlight = true;
    try {
      catalogPollCounter += 1;
      if (!isTyping && !hasOpenDialog && activeView !== "checkout" && typeof window.storefrontApi?.getCatalogVersion === "function") {
        const latestVersion = await window.storefrontApi.getCatalogVersion().catch(() => "");
        if (latestVersion) {
          if (!lastCatalogVersion) {
            lastCatalogVersion = latestVersion;
          } else if (latestVersion !== lastCatalogVersion) {
            lastCatalogVersion = latestVersion;
            await syncStorefrontCatalogLive(latestVersion).catch(() => {});
          }
        }
      }
      if (window.angelizAuthenticatedCustomer && !isTyping) {
        if (typeof window.angelizRefreshCustomerMessages === "function") {
          await Promise.resolve(window.angelizRefreshCustomerMessages()).catch(() => {});
        }
        if (typeof window.angelizCheckOrderUpdates === "function") {
          await Promise.resolve(window.angelizCheckOrderUpdates()).catch(() => {});
        }
        if (activeView === "profile" && !hasOpenDialog && typeof window.angelizRefreshProfileLive === "function") {
          await Promise.resolve(window.angelizRefreshProfileLive()).catch(() => {});
        }
      }
    } finally {
      storefrontPollInFlight = false;
    }
  }, 8000);
})();
