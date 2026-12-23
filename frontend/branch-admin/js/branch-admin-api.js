"use strict";

(function () {
  const API_BASE = "/api/v1";
  let csrfTokenCache = "";
  let authState = {
    authenticated: false,
    user: null,
    profile: null,
    branchId: null,
    branchName: ""
  };

  const getResponseCache = new Map();
  const inFlightGetRequests = new Map();
  const GET_CACHE_TTL_MS = 3000;

  function invalidateGetCache() {
    getResponseCache.clear();
  }

  async function requestJson(url, options = {}) {
    const method = String(options.method || "GET").toUpperCase();
    const isCacheableGet = method === "GET" && !options.body && !options.noCache && !String(url).includes("/auth/");
    if (isCacheableGet) {
      const cached = getResponseCache.get(url);
      if (cached && (Date.now() - cached.ts) < GET_CACHE_TTL_MS) {
        return cached.data;
      }
      if (inFlightGetRequests.has(url)) {
        return inFlightGetRequests.get(url);
      }
    }
    const run = (async () => {
      const res = await fetch(url, {
        credentials: "include",
        ...options
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 401 && String(url || "").includes("/api/v1/admin/")) {
          authState.authenticated = false;
          authState.user = null;
          csrfTokenCache = "";
          invalidateGetCache();
          if (typeof redirectToHomepage === "function") {
            redirectToHomepage();
          }
        }
        const err = new Error(data.error || data.message || `Request failed (${res.status})`);
        err.status = res.status;
        err.payload = data;
        throw err;
      }
      if (isCacheableGet) {
        if (getResponseCache.size > 120) getResponseCache.clear();
        getResponseCache.set(url, { ts: Date.now(), data });
      }
      return data;
    })();
    if (!isCacheableGet) return run;
    inFlightGetRequests.set(url, run);
    try {
      return await run;
    } finally {
      if (inFlightGetRequests.get(url) === run) {
        inFlightGetRequests.delete(url);
      }
    }
  }

  async function getCsrfToken(force = false) {
    if (csrfTokenCache && !force) return csrfTokenCache;
    const data = await requestJson(`${API_BASE}/auth/csrf`);
    csrfTokenCache = data.csrfToken || "";
    return csrfTokenCache;
  }

  async function mutateJson(method, url, body, extraHeaders = {}) {
    invalidateGetCache();
    const token = await getCsrfToken();
    try {
      return await requestJson(url, {
        method,
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": token,
          ...extraHeaders
        },
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
    } catch (err) {
      if (err.status === 403 && /csrf/i.test(String(err.message || ""))) {
        const fresh = await getCsrfToken(true);
        return await requestJson(url, {
          method,
          headers: {
            "Content-Type": "application/json",
            "X-CSRF-Token": fresh,
            ...extraHeaders
          },
          body: body !== undefined ? JSON.stringify(body) : undefined
        });
      }
      throw err;
    } finally {
      invalidateGetCache();
    }
  }

  function fitSidebarAdminName(nameEl) {
    if (!nameEl) return;
    const rawW = nameEl.parentElement?.clientWidth || 0;
    const availableWidth = rawW > 40 ? rawW : 216;
    nameEl.style.whiteSpace = "nowrap";
    for (const size of [16, 15, 14, 13, 12]) {
      nameEl.style.fontSize = `${size}px`;
      if (nameEl.scrollWidth <= availableWidth) {
        return;
      }
    }
    nameEl.style.whiteSpace = "normal";
    nameEl.style.fontSize = "13.5px";
    if (nameEl.scrollHeight > 72) {
      nameEl.style.fontSize = "12.5px";
    }
  }

  function applyProfileToShell() {
    const displayName = authState.profile?.name || authState.user?.name || authState.user?.email || "Branch Manager";
    const branchLabel = authState.branchName || "Angeliz Cakes";
    const initials = displayName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map(part => part[0].toUpperCase())
      .join("") || "BM";

    const nameEl = document.querySelector(".ac-name");
    const initialsEl = document.querySelector(".ac-avatar-initials");
    const headerNameEl = document.querySelector(".owner-admin-profile-name");
    if (nameEl) {
      nameEl.textContent = displayName;
      fitSidebarAdminName(nameEl);
      requestAnimationFrame(() => fitSidebarAdminName(nameEl));
    }
    if (initialsEl) initialsEl.textContent = initials;
    if (headerNameEl) {
      headerNameEl.textContent = branchLabel;
      headerNameEl.title = branchLabel;
    }
  }

  document.documentElement.style.visibility = "hidden";

  function redirectToHomepage() {
    document.documentElement.style.visibility = "hidden";
    window.location.replace("/store-front/");
  }

  async function refreshSession() {
    try {
      const me = await requestJson(`${API_BASE}/auth/me`, { cache: "no-store" });
      const role = me.user?.role;
      if (role !== "admin" && role !== "super_admin") {
        authState.authenticated = false;
        return false;
      }
      if (me.user?.mustChangePassword) {
        authState = {
          authenticated: true,
          user: me.user,
          profile: me.user,
          branchId: me.user?.branchId ?? null,
          branchName: "Angeliz Cakes"
        };
        return true;
      }
      const [profileRes, ctxRes] = await Promise.all([
        requestJson(`${API_BASE}/admin/profile`, { cache: "no-store" }).catch(() => ({})),
        requestJson(`${API_BASE}/admin/branch-context`, { cache: "no-store" }).catch(() => ({}))
      ]);
      const branches = Array.isArray(ctxRes.branches) ? ctxRes.branches : [];
      const activeBranchId = ctxRes.activeBranchId ?? me.user?.branchId ?? branches[0]?.id ?? null;
      const activeBranch = branches.find(b => b.id === activeBranchId) || branches[0];
      authState = {
        authenticated: true,
        user: me.user,
        profile: profileRes.profile || me.user,
        branchId: activeBranchId,
        branchName: activeBranch?.name || "Angeliz Cakes"
      };
      applyProfileToShell();
      return true;
    } catch (_err) {
      authState.authenticated = false;
      return false;
    }
  }

  async function syncSystemSettings() {
    try {
      const res = await requestJson(`${API_BASE}/system-settings`, { cache: "no-store" });
      if (res.settings) {
        window.angelizSystemSettings = res.settings;
        const m = String(res.settings.currency || "PHP (₱)").match(/\(([^)]+)\)/);
        window.angelizCurrencySymbol = m ? m[1] : "₱";
      }
    } catch (_err) {}
  }

  function showForcePasswordChangeModal() {
    return new Promise(resolve => {
      document.getElementById("forcePasswordChangeOverlay")?.remove();
      const overlay = document.createElement("div");
      overlay.id = "forcePasswordChangeOverlay";
      overlay.setAttribute("role", "dialog");
      overlay.setAttribute("aria-modal", "true");
      overlay.setAttribute("aria-labelledby", "forcePwdTitle");
      overlay.style.cssText = [
        "position:fixed", "inset:0", "z-index:99999",
        "background:rgba(58,40,48,0.68)", "backdrop-filter:blur(6px)",
        "display:flex", "align-items:center", "justify-content:center", "padding:16px",
        "overflow-y:auto"
      ].join(";");
      overlay.innerHTML = `
        <div style="width:100%;max-width:440px;max-height:calc(100vh - 32px);overflow-y:auto;background:#fff;border:1px solid #f5d5de;border-radius:20px;box-shadow:0 24px 64px rgba(58,40,48,0.28);font-family:'Plus Jakarta Sans','Inter','Segoe UI',system-ui,sans-serif;color:#3a2830;">
          <div style="padding:20px 24px 16px;background:linear-gradient(135deg,#fff5f8,#fdeaf0);border-bottom:1px solid #f5d5de;">
            <span style="display:inline-block;padding:3px 10px;border-radius:999px;background:#fff;border:1px solid #f0c9d4;color:#9a4560;font-size:10.5px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;margin-bottom:8px;">Account Security</span>
            <h2 id="forcePwdTitle" style="margin:0 0 6px;font-size:20px;font-weight:800;color:#8c3b58;letter-spacing:-0.02em;">Change Temporary Password</h2>
            <p style="margin:0;font-size:12.5px;line-height:1.5;color:#6b5058;">
              Your account was assigned a temporary password. Please set a new password (at least 12 characters) before continuing.
            </p>
          </div>
          <form id="forcePwdForm" novalidate style="padding:20px 24px 22px;">
            <label style="display:block;margin-bottom:12px;font-size:11px;font-weight:800;letter-spacing:0.05em;text-transform:uppercase;color:#6b5058;">
              Current Temporary Password
              <input id="forcePwdCurrent" type="password" autocomplete="current-password" required placeholder="Enter temporary password" style="margin-top:6px;width:100%;height:42px;padding:0 13px;border:1px solid #e4c5d0;border-radius:11px;background:#fff;font:inherit;font-size:13.5px;font-weight:500;text-transform:none;letter-spacing:0;color:#3a2830;box-sizing:border-box;">
            </label>
            <label style="display:block;margin-bottom:12px;font-size:11px;font-weight:800;letter-spacing:0.05em;text-transform:uppercase;color:#6b5058;">
              New Password (min. 12 characters)
              <input id="forcePwdNew" type="password" autocomplete="new-password" minlength="12" maxlength="128" required placeholder="Enter a strong new password" style="margin-top:6px;width:100%;height:42px;padding:0 13px;border:1px solid #e4c5d0;border-radius:11px;background:#fff;font:inherit;font-size:13.5px;font-weight:500;text-transform:none;letter-spacing:0;color:#3a2830;box-sizing:border-box;">
            </label>
            <label style="display:block;margin-bottom:14px;font-size:11px;font-weight:800;letter-spacing:0.05em;text-transform:uppercase;color:#6b5058;">
              Confirm New Password
              <input id="forcePwdConfirm" type="password" autocomplete="new-password" minlength="12" maxlength="128" required placeholder="Re-enter your new password" style="margin-top:6px;width:100%;height:42px;padding:0 13px;border:1px solid #e4c5d0;border-radius:11px;background:#fff;font:inherit;font-size:13.5px;font-weight:500;text-transform:none;letter-spacing:0;color:#3a2830;box-sizing:border-box;">
            </label>
            <p id="forcePwdError" role="alert" style="margin:0 0 12px;min-height:18px;font-size:12.5px;font-weight:600;color:#b91c1c;"></p>
            <div style="display:flex;gap:10px;justify-content:flex-end;padding-top:6px;border-top:1px solid #f7e6ec;">
              <button type="button" id="forcePwdLogoutBtn" style="height:42px;padding:0 16px;border-radius:11px;border:1px solid #e4c5d0;background:#fff;color:#8c3b58;font:inherit;font-size:13px;font-weight:700;cursor:pointer;">Sign Out</button>
              <button type="submit" id="forcePwdSubmitBtn" style="height:42px;padding:0 20px;border-radius:11px;border:none;background:linear-gradient(135deg,#c56f91,#9a4560);color:#fff;font:inherit;font-size:13px;font-weight:800;cursor:pointer;box-shadow:0 6px 16px rgba(154,69,96,0.28);">Update Password</button>
            </div>
          </form>
        </div>
      `;
      document.body.appendChild(overlay);
      const currEl = overlay.querySelector("#forcePwdCurrent");
      const newEl = overlay.querySelector("#forcePwdNew");
      const confEl = overlay.querySelector("#forcePwdConfirm");
      const errEl = overlay.querySelector("#forcePwdError");
      const submitBtn = overlay.querySelector("#forcePwdSubmitBtn");
      overlay.querySelector("#forcePwdLogoutBtn")?.addEventListener("click", () => logout());
      currEl?.focus();

      overlay.querySelector("#forcePwdForm")?.addEventListener("submit", async e => {
        e.preventDefault();
        const currentPassword = String(currEl?.value || "");
        const newPassword = String(newEl?.value || "");
        const confirmPassword = String(confEl?.value || "");
        if (!currentPassword) {
          errEl.textContent = "Please enter your current temporary password.";
          currEl?.focus();
          return;
        }
        if (newPassword.length < 12 || newPassword.length > 128) {
          errEl.textContent = "New password must be between 12 and 128 characters.";
          newEl?.focus();
          return;
        }
        if (newPassword === currentPassword) {
          errEl.textContent = "New password must be different from your temporary password.";
          newEl?.focus();
          return;
        }
        if (newPassword !== confirmPassword) {
          errEl.textContent = "Passwords do not match.";
          confEl?.focus();
          return;
        }
        errEl.textContent = "";
        submitBtn.disabled = true;
        try {
          await mutateJson("POST", `${API_BASE}/auth/change-password`, { currentPassword, newPassword });
          overlay.remove();
          await refreshSession();
          resolve();
        } catch (err) {
          errEl.textContent = err?.message || "Could not update password.";
          submitBtn.disabled = false;
        }
      });
    });
  }

  async function ensureAuthenticated() {
    const ok = await refreshSession();
    if (!ok) {
      redirectToHomepage();
      return new Promise(() => {});
    }
    document.documentElement.style.visibility = "";
    if (authState.user?.mustChangePassword) {
      await showForcePasswordChangeModal();
    }
    syncSystemSettings();
    return authState;
  }

  async function logout() {
    try {
      await mutateJson("POST", `${API_BASE}/auth/logout`, {});
    } catch (_err) {
    }
    csrfTokenCache = "";
    authState = { authenticated: false, user: null, profile: null, branchId: null, branchName: "" };
    try {
      localStorage.removeItem("angeliz_pos_transactions");
    } catch (_err) {
    }
    redirectToHomepage();
  }

  window.addEventListener("pageshow", async event => {
    if (event.persisted) {
      document.documentElement.style.visibility = "hidden";
      const ok = await refreshSession();
      if (!ok) {
        redirectToHomepage();
      } else {
        document.documentElement.style.visibility = "";
      }
    }
  });

  function bindLogoutButton() {
    const btn = document.getElementById("branchAdminLogoutButton");
    if (!btn || btn.dataset.logoutBound === "true") return;
    btn.dataset.logoutBound = "true";
    btn.addEventListener("click", () => {
      btn.disabled = true;
      logout();
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindLogoutButton, { once: true });
  } else {
    bindLogoutButton();
  }

  window.branchAdminApi = {
    get state() {
      return authState;
    },
    requestJson,
    mutateJson,
    ensureAuthenticated,
    refreshSession,
    logout,
    changePassword(currentPassword, newPassword) {
      return mutateJson("POST", `${API_BASE}/auth/change-password`, { currentPassword, newPassword });
    },
    getOrdersAndBookings() {
      const qs = authState.branchId ? `?branchId=${encodeURIComponent(authState.branchId)}` : "";
      return requestJson(`${API_BASE}/admin/orders-and-bookings${qs}`);
    },
    getCatalog() {
      return requestJson(`${API_BASE}/catalog`);
    },
    getPackages() {
      return requestJson(`${API_BASE}/admin/packages`);
    },
    getPosProducts() {
      return requestJson(`${API_BASE}/admin/branch-inventory/products`);
    },
    getPosSummary() {
      const qs = authState.branchId ? `?branchId=${encodeURIComponent(authState.branchId)}` : "";
      return requestJson(`${API_BASE}/admin/pos-summary${qs}`);
    },
    createPosSale(payload) {
      return mutateJson("POST", `${API_BASE}/admin/pos-sales`, {
        branchId: authState.branchId || payload.branchId || 1,
        ...payload
      });
    },
    getInventory() {
      return requestJson(`${API_BASE}/admin/branch-inventory`);
    },
    getInventoryLots() {
      return requestJson(`${API_BASE}/admin/inventory-lots`);
    },
    receiveInventory(payload) {
      return mutateJson("POST", `${API_BASE}/admin/branch-inventory/receive`, payload);
    },
    submitStockRequest(payload) {
      return mutateJson("POST", `${API_BASE}/admin/stock-requests`, {
        ref: payload.ref,
        productId: payload.productId,
        productName: payload.productName,
        qty: payload.qty,
        targetBranchId: payload.targetBranchId || null,
        date: payload.date,
        reason: payload.reason
      });
    },
    getBranchReportSummary(reportDate, options = {}) {
      const qs = reportDate ? `?reportDate=${encodeURIComponent(reportDate)}` : "";
      return requestJson(`${API_BASE}/admin/branch-reports/summary${qs}`, options);
    },
    submitDailyReport(payload) {
      return mutateJson("POST", `${API_BASE}/admin/branch-reports`, {
        branchId: authState.branchId || undefined,
        reportDate: payload.reportDate,
        reportData: payload.reportData || {
          orders: payload.orders || {},
          sales: payload.sales || {},
          cashChecking: payload.cashChecking || {},
          notes: payload.notes || ""
        }
      });
    },
    getDailyReports() {
      return requestJson(`${API_BASE}/admin/branch-reports`);
    },
    getCustomers() {
      return requestJson(`${API_BASE}/admin/customers?limit=200`);
    },
    getInquiries() {
      return requestJson(`${API_BASE}/admin/inquiries?limit=100`);
    },
    getNotifications() {
      return requestJson(`${API_BASE}/admin/notifications?limit=50`);
    },
    markNotificationRead(id) {
      return mutateJson("PATCH", `${API_BASE}/admin/notifications/${encodeURIComponent(id)}`, { isRead: true });
    },
    getConversations() {
      return requestJson(`${API_BASE}/admin/conversations?limit=200`);
    },
    replyConversation(conversationId, message) {
      return mutateJson("POST", `${API_BASE}/admin/conversations/${encodeURIComponent(conversationId)}/email-reply`, { message });
    },
    markConversationRead(conversationId) {
      return mutateJson("PATCH", `${API_BASE}/admin/conversations/${encodeURIComponent(conversationId)}`, { unreadCount: 0 }, {
        "X-Skip-Loading-Overlay": "1"
      });
    },
    getInternalMessages() {
      return requestJson(`${API_BASE}/admin/internal-messages`);
    },
    sendInternalMessage(branchId, body) {
      return mutateJson("POST", `${API_BASE}/admin/internal-messages`, {
        branchId: authState.branchId || branchId,
        body
      });
    },
    markInternalThreadRead(branchId) {
      const targetId = authState.branchId || branchId;
      return mutateJson("PATCH", `${API_BASE}/admin/internal-messages/${encodeURIComponent(targetId)}/read`, {}, {
        "X-Skip-Loading-Overlay": "1"
      });
    },
    getStaff() {
      return requestJson(`${API_BASE}/admin/staff`);
    },
    getShifts() {
      return requestJson(`${API_BASE}/admin/staff-shifts`);
    },
    createShift(payload) {
      return mutateJson("POST", `${API_BASE}/admin/staff-shifts`, {
        branchId: authState.branchId || undefined,
        ...payload
      });
    },
    updateShift(id, payload) {
      return mutateJson("PATCH", `${API_BASE}/admin/staff-shifts/${encodeURIComponent(id)}`, payload);
    },
    createOrderInquiry(payload) {
      return mutateJson("POST", `${API_BASE}/admin/inquiries`, {
        branchId: authState.branchId || undefined,
        ...payload
      });
    }
  };
})();
