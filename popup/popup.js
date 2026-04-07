'use strict';

async function init() {
  await renderGroups();

  document.getElementById('new-group-btn').addEventListener('click', () => {
    document.getElementById('new-group-form').classList.remove('hidden');
    document.getElementById('new-group-name').focus();
  });

  document.getElementById('cancel-group-btn').addEventListener('click', () => {
    document.getElementById('new-group-form').classList.add('hidden');
  });

  document.getElementById('create-group-btn').addEventListener('click', createGroup);
  document.getElementById('new-group-name').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') createGroup();
  });

  // Load settings
  const data = await browser.storage.local.get('settings');
  const settings = data.settings || {};
  document.getElementById('search-engine').value =
    settings.searchEngine || 'https://duckduckgo.com/?q=%s';

  document.getElementById('save-settings-btn').addEventListener('click', async () => {
    const val = document.getElementById('search-engine').value.trim();
    if (val && val.includes('%s')) {
      await browser.storage.local.set({ settings: { searchEngine: val } });
    }
  });
}

// ──────────────────────────────────────────────
// Render the group list
// ──────────────────────────────────────────────
async function renderGroups() {
  const data = await browser.storage.local.get('groups');
  const groups = data.groups || {};
  const list = document.getElementById('groups-list');
  list.innerHTML = '';

  const entries = Object.entries(groups);
  if (entries.length === 0) {
    list.innerHTML = '<p class="empty">No groups yet. Create one to get started!</p>';
    return;
  }

  for (const [id, group] of entries) {
    const item = document.createElement('div');
    item.className = 'group-item';

    const info = document.createElement('div');
    info.className = 'group-info';
    const nameEl = document.createElement('strong');
    nameEl.textContent = group.name;
    const countEl = document.createElement('span');
    countEl.className = 'pane-count';
    countEl.textContent = `${group.panes.length} pane(s)`;
    info.append(nameEl, countEl);

    const actions = document.createElement('div');
    actions.className = 'group-actions';

    // Open button
    const openBtn = document.createElement('button');
    openBtn.textContent = 'Open';
    openBtn.className = 'btn-primary';
    openBtn.addEventListener('click', () => {
      browser.runtime.sendMessage({ type: 'open-splitview', groupId: id });
      window.close();
    });

    // Add current tab button
    const addTabBtn = document.createElement('button');
    addTabBtn.textContent = '+ Tab';
    addTabBtn.title = 'Add current tab to this group';
    addTabBtn.addEventListener('click', async () => {
      const tab = await browser.runtime.sendMessage({ type: 'get-current-tab' });
      if (!tab || !tab.url || tab.url.startsWith('about:') || tab.url.startsWith('moz-extension:')) {
        return;
      }

      group.panes.push({ id: uid(), url: tab.url });
      const allData = await browser.storage.local.get('groups');
      const allGroups = allData.groups || {};
      allGroups[id] = group;
      await browser.storage.local.set({ groups: allGroups });

      // If the splitview tab is open, push the pane live (no refresh!)
      browser.runtime.sendMessage({
        type: 'notify-splitview-tab',
        groupId: id,
        payload: { type: 'add-pane', url: tab.url },
      });

      renderGroups();
    });

    // Delete button
    const deleteBtn = document.createElement('button');
    deleteBtn.textContent = '✕';
    deleteBtn.className = 'btn-danger';
    deleteBtn.title = 'Delete group';
    deleteBtn.addEventListener('click', async () => {
      const allData = await browser.storage.local.get('groups');
      const allGroups = allData.groups || {};
      delete allGroups[id];
      await browser.storage.local.set({ groups: allGroups });
      renderGroups();
    });

    actions.append(openBtn, addTabBtn, deleteBtn);
    item.append(info, actions);
    list.appendChild(item);
  }
}

// ──────────────────────────────────────────────
// Create a new group and open it immediately
// ──────────────────────────────────────────────
async function createGroup() {
  const nameInput = document.getElementById('new-group-name');
  const name = nameInput.value.trim() || 'Untitled Group';
  const id = uid();

  const data = await browser.storage.local.get('groups');
  const groups = data.groups || {};
  groups[id] = { name, panes: [], layout: 'grid' };
  await browser.storage.local.set({ groups });

  nameInput.value = '';
  document.getElementById('new-group-form').classList.add('hidden');

  browser.runtime.sendMessage({ type: 'open-splitview', groupId: id });
  window.close();
}

// ──────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────
function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

init();
