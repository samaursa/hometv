import {fetchProviderCatalog,fetchTitleLink} from './watchmode.js';
import {folderPermission,loadFolder,saveFolder} from './folder.js';
import {isCatalogSnapshot,publishDriveCatalog,readDriveCatalog} from './catalog-drive.js';
import {mountKeyBackup} from './key-backup-ui.js';

const snapshotName = 'provider-catalog-ca-v1.json';
const connectionKey = 'hometv.providerCatalogConnection.v1';
const driveKey = 'hometv.providerCatalogDrive.v1';
const attemptKey = 'hometv.providerCatalogAttempt.v1';
const dailyInterval = 24 * 60 * 60 * 1000;
const maxAge = 7 * dailyInterval;
const drivePollInterval = 30000;
const services = {netflix:'Netflix',prime:'Prime Video',disney:'Disney+'};
const supported = Object.keys(services);
const sourceKeys = values => Array.isArray(values) && values.length > 0 &&
  values.every(value => supported.includes(value)) && new Set(values).size === values.length;

function parseCatalogRecord(raw) {
  try {
    const value = JSON.parse(raw);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {
    // A corrupt or unavailable connection record requires explicit reconnection.
  }
  return {};
}

function readCatalogRecord() {
  try { return parseCatalogRecord(localStorage.getItem(connectionKey)); }
  catch { return {}; }
}

function savedWatchmode(record = readCatalogRecord()) {
  return typeof record.key === 'string' ? record.key.trim() : '';
}

function readConnection(record = readCatalogRecord()) {
  return savedWatchmode(record) && sourceKeys(record.providers) && Number.isFinite(record.attemptedAt)
    ? record : null;
}

function readBackupKeys() {
  const {tmdb,omdb} = readCatalogRecord();
  const watchmode = savedWatchmode();
  return {
    ...(watchmode && {watchmode}),
    ...(typeof tmdb === 'string' && tmdb.trim() && {tmdb}),
    ...(typeof omdb === 'string' && omdb.trim() && {omdb}),
  };
}

function saveConnection(connection) {
  const {tmdb,omdb} = readCatalogRecord();
  const record = {...connection,tmdb,omdb};
  if (connection || tmdb || omdb) localStorage.setItem(connectionKey,JSON.stringify(record));
  else localStorage.removeItem(connectionKey);
}

export function lookupCatalogTitle(id,provider) {
  const connection = readConnection();
  if (!connection || !Number.isSafeInteger(id) || id <= 0 || !supported.includes(provider)) return null;
  return fetchTitleLink(connection.key,id,provider,AbortSignal.timeout(6500));
}

const remaining = since => Math.max(0,dailyInterval - (Date.now() - (since || 0)));
const lastAttempt = connection => Math.max(Number(localStorage.getItem(attemptKey)) || 0,connection?.attemptedAt || 0);

function validSnapshot(snapshot) {
  return isCatalogSnapshot(snapshot) && Date.now() - snapshot.fetchedAt < maxAge;
}

async function removeSnapshot() {
  const directory = await navigator.storage.getDirectory();
  try { await directory.removeEntry(snapshotName); }
  catch (error) { if (error.name !== 'NotFoundError') throw error; }
}

async function readSnapshot() {
  try {
    const directory = await navigator.storage.getDirectory();
    const file = await (await directory.getFileHandle(snapshotName)).getFile();
    const saved = JSON.parse(await file.text());
    if (validSnapshot(saved)) return saved;
  } catch (error) {
    if (error.name === 'NotFoundError') return null;
  }
  await removeSnapshot().catch(() => {});
  return null;
}

async function writeSnapshot(snapshot) {
  const directory = await navigator.storage.getDirectory();
  const file = await directory.getFileHandle(snapshotName,{create:true});
  const writer = await file.createWritable();
  try {
    await writer.write(JSON.stringify(snapshot));
    await writer.close();
  } catch (error) {
    await writer.abort().catch(() => {});
    throw error;
  }
}

export function setupProviderCatalog(onCatalog) {
  const dialog = document.querySelector('#catalog-settings');
  const keyField = document.querySelector('#catalog-key');
  const choices = [...dialog.querySelectorAll('[data-service]')];
  const open = document.querySelector('#catalog-settings-open');
  const bill = document.querySelector('#catalog-attribution');
  const summary = document.querySelector('#catalog-summary');
  const state = document.querySelector('#catalog-sync-status');
  const sync = document.querySelector('#catalog-sync');
  const force = document.querySelector('#catalog-force');
  const disconnect = document.querySelector('#catalog-disconnect');
  const driveConnect = document.querySelector('#catalog-drive-connect');
  const driveDisconnect = document.querySelector('#catalog-drive-disconnect');
  const driveState = document.querySelector('#catalog-drive-status');
  const back = document.querySelector('#catalog-close');
  const backupOpen = document.querySelector('#key-backup-open');
  const backupDialog = document.querySelector('#key-backup');
  let snapshot;
  let operation;
  let expiry;
  let daily;
  let driveTimer;
  let driveRetryAt = 0;
  let driveFolder;
  let applying = false;

  const backup = mountKeyBackup(document.querySelector('#key-backup-controls'),{
    readKeys: readBackupKeys,
    restoreKeys: keys => navigator.locks.request(snapshotName,() => {
      const record = readCatalogRecord();
      const updated = {
        ...record,
        ...(keys.watchmode && {key:keys.watchmode}),
        ...(keys.tmdb && {tmdb:keys.tmdb}),
        ...(keys.omdb && {omdb:keys.omdb}),
      };
      localStorage.setItem(connectionKey,JSON.stringify(updated));
      keyField.value = '';
      showConnectionStatus();
      busy();
    }),
  });
  backupOpen.onclick = () => {
    backupDialog.showModal();
    backup.passphrase.focus();
  };
  backupDialog.addEventListener('close',() => {
    backup.reset();
    backupOpen.focus();
  });

  const driveEnabled = () => localStorage.getItem(driveKey) === 'on';
  function schedule() {
    clearTimeout(daily);
    const connection = readConnection();
    if (!connection || operation || (driveEnabled() && !driveFolder)) return;
    const delay = Math.max(remaining(lastAttempt(connection)),remaining(snapshot?.fetchedAt),driveRetryAt - Date.now());
    if (delay <= 0 && !navigator.onLine) return;
    daily = setTimeout(() => refresh(null,true,false),Math.min(delay,dailyInterval));
  }

  function busy() {
    const updating = Boolean(operation);
    sync.disabled = updating;
    force.disabled = updating;
    disconnect.disabled = updating;
    disconnect.hidden = !snapshot && !savedWatchmode();
    driveConnect.disabled = driveDisconnect.disabled = updating;
    driveConnect.textContent = driveEnabled() ? 'Reconnect Google Drive folder' : 'Connect Google Drive folder';
    driveDisconnect.hidden = !driveEnabled();
    keyField.disabled = updating;
    for (const option of choices) option.disabled = updating;
    back.textContent = applying ? 'Applying…' : updating ? 'Cancel refresh' : 'Back';
    back.disabled = applying;
  }

  function showServices() {
    const connection = readConnection();
    const selected = (driveEnabled() && snapshot?.providers) || connection?.providers || snapshot?.providers || supported;
    for (const item of choices) item.checked = selected.includes(item.dataset.service);
  }

  function present(next, notice = '') {
    snapshot = next;
    clearTimeout(expiry);
    if (next) {
      const providers = next.providers.map(provider => services[provider]).join(', ');
      summary.textContent = next.titles.length.toLocaleString() + ' titles reported for ' + providers
        + ' in Canada · Updated ' + new Date(next.fetchedAt).toLocaleDateString() + (notice ? ' · ' + notice : '');
      bill.hidden = false;
      expiry = setTimeout(async () => {
        // A different window may already have committed a newer snapshot.
        const fresh = await navigator.locks.request(snapshotName,readSnapshot).catch(() => null);
        if (snapshot === next) present(fresh,'Refresh Streaming catalog to load current subscription titles.');
      },Math.max(1,maxAge - (Date.now() - next.fetchedAt)));
    } else {
      summary.textContent = notice || 'Starter picks. Connect Streaming catalog for movies and series on your subscriptions.';
      bill.hidden = true;
    }
    busy();
    return onCatalog(next);
  }

  async function syncDrive() {
    if (!driveEnabled()) return;
    if (!driveFolder || await folderPermission(driveFolder) !== 'granted') {
      driveState.textContent = 'Reconnect the Google Drive folder. HomeTV will use its local copy until then.';
      throw Error('Reconnect Google Drive before refreshing this shared catalog.');
    }
    try {
      const remote = await readDriveCatalog(driveFolder);
      const cached = await readSnapshot();
      let local = validSnapshot(snapshot) ? snapshot : null;
      if (cached && (!local || cached.fetchedAt > local.fetchedAt)) local = cached;
      if (validSnapshot(remote) && (!local || remote.fetchedAt > local.fetchedAt)) {
        let notice = 'Loaded from Google Drive';
        try { await writeSnapshot(remote); }
        catch { notice += ' for this session'; }
        await present(remote,notice);
      } else if (local) {
        if (local !== snapshot && local.fetchedAt !== snapshot?.fetchedAt) await present(local);
        if (!remote || local.fetchedAt > remote.fetchedAt) await publishDriveCatalog(driveFolder,local);
      }
      driveRetryAt = 0;
      driveState.textContent = 'Google Drive folder connected. Catalog changes are shared between devices.';
    } catch {
      driveState.textContent = 'Waiting for the Google Drive catalog. The local copy is still available.';
      throw Error('Could not check Google Drive. HomeTV kept the last catalog.');
    }
  }

  function checkDriveSoon(delay = 0) {
    clearTimeout(driveTimer);
    if (!driveEnabled() || !driveFolder) return;
    driveTimer = setTimeout(async () => {
      try {
        await navigator.locks.request(snapshotName,{ifAvailable:true},lock => lock && syncDrive());
      } catch {
        driveRetryAt = Date.now() + drivePollInterval;
      } finally {
        checkDriveSoon(drivePollInterval);
        schedule();
      }
    },delay);
  }

  async function restoreDrive() {
    driveFolder = null;
    if (!driveEnabled()) {
      driveState.textContent = 'Choose the same private Google Drive folder on each device.';
      return;
    }
    driveFolder = await loadFolder('catalog').catch(() => null);
    if (!driveFolder) driveState.textContent = 'Reconnect the Google Drive folder to check for a newer catalog.';
    else await syncDrive().catch(() => { driveRetryAt = Date.now() + drivePollInterval; });
    checkDriveSoon(drivePollInterval);
  }

  driveConnect.onclick = async () => {
    if (operation) return;
    operation = new AbortController();
    applying = true;
    busy();
    try {
      let target = driveFolder;
      if (!target || await folderPermission(target,{request:true}) !== 'granted') {
        target = await window.showDirectoryPicker({id:'hometv-streaming-catalog',mode:'readwrite'});
        if (await folderPermission(target,{request:true}) !== 'granted') throw Error('Folder access was denied.');
      }
      await navigator.locks.request(snapshotName,async () => {
        try {
          await saveFolder(target,'catalog');
          driveState.textContent = 'Checking the Google Drive catalog…';
        } catch {
          // Some Chrome installations cannot clone file handles. Require reconnection after restart.
          driveState.textContent = 'Folder selected for this session. Reconnect after restarting HomeTV.';
        }
        localStorage.setItem(driveKey,'on');
        driveFolder = target;
        await syncDrive();
      });
      showServices();
    } catch (error) {
      driveState.textContent = error.name === 'AbortError' ? 'Folder selection canceled.' : 'Could not connect. ' + error.message;
    } finally {
      applying = false;
      operation = undefined;
      busy();
      checkDriveSoon(drivePollInterval);
      schedule();
      driveConnect.focus();
    }
  };

  driveDisconnect.onclick = async () => {
    if (operation) return;
    operation = new AbortController();
    applying = true;
    busy();
    try {
      await navigator.locks.request(snapshotName,async () => {
        await saveFolder(null,'catalog');
        localStorage.removeItem(driveKey);
        driveFolder = null;
      });
      driveState.textContent = 'Google Drive disconnected. The local catalog is still available.';
    } catch {
      driveState.textContent = 'Could not disconnect Google Drive. Try again.';
    } finally {
      applying = false;
      operation = undefined;
      busy();
      checkDriveSoon();
      schedule();
      driveConnect.focus();
    }
  };

  function cancelOrClose() {
    if (applying) return;
    if (operation) { operation.abort(); return; }
    keyField.value = '';
    dialog.close();
  }

  function showConnectionStatus() {
    if (operation) return;
    state.textContent = readConnection()
      ? 'Leave the key blank to use the saved key. Force refresh uses Watchmode credits.'
      : savedWatchmode()
        ? 'Watchmode key saved. Check catalog to use it with your selected services.'
        : '';
  }

  open.onclick = () => {
    showServices();
    showConnectionStatus();
    dialog.showModal();
    (operation ? back : keyField).focus();
  };
  dialog.addEventListener('cancel',event => {
    event.preventDefault();
    cancelOrClose();
  });
  dialog.addEventListener('close',() => {
    if (document.activeElement === document.body) open.focus();
  });
  back.onclick = cancelOrClose;
  const navigateSettings = (event,settings,close) => {
    if (['BrowserBack','GoBack'].includes(event.key) || (event.altKey && event.key === 'ArrowLeft')) {
      event.preventDefault();
      close();
      return;
    }
    const direction = {ArrowDown:1,ArrowRight:1,ArrowUp:-1,ArrowLeft:-1}[event.key];
    if (!direction || (event.target.type === 'password' && ['ArrowLeft','ArrowRight'].includes(event.key))) return;
    const targets = [...settings.querySelectorAll('input,button,a[href]')].filter(target => !target.disabled && target.getClientRects().length);
    const index = targets.indexOf(document.activeElement);
    if (index < 0) return;
    event.preventDefault();
    targets[Math.max(0,Math.min(index+direction,targets.length-1))]?.focus();
  };
  dialog.addEventListener('keydown',event => navigateSettings(event,dialog,cancelOrClose));
  backupDialog.addEventListener('keydown',event => navigateSettings(event,backupDialog,() => backupDialog.close()));

  document.querySelector('#catalog-form').onsubmit = event => {
    event.preventDefault();
    if (operation) return;
    const providers = choices.filter(choice => choice.checked).map(choice => choice.dataset.service);
    const key = keyField.value.trim() || savedWatchmode();
    const forced = event.submitter === force;
    if (forced && (!key || !providers.length)) {
      state.textContent = 'Enter a Watchmode key and select at least one service to force a refresh.';
      (key ? choices[0] : keyField).focus();
      return;
    }
    refresh({key,providers},false,forced);
  };

  async function refresh(requested,automatic,forced) {
    if (operation || (automatic && !navigator.onLine)) return;
    const controller = new AbortController();
    operation = controller;
    state.textContent = 'Checking for a saved catalog…';
    busy();
    if (dialog.open && !automatic) back.focus();
    try {
      await navigator.locks.request(snapshotName,{signal:controller.signal},async () => {
        if (driveEnabled()) {
          try { await syncDrive(); }
          catch (error) {
            driveRetryAt = Date.now() + drivePollInterval;
            throw error;
          }
        }
        const existing = readConnection();
        const connection = automatic ? existing : requested;
        if (!connection) return;
        const {key} = connection;
        const cached = await readSnapshot();
        const current = validSnapshot(snapshot) && (!cached || snapshot.fetchedAt >= cached.fetchedAt) ? snapshot : cached;
        if (current && current.fetchedAt !== snapshot?.fetchedAt) await present(current);
        if (!forced && current && remaining(current.fetchedAt) > 0) {
          if (key && !automatic) saveConnection({
            key,providers:current.providers,attemptedAt:existing?.attemptedAt ?? 0,
          });
          if (!automatic) state.textContent = 'Using the saved catalog. Force refresh to replace it before 24 hours.';
          return;
        }
        if (!forced && remaining(lastAttempt(existing)) > 0) {
          if (!automatic) state.textContent = 'HomeTV already checked Watchmode today. Force refresh to try again now.';
          return;
        }
        const providers = !forced && (automatic || driveEnabled()) && current ? current.providers : connection.providers;
        if (!key || !providers.length) {
          state.textContent = 'Add a Watchmode key and select services to download a new catalog.';
          return;
        }
        const attempt = {key,providers,attemptedAt:Date.now()};
        // Persist the attempt before the request so a second window or failed response cannot spend it again.
        localStorage.setItem(attemptKey,String(attempt.attemptedAt));
        if (existing) saveConnection({...existing,attemptedAt:attempt.attemptedAt});
        const next = await fetchProviderCatalog({
          key,providers,signal:controller.signal,
          onProgress:message => { state.textContent = message; },
        });
        controller.signal.throwIfAborted();
        if (!validSnapshot(next)) throw Error('Watchmode returned an unexpected catalog.');
        applying = true;
        busy();
        let notice = '';
        try { await writeSnapshot(next); }
        catch { notice = 'Available for this session'; }
        try { saveConnection(attempt); }
        catch { notice = notice ? notice + ' · Daily refresh could not be enabled' : 'Daily refresh could not be enabled'; }
        state.textContent = 'Matching titles to IMDb genres and ratings…';
        await present(next,notice);
        if (driveEnabled()) {
          try { await syncDrive(); }
          catch { driveRetryAt = Date.now() + drivePollInterval; }
        }
        state.textContent = 'Catalog refreshed. ' + next.titles.length.toLocaleString() + ' titles loaded.'
          + (notice ? ' ' + notice + '.' : '');
      });
    } catch (error) {
      const message = controller.signal.aborted ? 'Refresh canceled.' : error.message;
      state.textContent = message;
      if (automatic) summary.textContent += ' · Daily update failed. ' + message;
    } finally {
      keyField.value = '';
      applying = false;
      operation = undefined;
      busy();
      schedule();
      if (dialog.open && !automatic) back.focus();
    }
  }

  disconnect.onclick = async () => {
    if (operation) return;
    operation = new AbortController();
    applying = true;
    busy();
    try {
      await navigator.locks.request(snapshotName,async () => {
        await removeSnapshot();
        saveConnection(null);
      });
      await present(null);
      state.textContent = 'Streaming catalog disconnected.';
    } catch {
      state.textContent = 'Could not remove the cached catalog. Try again.';
    } finally {
      applying = false;
      operation = undefined;
      keyField.value = '';
      busy();
      schedule();
      back.focus();
    }
  };

  open.disabled = true;
  navigator.locks.request(snapshotName,async () => {
    await present(await readSnapshot());
    await restoreDrive();
  }).catch(() => {}).finally(() => {
    open.disabled = false;
    busy();
    schedule();
  });
  window.addEventListener('online',() => { checkDriveSoon(); schedule(); });
  window.addEventListener('focus',() => checkDriveSoon());
  document.addEventListener('visibilitychange',() => {
    if (!document.hidden) schedule();
  });
  window.addEventListener('storage',event => {
    if ([attemptKey,null].includes(event.key)) schedule();
    if (event.key === connectionKey) {
      const before = readConnection(parseCatalogRecord(event.oldValue));
      const now = readConnection();
      if (before?.attemptedAt !== now?.attemptedAt ||
        String(before?.providers) !== String(now?.providers)) schedule();
      busy();
    }
    if (event.key === driveKey || event.key === null) {
      navigator.locks.request(snapshotName,restoreDrive).finally(() => { busy(); schedule(); });
    }
  });
}
