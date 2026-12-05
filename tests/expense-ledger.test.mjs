import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import { expenseCsv, normaliseExpense } from '../expense-ledger.mjs';

const entry = { expenseDate: '2028-02-29', expenseType: 'Repairs & Maintenance', amount: '17.29' };

test('expenses validate the date, category and positive GBP amount and store integer pence', () => {
  assert.deepEqual(normaliseExpense('  Window repair  ', entry), {
    title: 'Window repair', details: { expenseDate: entry.expenseDate, expenseType: entry.expenseType, amountPence: '1729' },
  });
  for (const amount of ['0', '-1.20', '1.234', '1e3', '10000000', 17.29]) {
    assert.equal(normaliseExpense('Repair', { ...entry, amount }), null);
  }
  assert.equal(normaliseExpense('Repair', { ...entry, expenseDate: '2027-02-29' }), null);
  assert.equal(normaliseExpense('Repair', { ...entry, expenseType: 'Unknown' }), null);
  assert.equal(normaliseExpense('  ', entry), null);
});

test('expense export quotes text and neutralises spreadsheet formulas while keeping amounts numeric', () => {
  const expense = normaliseExpense('=1+1, "invoice"', entry);
  assert.equal(expenseCsv(' @Harbour', [expense]), [
    'Property,Date,Description,Category,Amount_GBP',
    '"\' @Harbour","2028-02-29","\'=1+1, ""invoice""","Repairs & Maintenance",17.29',
    '',
  ].join('\r\n'));
});

test('the operations API saves only validated expense fields under the selected workspace and property', async () => {
  const rows = [];
  const fields = ['id', 'ownerKey', 'propertyId', 'category', 'title', 'status', 'dueDate', 'details', 'createdAt'];
  const operationRecords = Object.fromEntries(fields.map(field => [field, field]));
  const db = {
    insert: () => ({ values: values => ({ returning: async () => { rows.push(values); return [values]; } }) }),
    select: () => ({ from: () => ({ where: filter => ({ orderBy: async () => rows.filter(filter) }) }) }),
    delete: () => ({ where: async filter => { rows.splice(0, rows.length, ...rows.filter(row => !filter(row))); } }),
  };
  const dependencies = {
    'drizzle-orm': { eq: (field, value) => row => row[field] === value, and: (...filters) => row => filters.every(filter => filter(row)), desc: field => field },
    '../../db/index.js': { db }, '../../db/schema.js': { operationRecords },
    '../../expense-ledger.mjs': { normaliseExpense }, '../lib/workspace-owner.mjs': { workspaceOwner: req => req.headers.get('x-test-workspace') },
  };
  const context = vm.createContext({ Request, Response, crypto, URL });
  const source = await readFile(new URL('../netlify/functions/operations.mts', import.meta.url), 'utf8');
  const route = new vm.SourceTextModule(stripTypeScriptTypes(source), { context });
  await route.link(specifier => new vm.SyntheticModule(Object.keys(dependencies[specifier]), function () {
    for (const [key, value] of Object.entries(dependencies[specifier])) this.setExport(key, value);
  }, { context }));
  await route.evaluate();

  const endpoint = route.namespace.default;
  const request = (method, { owner = 'owner-one', query = '', body } = {}) => endpoint(new Request(`https://example.test/api/operations${query}`, {
    method, headers: { 'x-test-workspace': owner }, body: body ? JSON.stringify(body) : undefined,
  }));
  const payload = { propertyId: 'cottage-one', title: 'Window repair', category: 'expenses', dueDate: '2029-01-01', details: { ...entry, extra: 'ignored' } };
  assert.equal((await request('POST', { body: { ...payload, details: { ...entry, amount: '-12' } } })).status, 422);
  assert.equal((await request('POST', { body: { ...payload, category: ['expenses'] } })).status, 422);
  const saved = await request('POST', { body: payload });
  assert.equal(saved.status, 201);
  const { id, details, dueDate } = await saved.json();
  assert.equal(dueDate, null);
  assert.deepEqual(details, { expenseDate: entry.expenseDate, expenseType: entry.expenseType, amountPence: '1729' });
  const query = '?propertyId=cottage-one';
  assert.deepEqual(await (await request('GET', { owner: 'owner-two', query })).json(), []);
  assert.deepEqual(await (await request('GET', { query: '?propertyId=cottage-two' })).json(), []);
  assert.equal((await (await request('GET', { query })).json())[0].id, id);
  await request('DELETE', { owner: 'owner-two', query: `?id=${id}` });
  assert.equal((await (await request('GET', { query })).json())[0].id, id);
  await request('DELETE', { query: `?id=${id}` });
  assert.deepEqual(await (await request('GET', { query })).json(), []);
});
