// State
let allEvents = [];
let filteredEvents = [];
let pendingEvents = [];
let autoRefreshInterval = null;
let sortAsc = false; // false = newest first

// DOM refs
const eventsList = document.getElementById('events-list');
const stateContent = document.getElementById('state-content');
const artifactsList = document.getElementById('artifacts-list');
const artifactViewer = document.getElementById('artifact-viewer');
const artifactTitle = document.getElementById('artifact-title');
const artifactBody = document.getElementById('artifact-body');
const searchInput = document.getElementById('search-input');
const domainFilter = document.getElementById('domain-filter');
const statusFilter = document.getElementById('status-filter');
const sortBtn = document.getElementById('sort-btn');
const tagFilter = document.getElementById('tag-filter');
const clearBtn = document.getElementById('clear-filters');
const eventsBadge = document.getElementById('events-badge');
const artifactsBadge = document.getElementById('artifacts-badge');
const pendingBanner = document.getElementById('pending-banner');
const pendingCount = document.getElementById('pending-count-banner');

document.addEventListener('DOMContentLoaded', () => {
 setupTabs();
 setupRefresh();
 setupFilters();
 loadAllData();
});

function setupTabs() {
 document.querySelectorAll('.tab').forEach(tab => {
 tab.addEventListener('click', () => {
 const name = tab.dataset.tab;
 document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
 tab.classList.add('active');
 document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
 document.getElementById(`${name}-tab`).classList.add('active');
 if (name === 'state') loadState();
 if (name === 'artifacts') loadArtifacts();
 });
 });
}

function setupRefresh() {
 document.getElementById('refresh-btn').addEventListener('click', loadAllData);
 document.getElementById('auto-refresh').addEventListener('change', e => {
 clearInterval(autoRefreshInterval);
 if (e.target.checked) autoRefreshInterval = setInterval(loadAllData, 30000);
 });
}

function setupFilters() {
 searchInput.addEventListener('input', applyFilters);
 domainFilter.addEventListener('change', applyFilters);
 tagFilter.addEventListener('change', applyFilters);
 statusFilter.addEventListener('change', applyFilters);
 sortBtn.addEventListener('click', () => {
 sortAsc = !sortAsc;
 sortBtn.textContent = sortAsc ? '↑ Oldest' : '↓ Newest';
 applyFilters();
 });
 clearBtn.addEventListener('click', () => {
 searchInput.value = '';
 domainFilter.value = '';
 tagFilter.value = '';
 statusFilter.value = '';
 applyFilters();
 });
 document.getElementById('close-viewer').addEventListener('click', () => {
 artifactViewer.classList.remove('active');
 document.querySelectorAll('.artifact-card').forEach(c => c.classList.remove('selected'));
 });
}

async function loadAllData() {
 await Promise.all([loadEvents(), loadPendingEvents()]);
 const active = document.querySelector('.tab.active').dataset.tab;
 if (active === 'state') await loadState();
 if (active === 'artifacts') await loadArtifacts();
}

async function loadEvents() {
 try {
 const res = await fetch('/api/events');
 allEvents = await res.json();
 
 // Populate domain filter (preserve selection)
 const prev = domainFilter.value;
 const domains = [...new Set(allEvents.map(e => e.domain))].sort();
 domainFilter.innerHTML = '<option value="">All Domains</option>';
 domains.forEach(d => {
 const o = document.createElement('option');
 o.value = d; o.textContent = d;
 domainFilter.appendChild(o);
 });
 domainFilter.value = prev;
 
 // Populate tag filter
 const prevTag = tagFilter.value;
 const tags = [...new Set(allEvents.flatMap(e => (e.tags || '').split(',').map(t => t.trim()).filter(Boolean)))].sort();
 tagFilter.innerHTML = '<option value="">All Tags</option>';
 tags.forEach(t => {
 const o = document.createElement('option');
 o.value = t; o.textContent = t;
 tagFilter.appendChild(o);
 });
 tagFilter.value = prevTag;
 
 applyFilters();
 } catch (err) {
 eventsList.innerHTML = '<div class="empty-state"><div class="empty-state-icon">️</div>Failed to load events</div>';
 }
}

async function loadPendingEvents() {
 try {
 const res = await fetch('/api/events/pending');
 pendingEvents = await res.json();
 
 if (pendingEvents.length > 0) {
 pendingBanner.classList.add('active');
 pendingCount.textContent = pendingEvents.length;
 } else {
 pendingBanner.classList.remove('active');
 }
 } catch (err) {
 console.error('Failed to load pending events:', err);
 }
}

function applyFilters() {
 const search = searchInput.value.toLowerCase();
 const domain = domainFilter.value;
 const tag = tagFilter.value;
 const status = statusFilter.value;

 filteredEvents = allEvents.filter(event => {
 if (search) {
 const hay = (event.event_id + ' ' + event.domain + ' ' + event.action + ' ' + event.tags + ' ' + JSON.stringify(event.data)).toLowerCase();
 if (!hay.includes(search)) return false;
 }
 if (domain && event.domain !== domain) return false;
 if (tag) {
 const eventTags = (event.tags || '').split(',').map(t => t.trim());
 if (!eventTags.includes(tag)) return false;
 }
 if (status && event.status !== status) return false;
 return true;
 });

 // Sort
 filteredEvents.sort((a, b) => {
 const diff = new Date(b.timestamp) - new Date(a.timestamp);
 return sortAsc ? -diff : diff;
 });

 renderEvents();
 updateStats();
}

// Highlight fields to exclude from the data grid (shown separately)
const META_KEYS = new Set(['note']);

function renderEvents() {
 eventsBadge.textContent = filteredEvents.length;

 if (!filteredEvents.length) {
 eventsList.innerHTML = '<div class="empty-state"><div class="empty-state-icon"></div>No events match filters</div>';
 return;
 }

 // Group events by event_id to show lifecycle
 const eventGroups = new Map();
 filteredEvents.forEach(event => {
 if (!eventGroups.has(event.event_id)) {
 eventGroups.set(event.event_id, []);
 }
 eventGroups.get(event.event_id).push(event);
 });

 eventsList.innerHTML = Array.from(eventGroups.entries()).map(([eventId, events], idx) => {
 // Sort events within group by timestamp (not created_at, which can be identical for backfilled events)
 events.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
 
 // Use the latest event for display
 const latestEvent = events[events.length - 1];
 const status = latestEvent.status || '';
 const note = latestEvent.data?.note || '';
 const tags = (latestEvent.tags || '').split(',').map(t => t.trim()).filter(Boolean);
 
 // Extract extra fields from data (excluding meta keys)
 const extraFields = Object.entries(latestEvent.data || {}).filter(([k]) => !META_KEYS.has(k));
 const hasExtra = extraFields.length > 0;

 // Show lifecycle if multiple entries
 const hasLifecycle = events.length > 1;
 const lifecycle = hasLifecycle ? events.map(e => `<span class="lifecycle-step status-${e.status}">${e.status}</span>`).join(' → ') : '';

 return `
 <div class="event-card status-${status}" onclick="toggleFields(${idx})">
 <div class="event-header">
 <div>
 <span class="event-action">${esc(latestEvent.domain)}.${esc(latestEvent.action)}</span>
 ${status ? `<span class="event-status ${status}">${status}</span>` : ''}
 <span class="event-id">${esc(eventId)}</span>
 ${tags.length ? tags.map(t => `<span class="event-tag">${esc(t)}</span>`).join('') : ''}
 </div>
 <span class="event-timestamp">${fmtTime(latestEvent.timestamp)}</span>
 </div>
 ${hasLifecycle ? `<div class="event-lifecycle">${lifecycle}</div>` : ''}
 ${note ? `<div class="event-note">${esc(note)}</div>` : ''}
 ${hasExtra ? `
 <div class="event-fields collapsed" id="fields-${idx}">
 ${extraFields.map(([k, v]) => `<div class="event-field"><span class="event-field-key">${esc(k)}:</span> ${esc(JSON.stringify(v))}</div>`).join('')}
 </div>
 <div class="event-expand" id="expand-${idx}">▸ ${extraFields.length} more fields</div>
 ` : ''}
 </div>`;
 }).join('');
}

// Toggle extra fields
window.toggleFields = function(idx) {
 const fields = document.getElementById(`fields-${idx}`);
 const expand = document.getElementById(`expand-${idx}`);
 if (!fields) return;
 const open = !fields.classList.contains('collapsed');
 fields.classList.toggle('collapsed', open);
 if (expand) expand.textContent = open ? `▸ show fields` : `▾ hide fields`;
};

function updateStats() {
 // Get latest status for each unique event_id
 const latestStatuses = new Map();
 allEvents.forEach(event => {
 const existing = latestStatuses.get(event.event_id);
 if (!existing || new Date(event.created_at) > new Date(existing.created_at)) {
 latestStatuses.set(event.event_id, event);
 }
 });

 const latestEvents = Array.from(latestStatuses.values());
 
 document.getElementById('total-events').textContent = latestEvents.length;
 document.getElementById('done-count').textContent = latestEvents.filter(e => e.status === 'done').length;
 document.getElementById('requested-count').textContent = latestEvents.filter(e => e.status === 'requested').length;
 document.getElementById('in-progress-count').textContent = latestEvents.filter(e => e.status === 'in-progress').length;
 document.getElementById('blocked-count').textContent = latestEvents.filter(e => e.status === 'blocked').length;
}

async function loadState() {
 try {
 const res = await fetch('/api/state');
 const data = await res.json();
 stateContent.innerHTML = data.html;
 } catch (err) {
 stateContent.innerHTML = '<div class="empty-state"><div class="empty-state-icon">️</div>Failed to load state</div>';
 }
}

async function loadArtifacts() {
 try {
 const res = await fetch('/api/artifacts');
 const artifacts = await res.json();
 artifactsBadge.textContent = artifacts.length;

 if (!artifacts.length) {
 artifactsList.innerHTML = '<div class="empty-state"><div class="empty-state-icon"></div>No artifacts</div>';
 return;
 }

 const icons = { '.md': '', '.csv': '', '.json': '', '.txt': '', '.sh': '️', '.db': '️' };
 artifactsList.innerHTML = artifacts.map(a => {
 const ext = '.' + a.name.split('.').pop();
 const icon = icons[ext] || '';
 return `
 <div class="artifact-card" onclick="loadArtifact('${esc(a.name)}', this)">
 <div class="artifact-name">${icon} ${esc(a.name)}</div>
 <div class="artifact-meta">${fmtSize(a.size)} · ${fmtTime(a.modified)}</div>
 </div>`;
 }).join('');
 } catch (err) {
 artifactsList.innerHTML = '<div class="empty-state"><div class="empty-state-icon">️</div>Failed to load artifacts</div>';
 }
}

window.loadArtifact = async function(filename, cardEl) {
 try {
 // Skip binary files like .db
 if (filename.endsWith('.db')) {
 artifactBody.innerHTML = '<div class="empty-state"> Binary file - cannot display</div>';
 artifactViewer.classList.add('active');
 artifactTitle.textContent = filename;
 if (cardEl) {
 document.querySelectorAll('.artifact-card').forEach(c => c.classList.remove('selected'));
 cardEl.classList.add('selected');
 }
 return;
 }

 document.querySelectorAll('.artifact-card').forEach(c => c.classList.remove('selected'));
 if (cardEl) cardEl.classList.add('selected');

 const res = await fetch(`/api/artifacts/${encodeURIComponent(filename)}`);
 const data = await res.json();
 artifactViewer.classList.add('active');
 artifactTitle.textContent = filename;

 if (data.html) {
 artifactBody.innerHTML = `<div class="markdown-content">${data.html}</div>`;
 } else {
 artifactBody.innerHTML = `<pre>${esc(data.raw)}</pre>`;
 }
 artifactViewer.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
 } catch (err) {
 artifactBody.innerHTML = '<div class="empty-state">Failed to load artifact</div>';
 }
};

// Utilities
function fmtTime(ts) {
 const d = new Date(ts);
 if (isNaN(d)) return ts;
 const now = new Date();
 const isToday = d.toDateString() === now.toDateString();
 if (isToday) return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
 return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ' ' +
 d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
}

function fmtSize(bytes) {
 if (bytes < 1024) return bytes + ' B';
 if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
 return (bytes / 1048576).toFixed(1) + ' MB';
}

function esc(text) {
 if (!text) return '';
 const d = document.createElement('div');
 d.textContent = String(text);
 return d.innerHTML;
}
