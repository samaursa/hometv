import {MAX_BATCH_BYTES, validateBatch} from './merge.js';

const folderName = 'HomeTV My List Sync';
// Drive clients can append copy counters, device names or conflict timestamps.
const batchName = /^(?:copy of )?hometv-(?:(watched|hidden)-)?([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})(?:[ ._(~-].*)?\.json$/i;
const maxBatchesPerPass = 256;
const maxBytesPerPass = 16 * 1024 * 1024;
export const syncFields = ['saved','watched','hidden'];

export async function openSyncFolder(parent, {create = true} = {}) {
  if (parent.kind !== 'directory') throw new TypeError('Choose a folder for HomeTV.');
  return parent.name === folderName ? parent : parent.getDirectoryHandle(folderName, {create});
}

async function decodeFile(file, expectedId) {
  if (!file.size || file.size > MAX_BATCH_BYTES) return null;
  // A file can disappear or change while it is being read. Let IO failures
  // propagate separately from invalid or incomplete JSON.
  const text = await file.text();
  try {
    const batch = validateBatch(JSON.parse(text));
    return batch.id === expectedId ? batch : null;
  } catch {
    return null;
  }
}

export async function readBatches(folder, knownIds) {
  const seen = Object.fromEntries(syncFields.map(field => [field,new Set(knownIds[field])]));
  const batches = Object.fromEntries(syncFields.map(field => [field,[]]));
  let count = 0;
  let bytes = 0;
  for await (const [name, handle] of folder.entries()) {
    if (handle.kind !== 'file') continue;
    const match = batchName.exec(name);
    if (!match) continue;
    const field = match[1]?.toLowerCase() ?? 'saved';
    const id = match[2].toLowerCase();
    if (seen[field].has(id)) continue;
    try {
      const file = await handle.getFile();
      const batch = await decodeFile(file, id);
      if (!batch) continue;
      batches[field].push(batch);
      seen[field].add(id);
      count++;
      bytes += file.size;
    } catch (error) {
      if (error.name === 'NotFoundError' || error.name === 'NotReadableError') continue;
      throw error;
    }
    if (count >= maxBatchesPerPass || bytes >= maxBytesPerPass) break;
  }
  return batches;
}

function sameContents(a, b) {
  if (a.changes.length !== b.changes.length) return false;
  const changes = new Map(b.changes.map(change => [change.id,change]));
  return a.changes.every(change => {
    const other = changes.get(change.id);
    if (!other) return false;
    if (change.add || other.add) return change.add === other.add;
    if (change.remove.length !== other.remove.length) return false;
    const tags = new Set(other.remove);
    return change.remove.every(tag => tags.has(tag));
  });
}

export async function publishBatch(folder, batch, field = 'saved') {
  if (!syncFields.includes(field)) throw new TypeError('Unknown HomeTV sync field.');
  validateBatch(batch);
  const bytes = new TextEncoder().encode(JSON.stringify(batch));
  if (bytes.byteLength > MAX_BATCH_BYTES) throw new RangeError('This HomeTV batch is too large.');
  // Never replace a pre-existing file, including partial files left by a
  // crashed writer or a cloud client. Repairs are immutable sibling files.
  for (let attempt = 0; attempt < 8; attempt++) {
    const suffix = attempt ? ' (repair ' + attempt + ')' : '';
    const name = 'hometv-' + (field === 'saved' ? '' : field + '-') + batch.id + suffix + '.json';
    let handle;
    try {
      handle = await folder.getFileHandle(name);
    } catch (error) {
      if (error.name !== 'NotFoundError') throw error;
    }
    if (handle) {
      const previous = await decodeFile(await handle.getFile(), batch.id);
      if (!previous) continue;
      if (!sameContents(previous,batch)) throw new Error('Two different HomeTV batches have the same identifier.');
      return;
    }
    handle = await folder.getFileHandle(name,{create:true});
    const writable = await handle.createWritable({mode:'exclusive'});
    try {
      // Another publisher may have created the same name between lookup and
      // create. Recheck under the exclusive writer before committing bytes.
      const current = await handle.getFile();
      if (current.size) {
        const previous = await decodeFile(current,batch.id);
        await writable.abort();
        if (!previous) continue;
        if (!sameContents(previous,batch)) throw new Error('Two different HomeTV batches have the same identifier.');
        return;
      }
      await writable.write(bytes);
      await writable.close();
      return;
    } catch (error) {
      await writable.abort().catch(() => {});
      throw error;
    }
  }
  throw new Error('HomeTV found too many incomplete copies of the same batch. The change is still pending.');
}

export async function folderPermission(handle, {request = false} = {}) {
  if (!handle) return 'denied';
  const options = {mode:'readwrite'};
  const state = await handle.queryPermission(options);
  return state === 'granted' || !request ? state : handle.requestPermission(options);
}

// FileSystemDirectoryHandle is structured-cloneable, including through IDB.
// Keeping an opaque handle preserves the user's selection without a path.
async function storedFolder(backend, access, operation) {
  const factory = backend === 'b'
    ? (await navigator.storageBuckets.open('drive-sync')).indexedDB
    : indexedDB;
  return new Promise((resolve,reject) => {
    const opening = factory.open('s',1);
    opening.onupgradeneeded = () => opening.result.createObjectStore('s');
    opening.onerror = () => reject(opening.error);
    opening.onsuccess = () => {
      const db = opening.result;
      db.onversionchange = () => db.close();
      let tx;
      try {
        tx = db.transaction('s',access);
        const request = operation(tx.objectStore('s'));
        tx.oncomplete = () => { db.close(); resolve(request.result ?? null); };
        tx.onabort = () => { db.close(); reject(tx.error ?? new Error('HomeTV could not store the folder selection.')); };
      } catch (error) {
        db.close();
        reject(error);
      }
    };
  });
}

const storageKey = 'hometv.sync.folderBackend';

function folderStorage(scope) {
  if (!['folder','catalog'].includes(scope)) throw new TypeError('Unknown HomeTV folder scope.');
  return {key:scope === 'folder' ? storageKey : 'hometv.catalog.folderBackend',record:scope};
}

export async function loadFolder(scope = 'folder') {
  const {key,record} = folderStorage(scope);
  const selected = localStorage.getItem(key);
  if (!selected) return null;
  return storedFolder(selected,'readonly',store => store.get(record));
}

export async function saveFolder(handle, scope = 'folder') {
  const {key,record} = folderStorage(scope);
  if (!handle) {
    const selected = localStorage.getItem(key);
    if (selected) await storedFolder(selected,'readwrite',store => store.delete(record));
    localStorage.removeItem(key);
    return;
  }
  let backend = 'd';
  if (navigator.storageBuckets) {
    try {
      await storedFolder('b','readwrite',store => store.put(handle,record));
      backend = 'b';
    } catch {
      // Default IndexedDB remains available when a named bucket can't be used.
    }
  }
  if (backend === 'd') await storedFolder('d','readwrite',store => store.put(handle,record));
  // Pin the successful backend to avoid reopening an older folder if another
  // storage backend temporarily becomes available or unavailable.
  localStorage.setItem(key,backend);
}
