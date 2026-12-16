(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let toastTimer;
  function showToast(msg) {
    const t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
  }

  const SYSTEM_CURRENCY = 'PHP (₱)';
  const TIMEZONES = [
    'Asia/Manila',
    'UTC',
    'Asia/Singapore',
    'Asia/Tokyo',
    'America/Los_Angeles',
    'America/New_York',
    'Europe/London'
  ];

  const DEFAULT_MAIN_BRANCH_NAME = 'Angeliz Cakes Main Branch';
  const DEFAULT_PICKUP_ADDRESS = 'Brgy.18 Cabangan West Casa Erin Building Ground Flr. Brgy, 570 Rizal St, Old Albay District, Legazpi City, 4500 Albay';
  const DEFAULT_CONTACT_PHONE = '0917-187-8820';
  const DEFAULT_CONTACT_EMAIL = 'maeguiriba@gmail.com';
  const DEFAULT_OPERATING_HOURS = '8am-8pm (Mon-Sat) 8am-6pm (Sun)';

  let currentSettings = {
    businessName: 'Angeliz Cakes',
    currency: 'PHP (₱)',
    timezone: 'Asia/Manila',
    mainBranchName: DEFAULT_MAIN_BRANCH_NAME,
    pickupAddress: DEFAULT_PICKUP_ADDRESS,
    contactPhone: DEFAULT_CONTACT_PHONE,
    contactEmail: DEFAULT_CONTACT_EMAIL,
    operatingHours: DEFAULT_OPERATING_HOURS,
    mfaRoles: []
  };
  let trustedDevices = [];
  let activeDeviceContext = null;

  function formatMfaLabel(roles) {
    if (!Array.isArray(roles) || !roles.length) return 'Disabled (No roles)';
    const labels = { super_admin: 'Super Admin', admin: 'Branch Admin', customer: 'Customer' };
    return roles.map(r => labels[r] || r).join(', ');
  }

  function applySettingsToDom() {
    if ($('set-business')) $('set-business').textContent = currentSettings.businessName;
    if ($('set-currency')) $('set-currency').textContent = currentSettings.currency;
    if ($('set-timezone')) $('set-timezone').textContent = currentSettings.timezone;
    if ($('set-main-branch')) $('set-main-branch').textContent = currentSettings.mainBranchName || DEFAULT_MAIN_BRANCH_NAME;
    if ($('set-pickup-address')) $('set-pickup-address').textContent = currentSettings.pickupAddress || DEFAULT_PICKUP_ADDRESS;
    if ($('set-contact-phone')) $('set-contact-phone').textContent = currentSettings.contactPhone || DEFAULT_CONTACT_PHONE;
    if ($('set-contact-email')) $('set-contact-email').textContent = currentSettings.contactEmail || DEFAULT_CONTACT_EMAIL;
    if ($('set-operating-hours')) $('set-operating-hours').textContent = currentSettings.operatingHours || DEFAULT_OPERATING_HOURS;
    if ($('sec-twofa')) $('sec-twofa').textContent = formatMfaLabel(currentSettings.mfaRoles);
  }

  function renderTrustedDevices() {
    const list = $('trustedDeviceList');
    if (!list) return;
    const trustBtn = $('trustCurrentDeviceBtn');
    const hasCurrent = trustedDevices.some(d => Boolean(d.isCurrent));
    if (trustBtn) trustBtn.hidden = hasCurrent;
    if (!trustedDevices.length) {
      list.innerHTML = '<p class="device-empty">No trusted devices registered yet. Click "Trust This Device" below or complete a one-time email verification login.</p>';
      return;
    }
    list.innerHTML = trustedDevices.map(device => {
      const lastUsed = device.lastUsedAt ? new Date(device.lastUsedAt).toLocaleString('en-PH') : 'Unknown';
      const detail = [device.ipAddress ? `IP: ${device.ipAddress}` : '', `Last used: ${lastUsed}`].filter(Boolean).join(' · ');
      const currentTag = device.isCurrent
        ? ' <span style="display:inline-block;margin-left:6px;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;background:#e0fff9;color: #9a4560;">Current device</span>'
        : '';
      return `
        <div class="device-row">
          <div>
            <div class="strong">${esc(device.deviceName || 'Trusted Device')}${currentTag}</div>
            <div class="muted">${esc(detail)}</div>
          </div>
          <button class="btn btn-outline btn-sm" type="button" data-remove-device="${esc(device.id)}">Revoke</button>
        </div>
      `;
    }).join('');
  }

  async function showDeviceManager(branchAdmin = null) {
    activeDeviceContext = branchAdmin
      ? { adminId: branchAdmin.id, name: branchAdmin.name || branchAdmin.email || 'Branch Admin', email: branchAdmin.email || '' }
      : null;
    const modalTitle = activeDeviceContext
      ? `Manage Trusted Devices · ${activeDeviceContext.name}`
      : 'Manage Trusted Devices';
    const modalNote = activeDeviceContext
      ? 'Trusted devices registered to this Branch Admin account skip the one-time email verification code on future logins until revoked. Only Owner Admin can manage these devices.'
      : 'Trusted devices registered to your Super Admin account skip the one-time email verification code on future logins until revoked.';
    openModal(modalTitle, `
      <p class="device-note">${esc(modalNote)}</p>
      <div style="margin-bottom:12px;">
        <button class="btn btn-primary btn-sm" type="button" id="trustCurrentDeviceBtn" hidden>Trust This Device</button>
      </div>
      <div class="device-list" id="trustedDeviceList"><p class="muted">Loading trusted devices…</p></div>
    `, null, 'Close');
    try {
      const res = activeDeviceContext
        ? await window.ownerAdminApi.getBranchAdminTrustedDevices(activeDeviceContext.adminId)
        : await window.ownerAdminApi.getTrustedDevices();
      trustedDevices = Array.isArray(res.items) ? res.items : [];
      if (!activeDeviceContext && $('sec-sessions')) {
        $('sec-sessions').textContent = `${trustedDevices.length} device${trustedDevices.length === 1 ? '' : 's'}`;
      }
      renderTrustedDevices();
    } catch (err) {
      const list = $('trustedDeviceList');
      if (list) list.innerHTML = `<p role="alert" style="color:#a61d24;">Error loading trusted devices: ${esc(err.message || 'Connection failed')}</p>`;
    }
  }

  $('manageDevices')?.addEventListener('click', () => showDeviceManager(null));

  $('editSettings')?.addEventListener('click', () => {
    const tzOpts = TIMEZONES.map(tz => `<option value="${esc(tz)}"${currentSettings.timezone === tz ? ' selected' : ''}>${esc(tz)}</option>`).join('');
    openModal('Edit System Settings & Main Branch', `
      <label class="field">Business Name
        <input id="s-business" value="${esc(currentSettings.businessName)}">
      </label>
      <label class="field">Currency (system-wide)
        <input id="s-currency" value="${esc(SYSTEM_CURRENCY)}" readonly disabled>
      </label>
      <label class="field">Timezone
        <select id="s-timezone">${tzOpts}</select>
      </label>
      <label class="field">Main Branch Name (Used for Pick-ups)
        <input id="s-main-branch" maxlength="140" value="${esc(currentSettings.mainBranchName || DEFAULT_MAIN_BRANCH_NAME)}">
      </label>
      <label class="field">Main Branch / Pick-up Address
        <textarea id="s-pickup-address" rows="3" maxlength="300" style="width:100%;padding:9px 11px;border:1px solid #eadbe0;border-radius:10px;font:inherit;">${esc(currentSettings.pickupAddress || DEFAULT_PICKUP_ADDRESS)}</textarea>
      </label>
      <label class="field">Main Contact Phone
        <input id="s-contact-phone" maxlength="60" value="${esc(currentSettings.contactPhone || DEFAULT_CONTACT_PHONE)}">
      </label>
      <label class="field">Main Contact Email
        <input id="s-contact-email" type="email" maxlength="140" value="${esc(currentSettings.contactEmail || DEFAULT_CONTACT_EMAIL)}">
      </label>
      <label class="field">Operating Hours
        <input id="s-operating-hours" maxlength="140" value="${esc(currentSettings.operatingHours || DEFAULT_OPERATING_HOURS)}">
      </label>
    `, async () => {
      const emailVal = $('s-contact-email').value.trim();
      if (!emailVal || !emailVal.includes('@')) {
        alert('Please enter a valid contact email address.');
        return false;
      }
      const next = {
        businessName: $('s-business').value.trim() || 'Angeliz Cakes',
        currency: SYSTEM_CURRENCY,
        timezone: $('s-timezone').value,
        mainBranchName: $('s-main-branch').value.trim() || DEFAULT_MAIN_BRANCH_NAME,
        pickupAddress: $('s-pickup-address').value.trim() || DEFAULT_PICKUP_ADDRESS,
        contactPhone: $('s-contact-phone').value.trim() || DEFAULT_CONTACT_PHONE,
        contactEmail: emailVal,
        operatingHours: $('s-operating-hours').value.trim() || DEFAULT_OPERATING_HOURS
      };
      try {
        const res = await window.ownerAdminApi.updateSystemSettings(next);
        currentSettings = { ...currentSettings, ...(res.settings || next) };
        applySettingsToDom();
        window.ownerAdminApi.applySystemSettings?.(currentSettings);
        showToast('System settings & main branch info saved');
        return true;
      } catch (err) {
        alert(err.message || 'Could not save system settings.');
        return false;
      }
    });
  });

  $('manageSecurity')?.addEventListener('click', () => {
    const hasRole = r => Array.isArray(currentSettings.mfaRoles) && currentSettings.mfaRoles.includes(r);
    openModal('Security & Access', `
      <fieldset class="field" style="border:1px solid #eadbe0;border-radius:10px;padding:12px;">
        <legend style="font-size:13px;font-weight:700;padding:0 6px;">Multi-Factor Authentication (Select Roles)</legend>
        <label style="display:flex;align-items:center;gap:8px;margin-top:6px;font-weight:500;">
          <input type="checkbox" id="mfa-super_admin" value="super_admin"${hasRole('super_admin') ? ' checked' : ''}> Super Admin (with Trusted Device remembering)
        </label>
        <label style="display:flex;align-items:center;gap:8px;margin-top:6px;font-weight:500;">
          <input type="checkbox" id="mfa-admin" value="admin"${hasRole('admin') ? ' checked' : ''}> Branch Admin (with Trusted Device remembering)
        </label>
        <label style="display:flex;align-items:center;gap:8px;margin-top:6px;font-weight:500;">
          <input type="checkbox" id="mfa-customer" value="customer"${hasRole('customer') ? ' checked' : ''}> Customer
        </label>
      </fieldset>
    `, async () => {
      const selectedRoles = ['super_admin', 'admin', 'customer'].filter(r => $(`mfa-${r}`)?.checked);
      try {
        const res = await window.ownerAdminApi.updateSystemSettings({
          mfaRoles: selectedRoles
        });
        currentSettings = { ...currentSettings, ...(res.settings || { mfaRoles: selectedRoles }) };
        applySettingsToDom();
        window.ownerAdminApi.applySystemSettings?.(currentSettings);
        showToast('Security settings saved');
        return true;
      } catch (err) {
        alert(err.message || 'Could not save security settings.');
        return false;
      }
    });
  });

  let onSaveHandler = null;
  function openModal(title, bodyHTML, onSave, saveLabel = 'Save changes') {
    const modal = $('modal');
    if (!modal) return;
    $('modalTitle').textContent = title;
    $('modalBody').innerHTML = bodyHTML;
    $('modalSave').textContent = saveLabel;
    const cancelBtn = modal.querySelector('.modal-footer .btn-outline');
    if (cancelBtn) cancelBtn.hidden = !onSave;
    onSaveHandler = onSave;
    modal.classList.add('open');
    document.body.style.overflow = 'hidden';
  }
  function closeModal() {
    const modal = $('modal');
    if (!modal) return;
    modal.classList.remove('open');
    document.body.style.overflow = '';
    onSaveHandler = null;
  }
  $('modalSave')?.addEventListener('click', async () => {
    const saveBtn = $('modalSave');
    if (!onSaveHandler) return closeModal();
    if (saveBtn?.disabled) return;
    if (saveBtn) saveBtn.disabled = true;
    try {
      const res = await onSaveHandler();
      if (res !== false) closeModal();
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  });
  $('modalCancel')?.addEventListener('click', closeModal);
  $('modal')?.addEventListener('click', e => { if (e.target === $('modal')) closeModal(); });
  document.addEventListener('keydown', e => {
    const modal = $('modal');
    if (e.key === 'Escape' && modal && modal.classList.contains('open')) {
      closeModal();
    }
  });
  $('modalBody')?.addEventListener('click', async e => {
    const trustBtn = e.target.closest('#trustCurrentDeviceBtn');
    if (trustBtn) {
      trustBtn.disabled = true;
      try {
        if (activeDeviceContext) {
          await window.ownerAdminApi.trustCurrentDeviceForBranchAdmin(activeDeviceContext.adminId);
          const res = await window.ownerAdminApi.getBranchAdminTrustedDevices(activeDeviceContext.adminId);
          trustedDevices = Array.isArray(res.items) ? res.items : [];
          updateBranchAdminDeviceButton(activeDeviceContext.adminId, trustedDevices.length);
        } else {
          await window.ownerAdminApi.trustCurrentDevice();
          const res = await window.ownerAdminApi.getTrustedDevices();
          trustedDevices = Array.isArray(res.items) ? res.items : [];
          if ($('sec-sessions')) {
            $('sec-sessions').textContent = `${trustedDevices.length} device${trustedDevices.length === 1 ? '' : 's'}`;
          }
        }
        renderTrustedDevices();
        showToast('This device is now trusted');
      } catch (err) {
        alert(err.message || 'Could not trust this device.');
        trustBtn.disabled = false;
      }
      return;
    }
    const button = e.target.closest('button[data-remove-device]');
    if (!button) return;
    const deviceId = button.dataset.removeDevice;
    button.disabled = true;
    try {
      if (activeDeviceContext) {
        await window.ownerAdminApi.deleteBranchAdminTrustedDevice(activeDeviceContext.adminId, deviceId);
        trustedDevices = trustedDevices.filter(d => String(d.id) !== String(deviceId));
        updateBranchAdminDeviceButton(activeDeviceContext.adminId, trustedDevices.length);
      } else {
        await window.ownerAdminApi.deleteTrustedDevice(deviceId);
        trustedDevices = trustedDevices.filter(d => String(d.id) !== String(deviceId));
        if ($('sec-sessions')) {
          $('sec-sessions').textContent = `${trustedDevices.length} device${trustedDevices.length === 1 ? '' : 's'}`;
        }
      }
      renderTrustedDevices();
      showToast('Trusted device revoked');
    } catch (err) {
      alert(err.message || 'Could not revoke trusted device.');
      button.disabled = false;
    }
  });

  function updateBranchAdminDeviceButton(adminId, count) {
    const btn = document.querySelector(`button[data-branch-admin-devices="${CSS.escape(String(adminId))}"]`);
    if (!btn) return;
    btn.textContent = count > 0 ? `Devices (${count})` : 'Manage Devices';
    btn.title = count > 0
      ? `${count} trusted device${count === 1 ? '' : 's'} registered for this Branch Admin`
      : 'Manage trusted devices for this Branch Admin';
  }

  async function loadSystemManagementFromDb() {
    if (!window.ownerAdminApi) return;

    const ownerEmailEl = $('systemOwnerEmail');
    let ownerEmail = window.ownerAdminApi.state?.user?.email || window.ownerAdminApi.state?.profile?.email || '';
    if (!ownerEmail) {
      try {
        const me = await window.ownerAdminApi.requestJson('/api/v1/auth/me');
        ownerEmail = me.user?.email || '';
      } catch (_err) {}
    }
    if (ownerEmailEl) ownerEmailEl.textContent = ownerEmail || 'Not available';

    try {
      const [settingsRes, devicesRes] = await Promise.all([
        window.ownerAdminApi.getSystemSettings(),
        window.ownerAdminApi.getTrustedDevices().catch(() => ({ items: [] }))
      ]);
      if (settingsRes.settings) {
        currentSettings = { ...currentSettings, ...settingsRes.settings };
        applySettingsToDom();
        window.ownerAdminApi.applySystemSettings?.(currentSettings);
      }
      trustedDevices = Array.isArray(devicesRes.items) ? devicesRes.items : [];
      if ($('sec-sessions')) {
        $('sec-sessions').textContent = `${trustedDevices.length} device${trustedDevices.length === 1 ? '' : 's'}`;
      }
    } catch (err) {
      showToast(err.message || 'Could not load system settings.');
    }

    const adminRowsBody = $('systemAdminRows');
    if (adminRowsBody) {
      try {
        const res = await window.ownerAdminApi.getBranchAdmins();
        const admins = Array.isArray(res.items) ? res.items : [];
        adminRowsBody.querySelectorAll('tr[data-db-admin]').forEach(tr => tr.remove());
        admins.forEach(a => {
          const tr = document.createElement('tr');
          tr.dataset.dbAdmin = 'true';
          const tdName = document.createElement('td');
          tdName.className = 'strong';
          tdName.textContent = a.name || a.email || 'Branch Admin';
          const tdEmail = document.createElement('td');
          tdEmail.textContent = a.email || '—';
          const tdBranch = document.createElement('td');
          tdBranch.textContent = a.branchName || (a.branchId ? `Branch #${a.branchId}` : 'Unassigned');
          const tdStatus = document.createElement('td');
          const badge = document.createElement('span');
          const inactive = String(a.status || '').toLowerCase() === 'inactive' || a.isActive === false;
          badge.className = inactive ? 'badge badge-gray' : 'badge badge-teal';
          badge.textContent = inactive ? 'Inactive' : 'Active';
          tdStatus.append(badge);
          const tdAction = document.createElement('td');
          const btn = document.createElement('button');
          btn.className = 'btn btn-outline btn-sm';
          btn.type = 'button';
          btn.dataset.branchAdminDevices = String(a.id);
          const devCount = Number(a.trustedDeviceCount || 0);
          btn.textContent = devCount > 0 ? `Devices (${devCount})` : 'Manage Devices';
          btn.title = devCount > 0
            ? `${devCount} trusted device${devCount === 1 ? '' : 's'} registered for this Branch Admin`
            : 'Manage trusted devices for this Branch Admin';
          btn.addEventListener('click', () => showDeviceManager(a));
          tdAction.append(btn);
          tr.append(tdName, tdEmail, tdBranch, tdStatus, tdAction);
          adminRowsBody.append(tr);
        });
      } catch (err) {
        const errRow = document.createElement('tr');
        errRow.dataset.dbAdmin = 'true';
        errRow.innerHTML = `<td colspan="5" role="alert" style="color:#a61d24;">Error loading branch admins: ${esc(err.message || 'Connection failed')}</td>`;
        adminRowsBody.append(errRow);
      }
    }

    const sessionRowsBody = $('systemSessionRows');
    if (sessionRowsBody) {
      try {
        const histRes = await window.ownerAdminApi.getLoginHistory();
        const sessions = Array.isArray(histRes.items) ? histRes.items : [];
        if (!sessions.length) {
          sessionRowsBody.innerHTML = '<tr><td colspan="6" class="muted">No login sessions recorded yet.</td></tr>';
        } else {
          sessionRowsBody.replaceChildren(...sessions.slice(0, 30).map(item => {
            const tr = document.createElement('tr');
            const tdAcc = document.createElement('td');
            tdAcc.className = 'strong';
            tdAcc.textContent = item.account || item.email || '—';
            const tdRole = document.createElement('td');
            tdRole.textContent = item.role === 'super_admin' ? 'Super Admin' : item.role === 'admin' ? 'Branch Admin' : (item.role || 'Customer');
            const tdRes = document.createElement('td');
            const rBadge = document.createElement('span');
            const resText = String(item.result || 'Successful');
            rBadge.className = /block|fail/i.test(resText) ? 'badge badge-gray' : 'badge badge-teal';
            rBadge.textContent = resText;
            tdRes.append(rBadge);
            const tdLoc = document.createElement('td');
            if (item.latitude != null && item.longitude != null) {
              const link = document.createElement('a');
              link.href = `https://maps.google.com/?q=${encodeURIComponent(`${item.latitude},${item.longitude}`)}`;
              link.target = '_blank';
              link.rel = 'noopener noreferrer';
              link.style.color = '#0d7a6c';
              link.style.fontWeight = '600';
              link.textContent = item.location || `${item.latitude}, ${item.longitude}`;
              tdLoc.append(link);
            } else {
              tdLoc.textContent = item.location || (item.ipAddress ? `IP: ${item.ipAddress}` : '—');
            }
            const tdDev = document.createElement('td');
            tdDev.textContent = String(item.device || 'Browser').slice(0, 48);
            const tdTime = document.createElement('td');
            const dt = item.createdAt ? new Date(item.createdAt) : null;
            tdTime.textContent = dt && !Number.isNaN(dt.getTime())
              ? dt.toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: currentSettings.timezone || 'Asia/Manila' })
              : '—';
            tr.append(tdAcc, tdRole, tdRes, tdLoc, tdDev, tdTime);
            return tr;
          }));
        }
      } catch (err) {
        sessionRowsBody.innerHTML = `<tr><td colspan="6" role="alert" style="color:#a61d24;">Error loading session locations: ${esc(err.message || 'Connection failed')}</td></tr>`;
      }
    }

    const auditList = $('systemAuditLogList');
    if (auditList) {
      try {
        const res = await window.ownerAdminApi.getAuditLogs();
        const logs = Array.isArray(res.items) ? res.items : [];
        if (!logs.length) {
          auditList.innerHTML = '<div class="log-row"><span class="muted">No activity logs recorded yet.</span></div>';
        } else {
          auditList.replaceChildren(...logs.slice(0, 25).map(log => {
            const row = document.createElement('div');
            row.className = 'log-row';
            const text = document.createElement('span');
            text.className = 'muted';
            text.textContent = `${log.changedBy || 'System'} · ${log.action} (${log.entity} #${log.entityId})`;
            const tag = document.createElement('span');
            tag.className = 'tag';
            const d = log.createdAt ? new Date(log.createdAt) : null;
            tag.textContent = d && !Number.isNaN(d.getTime())
              ? d.toLocaleTimeString('en-PH', { hour: '2-digit', minute: '2-digit', timeZone: currentSettings.timezone || 'Asia/Manila' })
              : '';
            row.append(text, tag);
            return row;
          }));
        }
      } catch (err) {
        auditList.innerHTML = `<div class="log-row"><span role="alert" style="color:#a61d24;">Error loading activity logs: ${esc(err.message || 'Connection failed')}</span></div>`;
      }
    }
  }

  window.refreshOwnerSystemManagement = loadSystemManagementFromDb;
  loadSystemManagementFromDb();
})();
