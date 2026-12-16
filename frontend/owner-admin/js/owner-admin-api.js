"use strict";

(function () {
  const API_BASE = "/api/v1";
  let csrfTokenCache = "";
  let authState = {
    authenticated: false,
    user: null,
    profile: null,
    branches: [],
    activeBranchId: null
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
    const headerBrand = "Angeliz Cakes";
    const sidebarOwnerName = "Arch. Maria Mae Angela V. Guiriba";
    const initials = "MG";

    const nameEl = document.querySelector(".ac-name");
    const initialsEl = document.querySelector(".ac-avatar-initials");
    const headerNameEl = document.querySelector(".owner-admin-profile-name");
    if (nameEl) {
      nameEl.textContent = sidebarOwnerName;
      fitSidebarAdminName(nameEl);
      requestAnimationFrame(() => fitSidebarAdminName(nameEl));
    }
    if (initialsEl) initialsEl.textContent = initials;
    if (headerNameEl) {
      headerNameEl.textContent = headerBrand;
      headerNameEl.title = headerBrand;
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
      if (me.user?.role !== "super_admin") {
        authState.authenticated = false;
        return false;
      }
      if (me.user?.mustChangePassword) {
        authState = {
          authenticated: true,
          user: me.user,
          profile: me.user,
          branches: [],
          activeBranchId: null
        };
        return true;
      }
      const [profileRes, ctxRes] = await Promise.all([
        requestJson(`${API_BASE}/admin/profile`, { cache: "no-store" }).catch(() => ({})),
        requestJson(`${API_BASE}/admin/branch-context`, { cache: "no-store" }).catch(() => ({}))
      ]);
      authState = {
        authenticated: true,
        user: me.user,
        profile: profileRes.profile || me.user,
        branches: Array.isArray(ctxRes.branches) ? ctxRes.branches : [],
        activeBranchId: ctxRes.activeBranchId ?? null
      };
      applyProfileToShell();
      return true;
    } catch (_err) {
      authState.authenticated = false;
      return false;
    }
  }

  function applySystemSettings(settings) {
    if (!settings || typeof settings !== "object") return;
    window.angelizSystemSettings = settings;
    const match = String(settings.currency || "PHP (₱)").match(/\(([^)]+)\)/);
    window.angelizCurrencySymbol = match ? match[1] : "₱";
    document.dispatchEvent(new CustomEvent("angeliz:system-settings-updated", { detail: settings }));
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
        <div style="width:100%;max-width:440px;max-height:calc(100vh - 32px);overflow-y:auto;background:#fff;border:1px solid #f5d5de;border-radius:20px;padding:24px;box-shadow:0 24px 64px rgba(58,40,48,0.28);font-family:'Inter','Segoe UI',system-ui,sans-serif;color:#3a2830;">
          <h2 id="forcePwdTitle" style="margin:0 0 8px;font-size:20px;font-weight:800;color:#9a4560;">Change Temporary Password</h2>
          <p style="margin:0 0 18px;font-size:13px;line-height:1.5;color:#6b5058;">
            Your administrator account requires a password update (at least 12 characters) before continuing.
          </p>
          <form id="forcePwdForm" novalidate>
            <label style="display:block;margin-bottom:12px;font-size:12px;font-weight:700;color:#6b5058;">
              Current Temporary Password
              <input id="forcePwdCurrent" type="password" autocomplete="current-password" required style="margin-top:6px;width:100%;height:42px;padding:0 12px;border:1px solid #e4c5d0;border-radius:10px;font:inherit;font-size:13.5px;color:#3a2830;box-sizing:border-box;">
            </label>
            <label style="display:block;margin-bottom:12px;font-size:12px;font-weight:700;color:#6b5058;">
              New Password (min. 12 characters)
              <input id="forcePwdNew" type="password" autocomplete="new-password" minlength="12" maxlength="128" required style="margin-top:6px;width:100%;height:42px;padding:0 12px;border:1px solid #e4c5d0;border-radius:10px;font:inherit;font-size:13.5px;color:#3a2830;box-sizing:border-box;">
            </label>
            <label style="display:block;margin-bottom:14px;font-size:12px;font-weight:700;color:#6b5058;">
              Confirm New Password
              <input id="forcePwdConfirm" type="password" autocomplete="new-password" minlength="12" maxlength="128" required style="margin-top:6px;width:100%;height:42px;padding:0 12px;border:1px solid #e4c5d0;border-radius:10px;font:inherit;font-size:13.5px;color:#3a2830;box-sizing:border-box;">
            </label>
            <p id="forcePwdError" role="alert" style="margin:0 0 12px;min-height:18px;font-size:12.5px;font-weight:600;color:#a61d24;"></p>
            <div style="display:flex;gap:10px;justify-content:flex-end;">
              <button type="button" id="forcePwdLogoutBtn" style="height:40px;padding:0 16px;border-radius:10px;border:1px solid #e4c5d0;background:#fff;color:#9a4560;font:inherit;font-size:13px;font-weight:700;cursor:pointer;">Sign Out</button>
              <button type="submit" id="forcePwdSubmitBtn" style="height:40px;padding:0 18px;border-radius:10px;border:none;background:linear-gradient(135deg,#b6fff4,#32d4be,#0e9e8b);color:#3a2830;font:inherit;font-size:13px;font-weight:800;cursor:pointer;">Update Password</button>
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
    requestJson(`${API_BASE}/system-settings`, { cache: "no-store" })
      .then(res => applySystemSettings(res.settings))
      .catch(() => {});
    return authState;
  }

  async function logout() {
    try {
      await mutateJson("POST", `${API_BASE}/auth/logout`, {});
    } catch (_err) {}
    csrfTokenCache = "";
    authState = { authenticated: false, user: null, profile: null, branches: [], activeBranchId: null };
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
    const btn = document.getElementById("ownerAdminLogoutButton");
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

  window.ownerAdminApi = {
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
    applySystemSettings,
    getBranches() {
      return requestJson(`${API_BASE}/admin/branch-management?limit=100`);
    },
    createBranch(payload) {
      return mutateJson("POST", `${API_BASE}/admin/branches`, payload);
    },
    updateBranch(branchId, payload) {
      return mutateJson("PATCH", `${API_BASE}/admin/branch-management/${encodeURIComponent(branchId)}`, payload);
    },
    deleteBranch(branchId) {
      return mutateJson("DELETE", `${API_BASE}/admin/branches/${encodeURIComponent(branchId)}`);
    },
    getBranchAdmins() {
      return requestJson(`${API_BASE}/admin/branch-admins`);
    },
    createBranchAdmin(payload) {
      return mutateJson("POST", `${API_BASE}/admin/branch-admins`, payload);
    },
    getBranchReports() {
      return requestJson(`${API_BASE}/admin/branch-reports?limit=100`);
    },
    getStaffShifts() {
      return requestJson(`${API_BASE}/admin/staff-shifts?limit=200`);
    },
    updateBranchReport(id, payload) {
      return mutateJson("PATCH", `${API_BASE}/admin/branch-reports/${encodeURIComponent(id)}`, payload);
    },
    getOrdersAndBookings(branchId) {
      const qs = branchId ? `?branchId=${encodeURIComponent(branchId)}` : "";
      return requestJson(`${API_BASE}/admin/orders-and-bookings${qs}`);
    },
    updateOrderStatus(orderId, payload) {
      return mutateJson("PATCH", `${API_BASE}/admin/orders/${encodeURIComponent(orderId)}/status`, payload);
    },
    updateBookingStatus(bookingId, payload) {
      return mutateJson("PATCH", `${API_BASE}/admin/bookings/${encodeURIComponent(bookingId)}/status`, payload);
    },
    getProducts() {
      return requestJson(`${API_BASE}/admin/products?limit=200`);
    },
    createProduct(payload) {
      return mutateJson("POST", `${API_BASE}/admin/products`, payload);
    },
    updateProduct(id, payload) {
      return mutateJson("PATCH", `${API_BASE}/admin/products/${encodeURIComponent(id)}`, payload);
    },
    deleteProduct(id) {
      return mutateJson("DELETE", `${API_BASE}/admin/products/${encodeURIComponent(id)}`);
    },
    getPackages() {
      return requestJson(`${API_BASE}/admin/packages`);
    },
    createPackage(payload) {
      return mutateJson("POST", `${API_BASE}/admin/catering-packages`, payload);
    },
    updatePackage(id, payload) {
      return mutateJson("PATCH", `${API_BASE}/admin/catering-packages/${encodeURIComponent(id)}`, payload);
    },
    deletePackage(id) {
      return mutateJson("DELETE", `${API_BASE}/admin/catering-packages/${encodeURIComponent(id)}`);
    },
    getCustomers() {
      return requestJson(`${API_BASE}/admin/customers?limit=200`);
    },
    updateCustomer(id, payload) {
      return mutateJson("PATCH", `${API_BASE}/admin/customers/${encodeURIComponent(id)}`, payload);
    },
    emailCustomer(id, message) {
      return mutateJson("POST", `${API_BASE}/admin/customers/${encodeURIComponent(id)}/email`, { message });
    },
    getInquiries() {
      return requestJson(`${API_BASE}/admin/inquiries?limit=200`);
    },
    getConversations() {
      return requestJson(`${API_BASE}/admin/conversations?limit=200`);
    },
    replyConversation(conversationId, message) {
      return mutateJson("POST", `${API_BASE}/admin/conversations/${encodeURIComponent(conversationId)}/email-reply`, { message });
    },
    updateConversation(conversationId, payload) {
      return mutateJson("PATCH", `${API_BASE}/admin/conversations/${encodeURIComponent(conversationId)}`, payload);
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
      return mutateJson("POST", `${API_BASE}/admin/internal-messages`, { branchId, body });
    },
    markInternalThreadRead(branchId) {
      return mutateJson("PATCH", `${API_BASE}/admin/internal-messages/${encodeURIComponent(branchId)}/read`, {}, {
        "X-Skip-Loading-Overlay": "1"
      });
    },
    getPromotions() {
      return requestJson(`${API_BASE}/admin/promotions?limit=100`);
    },
    createPromotion(payload) {
      return mutateJson("POST", `${API_BASE}/admin/promotions`, payload);
    },
    updatePromotion(id, payload) {
      return mutateJson("PATCH", `${API_BASE}/admin/promotions/${encodeURIComponent(id)}`, payload);
    },
    deletePromotion(id) {
      return mutateJson("DELETE", `${API_BASE}/admin/promotions/${encodeURIComponent(id)}`);
    },
    getCustomizationOptions(options = {}) {
      return requestJson(`${API_BASE}/admin/customization-options?limit=200`, options);
    },
    createCustomizationOption(payload) {
      return mutateJson("POST", `${API_BASE}/admin/customization-options`, payload);
    },
    deleteCustomizationOption(id) {
      return mutateJson("DELETE", `${API_BASE}/admin/customization-options/${encodeURIComponent(id)}`);
    },
    replaceCustomizationOptionsBulk(payload) {
      return mutateJson("PUT", `${API_BASE}/admin/customization-options/bulk`, payload);
    },
    getNotifications() {
      return requestJson(`${API_BASE}/admin/notifications?limit=50`);
    },
    markNotificationRead(id) {
      return mutateJson("PATCH", `${API_BASE}/admin/notifications/${encodeURIComponent(id)}`, { isRead: true });
    },
    getPortfolioImages(limit = 12, offset = 0) {
      const safeLimit = Math.max(1, Math.min(200, Number(limit) || 12));
      const safeOffset = Math.max(0, Number(offset) || 0);
      return requestJson(`${API_BASE}/admin/portfolio-images?limit=${safeLimit}&offset=${safeOffset}`);
    },
    async uploadPortfolioImage(formData) {
      invalidateGetCache();
      const doUpload = async token => {
        const res = await fetch(`${API_BASE}/admin/portfolio-images`, {
          method: "POST",
          credentials: "include",
          headers: { "X-CSRF-Token": token },
          body: formData
        });
        const data = await res.json().catch(() => ({}));
        return { res, data };
      };
      try {
        let { res, data } = await doUpload(await getCsrfToken());
        if (!res.ok && res.status === 403 && /csrf/i.test(String(data.error || data.message || ""))) {
          ({ res, data } = await doUpload(await getCsrfToken(true)));
        }
        if (!res.ok) throw new Error(data.error || `Upload failed (${res.status})`);
        return data;
      } finally {
        invalidateGetCache();
      }
    },
    deletePortfolioImage(id) {
      return mutateJson("DELETE", `${API_BASE}/admin/portfolio-images/${encodeURIComponent(id)}`);
    },
    getFeedback() {
      return requestJson(`${API_BASE}/admin/feedback?limit=200`);
    },
    updateFeedback(id, payload) {
      return mutateJson("PATCH", `${API_BASE}/admin/feedback/${encodeURIComponent(id)}`, payload);
    },
    getInventoryLots() {
      return requestJson(`${API_BASE}/admin/inventory-lots?limit=100`);
    },
    getAuditLogs() {
      return requestJson(`${API_BASE}/admin/audit-logs?limit=100`);
    },
    getLoginHistory() {
      return requestJson(`${API_BASE}/admin/login-history`);
    },
    getBranchAdminTrustedDevices(adminId) {
      return requestJson(`${API_BASE}/admin/branch-admins/${encodeURIComponent(adminId)}/trusted-devices`);
    },
    trustCurrentDeviceForBranchAdmin(adminId) {
      return mutateJson("POST", `${API_BASE}/admin/branch-admins/${encodeURIComponent(adminId)}/trusted-devices`, {});
    },
    deleteBranchAdminTrustedDevice(adminId, deviceId) {
      return mutateJson("DELETE", `${API_BASE}/admin/branch-admins/${encodeURIComponent(adminId)}/trusted-devices/${encodeURIComponent(deviceId)}`);
    },
    getSystemSettings() {
      return requestJson(`${API_BASE}/system-settings`);
    },
    updateSystemSettings(payload) {
      return mutateJson("PATCH", `${API_BASE}/admin/system-settings`, payload);
    },
    getTrustedDevices() {
      return requestJson(`${API_BASE}/admin/trusted-devices`);
    },
    trustCurrentDevice() {
      return mutateJson("POST", `${API_BASE}/admin/trusted-devices`, {});
    },
    deleteTrustedDevice(id) {
      return mutateJson("DELETE", `${API_BASE}/admin/trusted-devices/${encodeURIComponent(id)}`);
    },
    verifyMfaCode(code) {
      return mutateJson("POST", `${API_BASE}/auth/mfa/verify`, { code });
    },
    getBranchSettings() {
      return requestJson(`${API_BASE}/admin/branch-settings?limit=50`);
    },
    updateBranchSettings(id, payload) {
      return mutateJson("PATCH", `${API_BASE}/admin/branch-settings/${encodeURIComponent(id)}`, payload);
    }
  };
})();
