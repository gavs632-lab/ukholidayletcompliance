import {renewalTopics} from './compliance-rules.mjs';
import {daysUntil, downloadCalendar, validReminderDate} from './renewal-reminders.mjs';

export function calculateRenewalDate(start, months) {
  if (!validReminderDate(start) || !Number.isInteger(months) || months < 1 || months > 1200) return null;
  const date = new Date(`${start}T00:00:00Z`);
  const day = date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth() + months + 1, 0);
  date.setUTCDate(Math.min(day, date.getUTCDate()));
  return date.getUTCFullYear() > 9999 ? null : date.toISOString().slice(0, 10);
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function dateInputs(key, title) {
  const group = element('fieldset', '', 'renewal-calculator-row');
  const row = element('div', '', 'checker-grid');
  const start = element('input');
  start.type = 'date';
  start.name = `${key}-date`;
  const months = element('input');
  months.type = 'number';
  months.name = `${key}-months`;
  months.min = '1';
  months.max = '1200';
  months.step = '1';
  months.placeholder = 'e.g. 12';
  const startLabel = element('label', 'Last check or issue date');
  const intervalLabel = element('label', 'Interval (months)');
  startLabel.append(start);
  intervalLabel.append(months);
  row.append(startLabel, intervalLabel);
  group.append(element('legend', title), row);
  return {title, group, start, months};
}

function setupCalculator(form) {
  const fields = document.querySelector('#renewal-calculator-fields');
  const status = document.querySelector('#renewal-calculator-status');
  const result = document.querySelector('#renewal-calculator-result');
  const heading = document.querySelector('#renewal-schedule-title');
  const list = document.querySelector('#renewal-schedule-list');
  const format = new Intl.DateTimeFormat('en-GB', {dateStyle: 'medium', timeZone: 'UTC'});
  const rows = Object.entries(renewalTopics).map(([key, title]) => dateInputs(key, title));
  fields.replaceChildren(...rows.map(row => row.group));
  form.hidden = false;

  function clearSchedule() {
    result.hidden = true;
    list.replaceChildren();
    status.textContent = '';
  }

  form.addEventListener('input', clearSchedule);
  form.addEventListener('submit', event => {
    event.preventDefault();
    clearSchedule();
    const schedule = [];
    for (const {title, start, months} of rows) {
      if (!start.value && !months.value) continue;
      const dueDate = calculateRenewalDate(start.value, months.valueAsNumber);
      if (!dueDate) {
        status.textContent = `Enter a valid date and a whole-month interval for ${title.toLowerCase()}.`;
        (!start.value ? start : months).focus();
        return;
      }
      schedule.push({title, dueDate});
    }
    if (!schedule.length) {
      status.textContent = 'Enter a date and interval for at least one check.';
      rows[0].start.focus();
      return;
    }

    const data = new FormData(form);
    const property = data.get('property').trim();
    const leadDays = Number(data.get('lead'));
    heading.textContent = property ? `Renewal schedule: ${property}` : 'Renewal schedule';
    schedule.sort((first, second) => first.dueDate.localeCompare(second.dueDate));
    for (const item of schedule) {
      const row = element('li');
      const label = element('div');
      const due = element('time', format.format(new Date(item.dueDate)));
      due.dateTime = item.dueDate;
      label.append(element('strong', item.title), ' · ', due);
      const remaining = daysUntil(item.dueDate);
      if (remaining <= 0) label.append(element('span', remaining < 0 ? 'Past due date' : 'Due today', 'report-status'));
      const download = element('button', 'Download .ics', 'print-button');
      download.type = 'button';
      download.setAttribute('aria-label', `Download calendar event for ${item.title}`);
      const reminder = {...item, id: crypto.randomUUID(), property: property || 'Holiday let', leadDays};
      download.addEventListener('click', () => downloadCalendar(reminder));
      row.append(label, download);
      list.append(row);
    }
    result.hidden = false;
    heading.focus();
  });

  document.querySelector('#renewal-schedule-print').addEventListener('click', () => {
    document.body.classList.add('printing-renewal-schedule');
    try {
      window.print();
    } finally {
      document.body.classList.remove('printing-renewal-schedule');
    }
  });
}

if (typeof document !== 'undefined') {
  const form = document.querySelector('#renewal-calculator-form');
  if (form) setupCalculator(form);
}
