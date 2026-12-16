(function () {
  'use strict';

  const accountSearch = document.getElementById('accountSearch');
  const accountRows = document.getElementById('registeredAccountRows');
  const emptyRow = document.getElementById('accountSearchEmpty');
  const currentDate = new Date();
  let rows = [];

  function formatDate(dateVal) {
    const date = dateVal ? new Date(dateVal) : null;
    if (!date || Number.isNaN(date.getTime())) return '—';
    return date.toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' });
  }

  function isRegisteredThisMonth(dateVal) {
    const now = new Date();
    const date = dateVal ? new Date(dateVal) : null;
    if (!date || Number.isNaN(date.getTime())) return false;
    return date.getFullYear() === now.getFullYear()
      && date.getMonth() === now.getMonth();
  }

  function makeCell(text, className) {
    const cell = document.createElement('td');
    cell.textContent = text;
    if (className) cell.className = className;
    return cell;
  }

  function applySearchFilter(resetPage = false) {
    const query = (accountSearch?.value || '').trim().toLowerCase();
    let visibleRows = 0;

    rows.forEach(row => {
      const searchableText = Array.from(row.cells)
        .map(cell => cell.textContent.toLowerCase())
        .join(' ');
      const matches = !query || searchableText.includes(query);
      row.hidden = !matches;
      if (matches) visibleRows += 1;
    });

    if (emptyRow) {
      emptyRow.innerHTML = `<td colspan="5" class="muted">${rows.length ? 'No registered accounts match your search.' : 'No customer accounts found.'}</td>`;
      emptyRow.hidden = visibleRows > 0;
    }
    window.angelizPaginateTable?.(accountRows, { pageSize: 15, resetPage });
  }

  function renderCustomers(customers) {
    accountRows.querySelectorAll('tr[data-account-row]').forEach(tr => tr.remove());
    rows = customers.map(customer => {
      const row = document.createElement('tr');
      row.dataset.accountRow = '';
      const fullAddress = [customer.address, customer.city, customer.postalCode].filter(Boolean).join(', ') || 'Not provided';
      row.append(
        makeCell(customer.name || 'Unnamed Customer', 'strong'),
        makeCell(customer.email || '—'),
        makeCell(formatDate(customer.createdAt || customer.customerSince)),
        makeCell(customer.phone || 'Not provided'),
        makeCell(fullAddress)
      );
      accountRows.insertBefore(row, emptyRow);
      return row;
    });

    document.getElementById('kpiTotal').textContent = String(customers.length);
    document.getElementById('kpiNew').textContent = String(
      customers.filter(customer => isRegisteredThisMonth(customer.createdAt || customer.customerSince)).length
    );
    applySearchFilter();
  }

  async function loadCustomersFromDb() {
    if (!window.branchAdminApi?.getCustomers) return;
    try {
      const data = await window.branchAdminApi.getCustomers();
      const list = Array.isArray(data.items) ? data.items : [];
      renderCustomers(list);
    } catch (error) {
      console.error('Could not load branch customers from database:', error);
      accountRows.querySelectorAll('tr[data-account-row]').forEach(tr => tr.remove());
      emptyRow.hidden = false;
      emptyRow.innerHTML = `<td colspan="5" role="alert" style="color:#a61d24;">Error loading customers: ${String(error.message || 'Connection failed').replace(/[<>&]/g, '')}</td>`;
    }
  }

  accountSearch?.addEventListener('input', () => applySearchFilter(true));

  window.refreshBranchCustomers = loadCustomersFromDb;
  loadCustomersFromDb();
})();
