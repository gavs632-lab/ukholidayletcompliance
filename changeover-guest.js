const changeoverStatus = document.getElementById('changeover-status');
const changeoverChecklist = document.getElementById('changeover-checklist');
let changeoverLoad = 0;

async function openChangeover() {
  const requestId = ++changeoverLoad;
  changeoverChecklist.hidden = true;
  const token = location.hash.slice(1);
  if (!/^[a-f0-9]{64}$/.test(token)) {
    changeoverStatus.textContent = 'Open the full checklist link shared by your host.';
    return;
  }
  changeoverStatus.textContent = 'Loading the shared checklist…';
  try {
    const response = await fetch('/api/changeover-checklist', {
      method: 'POST', cache: 'no-store', credentials: 'omit',
      headers: {'Content-Type': 'application/json'}, body: JSON.stringify({token})
    });
    const checklist = await response.json();
    if (requestId !== changeoverLoad) return;
    if (!response.ok) throw new Error(checklist.error);
    document.getElementById('changeover-property').textContent = checklist.propertyName;
    document.getElementById('changeover-tasks').replaceChildren(...checklist.tasks.map(task => {
      const item = document.createElement('li');
      const label = document.createElement('label');
      const box = document.createElement('input');
      const text = document.createElement('span');
      box.type = 'checkbox';
      text.textContent = task;
      label.append(box, text);
      item.append(label);
      return item;
    }));
    const expiry = new Intl.DateTimeFormat('en-GB', {dateStyle: 'medium', timeStyle: 'short'}).format(new Date(checklist.expiresAt));
    document.getElementById('changeover-expiry').textContent = `Link expires ${expiry} (local time).`;
    changeoverStatus.textContent = '';
    changeoverChecklist.hidden = false;
  } catch (error) {
    if (requestId !== changeoverLoad) return;
    changeoverStatus.textContent = error instanceof TypeError || error instanceof SyntaxError ? 'Could not load the checklist. Check your connection and refresh.' : error.message;
  }
}

openChangeover();
window.addEventListener('hashchange', openChangeover);
window.addEventListener('pageshow', event => { if (event.persisted) openChangeover(); });
