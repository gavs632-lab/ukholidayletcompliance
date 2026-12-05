const handoffPanel = document.getElementById('ops-handoff');
const handoffForm = document.getElementById('handoff-form');
const handoffStatus = document.getElementById('handoff-status');
const handoffField = document.getElementById('handoff-url');
const handoffCreate = document.getElementById('handoff-create');
const handoffCopy = document.getElementById('handoff-copy');
const handoffRevoke = document.getElementById('handoff-revoke');
const handoffRetry = document.getElementById('handoff-retry');
const handoffTasks = handoffForm.elements.namedItem('tasks');
const handoffEndpoint = propertyId => `/api/changeover-links?propertyId=${encodeURIComponent(propertyId)}`;
let handoff = {propertyId: null};

function renderHandoff() {
  const hasLink = !!handoff.expiresAt && Date.parse(handoff.expiresAt) > Date.now();
  const showLink = hasLink && !!handoffField.value;
  document.getElementById('handoff-result').hidden = !showLink;
  handoffCopy.hidden = !showLink;
  handoffCreate.disabled = !!handoff.busy || appState.trialLocked || !handoff.ready;
  handoffCreate.textContent = hasLink ? 'Replace link' : 'Create link';
  handoffRevoke.hidden = !hasLink;
  handoffRevoke.disabled = !!handoff.busy;
  handoffRetry.hidden = !handoff.failed;
}

function updateChangeoverPanel() {
  const property = getActiveProp();
  const propertyId = property?.id ?? null;
  handoffPanel.hidden = !property;
  if (handoff.propertyId !== propertyId) {
    handoff = {propertyId};
    handoffPanel.open = false;
    handoffForm.reset();
    handoffField.value = '';
    handoffStatus.textContent = '';
  }
  handoffForm.hidden = appState.trialLocked;
  renderHandoff();
}

function linkExpiry(expiresAt) {
  return new Intl.DateTimeFormat('en-GB', {dateStyle: 'medium', timeStyle: 'short'}).format(new Date(expiresAt));
}

async function checkHandoff() {
  const current = handoff;
  if (!current.propertyId || current.busy) return;
  Object.assign(current, {busy: true, failed: false});
  handoffStatus.textContent = 'Checking for a shared checklist…';
  renderHandoff();
  try {
    const {expiresAt} = await operationsRequest(handoffEndpoint(current.propertyId));
    if (handoff !== current || getActiveProp()?.id !== current.propertyId) return;
    Object.assign(current, {ready: true, expiresAt});
    handoffField.value = '';
    handoffStatus.textContent = expiresAt ? `A link is active until ${linkExpiry(expiresAt)} (local time). Replace it to get a new URL, or revoke it to stop access.` : 'No active link for this property.';
  } catch {
    if (handoff !== current) return;
    current.failed = true;
    handoffStatus.textContent = 'Could not check for an existing link. Please try again.';
  } finally {
    current.busy = false;
    if (handoff === current) renderHandoff();
  }
}

handoffPanel.addEventListener('toggle', () => {
  if (handoffPanel.open && !handoff.ready) checkHandoff();
});
handoffRetry.addEventListener('click', checkHandoff);

document.getElementById('handoff-import').addEventListener('click', () => {
  const propertyId = getActiveProp()?.id;
  if (!propertyId || operationsState.loading || operationsState.propertyId !== propertyId) {
    handoffStatus.textContent = 'Wait for this property’s records to load, or enter tasks directly.';
    return;
  }
  const titles = operationsState.records.filter(record => record.category === 'maintenance' && record.status !== 'complete')
    .map(record => record.title.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (!titles.length) {
    handoffStatus.textContent = 'No open maintenance tasks. You can enter your own checklist above.';
    return;
  }
  const tasks = handoffTasks.value.split(/\r?\n/).map(task => task.trim()).filter(Boolean);
  const merged = [...new Set([...tasks, ...titles])];
  handoffTasks.value = merged.slice(0, 20).join('\n');
  handoffStatus.textContent = merged.length > 20 ? 'Only the first 20 tasks fit. Review the list before sharing.' : 'Review the task titles and remove anything private before sharing.';
  handoffTasks.focus();
});

handoffForm.addEventListener('submit', async event => {
  event.preventDefault();
  const property = getActiveProp();
  const current = handoff;
  if (!property || property.id !== current.propertyId || current.busy || !current.ready || appState.trialLocked) return;
  const tasks = handoffTasks.value.split(/\r?\n/).map(task => task.trim()).filter(Boolean);
  if (!tasks.length || tasks.length > 20 || tasks.some(task => task.length > 200)) {
    handoffStatus.textContent = 'Enter 1–20 tasks, with no more than 200 characters per task.';
    return;
  }
  if (Date.parse(current.expiresAt) > Date.now() && !confirm('Replace the link? The previous link will stop working.')) return;
  current.busy = true;
  handoffStatus.textContent = 'Creating the checklist link…';
  renderHandoff();
  try {
    const hours = Number(handoffForm.elements.namedItem('hours').value);
    const result = await operationsRequest(handoffEndpoint(property.id), {method: 'POST', body: JSON.stringify({propertyName: property.name.slice(0, 120), tasks, hours})});
    if (handoff !== current || getActiveProp()?.id !== property.id) return;
    current.expiresAt = result.expiresAt;
    const shareUrl = new URL('/changeover', location.origin);
    shareUrl.hash = result.token;
    handoffField.value = shareUrl.href;
    handoffStatus.textContent = `Link active until ${linkExpiry(result.expiresAt)} (local time). Copy it before leaving this property.`;
  } catch (error) {
    if (handoff === current) handoffStatus.textContent = error.message || 'Could not create the link.';
  } finally {
    current.busy = false;
    if (handoff === current) renderHandoff();
  }
});

handoffCopy.addEventListener('click', async () => {
  if (!handoffField.value) return;
  const current = handoff;
  try {
    await navigator.clipboard.writeText(handoffField.value);
    if (handoff === current) handoffStatus.textContent = 'Link copied.';
  } catch {
    if (handoff !== current) return;
    handoffField.focus();
    handoffField.select();
    handoffStatus.textContent = 'Copy the selected URL to share it.';
  }
});

handoffRevoke.addEventListener('click', async () => {
  const current = handoff;
  if (current.busy || !current.propertyId || getActiveProp()?.id !== current.propertyId || !confirm('Revoke this checklist link?')) return;
  current.busy = true;
  handoffStatus.textContent = 'Revoking the link…';
  renderHandoff();
  try {
    await operationsRequest(handoffEndpoint(current.propertyId), {method: 'DELETE'});
    if (handoff !== current) return;
    current.expiresAt = null;
    handoffField.value = '';
    handoffStatus.textContent = 'Link revoked. It no longer opens the checklist.';
    if (!appState.trialLocked) handoffCreate.focus();
  } catch {
    if (handoff === current) handoffStatus.textContent = 'Could not revoke the link. Please try again.';
  } finally {
    current.busy = false;
    if (handoff === current) renderHandoff();
  }
});
