(function () {
  "use strict";

  const STYLE_ID = "agTablePaginationStyle";
  function ensureStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = [
      "tr.ag-page-hidden { display: none !important; }",
      ".ag-table-pager { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; padding: 12px 16px; border-top: 1px solid #f2e3e6; background: #fffcfd; font-family: inherit; }",
      ".ag-pager-info { font-size: 12px; font-weight: 600; color: #7a5c66; font-variant-numeric: tabular-nums; }",
      ".ag-pager-controls { display: inline-flex; align-items: center; gap: 8px; }",
      ".ag-pager-btn { height: 32px; padding: 0 12px; border-radius: 9px; border: 1px solid #e4c5d0; background: #fff; color: #9a4560; font-family: inherit; font-size: 12px; font-weight: 700; cursor: pointer; transition: background 0.15s ease, border-color 0.15s ease; }",
      ".ag-pager-btn:hover:not(:disabled) { background: #fdf0f3; border-color: #c56f91; }",
      ".ag-pager-btn:disabled { opacity: 0.45; cursor: not-allowed; }",
      ".ag-pager-page { font-size: 12px; font-weight: 700; color: #514249; font-variant-numeric: tabular-nums; min-width: 74px; text-align: center; }",
      "@media (max-width: 600px) { .ag-table-pager { justify-content: center; padding: 10px 12px; } }"
    ].join("\n");
    document.head.append(style);
  }

  function isEmptyStateRow(tr) {
    if (!tr || tr.tagName !== "TR") return true;
    if (tr.dataset.filterEmpty === "true") return true;
    if (tr.id === "accountSearchEmpty") return true;
    if (tr.children.length === 1 && tr.children[0].hasAttribute("colspan")) return true;
    if (tr.querySelector(".table-empty, .sbr-empty, [role='alert']")) return true;
    return false;
  }

  let pagerSeq = 0;

  function paginateTable(tbodyOrSelector, options = {}) {
    const tbody = typeof tbodyOrSelector === "string"
      ? document.querySelector(tbodyOrSelector)
      : tbodyOrSelector;
    if (!tbody) return;
    ensureStyles();

    const pageSize = Math.max(1, Number(options.pageSize) || 12);
    if (!tbody.dataset.agPagerKey) {
      pagerSeq += 1;
      tbody.dataset.agPagerKey = `pager-${pagerSeq}`;
    }
    const pagerKey = tbody.dataset.agPagerKey;
    const anchor = tbody.closest(".table-container, .table-wrap, .sbr-table-wrap") || tbody.closest("table") || tbody;
    const parent = anchor.parentElement;
    let pager = parent ? parent.querySelector(`.ag-table-pager[data-ag-pager-for="${pagerKey}"]`) : null;

    const allRows = Array.from(tbody.children).filter(el => el.tagName === "TR");
    const matchedRows = [];
    allRows.forEach(tr => {
      if (isEmptyStateRow(tr)) {
        tr.classList.remove("ag-page-hidden");
        return;
      }
      if (tr.hidden || tr.style.display === "none") {
        tr.classList.remove("ag-page-hidden");
        return;
      }
      matchedRows.push(tr);
    });

    const totalItems = matchedRows.length;
    if (totalItems <= pageSize) {
      matchedRows.forEach(tr => tr.classList.remove("ag-page-hidden"));
      tbody.dataset.agPage = "1";
      if (pager) pager.hidden = true;
      return;
    }

    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    const currentPage = options.resetPage
      ? 1
      : Math.max(1, Math.min(totalPages, Number(tbody.dataset.agPage) || 1));
    tbody.dataset.agPage = String(currentPage);

    const startIdx = (currentPage - 1) * pageSize;
    const endIdx = startIdx + pageSize;
    matchedRows.forEach((tr, idx) => {
      tr.classList.toggle("ag-page-hidden", idx < startIdx || idx >= endIdx);
    });

    if (!pager && parent) {
      pager = document.createElement("nav");
      pager.className = "ag-table-pager";
      pager.dataset.agPagerFor = pagerKey;
      pager.setAttribute("aria-label", options.label || "Table pagination");
      anchor.insertAdjacentElement("afterend", pager);
    }
    if (!pager) return;
    pager.hidden = false;

    const showStart = startIdx + 1;
    const showEnd = Math.min(totalItems, endIdx);
    pager.innerHTML =
      `<span class="ag-pager-info">Showing ${showStart}–${showEnd} of ${totalItems}</span>` +
      `<div class="ag-pager-controls">` +
        `<button type="button" class="ag-pager-btn" data-ag-prev ${currentPage <= 1 ? "disabled" : ""}>Prev</button>` +
        `<span class="ag-pager-page">Page ${currentPage} / ${totalPages}</span>` +
        `<button type="button" class="ag-pager-btn" data-ag-next ${currentPage >= totalPages ? "disabled" : ""}>Next</button>` +
      `</div>`;

    pager.querySelector("[data-ag-prev]")?.addEventListener("click", () => {
      if (currentPage > 1) {
        tbody.dataset.agPage = String(currentPage - 1);
        paginateTable(tbody, { ...options, resetPage: false });
      }
    });
    pager.querySelector("[data-ag-next]")?.addEventListener("click", () => {
      if (currentPage < totalPages) {
        tbody.dataset.agPage = String(currentPage + 1);
        paginateTable(tbody, { ...options, resetPage: false });
      }
    });
  }

  window.angelizPaginateTable = paginateTable;
})();
