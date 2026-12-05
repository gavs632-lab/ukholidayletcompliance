import test from 'node:test';
import assert from 'node:assert/strict';
import {calendarEvent, daysUntil, localDate, validReminderDate} from '../renewal-reminders.mjs';

test('reminders use local calendar days', () => {
  const today = new Date(2026, 2, 28, 23, 55);
  assert.equal(localDate(today), '2026-03-28');
  assert.equal(daysUntil('2026-03-28', today), 0);
  assert.equal(daysUntil('2026-03-30', today), 2);
  assert.equal(daysUntil('2026-03-27', today), -1);
});

test('reminders do not roll invalid due dates into the next month', () => {
  assert.equal(validReminderDate('2028-02-29'), true);
  assert.equal(validReminderDate('2026-02-29'), false);
  assert.equal(validReminderDate('2026-04-31'), false);
  assert.equal(validReminderDate(''), false);
});

test('calendar export has an all-day due date and the selected lead alert', () => {
  const event = calendarEvent({id: 'renewal-1', property: 'Meadow Barn', title: 'Stove service', dueDate: '2026-12-31', leadDays: 14}, new Date('2026-12-05T12:00:00Z'));
  assert.match(event, /UID:renewal-1@aegislet\r\nDTSTAMP:20261205T120000Z\r\nDTSTART;VALUE=DATE:20261231\r\n/);
  assert.match(event, /BEGIN:VALARM\r\nTRIGGER:-P14D\r\nACTION:DISPLAY\r\nDESCRIPTION:Meadow Barn: Stove service\r\nEND:VALARM/);
  assert.ok(event.endsWith('END:VCALENDAR\r\n'));
});

test('calendar event escapes user text and folds long UTF-8 lines', () => {
  const property = `${'Tŷ '.repeat(30)}Farm, West; Annex\\2\r\nBEGIN:VEVENT`;
  const event = calendarEvent({id: 'renewal-2', property, title: 'Annual review', dueDate: '2026-12-31', leadDays: 60});
  const unfolded = event.replaceAll('\r\n ', '');
  assert.ok(event.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
  assert.ok(unfolded.includes(`SUMMARY:${'Tŷ '.repeat(30)}Farm\\, West\\; Annex\\\\2\\nBEGIN:VEVENT: Annual review\r\n`));
  assert.equal(unfolded.split('\r\n').filter(line => line === 'BEGIN:VEVENT').length, 1);
});
