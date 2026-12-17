(() => {
  const form = document.querySelector('#tracking-form');
  if (!form) return;

  const error = document.querySelector('#tracking-error');
  const result = document.querySelector('#tracking-result');
  const statusLabel = document.querySelector('#tracking-status');
  const category = document.querySelector('#tracking-category');
  const location = document.querySelector('#tracking-location');
  const created = document.querySelector('#tracking-created');
  const history = document.querySelector('#tracking-history');
  const button = form.querySelector('button[type="submit"]');

  const statusNames = {
    submitted: 'Submitted',
    acknowledged: 'Acknowledged',
    in_progress: 'In progress',
    awaiting_info: 'Awaiting information',
    resolved: 'Resolved',
    closed: 'Closed',
  };

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    error.hidden = true;
    result.hidden = true;
    button.disabled = true;

    const referenceNumber = form.elements.namedItem('referenceNumber').value.trim().toUpperCase();
    try {
      const response = await fetch(form.action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ referenceNumber }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'The complaint could not be found.');

      statusLabel.textContent = statusNames[payload.status] || payload.status;
      category.textContent = payload.category;
      location.textContent = payload.location;
      created.textContent = new Date(payload.createdAt).toLocaleString();
      history.replaceChildren();

      const entries = Array.isArray(payload.history) ? payload.history : [];
      if (entries.length === 0) {
        const item = document.createElement('li');
        item.textContent = 'Submitted';
        history.append(item);
      } else {
        entries.forEach((entry) => {
          const item = document.createElement('li');
          const label = statusNames[entry.status] || entry.status;
          item.textContent = entry.public_update || label;
          history.append(item);
        });
      }
      result.hidden = false;
    } catch (caught) {
      error.textContent = caught instanceof Error ? caught.message : 'The complaint could not be checked.';
      error.hidden = false;
    } finally {
      button.disabled = false;
    }
  });
})();
