const workspaceList = 'field-book-renewal-reminders';
const leadOptions = [14, 30, 60];
const dayMs = 86_400_000;

export function localDate(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export function daysUntil(dueDate, today = new Date()) {
  return (Date.parse(dueDate) - Date.parse(localDate(today))) / dayMs;
}

export function validReminderDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

function escapeCalendarText(value) {
  return value.replace(/\\/g, '\\\\').replace(/\r\n?|\n/g, '\\n').replace(/[;,]/g, '\\$&');
}

function foldLine(line) {
  const encoder = new TextEncoder();
  let folded = '';
  let octets = 0;
  for (const character of line) {
    const size = encoder.encode(character).length;
    if (octets + size > 75) {
      folded += '\r\n ';
      octets = 1;
    }
    folded += character;
    octets += size;
  }
  return folded;
}

export function calendarEvent({id, property, title, dueDate, leadDays}, now = new Date()) {
  const summary = escapeCalendarText(`${property}: ${title}`);
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//AegisLet//Holiday Let Reminders//EN',
    'BEGIN:VEVENT',
    `UID:${id}@aegislet`,
    `DTSTAMP:${now.toISOString().replace(/[-:]|\.\d{3}/g, '')}`,
    `DTSTART;VALUE=DATE:${dueDate.replaceAll('-', '')}`,
    `SUMMARY:${summary}`,
    `DESCRIPTION:Lead notice: ${leadDays} days before the due date.`,
    'BEGIN:VALARM',
    `TRIGGER:-P${leadDays}D`,
    'ACTION:DISPLAY',
    `DESCRIPTION:${summary}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
    ''
  ].map(foldLine).join('\r\n');
}

export function downloadCalendar(item) {
  const url = URL.createObjectURL(new Blob([calendarEvent(item)], {type: 'text/calendar;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  const filename = item.property.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  link.download = `${filename || 'aegislet-reminder'}-${item.dueDate}.ics`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function node(tag, content, className) {
  const element = document.createElement(tag);
  element.textContent = content;
  if (className) element.className = className;
  return element;
}

function setupReminders(form) {
  const list = document.getElementById('reminder-list');
  const status = document.getElementById('reminder-status');
  const retry = document.getElementById('reminder-retry');
  const submit = form.querySelector('button[type="submit"]');
  const download = document.getElementById('reminder-download');
  const downloadStatus = document.getElementById('reminder-download-status');
  const property = form.elements.namedItem('property');
  const date = form.elements.namedItem('date');
  const defaultDate = new Date();
  defaultDate.setDate(defaultDate.getDate() + 30);
  date.value = localDate(defaultDate);
  let workspaceKey;
  let records = [];
  let busy = false;

  async function request(method, params, body) {
    if (!workspaceKey) {
      const key = localStorage.getItem('hl-operations-key') || crypto.randomUUID();
      localStorage.setItem('hl-operations-key', key);
      workspaceKey = key;
    }
    const response = await fetch(`/api/operations${params ? `?${new URLSearchParams(params)}` : ''}`, {
      method,
      cache: 'no-store',
      headers: {'x-staycomply-key': workspaceKey, ...(body ? {'Content-Type': 'application/json'} : {})},
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) throw new Error('Operations request failed');
    return response.status === 204 ? null : response.json();
  }

  function render() {
    const rows = records.filter(record => record.category === 'renewals' && record.details?.property && /^\d{4}-\d{2}-\d{2}$/.test(record.dueDate) && leadOptions.includes(Number(record.details.leadDays)))
      .sort((left, right) => left.dueDate.localeCompare(right.dueDate));
    list.replaceChildren(...rows.map(record => {
      const {property, leadDays} = record.details;
      const completed = record.status === 'complete';
      const remaining = daysUntil(record.dueDate);
      const label = completed ? 'Done' : remaining < 0 ? `${-remaining}d overdue` : remaining === 0 ? 'Due today' : `In ${remaining}d`;
      const item = node('li', '', `reminder-item${completed ? ' is-complete' : ''}`);
      const title = node('h3', `${property} — ${record.title}`);
      const badge = node('span', label, `reminder-badge${!completed && remaining <= Number(leadDays) ? ' is-due' : ''}`);
      const due = new Date(`${record.dueDate}T00:00:00`).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric'});
      const actions = node('div', '', 'reminder-actions');
      item.dataset.id = record.id;
      title.append(' ', badge);
      item.append(title, node('p', `Due ${due} · ${leadDays}-day lead notice`), actions);
      for (const [action, label] of [['calendar', '+ Calendar (.ics)'], ['toggle', completed ? 'Reopen' : 'Done'], ['remove', 'Remove']]) {
        const button = node('button', label);
        button.type = 'button';
        button.dataset.action = action;
        actions.append(button);
      }
      return item;
    }));
    if (!rows.length) list.append(node('li', 'No reminders yet. Add a check or renewal to start tracking dates.', 'reminder-item'));
  }

  async function load() {
    retry.hidden = true;
    submit.disabled = true;
    status.textContent = 'Loading reminders…';
    try {
      records = await request('GET', {propertyId: workspaceList});
      render();
      status.textContent = '';
      submit.disabled = false;
    } catch {
      status.textContent = 'Reminders could not load. Check your connection and that browser storage is enabled.';
      retry.hidden = false;
    }
  }

  async function saveChange(work, success, failure) {
    if (busy) return;
    busy = true;
    submit.disabled = true;
    status.textContent = 'Saving changes…';
    try {
      await work();
      render();
      status.textContent = success;
    } catch {
      status.textContent = failure;
    } finally {
      busy = false;
      submit.disabled = false;
    }
  }

  function fromForm() {
    const fields = new FormData(form);
    const name = property.value.trim();
    const dueDate = fields.get('date');
    const leadDays = Number(fields.get('lead'));
    if (!name || !validReminderDate(dueDate) || !leadOptions.includes(leadDays)) return null;
    return {property: name, title: fields.get('title'), dueDate, leadDays};
  }

  download.disabled = false;
  download.addEventListener('click', () => {
    downloadStatus.textContent = '';
    if (!form.reportValidity()) return;
    const reminder = fromForm();
    if (!reminder) {
      downloadStatus.textContent = 'Enter a property name, a valid due date and a lead notice.';
      return;
    }
    downloadCalendar({id: crypto.randomUUID(), ...reminder});
    downloadStatus.textContent = 'Calendar file ready. Import it and check your calendar’s alert settings.';
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    const reminder = fromForm();
    if (!reminder) {
      status.textContent = 'Enter a property name, a valid due date and a lead notice.';
      return;
    }
    const {property: name, title, dueDate, leadDays} = reminder;
    saveChange(async () => {
      const record = await request('POST', null, {propertyId: workspaceList, category: 'renewals', title, dueDate, details: {property: name, leadDays}});
      records.push(record);
      if (property.value.trim() === name) property.value = '';
      property.focus();
    }, 'Reminder saved.', 'Could not save the reminder. Please try again.');
  });

  list.addEventListener('click', async event => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const record = records.find(item => item.id === button.closest('li').dataset.id);
    if (!record) return;
    const action = button.dataset.action;
    if (action === 'calendar') {
      downloadCalendar({...record, property: record.details.property, leadDays: Number(record.details.leadDays)});
    } else if (!busy) {
      const remove = action === 'remove';
      const nextStatus = record.status === 'complete' ? 'open' : 'complete';
      await saveChange(async () => {
        const updated = await request(remove ? 'DELETE' : 'PATCH', {id: record.id}, remove ? undefined : {status: nextStatus});
        records = remove ? records.filter(item => item.id !== record.id) : records.map(item => item.id === record.id ? updated : item);
      }, remove ? 'Reminder removed.' : nextStatus === 'complete' ? 'Reminder marked done.' : 'Reminder reopened.', 'Could not update the reminder. Please try again.');
      if (!button.isConnected) {
        const row = [...list.children].find(item => item.dataset.id === record.id);
        (row?.querySelector('[data-action="toggle"]') || list.querySelector('button') || property).focus();
      }
    }
  });

  retry.addEventListener('click', load);
  load();
}

if (typeof document !== 'undefined') {
  const form = document.getElementById('reminder-form');
  if (form) setupReminders(form);
}
