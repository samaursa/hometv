'use strict';

const STORAGE_KEY = 'homeTVTabs';
const HOME_ORIGINS = new Set(['http://127.0.0.1:4173', 'http://localhost:4173']);
let queue = Promise.resolve();
const serialize = task => {
  const next = queue.then(task);
  queue = next.catch(() => {});
  return next;
};
const readLinks = async () => (await chrome.storage.session.get(STORAGE_KEY))[STORAGE_KEY] || {};
const saveLinks = links => chrome.storage.session.set({ [STORAGE_KEY]: links });
function isHomeUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    return HOME_ORIGINS.has(url.origin) || (url.origin === new URL(chrome.runtime.getURL('/')).origin && url.pathname === '/app/index.html');
  } catch { return false; }
}

function validHome(sender) {
  try {
    return sender.id === chrome.runtime.id && (sender.frameId === 0 || sender.frameId === undefined) && Number.isInteger(sender.tab?.id) && isHomeUrl(sender.url);
  } catch { return false; }
}

function allowedLaunch(rawUrl, provider) {
  if (typeof rawUrl !== 'string' || rawUrl.length > 4096 || /[\s\\\u0000-\u001f\u007f]/.test(rawUrl)) return null;
  let url;
  try { url = new URL(rawUrl); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  const id = String(provider);
  const netflix = id === '8' || id === 'netflix';
  const prime = id === '119' || id === 'prime' || id === 'primevideo';
  const disney = id === '337' || id === 'disney' || id === 'disneyplus';
  const host = url.hostname;
  const path = url.pathname;
  if (netflix && ['netflix.com', 'www.netflix.com'].includes(host) && /^\/(?:ca(?:-en|-fr)?\/)?title\/\d+\/?$/.test(path)) return rawUrl;
  if (prime && ['primevideo.com', 'www.primevideo.com'].includes(host) && /^\/(?:region\/na\/)?(?:[a-z]{2}(?:_[A-Z]{2})?\/)?detail\/(?:[A-Za-z0-9-]+\/)?[A-Z0-9]{10,32}\/?$/.test(path)) return rawUrl;
  if (prime && ['amazon.com', 'www.amazon.com', 'amazon.ca', 'www.amazon.ca'].includes(host) && /^\/(?:gp\/video\/detail|dp)\/[A-Z0-9]{10,32}\/?$/.test(path)) return rawUrl;
  if (disney && ['disneyplus.com', 'www.disneyplus.com'].includes(host)) {
    const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
    if (/^\/(?:en-ca\/|fr-ca\/)?(?:movies|series)\/[A-Za-z0-9-]+\/[A-Za-z0-9]{8,32}\/?$/.test(path) || new RegExp(`^/(?:en-ca/|fr-ca/)?(?:browse/entity-|video/)${uuid}/?$`, 'i').test(path)) return rawUrl;
  }
  return null;
}

async function activateHome(link) {
  try {
    const home = await chrome.tabs.get(link.homeId);
    if (home.windowId === link.windowId && isHomeUrl(home.url)) await chrome.tabs.update(link.homeId, { active: true });
  } catch { /* The home tab or window may have been closed manually. */ }
}

async function returnHome(providerId) {
  const links = await readLinks();
  const link = links[providerId];
  if (!link) return { ok: false, error: 'This tab was not opened by HomeTV.' };
  delete links[providerId];
  await saveLinks(links);
  await activateHome(link);
  try { await chrome.tabs.remove(providerId); } catch { /* Already closed. */ }
  return { ok: true };
}

async function launch(message, sender) {
  if (!validHome(sender)) return { ok: false, error: 'Launch requests must come from the local HomeTV page.' };
  const url = allowedLaunch(message.url, message.provider);
  if (!url) return { ok: false, error: 'Use an official HTTPS Netflix, Prime Video, or Disney+ title link matching the selected provider.' };
  const home = await chrome.tabs.get(sender.tab.id);
  if (!isHomeUrl(home.url)) return { ok: false, error: 'HomeTV navigated away before the launch. Return to HomeTV and try again.' };
  const win = await chrome.windows.get(home.windowId);
  if (win.type !== 'normal') return { ok: false, error: 'Open HomeTV in a regular Chrome window, then press F11 for fullscreen. App and popup windows cannot retain the provider beside HomeTV.' };
  const links = await readLinks();
  for (const [tabId, link] of Object.entries(links)) {
    if (link.homeId !== home.id) continue;
    try {
      await chrome.tabs.get(Number(tabId));
      return { ok: false, error: 'A streaming tab is already open for this HomeTV page. Return with Ctrl+Shift+Y or close that tab before opening another title.' };
    } catch { delete links[tabId]; }
  }
  // Initially inactive: establish ownership before a document-start remote queries it.
  const provider = await chrome.tabs.create({ windowId: home.windowId, index: home.index + 1, active: false, url: 'about:blank' });
  links[provider.id] = { homeId: home.id, windowId: home.windowId };
  try {
    await saveLinks(links);
    await chrome.tabs.update(provider.id, { url, active: true });
  } catch (error) {
    delete links[provider.id];
    await saveLinks(links);
    try { await chrome.tabs.remove(provider.id); } catch {}
    throw error;
  }
  return { ok: true };
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return false;
  const work = serialize(async () => {
    if (message?.type === 'launch') return launch(message, sender);
    if (message?.type === 'is-owned') return { owned: sender.frameId === 0 && !!(await readLinks())[sender.tab?.id] };
    if (message?.type === 'return' && sender.frameId === 0 && Number.isInteger(sender.tab?.id)) return returnHome(sender.tab.id);
    return { ok: false, error: 'Unknown companion request.' };
  });
  work.then(respond, error => respond({ ok: false, error: `Chrome could not open or restore this tab: ${error.message || 'unknown error'}. Reload HomeTV and try again.` }));
  return true;
});

chrome.commands.onCommand.addListener(command => {
  if (command !== 'return-to-hometv') return;
  serialize(async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab?.id && isHomeUrl(tab.url)) {
      const message = { type: 'navigate-back', homeId: tab.id };
      if (tab.url.startsWith(chrome.runtime.getURL('/'))) await chrome.runtime.sendMessage(message);
      else await chrome.tabs.sendMessage(tab.id, message);
    }
    else if (tab?.id) await returnHome(tab.id);
  }).catch(() => {});
});

chrome.action.onClicked.addListener(() => {
  serialize(async () => {
    const url = chrome.runtime.getURL('app/index.html');
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (!tab.url || !isHomeUrl(tab.url) || new URL(tab.url).protocol !== 'chrome-extension:') continue;
      const win = await chrome.windows.get(tab.windowId);
      if (win.type !== 'normal') continue;
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows.update(tab.windowId, { focused: true });
      return;
    }
    const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
    const win = windows.find(item => item.focused) || windows[0];
    if (win) await chrome.tabs.create({ windowId: win.id, url, active: true });
    else await chrome.windows.create({ type: 'normal', url });
  }).catch(() => {});
});

chrome.tabs.onRemoved.addListener((tabId, info) => {
  serialize(async () => {
    const links = await readLinks();
    const closed = links[tabId];
    delete links[tabId];
    for (const [providerId, link] of Object.entries(links)) {
      if (link.homeId !== tabId) continue;
      delete links[providerId];
      try { await chrome.tabs.sendMessage(Number(providerId), { type: 'ownership-ended' }); } catch { /* No injectable provider page. */ }
    }
    await saveLinks(links);
    if (closed && !info.isWindowClosing) await activateHome(closed);
  }).catch(() => {});
});
