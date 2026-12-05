export const expenseCategories = Object.freeze([
  'Safety & Compliance', 'Repairs & Maintenance', 'Insurance & Licensing', 'Cleaning & Changeover', 'Other',
]);

export function normaliseExpense(title, details) {
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 180) return null;
  const { expenseDate, expenseType, amount } = details ?? {};
  if (typeof expenseDate !== 'string' || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(expenseDate) ||
    !Number.isFinite(Date.parse(expenseDate)) || new Date(expenseDate).toISOString().slice(0, 10) !== expenseDate) return null;
  if (!expenseCategories.includes(expenseType) || typeof amount !== 'string' || !/^\d{1,7}(?:\.\d{1,2})?$/.test(amount)) return null;
  const amountPence = Math.round(Number(amount) * 100);
  return amountPence > 0 ? { title: title.trim(), details: { expenseDate, expenseType, amountPence: String(amountPence) } } : null;
}

function csvText(value) {
  const text = String(value ?? '');
  const safe = /^[\s\u0000-\u001f\u200b]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function expenseCsv(property, records) {
  const rows = records.map(({ title, details }) => [
    csvText(property), csvText(details.expenseDate), csvText(title), csvText(details.expenseType),
    (Number(details.amountPence) / 100).toFixed(2),
  ].join(','));
  return ['Property,Date,Description,Category,Amount_GBP', ...rows, ''].join('\r\n');
}
