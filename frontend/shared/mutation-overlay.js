(function () {
  "use strict";

  if (window.__angelizMutationOverlayInstalled || typeof window.fetch !== "function") {
    return;
  }
  window.__angelizMutationOverlayInstalled = true;

  const OVERLAY_ID = "angelizMutationOverlay";
  const STYLE_ID = "angelizMutationOverlayStyles";
  const MUTATING_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);
  const IGNORED_PATH_PATTERNS = [
    /\/api\/v1\/public\/shipping\/quote(?:$|\?)/i
  ];

  let inFlightCount = 0;
  let activeOverlayState = "idle";
  let hideTimerId = null;
  let pendingClickTimerId = null;
  let dialogEl = null;
  let spinnerEl = null;
  let iconEl = null;
  let titleEl = null;
  let messageEl = null;
  let dismissBtnEl = null;

  function injectStyles() {
    if (document.getElementById(STYLE_ID) || !document.head) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      dialog#${OVERLAY_ID} {
        position: fixed;
        inset: 0;
        margin: auto;
        border: 1px solid #f5d5de;
        border-radius: 20px;
        background: #ffffff;
        color: #3a2830;
        padding: 26px 28px;
        width: min(380px, calc(100vw - 32px));
        box-shadow: 0 24px 60px rgba(58, 40, 48, 0.18);
        font-family: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        text-align: center;
        z-index: 2147483647;
        outline: none;
      }
      dialog#${OVERLAY_ID}::backdrop {
        background: rgba(58, 40, 48, 0.42);
        backdrop-filter: blur(4px);
      }
      dialog#${OVERLAY_ID}[hidden],
      dialog#${OVERLAY_ID}:not([open]) {
        display: none;
      }
      #${OVERLAY_ID} .amo-body {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 12px;
      }
      #${OVERLAY_ID} .amo-spinner {
        width: 44px;
        height: 44px;
        border-radius: 50%;
        border: 3.5px solid #fdf0f3;
        border-top-color: #0e9e8b;
        animation: amoSpin 0.8s linear infinite;
      }
      #${OVERLAY_ID} .amo-icon {
        width: 44px;
        height: 44px;
        border-radius: 50%;
        display: grid;
        place-items: center;
        font-size: 20px;
        font-weight: 800;
      }
      #${OVERLAY_ID} .amo-icon.is-success {
        background: rgba(182, 255, 244, 0.16);
        color: #9a4560;
      }
      #${OVERLAY_ID} .amo-icon.is-error {
        background: #fdebec;
        color: #b91c1c;
      }
      #${OVERLAY_ID} .amo-title {
        margin: 0;
        font-size: 1.05rem;
        font-weight: 700;
        color: #9a4560;
      }
      #${OVERLAY_ID} .amo-msg {
        margin: 0;
        font-size: 0.92rem;
        line-height: 1.45;
        color: #6b5058;
      }
      #${OVERLAY_ID} .amo-dismiss {
        margin-top: 4px;
        border: 0;
        border-radius: 999px;
        background: linear-gradient(135deg, #b85a7a, #9a4560);
        color: #fff;
        font: inherit;
        font-size: 0.88rem;
        font-weight: 700;
        padding: 9px 22px;
        cursor: pointer;
      }
      #${OVERLAY_ID} .amo-dismiss:hover {
        background: linear-gradient(135deg, #b6fff4 0%, #69ffe8 28%, #32d4be 52%, #0e9e8b 78%, #0b8575 100%);
        color: #3a2830;
      }
      @keyframes amoSpin {
        to { transform: rotate(360deg); }
      }
    `;
    document.head.appendChild(style);
  }

  function ensureDialog() {
    injectStyles();
    if (dialogEl && dialogEl.isConnected) return dialogEl;
    const existing = document.getElementById(OVERLAY_ID);
    if (existing) {
      dialogEl = existing;
      spinnerEl = existing.querySelector(".amo-spinner");
      iconEl = existing.querySelector(".amo-icon");
      titleEl = existing.querySelector(".amo-title");
      messageEl = existing.querySelector(".amo-msg");
      dismissBtnEl = existing.querySelector(".amo-dismiss");
      return dialogEl;
    }
    if (!document.body) return null;

    dialogEl = document.createElement("dialog");
    dialogEl.id = OVERLAY_ID;
    dialogEl.setAttribute("aria-live", "assertive");
    dialogEl.setAttribute("aria-busy", "true");
    dialogEl.innerHTML = `
      <div class="amo-body">
        <div class="amo-spinner" aria-hidden="true"></div>
        <div class="amo-icon" hidden aria-hidden="true"></div>
        <h3 class="amo-title">Please wait…</h3>
        <p class="amo-msg">Processing your request…</p>
        <button type="button" class="amo-dismiss" hidden>OK</button>
      </div>
    `;
    spinnerEl = dialogEl.querySelector(".amo-spinner");
    iconEl = dialogEl.querySelector(".amo-icon");
    titleEl = dialogEl.querySelector(".amo-title");
    messageEl = dialogEl.querySelector(".amo-msg");
    dismissBtnEl = dialogEl.querySelector(".amo-dismiss");

    dialogEl.addEventListener("cancel", function (event) {
      if (inFlightCount > 0 || activeOverlayState === "loading") {
        event.preventDefault();
      }
    });
    dismissBtnEl.addEventListener("click", function () {
      hideOverlayNow();
    });
    dialogEl.addEventListener("click", function (event) {
      if (inFlightCount === 0 && activeOverlayState !== "loading" && event.target === dialogEl) {
        hideOverlayNow();
      }
    });

    document.body.appendChild(dialogEl);
    return dialogEl;
  }

  function hideOverlayNow() {
    if (hideTimerId) {
      clearTimeout(hideTimerId);
      hideTimerId = null;
    }
    if (pendingClickTimerId) {
      clearTimeout(pendingClickTimerId);
      pendingClickTimerId = null;
    }
    activeOverlayState = "idle";
    if (dialogEl) {
      dialogEl.setAttribute("aria-busy", "false");
      if (dialogEl.open) {
        try {
          dialogEl.close();
        } catch (_) {}
      }
    }
  }

  function sanitizeText(text) {
    if (!text) return "";
    return String(text)
      .replace(/\s*\(HTTP\s*\d+\)/gi, "")
      .replace(/\bfrom (the )?(database|backend|db)\b/gi, "")
      .replace(/\bto (the )?(database|backend|db)\b/gi, "")
      .replace(/\bin (the )?(database|backend|db)\b/gi, "")
      .replace(/\b(database|backend)\b/gi, "records")
      .replace(/\bDB\b/g, "records")
      .replace(/\s{2,}/g, " ")
      .trim();
  }

  function describeAction(method, url) {
    const path = String(url || "").toLowerCase();
    if (path.includes("/paymongo/checkout") || path.includes("/payment/checkout")) {
      return {
        loadingTitle: "Processing Payment…",
        loadingMessage: "Please wait while we process your payment.",
        successTitle: "Payment Updated",
        successMessage: "Your payment has been processed."
      };
    }
    if (path.includes("/received")) {
      return {
        loadingTitle: "Confirming Receipt…",
        loadingMessage: "Updating your order status.",
        successTitle: "Order Received",
        successMessage: "Thank you for confirming receipt."
      };
    }
    if (path.includes("/feedback") || path.includes("/reviews")) {
      return {
        loadingTitle: "Submitting Feedback…",
        loadingMessage: "Saving your rating and review.",
        successTitle: "Thank You!",
        successMessage: "Your feedback has been submitted."
      };
    }
    if (path.includes("/customer/orders")) {
      return {
        loadingTitle: "Placing Order…",
        loadingMessage: "Please wait while we place your order.",
        successTitle: "Order Placed",
        successMessage: "Your order has been placed."
      };
    }
    if (path.includes("/custom-cake-preview")) {
      return {
        loadingTitle: "Generating Preview…",
        loadingMessage: "Creating your cake design preview.",
        successTitle: "Preview Ready",
        successMessage: "Your cake preview is ready."
      };
    }
    if (path.includes("/custom-cake")) {
      return {
        loadingTitle: "Submitting Cake Request…",
        loadingMessage: "Please wait while we submit your custom cake details.",
        successTitle: "Request Submitted",
        successMessage: "Your custom cake request has been sent."
      };
    }
    if (path.includes("/catering-bookings")) {
      return {
        loadingTitle: method === "DELETE" ? "Removing Booking…" : "Saving Booking…",
        loadingMessage: "Please wait while we update your booking.",
        successTitle: method === "DELETE" ? "Booking Removed" : "Booking Saved",
        successMessage: method === "DELETE" ? "The booking has been removed." : "Your booking has been saved."
      };
    }
    if (path.includes("/inquiries")) {
      return {
        loadingTitle: "Sending Inquiry…",
        loadingMessage: "Please wait while we send your message.",
        successTitle: "Inquiry Sent",
        successMessage: "Thank you! Your inquiry has been received."
      };
    }
    if (path.includes("/login") || path.includes("/mfa")) {
      return {
        loadingTitle: "Signing In…",
        loadingMessage: "Verifying your credentials.",
        successTitle: "Signed In",
        successMessage: "Welcome back!"
      };
    }
    if (path.includes("/logout")) {
      return {
        loadingTitle: "Signing Out…",
        loadingMessage: "Please wait while we sign you out.",
        successTitle: "Signed Out",
        successMessage: "You have been signed out."
      };
    }
    if (path.includes("/register")) {
      return {
        loadingTitle: "Creating Account…",
        loadingMessage: "Setting up your account.",
        successTitle: "Account Created",
        successMessage: "Your account is ready."
      };
    }
    if (path.includes("/favorites")) {
      return {
        loadingTitle: "Updating Favorites…",
        loadingMessage: "Updating your favorites list.",
        successTitle: "Favorites Updated",
        successMessage: "Your favorites list has been updated."
      };
    }
    if (path.includes("/pos")) {
      return {
        loadingTitle: "Processing Sale…",
        loadingMessage: "Recording transaction details.",
        successTitle: "Sale Recorded",
        successMessage: "Transaction recorded successfully."
      };
    }
    if (method === "DELETE") {
      return {
        loadingTitle: "Removing…",
        loadingMessage: "Please wait while we remove this record.",
        successTitle: "Removed",
        successMessage: "The record has been removed."
      };
    }
    if (method === "PATCH" || method === "PUT") {
      return {
        loadingTitle: "Updating…",
        loadingMessage: "Saving your changes. Please wait.",
        successTitle: "Saved",
        successMessage: "Your changes have been saved."
      };
    }
    return {
      loadingTitle: "Saving…",
      loadingMessage: "Please wait while we complete your request.",
      successTitle: "Completed",
      successMessage: "Your request has been completed."
    };
  }

  function showLoading(actionInfo) {
    if (hideTimerId) {
      clearTimeout(hideTimerId);
      hideTimerId = null;
    }
    const dlg = ensureDialog();
    if (!dlg) return;

    activeOverlayState = "loading";
    dlg.setAttribute("aria-busy", "true");
    spinnerEl.hidden = false;
    iconEl.hidden = true;
    iconEl.className = "amo-icon";
    dismissBtnEl.hidden = true;
    titleEl.textContent = actionInfo.loadingTitle;
    messageEl.textContent = actionInfo.loadingMessage;

    if (document.activeElement && typeof document.activeElement.blur === "function" && !dlg.contains(document.activeElement)) {
      try {
        document.activeElement.blur();
      } catch (_) {}
    }

    if (!dlg.open) {
      try {
        dlg.showModal();
      } catch (_) {}
    }
  }

  function blockInputDuringMutation(event) {
    if (inFlightCount <= 0) return;
    if (event.type === "keydown" && event.key === "F5") return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }

  [
    "keydown",
    "keypress",
    "keyup",
    "mousedown",
    "pointerdown",
    "click",
    "submit",
    "touchstart",
    "input",
    "change"
  ].forEach(function (eventName) {
    window.addEventListener(eventName, blockInputDuringMutation, true);
  });

  function resolveRequestInfo(input, init) {
    let url = "";
    let method = "GET";
    let skipHeader = false;

    if (typeof input === "string") {
      url = input;
    } else if (input && typeof input.url === "string") {
      url = input.url;
      if (input.method) method = String(input.method);
      if (input.headers && typeof input.headers.get === "function") {
        skipHeader = input.headers.get("X-Skip-Loading-Overlay") === "1";
      }
    }

    if (init && init.method) {
      method = String(init.method);
    }
    method = method.toUpperCase();

    if (init && init.headers) {
      if (typeof init.headers.get === "function") {
        skipHeader = skipHeader || init.headers.get("X-Skip-Loading-Overlay") === "1";
      } else if (typeof init.headers === "object") {
        const hdr = init.headers["X-Skip-Loading-Overlay"] || init.headers["x-skip-loading-overlay"];
        skipHeader = skipHeader || String(hdr || "") === "1";
      }
    }

    return { url, method, skipHeader };
  }

  function shouldTrackRequest(info) {
    if (info.skipHeader) return false;
    if (!MUTATING_METHODS.has(info.method)) return false;
    const urlStr = String(info.url || "");
    if (!urlStr.includes("/api/")) return false;
    return !IGNORED_PATH_PATTERNS.some(function (rx) { return rx.test(urlStr); });
  }

  function describeTriggerElement(el) {
    const id = String(el?.id || "").toLowerCase();
    const text = String(el?.textContent || "").trim().toLowerCase();
    if (id.includes("login") || text.includes("log in") || text.includes("sign in")) {
      return { loadingTitle: "Signing In…", loadingMessage: "Verifying your credentials." };
    }
    if (id.includes("register") || text.includes("register") || text.includes("sign up")) {
      return { loadingTitle: "Creating Account…", loadingMessage: "Setting up your account." };
    }
    if (id.includes("reset") || text.includes("reset")) {
      return { loadingTitle: "Updating Password…", loadingMessage: "Please wait a moment." };
    }
    if (id.includes("contact") || text.includes("send message")) {
      return { loadingTitle: "Sending Inquiry…", loadingMessage: "Please wait while we send your message." };
    }
    if (text.includes("book") || text.includes("place order")) {
      return { loadingTitle: "Submitting Booking…", loadingMessage: "Please wait while we process your booking." };
    }
    if (text.includes("verify") || text.includes("confirm code")) {
      return { loadingTitle: "Verifying…", loadingMessage: "Please wait while we verify your email." };
    }
    if (text.includes("sign out") || text.includes("log out")) {
      return { loadingTitle: "Signing Out…", loadingMessage: "Please wait while we sign you out." };
    }
    return { loadingTitle: "Please wait…", loadingMessage: "Processing your request." };
  }

  function showImmediateLoading(actionInfo) {
    if (inFlightCount > 0) return;
    showLoading(actionInfo || { loadingTitle: "Please wait…", loadingMessage: "Processing your request." });
    if (pendingClickTimerId) clearTimeout(pendingClickTimerId);
    pendingClickTimerId = setTimeout(function () {
      pendingClickTimerId = null;
      if (inFlightCount === 0) {
        hideOverlayNow();
      }
    }, 1500);
  }

  window.angelizLoadingOverlay = {
    show: function (title, message) {
      showImmediateLoading({
        loadingTitle: title || "Please wait…",
        loadingMessage: message || "Processing your request."
      });
    },
    hide: function () {
      if (inFlightCount === 0) hideOverlayNow();
    }
  };

  document.addEventListener("submit", function (event) {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    if (typeof form.checkValidity === "function" && !form.checkValidity()) return;
    if (form.dataset.skipLoadingOverlay === "1") return;
    const submitter = event.submitter || form.querySelector('button[type="submit"], input[type="submit"]');
    showImmediateLoading(describeTriggerElement(submitter || form));
  }, true);

  const IMMEDIATE_BUTTON_SELECTOR = [
    ".checkout-submit-button",
    "[data-package-place-order]",
    "[data-profile-verify]",
    "[data-customer-logout]",
    "#sendOrderQuoteBtn",
    "#sendBookingQuoteBtn",
    "#updateWebsiteOrderStatus",
    "#updateBookingStatus",
    ".profile-order-received"
  ].join(", ");

  document.addEventListener("click", function (event) {
    if (!(event.target instanceof Element)) return;
    const btn = event.target.closest(IMMEDIATE_BUTTON_SELECTOR);
    if (!btn || btn.disabled || btn.hasAttribute("data-open-dialog")) return;
    const ownerForm = btn.form || btn.closest("form");
    if (ownerForm && btn.type !== "button" && typeof ownerForm.checkValidity === "function" && !ownerForm.checkValidity()) {
      return;
    }
    showImmediateLoading(describeTriggerElement(btn));
  }, true);

  const originalFetch = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    const info = resolveRequestInfo(input, init);
    if (!shouldTrackRequest(info)) {
      return originalFetch(input, init);
    }

    if (pendingClickTimerId) {
      clearTimeout(pendingClickTimerId);
      pendingClickTimerId = null;
    }
    const actionInfo = describeAction(info.method, info.url);
    inFlightCount += 1;
    showLoading(actionInfo);

    try {
      const response = await originalFetch(input, init);
      inFlightCount = Math.max(0, inFlightCount - 1);
      if (inFlightCount === 0) {
        hideOverlayNow();
      }
      return response;
    } catch (error) {
      inFlightCount = Math.max(0, inFlightCount - 1);
      if (inFlightCount === 0) {
        hideOverlayNow();
      }
      throw error;
    }
  };
})();


(function initGlobalInputEnhancers() {
  if (window.__angelizInputEnhancersInstalled) return;
  window.__angelizInputEnhancersInstalled = true;

  const STYLE_ID = "angeliz-global-input-enhancers-css";
  function ensureStyles() {
    if (document.getElementById(STYLE_ID) || !document.head) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = `
      .ag-pw-wrap { position: relative; display: flex; align-items: center; width: 100%; }
      .ag-pw-wrap > input { width: 100%; padding-right: 40px !important; box-sizing: border-box; }
      .ag-pw-eye {
        position: absolute; right: 8px; top: 50%; transform: translateY(-50%);
        width: 28px; height: 28px; display: inline-flex; align-items: center; justify-content: center;
        border: 0; background: transparent; color: #6b5058; cursor: pointer; padding: 0; border-radius: 6px;
      }
      .ag-pw-eye:hover { background: rgba(154, 69, 96, 0.1); color: #9a4560; }
      .ag-otp-group { display: inline-flex; gap: 6px; align-items: center; flex-wrap: nowrap; max-width: 100%; margin-top: 4px; box-sizing: border-box; }
      .ag-otp-group[hidden] { display: none !important; }
      .ag-otp-box {
        width: clamp(32px, 11vw, 40px) !important; flex: 0 1 40px; min-width: 0; height: 42px !important; padding: 0 !important;
        text-align: center; font-size: 1.08rem; font-weight: 700;
        border: 1.5px solid #d9bfc7; border-radius: 10px; background: #fff; color: #3a2830;
        box-sizing: border-box;
      }
      .ag-otp-box:focus { outline: none; border-color: #9a4560; box-shadow: 0 0 0 3px rgba(154, 69, 96, 0.14); }
      .ag-otp-box:disabled { opacity: 0.55; background: #f5f5f5; }
    `;
    document.head.appendChild(style);
  }

  const EYE_OPEN_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
  const EYE_OFF_SVG = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

  function enhancePasswordInput(input) {
    if (!input || input.dataset.agPwBound === "1" || !input.parentElement) return;
    input.dataset.agPwBound = "1";
    const wrap = document.createElement("div");
    wrap.className = "ag-pw-wrap";
    input.parentElement.insertBefore(wrap, input);
    wrap.appendChild(input);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ag-pw-eye";
    btn.setAttribute("aria-label", "Show password");
    btn.title = "Show password";
    btn.innerHTML = EYE_OPEN_SVG;
    btn.addEventListener("click", () => {
      const revealing = input.type === "password";
      input.type = revealing ? "text" : "password";
      btn.innerHTML = revealing ? EYE_OFF_SVG : EYE_OPEN_SVG;
      btn.setAttribute("aria-label", revealing ? "Hide password" : "Show password");
      btn.title = revealing ? "Hide password" : "Show password";
    });
    wrap.appendChild(btn);
  }

  function enhanceOtpInput(input) {
    if (!input || input.dataset.agOtpBound === "1" || !input.parentElement) return;
    input.dataset.agOtpBound = "1";
    const length = 6;
    const group = document.createElement("div");
    group.className = "ag-otp-group";
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", "6-digit OTP");

    const boxes = [];
    const syncToOriginal = () => {
      const joined = boxes.map(b => b.value.replace(/\D/g, "").slice(0, 1)).join("");
      input.value = joined;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    };

    const syncFromOriginal = () => {
      const digits = String(input.value || "").replace(/\D/g, "").slice(0, length);
      boxes.forEach((b, i) => {
        b.value = digits[i] || "";
        b.disabled = input.disabled;
      });
      group.hidden = input.hidden || input.style.display === "none";
    };

    for (let i = 0; i < length; i++) {
      const box = document.createElement("input");
      box.type = "text";
      box.inputMode = "numeric";
      box.maxLength = 1;
      box.className = "ag-otp-box";
      box.setAttribute("aria-label", `OTP digit ${i + 1} of ${length}`);
      box.addEventListener("input", () => {
        const clean = box.value.replace(/\D/g, "");
        if (clean.length > 1) {
          clean.slice(0, length - i).split("").forEach((ch, offset) => {
            if (boxes[i + offset]) boxes[i + offset].value = ch;
          });
          const nextIdx = Math.min(length - 1, i + clean.length);
          boxes[nextIdx]?.focus();
        } else {
          box.value = clean;
          if (clean && boxes[i + 1]) boxes[i + 1].focus();
        }
        syncToOriginal();
      });
      box.addEventListener("keydown", e => {
        if (e.key === "Backspace" && !box.value && boxes[i - 1]) {
          boxes[i - 1].focus();
          boxes[i - 1].value = "";
          syncToOriginal();
        } else if (e.key === "ArrowLeft" && boxes[i - 1]) {
          boxes[i - 1].focus();
        } else if (e.key === "ArrowRight" && boxes[i + 1]) {
          boxes[i + 1].focus();
        }
      });
      box.addEventListener("paste", e => {
        e.preventDefault();
        const pasted = (e.clipboardData?.getData("text") || "").replace(/\D/g, "").slice(0, length);
        if (!pasted) return;
        pasted.split("").forEach((ch, idx) => {
          if (boxes[idx]) boxes[idx].value = ch;
        });
        boxes[Math.min(length - 1, pasted.length - 1)]?.focus();
        syncToOriginal();
      });
      boxes.push(box);
      group.appendChild(box);
    }

    input.style.position = "absolute";
    input.style.opacity = "0";
    input.style.pointerEvents = "none";
    input.style.width = "1px";
    input.style.height = "1px";
    input.tabIndex = -1;
    input.insertAdjacentElement("afterend", group);
    syncFromOriginal();

    input.__agSyncOtpFromOriginal = syncFromOriginal;
    input.addEventListener("change", syncFromOriginal);
    const attrObs = new MutationObserver(syncFromOriginal);
    attrObs.observe(input, { attributes: true, attributeFilter: ["hidden", "disabled", "style"] });
    input.addEventListener("focus", () => {
      if (!group.hidden) boxes[0]?.focus();
    });
  }

  function enhanceLazyImage(img) {
    if (!img || img.tagName !== "IMG") return;
    if (img.dataset.eager === "true" || img.classList.contains("brand-logo-img") || img.closest(".hero-slide, .hero")) return;
    if (!img.getAttribute("loading")) img.setAttribute("loading", "lazy");
    if (!img.getAttribute("decoding")) img.setAttribute("decoding", "async");
  }

  function scanTree(root) {
    ensureStyles();
    if (!root || !root.querySelectorAll) return;
    root.querySelectorAll('input[type="password"]').forEach(enhancePasswordInput);
    root.querySelectorAll('input[autocomplete="one-time-code"]').forEach(enhanceOtpInput);
    root.querySelectorAll('img').forEach(enhanceLazyImage);
  }

  const start = () => {
    scanTree(document);
    const mo = new MutationObserver(mutations => {
      for (const m of mutations) {
        m.addedNodes.forEach(node => {
          if (node.nodeType === 1) {
            if (node.matches?.('input[type="password"]')) enhancePasswordInput(node);
            if (node.matches?.('input[autocomplete="one-time-code"]')) enhanceOtpInput(node);
            if (node.matches?.('img')) enhanceLazyImage(node);
            scanTree(node);
          }
        });
      }
    });
    if (document.body) mo.observe(document.body, { childList: true, subtree: true });
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();


(function initAdminHeaderEnhancements() {
  if (window.__angelizAdminHeaderEnhanced) return;
  window.__angelizAdminHeaderEnhanced = true;

  function openAdminCalendarModal() {
    let overlay = document.getElementById("agAdminCalendarOverlay");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "agAdminCalendarOverlay";
      overlay.style.cssText = "position:fixed;inset:0;z-index:9500;background:rgba(28,16,22,0.52);display:flex;align-items:center;justify-content:center;padding:16px;";
      overlay.innerHTML = `
        <div role="dialog" aria-modal="true" aria-labelledby="agCalTitle" style="background:#fff;border-radius:16px;max-width:760px;width:100%;max-height:88vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 24px 60px rgba(0,0,0,0.28);border:1px solid #f5d5de;">
          <div style="display:flex;align-items:center;justify-content:space-between;padding:14px 18px;border-bottom:1px solid #f5d5de;background:#fff8fa;">
            <div>
              <h2 id="agCalTitle" style="margin:0;font-size:1.05rem;color:#3a2830;">Scheduled Orders &amp; Bookings Calendar</h2>
              <p id="agCalSub" style="margin:2px 0 0;font-size:0.78rem;color:#6b5058;">Click any highlighted date to view scheduled orders and bookings.</p>
            </div>
            <div style="display:flex;align-items:center;gap:6px;">
              <button type="button" id="agCalPrev" style="padding:5px 10px;border-radius:8px;border:1px solid #e4c5d0;background:#fff;cursor:pointer;font-weight:700;">&lt;</button>
              <strong id="agCalMonthLabel" style="min-width:130px;text-align:center;font-size:0.9rem;color:#3a2830;"></strong>
              <button type="button" id="agCalNext" style="padding:5px 10px;border-radius:8px;border:1px solid #e4c5d0;background:#fff;cursor:pointer;font-weight:700;">&gt;</button>
            </div>
          </div>
          <div style="padding:14px 18px;overflow-y:auto;display:grid;gap:14px;">
            <div id="agCalGrid" style="display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:6px;"></div>
            <div id="agCalDayEvents" style="border-top:1px solid #f5d5de;padding-top:10px;font-size:0.86rem;color:#3a2830;"></div>
          </div>
          <div style="padding:10px 18px;border-top:1px solid #f5d5de;display:flex;justify-content:flex-end;gap:8px;background:#fff8fa;">
            <button type="button" id="agCalOpenOrders" style="padding:7px 14px;border-radius:9px;border:0;background:#8c4e60;color:#fff;font-weight:700;cursor:pointer;">Go to Order Management</button>
            <button type="button" id="agCalClose" style="padding:7px 14px;border-radius:9px;border:1px solid #e4c5d0;background:#fff;color:#3a2830;font-weight:700;cursor:pointer;">Close</button>
          </div>
        </div>
      `;
      document.body.appendChild(overlay);
      overlay.addEventListener("click", e => {
        if (e.target === overlay) overlay.style.display = "none";
      });
      overlay.querySelector("#agCalClose")?.addEventListener("click", () => {
        overlay.style.display = "none";
      });
      overlay.querySelector("#agCalOpenOrders")?.addEventListener("click", () => {
        overlay.style.display = "none";
        document.querySelector('a[data-admin-view="order-management"]')?.click();
      });
    }
    overlay.style.display = "flex";

    let cursor = new Date();
    cursor = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    let allEvents = [];
    const byDate = {};

    const escCal = v => String(v ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");

    const renderDayList = iso => {
      const box = overlay.querySelector("#agCalDayEvents");
      if (!box) return;
      const list = byDate[iso] || [];
      if (!list.length) {
        box.innerHTML = `<div style="color:#6b5058;">No scheduled orders or bookings on <strong>${escCal(iso)}</strong>.</div>`;
        return;
      }
      box.innerHTML = `<div style="font-weight:700;margin-bottom:6px;color:#9a4560;">${escCal(iso)} · ${list.length} scheduled item${list.length === 1 ? "" : "s"}</div>` +
        list.map(ev => `
          <div style="padding:8px 10px;border:1px solid #f5d5de;border-radius:10px;margin-bottom:6px;background:#fff8fa;display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            <div><strong>${escCal(ev.number || "")}</strong> · ${escCal(ev.title || "")}<br><span style="font-size:0.78rem;color:#6b5058;">${escCal(ev.customerName || "")}${ev.time ? ` · ${escCal(ev.time)}` : ""}${ev.fulfillment ? ` · ${escCal(ev.fulfillment)}` : ""}${ev.branchName ? ` · ${escCal(ev.branchName)}` : ""}</span></div>
            <span style="align-self:center;padding:2px 8px;border-radius:999px;background:#fdf0f3;color:#9a4560;font-weight:700;font-size:0.76rem;">${escCal(ev.status || "Pending")}</span>
          </div>
        `).join("");
    };

    const renderMonth = () => {
      const grid = overlay.querySelector("#agCalGrid");
      const label = overlay.querySelector("#agCalMonthLabel");
      if (!grid || !label) return;
      const y = cursor.getFullYear();
      const m = cursor.getMonth();
      label.textContent = cursor.toLocaleString("en-PH", { month: "long", year: "numeric" });
      grid.replaceChildren();
      ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].forEach(d => {
        const hd = document.createElement("div");
        hd.style.cssText = "text-align:center;font-size:0.74rem;font-weight:700;color:#6b5058;padding:4px 0;";
        hd.textContent = d;
        grid.appendChild(hd);
      });
      const firstDow = new Date(y, m, 1).getDay();
      const daysInMonth = new Date(y, m + 1, 0).getDate();
      for (let i = 0; i < firstDow; i++) grid.appendChild(document.createElement("div"));
      const todayIso = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      for (let day = 1; day <= daysInMonth; day++) {
        const iso = `${y}-${String(m + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
        const count = (byDate[iso] || []).length;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.style.cssText = `min-height:46px;border-radius:10px;border:1px solid ${count ? "#b85a7a" : "#f0e1e6"};background:${count ? "#fdf0f3" : (iso === todayIso ? "#f0fbf9" : "#fff")};cursor:pointer;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;font:inherit;color:#3a2830;`;
        btn.innerHTML = `<span style="font-weight:${iso === todayIso || count ? "700" : "500"};font-size:0.84rem;">${day}</span>` +
          (count ? `<span style="font-size:0.68rem;font-weight:700;padding:1px 6px;border-radius:999px;background:#8c4e60;color:#fff;">${count}</span>` : "");
        btn.addEventListener("click", () => renderDayList(iso));
        grid.appendChild(btn);
      }
    };

    const prevBtn = overlay.querySelector("#agCalPrev");
    const nextBtn = overlay.querySelector("#agCalNext");
    if (prevBtn) prevBtn.onclick = () => { cursor = new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1); renderMonth(); };
    if (nextBtn) nextBtn.onclick = () => { cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1); renderMonth(); };

    const dayBox = overlay.querySelector("#agCalDayEvents");
    if (dayBox) dayBox.innerHTML = '<div style="color:#6b5058;">Loading scheduled events…</div>';
    renderMonth();

    fetch("/api/v1/admin/calendar-events", { credentials: "include" })
      .then(r => (r.ok ? r.json() : { events: [] }))
      .then(d => {
        allEvents = Array.isArray(d.events) ? d.events : [];
        allEvents.forEach(ev => {
          if (!ev.date) return;
          if (!byDate[ev.date]) byDate[ev.date] = [];
          byDate[ev.date].push(ev);
        });
        renderMonth();
        const todayIso = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
        renderDayList(byDate[todayIso] ? todayIso : (allEvents[0]?.date || todayIso));
      })
      .catch(() => {
        if (dayBox) dayBox.innerHTML = '<div style="color:#a61d24;">Could not load calendar events.</div>';
      });
  }

  document.addEventListener("click", event => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    if (target.closest("#ownerAdminCalendarButton, #branchAdminCalendarButton")) {
      event.preventDefault();
      openAdminCalendarModal();
      return;
    }

    const notifItem = target.closest(".ac-notif-item");
    if (notifItem && !target.closest("[data-mark-notif], button")) {
      const text = (notifItem.textContent || "").toLowerCase();
      const popover = notifItem.closest(".ac-notif-popover");
      if (popover) popover.hidden = true;

      if (/message|chat|inquiry/.test(text)) {
        document.querySelector("#ownerAdminCommunicationButton, #branchAdminCommunicationButton")?.click();
      } else if (/stock|inventory|daily report|branch report/.test(text)) {
        const dest = document.querySelector('a[data-admin-view="branch-management"]')
          || document.querySelector('a[data-admin-view="branch-inventory"]');
        dest?.click();
      } else if (/support|ticket/.test(text)) {
        document.querySelector('a[data-admin-view="support-center"]')?.click();
      } else {
        document.querySelector('a[data-admin-view="order-management"]')?.click();
      }
    }
  });
})();
