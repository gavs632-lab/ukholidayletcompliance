/* Shared, optional whole-page translation. Google maintains the language catalogue. */
(() => {
  'use strict';
  const mount = document.querySelector('[data-language-selector]');
  if (!mount) return;
  mount.classList.add('language-control', 'notranslate');
  mount.setAttribute('translate', 'no');
  mount.innerHTML = `
    <button type="button" class="language-toggle" aria-expanded="false" aria-controls="language-panel">
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c5 5 5 13 0 18-5-5-5-13 0-18Z"/></svg>
      <span>Languages</span><span aria-hidden="true">▾</span>
    </button>
    <section id="language-panel" class="language-panel" aria-label="Choose a language" hidden>
      <div class="language-heading"><strong>Choose your language</strong><button type="button" class="language-close" aria-label="Close language selector">×</button></div>
      <p>Translate this page with Google Translate. Opening this list connects to Google; translation sends page content, including displayed records, to Google.</p>
      <div id="site-translate"></div>
      <p class="language-status" role="status" aria-live="polite"></p>
      <button type="button" class="language-english">Return to English</button>
      <p class="language-note">Internet connection required. Automatic translations may contain errors. Check the English guidance for compliance decisions.</p>
    </section>`;
  const toggle = mount.querySelector('.language-toggle');
  const panel = mount.querySelector('.language-panel');
  const status = mount.querySelector('.language-status');
  let loading = false;
  let timer;
  const close = () => { panel.hidden = true; toggle.setAttribute('aria-expanded', 'false'); };
  const fail = () => {
    clearTimeout(timer);
    status.textContent = 'Translation could not load. Check your connection or allow Google Translate, then reload this page to try again. English remains available.';
  };
  const observer = new MutationObserver(() => {
    const select = mount.querySelector('.goog-te-combo');
    if (!select || select.options.length < 2) return;
    // Keep Google's own change handler, language catalogue and attribution intact.
    select.size = 8;
    select.setAttribute('aria-label', 'Languages — scroll or use arrow keys to choose');
    select.setAttribute('aria-describedby', 'translation-help');
    status.id = 'translation-help';
    status.textContent = 'Scroll the list or use arrow keys to choose a language.';
    select.addEventListener('change', () => {
      if (select.value) {
        document.documentElement.lang = select.value;
        document.documentElement.dir = /^(ar|fa|he|iw|ur|ps|sd|ug|yi|dv|ckb)$/.test(select.value) ? 'rtl' : 'ltr';
      }
    });
    clearTimeout(timer);
    observer.disconnect();
  });
  window.aegisLetTranslateReady = () => {
    try {
      observer.observe(document.getElementById('site-translate'), { childList: true, subtree: true });
      new window.google.translate.TranslateElement({ pageLanguage: 'en', autoDisplay: false }, 'site-translate');
    } catch { fail(); }
  };
  function load() {
    if (loading) return;
    loading = true;
    status.textContent = 'Loading languages…';
    timer = setTimeout(fail, 20000);
    const script = document.createElement('script');
    script.src = 'https://translate.google.com/translate_a/element.js?cb=aegisLetTranslateReady';
    script.async = true;
    script.onerror = fail;
    document.head.append(script);
  }
  toggle.addEventListener('click', () => {
    const opening = panel.hidden;
    panel.hidden = !opening;
    toggle.setAttribute('aria-expanded', String(opening));
    if (opening) load();
  });
  mount.querySelector('.language-close').addEventListener('click', () => { close(); toggle.focus(); });
  document.addEventListener('click', event => { if (!mount.contains(event.target)) close(); });
  mount.addEventListener('keydown', event => {
    if (event.key === 'Escape') { close(); toggle.focus(); }
  });
  mount.querySelector('.language-english').addEventListener('click', () => {
    // Remove the provider cookie at host and parent-domain scopes.
    const domains = location.hostname.split('.');
    document.cookie = 'googtrans=; Max-Age=0; path=/';
    for (let i = 0; i < domains.length - 1; i++) {
      document.cookie = `googtrans=; Max-Age=0; path=/; domain=.${domains.slice(i).join('.')}`;
    }
    location.reload();
  });
  // The provider's session cookie carries the selection between site pages.
  if (document.cookie.split(';').some(part => part.trim().startsWith('googtrans='))) load();
})();
