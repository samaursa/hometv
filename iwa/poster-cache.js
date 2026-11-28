// Persistent cover data is separate from the small records scanned during eviction.
const day = 24 * 60 * 60 * 1000;
// Refresh old 345px thumbnails in place, retaining their pixels as an offline fallback.
const artworkVersion = 2;
const posterLifetime = 90 * day;
const missLifetime = 7 * day;
const retryDelay = 60 * 1000;
const byteLimit = 75 * 1024 * 1024;
const recordLimit = 2000;
const memoryByteLimit = 8 * 1024 * 1024;
const memoryRecordLimit = 160;
const memory = new Map();
const pending = new Map();
const failed = new Map();
let memoryBytes = 0;
let connection;
let retryDatabaseAt = 0;

function database() {
  if (connection) return connection;
  if (Date.now() < retryDatabaseAt) return Promise.resolve(null);
  connection = new Promise((resolve, reject) => {
    const request = indexedDB.open('HomeTV-poster-cache', 1);
    let blocked = false;
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('records', {keyPath: 'id'}).createIndex('by-date', 'savedAt');
      db.createObjectStore('images');
      db.createObjectStore('totals');
    };
    request.onblocked = () => {
      blocked = true;
      reject(new Error('Database upgrade is blocked'));
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      if (blocked) {
        db.close();
        return;
      }
      db.onversionchange = () => { db.close(); connection = undefined; };
      db.onclose = () => { connection = undefined; };
      resolve(db);
    };
  }).catch(() => {
    connection = undefined;
    retryDatabaseAt = Date.now() + retryDelay;
    return null;
  });
  return connection;
}

function read(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function readDisk(db, id) {
  const tx = db.transaction(['records', 'images'], 'readonly');
  const record = await read(tx.objectStore('records').get(id));
  if (!record) return null;
  const blob = record.hasImage ? await read(tx.objectStore('images').get(id)) : null;
  if (record.hasImage && !(blob instanceof Blob)) return null;
  return {blob, expires: record.artworkVersion === artworkVersion ? record.expires : 0};
}

function writeDisk(db, id, entry, savedAt) {
  const size = entry.blob?.size ?? 0;
  if (size > byteLimit) return;
  const tx = db.transaction(['records', 'images', 'totals'], 'readwrite');
  const records = tx.objectStore('records');
  const images = tx.objectStore('images');
  const totals = tx.objectStore('totals');
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('Cache write aborted'));
    const old = records.get(id);
    const usage = totals.get('usage');
    // IndexedDB runs requests in insertion order within one transaction.
    usage.onsuccess = () => {
      if (old.result && old.result.savedAt > savedAt) return;
      const stats = usage.result ?? {bytes: 0, count: 0};
      stats.bytes += size - (old.result?.size ?? 0);
      if (!old.result) stats.count++;
      records.put({id, size, savedAt, expires: entry.expires, hasImage: entry.blob !== null, artworkVersion});
      if (entry.blob) images.put(entry.blob, id);
      else images.delete(id);
      if (stats.bytes <= byteLimit && stats.count <= recordLimit) {
        totals.put(stats, 'usage');
        return;
      }
      const oldest = records.index('by-date').openCursor();
      oldest.onsuccess = () => {
        const cursor = oldest.result;
        if (!cursor || (stats.bytes <= byteLimit && stats.count <= recordLimit)) {
          totals.put(stats, 'usage');
          return;
        }
        if (cursor.primaryKey !== id) {
          stats.bytes -= cursor.value.size;
          stats.count--;
          images.delete(cursor.primaryKey);
          cursor.delete();
        }
        cursor.continue();
      };
    };
  });
}

// Some installed IWAs can use their private filesystem even when IndexedDB fails.
// No file picker or access to user files is required for this directory.
const directoryName = 'hometv-posters-v1';
const indexName = 'sizes.json';
// Keep existing portrait keys intact so an upgrade preserves offline artwork.
const imdbId = /^tt\d+$/;
const idPattern = /^(?:backdrop-)?tt\d+$/;
let writeQueue = Promise.resolve();

async function posterDirectory(create = false) {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(directoryName, {create});
}

async function readPrivateFile(id) {
  const directory = await posterDirectory();
  const handle = await directory.getFileHandle(id);
  const file = await handle.getFile();
  const start = new Uint8Array(await file.slice(0, 512).arrayBuffer());
  const end = start.indexOf(10);
  if (end < 0) return null;
  const header = JSON.parse(new TextDecoder().decode(start.subarray(0, end)));
  if (!Number.isFinite(header.expires) || typeof header.type !== 'string') return null;
  const blob = header.hasImage ? file.slice(end + 1, file.size, header.type) : null;
  return {expires: header.artworkVersion === artworkVersion ? header.expires : 0, blob};
}

async function replaceFile(directory, name, data) {
  const handle = await directory.getFileHandle(name, {create: true});
  const writable = await handle.createWritable();
  try {
    await writable.write(data);
    await writable.close();
  } catch (error) {
    await writable.abort().catch(() => {});
    throw error;
  }
}

async function sizeIndex(directory) {
  try {
    const handle = await directory.getFileHandle(indexName);
    const rows = JSON.parse(await (await handle.getFile()).text());
    if (Array.isArray(rows) && rows.every(row => Array.isArray(row)
      && idPattern.test(row[0]) && Number.isSafeInteger(row[1]) && row[1] >= 0
      && Number.isFinite(row[2]))) return rows;
  } catch {
    // The directory is new, or an interrupted write invalidated the index.
  }
  const rows = [];
  for await (const [name, handle] of directory.entries()) {
    if (handle.kind !== 'file' || !idPattern.test(name)) continue;
    const file = await handle.getFile();
    rows.push([name, file.size, file.lastModified]);
  }
  return rows;
}

async function savePrivateFile(id, entry, savedAt) {
  const header = JSON.stringify({expires: entry.expires, hasImage: !!entry.blob, type: entry.blob?.type ?? '', artworkVersion});
  const line = new TextEncoder().encode(header + '\n');
  if (line.length > 512) return;
  const data = new Blob(entry.blob ? [line, entry.blob] : [line]);
  if (data.size > byteLimit) return;
  const directory = await posterDirectory(true);
  const previous = await sizeIndex(directory);
  const old = previous.find(row => row[0] === id);
  if (old && old[2] > savedAt) return;
  const rows = previous.filter(row => row[0] !== id).sort((a,b) => a[2] - b[2]);
  let bytes = rows.reduce((total, row) => total + row[1], data.size);
  // Invalidate first. A crash after any mutation forces a metadata-only scan on the next write.
  try {
    await directory.removeEntry(indexName);
  } catch (error) {
    if (error.name !== 'NotFoundError') throw error;
  }
  while (rows.length + 1 > recordLimit || bytes > byteLimit) {
    const [name, size] = rows.shift();
    await directory.removeEntry(name);
    bytes -= size;
  }
  await replaceFile(directory, id, data);
  rows.push([id, data.size, savedAt]);
  await replaceFile(directory, indexName, JSON.stringify(rows));
}

function writePrivateFile(id, entry, savedAt) {
  const save = () => savePrivateFile(id, entry, savedAt);
  // Web Locks coordinate all HomeTV windows sharing this storage partition.
  if (navigator.locks) return navigator.locks.request(directoryName, save);
  writeQueue = writeQueue.catch(() => {}).then(save);
  return writeQueue;
}

function remember(id, entry) {
  const old = memory.get(id);
  if (old) {
    memory.delete(id);
    memoryBytes -= old.blob?.size ?? 0;
  }
  const size = entry.blob?.size ?? 0;
  if (size > memoryByteLimit) return;
  memory.set(id, entry);
  memoryBytes += size;
  while (memoryBytes > memoryByteLimit || memory.size > memoryRecordLimit) {
    const oldest = memory.keys().next().value;
    memoryBytes -= memory.get(oldest).blob?.size ?? 0;
    memory.delete(oldest);
  }
}

async function getOrLoad(id, load) {
  let entry = memory.get(id);
  if (entry && entry.expires > Date.now()) return entry.blob;
  let db = await database();
  if (db) {
    try {
      const stored = await readDisk(db, id);
      if (stored) entry = stored;
    } catch {
      db = null;
    }
  }
  if (!entry || entry.expires <= Date.now()) {
    try {
      const stored = await readPrivateFile(id);
      if (stored && (!entry || stored.expires > entry.expires)) entry = stored;
    } catch {
      // An absent file or unavailable private filesystem can fall through to load().
    }
  }
  if (entry && entry.expires > Date.now()) {
    remember(id, entry);
    return entry.blob;
  }
  const savedAt = Date.now();
  if ((failed.get(id) ?? 0) > savedAt) return entry?.blob ?? null;
  failed.delete(id);
  let blob;
  try {
    blob = await load();
    if (blob !== null && !(blob instanceof Blob)) throw new TypeError('Expected poster Blob');
  } catch {
    const fallback = entry?.blob ?? null;
    failed.set(id, Date.now() + retryDelay);
    if (failed.size > memoryRecordLimit) failed.delete(failed.keys().next().value);
    return fallback;
  }
  entry = {blob, expires: Date.now() + (blob ? posterLifetime : missLifetime)};
  remember(id, entry);
  if (db) {
    try {
      await writeDisk(db, id, entry, savedAt);
      return blob;
    } catch {
      // A failed IDB transaction leaves its previous state intact.
    }
  }
  try {
    await writePrivateFile(id, entry, savedAt);
  } catch {
    // Both durable stores can be denied. Keep the current-session memory cache.
  }
  return blob;
}

/** load() must return null only for a confirmed missing cover and throw on temporary failure. */
function getArtwork(id, load) {
  if (!pending.has(id)) {
    const task = getOrLoad(id, load).finally(() => pending.delete(id));
    pending.set(id, task);
  }
  return pending.get(id);
}

export function getPoster(id, load) {
  return typeof id === 'string' && imdbId.test(id) ? getArtwork(id,load) : Promise.resolve(null);
}

export function getBackdrop(id, load) {
  return typeof id === 'string' && imdbId.test(id) ? getArtwork('backdrop-' + id,load) : Promise.resolve(null);
}
