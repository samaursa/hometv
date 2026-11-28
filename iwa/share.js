const maxBytes = 512 * 1024;
const format = 'HomeTV My List';

function parseList(text) {
  if (text.length > maxBytes || new TextEncoder().encode(text).length > maxBytes) {
    throw Error('Choose a list smaller than 512 KB.');
  }
  let record;
  try {
    record = JSON.parse(text);
  } catch {
    throw Error('Paste a complete HomeTV My List export.');
  }
  if (record?.format !== format || record.version !== 1 || !Array.isArray(record.titles)) {
    throw Error('This file has an unrecognized HomeTV list format or version.');
  }
  for (const entry of record.titles) {
    if (typeof entry?.imdbId !== 'string' || !/^tt\d+$/.test(entry.imdbId)
        || typeof entry.name !== 'string' || !entry.name.trim()) {
      throw Error('A title is missing its name or IMDb identifier. Check the complete export.');
    }
  }
  return record.titles.map(entry => entry.imdbId);
}

export function setupSharing({catalog, pref, onMessage, resolveIds, remember}) {
  const exportButton = document.getElementById('export-list');
  const importButton = document.getElementById('import-list');
  let trigger;
  let importMode = false;
  let fileRead = 0;
  const dialog = document.createElement('dialog');
  dialog.className = 'pref-dialog share-dialog';
  dialog.setAttribute('aria-labelledby', 'share-heading');
  const heading = document.createElement('h2');
  heading.id = 'share-heading';
  heading.className = 'pref-heading';
  const label = document.createElement('label');
  label.htmlFor = 'share-text';
  const text = document.createElement('textarea');
  text.id = 'share-text';
  text.rows = 6;
  text.spellcheck = false;
  const actions = document.createElement('div');
  actions.className = 'pref-actions';
  const message = document.createElement('p');
  message.className = 'pref-note';
  message.setAttribute('role', 'status');
  dialog.append(heading, label, text, actions, message);
  document.body.append(dialog);
  const file = document.getElementById('list-file') ?? document.createElement('input');
  file.type = 'file';
  file.accept = '.json,application/json';
  file.hidden = true;
  dialog.append(file);

  function addButton(name, fn) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pref-row';
    button.textContent = name;
    button.addEventListener('click', fn);
    actions.append(button);
    return button;
  }

  function download() {
    const blob = new Blob([text.value], {type: 'application/json'});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'HomeTV-My-List.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
  async function saveToDrive() {
    const token = ++fileRead;
    const contents = text.value;
    let writable;
    try {
      const handle = await window.showSaveFilePicker({
        id: 'hometv-drive-lists',
        suggestedName: 'HomeTV-My-List.json',
        types: [{ description: 'HomeTV list', accept: {'application/json': ['.json']} }],
      });
      if (token !== fileRead || !dialog.open) return;
      writable = await handle.createWritable();
      await writable.write(contents);
      await writable.close();
      if (token === fileRead && dialog.open) message.textContent = 'Saved ' + handle.name + ' in the folder you selected.';
    } catch (error) {
      if (writable) await writable.abort().catch(() => {});
      if (token === fileRead && dialog.open && error.name !== 'AbortError') {
        message.textContent = 'Unable to save in that folder. Use Save JSON file and upload it at drive.google.com.';
      }
    }
  }
  async function merge() {
    const token = ++fileRead;
    let ids;
    try {
      ids = [...new Set(parseList(text.value))];
    } catch (error) {
      message.textContent = error.message;
      return;
    }
    const known = new Set(catalog.map(item => item.imdbId));
    const missing = new Set(ids.filter(id => !known.has(id)));
    if (missing.size && resolveIds) {
      message.textContent = 'Looking up titles…';
      try {
        const found = await resolveIds([...missing]);
        if (token !== fileRead || !dialog.open || !importMode) return;
        const resolved = found.filter(item => missing.has(item.imdbId));
        if (resolved.length) remember(resolved);
      } catch {
        if (token === fileRead && dialog.open) message.textContent = 'Title lookup failed. Try importing again.';
        return;
      }
    }
    let result;
    try {
      result = await pref.mergeSaved(ids);
    } catch {
      message.textContent = 'HomeTV could not save this list on this device.';
      return;
    }
    const summary = result.added + ' added · ' + result.existing
      + ' already in My List · ' + result.unsupported + ' outside this catalog';
    message.textContent = summary;
    onMessage?.(summary);
  }
  text.addEventListener('input', () => {
    fileRead++;
    message.textContent = '';
  });

  file.addEventListener('change', async () => {
    const selected = file.files[0];
    const token = ++fileRead;
    file.value = '';
    if (!selected) return;
    if (selected.size > maxBytes) {
      message.textContent = 'Choose a list smaller than 512 KB.';
      return;
    }
    try {
      const content = await selected.text();
      if (token !== fileRead || !dialog.open || !importMode) return;
      text.value = content;
      message.textContent = 'File loaded. Select Merge into My List to import.';
    } catch {
      if (token === fileRead) message.textContent = 'Unable to read that file.';
    }
  });

  function open(isImport) {
    if (dialog.open) return;
    fileRead++;
    trigger = isImport ? importButton : exportButton;
    importMode = isImport;
    actions.replaceChildren();
    message.textContent = '';
    heading.textContent = isImport ? 'Import My List' : 'Export My List';
    text.readOnly = !isImport;
    if (isImport) {
      label.textContent = 'Choose a JSON file from Google Drive in Files (ChromeOS) or Drive for desktop (Windows). You can also download one from drive.google.com or paste its contents.';
      text.value = '';
      addButton('Choose file from Drive or device', () => file.click());
      addButton('Merge into My List', merge);
    } else {
      const names = new Map(catalog.map(item => [item.imdbId, item.name]));
      const titles = pref.savedIds().map(imdbId => ({imdbId, name: names.get(imdbId) ?? imdbId}));
      text.value = JSON.stringify({format, version: 1, titles}, null, 2);
      label.textContent = 'Choose Google Drive in Files (ChromeOS) or Drive for desktop (Windows). You can also save the JSON file and upload it at drive.google.com.';
      if (typeof window.showSaveFilePicker === 'function') addButton('Save to Google Drive…', saveToDrive);
      addButton('Select list text', () => { text.focus(); text.select(); });
      addButton('Save JSON file', download);
    }
    const done = addButton('Done', () => dialog.close());
    done.className = 'pref-close';
    dialog.showModal();
    text.focus();
    if (!isImport) text.select();
  }
  exportButton.addEventListener('click', () => open(false));
  importButton.addEventListener('click', () => open(true));
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    fileRead++;
    trigger?.focus();
  });
  dialog.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.key === 'BrowserBack' || (event.altKey && event.key === 'ArrowLeft')) {
      event.preventDefault();
      dialog.close();
      return;
    }
    const direction = {ArrowDown: 1, ArrowUp: -1, ArrowRight: 1, ArrowLeft: -1}[event.key];
    if (!direction || event.shiftKey || event.ctrlKey || event.metaKey) return;
    if (event.target === text && !text.readOnly && text.value) return;
    event.preventDefault();
    const controls = [text, ...actions.querySelectorAll('button')];
    const index = controls.indexOf(document.activeElement);
    controls[Math.min(controls.length - 1, Math.max(0, index + direction))].focus();
  });
}
