import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { createHash } from 'node:crypto';
import test from 'node:test';
import vm from 'node:vm';
import { expenseCsv, normaliseExpense } from '../expense-ledger.mjs';
import * as workspaceRecords from '../workspace-records.mjs';
import * as hostingRecords from '../hosting-records.mjs';
import * as calendarRecords from '../ical-ops-connector.mjs';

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

async function operationsFixture() {
  const rows = [];
  const fields = ['id', 'ownerKey', 'propertyId', 'category', 'title', 'status', 'dueDate', 'details', 'createdAt'];
  const operationRecords = Object.fromEntries(fields.map(field => [field, field]));
  const db = {
    insert: () => ({ values: values => ({
      returning: async () => { rows.push(values); return [values]; },
      onConflictDoUpdate: ({set}) => ({returning: async () => {
        const existing = rows.find(row => row.id === values.id);
        if (existing) return [Object.assign(existing, set)];
        rows.push(values);
        return [values];
      }}),
      onConflictDoNothing: () => ({ returning: async () => values.filter(value => {
        if (rows.some(row => row.id === value.id)) return false;
        rows.push(value);
        return true;
      }) }),
    }) }),
    select: () => ({ from: () => ({ where: filter => ({ orderBy: async () => rows.filter(filter) }) }) }),
    delete: () => ({ where: async filter => { rows.splice(0, rows.length, ...rows.filter(row => !filter(row))); } }),
    update: () => ({set: changes => ({where: filter => ({returning: async () => rows.filter(filter).map(row => Object.assign(row, changes))})})}),
  };
  const dependencies = {
    'node:crypto': { createHash },
    'drizzle-orm': { eq: (field, value) => row => row[field] === value, and: (...filters) => row => filters.every(filter => filter(row)), desc: field => field,
      inArray: (field, values) => row => values.includes(row[field]) },
    '../../db/index.js': { db }, '../../db/schema.js': { operationRecords },
    '../../expense-ledger.mjs': { normaliseExpense }, '../../workspace-records.mjs': workspaceRecords,
    '../../hosting-records.mjs': hostingRecords,
    '../../ical-ops-connector.mjs': calendarRecords,
    '../lib/workspace-owner.mjs': {
      workspaceOwner: req => req.headers.get('x-test-workspace'),
      linkedWorkspace: owner => ({properties:[{id: owner === 'owner-one' ? 'cottage-one' : 'cottage-two'}]}),
    },
  };
  const context = vm.createContext({ Request, Response, crypto, URL });
  const source = await readFile(new URL('../netlify/functions/operations.mts', import.meta.url), 'utf8');
  const route = new vm.SourceTextModule(stripTypeScriptTypes(source), { context });
  await route.link(specifier => new vm.SyntheticModule(Object.keys(dependencies[specifier]), function () {
    for (const [key, value] of Object.entries(dependencies[specifier])) this.setExport(key, value);
  }, { context }));
  await route.evaluate();

  const endpoint = route.namespace.default;
  const request = (method, { owner = 'owner-one', account, query = '', body } = {}) => endpoint(new Request(`https://example.test/api/operations${query}`, {
    method, headers: { 'x-test-workspace': owner, ...(account ? {'x-aegislet-account':account} : {}) }, body: body ? JSON.stringify(body) : undefined,
  }));
  return {request, rows};
}

test('the operations API saves only validated expense fields under the selected workspace and property', async () => {
  const {request} = await operationsFixture();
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

test('renewal batches validate every date, respect account property scope and can be retried', async () => {
  const {request, rows} = await operationsFixture();
  const schedule = [{title:'Gas check', dueDate:'2028-02-29'}, {title:'EICR', dueDate:'2029-10-01'}];
  const payload = {propertyId:'cottage-one', category:'renewals', leadTime:30, schedule};
  const post = (body, owner = 'owner-one') => request('POST', {body, owner, account:owner});
  assert.equal((await post({...payload, schedule:[schedule[0], {title:'EICR', dueDate:'2029-02-29'}]})).status, 422);
  assert.equal((await post({...payload, leadTime:45})).status, 422);
  assert.equal((await post(payload, 'owner-two')).status, 404);
  assert.equal(rows.length, 0);
  const created = await post(payload);
  assert.equal(created.status, 201);
  assert.deepEqual(await created.json(), {added:2, skipped:0});
  assert.deepEqual(await (await post({...payload, leadTime:60})).json(), {added:0, skipped:2});
  assert.deepEqual(rows.map(row => [row.ownerKey, row.dueDate, row.details.leadTime]), schedule.map(item => ['owner-one', item.dueDate, '30 days before']));
});

test('hosting drafts update in place and remain scoped to the owner and property', async () => {
  const {request, rows} = await operationsFixture();
  const draft = {propertyId:'cottage-one', category:'guidebook', title:'Welcome', details:{arrival:'From 3 pm', rules:'', essentials:'', departure:'', unrelated:'removed'}};
  const create = (body, owner = 'owner-one') => request('POST', {body, owner, account:owner});
  const original = await (await create(draft)).json();
  const updated = await (await create({...draft, details:{...draft.details, departure:'By 10 am'}})).json();
  assert.equal(original.id, updated.id);
  assert.deepEqual(updated.details, {arrival:'From 3 pm', rules:'', essentials:'', departure:'By 10 am'});
  assert.equal((await create(draft, 'owner-two')).status, 404);
  assert.equal(rows.length, 1);
  assert.deepEqual(await (await request('GET', {owner:'owner-two', query:'?propertyId=cottage-one'})).json(), []);
});

test('hosting financial and evidence fields validate amounts, dates and minimum stays', async () => {
  const {request} = await operationsFixture();
  const income = {propertyId:'cottage-one', category:'income', title:'Payout', dueDate:'2028-02-29', details:{amount:'110.25', notes:''}};
  assert.equal((await request('POST', {body:{...income, dueDate:'2027-02-29'}})).status, 422);
  assert.equal((await request('POST', {body:{...income, details:{...income.details, amount:'0.001'}}})).status, 422);
  const saved = await request('POST', {body:income});
  assert.equal(saved.status, 201);
  assert.equal((await saved.json()).details.amountPence, '11025');
  const {normaliseHostingRecord} = hostingRecords;
  assert.equal(normaliseHostingRecord('booking','Headline',{amount:'99.00',minimumNights:'0',description:'A stay'}), null);
  assert.equal(normaliseHostingRecord('booking','Headline',{amount:'99.00',minimumNights:'2',description:'A stay'}).details.ratePence, '9900');
  assert.equal(normaliseHostingRecord('damage','Incident',{amount:'',notes:'Broken chair',evidence:'chair.jpg'},'2028-03-31').details.costPence, '0');
});

test('jobs can move from scheduled to in progress to complete', async () => {
  const {request} = await operationsFixture();
  const created = await request('POST', {body:{propertyId:'cottage-one', category:'cleaners', title:'Changeover'}});
  const {id} = await created.json();
  for (const status of ['in-progress','complete','open']) {
    const updated = await request('PATCH', {query:`?id=${id}`, body:{status}});
    assert.equal((await updated.json()).status, status);
  }
});

test('calendar snapshots replace only their own channel and clean status stays with the property', async () => {
  const {request} = await operationsFixture();
  const propertyId = 'cottage-one';
  const account = 'linked';
  const datedStay = {start:'2026-07-10', end:'2026-07-14', kind:'stay'};
  const upload = (channel, entries, target = propertyId) => request('POST', {account, body:{propertyId:target, category:'calendar', channel, entries}});
  assert.equal((await upload('Airbnb', [datedStay], 'cottage-two')).status, 404);
  assert.equal((await upload('Airbnb', [{...datedStay, end:'2026-06-30'}])).status, 422);
  const airbnb = await (await upload('Airbnb', [{...datedStay, description:'Never store guest details'}])).json();
  assert.deepEqual(JSON.parse(airbnb.details.entries), [datedStay]);
  const vrbo = await (await upload('Vrbo', [datedStay])).json();
  const replacement = await (await upload('Airbnb', [])).json();
  assert.equal(replacement.id, airbnb.id);
  assert.equal(replacement.details.entries, '[]');
  assert.notEqual(vrbo.id, replacement.id);
  const saveStatus = status => request('POST', {account, body:{category:'calendar-clean', propertyId, dueDate:datedStay.end, status}});
  const complete = await (await saveStatus('complete')).json();
  const reopen = await (await saveStatus('open')).json();
  assert.equal(reopen.id, complete.id);
  assert.equal(reopen.status, 'open');
  assert.equal((await (await request('GET', {query:`?propertyId=${propertyId}`})).json()).length, 3);
  assert.deepEqual(await (await request('GET', {owner:'owner-two', query:`?propertyId=${propertyId}`})).json(), []);
  const unrelated = await (await request('POST', {body:{propertyId, category:'cleaners', title:'Manual cleaner visit'}})).json();
  assert.equal((await request('DELETE', {account, query:'?calendarPropertyId=cottage-two'})).status, 404);
  assert.equal((await request('DELETE', {account, query:`?calendarPropertyId=${propertyId}`})).status, 204);
  assert.deepEqual((await (await request('GET', {query:`?propertyId=${propertyId}`})).json()).map(record => record.id), [unrelated.id]);
});
