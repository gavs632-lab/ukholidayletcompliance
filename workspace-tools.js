const workspaceTools = (() => {
  const byId = id => document.getElementById(id);
  const panel = byId('renewal-import');
  const form = byId('renewal-import-form');
  const selection = byId('renewal-import-property');
  const status = byId('renewal-import-status');
  const save = byId('renewal-import-save');
  const discard = byId('renewal-import-discard');
  const view = byId('renewal-import-view');
  const backupDownload = byId('property-backup-download');
  const backupForm = byId('property-backup-restore');
  const backupFile = byId('property-backup-file');
  const backupSave = byId('property-backup-save');
  const backupStatus = byId('property-backup-status');
  const records = () => import('/workspace-records.mjs');
  let draft;
  let savedProperty;
  let saving = false;
  let backupReading = false;

  function render() {
    const selected = selection.value;
    selection.replaceChildren(new Option('Choose a property', ''), ...appState.properties.map(property =>
      new Option(`${property.name} · ${property.address}`, property.id)));
    selection.value = appState.properties.some(property => property.id === selected) ? selected : '';
    selection.disabled = saving || !appState.properties.length || appState.trialLocked;
    byId('renewal-import-lead').disabled = selection.disabled;
    save.disabled = selection.disabled || !selection.value;
    discard.disabled = saving;
    backupDownload.disabled = !appState.properties.length;
    byId('property-backup-account').hidden = accountWorkspaceMode;
    backupForm.hidden = !accountWorkspaceMode;
    backupFile.disabled = backupReading || appState.trialLocked;
    backupSave.disabled = backupFile.disabled || !backupFile.files.length;
    if (draft && !saving && !savedProperty) {
      status.textContent = appState.trialLocked ? 'This workspace is view-only.' : appState.properties.length ? '' : 'Add a property below, then return here to save your dates.';
    }
    if (savedProperty) view.hidden = !appState.properties.some(property => property.id === savedProperty);
  }

  async function clearDraft() {
    draft = null;
    try { sessionStorage.removeItem((await records()).renewalDraftKey); } catch { }
    if (location.hash === '#renewal-import') history.replaceState(null, '', location.pathname + location.search);
  }

  selection.addEventListener('change', () => { save.disabled = selection.disabled || !selection.value; });
  discard.addEventListener('click', async () => {
    await clearDraft();
    panel.hidden = true;
    document.querySelector('[data-tab="properties"]').focus();
  });
  view.addEventListener('click', () => {
    if (!appState.properties.some(property => property.id === savedProperty)) return;
    selectProp(savedProperty);
    setOperationsPage('renewals');
    document.querySelector('[data-tab="operations"]').click();
    document.querySelector('#ops-nav button.active')?.focus();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const property = appState.properties.find(item => item.id === selection.value);
    if (!draft || !property || saving || appState.trialLocked) return;
    const leadTime = Number(byId('renewal-import-lead').value);
    saving = true;
    render();
    status.textContent = 'Saving renewal reminders…';
    let message;
    try {
      const {added, skipped} = await operationsRequest('/api/operations', {method:'POST', body:JSON.stringify({
        propertyId:property.id, category:'renewals', schedule:draft.items, leadTime,
      })});
      savedProperty = property.id;
      await clearDraft();
      form.hidden = true;
      message = `Saved ${added} ${added === 1 ? 'reminder' : 'reminders'} for ${property.name}.${skipped ? ` ${skipped} already saved and left unchanged.` : ''}`;
      view.hidden = false;
      view.focus();
    } catch (error) {
      message = `Could not save renewal reminders. ${error.message} You can retry without duplicating this schedule.`;
    } finally {
      saving = false;
      render();
      status.textContent = message;
    }
  });

  backupDownload.addEventListener('click', async () => {
    try {
      const {propertyBackup, validProperties, workspaceMaxBytes} = await records();
      if (!validProperties(appState.properties)) throw new Error('Some property records are not in the supported backup format.');
      const blob = new Blob([propertyBackup(appState.properties)], {type:'application/json'});
      if (blob.size > workspaceMaxBytes) throw new Error('The properties exceed the backup size limit.');
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'aegislet-property-backup.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      backupStatus.textContent = 'Property backup downloaded.';
    } catch (error) { backupStatus.textContent = error.message || 'Could not download a backup.'; }
  });

  backupFile.addEventListener('change', () => {
    backupStatus.textContent = '';
    render();
  });
  backupForm.addEventListener('submit', async event => {
    event.preventDefault();
    const content = byId('workspace-content');
    const file = backupFile.files[0];
    if (!accountWorkspaceMode || appState.trialLocked || !file || backupReading || content.inert) return;
    backupReading = true;
    render();
    backupStatus.textContent = 'Checking backup…';
    try {
      const {readPropertyBackup, mergePropertyBackup, workspaceMaxBytes} = await records();
      if (file.size > workspaceMaxBytes) throw new Error('This backup exceeds the workspace size limit.');
      const incoming = readPropertyBackup(await file.text());
      if (content.inert || content.hidden || appState.trialLocked) throw new Error('Wait for the workspace to finish syncing, then try again.');
      const {properties, added, skipped} = mergePropertyBackup(appState.properties, incoming);
      if (!added) {
        backupStatus.textContent = skipped ? 'All properties in this backup already exist. Nothing changed.' : 'The backup contains no properties.';
        return;
      }
      if (!confirm(`Restore ${added} ${added === 1 ? 'property' : 'properties'}? ${skipped} already present will be skipped.`)) {
        backupStatus.textContent = 'Restore cancelled.';
        return;
      }
      appState.properties = properties;
      backupFile.value = '';
      renderPropertiesList();
      updateHeaderDisplay();
      backupStatus.textContent = `Added ${added} ${added === 1 ? 'property' : 'properties'} to this workspace. ${skipped} skipped. See Sync across devices for the save status.`;
      await queueWorkspaceSave();
    } catch (error) { backupStatus.textContent = error.message || 'Could not restore this backup.'; }
    finally { backupReading = false; render(); }
  });

  document.addEventListener('DOMContentLoaded', async () => {
    try {
      const {renewalDraftKey, validSchedule} = await records();
      const pending = JSON.parse(sessionStorage.getItem(renewalDraftKey) || 'null');
      if (typeof pending?.property !== 'string' || !validSchedule(pending.items)) return;
      draft = pending;
      byId('renewal-import-summary').textContent = `From the schedule for ${draft.property}. Check these planning dates against your records before saving.`;
      const formatter = new Intl.DateTimeFormat('en-GB', {dateStyle:'medium', timeZone:'UTC'});
      byId('renewal-import-list').replaceChildren(...draft.items.map(item => {
        const entry = document.createElement('li');
        entry.textContent = `${item.title} · ${formatter.format(new Date(item.dueDate))}`;
        return entry;
      }));
      panel.hidden = false;
      render();
      if (!byId('workspace-content').hidden && location.hash === '#renewal-import') byId('renewal-import-title').focus();
    } catch { }
  });
  return {render};
})();

function renderWorkspaceTools() {
  workspaceTools.render();
}
