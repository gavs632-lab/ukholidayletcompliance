const hostingPages = {
  guidebook: {short:'Guest guidebook & messages', form:'Write a guest guidebook', list:'Guest message preview', action:'Save guidebook',
    guidance:'Save arrival instructions, house rules and departure notes for this property. Copy a template to your messaging app. Messages are not sent automatically. Leave out door codes and passwords.',
    fields:[['title','Guidebook title','text','e.g. A guide to your stay'],['arrival','Check-in and arrival instructions','textarea','',true],['rules','House rules','textarea','Parking, noise, pets and bins'],['essentials','Heating and safety information','textarea',''],['departure','Check-out instructions','textarea','']]},
  damage: {short:'Damage evidence', form:'Log damage evidence', list:'Damage evidence log', action:'Save evidence entry',
    guidance:'Use a booking or incident reference instead of guest names. Record photo filenames or document references; keep the original files separately. This log does not submit a claim.',
    fields:[['title','Booking or incident reference','text',''],['dueDate','Incident date','date','',true],['amount','Estimated cost (GBP)','number','0.00'],['notes','Damage notes','textarea','What was found and what action was taken',true],['evidence','Photo or document references','textarea','One reference per line']]},
  income: {short:'Income & cash summary', form:'Log income', list:'Income ledger', action:'Save income',
    guidance:'Review recorded income and expenses by calendar quarter or across all dates. These figures are for record-keeping, not a Making Tax Digital submission or a tax calculation.',
    fields:[['title','Income description','text','e.g. Holiday let payout'],['dueDate','Payment date','date','',true],['amount','Amount (GBP)','number','',true],['notes','Payment reference or notes','textarea','']]},
  booking: {short:'Direct booking preview', form:'Draft a direct booking page', list:'Private listing preview', action:'Save draft',
    guidance:'Draft the details of a direct booking page. This preview is private; it does not publish a website, take bookings or accept payments.',
    fields:[['title','Listing headline','text','e.g. Book your stay at Rose Cottage'],['amount','Nightly rate (GBP)','number','',true],['minimumNights','Minimum stay (nights)','number','',true],['description','Listing description','textarea','Describe the stay and what guests can expect',true]]},
};
Object.assign(operationsPages, hostingPages);

const hostingElement = id => document.getElementById(id);
const singleHostingPage = category => category === 'guidebook' || category === 'booking';
const hostingDate = record => record.category === 'expenses' ? record.details.expenseDate : record.dueDate;
const hostingQuarter = date => `${date.slice(0,4)} Q${Math.ceil(Number(date.slice(5,7))/3)}`;
for (const id of ['hosting-period','hosting-stage','hosting-guest']) hostingElement(id).dataset.viewOnlyControl = '';

function inHostingPeriod(record) {
  const filter = hostingElement('hosting-period').value;
  return !filter || hostingQuarter(hostingDate(record)) === filter;
}

function resetHostingContext() {
  hostingElement('hosting-period').value = '';
  hostingElement('hosting-guest').value = '';
  hostingElement('hosting-stage').value = 'arrival';
  hostingElement('hosting-copy-status').textContent = '';
}

function updateHostingControls() {
  const {category, records, loading, offline, propertyId} = operationsState;
  const property = getActiveProp();
  const available = property && property.id === propertyId && !loading && !offline;
  hostingElement('hosting-export').disabled = !available || !records.length;
  const finances = hostingElement('hosting-finances');
  finances.hidden = !available || (category !== 'income' && category !== 'expenses');
  if (!finances.hidden) {
    const financialRecords = records.filter(record => record.category === 'income' || record.category === 'expenses');
    const quarters = [...new Set(financialRecords.map(record => hostingQuarter(hostingDate(record))))].sort().reverse();
    const select = hostingElement('hosting-period');
    const selected = select.value;
    select.replaceChildren(new Option('All dates', ''), ...quarters.map(quarter => new Option(quarter, quarter)));
    select.value = quarters.includes(selected) ? selected : '';
    const totals = {income:0, expenses:0};
    financialRecords.filter(inHostingPeriod).forEach(record => { totals[record.category] += Number(record.details.amountPence); });
    hostingElement('hosting-income').textContent = formatExpense(totals.income);
    hostingElement('hosting-expenses').textContent = formatExpense(totals.expenses);
    hostingElement('hosting-net').textContent = formatExpense(totals.income - totals.expenses);
  }
  hostingElement('hosting-message-controls').hidden = !available || category !== 'guidebook' || !records.some(record => record.category === category);
}

function hydrateHostingForm() {
  const {category, records} = operationsState;
  if (!singleHostingPage(category)) return;
  const record = records.find(item => item.category === category);
  const fields = hostingElement('ops-form').elements;
  for (const [name] of hostingPages[category].fields) {
    const field = fields.namedItem(name);
    if (field) field.value = name === 'title' ? record?.title ?? '' : name === 'amount' ?
      (record ? (Number(record.details.ratePence)/100).toFixed(2) : '') : record?.details[name] ?? '';
  }
}

function hostingMessage(record, property) {
  const name = hostingElement('hosting-guest').value.trim() || 'there';
  const {arrival, rules, essentials, departure} = record.details;
  const stage = hostingElement('hosting-stage').value;
  const sections = {
    arrival:[`Hi ${name}, we’re looking forward to welcoming you to ${property.name}.`, arrival, rules && `House rules\n${rules}`],
    checkin:[`Hi ${name}, welcome to ${property.name}!`, arrival, essentials && `Heating & safety\n${essentials}`, rules && `House rules\n${rules}`],
    departure:[`Hi ${name}, thank you for staying at ${property.name}.`, departure && `Check-out\n${departure}`],
  };
  return sections[stage].filter(Boolean).join('\n\n');
}

function renderHostingList(list) {
  const category = operationsState.category;
  const records = operationsState.records.filter(record => record.category === category && (category !== 'income' || inHostingPeriod(record)));
  hostingElement('ops-count').textContent = singleHostingPage(category) ? (records.length ? 'Saved' : 'Not saved') : `${records.length} ${records.length === 1 ? 'record' : 'records'}`;
  if (!records.length) {
    list.innerHTML = '<div class="ops-empty">No saved entries for this view.</div>';
    return;
  }
  const removeButton = record => appState.trialLocked ? '' : `<div class="ops-actions"><button type="button" data-hosting-delete="${record.id}">Delete</button></div>`;
  if (singleHostingPage(category)) {
    const [record] = records;
    const {ratePence, minimumNights, description} = record.details;
    const content = category === 'guidebook' ? `<p id="hosting-message">${escapeText(hostingMessage(record, getActiveProp()))}</p>` :
      `<p>${escapeText(getActiveProp().name)} · <strong>${formatExpense(ratePence)}</strong> per night · Minimum ${escapeText(minimumNights)} nights</p><p>${escapeText(description)}</p>`;
    list.innerHTML = `<article class="ops-record hosting-preview"><div><h4>${escapeText(record.title)}</h4>${content}</div>${removeButton(record)}</article>`;
    return;
  }
  records.sort((first, second) => second.dueDate.localeCompare(first.dueDate));
  list.innerHTML = records.map(record => {
    const {notes, evidence, amountPence, costPence} = record.details;
    const date = new Date(`${record.dueDate}T12:00:00`).toLocaleDateString('en-GB',{dateStyle:'medium'});
    return `<article class="ops-record hosting-preview"><div><h4>${escapeText(record.title)}</h4><p class="ops-meta">${escapeText(date)} · ${category === 'damage' ? 'Estimated cost: ' : ''}${formatExpense(amountPence ?? costPence)}</p>${notes ? `<p>${escapeText(notes)}</p>` : ''}${evidence ? `<p class="ops-meta">Evidence references:\n${escapeText(evidence)}</p>` : ''}</div>${removeButton(record)}</article>`;
  }).join('');
}

hostingElement('hosting-period').addEventListener('change', renderOperationsList);
for (const [id, eventName] of [['hosting-stage','change'], ['hosting-guest','input']]) {
  hostingElement(id).addEventListener(eventName, () => {
    hostingElement('hosting-copy-status').textContent = '';
    renderOperationsList();
  });
}
hostingElement('hosting-copy').addEventListener('click', async () => {
  const message = hostingElement('hosting-message')?.textContent;
  if (!message) return;
  try {
    await navigator.clipboard.writeText(message);
    hostingElement('hosting-copy-status').textContent = 'Message copied.';
  } catch { hostingElement('hosting-copy-status').textContent = 'Select the preview text to copy it manually.'; }
});
hostingElement('ops-list').addEventListener('click', event => {
  const id = event.target.closest('[data-hosting-delete]')?.dataset.hostingDelete;
  if (id) deleteOperation(id);
});
hostingElement('hosting-export').addEventListener('click', () => {
  const property = getActiveProp();
  if (!property || hostingElement('hosting-export').disabled) return;
  const records = operationsState.records.filter(({category}) => !['calendar', 'calendar-clean'].includes(category)).map(({category, title, status, dueDate, details}) => ({category, title, status, dueDate,
    ...(Object.hasOwn(hostingPages, category) || category === 'expenses' ? {details} : {}),
  }));
  if (!confirm('Download this private summary? It includes saved hosting notes and financial records across all dates.')) return;
  const content = JSON.stringify({property:property.name, exportedAt:new Date().toISOString(), records}, null, 2);
  const url = URL.createObjectURL(new Blob([content], {type:'text/plain;charset=utf-8'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'aegislet-operations-summary.txt';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
