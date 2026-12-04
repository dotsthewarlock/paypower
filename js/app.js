import { empty, normalize, parseText, merge, serialize, MAX_BYTES } from './model.js';
import { readLocal, writeLocal, download } from '../lib/storage.js';
import { node, renderOverview, renderPlanner, renderRecords } from './views.js';

// Keep the established schema and storage namespace across revisions.
const KEY = 'paypower.jsonfirst.v1';
const byId = id => document.getElementById(id);
const file = byId('file');
const commit = byId('commit');
const exportButton = byId('export');
const preview = byId('preview');

let state = empty();
let storedSnapshot = JSON.stringify(state);
let incoming = null;
let previewSnapshot = null;
let selectionGeneration = 0;
let selectedCard = 'all';
let busy = false;
let storageFault = false;
let stale = false;

function notify(message) {
  byId('notice').textContent = message;
}

function syncControls() {
  file.disabled = busy;
  commit.disabled = busy || storageFault || stale || !incoming;
  exportButton.disabled = busy || storageFault;
}

function resetPreview() {
  selectionGeneration++;
  incoming = null;
  previewSnapshot = null;
  file.value = '';
  preview.replaceChildren();
  syncControls();
}

function render() {
  renderOverview(byId('overview'), state);
  renderPlanner(byId('planner'), state, { onPlan: savePlan, onResolve: resolve });
  renderRecords(byId('records'), state, selectedCard, filterRecords);
}

function filterRecords(value) {
  selectedCard = value;
  renderRecords(byId('records'), state, selectedCard, filterRecords);
}

async function persist(next) {
  if (storageFault) throw Error('Storage unavailable; no changes saved');
  if (stale) throw Error('Workspace changed in another tab; reload before editing');

  const write = () => {
    const actual = JSON.stringify(readLocal(KEY) ?? empty());
    if (actual !== storedSnapshot) {
      stale = true;
      throw Error('Workspace changed in another tab; reload before editing');
    }
    // Never replace in-memory state before the durable write succeeds.
    writeLocal(KEY, next);
    state = next;
    storedSnapshot = JSON.stringify(next);
  };
  if (navigator.locks) await navigator.locks.request(KEY, { mode: 'exclusive' }, write);
  else write();
  resetPreview();
  render();
}

async function changeWorkspace(operation, failurePrefix) {
  if (busy) return;
  busy = true;
  syncControls();
  try {
    await operation();
  } catch (error) {
    notify(failurePrefix + error.message);
  } finally {
    busy = false;
    syncControls();
  }
}

function resolve(record, status, postedFingerprint) {
  return changeWorkspace(async () => {
    const resolution = {
      pending_fingerprint: record.fingerprint,
      status,
      posted_fingerprint: postedFingerprint,
      evidence_status: 'user',
      resolved_at: new Date().toISOString()
    };
    const next = await normalize({ ...state, resolutions: [...state.resolutions, resolution] });
    await persist(next);
    notify('Resolution saved.');
  }, 'Resolution not saved: ');
}

function savePlan(cardId, amount, when) {
  return changeWorkspace(async () => {
    const card = state.cards.find(c => c.card_id === cardId);
    if (!card) throw Error('Choose an eligible card');
    const record = {
      card_id: card.card_id,
      card_last4: card.card_last4,
      type: 'payment_plan',
      amount_cents: Math.round(Number(amount) * 100),
      reported_balance_cents: null,
      occurred_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
      timestamp_precision: 'second',
      posted: false,
      evidence_status: 'user',
      scheduled_at: when,
      scheduled_precision: 'second',
      discriminator: 'plan-' + crypto.randomUUID().slice(0, 30)
    };
    const next = await normalize({ ...state, records: [...state.records, record] });
    await persist(next);
    notify('Plan stored locally; no payment sent.');
  }, 'Plan not saved: ');
}

async function inspectImport() {
  const generation = ++selectionGeneration;
  const chosen = file.files[0];
  incoming = null;
  previewSnapshot = null;
  preview.replaceChildren();
  syncControls();
  if (!chosen) return;
  try {
    if (chosen.size > MAX_BYTES) throw Error('File exceeds 5 MiB');
    const parsed = await parseText(await chosen.text());
    // Ignore a completed read if the user selected a newer file or changed the workspace.
    if (generation !== selectionGeneration) return;
    const result = merge(state, parsed);
    preview.append(node('p', result.added + ' new records · ' + result.duplicates
      + ' duplicates · ' + result.conflicts.length + ' conflicts · ' + parsed.cards.length + ' cards'));
    if (result.conflicts.length) {
      preview.append(node('p', result.conflicts.join(' · '), 'warn'));
    } else {
      incoming = parsed;
      previewSnapshot = JSON.stringify(state);
    }
  } catch (error) {
    if (generation !== selectionGeneration) return;
    preview.append(node('p', 'Import rejected: ' + error.message, 'warn'));
  }
  syncControls();
}

file.addEventListener('change', inspectImport);
commit.addEventListener('click', () => {
  if (!incoming || busy) return;
  changeWorkspace(async () => {
    if (previewSnapshot !== JSON.stringify(state)) throw Error('Workspace changed; select file again');
    const result = merge(state, incoming);
    if (result.conflicts.length) throw Error('Conflicts');
    await persist(result.state);
    notify('Imported ' + result.added + ' new records; ' + result.duplicates + ' duplicates skipped.');
  }, 'Import not saved: ');
});

exportButton.addEventListener('click', () => {
  try {
    if (storageFault) throw Error('Stored workspace could not be read; export disabled to avoid data loss');
    download('paypower-workspace.json', serialize(state));
    notify('Download initiated.');
  } catch (error) {
    notify(error.message);
  }
});

const navigation = [...document.querySelectorAll('nav button[data-view]')];
for (const button of navigation) {
  button.addEventListener('click', () => {
    for (const item of navigation) {
      if (item === button) item.setAttribute('aria-current', 'page');
      else item.removeAttribute('aria-current');
      byId(item.dataset.view).hidden = item !== button;
    }
  });
}

window.addEventListener('storage', event => {
  if (event.key !== KEY && event.key !== null) return;
  stale = true;
  resetPreview();
  notify('Workspace changed in another tab. Reload before editing.');
});

try {
  const raw = readLocal(KEY);
  if (raw) {
    state = await normalize(raw);
    storedSnapshot = JSON.stringify(raw);
  }
} catch {
  storageFault = true;
  notify('Stored workspace could not be opened. No changes will be saved.');
}
render();
syncControls();
