(() => {
  const form = document.querySelector('#assistant-form');
  if (!form) return;
  const answer = document.querySelector('#assistant-answer');
  const button = form.querySelector('button');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    button.disabled = true;
    answer.textContent = 'Checking approved information…';
    try {
      const response = await fetch('/api/complaints/faq', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: form.elements.namedItem('question').value }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'The assistant is unavailable.');
      answer.replaceChildren();
      const text = document.createElement('p');
      text.textContent = payload.answer;
      answer.append(text);
      if (Array.isArray(payload.sources)) {
        payload.sources.forEach((source) => {
          const link = document.createElement('a');
          link.href = source.url;
          link.rel = 'noopener';
          link.target = '_blank';
          link.textContent = source.title;
          answer.append(link);
        });
      }
    } catch (caught) {
      answer.textContent = caught instanceof Error ? caught.message : 'The assistant is unavailable.';
    } finally {
      button.disabled = false;
    }
  });
})();
