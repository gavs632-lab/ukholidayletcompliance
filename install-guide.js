(() => {
  let installPrompt = null;
  let installed = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  let previousFocus;
  const dialog = document.createElement('dialog');
  dialog.className = 'install-dialog';
  dialog.setAttribute('aria-labelledby', 'install-guide-title');
  dialog.innerHTML = `<button type="button" class="install-close" aria-label="Close installation guide">Close ×</button>
    <h2 id="install-guide-title">A place on your home screen.</h2>
    <p>Open AegisLet like an app, without an App Store download.</p>
    <p class="install-note">Installing does not create an account or sync your records. Some browsers give an installed app separate storage. Check that your records appear after installing, and keep your original browser workspace until you have confirmed access.</p>
    <label for="install-device">Instructions for</label>
    <select id="install-device"><option value="ios">iPhone or iPad</option><option value="android">Android</option><option value="desktop">Computer</option></select>
    <ol id="install-steps"></ol>
    <p id="install-status" role="status"></p>
    <button type="button" class="guide-button" id="native-install" hidden>Install AegisLet</button>
    <a class="guide-button secondary" href="/app">Open the web app</a>`;
  document.body.append(dialog);
  const device = dialog.querySelector('select');
  device.value = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1) ? 'ios' : /Android/.test(navigator.userAgent) ? 'android' : 'desktop';
  const instructions = {
    ios: ['Open AegisLet in Safari on the device you use for your records.', 'Open the Share menu (it may be inside the browser’s menu), then choose Add to Home Screen. You may need to scroll through the actions.', 'If shown, turn on Open as Web App, then tap Add. Launch AegisLet from its home-screen icon.'],
    android: ['Open AegisLet in Chrome on your Android device.', 'Open the browser menu and choose Install app or Add to Home screen, if available.', 'Confirm the installation, then open AegisLet from its icon.'],
    desktop: ['Open AegisLet in a browser that supports web-app installation, such as Chrome or Edge.', 'Look for an install icon in the address bar, or an Install option in the browser menu. On supported versions of Safari, choose File → Add to Dock.', 'If installation is unavailable, bookmark the web app instead.']
  };
  const status = dialog.querySelector('#install-status');
  const installButton = dialog.querySelector('#native-install');
  function update() {
    dialog.querySelector('#install-steps').replaceChildren(...instructions[device.value].map(text => {
      const step = document.createElement('li');
      step.textContent = text;
      return step;
    }));
    installButton.hidden = installed || !installPrompt;
    status.textContent = installed ? 'AegisLet is already running as an installed app.' : 'Menu wording varies by browser. You can always use the web app without installing.';
  }
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
    update();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    installPrompt = null;
    update();
  });
  installButton.addEventListener('click', async () => {
    if (!installPrompt) return;
    installButton.disabled = true;
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      installPrompt = null;
      update();
      status.textContent = choice.outcome === 'accepted' ? 'Installation requested. Your browser handles the next step.' : 'No problem — keep using the web app or try installing later.';
    } catch {
      installPrompt = null;
      update();
      status.textContent = 'Installation could not start. Follow the browser instructions above instead.';
    } finally { installButton.disabled = false; }
  });
  device.addEventListener('change', update);
  dialog.querySelector('.install-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => {
    const bounds = dialog.getBoundingClientRect();
    if (event.target === dialog && (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom)) dialog.close();
  });
  dialog.addEventListener('close', () => previousFocus?.focus());
  window.AegisLetInstall = { open() { previousFocus = document.activeElement; update(); if (!dialog.open) dialog.showModal(); } };
  document.querySelectorAll('[data-install-guide]').forEach(button => button.addEventListener('click', () => window.AegisLetInstall.open()));
  update();
})();
