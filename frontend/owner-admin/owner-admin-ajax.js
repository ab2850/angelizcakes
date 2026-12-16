(function () {
  const views = {
    dashboard: {
      fragment: "html/dashboard.html",
      stylesheet: "css/dashboard.css",
      script: "js/dashboard.js",
      onShow: "refreshOwnerDashboard",
    },
    "branch-management": {
      fragment: "html/branch-management.html",
      stylesheet: "css/branch-management.css",
      script: "js/branch-management.js",
      onShow: "refreshOwnerBranchManagement",
    },
    "order-management": {
      fragment: "html/order-management.html",
      stylesheet: "css/order-management.css",
      script: "js/order-management.js",
      onShow: "refreshOwnerOrderManagement",
    },
    "service-management": {
      fragment: "html/service-management.html",
      stylesheet: "css/service-management.css",
      script: "js/service-management.js",
      onShow: "refreshOwnerServiceManagement",
    },
    "staff-shift-management": {
      fragment: "html/staff-shift-management.html",
      stylesheet: "css/staff-shift-management.css",
      script: "js/staff-shift-management.js",
      onShow: "refreshOwnerStaffShifts",
    },
    "sales-financial-reports": {
      fragment: "html/sales-financial-reports.html",
      stylesheet: "css/sales-financial-reports.css",
      script: "js/sales-financial-reports.js",
      onShow: "refreshOwnerSalesReports",
    },
    "customer-management": {
      fragment: "html/customer-management.html",
      stylesheet: "css/customer-management.css",
      script: "js/customer-management.js",
      onShow: "refreshOwnerCustomerManagement",
    },
    "system-management": {
      fragment: "html/system-management.html",
      stylesheet: "css/system-management.css",
      script: "js/system-management.js",
      onShow: "refreshOwnerSystemManagement",
    },
    "support-center": {
      fragment: "html/support-center.html",
      stylesheet: "css/support-center.css",
    },
  };

  const sidebarMount = document.getElementById("ownerAdminSidebarMount");
  const viewMount = document.getElementById("ownerAdminViewMount");
  const status = document.getElementById("ownerAdminStatus");
  const sidebar = document.getElementById("ac-sidebar");
  const sidebarToggle = document.getElementById("acToggle");
  const sidebarBackdrop = document.getElementById("acSidebarBackdrop");
  const app = document.getElementById("ownerAdminApp");
  const toastElement = document.getElementById("acToast");
  const currentDate = document.getElementById("ownerAdminCurrentDate");
  const mobileBreakpoint = window.matchMedia("(max-width: 1024px)");
  const compactDesktopBreakpoint = window.matchMedia("(min-width: 1025px) and (max-width: 1200px)");
  const cachedViews = new Map();
  let activeStylesheet = null;
  let activeStylesheetPath = "";
  let navigationQueue = Promise.resolve();
  let toastTimer;

  function setStatus(message) {
    status.textContent = message;
  }

  function showToast(message) {
    toastElement.textContent = message;
    toastElement.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toastElement.classList.remove("show"), 2200);
  }

  function setMobileOpen(isOpen) {
    sidebar.classList.toggle("open", isOpen);
    sidebarToggle.setAttribute("aria-expanded", String(isOpen));
    sidebarToggle.setAttribute("aria-label", isOpen ? "Close navigation menu" : "Open navigation menu");
    sidebarToggle.removeAttribute("title");
    sidebarBackdrop.hidden = !isOpen;
    document.body.style.overflow = isOpen ? "hidden" : "";
    sidebarToggle.innerHTML = isOpen
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>';
  }

  function updateDesktopToggle() {
    const expanded = sidebar.classList.contains("pinned");
    const label = expanded ? "Collapse sidebar" : "Expand sidebar";
    sidebarToggle.setAttribute("aria-expanded", String(expanded));
    sidebarToggle.setAttribute("aria-label", label);
    sidebarToggle.title = label;
    sidebarToggle.innerHTML = expanded
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>';
  }

  sidebarToggle.addEventListener("click", () => {
    if (mobileBreakpoint.matches) {
      setMobileOpen(sidebarToggle.getAttribute("aria-expanded") !== "true");
      return;
    }

    const expanded = sidebar.classList.toggle("pinned");
    app.classList.toggle("sidebar-expanded", expanded);
    updateDesktopToggle();
  });

  sidebarBackdrop.addEventListener("click", () => setMobileOpen(false));

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && sidebar.classList.contains("open")) {
      setMobileOpen(false);
      sidebarToggle.focus();
    }
  });

  mobileBreakpoint.addEventListener("change", (event) => {
    if (event.matches) {
      setMobileOpen(false);
    } else {
      setMobileOpen(false);
      updateDesktopToggle();
    }
  });

  if (mobileBreakpoint.matches) {
    setMobileOpen(false);
  } else {
    const expanded = !compactDesktopBreakpoint.matches;
    sidebar.classList.toggle("pinned", expanded);
    app.classList.toggle("sidebar-expanded", expanded);
    updateDesktopToggle();
  }

  const dateFormatter = new Intl.DateTimeFormat("en-PH", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });

  function updateCurrentDate() {
    const now = new Date();
    const localDate = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, "0"),
      String(now.getDate()).padStart(2, "0"),
    ].join("-");
    currentDate.textContent = dateFormatter.format(now);
    currentDate.dateTime = localDate;
  }

  updateCurrentDate();
  window.setInterval(updateCurrentDate, 60_000);

  for (const trigger of document.querySelectorAll("[data-header-tooltip]")) {
    const tooltip = document.getElementById(trigger.getAttribute("aria-describedby"));
    let tooltipTimer;

    const showTooltipAfterDelay = () => {
      window.clearTimeout(tooltipTimer);
      tooltipTimer = window.setTimeout(() => {
        tooltip.hidden = false;
      }, 2000);
    };

    const hideTooltip = () => {
      window.clearTimeout(tooltipTimer);
      tooltip.hidden = true;
    };

    trigger.addEventListener("mouseenter", showTooltipAfterDelay);
    trigger.addEventListener("mouseleave", hideTooltip);
    trigger.addEventListener("focus", showTooltipAfterDelay);
    trigger.addEventListener("blur", hideTooltip);
  }

  async function fetchDocument(path) {
    const response = await fetch(path);
    if (!response.ok) {
      throw new Error(`Could not load this view. Please try again.`);
    }
    return new DOMParser().parseFromString(await response.text(), "text/html");
  }

  async function loadViewFragment(viewName, view) {
    const documentFragment = await fetchDocument(view.fragment);
    if (!documentFragment.body.querySelector("main.page")) {
      throw new Error(`The ${viewName} page does not contain a main.page element.`);
    }

    const viewRoot = document.createElement("div");
    viewRoot.className = "owner-admin-view";
    viewRoot.dataset.adminView = viewName;
    for (const child of documentFragment.body.childNodes) {
      if (child.nodeType === Node.ELEMENT_NODE && child.matches("script, link")) {
        continue;
      }
      viewRoot.append(document.importNode(child, true));
    }
    return viewRoot;
  }

  function loadStylesheet(path) {
    if (activeStylesheetPath === path) {
      return Promise.resolve();
    }

    const nextStylesheet = document.createElement("link");
    nextStylesheet.rel = "stylesheet";
    nextStylesheet.href = path;
    nextStylesheet.id = "ownerAdminPageStyles";

    return new Promise((resolve, reject) => {
      nextStylesheet.addEventListener("load", () => {
        if (activeStylesheet) {
          activeStylesheet.remove();
        }
        activeStylesheet = nextStylesheet;
        activeStylesheetPath = path;
        resolve();
      }, { once: true });
      nextStylesheet.addEventListener("error", () => {
        nextStylesheet.remove();
        reject(new Error(`Could not load stylesheet ${path}.`));
      }, { once: true });
      document.head.append(nextStylesheet);
    });
  }

  function captureGlobalFunctions() {
    const functions = new Map();
    for (const name of Object.getOwnPropertyNames(window)) {
      if (typeof window[name] === "function") {
        functions.set(name, window[name]);
      }
    }
    return functions;
  }

  function collectChangedFunctions(previousFunctions) {
    const changedFunctions = new Map();
    for (const name of Object.getOwnPropertyNames(window)) {
      if (typeof window[name] === "function" && previousFunctions.get(name) !== window[name]) {
        changedFunctions.set(name, window[name]);
      }
    }
    return changedFunctions;
  }

  function restoreViewFunctions(functions) {
    for (const [name, handler] of functions) {
      window[name] = handler;
    }
  }

  function loadScript(path) {
    return new Promise((resolve, reject) => {
      const previousFunctions = captureGlobalFunctions();
      const script = document.createElement("script");
      script.src = path;
      script.addEventListener("load", () => {
        resolve(collectChangedFunctions(previousFunctions));
      }, { once: true });
      script.addEventListener("error", () => {
        script.remove();
        reject(new Error(`Could not load script ${path}.`));
      }, { once: true });
      document.body.append(script);
    });
  }

  function setActiveNavigation(viewName) {
    for (const link of sidebarMount.querySelectorAll("[data-admin-view]")) {
      const isActive = link.dataset.adminView === viewName;
      link.classList.toggle("active", isActive);
      if (isActive) {
        link.setAttribute("aria-current", "page");
      } else {
        link.removeAttribute("aria-current");
      }
    }
  }

  function createAdminSkeleton(viewName) {
    const wrap = document.createElement("div");
    wrap.className = "oa-skeleton-page";
    wrap.setAttribute("aria-hidden", "true");
    const makeRows = (count, cols) => Array.from({ length: count }, () =>
      '<div class="oa-skeleton-row">' +
        cols.map(c => `<div class="oa-skel" style="width:${c.w};height:${c.h || '14px'};${c.r ? `border-radius:${c.r};` : ''}"></div>`).join("") +
      '</div>'
    ).join("");
    const makeKpis = count => '<div class="oa-skeleton-kpis" style="grid-template-columns:repeat(' + count + ',minmax(0,1fr));">' +
      Array.from({ length: count }, () =>
        '<div class="oa-skeleton-card"><div class="oa-skel" style="width:45%;height:12px;"></div><div class="oa-skel" style="width:60%;height:28px;"></div><div class="oa-skel" style="width:50%;height:12px;"></div></div>'
      ).join("") + '</div>';
    const head = '<div class="oa-skeleton-head"><div class="oa-skel" style="width:240px;height:28px;"></div><div class="oa-skel" style="width:340px;max-width:85%;height:14px;"></div></div>';

    if (viewName === "dashboard") {
      wrap.innerHTML = head + makeKpis(4) +
        '<div class="oa-skeleton-card"><div class="oa-skel" style="width:210px;height:18px;"></div><div class="oa-skel" style="width:100%;height:220px;border-radius:12px;"></div></div>' +
        '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:16px;">' +
          '<div class="oa-skeleton-card"><div class="oa-skel" style="width:170px;height:18px;"></div>' + makeRows(4, [{ w: "42%" }, { w: "34%" }, { w: "18%", h: "20px", r: "999px" }]) + '</div>' +
          '<div class="oa-skeleton-card"><div class="oa-skel" style="width:170px;height:18px;"></div>' + makeRows(4, [{ w: "38%" }, { w: "38%" }, { w: "18%", h: "20px", r: "999px" }]) + '</div>' +
        '</div>';
      return wrap;
    }
    const colMap = {
      "branch-management": [{ w: "20%" }, { w: "24%" }, { w: "16%" }, { w: "16%" }, { w: "12%", h: "22px", r: "999px" }, { w: "10%", h: "24px", r: "8px" }],
      "order-management": [{ w: "12%" }, { w: "22%" }, { w: "18%" }, { w: "16%" }, { w: "14%" }, { w: "12%", h: "22px", r: "999px" }],
      "service-management": [{ w: "24%" }, { w: "18%" }, { w: "16%" }, { w: "16%" }, { w: "12%", h: "22px", r: "999px" }, { w: "10%", h: "24px", r: "8px" }],
      "staff-shift-management": [{ w: "22%" }, { w: "20%" }, { w: "20%" }, { w: "16%" }, { w: "14%", h: "22px", r: "999px" }],
      "sales-financial-reports": [{ w: "26%" }, { w: "20%" }, { w: "16%" }, { w: "16%" }, { w: "16%" }],
      "customer-management": [{ w: "22%" }, { w: "24%" }, { w: "16%" }, { w: "14%" }, { w: "14%", h: "22px", r: "999px" }],
      "system-management": [{ w: "24%" }, { w: "24%" }, { w: "22%" }, { w: "16%" }, { w: "12%", h: "22px", r: "999px" }],
    };
    const cols = colMap[viewName] || [{ w: "14%" }, { w: "26%" }, { w: "20%" }, { w: "15%" }, { w: "12%", h: "22px", r: "999px" }];
    wrap.innerHTML = head + makeKpis(3) +
      '<div class="oa-skeleton-card oa-skeleton-table"><div class="oa-skel" style="width:190px;height:18px;margin-bottom:8px;"></div>' + makeRows(5, cols) + '</div>';
    return wrap;
  }

  async function renderView(viewName) {
    const view = views[viewName];
    if (!view) {
      throw new Error(`Unknown owner-admin view: ${viewName}.`);
    }
    if (viewMount.dataset.activeView === viewName) {
      return;
    }

    document.querySelectorAll(".modal-overlay.show").forEach(el => el.classList.remove("show"));
    document.querySelectorAll(".modal.open").forEach(el => el.classList.remove("open"));
    document.querySelectorAll("dialog[open]").forEach(el => { try { el.close(); } catch (_e) {} });
    const notifPop = document.getElementById("ownerNotifPopover");
    if (notifPop) notifPop.hidden = true;
    document.body.style.overflow = "";

    viewMount.setAttribute("aria-busy", "true");
    setStatus("");

    try {
      const hasGetData = Boolean(view.onShow);
      let cachedView = cachedViews.get(viewName);
      let skeletonEl = null;
      if (!cachedView) {
        if (hasGetData) {
          skeletonEl = createAdminSkeleton(viewName);
          viewMount.replaceChildren(skeletonEl);
        }
        cachedView = {
          root: await loadViewFragment(viewName, view),
          functions: new Map(),
          scriptLoaded: false,
        };
        cachedViews.set(viewName, cachedView);
      }

      await loadStylesheet(view.stylesheet);
      const wasAlreadyLoaded = cachedView.scriptLoaded;
      if (skeletonEl) {
        cachedView.root.hidden = true;
        viewMount.append(cachedView.root);
      } else {
        viewMount.replaceChildren(cachedView.root);
      }
      if (view.script && !cachedView.scriptLoaded) {
        cachedView.functions = await loadScript(view.script);
        cachedView.scriptLoaded = true;
      }
      restoreViewFunctions(cachedView.functions);
      if (view.onShow && typeof window[view.onShow] === "function") {
        if (wasAlreadyLoaded) {
          await Promise.resolve(window[view.onShow]()).catch(() => {});
        } else if (skeletonEl) {
          await Promise.race([
            Promise.resolve(window[view.onShow]()).catch(() => {}),
            new Promise(r => setTimeout(r, 4000))
          ]);
        }
      }
      if (skeletonEl) {
        cachedView.root.hidden = false;
        skeletonEl.remove();
      }
      viewMount.dataset.activeView = viewName;
      setActiveNavigation(viewName);
      window.scrollTo(0, 0);
    } catch (error) {
      console.error("Owner-admin view navigation failed:", error);
      setStatus(error.message || "The requested admin page could not be loaded.");
    } finally {
      viewMount.setAttribute("aria-busy", "false");
    }
  }

  function navigateToView(viewName) {
    navigationQueue = navigationQueue.then(() => renderView(viewName)).catch((error) => {
      console.error("Owner-admin navigation failed:", error);
      setStatus(error.message || "Owner-admin navigation failed.");
    });
    return navigationQueue;
  }

  const commTrigger = document.getElementById("ownerAdminCommunicationButton");
  const notifTrigger = document.querySelector('button[aria-label="Notifications"]');
  const notifTooltip = document.getElementById("notificationTooltip");
  const commTooltip = document.getElementById("communicationTooltip");
  let notifPopover = null;
  let msgOverlay = null;
  let msgPanel = null;
  const msgState = {
    open: false,
    tab: "customers",
    conversations: [],
    internalThreads: [],
    selectedConvId: null,
    selectedBranchId: null,
    loading: false,
  };

  function escHtml(v) {
    return String(v ?? "").replace(/[&<>"']/g, ch => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[ch]);
  }

  function initialsOf(name) {
    return String(name || "AC")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map(p => p[0].toUpperCase())
      .join("") || "AC";
  }

  function formatShortTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    return sameDay
      ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
      : d.toLocaleDateString([], { month: "short", day: "numeric" });
  }

  function setIconBadge(button, count) {
    if (!button) return;
    let badge = button.querySelector(".ac-icon-badge");
    if (count > 0) {
      if (!badge) {
        badge = document.createElement("span");
        badge.className = "ac-icon-badge";
        badge.setAttribute("aria-hidden", "true");
        button.appendChild(badge);
      }
      badge.textContent = count > 99 ? "99+" : String(count);
    } else if (badge) {
      badge.remove();
    }
  }

  function closeNotifPopover() {
    if (notifPopover) notifPopover.hidden = true;
  }

  function closeMsgPanel() {
    msgState.open = false;
    if (msgOverlay) msgOverlay.classList.remove("show");
    if (msgPanel) msgPanel.classList.remove("show");
  }

  async function refreshHeaderBadges() {
    if (!window.ownerAdminApi?.state?.authenticated) return;
    try {
      const [notifRes, convRes, internalRes] = await Promise.all([
        window.ownerAdminApi.getNotifications().catch(() => ({ items: [] })),
        window.ownerAdminApi.getConversations().catch(() => ({ items: [] })),
        window.ownerAdminApi.getInternalMessages().catch(() => ({ threads: [], totalUnread: 0 })),
      ]);
      const unreadNotifs = (notifRes.items || []).filter(n => !n.isRead);
      setIconBadge(notifTrigger, unreadNotifs.length);
      if (notifTooltip) {
        notifTooltip.textContent = unreadNotifs.length
          ? `${unreadNotifs.length} unread notification${unreadNotifs.length === 1 ? "" : "s"}`
          : "No new notifications";
      }
      const unreadCustMsgs = (convRes.items || [])
        .filter(c => String(c.status || "open").toLowerCase() !== "archived")
        .reduce((sum, c) => sum + Math.max(0, Number(c.unreadCount || 0)), 0);
      const unreadInternal = Number(internalRes.totalUnread || 0);
      const totalUnreadMsgs = unreadCustMsgs + unreadInternal;
      setIconBadge(commTrigger, totalUnreadMsgs);
      if (commTooltip) {
        commTooltip.textContent = totalUnreadMsgs
          ? `${totalUnreadMsgs} unread message${totalUnreadMsgs === 1 ? "" : "s"}`
          : "No new messages";
      }
    } catch (_err) {}
  }

  function ensureMsgPanelDom() {
    if (msgPanel) return;
    msgOverlay = document.createElement("div");
    msgOverlay.className = "ac-msg-panel-overlay";
    msgOverlay.id = "ownerMsgPanelOverlay";
    msgOverlay.addEventListener("click", closeMsgPanel);

    msgPanel = document.createElement("aside");
    msgPanel.className = "ac-msg-panel";
    msgPanel.id = "ownerMsgPanel";
    msgPanel.setAttribute("role", "dialog");
    msgPanel.setAttribute("aria-label", "Messages");
    msgPanel.innerHTML = `
      <div class="ac-msg-header">
        <div class="ac-msg-header-left">
          <h2>Messages</h2>
          <span class="ac-msg-badge-new" id="ownerMsgNewBadge" hidden>0 New</span>
        </div>
        <button type="button" class="ac-msg-close" id="ownerMsgCloseBtn" aria-label="Close messages">&times;</button>
      </div>
      <div class="ac-msg-tabs">
        <button type="button" class="ac-msg-tab-btn active" data-msg-tab="customers">
          Customer Inquiries <span class="ac-msg-tab-pill" id="ownerTabCustCount">0</span>
        </button>
        <button type="button" class="ac-msg-tab-btn" data-msg-tab="internal">
          Internal Messages <span class="ac-msg-tab-pill" id="ownerTabIntCount">0</span>
        </button>
      </div>
      <div class="ac-msg-content" id="ownerMsgContent"></div>
    `;
    document.body.append(msgOverlay, msgPanel);

    msgPanel.querySelector("#ownerMsgCloseBtn").addEventListener("click", closeMsgPanel);
    msgPanel.querySelectorAll("[data-msg-tab]").forEach(btn => {
      btn.addEventListener("click", () => {
        msgState.tab = btn.dataset.msgTab;
        msgState.selectedConvId = null;
        msgState.selectedBranchId = null;
        msgPanel.querySelectorAll("[data-msg-tab]").forEach(b => b.classList.toggle("active", b === btn));
        renderMsgPanelBody();
      });
    });
  }

  async function loadMsgPanelData() {
    msgState.loading = true;
    renderMsgPanelBody();
    try {
      const [convRes, intRes] = await Promise.all([
        window.ownerAdminApi.getConversations().catch(() => ({ items: [] })),
        window.ownerAdminApi.getInternalMessages().catch(() => ({ threads: [], totalUnread: 0 })),
      ]);
      msgState.conversations = Array.isArray(convRes.items) ? convRes.items : [];
      msgState.internalThreads = Array.isArray(intRes.threads) ? intRes.threads : [];
    } finally {
      msgState.loading = false;
      renderMsgPanelBody();
      refreshHeaderBadges();
    }
  }

  function isConversationArchived(c) {
    return String(c.status || "open").toLowerCase() === "archived";
  }

  function renderMsgPanelBody() {
    if (!msgPanel) return;
    const contentEl = msgPanel.querySelector("#ownerMsgContent");
    const openCustCount = msgState.conversations.filter(c => !isConversationArchived(c) && Number(c.unreadCount || 0) > 0).length;
    const unreadIntCount = msgState.internalThreads.reduce((s, t) => s + Number(t.unreadCount || 0), 0);
    const totalNew = openCustCount + unreadIntCount;

    const newBadge = msgPanel.querySelector("#ownerMsgNewBadge");
    if (newBadge) {
      newBadge.hidden = totalNew === 0;
      newBadge.textContent = `${totalNew} New`;
    }
    const custPill = msgPanel.querySelector("#ownerTabCustCount");
    const intPill = msgPanel.querySelector("#ownerTabIntCount");
    if (custPill) custPill.textContent = String(openCustCount);
    if (intPill) intPill.textContent = String(unreadIntCount);

    if (msgState.loading) {
      contentEl.innerHTML = '<div class="ac-msg-empty">Loading messages…</div>';
      return;
    }

    if (msgState.tab === "customers") {
      if (msgState.selectedConvId) {
        const conv = msgState.conversations.find(c => String(c.id) === String(msgState.selectedConvId));
        if (conv) {
          renderCustomerChat(contentEl, conv);
          return;
        }
        msgState.selectedConvId = null;
      }
      renderCustomerList(contentEl);
    } else {
      if (msgState.selectedBranchId != null) {
        const thread = msgState.internalThreads.find(t => Number(t.branchId) === Number(msgState.selectedBranchId));
        if (thread) {
          renderInternalChat(contentEl, thread);
          return;
        }
        msgState.selectedBranchId = null;
      }
      renderInternalList(contentEl);
    }
  }

  function renderCustomerList(container) {
    if (!msgState.conversations.length) {
      container.innerHTML = '<div class="ac-msg-empty">No customer inquiries yet.</div>';
      return;
    }
    const sorted = [...msgState.conversations].sort((a, b) => {
      const aArch = isConversationArchived(a) ? 1 : 0;
      const bArch = isConversationArchived(b) ? 1 : 0;
      if (aArch !== bArch) return aArch - bArch;
      return String(b.createdAt || "").localeCompare(String(a.createdAt || ""));
    });
    container.innerHTML = `<div class="ac-conv-list">${sorted.map(c => {
      const archived = isConversationArchived(c);
      const msgs = Array.isArray(c.messages) ? c.messages : [];
      const last = msgs[msgs.length - 1];
      const preview = last ? last.content : (c.topic || "Customer inquiry");
      const metaParts = [c.email || c.contact || "No email", c.branchName || ""].filter(Boolean);
      return `
        <button type="button" class="ac-conv-item" data-open-conv="${escHtml(c.id)}">
          <div class="ac-conv-avatar">${escHtml(initialsOf(c.contactName || "Customer"))}</div>
          <div class="ac-conv-info">
            <div class="ac-conv-name">
              <span>${escHtml(c.contactName || "Customer")}</span>
              <span class="ac-conv-time">${escHtml(formatShortTime(last?.createdAt || c.createdAt))}</span>
            </div>
            <div class="ac-conv-meta">${escHtml(metaParts.join(" · "))}</div>
            <div class="ac-conv-preview">${escHtml(preview)}</div>
            <span class="ac-conv-status-pill">${archived ? "Archived" : (Number(c.unreadCount || 0) > 0 ? "New Message" : "Open")}</span>
          </div>
          ${!archived && Number(c.unreadCount || 0) > 0 ? '<span class="ac-conv-unread-dot" aria-label="Unread"></span>' : ""}
        </button>
      `;
    }).join("")}</div>`;
    container.querySelectorAll("[data-open-conv]").forEach(btn => {
      btn.addEventListener("click", () => {
        const cid = btn.dataset.openConv;
        msgState.selectedConvId = cid;
        const conv = msgState.conversations.find(c => String(c.id) === String(cid));
        if (conv && Number(conv.unreadCount || 0) > 0) {
          conv.unreadCount = 0;
          window.ownerAdminApi?.markConversationRead?.(cid)
            ?.then(() => refreshHeaderBadges())
            ?.catch(() => {});
        }
        renderMsgPanelBody();
      });
    });
  }

  function renderCustomerChat(container, conv) {
    const archived = isConversationArchived(conv);
    const msgs = Array.isArray(conv.messages) ? conv.messages : [];
    const recipientEmail = conv.email || "No email provided";
    container.innerHTML = `
      <div class="ac-chat-view">
        <div class="ac-chat-header">
          <button type="button" class="ac-chat-back" id="ownerChatBackBtn" aria-label="Back to list">&#8249;</button>
          <div class="ac-conv-avatar">${escHtml(initialsOf(conv.contactName || "Customer"))}</div>
          <div class="ac-conv-info">
            <div class="ac-conv-name"><span>${escHtml(conv.contactName || "Customer")}</span></div>
            <div class="ac-conv-meta">${escHtml(recipientEmail)}${conv.branchName ? ` · ${escHtml(conv.branchName)}` : ""}</div>
            ${conv.topic ? `<span class="ac-chat-tag">${escHtml(conv.topic)}</span>` : ""}
          </div>
        </div>
        <div class="ac-chat-history" id="ownerChatHistory">
          ${msgs.length ? msgs.map(m => {
            const isOut = String(m.direction || "").toLowerCase() === "out";
            return `
              <div class="ac-msg-row ${isOut ? "outgoing" : "incoming"}">
                <div class="ac-msg-bubble">${escHtml(m.content || "")}</div>
                <div class="ac-msg-meta">${isOut ? "Owner" : escHtml(conv.contactName || "Customer")} · ${escHtml(formatShortTime(m.createdAt || m.sentAt))}</div>
              </div>
            `;
          }).join("") : '<div class="ac-msg-empty">No messages in this inquiry.</div>'}
        </div>
        <div class="ac-composer-area">
          ${archived ? `
            <div class="ac-composer-locked">This conversation is archived.</div>
          ` : `
            <form class="ac-composer-row" id="ownerCustomerReplyForm">
              <input type="text" id="ownerCustomerReplyInput" placeholder="Write a reply to ${escHtml(conv.contactName || "Customer")}…" autocomplete="off" required>
              <button type="submit" class="ac-composer-send" id="ownerCustomerReplyBtn">Send</button>
            </form>
          `}
        </div>
      </div>
    `;
    const hist = container.querySelector("#ownerChatHistory");
    if (hist) hist.scrollTop = hist.scrollHeight;
    container.querySelector("#ownerChatBackBtn").addEventListener("click", () => {
      msgState.selectedConvId = null;
      renderMsgPanelBody();
    });
    const form = container.querySelector("#ownerCustomerReplyForm");
    if (form) {
      form.addEventListener("submit", async e => {
        e.preventDefault();
        const input = container.querySelector("#ownerCustomerReplyInput");
        const btn = container.querySelector("#ownerCustomerReplyBtn");
        const text = String(input.value || "").trim();
        if (!text) return;
        btn.disabled = true;
        btn.textContent = "Sending…";
        try {
          const res = await window.ownerAdminApi.replyConversation(conv.id, text);
          if (!Array.isArray(conv.messages)) conv.messages = [];
          if (res.item) conv.messages.push(res.item);
          conv.status = "open";
          conv.unreadCount = 0;
          input.value = "";
          showToast("Reply sent.");
          renderMsgPanelBody();
          refreshHeaderBadges();
        } catch (err) {
          showToast(err.message || "Failed to send reply.");
          btn.disabled = false;
          btn.textContent = "Send";
        }
      });
    }
  }

  function renderInternalList(container) {
    if (!msgState.internalThreads.length) {
      container.innerHTML = '<div class="ac-msg-empty">No active branches found.</div>';
      return;
    }
    container.innerHTML = `<div class="ac-conv-list">${msgState.internalThreads.map(t => `
      <button type="button" class="ac-conv-item" data-open-branch="${escHtml(t.branchId)}">
        <div class="ac-conv-avatar">${escHtml(initialsOf(t.branchName))}</div>
        <div class="ac-conv-info">
          <div class="ac-conv-name">
            <span>${escHtml(t.counterpartName || t.branchName)}</span>
            <span class="ac-conv-time">${escHtml(formatShortTime(t.lastAt))}</span>
          </div>
          <div class="ac-conv-meta">${escHtml(t.counterpartSubtitle || "Branch Manager")}</div>
          <div class="ac-conv-preview">${escHtml(t.lastMessage || "Start an internal conversation with this branch…")}</div>
        </div>
        ${t.unreadCount > 0 ? '<span class="ac-conv-unread-dot" aria-label="Unread"></span>' : ""}
      </button>
    `).join("")}</div>`;
    container.querySelectorAll("[data-open-branch]").forEach(btn => {
      btn.addEventListener("click", async () => {
        const bid = Number(btn.dataset.openBranch);
        msgState.selectedBranchId = bid;
        const thread = msgState.internalThreads.find(t => Number(t.branchId) === bid);
        if (thread && thread.unreadCount > 0) {
          thread.unreadCount = 0;
          window.ownerAdminApi.markInternalThreadRead(bid).then(() => refreshHeaderBadges()).catch(() => {});
        }
        renderMsgPanelBody();
      });
    });
  }

  function renderInternalChat(container, thread) {
    const msgs = Array.isArray(thread.messages) ? thread.messages : [];
    container.innerHTML = `
      <div class="ac-chat-view">
        <div class="ac-chat-header">
          <button type="button" class="ac-chat-back" id="ownerInternalBackBtn" aria-label="Back to branches">&#8249;</button>
          <div class="ac-conv-avatar">${escHtml(initialsOf(thread.branchName))}</div>
          <div class="ac-conv-info">
            <div class="ac-conv-name"><span>${escHtml(thread.branchName)}</span></div>
            <div class="ac-conv-meta">${escHtml(thread.counterpartSubtitle || "Branch Manager")}</div>
            <span class="ac-chat-tag">Internal Branch Chat</span>
          </div>
        </div>
        <div class="ac-chat-history" id="ownerInternalHistory">
          ${msgs.length ? msgs.map(m => {
            const isOut = m.senderRole === "super_admin";
            return `
              <div class="ac-msg-row ${isOut ? "outgoing" : "incoming"}">
                <div class="ac-msg-bubble">${escHtml(m.body || "")}</div>
                <div class="ac-msg-meta">${isOut ? "You" : escHtml(m.senderName || thread.branchName)} · ${escHtml(formatShortTime(m.createdAt))}</div>
              </div>
            `;
          }).join("") : '<div class="ac-msg-empty">No messages yet. Say hello to this branch!</div>'}
        </div>
        <div class="ac-composer-area">
          <form class="ac-composer-row" id="ownerInternalForm">
            <input type="text" id="ownerInternalInput" placeholder="Message ${escHtml(thread.branchName)}…" autocomplete="off" required>
            <button type="submit" class="ac-composer-send" id="ownerInternalSendBtn">Send</button>
          </form>
          <div class="ac-composer-note">Direct internal messenger between Owner and ${escHtml(thread.branchName)}.</div>
        </div>
      </div>
    `;
    const hist = container.querySelector("#ownerInternalHistory");
    if (hist) hist.scrollTop = hist.scrollHeight;
    container.querySelector("#ownerInternalBackBtn").addEventListener("click", () => {
      msgState.selectedBranchId = null;
      renderMsgPanelBody();
    });
    container.querySelector("#ownerInternalForm").addEventListener("submit", async e => {
      e.preventDefault();
      const input = container.querySelector("#ownerInternalInput");
      const btn = container.querySelector("#ownerInternalSendBtn");
      const text = String(input.value || "").trim();
      if (!text) return;
      btn.disabled = true;
      try {
        const res = await window.ownerAdminApi.sendInternalMessage(thread.branchId, text);
        if (res.item) {
          if (!Array.isArray(thread.messages)) thread.messages = [];
          thread.messages.push(res.item);
          thread.lastMessage = res.item.body;
          thread.lastAt = res.item.createdAt;
        }
        input.value = "";
        renderMsgPanelBody();
        const nextInput = msgPanel.querySelector("#ownerInternalInput");
        if (nextInput) nextInput.focus();
      } catch (err) {
        showToast(err.message || "Could not send message.");
        btn.disabled = false;
      }
    });
  }

  if (commTrigger) {
    commTrigger.addEventListener("click", () => {
      closeNotifPopover();
      ensureMsgPanelDom();
      if (msgState.open) {
        closeMsgPanel();
        return;
      }
      msgState.open = true;
      msgOverlay.classList.add("show");
      msgPanel.classList.add("show");
      loadMsgPanelData();
      if (mobileBreakpoint.matches) {
        setMobileOpen(false);
      }
    });
  }

  document.addEventListener("click", e => {
    if (notifPopover && !notifPopover.hidden && !notifPopover.contains(e.target) && notifTrigger && !notifTrigger.contains(e.target)) {
      notifPopover.hidden = true;
    }
  });

  document.addEventListener("keydown", e => {
    if (e.key === "Escape") {
      closeMsgPanel();
      closeNotifPopover();
    }
  });

  sidebarMount.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) {
      return;
    }

    const link = target.closest("a[data-admin-view]");
    if (!link || !sidebarMount.contains(link)) {
      return;
    }
    event.preventDefault();
    const viewName = link.dataset.adminView;
    if (window.location.hash !== `#${viewName}`) {
      window.history.pushState({ view: viewName }, "", `#${viewName}`);
    }
    navigateToView(viewName);
    if (mobileBreakpoint.matches) {
      setMobileOpen(false);
    }
  });

  window.addEventListener("popstate", () => {
    const viewName = window.location.hash.slice(1) || "dashboard";
    if (!views[viewName]) {
      return;
    }
    navigateToView(viewName);
  });

  let notifRequestId = 0;
  if (notifTrigger) {
    notifTrigger.addEventListener("click", async () => {
      closeMsgPanel();
      if (mobileBreakpoint.matches) {
        setMobileOpen(false);
      }
      if (notifPopover && !notifPopover.hidden) {
        notifPopover.hidden = true;
        return;
      }
      if (!notifPopover) {
        notifPopover = document.createElement("div");
        notifPopover.id = "ownerNotifPopover";
        notifPopover.className = "ac-notif-popover";
        notifPopover.setAttribute("role", "dialog");
        notifPopover.setAttribute("aria-label", "Notifications");
        document.body.append(notifPopover);
      }
      const myReq = ++notifRequestId;
      notifPopover.hidden = false;
      notifPopover.innerHTML = '<div class="ac-notif-head"><h3>Notifications</h3></div><div class="ac-notif-body"><div class="ac-msg-empty">Loading notifications…</div></div>';
      try {
        const res = await window.ownerAdminApi.getNotifications();
        if (myReq !== notifRequestId || notifPopover.hidden) return;
        const items = Array.isArray(res.items) ? res.items : [];
        const unreadCount = items.filter(n => !n.isRead).length;
        if (!items.length) {
          notifPopover.innerHTML = '<div class="ac-notif-head"><h3>Notifications</h3></div><div class="ac-notif-body"><div class="ac-msg-empty">No notifications yet.</div></div>';
          return;
        }
        notifPopover.innerHTML = `
          <div class="ac-notif-head">
            <h3>Notifications</h3>
            <div style="display:flex;align-items:center;gap:8px;">
              ${unreadCount ? `<span class="ac-msg-badge-new">${unreadCount} Unread</span>` : ""}
              ${unreadCount ? `<button type="button" class="ac-notif-mark-btn" data-mark-all-notifs>Mark all read</button>` : ""}
            </div>
          </div>
          <div class="ac-notif-body">
            ${items.slice(0, 25).map(n => `
              <div class="ac-notif-item ${n.isRead ? "" : "unread"}">
                <div class="ac-notif-title">${escHtml(n.title || "Notification")}</div>
                <div class="ac-notif-msg">${escHtml(n.message || "")}</div>
                <div class="ac-notif-foot">
                  <span>${escHtml(formatShortTime(n.createdAt))}</span>
                  ${!n.isRead ? `<button type="button" class="ac-notif-mark-btn" data-mark-notif="${escHtml(n.id)}">Mark read</button>` : "<span>Read</span>"}
                </div>
              </div>
            `).join("")}
          </div>
        `;
        const markAllBtn = notifPopover.querySelector("[data-mark-all-notifs]");
        if (markAllBtn) {
          markAllBtn.addEventListener("click", async e => {
            e.stopPropagation();
            markAllBtn.disabled = true;
            const unreadIds = items.filter(n => !n.isRead).slice(0, 25).map(n => n.id);
            try {
              await Promise.all(unreadIds.map(id => window.ownerAdminApi.markNotificationRead(id).catch(() => null)));
              notifPopover.querySelectorAll(".ac-notif-item.unread").forEach(el => el.classList.remove("unread"));
              notifPopover.querySelectorAll("[data-mark-notif]").forEach(b => b.replaceWith(Object.assign(document.createElement("span"), { textContent: "Read" })));
              markAllBtn.remove();
              notifPopover.querySelector(".ac-msg-badge-new")?.remove();
              refreshHeaderBadges();
            } catch (_err) {
              markAllBtn.disabled = false;
            }
          });
        }
        notifPopover.querySelectorAll("[data-mark-notif]").forEach(btn => {
          btn.addEventListener("click", async e => {
            e.stopPropagation();
            btn.disabled = true;
            try {
              await window.ownerAdminApi.markNotificationRead(btn.dataset.markNotif);
              const card = btn.closest(".ac-notif-item");
              if (card) card.classList.remove("unread");
              btn.replaceWith(Object.assign(document.createElement("span"), { textContent: "Read" }));
              refreshHeaderBadges();
            } catch (_err) {
              btn.disabled = false;
            }
          });
        });
      } catch (err) {
        notifPopover.innerHTML = `<div class="ac-notif-head"><h3>Notifications</h3></div><div class="ac-notif-body"><div class="ac-msg-empty" role="alert">${escHtml(err.message || "Could not load notifications.")}</div></div>`;
      }
    });
  }

  const rawInitialHash = window.location.hash.slice(1) || "dashboard";
  const initialView = views[rawInitialHash]
    ? rawInitialHash
    : (/^(support|manual)-/i.test(rawInitialHash) ? "support-center" : "dashboard");
  let badgePollTimer = null;
  let livePollInFlight = false;
  const AUTO_REFRESH_SKIP_VIEWS = new Set(["system-management", "support-center"]);

  function isSafeForLiveRefresh() {
    if (document.hidden || viewMount.getAttribute("aria-busy") === "true") return false;
    if (document.querySelector(".modal-overlay.show, .modal.open, dialog[open]")) return false;
    const activeEl = document.activeElement;
    if (activeEl && activeEl.matches && activeEl.matches("input, textarea, select, [contenteditable='true']")) return false;
    return true;
  }

  let lastUserInteractMs = 0;
  document.addEventListener("pointerdown", () => { lastUserInteractMs = Date.now(); }, true);
  document.addEventListener("keydown", () => { lastUserInteractMs = Date.now(); }, true);

  const bootPortal = () => {
    refreshHeaderBadges();
    if (!badgePollTimer) {
      let pollTick = 0;
      badgePollTimer = window.setInterval(async () => {
        if (document.hidden || livePollInFlight) return;
        livePollInFlight = true;
        pollTick += 1;
        try {
          await Promise.resolve(refreshHeaderBadges()).catch(() => {});
          const activeName = viewMount.dataset.activeView;
          const activeViewCfg = activeName ? views[activeName] : null;
          if (
            pollTick % 2 === 0 &&
            Date.now() - lastUserInteractMs > 4000 &&
            activeViewCfg &&
            activeViewCfg.onShow &&
            !AUTO_REFRESH_SKIP_VIEWS.has(activeName) &&
            isSafeForLiveRefresh() &&
            typeof window[activeViewCfg.onShow] === "function"
          ) {
            await Promise.resolve(window[activeViewCfg.onShow]()).catch(() => {});
          }
        } finally {
          livePollInFlight = false;
        }
      }, 8000);
    }
    navigateToView(views[initialView] ? initialView : "dashboard");
  };
  if (window.ownerAdminApi?.ensureAuthenticated) {
    window.ownerAdminApi.ensureAuthenticated().then(bootPortal);
  } else {
    bootPortal();
  }
})();
