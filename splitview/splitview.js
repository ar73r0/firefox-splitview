'use strict';

const params = new URLSearchParams(location.search);
const groupId = params.get('group');
if (!groupId) {
  document.body.textContent = 'Error: No group specified.';
  throw new Error('No group ID in URL');
}

let groupData = null;
let searchEngine = 'https://duckduckgo.com/?q=%s';
let currentLayout = 'grid';

// Maps for tracking iframe frameIds <-> pane IDs
const paneFrameIds = new Map(); // paneId -> frameId
const frameIdToPane = new Map(); // frameId -> paneId

// ──────────────────────────────────────────────
// Port connection to background script
// Receives push messages: frame-navigated, add-pane
// ──────────────────────────────────────────────
const port = browser.runtime.connect({ name: 'splitview' });

port.onMessage.addListener((msg) => {
  if (msg.type === 'frame-navigated') {
    let paneId = frameIdToPane.get(msg.frameId);
    if (paneId) {
      updatePaneUrl(paneId, msg.url);
      debouncedSave();
    } else {
      // Frame not yet mapped — try matching to an unmapped pane
      tryMatchFrame(msg.frameId, msg.url);
    }
  }

  if (msg.type === 'add-pane') {
    addPane(msg.url);
  }
});

// ──────────────────────────────────────────────
// Initialization
// ──────────────────────────────────────────────
async function init() {
  // Register this tab with the background script
  const tab = await browser.tabs.getCurrent();
  port.postMessage({ type: 'register', tabId: tab.id, groupId });

  // Load data
  const data = await browser.storage.local.get(['groups', 'settings']);
  const groups = data.groups || {};
  const settings = data.settings || {};
  searchEngine = settings.searchEngine || searchEngine;

  groupData = groups[groupId];
  if (!groupData) {
    groupData = { name: 'Untitled Group', panes: [], layout: 'grid' };
    groups[groupId] = groupData;
    await browser.storage.local.set({ groups });
  }

  document.getElementById('group-name').textContent = groupData.name;
  document.title = `SplitView — ${groupData.name}`;
  currentLayout = groupData.layout || 'grid';
  applyLayout(currentLayout);

  // Restore panes from saved state
  for (const pane of groupData.panes) {
    createPaneElement(pane.id, pane.url);
  }

  // Focus the add bar if no panes exist yet
  if (groupData.panes.length === 0) {
    document.getElementById('add-url').focus();
  }

  setupToolbar();

  // Periodically sync iframe URLs from the browser's frame tree
  setInterval(syncFrameUrls, 5000);
}

function setupToolbar() {
  document.getElementById('add-btn').addEventListener('click', addPaneFromInput);
  document.getElementById('add-url').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') addPaneFromInput();
  });

  document.getElementById('layout-grid').addEventListener('click', () => applyLayout('grid'));
  document.getElementById('layout-cols').addEventListener('click', () => applyLayout('cols'));
  document.getElementById('layout-rows').addEventListener('click', () => applyLayout('rows'));
}

// ──────────────────────────────────────────────
// URL resolution: URLs stay as-is, text → search
// ──────────────────────────────────────────────
function resolveInput(input) {
  input = input.trim();
  if (!input) return null;
  if (/^https?:\/\//i.test(input)) return input;
  if (/^[^\s]+\.[a-z]{2,}/i.test(input) && !input.includes(' ')) return 'https://' + input;
  return searchEngine.replace('%s', encodeURIComponent(input));
}

// ──────────────────────────────────────────────
// Pane management
//
// KEY: createPaneElement ONLY appends a new iframe.
//      Existing iframes in the DOM are never touched.
// ──────────────────────────────────────────────
function addPaneFromInput() {
  const input = document.getElementById('add-url');
  const url = resolveInput(input.value);
  if (!url) return;
  addPane(url);
  input.value = '';
  input.focus();
}

function addPane(url) {
  const paneId = uid();
  groupData.panes.push({ id: paneId, url });
  createPaneElement(paneId, url);
  debouncedSave();
}

function createPaneElement(paneId, url) {
  const container = document.getElementById('panes-container');

  const paneEl = document.createElement('div');
  paneEl.className = 'pane';
  paneEl.dataset.paneId = paneId;

  // ── Header with URL bar & controls ──
  const header = document.createElement('div');
  header.className = 'pane-header';

  const urlInput = document.createElement('input');
  urlInput.type = 'text';
  urlInput.className = 'pane-url';
  urlInput.value = url;
  urlInput.spellcheck = false;
  urlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const resolved = resolveInput(urlInput.value);
      if (resolved) navigatePane(paneId, resolved);
    }
  });
  urlInput.addEventListener('focus', () => urlInput.select());

  const refreshBtn = document.createElement('button');
  refreshBtn.className = 'pane-btn';
  refreshBtn.textContent = '↻';
  refreshBtn.title = 'Refresh';
  refreshBtn.addEventListener('click', () => {
    const iframe = paneEl.querySelector('.pane-iframe');
    if (iframe) {
      // eslint-disable-next-line no-self-assign
      iframe.src = iframe.src;
    }
  });

  const closeBtn = document.createElement('button');
  closeBtn.className = 'pane-btn pane-close';
  closeBtn.textContent = '✕';
  closeBtn.title = 'Close pane';
  closeBtn.addEventListener('click', () => removePane(paneId));

  header.append(urlInput, refreshBtn, closeBtn);

  // ── Iframe ──
  const iframe = document.createElement('iframe');
  iframe.className = 'pane-iframe';
  iframe.src = url;
  iframe.name = `sv-${paneId}`;

  paneEl.append(header, iframe);

  // This is a pure append — existing children of container are untouched
  container.appendChild(paneEl);
}

function navigatePane(paneId, url) {
  const paneEl = document.querySelector(`[data-pane-id="${CSS.escape(paneId)}"]`);
  if (!paneEl) return;
  const iframe = paneEl.querySelector('.pane-iframe');
  if (iframe) iframe.src = url;
  updatePaneUrl(paneId, url);
  debouncedSave();
}

function removePane(paneId) {
  const paneEl = document.querySelector(`[data-pane-id="${CSS.escape(paneId)}"]`);
  if (paneEl) paneEl.remove();
  groupData.panes = groupData.panes.filter((p) => p.id !== paneId);

  const fid = paneFrameIds.get(paneId);
  if (fid != null) frameIdToPane.delete(fid);
  paneFrameIds.delete(paneId);

  debouncedSave();
}

function updatePaneUrl(paneId, url) {
  if (!url || url === 'about:blank') return;
  const paneEl = document.querySelector(`[data-pane-id="${CSS.escape(paneId)}"]`);
  if (paneEl) {
    const urlInput = paneEl.querySelector('.pane-url');
    // Don't overwrite while the user is editing
    if (urlInput && document.activeElement !== urlInput) {
      urlInput.value = url;
    }
  }
  const pane = groupData.panes.find((p) => p.id === paneId);
  if (pane) pane.url = url;
}

// ──────────────────────────────────────────────
// Frame-ID ↔ Pane-ID matching
// ──────────────────────────────────────────────
function tryMatchFrame(frameId, url) {
  for (const pane of groupData.panes) {
    if (!paneFrameIds.has(pane.id) && urlsSimilar(pane.url, url)) {
      paneFrameIds.set(pane.id, frameId);
      frameIdToPane.set(frameId, pane.id);
      updatePaneUrl(pane.id, url);
      debouncedSave();
      return;
    }
  }
}

function urlsSimilar(a, b) {
  try {
    const norm = (u) => u.replace(/^https?:\/\//, '').replace(/\/$/, '');
    return norm(a) === norm(b);
  } catch {
    return a === b;
  }
}

// ──────────────────────────────────────────────
// Periodic frame-URL sync (fallback)
// Queries the browser's frame tree and updates
// stored URLs so they survive a tab close/reopen
// ──────────────────────────────────────────────
async function syncFrameUrls() {
  try {
    const tab = await browser.tabs.getCurrent();
    if (!tab) return;

    const frames = await browser.runtime.sendMessage({
      type: 'get-frame-urls',
      tabId: tab.id,
    });
    if (!frames) return;

    const paneEls = [...document.querySelectorAll('.pane')];
    const mappedFrameIds = new Set(paneFrameIds.values());

    // Try URL-based matching for unmapped frames
    const unmapped = frames.filter((f) => !mappedFrameIds.has(f.frameId));
    for (const frame of unmapped) {
      for (const paneEl of paneEls) {
        const pid = paneEl.dataset.paneId;
        if (paneFrameIds.has(pid)) continue;
        const pane = groupData.panes.find((p) => p.id === pid);
        if (pane && urlsSimilar(pane.url, frame.url)) {
          paneFrameIds.set(pid, frame.frameId);
          frameIdToPane.set(frame.frameId, pid);
          break;
        }
      }
    }

    // Fallback: order-based matching for anything still unmapped
    const stillUnmappedPanes = paneEls.filter((el) => !paneFrameIds.has(el.dataset.paneId));
    const stillUnmappedFrames = frames.filter((f) => !frameIdToPane.has(f.frameId));
    for (let i = 0; i < Math.min(stillUnmappedPanes.length, stillUnmappedFrames.length); i++) {
      const pid = stillUnmappedPanes[i].dataset.paneId;
      const fid = stillUnmappedFrames[i].frameId;
      paneFrameIds.set(pid, fid);
      frameIdToPane.set(fid, pid);
    }

    // Push latest URLs from the frame tree into our stored data
    for (const frame of frames) {
      const pid = frameIdToPane.get(frame.frameId);
      if (pid && frame.url && frame.url !== 'about:blank') {
        updatePaneUrl(pid, frame.url);
      }
    }

    debouncedSave();
  } catch {
    // Tab may not be ready
  }
}

// ──────────────────────────────────────────────
// Layout
// ──────────────────────────────────────────────
function applyLayout(layout) {
  currentLayout = layout;
  const container = document.getElementById('panes-container');
  container.className = `layout-${layout}`;

  document.querySelectorAll('.layout-btn').forEach((b) => b.classList.remove('active'));
  const btn = document.getElementById(`layout-${layout}`);
  if (btn) btn.classList.add('active');

  if (groupData) {
    groupData.layout = layout;
    debouncedSave();
  }
}

// ──────────────────────────────────────────────
// Debounced save to storage
// ──────────────────────────────────────────────
let saveTimer = null;
function debouncedSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveGroup, 500);
}

async function saveGroup() {
  const data = await browser.storage.local.get('groups');
  const groups = data.groups || {};
  groups[groupId] = groupData;
  await browser.storage.local.set({ groups });
}

// ──────────────────────────────────────────────
// Utility
// ──────────────────────────────────────────────
function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

init();
