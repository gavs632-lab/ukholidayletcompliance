import {calendarBoard, maxCalendarBytes, normaliseCalendar, parseCalendar} from './ical-ops-connector.mjs';

const element = id => document.getElementById(`calendar-${id}`);
const form = element('import');
const {channel, url, file, text} = form.elements;
const status = element('status');
const yearInput = element('year');
const cleaner = element('cleaner');
const tasks = element('tasks');
const dateFormat = new Intl.DateTimeFormat('en-GB', {dateStyle:'full', timeZone:'UTC'});
let context = {};
yearInput.value = new Date().getFullYear();

function available() {
  return !!context.propertyId && operationsState.propertyId === context.propertyId && !operationsState.loading && !operationsState.offline;
}

function canEdit() { return available() && !appState.trialLocked && !context.busy; }
function isCalendarRecord(record) { return record.category === 'calendar' || record.category === 'calendar-clean'; }
function feeds() { return operationsState.records.filter(record => record.category === 'calendar'); }
function selectedFeed() { return feeds().find(record => record.title === channel.value); }

window.renderCalendarBoard = function renderCalendarBoard() {
  const propertyId = getActiveProp()?.id;
  if (propertyId !== context.propertyId) {
    context = {propertyId};
    form.reset();
    status.textContent = '';
    cleaner.value = '';
    yearInput.value = new Date().getFullYear();
  }
  if (element('board').hidden) return;
  const year = yearInput.valueAsNumber;
  const ready = available();
  const editable = canEdit();
  const validYear = Number.isInteger(year) && year >= 1900 && year <= 9998;
  element('import-fields').disabled = !editable;
  element('remove').disabled = !editable || !selectedFeed();
  element('reset').disabled = !editable || !operationsState.records.some(isCalendarRecord);
  element('refresh').disabled = !propertyId || operationsState.loading || !!context.busy;
  yearInput.disabled = cleaner.disabled = !ready;
  const calendars = ready ? feeds() : [];
  const entries = new Map();
  for (const feed of calendars) {
    for (const entry of normaliseCalendar(JSON.parse(feed.details.entries)) || []) {
      entries.set(`${entry.start}/${entry.end}/${entry.kind}`, entry);
    }
  }
  const board = calendars.length && validYear ? calendarBoard([...entries.values()], year) : null;
  const nights = board?.bookedNights;
  element('nights').textContent = board ? String(nights) : '—';
  element('90').textContent = !board ? '—' : nights > 90 ? `${nights - 90} over` : `${90 - nights} left`;
  element('70').textContent = !board ? '—' : nights < 70 ? `${70 - nights} to go` : '70 reached';
  element('sources').textContent = !calendars.length ? 'No saved channels to show.' :
    `Saved: ${calendars.map(feed => feed.title).sort().join(', ')}${board ? ` · ${board.excluded} blocked or unrecognised entries excluded` : ''}`;
  element('turn-count').textContent = `${board?.tasks.filter(task => task.sameDay).length ?? 0} same-day`;
  if (!board?.tasks.length) {
    const message = !propertyId ? 'Select a property to get started.' : operationsState.loading ? 'Loading saved calendars…' :
      !ready ? 'Reconnect, then refresh saved calendars.' : !calendars.length ? 'Import a calendar to generate changeovers.' :
      !validYear ? 'Enter a calendar year between 1900 and 9998.' : 'No recognised guest checkouts in this year.';
    tasks.innerHTML = `<p class="ops-empty">${message}</p>`;
    return;
  }
  const completed = new Set(operationsState.records.filter(record => record.category === 'calendar-clean' && record.status === 'complete').map(record => record.dueDate));
  tasks.innerHTML = board.tasks.map(({date, sameDay}) => {
    const done = completed.has(date);
    return `<article class="ops-record${done ? ' complete' : ''}${sameDay ? ' same-day' : ''}">
      <div><h4><time datetime="${date}">${dateFormat.format(new Date(date))}</time></h4>
      <p class="ops-meta"><span class="calendar-priority">${sameDay ? 'Same-day turnaround' : 'Checkout clean'}</span> · <span data-calendar-assignee></span></p></div>
      <div class="ops-actions"><button type="button" data-date="${date}" data-complete="${done}" ${editable ? '' : 'disabled'}>${done ? 'Reopen' : 'Mark clean done'}</button></div>
    </article>`;
  }).join('');
  renderAssignees();
};

function renderAssignees() {
  tasks.querySelectorAll('[data-calendar-assignee]').forEach(node => { node.textContent = cleaner.value.trim() || 'Unassigned'; });
}

async function readCalendarLink(link) {
  const target = new URL(link);
  if (target.protocol !== 'https:' || target.username || target.password) throw new Error('Use an HTTPS calendar link without a username or password.');
  try {
    const response = await fetch(target, {credentials:'omit', referrerPolicy:'no-referrer', cache:'no-store', redirect:'error', signal:AbortSignal.timeout(12000)});
    if (!response.ok || !response.body) throw new Error();
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let size = 0;
    let result = '';
    while (true) {
      const {done, value} = await reader.read();
      if (done) return result + decoder.decode();
      size += value.byteLength;
      if (size > maxCalendarBytes) {
        reader.cancel().catch(() => {});
        break;
      }
      result += decoder.decode(value, {stream:true});
    }
  } catch { throw new Error('The browser could not read this link. Download the .ics export and upload or paste it instead.'); }
  throw new Error('The calendar exceeds the 1 MB limit.');
}

async function changeCalendar(message, action) {
  if (!canEdit()) return;
  const active = context;
  active.busy = true;
  status.textContent = message;
  window.renderCalendarBoard();
  try {
    const result = await action(active.propertyId, () => active === context);
    if (active !== context || !result) return;
    operationsState.records = operationsState.records.filter(record => result.reset ? !isCalendarRecord(record) : record.id !== (result.record?.id || result.deleted));
    if (result.record) operationsState.records.unshift(result.record);
    status.textContent = result.message;
    if (result.clear) { url.value = text.value = file.value = ''; }
    updateHostingControls();
    if (operationsState.loading) await loadOperations(false);
  } catch (error) {
    if (active === context) status.textContent = error.message;
  } finally {
    active.busy = false;
    if (active === context) window.renderCalendarBoard();
  }
}

function saveCalendarRecord(body) {
  return operationsRequest('/api/operations', {method:'POST', body:JSON.stringify(body)});
}

form.addEventListener('submit', event => {
  event.preventDefault();
  const source = {channel:channel.value, link:url.value.trim(), file:file.files[0], text:text.value.trim()};
  if ([source.link, source.file, source.text].filter(Boolean).length !== 1) {
    status.textContent = 'Choose one source: a link, an .ics file or pasted calendar data.';
    return;
  }
  changeCalendar('Importing calendar…', async (propertyId, current) => {
    if (source.file?.size > maxCalendarBytes) throw new Error('The calendar exceeds the 1 MB limit.');
    const raw = source.link ? await readCalendarLink(source.link) : source.file ? await source.file.text() : source.text;
    if (!current()) return;
    const {entries, skipped} = parseCalendar(raw);
    const record = await saveCalendarRecord({category:'calendar', propertyId, channel:source.channel, entries});
    return {record, clear:true, message:`${source.channel} snapshot saved: ${entries.length} dated entries${skipped ? `; ${skipped} unsupported, cancelled or tentative events skipped` : ''}.`};
  });
});

channel.addEventListener('change', () => { element('remove').disabled = !canEdit() || !selectedFeed(); });
yearInput.addEventListener('input', window.renderCalendarBoard);
cleaner.addEventListener('input', renderAssignees);
element('refresh').addEventListener('click', () => loadOperations(false));
element('remove').addEventListener('click', () => {
  const feed = selectedFeed();
  if (!feed || !confirm(`Remove the ${feed.title} calendar for this property? Completed clean records are kept.`)) return;
  changeCalendar('Removing calendar…', async () => {
    await operationsRequest(`/api/operations?id=${encodeURIComponent(feed.id)}`, {method:'DELETE'});
    return {deleted:feed.id, message:`${feed.title} calendar removed.`};
  });
});
element('reset').addEventListener('click', () => {
  if (!canEdit() || !confirm('Remove all imported calendars and clean completion statuses for this property?')) return;
  changeCalendar('Resetting calendar board…', async propertyId => {
    await operationsRequest(`/api/operations?calendarPropertyId=${encodeURIComponent(propertyId)}`, {method:'DELETE'});
    return {reset:true, clear:true, message:'Calendar board reset. Other Operations records were not changed.'};
  });
});
tasks.addEventListener('click', async event => {
  const button = event.target.closest('button[data-date]');
  if (!button || !canEdit()) return;
  const {date, complete} = button.dataset;
  const active = context;
  const reopening = complete === 'true';
  await changeCalendar('Saving changeover…', async propertyId => ({
    record:await saveCalendarRecord({category:'calendar-clean', propertyId, dueDate:date, status:reopening ? 'open' : 'complete'}),
    message:reopening ? 'Changeover reopened.' : 'Changeover marked complete.',
  }));
  if (active === context && !element('board').hidden) tasks.querySelector(`button[data-date="${date}"]`)?.focus({preventScroll:true});
});

window.renderCalendarBoard();
