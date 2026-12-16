(function () {
  'use strict';

  const accountSearch = document.getElementById('accountSearch');
  const accountRowsBody = document.getElementById('registeredAccountRows');
  const accountSearchEmpty = document.getElementById('accountSearchEmpty');
  const currentMonth = new Date();
  let accountRows = [];

  function formatDate(dateVal) {
    const d = dateVal ? new Date(dateVal) : null;
    if (!d || Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' });
  }

  function makeCell(text, className) {
    const td = document.createElement('td');
    td.textContent = text;
    if (className) td.className = className;
    return td;
  }

  function renderCustomers(customers) {
    accountRowsBody.querySelectorAll('[data-account-row]').forEach(tr => tr.remove());
    accountRows = customers.map(c => {
      const tr = document.createElement('tr');
      tr.dataset.accountRow = '';
      const isBlocked = Boolean(c.isBlocked || c.isActive === false);
      const statusTd = document.createElement('td');
      const badge = document.createElement('span');
      badge.className = `badge ${isBlocked ? 'badge-red' : 'badge-teal'}`;
      badge.textContent = isBlocked ? 'Blocked' : 'Active';
      statusTd.append(badge);

      const actionTd = document.createElement('td');
      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = `btn btn-sm ${isBlocked ? 'btn-teal' : 'btn-danger'}`;
      toggleBtn.textContent = isBlocked ? 'Unblock' : 'Block';
      toggleBtn.addEventListener('click', async () => {
        const nextBlocked = !isBlocked;
        if (!confirm(`${nextBlocked ? 'Block' : 'Unblock'} ${c.name || c.email}?`)) return;
        toggleBtn.disabled = true;
        try {
          await window.ownerAdminApi.updateCustomer(c.id, { isBlocked: nextBlocked, isActive: !nextBlocked });
          await loadCustomersFromDb();
        } catch (err) {
          alert(err.message || 'Could not update customer status.');
          toggleBtn.disabled = false;
        }
      });
      actionTd.append(toggleBtn);

      const sym = window.angelizCurrencySymbol || '₱';
      const totalSpentVal = Number(c.totalSpent || 0);
      const fullAddress = [c.address, c.city, c.postalCode].filter(Boolean).join(', ') || 'Not provided';
      tr.append(
        makeCell(c.name || 'Unnamed Customer', 'strong'),
        makeCell(c.email || '—'),
        makeCell(formatDate(c.createdAt || c.customerSince)),
        makeCell(c.phone || 'Not provided'),
        makeCell(fullAddress),
        makeCell(String(Number(c.orderCount || 0))),
        makeCell(`${sym}${totalSpentVal.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`),
        makeCell(formatDate(c.lastOrderDate)),
        statusTd,
        actionTd
      );
      accountRowsBody.insertBefore(tr, accountSearchEmpty);
      return tr;
    });

    const registeredThisMonth = customers.filter(c => {
      const d = (c.createdAt || c.customerSince) ? new Date(c.createdAt || c.customerSince) : null;
      return d && !Number.isNaN(d.getTime())
        && d.getFullYear() === currentMonth.getFullYear()
        && d.getMonth() === currentMonth.getMonth();
    });

    document.getElementById('customerTotalAccounts').textContent = String(customers.length);
    document.getElementById('customerNewThisMonth').textContent = String(registeredThisMonth.length);
    accountSearchEmpty.innerHTML = '<td colspan="10">No registered accounts found matching your search.</td>';
    applyCustomerSearchFilter();
  }

  function applyCustomerSearchFilter(resetPage = false) {
    const query = accountSearch.value.trim().toLowerCase();
    let visibleRows = 0;
    accountRows.forEach(row => {
      const searchableText = Array.from(row.cells)
        .map(cell => cell.textContent.toLowerCase())
        .join(' ');
      const matches = !query || searchableText.includes(query);
      row.hidden = !matches;
      if (matches) visibleRows += 1;
    });
    accountSearchEmpty.hidden = visibleRows > 0;
    window.angelizPaginateTable?.(accountRowsBody, { pageSize: 15, resetPage });
  }

  async function loadCustomersFromDb() {
    if (!window.ownerAdminApi?.getCustomers) return;
    try {
      const data = await window.ownerAdminApi.getCustomers();
      renderCustomers(Array.isArray(data.items) ? data.items : []);
    } catch (error) {
      console.error('Could not load customers from database:', error);
      accountRowsBody.querySelectorAll('[data-account-row]').forEach(tr => tr.remove());
      accountSearchEmpty.hidden = false;
      accountSearchEmpty.innerHTML = `<td colspan="10" role="alert" style="color:#a61d24;">Error loading customers: ${String(error.message || 'Connection failed').replace(/[<>&]/g, '')}</td>`;
    }
  }

  accountSearch.addEventListener('input', () => applyCustomerSearchFilter(true));

  async function loadLoginHistoryFromDb() {
    const loginBody = document.getElementById('loginAttemptRows');
    if (!loginBody || !window.ownerAdminApi?.getLoginHistory) return;
    try {
      const data = await window.ownerAdminApi.getLoginHistory();
      const items = Array.isArray(data.items) ? data.items : [];
      if (!items.length) {
        loginBody.innerHTML = '<tr><td colspan="5" class="muted">No login or logout events recorded yet.</td></tr>';
        return;
      }
      loginBody.replaceChildren(...items.map(item => {
        const tr = document.createElement('tr');
        const tdAccount = makeCell(item.account || 'Unknown', 'strong');
        const tdEmail = makeCell(item.email || '—');
        const d = item.createdAt ? new Date(item.createdAt) : null;
        const dateStr = d && !Number.isNaN(d.getTime())
          ? d.toLocaleString('en-PH', { month: 'short', day: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
          : '—';
        const tdDate = makeCell(dateStr);
        const tdDevice = makeCell(String(item.device || 'Browser').slice(0, 64));
        const tdResult = document.createElement('td');
        const badge = document.createElement('span');
        const isFailed = item.action === 'login_failed';
        const isLogout = item.action === 'logout';
        badge.className = isFailed ? 'badge badge-failed' : isLogout ? 'badge badge-gray' : 'badge badge-success';
        badge.textContent = item.result || (isFailed ? 'Failed' : isLogout ? 'Logged Out' : 'Successful');
        tdResult.append(badge);
        tr.append(tdAccount, tdEmail, tdDate, tdDevice, tdResult);
        return tr;
      }));
      window.angelizPaginateTable?.(loginBody, { pageSize: 12 });
    } catch (err) {
      loginBody.innerHTML = `<tr><td colspan="5" role="alert" style="color:#a61d24;">Error loading login/logout history: ${String(err.message || 'Connection failed').replace(/[<>&]/g, '')}</td></tr>`;
    }
  }

  window.refreshOwnerCustomerManagement = function () {
    loadCustomersFromDb();
    loadLoginHistoryFromDb();
  };
  window.refreshOwnerCustomerManagement();
})();
