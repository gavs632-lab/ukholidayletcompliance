import { nations, propertyTypes, requirements, makeReport, validateProfile, reviewTopics, renewalTopics } from './compliance-rules.mjs';
import { daysUntil, downloadCalendar } from './renewal-reminders.mjs';
import { calculateRenewalDate } from './renewal-calculator.mjs';

const $=id=>document.getElementById(id);
const draftKey='staycomply-checker-draft-v1';
let profile=null, report=null, authenticated=false, recoveryToken=null;
const text=(tag,content,className)=>{const node=document.createElement(tag);node.textContent=content;if(className)node.className=className;return node;};
function focusSection(id,title){$(id).hidden=false;$(id).scrollIntoView({block:'start'});$(title).focus({preventScroll:true});}
function keepDraft(){try{localStorage.setItem(draftKey,JSON.stringify({profile,answers:report?.answers,details:reportDetails(report?.review),savedAt:Date.now()}));}catch{}}
function clearDraft(){try{localStorage.removeItem(draftKey);}catch{}}
const evidenceForm=$('checker-evidence');
const dateFormat=new Intl.DateTimeFormat('en-GB',{dateStyle:'long',timeZone:'UTC'});
function reportDetails(review){
  if(!review)return undefined;
  return {propertyName:review.propertyName,features:Object.fromEntries(review.features.map(({key})=>[key,true])),dates:Object.fromEntries(review.renewals.map(({key,dueDate})=>[key,dueDate]))};
}
function auditField(name,label,type){
  const wrap=text('label','');const input=document.createElement('input');input.name=name;input.type=type;
  if(type==='checkbox')wrap.append(input,document.createTextNode(label));
  else wrap.append(document.createTextNode(label),input);
  return wrap;
}
$('audit-features').append(...Object.entries(reviewTopics).map(([key,{label}])=>auditField(`feature-${key}`,label,'checkbox')));
$('audit-dates').append(...Object.entries(renewalTopics).map(([key,label])=>auditField(`date-${key}`,label,'date')));
const calculatorItem=$('audit-calculator-item');
const calculatorStart=$('audit-calculator-start');
const calculatorMonths=$('audit-calculator-months');
const calculatorStatus=$('audit-calculator-status');
calculatorItem.append(...Object.entries(renewalTopics).map(([key,label])=>{
  const option=text('option',label);option.value=key;return option;
}));
$('audit-date-calculator').addEventListener('input',()=>{calculatorStatus.textContent='';});
$('audit-calculator-apply').addEventListener('click',()=>{
  const months=calculatorMonths.value.trim();
  const dueDate=/^\d+$/.test(months)?calculateRenewalDate(calculatorStart.value,Number(months)):null;
  if(!dueDate){
    calculatorStatus.textContent='Enter a valid last check or issue date and an interval from 1 to 1,200 whole months.';
    (!calculatorStart.value?calculatorStart:calculatorMonths).focus();
    return;
  }
  const key=calculatorItem.value;
  evidenceForm.elements.namedItem(`date-${key}`).value=dueDate;
  calculatorStatus.textContent=`${renewalTopics[key]} date set to ${dateFormat.format(new Date(dueDate))}. You can edit it above.`;
});
function restoreDetails(review){
  const details=reportDetails(review);
  evidenceForm.elements.namedItem('propertyName').value=details?.propertyName||'';
  for(const key of Object.keys(reviewTopics))evidenceForm.elements.namedItem(`feature-${key}`).checked=details?.features[key]===true;
  for(const key of Object.keys(renewalTopics))evidenceForm.elements.namedItem(`date-${key}`).value=details?.dates[key]||'';
  $('audit-date-calculator').open=false;
  calculatorItem.selectedIndex=0;calculatorStart.value='';calculatorMonths.value='';calculatorStatus.textContent='';
  $('audit-extras').open=Boolean(review?.propertyName||review?.features.length||review?.renewals.length);
}
async function api(path,body,method=body?'POST':'GET'){
  const response=await fetch(path,{method,credentials:'same-origin',cache:'no-store',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
  if(response.status===204)return null;
  let result;try{result=await response.json();}catch{throw new Error('The service is unavailable. Please try again.');}
  if(!response.ok)throw new Error(response.status===429?'Too many requests. Please wait a minute and try again.':result.error||'Please try again.');
  return result;
}
function evidenceFields(answers={}){
  const checks=requirements(profile);
  const locationLabel=`${nations[profile.nation]} · ${propertyTypes[profile.type]}`;
  const priorities=[...checks.map(item=>item.title),'Water safety and Legionella risk review','Local planning and registration requirements to confirm'];
  if(profile.solidFuel!=='no')priorities.push('Chimney sweeping and stove servicing, where applicable');
  $('priority-meta').textContent=`${locationLabel} · Generated ${new Date().toLocaleDateString('en-GB')}`;
  $('priority-items').replaceChildren(...priorities.map(item=>text('li',item)));
  $('evidence-fields').replaceChildren(...checks.map(item=>{
    const field=document.createElement('fieldset');field.className='evidence-question';
    field.append(text('legend',item.title),text('p',item.detail));
    const choices=document.createElement('div');choices.className='evidence-options';
    for(const [value,label] of [['yes','Yes, current evidence held'],['no','No, not held'],['unknown',"I'm not sure"]]){
      const wrap=document.createElement('label');const input=document.createElement('input');input.type='radio';input.name=item.id;input.value=value;input.required=true;input.checked=answers[item.id]===value;wrap.append(input,document.createTextNode(label));choices.append(wrap);
    }
    field.append(choices);return field;
  }));
  $('evidence-title').textContent=locationLabel;
  $('evidence-status').textContent='';
}
function drawReview(review){
  const {features=[],renewals=[],propertyName}=review||{};
  $('report-features').hidden=!features.length;
  $('report-feature-list').replaceChildren(...features.map(({label,action})=>{
    const row=text('li','');row.append(text('strong',label+': '),document.createTextNode(action));return row;
  }));
  $('report-renewals').hidden=!renewals.length;
  const calendarLead=$('audit-calendar-lead');
  calendarLead.value='30';
  $('report-renewal-list').replaceChildren(...renewals.map(({title,dueDate})=>{
    const row=text('li','');const date=text('time',dateFormat.format(new Date(dueDate)));date.dateTime=dueDate;
    const description=text('span',`${title} · `);description.append(date);
    const remaining=daysUntil(dueDate);
    if(remaining<=0)description.append(text('span',remaining<0?'Past due date':'Due today','report-status audit-renewal-status'));
    const button=text('button','Download .ics','print-button');button.type='button';button.setAttribute('aria-label',`Download calendar reminder for ${title}`);
    const id=crypto.randomUUID();
    button.addEventListener('click',()=>downloadCalendar({id,property:propertyName||'Holiday let',title,dueDate,leadDays:Number(calendarLead.value)}));
    row.append(description,button);return row;
  }));
}
function drawReport(value,createdAt){
  report=value;profile=value.profile;
  for(const [key,answer] of Object.entries(profile))$('checker-profile').elements.namedItem(key).value=answer;
  restoreDetails(value.review);
  const gaps=value.items.filter(i=>i.status==='Evidence gap').length;
  const uncertain=value.items.filter(i=>i.status==='Needs confirmation').length;
  $('report-summary').textContent=gaps||uncertain?`${gaps} evidence gap${gaps===1?'':'s'} and ${uncertain} item${uncertain===1?'':'s'} needing confirmation. Start with the actions below.`:'You report holding evidence for the checks shown. This does not confirm legal compliance; review the scope and other duties below.';
  $('report-meta').textContent=`${value.review?.propertyName?value.review.propertyName+' · ':''}${nations[profile.nation]} · ${propertyTypes[profile.type]} · Guidance version ${value.version}${createdAt?' · Saved '+new Date(createdAt).toLocaleDateString('en-GB'):''}`;
  $('report-items').replaceChildren(...value.items.map(item=>{
    const row=document.createElement('article');row.className='report-item';
    row.append(text('span',item.status,'report-status'+(item.status==='Reported held'?' held':'')),text('h4',item.title),text('small',item.kind),text('p',item.detail),text('p','Next step: '+item.action));
    const link=text('a','Read official guidance ↗');link.href=item.source;link.target='_blank';link.rel='noopener noreferrer';link.className='text-link';row.append(link);return row;
  }));
  drawReview(value.review);
  $('checker-evidence').hidden=true;$('checker-results').hidden=false;$('save-status').textContent='';updateAuthUI();
}
function updateAuthUI(){
  $('auth-controls').hidden=authenticated||!!recoveryToken;
  $('account-signed-in').hidden=!authenticated||!!recoveryToken;
  $('checker-reset').hidden=!recoveryToken;
  $('account-save').disabled=!report;
  $('save-report').textContent=authenticated?'Save my report to my account':'Create an account to save my report';
}
$('checker-profile').addEventListener('submit',event=>{
  event.preventDefault();profile=Object.fromEntries(new FormData(event.currentTarget));report=null;
  evidenceFields();$('checker-results').hidden=true;keepDraft();updateAuthUI();focusSection('checker-evidence','priority-title');
});
document.querySelectorAll('[data-print-checklist]').forEach(button=>button.addEventListener('click',()=>{
  const panel=button.closest('.checker-panel');
  document.body.classList.add('printing-checklist');
  panel.classList.add('print-active');
  window.addEventListener('afterprint',()=>{
    document.body.classList.remove('printing-checklist');
    panel.classList.remove('print-active');
  },{once:true});
  window.print();
}));
evidenceForm.addEventListener('submit',event=>{
  event.preventDefault();
  const data=new FormData(evidenceForm);
  const details={propertyName:data.get('propertyName'),features:Object.fromEntries(Object.keys(reviewTopics).map(key=>[key,data.has(`feature-${key}`)])),dates:Object.fromEntries(Object.keys(renewalTopics).map(key=>[key,data.get(`date-${key}`)]))};
  try{drawReport(makeReport(profile,Object.fromEntries(data),details));keepDraft();focusSection('checker-results','report-title');}catch(error){$('evidence-status').textContent=error.message;}
});
function editProfile(){
  $('checker-profile').hidden=false;$('checker-evidence').hidden=true;$('checker-results').hidden=true;
  for(const [key,value] of Object.entries(profile||{}))$('checker-profile').elements.namedItem(key).value=value;
  $('checker-profile').scrollIntoView({block:'start'});$('checker-profile').elements.namedItem('nation').focus();
}
$('checker-back').addEventListener('click',editProfile);
$('checker-restart').addEventListener('click',()=>{evidenceFields(report.answers);restoreDetails(report.review);$('checker-results').hidden=true;focusSection('checker-evidence','evidence-title');});
async function loadReports(){
  $('saved-status').textContent='Loading your saved reports…';$('saved-reports').replaceChildren();
  try{
    const session=await api('/api/checker-auth');
    if(!session.authenticated){authenticated=false;updateAuthUI();throw new Error('Your session has ended. Sign in again to open your reports.');}
    const rows=await api('/api/compliance-reports');
    $('saved-status').textContent=rows.length?'Showing your latest '+rows.length+' report'+(rows.length===1?'':'s')+'. Saved reports are dated snapshots; guidance may change.':'No saved reports yet. Run the free checker, then save your results here.';
    $('saved-reports').replaceChildren(...rows.map(row=>{
      const entry=document.createElement('div');entry.className='saved-report';
      entry.append(text('span',`${row.report.review?.propertyName?row.report.review.propertyName+' · ':''}${nations[row.report.profile.nation]} · ${propertyTypes[row.report.profile.type]} · ${new Date(row.createdAt).toLocaleDateString('en-GB')}`));
      const open=text('button','Open report','text-link');open.type='button';open.addEventListener('click',()=>{drawReport(row.report,row.createdAt);focusSection('checker-results','report-title');});
      const remove=text('button','Delete report','text-link');remove.type='button';remove.addEventListener('click',async()=>{
        remove.disabled=true;try{await api('/api/compliance-reports?id='+encodeURIComponent(row.id),null,'DELETE');await loadReports();}catch(error){$('saved-status').textContent=error.message;remove.disabled=false;}
      });entry.append(open,remove);return entry;
    }));
  }catch(error){$('saved-status').textContent=error.message;}
}
function openAccount(){focusSection('checker-account','account-title');if(authenticated)loadReports();}
document.querySelectorAll('[data-open-account]').forEach(link=>link.addEventListener('click',event=>{event.preventDefault();openAccount();}));
async function saveReport(){
  if(!report)return;
  if(!authenticated){keepDraft();openAccount();return;}
  const snapshot=report;
  $('save-report').disabled=true;$('account-save').disabled=true;$('save-status').textContent='Saving your report…';
  try{await api('/api/checker-auth');await api('/api/compliance-reports',{profile:snapshot.profile,answers:snapshot.answers,details:reportDetails(snapshot.review)});clearDraft();$('save-status').textContent='Report saved to your account.';$('auth-status').textContent='Report saved. You can open it from My reports on another device.';if(!$('checker-account').hidden)await loadReports();}
  catch(error){$('save-status').textContent=error.message;$('auth-status').textContent=error.message;}
  finally{$('save-report').disabled=false;$('account-save').disabled=!report;}
}
$('save-report').addEventListener('click',saveReport);$('account-save').addEventListener('click',saveReport);
$('refresh-reports').addEventListener('click',loadReports);
$('checker-auth-form').addEventListener('submit',async event=>{
  event.preventDefault();const action=event.submitter?.value||'signup';const data=Object.fromEntries(new FormData(event.currentTarget));
  const buttons=event.currentTarget.querySelectorAll('button');buttons.forEach(b=>b.disabled=true);$('auth-status').textContent=action==='signup'?'Creating your account…':'Signing in…';
  try{keepDraft();const result=await api('/api/checker-auth',{action,...data});authenticated=!!result.authenticated;$('checker-auth-form').reset();updateAuthUI();$('auth-status').textContent=result.message;if(authenticated)await loadReports();}
  catch(error){$('auth-status').textContent=error.message;}
  finally{buttons.forEach(b=>b.disabled=false);}
});
$('forgot-password').addEventListener('click',async event=>{
  const email=$('checker-auth-form').elements.namedItem('email');if(!email.reportValidity())return;
  event.currentTarget.disabled=true;
  try{const result=await api('/api/checker-auth',{action:'recovery',email:email.value});$('auth-status').textContent=result.message;}catch(error){$('auth-status').textContent=error.message;}finally{$('forgot-password').disabled=false;}
});
$('checker-reset').addEventListener('submit',async event=>{
  event.preventDefault();const button=event.currentTarget.querySelector('button');button.disabled=true;
  try{const result=await api('/api/checker-auth',{action:'reset',token:recoveryToken,password:new FormData(event.currentTarget).get('password')});recoveryToken=null;authenticated=true;$('checker-reset').reset();updateAuthUI();$('auth-status').textContent=result.message;await loadReports();}
  catch(error){$('auth-status').textContent=error.message;}finally{button.disabled=false;}
});
$('account-logout').addEventListener('click',async()=>{
  try{await api('/api/checker-auth',{action:'logout'});authenticated=false;clearDraft();report=null;profile=null;restoreDetails();$('report-meta').textContent='';drawReview();$('checker-results').hidden=true;$('checker-evidence').hidden=true;$('checker-profile').hidden=false;$('checker-profile').reset();$('saved-reports').replaceChildren();$('saved-status').textContent='';updateAuthUI();$('auth-status').textContent='Signed out.';}
  catch(error){$('auth-status').textContent=error.message;}
});
async function init(){
  try{const draft=JSON.parse(localStorage.getItem(draftKey)||'null');if(draft&&Date.now()-draft.savedAt<7*86400000&&validateProfile(draft.profile)){profile=draft.profile;if(draft.answers)drawReport(makeReport(profile,draft.answers,draft.details));else for(const [key,value] of Object.entries(profile))$('checker-profile').elements.namedItem(key).value=value;}else clearDraft();}catch{clearDraft();}
  const hash=new URLSearchParams(location.hash.slice(1));
  const confirmation=hash.get('confirmation_token');recoveryToken=hash.get('recovery_token');
  if(confirmation||recoveryToken){history.replaceState(null,'',location.pathname+location.search+'#checker-account');openAccount();}
  try{
    if(confirmation){const result=await api('/api/checker-auth',{action:'confirm',token:confirmation});authenticated=!!result.authenticated;$('auth-status').textContent=result.message;}
    else{const session=await api('/api/checker-auth');authenticated=session.authenticated;}
    updateAuthUI();if(authenticated&&!recoveryToken&&!$('checker-account').hidden)await loadReports();
  }catch(error){updateAuthUI();if(confirmation||recoveryToken||location.hash==='#checker-account'){$('auth-status').textContent=error.message;openAccount();}}
  if(location.hash==='#checker-account')openAccount();
}
init();
