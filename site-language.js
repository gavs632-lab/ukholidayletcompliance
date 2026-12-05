import { languages, isSupportedLanguage } from '/language-options.mjs';

let requested = 'en';
let loaded = false;
let timer;
const rtl = new Set(['ar','he','fa','ur','ps','sd','ug','yi','dv','ckb']);
const message = text => { document.getElementById('translation-status').textContent = text; };

function cookie(language) {
  // A host-only cookie carries the selection between the app and public pages.
  const parts = location.hostname.split('.');
  for (let i = 0; i < parts.length - 1; i++) {
    const domain = parts.slice(i).join('.');
    document.cookie = `googtrans=; Max-Age=0; path=/; domain=${domain}; SameSite=Lax`;
  }
  document.cookie = `googtrans=/en/${language}; path=/; SameSite=Lax`;
}
function translate(language) {
  const previous = requested;
  requested = isSupportedLanguage(language) ? language : 'en';
  document.getElementById('language-setting').value = requested;
  document.documentElement.lang = requested === 'en' ? 'en-GB' : requested;
  document.documentElement.dir = rtl.has(requested) ? 'rtl' : 'ltr';
  if (requested === 'en') {
    clearInterval(timer);
    cookie('en');
    message('English — original site text.');
    if (loaded && previous !== 'en') location.reload();
    return;
  }
  cookie(requested);
  message('Loading online translation…');
  if (!loaded) {
    loaded = true;
    window.aegisLetTranslationReady = () => {
      new window.google.translate.TranslateElement({pageLanguage:'en', includedLanguages:languages.filter(([code]) => code !== 'en').map(([code]) => code).join(','), autoDisplay:false}, 'translation-provider');
    };
    const script = document.createElement('script');
    script.src = 'https://translate.google.com/translate_a/element.js?cb=aegisLetTranslationReady';
    script.onerror = () => { loaded = false; message('Translation could not load. Check your connection and select your language again.'); };
    document.head.append(script);
  }
  clearInterval(timer);
  let attempts = 0;
  timer = setInterval(() => {
    const select = document.querySelector('#translation-provider select');
    if (select && [...select.options].some(option => option.value === requested)) {
      clearInterval(timer);
      select.value = requested;
      select.dispatchEvent(new Event('change', {bubbles:true}));
      message('Automatic translation by Google. Check important compliance wording against English.');
    } else if (++attempts > 60) {
      clearInterval(timer);
      message('Translation is unavailable. Select English for the original text, or reconnect and select your language to retry.');
    }
  }, 250);
}

// Modules run before DOMContentLoaded, so the app can restore its workspace preference.
let select = document.getElementById('language-setting');
const app = Boolean(select);
if (!select) {
  const panel = document.querySelector('[data-language-selector]') || document.createElement('aside');
  panel.className = 'site-language-panel';
  panel.innerHTML = '<label for="language-setting">Language</label><select id="language-setting"></select><span id="language-save-status" role="status"></span>';
  if (!panel.isConnected) document.querySelector('header')?.after(panel);
  select = panel.querySelector('select');
}
select.classList.add('notranslate');
select.setAttribute('translate', 'no');
select.size = 1;
select.setAttribute('aria-label', 'Language');
select.replaceChildren(...languages.map(([code, name]) => new Option(name, code)));
const notice = document.createElement('div');
notice.className = 'translation-notice';
notice.innerHTML = '<p>Choose a language for this whole site. Online automatic translation sends page text to Google, including displayed records. <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">Google privacy policy</a>. English is the original; browser dialogs and downloaded records remain in English.</p><p id="translation-status" role="status" aria-live="polite"></p><div id="translation-provider"></div>';
select.closest('label')?.parentElement.append(notice);
if (!notice.isConnected) select.parentElement.append(notice);
window.SiteLanguage = { apply:translate, supports:isSupportedLanguage };

if (!app) {
  // Public pages share the same workspace preference and pending-save queue as the app.
  const key = localStorage.getItem('hl-operations-key') || crypto.randomUUID();
  localStorage.setItem('hl-operations-key', key);
  let revision = 0;
  let queue = Promise.resolve();
  const status = document.getElementById('language-save-status');
  function save() {
    const current = revision;
    const language = localStorage.getItem('hl-language') || 'en';
    queue = queue.then(async () => {
      try {
        const response = await fetch('/api/preferences', {method:'PUT', headers:{'Content-Type':'application/json','x-staycomply-key':key}, body:JSON.stringify({language})});
        if (!response.ok) throw new Error();
        if (current === revision) { localStorage.removeItem('hl-language-pending'); status.textContent = 'Language saved'; }
      } catch { if (current === revision) status.textContent = 'Saved on this device; online save pending.'; }
    });
  }
  translate(localStorage.getItem('hl-language') || 'en');
  select.addEventListener('change', () => {
    revision++;
    localStorage.setItem('hl-language', select.value);
    localStorage.setItem('hl-language-pending', 'true');
    save();
    translate(select.value);
  });
  if (localStorage.getItem('hl-language-pending')) save();
  else fetch('/api/preferences', {headers:{'x-staycomply-key':key}, cache:'no-store'})
    .then(response => { if (!response.ok) throw new Error(); return response.json(); })
    .then(preferences => {
      if (revision || !isSupportedLanguage(preferences.language)) return;
      localStorage.setItem('hl-language', preferences.language);
      translate(preferences.language);
    }).catch(() => {});
  window.addEventListener('online', () => { if (localStorage.getItem('hl-language-pending')) save(); });
}
