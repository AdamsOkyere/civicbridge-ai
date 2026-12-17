(() => {
  const form = document.querySelector('#complaint-form');
  if (!form) return;
  form.hidden = false;

  const errorSummary = document.querySelector('#form-error');
  const phone = form.elements.namedItem('phone');
  const email = form.elements.namedItem('email');
  const attachmentInput = form.elements.namedItem('attachment');
  const submitButton = form.querySelector('button[type="submit"]');
  const submitLabel = form.querySelector('[data-submit-label]');
  const successPanel = document.querySelector('#submission-success');
  const referenceElement = document.querySelector('#reference-number');
  const copyButton = document.querySelector('#copy-reference');
  const copyStatus = document.querySelector('#copy-status');
  const attachmentWarning = document.querySelector('#attachment-warning');
  const allowedFields = new Set([
    'fullName',
    'phone',
    'email',
    'contact',
    'category',
    'description',
    'location',
    'attachment',
  ]);
  const maxAttachmentBytes = 2 * 1024 * 1024;
  const allowedContentTypes = new Set(['application/pdf', 'image/jpeg', 'image/png']);

  function clearErrors() {
    errorSummary.hidden = true;
    errorSummary.textContent = '';
    form.querySelectorAll('[data-error-for]').forEach((message) => {
      message.hidden = true;
      message.textContent = '';
    });
    form.querySelectorAll('[aria-invalid="true"]').forEach((input) => {
      input.removeAttribute('aria-invalid');
    });
  }

  function showErrors(message, fields = {}) {
    clearErrors();
    errorSummary.textContent = message;
    errorSummary.hidden = false;

    Object.entries(fields).forEach(([name, text]) => {
      if (!allowedFields.has(name) || typeof text !== 'string') return;
      const fieldError = form.querySelector(`[data-error-for="${name}"]`);
      if (!fieldError) return;
      fieldError.textContent = text;
      fieldError.hidden = false;
      if (name === 'contact') {
        phone.setAttribute('aria-invalid', 'true');
        email.setAttribute('aria-invalid', 'true');
      } else {
        const input = form.elements.namedItem(name);
        input?.setAttribute('aria-invalid', 'true');
      }
    });
    errorSummary.focus();
  }

  function encodeBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunkSize = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
    }
    return btoa(binary);
  }

  async function toPayload() {
    const payload = {
      fullName: form.elements.namedItem('fullName').value,
      phone: phone.value,
      email: email.value,
      category: form.elements.namedItem('category').value,
      location: form.elements.namedItem('location').value,
      description: form.elements.namedItem('description').value,
    };
    const file = attachmentInput.files[0];
    if (file) {
      if (file.size > maxAttachmentBytes) {
        showErrors('Please correct the highlighted fields.', {
          attachment: 'Choose a file smaller than 2 MB.',
        });
        return null;
      }
      if (!allowedContentTypes.has(file.type)) {
        showErrors('Please correct the highlighted fields.', {
          attachment: 'Choose a PDF, PNG or JPEG file.',
        });
        return null;
      }
      payload.attachment = {
        contentType: file.type,
        dataBase64: encodeBase64(await file.arrayBuffer()),
      };
    }
    return payload;
  }

  function setSubmitting(isSubmitting) {
    submitButton.disabled = isSubmitting;
    submitLabel.textContent = isSubmitting ? 'Submitting…' : 'Submit complaint';
    form.setAttribute('aria-busy', String(isSubmitting));
  }

  form.addEventListener('input', (event) => {
    const name = event.target.name;
    if (!allowedFields.has(name)) return;
    const message = form.querySelector(`[data-error-for="${name}"]`);
    if (message) {
      message.hidden = true;
      message.textContent = '';
    }
    event.target.removeAttribute('aria-invalid');
    if (name === 'phone' || name === 'email') {
      const contactError = form.querySelector('[data-error-for="contact"]');
      contactError.hidden = true;
      contactError.textContent = '';
      phone.removeAttribute('aria-invalid');
      email.removeAttribute('aria-invalid');
    }
    if (errorSummary.hidden === false) {
      errorSummary.hidden = true;
      errorSummary.textContent = '';
    }
  });

  form.addEventListener('change', (event) => {
    if (event.target !== attachmentInput) return;
    const error = form.querySelector('[data-error-for="attachment"]');
    error.hidden = true;
    error.textContent = '';
    event.target.removeAttribute('aria-invalid');
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    clearErrors();
    if (!form.reportValidity()) return;

    if (!phone.value.trim() && !email.value.trim()) {
      showErrors('Add a phone number or email address so the team can contact you.', {
        contact: 'Enter a phone number or email address.',
      });
      phone.focus();
      return;
    }

    setSubmitting(true);
    let payload;
    try {
      payload = await toPayload();
    } catch (error) {
      setSubmitting(false);
      showErrors('The attachment could not be read. Choose it again or continue without it.');
      return;
    }
    if (!payload) {
      setSubmitting(false);
      return;
    }

    let response;
    try {
      response = await fetch(form.action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch (error) {
      setSubmitting(false);
      showErrors('We could not confirm whether your complaint was received. Wait before retrying to avoid a duplicate.');
      return;
    }

    let result;
    try {
      result = await response.json();
    } catch (error) {
      setSubmitting(false);
      showErrors('The service returned an unexpected response. We could not confirm whether your complaint was received.');
      return;
    }
    setSubmitting(false);

    if (!result || typeof result !== 'object' || Array.isArray(result)) {
      showErrors('The service returned an unexpected response. We could not confirm whether your complaint was received.');
      return;
    }

    if (!response.ok) {
      showErrors(
        typeof result.error === 'string' ? result.error : 'Your complaint could not be submitted.',
        result.fields && typeof result.fields === 'object' ? result.fields : {},
      );
      return;
    }
    if (
      typeof result.referenceNumber !== 'string'
      || !/^CB-[A-F0-9]{24}$/.test(result.referenceNumber)
      || result.status !== 'submitted'
    ) {
      showErrors('The service returned an unexpected confirmation. Please contact the service team before retrying.');
      return;
    }

    form.hidden = true;
    referenceElement.textContent = result.referenceNumber;
    attachmentWarning.hidden = result.attachmentReceived !== false;
    successPanel.hidden = false;
    successPanel.focus();
  });

  copyButton.addEventListener('click', async () => {
    const reference = referenceElement.textContent;
    try {
      await navigator.clipboard.writeText(reference);
      copyStatus.textContent = 'Reference copied.';
    } catch (error) {
      copyStatus.textContent = 'Could not copy automatically. Select the reference number and copy it manually.';
    }
  });
})();
