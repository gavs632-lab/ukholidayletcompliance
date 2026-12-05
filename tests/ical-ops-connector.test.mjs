import assert from 'node:assert/strict';
import test from 'node:test';
import {calendarBoard, parseCalendar} from '../ical-ops-connector.mjs';

const calendar = (...events) => ['BEGIN:VCALENDAR', ...events, 'END:VCALENDAR'].join('\r\n');
const event = (start, end, details) => `BEGIN:VEVENT\r\nDTSTART;VALUE=DATE:${start}\r\nDTEND;VALUE=DATE:${end}\r\n${details}\r\nEND:VEVENT`;

test('calendar parsing unfolds labels, ignores cancelled events and only returns dates and classifications', () => {
  const raw = calendar(
    event('20260710', '20260714', 'SUMMARY:Reser\r\n ved - private guest name\r\nUID:private-uid\r\nDESCRIPTION:private details\r\nBEGIN:VALARM\r\nSUMMARY:Not available\r\nEND:VALARM'),
    event('20260714', '20260719', 'SUMMARY:Reservation'),
    event('20260720', '20260723', 'SUMMARY:Airbnb (Not available)'),
    event('20260724', '20260725', 'SUMMARY:Unknown label'),
    event('20260725', '20260726', 'SUMMARY:Reserved\r\nSTATUS:CANCELLED'),
  );
  const {entries, skipped} = parseCalendar(raw);
  assert.deepEqual(entries, [
    {start:'2026-07-10', end:'2026-07-14', kind:'stay'},
    {start:'2026-07-14', end:'2026-07-19', kind:'stay'},
    {start:'2026-07-20', end:'2026-07-23', kind:'blocked'},
    {start:'2026-07-24', end:'2026-07-25', kind:'unknown'},
  ]);
  assert.equal(skipped, 1);
  assert.deepEqual(calendarBoard(entries, 2026), {bookedNights:9, excluded:2, tasks:[
    {date:'2026-07-14', sameDay:true}, {date:'2026-07-19', sameDay:false},
  ]});
});

test('counted nights are clipped to the year and overlapping stays or feeds do not double count', () => {
  const carriedIn = {start:'2025-12-29', end:'2026-01-01', kind:'stay'};
  const newYear = {start:'2026-01-01', end:'2026-01-04', kind:'stay'};
  const overlap = {start:'2026-01-02', end:'2026-01-04', kind:'stay'};
  const carriedOut = {start:'2026-12-30', end:'2027-01-03', kind:'stay'};
  assert.deepEqual(calendarBoard([carriedIn, newYear, newYear, overlap, carriedOut], 2026), {
    bookedNights:5, excluded:0, tasks:[{date:'2026-01-01', sameDay:true}, {date:'2026-01-04', sameDay:false}],
  });
});

test('malformed, oversized and unsupported-only imports are not mistaken for an empty feed', () => {
  assert.deepEqual(parseCalendar(calendar()).entries, []);
  assert.throws(() => parseCalendar('BEGIN:VCALENDAR\nBEGIN:VEVENT'), /complete .ics calendar/);
  assert.throws(() => parseCalendar('£'.repeat(500_001)), /1 MB/);
  assert.throws(() => parseCalendar(calendar(event('20260229', '20260301', 'SUMMARY:Reserved'))), /No usable dated events/);
  assert.throws(() => parseCalendar(calendar(event('20260101', '20260103', 'SUMMARY:Reserved\r\nRRULE:FREQ=WEEKLY'))), /No usable dated events/);
});
