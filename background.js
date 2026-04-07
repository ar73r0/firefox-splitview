'use strict';

// Track which tabs are running the splitview page
const splitviewTabs = new Set();
const splitviewPorts = new Map(); // tabId -> { port, groupId }

// ──────────────────────────────────────────────
// Strip X-Frame-Options & CSP frame-ancestors
// ONLY for sub-frame requests inside splitview tabs
// ──────────────────────────────────────────────
browser.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (details.type !== 'sub_frame' || !splitviewTabs.has(details.tabId)) {
      return {};
    }
    const headers = details.responseHeaders.filter(
      (h) => h.name.toLowerCase() !== 'x-frame-options'
    );
    for (const h of headers) {
      if (h.name.toLowerCase() === 'content-security-policy') {
        h.value = h.value.replace(/frame-ancestors\s+[^;]*(;|$)/gi, '$1');
      }
    }
    return { responseHeaders: headers };
  },
  { urls: ['<all_urls>'] },
  ['blocking', 'responseHeaders']
);

// ──────────────────────────────────────────────
// Port connections from splitview pages
// Used for push messages (frame navigations, add-pane)
// ──────────────────────────────────────────────
browser.runtime.onConnect.addListener((port) => {
  if (port.name !== 'splitview') return;

  let registeredTabId = null;

  port.onMessage.addListener((msg) => {
    if (msg.type === 'register') {
      registeredTabId = msg.tabId;
      splitviewTabs.add(msg.tabId);
      splitviewPorts.set(msg.tabId, { port, groupId: msg.groupId });
    }
  });

  port.onDisconnect.addListener(() => {
    if (registeredTabId != null) {
      splitviewTabs.delete(registeredTabId);
      splitviewPorts.delete(registeredTabId);
    }
  });
});

// ──────────────────────────────────────────────
// Track navigations inside splitview iframes
// Push URL updates to the splitview page in real time
// ──────────────────────────────────────────────
browser.webNavigation.onCommitted.addListener((details) => {
  if (!splitviewTabs.has(details.tabId) || details.frameId === 0) return;
  const entry = splitviewPorts.get(details.tabId);
  if (entry) {
    entry.port.postMessage({
      type: 'frame-navigated',
      frameId: details.frameId,
      url: details.url,
    });
  }
});

// ──────────────────────────────────────────────
// Request-response message handler
// Used by popup and splitview for queries
// ──────────────────────────────────────────────
browser.runtime.onMessage.addListener((msg, _sender) => {
  switch (msg.type) {
    case 'get-frame-urls':
      return browser.webNavigation
        .getAllFrames({ tabId: msg.tabId })
        .then((frames) =>
          frames.filter((f) => f.parentFrameId === 0 && f.frameId !== 0)
        );

    case 'get-current-tab':
      return browser.tabs
        .query({ active: true, currentWindow: true })
        .then((tabs) => tabs[0] || null);

    case 'open-splitview': {
      const url = browser.runtime.getURL(
        `splitview/splitview.html?group=${encodeURIComponent(msg.groupId)}`
      );
      return browser.tabs.query({}).then((tabs) => {
        const existing = tabs.find(
          (t) =>
            t.url &&
            t.url.includes('splitview.html') &&
            t.url.includes(`group=${msg.groupId}`)
        );
        if (existing) {
          return browser.tabs.update(existing.id, { active: true });
        }
        return browser.tabs.create({ url });
      });
    }

    case 'notify-splitview-tab': {
      for (const [_tabId, entry] of splitviewPorts) {
        if (entry.groupId === msg.groupId) {
          entry.port.postMessage(msg.payload);
          return Promise.resolve(true);
        }
      }
      return Promise.resolve(false);
    }

    default:
      return false;
  }
});

// ──────────────────────────────────────────────
// Context menu: right-click → Add to group
// Dynamically rebuilds menus whenever groups change
// ──────────────────────────────────────────────
function rebuildContextMenus() {
  browser.menus.removeAll().then(async () => {
    const data = await browser.storage.local.get('groups');
    const groups = data.groups || {};
    const entries = Object.entries(groups);

    if (entries.length === 0) {
      // No groups yet — single item that creates a new group
      browser.menus.create({
        id: 'sv-no-groups',
        title: 'SplitView: No groups — create one from the popup',
        contexts: ['page', 'link', 'tab'],
        enabled: false,
      });
      return;
    }

    // Parent menu
    browser.menus.create({
      id: 'sv-parent',
      title: 'Add to SplitView group',
      contexts: ['page', 'link', 'tab'],
    });

    // One child per group
    for (const [id, group] of entries) {
      browser.menus.create({
        id: `sv-group-${id}`,
        parentId: 'sv-parent',
        title: group.name,
        contexts: ['page', 'link', 'tab'],
      });
    }
  });
}

// Build menus on startup
rebuildContextMenus();

// Rebuild whenever storage changes (group added/deleted/renamed)
browser.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.groups) {
    rebuildContextMenus();
  }
});

// Handle clicks
browser.menus.onClicked.addListener(async (info, tab) => {
  if (!info.menuItemId.startsWith('sv-group-')) return;

  const groupId = info.menuItemId.replace('sv-group-', '');
  // Use the link URL if right-clicked on a link, otherwise the page URL
  const url = info.linkUrl || info.pageUrl || (tab && tab.url);

  if (!url || url.startsWith('about:') || url.startsWith('moz-extension:')) return;

  const data = await browser.storage.local.get('groups');
  const groups = data.groups || {};
  if (!groups[groupId]) return;

  const paneId = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  groups[groupId].panes.push({ id: paneId, url });
  await browser.storage.local.set({ groups });

  // If the splitview tab for this group is open, push pane live
  for (const [, entry] of splitviewPorts) {
    if (entry.groupId === groupId) {
      entry.port.postMessage({ type: 'add-pane', url });
      break;
    }
  }
});

// ──────────────────────────────────────────────
// Cleanup on tab close
// ──────────────────────────────────────────────
browser.tabs.onRemoved.addListener((tabId) => {
  splitviewTabs.delete(tabId);
  splitviewPorts.delete(tabId);
});
