import {folderPermission} from './folder.js';

const revisionKey = 'hometv.drive.connectionRevision';
const syncSubfolders = new Set(['HomeTV Streaming Catalog','HomeTV My List Sync']);

export function setupDriveSync(titleSync,catalogSync) {
  const status = [
    document.getElementById('sync-status'),
    document.getElementById('catalog-drive-status'),
  ];
  let connecting = false;
  let retryFolder;
  let chooseAgain = false;

  async function connect() {
    if (connecting) return;
    connecting = true;
    let target;
    let titleConnected = false;
    try {
      const remembered = retryFolder ?? catalogSync.currentFolder();
      if (!chooseAgain && remembered && !syncSubfolders.has(remembered.name)) {
        if (await folderPermission(remembered,{request:true}) !== 'granted') {
          chooseAgain = true;
          throw Error('Folder permission was denied. Choose the HomeTv folder again.');
        }
        target = remembered;
      } else {
        target = await window.showDirectoryPicker({id:'hometv-drive',mode:'readwrite'});
        if (syncSubfolders.has(target.name)) throw Error('Choose the parent HomeTv folder.');
        if (await folderPermission(target,{request:true}) !== 'granted') throw Error('Folder permission was denied.');
      }
      chooseAgain = false;
      retryFolder = target;
      await navigator.locks.request(revisionKey,async () => {
        const rememberedTitles = await titleSync.connectFolder(target);
        titleConnected = true;
        const rememberedCatalog = await catalogSync.connectFolder(target);
        if (rememberedTitles && rememberedCatalog) {
          localStorage.setItem(revisionKey,crypto.randomUUID());
        }
      });
      retryFolder = undefined;
    } catch (error) {
      if (error.name === 'AbortError') return;
      if (!titleConnected && error.name === 'NotFoundError') {
        chooseAgain = true;
        retryFolder = undefined;
        for (const element of status) element.textContent = 'Choose the HomeTv folder used for your existing title sync.';
      } else if (titleConnected) {
        status[1].textContent = 'Title sync was connected. Catalog setup could not finish. Reconnect to retry.';
      } else {
        for (const element of status) element.textContent = 'Could not connect Drive. ' + error.message;
      }
    } finally {
      connecting = false;
    }
  }

  for (const id of ['sync-connect','catalog-drive-connect']) document.getElementById(id).onclick = connect;
  window.addEventListener('storage',event => {
    if (event.key !== revisionKey) return;
    titleSync.restoreFolder();
    catalogSync.restoreFolder().catch(() => {});
  });
}
