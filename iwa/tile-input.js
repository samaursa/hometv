(() => {
  const root = document.documentElement;
  const navigationKeys = new Set([
    'ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Tab','Enter',' ',
    'Escape','BrowserBack','GoBack','ContextMenu',
  ]);
  document.addEventListener('pointerdown',event => {
    if (event.pointerType === 'mouse' || event.pointerType === 'pen') root.dataset.pointerInput = '';
  },true);
  document.addEventListener('keydown',event => {
    if (navigationKeys.has(event.key)) delete root.dataset.pointerInput;
  },true);
})();
