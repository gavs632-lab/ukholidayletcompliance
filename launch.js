(() => {
  const params = new URLSearchParams(location.search);
  const installedLaunch = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const fragment = new URLSearchParams(location.hash.slice(1));
  const accountVisit = fragment.has('confirmation_token') || fragment.has('recovery_token') || location.hash === '#checker-account';
  const homepage = document.body.hasAttribute('data-homepage');
  if (homepage && accountVisit) {
    location.replace('/landing.html' + location.search + location.hash);
    return;
  }
  const reportVisit = accountVisit || (!homepage && location.hash === '#checker');
  if (!reportVisit && ((installedLaunch && !params.has('about') && (!homepage || !location.hash)) || params.has('paid'))) {
    location.replace('/app' + location.search + location.hash);
    return;
  }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  const samples = {
    compliance: { kicker:'PROPERTY ASSURANCE', heading:'Every check has a place.', description:'Record the details, then come back when you need them.', records:[['Gas safety','Certificate details and engineer sign-off','Recorded'],['Fire safety','Assessment, alarms and equipment checks','Recorded'],['Electrical safety','Inspection and certificate details','To review']] },
    photos: { kicker:'PHOTOGRAPHIC EVIDENCE', heading:'The evidence stays with the check.', description:'Capture or upload photographs in the relevant property section.', records:[['Boiler installation','Gas safety section · Example photograph caption','Photo'],['Smoke alarm placement','Fire safety section · Example photograph caption','Photo'],['Consumer unit','Electrical section · Example photograph caption','Photo']] },
    operations: { kicker:'DAY-TO-DAY CONTROL', heading:'Give the next job a place.', description:'Record the work, due date and details for each property.', records:[['Arrange annual boiler service','Contractor booking · Record the engineer and date','Open'],['Replace spare linen','Inventory · Record quantities and supplier details','Open'],['Post-stay cleaning','Cleaning record · Notes for the next arrival','Complete']] }
  };
  const buttons = document.querySelectorAll('[data-preview]');
  buttons.forEach(button => button.addEventListener('click', () => {
    const sample = samples[button.dataset.preview];
    buttons.forEach(item => {
      const selected = item === button;
      item.classList.toggle('selected', selected);
      item.setAttribute('aria-pressed', String(selected));
    });
    document.getElementById('preview-kicker').textContent = sample.kicker;
    document.getElementById('preview-heading').textContent = sample.heading;
    document.getElementById('preview-description').textContent = sample.description;
    document.getElementById('preview-records').replaceChildren(...sample.records.map(([title, description, state]) => {
      const row = document.createElement('div');
      row.className = 'preview-row';
      const details = document.createElement('span');
      const heading = document.createElement('strong');
      heading.textContent = title;
      const caption = document.createElement('small');
      caption.textContent = description;
      details.append(heading, caption);
      const status = document.createElement('span');
      status.className = 'record-status' + (['Open', 'To review'].includes(state) ? ' pending' : '');
      status.textContent = state;
      row.append(details, status);
      return row;
    }));
  }));
})();
