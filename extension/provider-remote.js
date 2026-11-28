(() => {
  'use strict';
  let owned = false;
  chrome.runtime.sendMessage({ type: 'is-owned' }).then(result => { owned = result?.owned === true; }).catch(() => {});
  chrome.runtime.onMessage.addListener(message => {
    if (message?.type === 'ownership-ended') owned = false;
  });
  document.addEventListener('keydown', event => {
    if (!event.isTrusted || !owned || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!['BrowserBack', 'GoBack', 'Backspace'].includes(event.key)) return;
    if (event.composedPath().some(node => node instanceof HTMLElement && (node.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(node.tagName) || node.getAttribute('role') === 'textbox'))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    chrome.runtime.sendMessage({ type: 'return' }).catch(() => {});
  }, true);
})();
