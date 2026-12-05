import {validReminderDate} from './renewal-reminders.mjs';

const sections = ['checklist', 'gas', 'electrical', 'unvented', 'fire', 'insurance', 'legionella', 'radon', 'epc', 'utilities'];
const backupFormat = 'aegislet-property-backup';
export const workspaceMaxBytes = 1_000_000;
export const renewalDraftKey = 'aegislet-renewal-draft';
export const isWorkspaceObject = value => !!value && typeof value === 'object' && !Array.isArray(value);
export const validPropertyId = value => typeof value === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(value);
const isText = (value, limit) => typeof value === 'string' && value.length <= limit && !value.includes('\0');

export function validProperties(value) {
  if (!Array.isArray(value) || value.length > 500) return false;
  const ids = new Set();
  return value.every(property => {
    if (!isWorkspaceObject(property) || !validPropertyId(property.id) || ids.has(property.id)) return false;
    if (!isText(property.name, 2000) || !isText(property.address, 4000) || !isText(property.region, 80)) return false;
    ids.add(property.id);
    return Object.keys(property).every(key => ['id', 'name', 'address', 'region', ...sections].includes(key)) && sections.every(section => {
      const fields = property[section];
      if (fields === undefined && ['epc', 'utilities'].includes(section)) return true;
      return isWorkspaceObject(fields) && Object.entries(fields).every(([key, item]) => /^[a-zA-Z0-9]{1,80}$/.test(key) && (typeof item === 'boolean' || isText(item, 16_000)));
    });
  });
}

export function propertyBackup(properties) {
  return JSON.stringify({format: backupFormat, version: 1, properties});
}

export function readPropertyBackup(text) {
  if (new TextEncoder().encode(text).length > workspaceMaxBytes) throw new Error('This backup exceeds the workspace size limit.');
  let backup;
  try { backup = JSON.parse(text); } catch { }
  if (backup?.format !== backupFormat || backup.version !== 1 || !validProperties(backup.properties)) {
    throw new Error('Choose a valid AegisLet property backup.');
  }
  return backup.properties;
}

export function mergePropertyBackup(current, incoming) {
  const existing = new Set(current.map(property => property.id));
  const additions = incoming.filter(property => !existing.has(property.id));
  const properties = [...current, ...additions];
  if (!validProperties(properties) || new TextEncoder().encode(JSON.stringify({properties})).length > workspaceMaxBytes - 150) {
    throw new Error('The restored properties would exceed the workspace size limit.');
  }
  return {properties, added: additions.length, skipped: incoming.length - additions.length};
}

export function validSchedule(items) {
  return Array.isArray(items) && items.length > 0 && items.length <= 20 && items.every(item =>
    isWorkspaceObject(item) && isText(item.title, 180) && !!item.title.trim() && validReminderDate(item.dueDate));
}

export function stageRenewals(property, items) {
  if (!validSchedule(items)) return false;
  sessionStorage.setItem(renewalDraftKey, JSON.stringify({property: property.slice(0, 200), items}));
  return true;
}
