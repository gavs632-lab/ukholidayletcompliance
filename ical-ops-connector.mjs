export const calendarChannels = ['Airbnb', 'Booking.com', 'Vrbo'];
export const maxCalendarBytes = 1_000_000;
const maxEntries = 2500;
const nightMs = 86_400_000;

export function calendarDate(value) {
  return typeof value === 'string' && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}

function eventDate(value = '') {
  const parts = /^(\d{4})(\d{2})(\d{2})(?:T(?:[01]\d|2[0-3])[0-5]\d[0-5]\dZ?)?$/.exec(value);
  const date = parts && `${parts[1]}-${parts[2]}-${parts[3]}`;
  return calendarDate(date) ? date : null;
}

export function normaliseCalendar(entries) {
  if (!Array.isArray(entries) || entries.length > maxEntries) return null;
  const unique = new Map();
  for (const entry of entries) {
    if (!entry || !calendarDate(entry.start) || !calendarDate(entry.end) || entry.start >= entry.end ||
        !['stay', 'blocked', 'unknown'].includes(entry.kind)) return null;
    const {start, end, kind} = entry;
    unique.set(`${start}/${end}/${kind}`, {start, end, kind});
  }
  return [...unique.values()];
}

export function parseCalendar(text) {
  if (new TextEncoder().encode(text).length > maxCalendarBytes) throw new Error('The calendar exceeds the 1 MB limit.');
  const entries = [];
  const components = [];
  let calendarSeen = false;
  let cancelledCalendar = false;
  let event;
  let events = 0;
  let skipped = 0;
  const invalid = () => new Error('This is not a complete .ics calendar. Export it again and retry.');
  for (const line of text.replace(/^\uFEFF/, '').replace(/(?:\r\n|\n|\r)[ \t]/g, '').split(/\r\n|\n|\r/)) {
    if (!line.trim()) continue;
    const separator = line.indexOf(':');
    const name = line.slice(0, separator).split(';', 1)[0].toUpperCase();
    const value = line.slice(separator + 1).trim();
    if (separator < 1 || (!value && ['BEGIN', 'END'].includes(name))) throw invalid();
    if (name === 'BEGIN') {
      const component = value.toUpperCase();
      if (!components.length) {
        if (calendarSeen || component !== 'VCALENDAR') throw invalid();
        calendarSeen = true;
      }
      components.push(component);
      if (components.length === 2 && component === 'VEVENT') {
        if (++events > maxEntries) throw new Error('Import up to 2,500 calendar events at a time.');
        event = Object.create(null);
      }
      continue;
    }
    if (!components.length) throw invalid();
    if (name === 'END') {
      if (components.pop() !== value.toUpperCase()) throw invalid();
      if (components.length === 1 && value.toUpperCase() === 'VEVENT') {
        const start = eventDate(event.DTSTART);
        const end = eventDate(event.DTEND);
        if (!start || !end || start >= end || event.RRULE || event.RDATE || event['RECURRENCE-ID'] ||
            ['CANCELLED', 'TENTATIVE'].includes(event.STATUS?.toUpperCase())) {
          skipped++;
          continue;
        }
        const summary = event.SUMMARY || '';
        const kind = /\b(?:not (?:available|reserved|booked)|unavailable|block(?:ed)?|closed|owner (?:stay|block)|cancelled|canceled|tentative)\b/i.test(summary) ? 'blocked' :
          /\b(?:reserved|reservation|booked|booking confirmed|confirmed booking)\b/i.test(summary) ? 'stay' : 'unknown';
        entries.push({start, end, kind});
      }
    } else if (components.length === 2 && components[1] === 'VEVENT') {
      event[name] = value;
    } else if (components.length === 1 && name === 'METHOD' && value.toUpperCase() === 'CANCEL') {
      cancelledCalendar = true;
    }
  }
  if (components.length || !calendarSeen) throw invalid();
  if (cancelledCalendar) throw new Error('Use a full calendar export rather than a cancellation message.');
  if (events && !entries.length) throw new Error('No usable dated events were found. The saved calendar was not changed.');
  return {entries: normaliseCalendar(entries), skipped};
}

export function calendarBoard(entries, year) {
  const first = `${year}-01-01`;
  const next = `${year + 1}-01-01`;
  const nights = new Set();
  const arrivals = new Set();
  const checkouts = new Set();
  let excluded = 0;
  for (const {start, end, kind} of entries) {
    if (kind === 'stay') {
      arrivals.add(start);
      if (end >= first && end < next) checkouts.add(end);
    }
    if (start >= next || end <= first) continue;
    if (kind !== 'stay') { excluded++; continue; }
    const until = Date.parse(end < next ? end : next);
    for (let night = Date.parse(start > first ? start : first); night < until; night += nightMs) nights.add(night);
  }
  const tasks = [...checkouts].sort().map(date => ({date, sameDay: arrivals.has(date)}));
  return {bookedNights: nights.size, excluded, tasks};
}
