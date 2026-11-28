import {openSyncFolder, readBatches, publishBatch, loadFolder, saveFolder, folderPermission, syncFields} from './folder.js';

export function setupAutoSync(pref) {
  const connect = document.getElementById('sync-connect');
  const disconnect = document.getElementById('sync-disconnect');
  const status = document.getElementById('sync-status');
  let folder;
  let activeLink;
  let busy = false;
  let changing = false;
  let remembered = true;
  let timer;

  function display(message) {
    const linked = pref.syncInfo();
    connect.hidden = !!linked && !!activeLink;
    connect.textContent = linked ? 'Reconnect Drive folder' : 'Connect Google Drive folder';
    disconnect.hidden = !linked;
    connect.disabled = disconnect.disabled = changing;
    status.textContent = message;
  }

  function marker(link) { return 'device-' + link + '.link'; }

  async function check(target, link) {
    if (await folderPermission(target) !== 'granted') throw Error('Folder permission is needed.');
    await target.getFileHandle(marker(link));
  }

  function schedule(delay = 200) {
    clearTimeout(timer);
    timer = setTimeout(run,delay);
  }

  async function run() {
    if (busy || changing || !activeLink || !folder) return;
    busy = true;
    const target = folder;
    const link = activeLink;
    try {
      await check(target,link);
      const info = pref.syncInfo();
      if (info?.link !== link) { activeLink = null; display('Reconnect the shared Drive folder.'); return; }
      const known = Object.fromEntries(syncFields.map(field => [field,pref.syncInfo(field)?.batches.map(batch => batch.id)]));
      const updates = await readBatches(target,known);
      await pref.integrateSync(link,updates);
      for (const field of syncFields) {
        const after = pref.syncInfo(field);
        if (after?.link !== link) return;
        const pending = new Set(after.pending);
        const written = [];
        try {
          for (const batch of after.batches) {
            if (pending.has(batch.id)) { await publishBatch(target,batch,field); written.push(batch.id); }
          }
        } finally {
          if (written.length) await pref.acknowledge(link,written,field);
        }
      }
      display('Automatic sync is on · My List, watched and hidden · Checked at ' + new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}) + (remembered ? '' : ' · Select this folder again after restarting.'));
    } catch (error) {
      if (['NotAllowedError','SecurityError'].includes(error.name) || error.message === 'Folder permission is needed.') {
        activeLink = null;
        display('Reconnect to allow folder access. Edits are queued on this device.');
      } else {
        display('Waiting for the shared folder. HomeTV will retry automatically. ' + error.message);
      }
    } finally {
      busy = false;
      if (activeLink) schedule(10000);
    }
  }

  connect.onclick = async () => {
    if (changing || busy) return;
    changing = true;
    display('Choose the same shared Google Drive folder on each device.');
    try {
      const info = pref.syncInfo();
      let target;
      if (folder && info && await folderPermission(folder,{request:true}) === 'granted') {
        target = folder;
      } else {
        const parent = await window.showDirectoryPicker({id:'hometv-shared-list',mode:'readwrite'});
        target = await openSyncFolder(parent);
      }
      const link = info?.link ?? crypto.randomUUID();
      if (info) {
        await check(target,link);
      } else {
        const history = Object.fromEntries(syncFields.map(field => [field,[]]));
        const seen = Object.fromEntries(syncFields.map(field => [field,new Set()]));
        let size = 0;
        for (;;) {
          const incoming = await readBatches(target,seen);
          if (!syncFields.some(field => incoming[field].length)) break;
          size += JSON.stringify(incoming).length;
          if (size > 4000000) throw Error('This shared history exceeds local storage capacity.');
          for (const field of syncFields) {
            for (const batch of incoming[field]) { history[field].push(batch); seen[field].add(batch.id); }
          }
        }
        await target.getFileHandle(marker(link),{create:true});
        await pref.integrateSync(link,history,true);
      }
      folder = target;
      activeLink = link;
      remembered = await saveFolder(target).then(()=>true,()=>false);
      display('Connected. Checking shared changes…');
    } catch(error) {
      activeLink = null;
      folder = null;
      display(error.name === 'AbortError' ? 'Folder selection canceled.' :
        error.name === 'NotFoundError' ? 'Choose the previously connected folder. Its device marker was not found.' : 'Could not connect. ' + error.message);
    } finally {
      changing = false;
      connect.disabled = disconnect.disabled = false;
      schedule();
    }
  };

  disconnect.onclick = async () => {
    if (busy || changing) return;
    const link = pref.syncInfo()?.link;
    if (!link) return;
    const queued = syncFields.reduce((count,field) => count + (pref.syncInfo(field)?.pending.length ?? 0),0);
    const warning = queued ? ' ' + queued + ' pending change batches will not be sent to this folder.' : '';
    if (!window.confirm('Disconnect automatic sync on this device? Your current My List, watched and hidden titles will stay here.' + warning)) return;
    changing = true;
    try {
      await pref.disconnectSync(link);
      folder = activeLink = null;
      await saveFolder(null).catch(()=>{});
      display('Automatic sync is off.');
    } catch(error) { display(error.message); }
    finally { changing = false; connect.disabled = disconnect.disabled = false; }
  };

  window.addEventListener('hometv-preferences', () => {
    if (activeLink && !busy && !changing) schedule();
  });
  window.addEventListener('focus', () => schedule());
  window.addEventListener('online', () => schedule());
  const linked = pref.syncInfo();
  if (linked) {
    changing = true;
    display('Reconnecting to the shared folder…');
    loadFolder().then(async handle => {
      folder = handle;
      if (handle) {
        await check(handle,linked.link);
        activeLink = linked.link;
      }
    }).catch(()=>{}).finally(()=>{
      changing = false;
      display(activeLink ? 'Automatic sync is on.' : 'Reconnect the shared Drive folder. Local edits will be queued.');
      schedule();
    });
  } else display('Connect the same Google Drive folder on each device to sync My List, watched and hidden titles.');
}
