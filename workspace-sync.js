const queueWorkspaceSave = (() => {
  if (!accountWorkspaceMode) return () => {};

  const byId = id => document.getElementById(id);
  const panel = byId('workspace-sync');
  const content = byId('workspace-content');
  const status = byId('workspace-status');
  const signIn = byId('workspace-sign-in');
  const link = byId('workspace-link');
  const refresh = byId('workspace-refresh');
  const retry = byId('workspace-retry');
  const device = byId('workspace-device');
  const signOut = byId('workspace-sign-out');
  let revision;
  let saved;
  let pending;
  let busy = false;
  let conflict = false;
  const cleanup = new Set();
  const current = () => JSON.stringify(appState.properties);
  const dirty = () => !!revision && (current() !== saved || !!pending);

  function feedback(message) {
    status.textContent = message;
    panel.open = true;
  }

  async function request(url, method = 'GET', body, headers = {}) {
    const response = await fetch(url, { method, cache: 'no-store', headers: { ...headers, ...(body ? {'Content-Type':'application/json'} : {}) }, body });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(data.error || 'The workspace service is unavailable.'), { status: response.status });
    return data;
  }

  const workspace = (method, body, extra) => request('/api/workspace-sync', method, body, {...workspaceHeaders(), ...extra});

  function actions() {
    link.disabled = busy;
    refresh.disabled = busy;
    signOut.disabled = busy;
    retry.disabled = busy;
    content.inert = busy;
  }

  function display(snapshot) {
    revision = snapshot.revision;
    appState.properties = snapshot.properties;
    saved = current();
    pending = null;
    conflict = false;
    const selected = appState.activePropId;
    if (!getActiveProp()) appState.activePropId = selected ? appState.properties[0]?.id ?? null : null;
    renderPropertiesList();
    updateHeaderDisplay();
    renderChecklist();
    if (getActiveProp()) loadPropertyData();
    else if (selected) {
      for (const field of content.querySelectorAll('.tab-content:not(#tab-properties):not(#tab-operations) :is(input,textarea,select)')) {
        if (field.type === 'checkbox') field.checked = false;
        else field.value = '';
      }
      refreshPropertyPhotos();
    }
    if (byId('tab-operations').classList.contains('active')) loadOperations();
    byId('workspace-mode').textContent = 'Account workspace';
    content.hidden = false;
    link.hidden = true;
    refresh.hidden = false;
    refresh.textContent = 'Refresh from account';
    retry.hidden = true;
  }

  function showError(error, fallback) {
    if (error.status === 401) {
      signIn.hidden = false;
      signIn.target = '_blank';
      signIn.rel = 'noopener';
      feedback('Sign in with the same account, then retry here. Unsynced changes are only in this tab.');
    } else feedback(error.status ? error.message : fallback);
    retry.hidden = false;
  }

  async function openWorkspace(refreshing = false) {
    if (busy) return;
    if (dirty() && !confirm('Load the account copy and discard edits that have not synced?')) return;
    busy = true;
    actions();
    feedback('Opening your account workspace…');
    try {
      const session = await request('/api/checker-auth');
      if (!session.authenticated) throw Object.assign(new Error('Sign in to open your synced workspace.'), { status: 401 });
      const result = await workspace('GET');
      if (accountWorkspaceId && result.account !== accountWorkspaceId) throw Object.assign(new Error('The signed-in account changed.'), { status: 401 });
      accountWorkspaceId = result.account;
      signIn.hidden = true;
      signOut.hidden = false;
      if (result.workspace) {
        display(result.workspace);
        feedback(refreshing ? 'Latest account records loaded.' : 'Account workspace open. Saved edits sync automatically.');
      } else {
        const hasProperties = (JSON.parse(localStorage.getItem('hl-properties') || '[]')).length > 0;
        link.textContent = hasProperties ? 'Move this browser’s workspace to my account' : 'Create a synced workspace';
        link.hidden = false;
        retry.hidden = true;
        feedback(hasProperties ? 'Move this browser’s properties and online records to your account. Before continuing, check that you’re signed in to the right account.' : 'No synced workspace yet. If your properties are on another device, enable sync on that device first.');
      }
    } catch (error) {
      if (error.status === 401 && !accountWorkspaceId) {
        signIn.hidden = false;
        feedback('Sign in or create an account, then choose Open synced workspace.');
      } else showError(error, 'Could not open your workspace. Check your connection and retry.');
    } finally {
      busy = false;
      actions();
    }
  }

  async function linkDevice() {
    if (busy || !accountWorkspaceId) return;
    if (localStorage.getItem('hl-operations-key') !== operationsKey) {
      feedback('This browser’s workspace changed in another tab. Reopen this page before enabling sync.');
      return;
    }
    if (!confirm('Link this browser’s workspace to the signed-in account? Its records will require this account after linking.')) return;
    busy = true;
    actions();
    feedback('Linking this workspace to your account…');
    try {
      const properties = localStorage.getItem('hl-properties') || '[]';
      const result = await workspace('POST', `{"properties":${properties}}`, {'x-staycomply-key':operationsKey});
      let deviceEdits = false;
      if (localStorage.getItem('hl-operations-key') === operationsKey) {
        deviceEdits = (localStorage.getItem('hl-properties') || '[]') !== properties;
        if (!deviceEdits) {
          localStorage.removeItem('hl-properties');
          localStorage.removeItem('hl-active-prop');
        }
        for (const property of result.workspace.properties) localStorage.removeItem(`hl-ops-cache-${property.id}`);
        operationsKey = crypto.randomUUID();
        localStorage.setItem('hl-operations-key', operationsKey);
      }
      display(result.workspace);
      feedback(deviceEdits ? 'Sync is on. Changes made in another tab during setup were kept in its browser-only property list and were not synced.' : 'Sync is on. Sign in with the same account and open the synced workspace on your other device.');
    } catch (error) {
      showError(error, 'Could not link the workspace. Try enabling sync again.');
    } finally {
      busy = false;
      actions();
    }
  }

  async function cleanRemovedProperties() {
    for (const id of cleanup) {
      try {
        await operationsRequest(`/api/changeover-links?propertyId=${encodeURIComponent(id)}`, {method:'DELETE'});
        await removePropertyPhotos(id);
        cleanup.delete(id);
      } catch { return false; }
    }
    return true;
  }

  async function saveWorkspace() {
    if (busy || conflict || !revision || (!dirty() && !cleanup.size)) return;
    busy = true;
    actions();
    retry.hidden = true;
    feedback('Saving changes to your account…');
    try {
      while (dirty()) {
        pending ??= {snapshot:current(), nextRevision:crypto.randomUUID()};
        const result = await workspace('PUT', `{"revision":"${revision}","nextRevision":"${pending.nextRevision}","properties":${pending.snapshot}}`);
        const retained = new Set(JSON.parse(pending.snapshot).map(property => property.id));
        for (const property of JSON.parse(saved)) if (!retained.has(property.id)) cleanup.add(property.id);
        saved = pending.snapshot;
        pending = null;
        revision = result.workspace.revision;
      }
      signIn.hidden = true;
      const cleaned = await cleanRemovedProperties();
      retry.hidden = cleaned;
      feedback(cleaned ? 'Changes saved to your account.' : 'Changes saved, but some removed property files or links could not be cleaned up. Retry sync to finish.');
    } catch (error) {
      if (error.status === 409) {
        conflict = true;
        retry.hidden = true;
        refresh.textContent = 'Load newer account copy';
        feedback('Another device saved a newer version. Your edits have not synced. Copy any edits you want to keep before loading the newer copy.');
        showToast('Workspace conflict — open Sync across devices');
      } else {
        if ([400, 413, 422].includes(error.status)) pending = null;
        showError(error, 'Changes have not synced. Keep this tab open and retry when connected.');
        showToast('Changes not synced — see Sync across devices');
      }
    } finally {
      busy = false;
      actions();
    }
  }

  device.addEventListener('click', event => {
    if (busy) event.preventDefault();
  });
  signOut.addEventListener('click', async () => {
    if ((dirty() || cleanup.size) && !confirm('Sign out without finishing sync? Unsaved edits will be lost.')) return;
    busy = true;
    actions();
    try {
      await request('/api/checker-auth', 'POST', JSON.stringify({action:'logout'}));
      pending = null;
      revision = null;
      cleanup.clear();
      content.hidden = true;
      location.replace('/app');
    } catch {
      feedback('Could not sign out. Check your connection and try again.');
    } finally {
      busy = false;
      actions();
    }
  });

  link.addEventListener('click', linkDevice);
  retry.addEventListener('click', async () => {
    if (!revision) { await openWorkspace(); return; }
    try { await request('/api/checker-auth'); } catch { }
    await saveWorkspace();
  });
  refresh.addEventListener('click', () => openWorkspace(true));
  window.addEventListener('beforeunload', event => {
    if (!dirty() && !cleanup.size && !busy) return;
    event.preventDefault();
    event.returnValue = '';
  });
  window.addEventListener('pagehide', () => { content.hidden = true; });
  window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
  byId('workspace-open').hidden = true;
  device.hidden = false;
  document.addEventListener('DOMContentLoaded', () => openWorkspace());
  return saveWorkspace;
})();
