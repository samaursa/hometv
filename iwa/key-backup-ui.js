import {
  decodeKeyBackup, encodeKeyBackup, isValidKeyBackupPassphrase, keyBackupFileName, maxKeyBackupBytes,
} from './key-backup.js';

const type = 'application/json';

export function mountKeyBackup(container,{readKeys,restoreKeys}) {
  container.classList.add('key-backup-controls');
  const element = (tag,text) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    return node;
  };
  const field = (label,type,focus) => {
    const wrapper = element('label',label);
    wrapper.className = 'key-backup-field settings-field';
    const input = element('input');
    input.type = type;
    input.dataset.focus = focus;
    wrapper.append(input);
    container.append(wrapper);
    return input;
  };
  const button = (label,focus) => {
    const node = element('button',label);
    node.type = 'button';
    node.dataset.focus = focus;
    container.append(node);
    return node;
  };

  const passphrase = field('Backup passphrase','password','key-backup-passphrase');
  const confirm = field('Repeat passphrase to create a backup','password','key-backup-confirm');
  for (const input of [passphrase,confirm]) {
    input.autocomplete = 'off';
    input.spellcheck = false;
    input.maxLength = 512;
  }
  const prepare = button('Create encrypted backup','key-backup-create');
  const save = button('Save to Google Drive or another folder…','key-backup-save');
  const download = element('a','Download encrypted backup');
  download.className = 'control';
  download.dataset.focus = 'key-backup-download';
  download.download = keyBackupFileName;
  container.append(download);
  const file = field('Encrypted backup file to restore','file','key-backup-file');
  file.accept = '.json,application/json';
  const restore = button('Restore API keys','key-backup-restore');
  file.parentElement.hidden = restore.hidden = !restoreKeys;
  const status = element('p');
  status.setAttribute('role','status');
  container.append(status);
  let encrypted;
  let generation = 0;

  function clearDownload() {
    if (encrypted) URL.revokeObjectURL(download.href);
    encrypted = undefined;
    download.removeAttribute('href');
    save.hidden = download.hidden = true;
  }
  function setBusy(busy) {
    for (const control of [passphrase,confirm,prepare,save,file,restore]) control.disabled = busy;
  }
  function reset() {
    ++generation;
    clearDownload();
    passphrase.value = confirm.value = file.value = status.textContent = '';
    setBusy(false);
  }
  clearDownload();

  prepare.onclick = async () => {
    clearDownload();
    if (!isValidKeyBackupPassphrase(passphrase.value)) {
      status.textContent = 'Use a backup passphrase of 12 to 256 characters.';
      return;
    }
    if (passphrase.value !== confirm.value) {
      status.textContent = 'The passphrases do not match.';
      return;
    }
    const keys = readKeys();
    if (!Object.keys(keys).length) {
      status.textContent = 'There are no saved API keys to back up.';
      return;
    }
    const current = generation;
    setBusy(true);
    try {
      const data = await encodeKeyBackup(keys,passphrase.value);
      if (current !== generation) return;
      encrypted = new Blob([data],{type});
      download.href = URL.createObjectURL(encrypted);
      download.hidden = false;
      save.hidden = typeof window.showSaveFilePicker !== 'function';
      passphrase.value = confirm.value = '';
      status.textContent = 'Keep the passphrase. Save the encrypted file in Google Drive, or download it and upload it to Drive.';
      setBusy(false);
      (save.hidden ? download : save).focus();
    } catch (error) {
      if (current === generation) status.textContent = error.message || 'Could not create the encrypted backup.';
    } finally {
      if (current === generation) setBusy(false);
    }
  };

  save.onclick = async () => {
    if (!encrypted) return;
    const current = generation;
    const data = encrypted;
    let writer;
    setBusy(true);
    try {
      const handle = await window.showSaveFilePicker({
        id:'hometv-api-key-backup',suggestedName:keyBackupFileName,
        types:[{description:'Encrypted HomeTV API-key backup',accept:{[type]:['.json']}}],
      });
      if (generation !== current) return;
      writer = await handle.createWritable();
      await writer.write(data);
      await writer.close();
      if (current === generation) status.textContent = 'Encrypted backup saved in the folder you selected.';
    } catch (error) {
      if (writer) await writer.abort().catch(() => {});
      if (current === generation && error.name !== 'AbortError') {
        status.textContent = 'Could not save to that folder. Download the encrypted backup and upload it to Google Drive.';
      }
    } finally {
      if (current === generation) setBusy(false);
    }
  };

  if (restoreKeys) restore.onclick = async () => {
    const selected = file.files?.[0];
    if (!selected || !isValidKeyBackupPassphrase(passphrase.value)) {
      status.textContent = 'Choose an encrypted HomeTV backup and enter its passphrase.';
      return;
    }
    if (selected.size > maxKeyBackupBytes) {
      status.textContent = 'This file is too large to be a HomeTV API-key backup.';
      return;
    }
    const current = generation;
    const secret = passphrase.value;
    passphrase.value = confirm.value = '';
    clearDownload();
    setBusy(true);
    try {
      const keys = await decodeKeyBackup(await selected.text(),secret);
      if (current !== generation) return;
      await restoreKeys(keys);
      if (current !== generation) return;
      file.value = '';
      status.textContent = 'API keys restored to this device.';
    } catch (error) {
      if (current === generation) status.textContent = error.message || 'Could not restore the API keys.';
    } finally {
      if (current === generation) setBusy(false);
    }
  };
  return {passphrase,reset};
}
