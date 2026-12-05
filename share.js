(() => {
  // Share only the public page URL, excluding account tokens and checker state.
  const url = new URL(document.querySelector('link[rel="canonical"]')?.href || location.pathname, location.origin);
  url.search = '';
  url.hash = '';
  const title = document.querySelector('h1')?.textContent.trim() || 'AegisLet';

  document.querySelectorAll('[data-share-page]').forEach(button => {
    const control = button.closest('.share-control');
    const status = control.querySelector('[role="status"]');
    const input = control.querySelector('input');
    button.addEventListener('click', async () => {
      status.textContent = '';
      input.hidden = true;
      button.disabled = true;
      try {
        if (navigator.share) {
          try {
            await navigator.share({ title, url: url.href });
            return;
          } catch (error) {
            if (error.name === 'AbortError') return;
          }
        }
        try {
          await navigator.clipboard.writeText(url.href);
          status.textContent = 'Link copied.';
        } catch {
          status.textContent = 'Copy this link to share:';
          input.value = url.href;
          input.hidden = false;
          input.focus();
          input.select();
        }
      } finally {
        button.disabled = false;
      }
    });
  });
})();
