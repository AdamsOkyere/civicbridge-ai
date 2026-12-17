(() => {
  const loginPanel = document.querySelector('#management-login-panel');
  const loginForm = document.querySelector('#management-login-form');
  const loginError = document.querySelector('#management-login-error');
  const dashboard = document.querySelector('#management-dashboard');
  const counts = document.querySelector('#management-counts');
  const departments = document.querySelector('#management-departments');
  const categories = document.querySelector('#management-categories');
  const locations = document.querySelector('#management-locations');
  const recent = document.querySelector('#management-recent');
  const error = document.querySelector('#management-error');
  const logout = document.querySelector('#management-logout');
  const refresh = document.querySelector('#management-refresh');
  const from = document.querySelector('#management-from');
  const to = document.querySelector('#management-to');
  const tokenKey = 'civicbridge_management_token';
  const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);

  async function loadSummary() {
    const token = sessionStorage.getItem(tokenKey);
    const params = new URLSearchParams();
    if (from.value) params.set('from', from.value);
    if (to.value) params.set('to', to.value);
    const response = await fetch(`/api/management/summary?${params}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || 'Could not load management data.');
    counts.replaceChildren();
    Object.entries(payload.counts).forEach(([label, value]) => {
      const card = document.createElement('div');
      card.className = 'metric-card';
      card.innerHTML = `<strong>${value}</strong><span>${label.replace('_', ' ')}</span>`;
      counts.append(card);
    });
    departments.replaceChildren();
    payload.departmentCounts.forEach((department) => {
      const card = document.createElement('article');
      card.className = 'dashboard-card';
      card.innerHTML = `<h2>${escapeHtml(department.name)}</h2><p><strong>${department.count}</strong> complaints</p>`;
      departments.append(card);
    });
    categories.replaceChildren();
    (payload.categoryCounts || []).forEach((item) => {
      const card = document.createElement('article');
      card.className = 'dashboard-card';
      card.innerHTML = `<h2>${escapeHtml(item.name)}</h2><p><strong>${item.count}</strong> complaints</p>`;
      categories.append(card);
    });
    locations.replaceChildren();
    (payload.locationCounts || []).forEach((item) => {
      const card = document.createElement('article');
      card.className = 'dashboard-card';
      card.innerHTML = `<h2>${escapeHtml(item.name)}</h2><p><strong>${item.count}</strong> complaints</p>`;
      locations.append(card);
    });
    recent.replaceChildren();
    (payload.recent || []).forEach((complaint) => {
      const card = document.createElement('article');
      card.className = 'dashboard-card';
      const status = escapeHtml(complaint.classification_status || 'pending');
      card.innerHTML = `
        <h2>${escapeHtml(complaint.category)}</h2>
        <p>Classification: ${status}</p>
        <p>${escapeHtml(complaint.classification_explanation || 'No recommendation yet.')}</p>
        <label>Confirm department
          <select data-department>
            ${payload.departmentCounts.map((department) =>
              `<option value="${escapeHtml(department.id)}">${escapeHtml(department.name)}</option>`).join('')}
          </select>
        </label>
        <button class="button button-primary" type="button" data-recommend>Get recommendation</button>
        <button class="button button-secondary" type="button" data-route>Confirm routing</button>
      `;
      const action = async (actionName) => {
        const departmentId = card.querySelector('[data-department]').value;
        const response = await fetch('/api/management/classify', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            complaintId: complaint.id,
            action: actionName,
            departmentId: actionName === 'route' ? departmentId : undefined,
          }),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Classification failed.');
        await loadSummary();
      };
      card.querySelector('[data-recommend]').addEventListener('click', () => action('recommend').catch((caught) => {
        error.textContent = caught.message;
        error.hidden = false;
      }));
      card.querySelector('[data-route]').addEventListener('click', () => action('route').catch((caught) => {
        error.textContent = caught.message;
        error.hidden = false;
      }));
      recent.append(card);
    });
  }

  loginForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    loginError.hidden = true;
    const response = await fetch('/api/staff/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: loginForm.elements.namedItem('email').value,
        password: loginForm.elements.namedItem('password').value,
      }),
    });
    const payload = await response.json();
    if (!response.ok || payload.role !== 'management') {
      loginError.textContent = !response.ok ? payload.error : 'This sign-in is not authorised for management.';
      loginError.hidden = false;
      return;
    }
    sessionStorage.setItem(tokenKey, payload.accessToken);
    loginPanel.hidden = true;
    dashboard.hidden = false;
    logout.hidden = false;
    try { await loadSummary(); } catch (caught) {
      error.textContent = caught.message;
      error.hidden = false;
    }
  });
  refresh.addEventListener('click', () => loadSummary().catch((caught) => {
    error.textContent = caught.message;
    error.hidden = false;
  }));
  [from, to].forEach((control) => control.addEventListener('change', () => {
    loadSummary().catch((caught) => {
      error.textContent = caught.message;
      error.hidden = false;
    });
  }));
  logout.addEventListener('click', () => {
    sessionStorage.removeItem(tokenKey);
    dashboard.hidden = true;
    logout.hidden = true;
    loginPanel.hidden = false;
  });
  if (sessionStorage.getItem(tokenKey)) {
    loginPanel.hidden = true;
    dashboard.hidden = false;
    logout.hidden = false;
    loadSummary().catch((caught) => {
      error.textContent = caught.message;
      error.hidden = false;
    });
  }
})();
