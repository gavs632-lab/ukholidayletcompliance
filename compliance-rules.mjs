// Versioned, deliberately bounded guidance. Never infer verified compliance from an answer.
import { validReminderDate } from './renewal-reminders.mjs';

export const RULE_VERSION = '2026-12-05.1';
export const nations = {england:'England',wales:'Wales',scotland:'Scotland',ni:'Northern Ireland'};
export const propertyTypes = {entire:'Whole cottage or house',flat:'Flat or apartment',room:'Room in your home',other:'Other paying-guest accommodation'};
export const reviewTopics = {
  oil: {label:'Oil-fired heating or storage tank', action:'Ask your oil heating technician which service and tank checks apply. Keep the service record and review carbon monoxide precautions.'},
  privateWater: {label:'Private water supply (well, spring or borehole)', action:'Ask your local council about assessment, sampling and records for the supply serving your guests.'},
  television: {label:'Live TV or BBC iPlayer available to guests', action:'Check the cover for your accommodation directly with TV Licensing and keep the details with your records.'},
  cameras: {label:'CCTV or a video doorbell', action:'Review what the cameras capture, how you tell guests and whether any data protection obligations apply with the ICO.'},
  staff: {label:'Staff you employ directly', action:'Confirm employers’ liability cover and review staff safety arrangements, including training and records.'}
};
export const renewalTopics = {
  gas: 'Gas safety check', electrical: 'Electrical inspection (EICR)', fire: 'Fire risk assessment review',
  water: 'Legionella or water safety review', epc: 'Energy Performance Certificate (EPC)', insurance: 'Holiday-let insurance'
};

function makeReview(details) {
  const propertyName = details?.propertyName ?? '';
  if (typeof propertyName !== 'string' || propertyName.length > 120) throw new Error('Use a property name of up to 120 characters.');
  const features = Object.entries(reviewTopics).filter(([key]) => details?.features?.[key] === true)
    .map(([key, topic]) => ({key, ...topic}));
  const renewals = Object.entries(renewalTopics).flatMap(([key, title]) => {
    const dueDate = details?.dates?.[key];
    if (dueDate == null || dueDate === '') return [];
    if (!validReminderDate(dueDate)) throw new Error(`Enter a valid date for ${title.toLowerCase()}.`);
    return [{key, title, dueDate}];
  }).sort((first, second) => first.dueDate.localeCompare(second.dueDate));
  return {propertyName:propertyName.trim(), features, renewals};
}

export function validateProfile(p) {
  return !!p && Object.hasOwn(nations,p.nation) && Object.hasOwn(propertyTypes,p.type) && ['yes','no','unknown'].includes(p.gas) && ['yes','no','unknown'].includes(p.solidFuel);
}
const links = {
  gasGB:'https://www.hse.gov.uk/gas/landlords/',
  gasNI:'https://www.legislation.gov.uk/nisr/2004/63/contents/made',
  fireEngland:'https://www.gov.uk/government/publications/fire-safety-risk-assessment-sleeping-accommodation',
  fireWales:'https://www.gov.uk/workplace-fire-safety-your-responsibilities',
  scotland:'https://www.gov.scot/publications/short-term-lets-licensing-scheme-part-1-guidance-hosts-operators/',
  ni:'https://www.tourismni.com/business-guidance/sector/accommodation/accommodation-getting-started/what-do-you-need-to-consider/',
  electrical:'https://www.hse.gov.uk/electricity/faq.htm',
  electricalNI:'https://www.hseni.gov.uk/articles/electrical-safety',
  co:'https://www.hse.gov.uk/gas/domestic/co.htm',
};
export function requirements(p) {
  if (!validateProfile(p)) throw new Error('Choose a nation, property type and appliance answers.');
  const n=p.nation;
  const items=[{
    id:'fire',title:'Fire risk assessment and precautions',kind:'Safety duty',
    detail:n==='scotland'?'Short-term let licensing includes fire-safety conditions. Review the fire risk assessment, detection and escape arrangements required for your premises.':n==='ni'?'Paying-guest premises need appropriate fire precautions and a fire risk assessment. Confirm the requirements with the Northern Ireland Fire & Rescue Service.':'Paying-guest accommodation needs a suitable fire risk assessment and appropriate precautions. A tick or a generic “fire certificate” does not replace the assessment.',
    action:p.type==='flat'?'Check escape routes and responsibilities for shared areas with the building manager and a competent fire assessor.':'Arrange or review a suitable fire risk assessment and retain the findings and evidence of completed actions.',
    source:n==='scotland'?links.scotland:n==='ni'?'https://www.legislation.gov.uk/nisr/2010/325/contents/made':n==='wales'?links.fireWales:links.fireEngland
  }];
  if(p.gas!=='no') items.push({id:'gas',title:'Gas safety record',kind:p.gas==='unknown'?'Applicability to confirm':'Conditional legal duty',detail:'Where landlord gas-safety duties apply, gas appliances and flues need a Gas Safe registered engineer’s safety check, normally annually, and a retained record. Confirm the scope for your letting arrangement.',action:p.gas==='unknown'?'Establish whether gas appliances or flues serve the accommodation, including LPG, before deciding this is not applicable.':'Check that your landlord gas safety record is current and covers the relevant appliances and flues; arrange a check if needed.',source:n==='ni'?links.gasNI:links.gasGB});
  items.push({id:'electrical',title:n==='scotland'?'Electrical installation report (EICR) and appliance testing':'Electrical safety evidence / EICR applicability',kind:n==='scotland'?'Licence condition':'Duty and scope to confirm',detail:n==='scotland'?'Scottish short-term let licence conditions include an electrical installation condition report and portable appliance testing. Confirm inspection dates and conditions with your licensing authority.':'Electrical installations and supplied equipment must be safe. Specific EICR duties and inspection intervals depend on the nation, letting arrangement and applicable rules; a universal holiday-let certificate interval is not assumed.',action:'Ask a competent electrician and your local authority which inspection reports apply; retain reports and evidence that defects were addressed.',source:n==='scotland'?links.scotland:n==='ni'?links.electricalNI:links.electrical});
  if(p.gas!=='no'||p.solidFuel!=='no') items.push({id:'co',title:'Carbon monoxide precautions',kind:'Safety requirements to confirm',detail:'Fuel-burning appliances can create carbon monoxide risks. Alarm duties and siting requirements depend on the nation and accommodation; an alarm is not a substitute for safe installation and servicing.',action:'Check the alarm requirements for your accommodation and keep testing and servicing evidence. Confirm appliance details if you are unsure.',source:n==='scotland'?links.scotland:n==='ni'?links.ni:links.co});
  if(n==='scotland')items.push({id:'licence',title:'Short-term let licence',kind:'Licensing duty / exemptions to check',detail:'Most short-term let accommodation in Scotland needs a local authority licence. Property type, home sharing and exemptions affect the route; planning permission is a separate question.',action:'Confirm your licence or exemption with the local council and check any additional local conditions and planning requirements.',source:links.scotland});
  if(n==='ni')items.push({id:'tourism',title:'Tourism NI accommodation certification',kind:'Certification duty / category to check',detail:'Tourist accommodation in Northern Ireland must be certified by Tourism NI before operating, subject to the applicable statutory accommodation category and exemptions.',action:'Confirm the appropriate category and current certification directly with Tourism NI. Certification does not replace separate safety duties.',source:links.ni});
  return items;
}
export function makeReport(profile, answers, details) {
  const items=requirements(profile);
  if(!answers||items.some(i=>!['yes','no','unknown'].includes(answers[i.id])))throw new Error('Answer every evidence question.');
  const review=makeReview(details);
  return {version:RULE_VERSION,profile:{nation:profile.nation,type:profile.type,gas:profile.gas,solidFuel:profile.solidFuel},answers:Object.fromEntries(items.map(i=>[i.id,answers[i.id]])),items:items.map(i=>({...i,status:answers[i.id]==='yes'?'Reported held':answers[i.id]==='no'?'Evidence gap':'Needs confirmation'})),review};
}
