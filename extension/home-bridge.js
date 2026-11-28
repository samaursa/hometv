(() => {
  'use strict';
  const origins = new Set(['http://127.0.0.1:4173', 'http://localhost:4173']);
  const packaged = location.origin === new URL(chrome.runtime.getURL('/')).origin && location.pathname === '/app/index.html';
  if (window !== window.top || (!origins.has(location.origin) && !packaged)) return;
  const emit = (name, detail) => document.dispatchEvent(new CustomEvent(name, { detail }));
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== chrome.runtime.id || message?.type !== 'navigate-back') return;
    if (!packaged) emit('hometv:back');
    else chrome.tabs.getCurrent().then(tab => { if (tab?.id === message.homeId) emit('hometv:back'); });
  });
  document.addEventListener('hometv:probe', () => emit('hometv:ready', { version: 1 }));
  document.addEventListener('hometv:launch', async event => {
    const { requestId, url, provider } = event.detail || {};
    if (typeof requestId !== 'string' || requestId.length > 200) return;
    try {
      const result = await chrome.runtime.sendMessage({ type: 'launch', requestId, url, provider });
      emit('hometv:result', { requestId, ok: result?.ok === true, ...(result?.ok ? {} : { error: result?.error || 'The companion did not respond. Reload HomeTV and try again.' }) });
    } catch {
      emit('hometv:result', { requestId, ok: false, error: 'HomeTV Companion is unavailable. Reload this page after enabling or reloading the extension.' });
    }
  });
})();
