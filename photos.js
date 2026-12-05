(() => {
  let generation = 0;
  let controller;
  let galleryUrls = [];
  let stream;
  let cameraTarget;
  let capturedPhoto;
  let capturedUrl;
  let busy = false;
  let previousFocus;
  const cameraIcon = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" style="display:inline;vertical-align:middle;margin-right:6px"><path d="M3 7h4l2-3h6l2 3h4v13H3V7Z" stroke="currentColor" stroke-width="1.7"/><circle cx="12" cy="13" r="4" stroke="currentColor" stroke-width="1.7"/></svg>';
  const dialog = document.createElement('dialog');
  dialog.className = 'photo-dialog';
  dialog.setAttribute('aria-labelledby', 'photo-dialog-title');
  dialog.innerHTML = '<h3 id="photo-dialog-title">Take a photograph</h3><video autoplay muted playsinline hidden></video><img alt="Photograph preview" hidden><p class="photo-status" role="status"></p><div class="photo-actions"><button class="photo-button primary" data-action="capture" hidden>Capture photo</button><button class="photo-button primary" data-action="save" hidden>Save photograph</button><button class="photo-button" data-action="retake" hidden>Retake</button><button class="photo-button" data-action="fallback" hidden>Use device camera / choose file</button><button class="photo-button" data-action="close">Close</button></div>';
  document.body.append(dialog);
  const video = dialog.querySelector('video');
  const preview = dialog.querySelector('img');
  const dialogStatus = dialog.querySelector('[role="status"]');
  const action = name => dialog.querySelector(`[data-action="${name}"]`);
  const endpoint = (propertyId, section, extra = {}) => '/api/photos?' + new URLSearchParams({ propertyId, ...(section ? { section } : {}), ...extra });

  async function request(url, options = {}) {
    const response = await fetch(url, { ...options, cache:'no-store', headers:{ ...workspaceHeaders(), ...options.headers } });
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      throw new Error(body.error || 'Photographs are unavailable. Check your connection and retry.');
    }
    return response;
  }

  function stopCamera() {
    if (stream) stream.getTracks().forEach(track => track.stop());
    stream = null;
    video.srcObject = null;
  }

  function closeDialog() {
    if (busy) return;
    cameraTarget = null;
    stopCamera();
    if (capturedUrl) URL.revokeObjectURL(capturedUrl);
    capturedUrl = null;
    capturedPhoto = null;
    preview.removeAttribute('src');
    if (dialog.open) dialog.close();
    if (previousFocus?.isConnected) previousFocus.focus();
  }

  function openDialog(title) {
    previousFocus = document.activeElement;
    dialog.querySelector('h3').textContent = title;
    video.hidden = true;
    preview.hidden = true;
    dialogStatus.textContent = '';
    ['capture','save','retake','fallback'].forEach(name => { action(name).hidden = true; });
    dialog.showModal();
    action('close').focus();
  }

  function targetFor(panel) {
    const property = getActiveProp();
    return property ? { propertyId:property.id, section:panel.dataset.section, panel, caption:panel.querySelector('input[type="text"]').value.trim(), kind:panel.dataset.kind || 'evidence', expiryDate:panel.querySelector('[data-expiry]')?.value || '', contractorNotes:panel.querySelector('[data-contractor]')?.value.trim() || ''  } : null;
  }

  function setBusy(value) {
    busy = value;
    document.querySelectorAll('.photo-panel').forEach(panel => {
      panel.querySelectorAll('button:not([data-action="retry"]):not(.photo-preview),input,textarea').forEach(control => { control.disabled = value || appState.trialLocked || !getActiveProp(); });
    });
    dialog.querySelectorAll('button').forEach(button => { button.disabled = value; });
  }

  async function startCamera(target) {
    if (!target || appState.trialLocked || busy) return;
    openDialog('Take a photograph');
    cameraTarget = target;
    capturedPhoto = null;
    if (capturedUrl) URL.revokeObjectURL(capturedUrl);
    capturedUrl = null;
    action('fallback').hidden = false;
    dialogStatus.textContent = 'Requesting camera access…';
    try {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) throw new Error('Unsupported');
      const nextStream = await navigator.mediaDevices.getUserMedia({ video:{ facingMode:{ ideal:'environment' } }, audio:false });
      if (!dialog.open || cameraTarget !== target) { nextStream.getTracks().forEach(track => track.stop()); return; }
      stream = nextStream;
      video.srcObject = stream;
      video.hidden = false;
      await video.play();
      if (cameraTarget !== target) return;
      action('capture').hidden = false;
      dialogStatus.textContent = 'Frame your photograph, then capture it. Audio is never recorded.';
    } catch (error) {
      if (cameraTarget !== target) return;
      stopCamera();
      dialogStatus.textContent = error.name === 'NotAllowedError'
        ? 'Camera permission was denied. Allow access in browser settings, or use the device camera / choose file button.'
        : 'Live camera is unavailable. Use the device camera / choose file button instead. Live access requires HTTPS and a working camera.';
    }
  }

  function canvasBlob(canvas) {
    return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not process this photograph.')), 'image/jpeg', .84));
  }

  async function preparePhoto(file) {
    if (file.size > 25 * 1024 * 1024) throw new Error('Choose a photograph smaller than 25 MB.');
    const temporaryUrl = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = temporaryUrl;
      await image.decode().catch(() => { throw new Error('This image format is not supported. Choose a JPEG or PNG photograph.'); });
      const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext('2d');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const blob = await canvasBlob(canvas);
      if (blob.size > 3 * 1024 * 1024) throw new Error('Photograph is too large. Choose a smaller image.');
      return blob;
    } finally { URL.revokeObjectURL(temporaryUrl); }
  }

  async function upload(files, target) {
    if (!target || appState.trialLocked || busy || !files.length) return false;
    if (target.expiryDate && !target.panel.querySelector('[data-expiry]').checkValidity()) { target.panel.querySelector('[data-expiry]').reportValidity(); return false; }
    setBusy(true);
    const status = target.panel.querySelector('[role="status"]');
    status.dataset.error = 'false';
    let saved = 0;
    let failure;
    try {
      for (const file of files) {
        status.textContent = `Saving photograph ${saved + 1} of ${files.length}…`;
        dialogStatus.textContent = status.textContent;
        const localUrl = URL.createObjectURL(file);
        const pending = document.createElement('figure');
        pending.className = 'photo-card photo-pending';
        const localImage = document.createElement('img');
        localImage.src = localUrl;
        localImage.alt = 'Attachment preview — saving';
        const pendingCaption = document.createElement('figcaption');
        pendingCaption.textContent = 'Saving attachment…';
        pending.append(localImage, pendingCaption);
        target.panel.querySelector('.photo-grid').prepend(pending);
        try {
          const blob = await preparePhoto(file);
          await request(endpoint(target.propertyId, target.section, { caption:target.caption, kind:target.kind, expiryDate:target.expiryDate, contractorNotes:target.contractorNotes }), { method:'POST', headers:{ 'Content-Type':'image/jpeg' }, body:blob });
        } finally { URL.revokeObjectURL(localUrl); pending.remove(); }
        saved++;
      }
    } catch (error) { failure = error; }
    finally { setBusy(false); }
    if (saved) { showToast(`${saved} photograph${saved === 1 ? '' : 's'} saved`); await refreshPropertyPhotos(); }
    if (failure) {
      const message = `${saved ? `${saved} saved. ` : ''}${failure.message}`;
      status.textContent = message;
      status.dataset.error = 'true';
      dialogStatus.textContent = message;
      return false;
    }
    return true;
  }

  async function refreshPropertyPhotos() {
    const version = ++generation;
    controller?.abort();
    controller = new AbortController();
    const signal = controller.signal;
    galleryUrls.forEach(url => URL.revokeObjectURL(url));
    galleryUrls = [];
    document.querySelectorAll('.photo-grid').forEach(grid => grid.replaceChildren());
    await Promise.all([...document.querySelectorAll('.tab-content.active .photo-panel')].map(panel => renderPanel(panel, version, signal)));
  }

  async function renderPanel(panel, version, signal) {
    const property = getActiveProp();
    const status = panel.querySelector('[role="status"]');
    const grid = panel.querySelector('.photo-grid');
    panel.querySelector('.photo-context').textContent = property ? `Photographs for ${property.name}` : 'Select a property on My Properties to add or view photographs.';
    setBusy(busy);
    status.dataset.error = 'false';
    if (!property) { status.textContent = ''; return; }
    status.textContent = 'Loading photographs…';
    grid.innerHTML = '<div class="photo-skeleton" aria-hidden="true"></div><div class="photo-skeleton" aria-hidden="true"></div>';
    try {
      const records = await (await request(endpoint(property.id, panel.dataset.section, { kind:panel.dataset.kind || 'evidence' }), { signal })).json();
      if (version !== generation) return;
      grid.replaceChildren();
      status.textContent = records.length ? `${records.length} photograph${records.length === 1 ? '' : 's'}` : 'No photographs yet. Capture or upload your first photograph for this section.';
      for (const record of records) {
        if (version !== generation) return;
        const card = document.createElement('figure');
        card.className = 'photo-card';
        const button = document.createElement('button');
        button.className = 'photo-preview';
        button.type = 'button';
        button.setAttribute('aria-label', `View photograph: ${record.caption || 'Property photograph'}`);
        button.disabled = true;
        const image = document.createElement('img');
        image.alt = record.caption || `Photograph for ${property.name}, ${panel.dataset.section}`;
        button.append(image);
        const caption = document.createElement('figcaption');
        caption.append(document.createTextNode(record.caption || 'Property photograph'));
        const date = document.createElement('time');
        date.dateTime = record.createdAt;
        date.textContent = new Date(record.createdAt).toLocaleString();
        if (record.expiryDate) {
          const expiry = document.createElement('div');
          expiry.textContent = `Expiry / review: ${record.expiryDate}`;
          caption.append(expiry);
        }
        if (record.contractorNotes) {
          const notes = document.createElement('div');
          notes.textContent = record.contractorNotes;
          caption.append(notes);
        }
        caption.append(date);
        card.append(button, caption);
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'photo-button';
        remove.textContent = 'Delete';
        remove.disabled = appState.trialLocked || busy;
        remove.addEventListener('click', async () => {
          if (appState.trialLocked || busy || !confirm('Delete this photograph permanently?')) return;
          setBusy(true);
          try { await request(endpoint(property.id, panel.dataset.section, { id:record.id }), { method:'DELETE' }); }
          catch (error) { status.textContent = error.message; status.dataset.error = 'true'; setBusy(false); return; }
          setBusy(false);
          refreshPropertyPhotos();
        });
        card.append(remove);
        grid.append(card);
        try {
          const blob = await (await request(endpoint(property.id, panel.dataset.section, { id:record.id }), { signal })).blob();
          if (version !== generation) return;
          const imageUrl = URL.createObjectURL(blob);
          galleryUrls.push(imageUrl);
          image.src = imageUrl;
          button.disabled = false;
          button.addEventListener('click', () => {
            openDialog(record.caption || 'Property photograph');
            preview.src = imageUrl;
            preview.alt = image.alt;
            preview.hidden = false;
          });
        } catch (error) {
          if (error.name === 'AbortError') return;
          button.textContent = 'Photograph unavailable';
          status.textContent = 'Some photographs could not load. Check your connection and retry.';
          status.dataset.error = 'true';
        }
      }
    } catch (error) {
      if (version !== generation || error.name === 'AbortError') return;
      grid.replaceChildren();
      status.textContent = error.message;
      status.dataset.error = 'true';
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.tab-content').forEach(tab => {
      const section = tab.id.replace('tab-', '');
      const kinds = ['properties', 'checklist', 'operations'].includes(section) ? ['evidence'] : ['certificate', 'evidence'];
      for (const kind of kinds) {
      const panel = document.createElement('section');
      panel.dataset.kind = kind;
      panel.className = 'photo-panel';
      panel.dataset.section = section;
      panel.setAttribute('aria-labelledby', `photo-heading-${section}-${kind}`);
      panel.innerHTML = `<div class="photo-heading"><div><h3 id="photo-heading-${section}-${kind}">${kind === 'certificate' ? 'Certificate record' : 'Photo evidence log'}</h3><p class="photo-context"></p></div><div class="photo-actions"><button type="button" class="photo-button primary" data-action="camera">${cameraIcon}${kind === 'certificate' ? 'Snap or Upload Certificate' : 'Capture evidence'}</button><button type="button" class="photo-button" data-action="upload">Upload photographs</button></div></div><label class="photo-caption">${kind === 'certificate' ? 'Certificate caption / reference' : 'Caption — changeover condition or property defect'}<input type="text" maxlength="240" placeholder="e.g. Boiler installation and serial number"></label><p class="photo-help">Capture changeover conditions or property defects with your device camera, or upload photographs. Captions stay with this property and section; an internet connection is required.</p><input type="file" accept="image/*" multiple hidden data-file="upload"><input type="file" accept="image/*" capture="environment" hidden data-file="camera"><p class="photo-status" role="status" aria-live="polite"></p><button type="button" class="photo-button" data-action="retry">Refresh photographs</button><div class="photo-grid"></div>`;
      if (kind === 'certificate') {
        const fields = document.createElement('div');
        fields.className = 'certificate-details';
        fields.innerHTML = '<label>Expiry / review date<input type="date" data-expiry></label><label>Contractor notes<textarea data-contractor rows="2" maxlength="1000" placeholder="Engineer, work carried out or follow-up needed"></textarea></label>';
        panel.querySelector('.photo-caption').after(fields);
        panel.querySelector('.photo-help').textContent = 'Photograph or upload a certificate image. Enter its expiry date and contractor notes before attaching it. Dates are recorded manually; scanning does not verify compliance.';
        const card = tab.querySelector(':scope > .bg-white');
        if (card) card.insertBefore(panel, card.querySelector(':scope > button'));
        else tab.append(panel);
      } else tab.append(panel);
      panel.querySelector('[data-action="camera"]').addEventListener('click', () => {
        const input = panel.querySelector('[data-file="camera"]');
        input.photoTarget = targetFor(panel);
        input.click();
      });
      panel.querySelector('[data-action="upload"]').addEventListener('click', () => {
        const input = panel.querySelector('[data-file="upload"]');
        input.photoTarget = targetFor(panel);
        input.click();
      });
      panel.querySelector('[data-action="retry"]').addEventListener('click', refreshPropertyPhotos);
      panel.querySelectorAll('input[type="file"]').forEach(input => input.addEventListener('change', async () => {
        const files = Array.from(input.files);
        const target = input.photoTarget;
        input.value = '';
        await upload(files, target);
      }));
      }
    });
    document.querySelectorAll('.tab-btn').forEach(button => button.addEventListener('click', () => { closeDialog(); refreshPropertyPhotos(); }));
    refreshPropertyPhotos();
  });

  action('close').addEventListener('click', closeDialog);
  dialog.addEventListener('cancel', event => { event.preventDefault(); closeDialog(); });
  action('fallback').addEventListener('click', () => {
    const target = cameraTarget;
    closeDialog();
    const input = target.panel.querySelector('[data-file="camera"]');
    input.photoTarget = target;
    input.click();
  });
  action('capture').addEventListener('click', async () => {
    if (!video.videoWidth || !stream) { dialogStatus.textContent = 'Camera is still starting. Try again in a moment.'; return; }
    const target = cameraTarget;
    action('capture').disabled = true;
    try {
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, 1600 / Math.max(video.videoWidth, video.videoHeight));
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      const blob = await canvasBlob(canvas);
      if (cameraTarget !== target || !dialog.open) return;
      capturedPhoto = blob;
      capturedUrl = URL.createObjectURL(blob);
      preview.src = capturedUrl;
      preview.alt = 'Captured photograph preview';
      preview.hidden = false;
      video.hidden = true;
      stopCamera();
      action('capture').hidden = true;
      action('save').hidden = false;
      action('retake').hidden = false;
      dialogStatus.textContent = 'Review your photograph, then save or retake it.';
    } catch (error) { dialogStatus.textContent = error.message; }
    finally { action('capture').disabled = false; }
  });
  action('retake').addEventListener('click', () => { const target = cameraTarget; closeDialog(); startCamera(target); });
  action('save').addEventListener('click', async () => { if (capturedPhoto && await upload([capturedPhoto], cameraTarget)) closeDialog(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) closeDialog(); });
  window.addEventListener('pagehide', stopCamera);
  window.refreshPropertyPhotos = refreshPropertyPhotos;
  window.removePropertyPhotos = propertyId => request(endpoint(propertyId), { method:'DELETE' });
})();
