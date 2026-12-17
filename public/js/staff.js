(() => {
  const loginPanel = document.querySelector('#staff-login-panel');
  const loginForm = document.querySelector('#staff-login-form');
  const loginError = document.querySelector('#staff-login-error');
  const dashboard = document.querySelector('#staff-dashboard');
  const complaintList = document.querySelector('#staff-complaints');
  const error = document.querySelector('#staff-error');
  const logout = document.querySelector('#staff-logout');
  const refresh = document.querySelector('#staff-refresh');
  const search = document.querySelector('#staff-search');
  const status = document.querySelector('#staff-status');
  const from = document.querySelector('#staff-from');
  const to = document.querySelector('#staff-to');
  const tokenKey = 'civicbridge_staff_token';
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);

  async function login(email, password) {
    const response = await fetch('/api/staff/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || 'Sign-in failed.');
    if (payload.role !== 'staff') throw new Error('This sign-in is not authorised for staff.');
    sessionStorage.setItem(tokenKey, payload.accessToken);
  }

  async function loadComplaints() {
    const token = sessionStorage.getItem(tokenKey);
    if (!token) return;
    error.hidden = true;
    const params = new URLSearchParams();
    if (search.value) params.set('search', search.value);
    if (status.value) params.set('status', status.value);
    if (from.value) params.set('from', from.value);
    if (to.value) params.set('to', to.value);
    const response = await fetch(`/api/staff/complaints?${params}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || 'Could not load complaints.');
    complaintList.replaceChildren();
    if (!payload.complaints.length) {
      const empty = document.createElement('p');
      empty.textContent = 'No complaints are assigned to this department.';
      complaintList.append(empty);
      return;
    }
    payload.complaints.forEach((complaint) => {
      const article = document.createElement('article');
      article.className = 'dashboard-card';
      const citizen = complaint.citizens || {};
      article.innerHTML = `
        <h2>${escapeHtml(complaint.reference_number)}</h2>
        <p><strong>${escapeHtml(complaint.category)}</strong> · ${escapeHtml(complaint.location)}</p>
        <p>${escapeHtml(complaint.description)}</p>
        <p><strong>Citizen:</strong> ${escapeHtml(citizen.full_name || 'Unknown')} · ${escapeHtml(citizen.phone || citizen.email || '')}</p>
        <label>Status <select data-status>
          ${['submitted','acknowledged','in_progress','awaiting_info','resolved','closed'].map((status) =>
            `<option value="${status}"${status === complaint.status ? ' selected' : ''}>${status.replace('_',' ')}</option>`).join('')}
        </select></label>
        ${payload.departments?.length ? `
        <label>Assign department <select data-department>
          ${payload.departments.map((department) =>
            `<option value="${escapeHtml(department.id)}">${escapeHtml(department.name)}</option>`).join('')}
        </select></label>` : ''}
        <label>Public update <input data-public-update maxlength="2000"></label>
        <label>Internal note <textarea data-note maxlength="5000" rows="3"></textarea></label>
        <button class="button button-primary" type="button" data-update>Save update</button>
      `;
      article.querySelector('[data-update]').addEventListener('click', async () => {
        const status = article.querySelector('[data-status]').value;
        const publicUpdate = article.querySelector('[data-public-update]').value;
        const note = article.querySelector('[data-note]').value;
        const department = article.querySelector('[data-department]');
        const updateResponse = await fetch('/api/staff/complaints', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            complaintId: complaint.id,
            status,
            publicUpdate,
            note,
            departmentId: department?.value || undefined,
          }),
        });
        const updatePayload = await updateResponse.json();
        if (!updateResponse.ok) throw new Error(updatePayload.error || 'Update failed.');
        await loadComplaints();
      });
      complaintList.append(article);
    });
  }

  function showDashboard() {
    loginPanel.hidden = true;
    dashboard.hidden = false;
    logout.hidden = false;
  }

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    loginError.hidden = true;
    try {
      await login(loginForm.elements.namedItem('email').value, loginForm.elements.namedItem('password').value);
      showDashboard();
      await loadComplaints();
    } catch (caught) {
      loginError.textContent = caught.message;
      loginError.hidden = false;
    }
  });
  refresh.addEventListener('click', () => loadComplaints().catch((caught) => {
    error.textContent = caught.message;
    error.hidden = false;
  }));
  [search, status, from, to].forEach((control) => {
    control.addEventListener(control === search ? 'search' : 'change', () => {
      loadComplaints().catch((caught) => {
        error.textContent = caught.message;
        error.hidden = false;
      });
    });
  });
  logout.addEventListener('click', () => {
    sessionStorage.removeItem(tokenKey);
    dashboard.hidden = true;
    logout.hidden = true;
    loginPanel.hidden = false;
  });

  if (sessionStorage.getItem(tokenKey)) {
    showDashboard();
    loadComplaints().catch((caught) => {
      error.textContent = caught.message;
      error.hidden = false;
    });
  }
})();
