export const hostingCategories = ['guidebook', 'damage', 'income', 'booking'];

function text(value, limit) {
  return typeof value === 'string' && value.trim().length <= limit ? value.trim() : null;
}

function pence(value, allowZero = false) {
  if (typeof value !== 'string' || !/^\d{1,7}(?:\.\d{1,2})?$/.test(value)) return null;
  const amount = Math.round(Number(value) * 100);
  return amount || allowZero ? String(amount) : null;
}

export function normaliseHostingRecord(category, title, details, dueDate) {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return null;
  const heading = text(title, 180);
  if (!heading) return null;
  let fields;
  if (category === 'guidebook') {
    fields = {arrival: text(details.arrival, 2000), rules: text(details.rules, 2000), essentials: text(details.essentials, 2000), departure: text(details.departure, 2000)};
    if (!fields.arrival) return null;
  } else if (category === 'damage') {
    fields = {costPence: pence(details.amount || '0', true), notes: text(details.notes, 2000), evidence: text(details.evidence, 2000)};
    if (!fields.notes) return null;
  } else if (category === 'income') {
    fields = {amountPence: pence(details.amount), notes: text(details.notes, 2000)};
  } else if (category === 'booking') {
    fields = {ratePence: pence(details.amount), minimumNights: text(details.minimumNights, 3), description: text(details.description, 2000)};
    if (!/^[1-9]\d{0,2}$/.test(fields.minimumNights ?? '') || !fields.description) return null;
  } else return null;
  if (Object.values(fields).includes(null)) return null;
  const dated = category === 'income' || category === 'damage';
  if (dated && (typeof dueDate !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(dueDate) ||
      !Number.isFinite(Date.parse(dueDate)) || new Date(dueDate).toISOString().slice(0, 10) !== dueDate)) return null;
  return {title: heading, details: fields, dueDate: dated ? dueDate : null};
}
