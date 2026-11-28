const folderName = 'HomeTV Streaming Catalog';
const catalogName = 'catalog-ca-v1.json';
const catalogCopy = /^(?:copy of )?catalog-ca-v1(?:[ ._(~-].*)?\.json$/i;
const maxBytes = 32 * 1024 * 1024;
const maxCandidates = 256;
const providers = ['netflix','prime','disney'];
const validProviders = values => Array.isArray(values) && values.length > 0 &&
  new Set(values).size === values.length && values.every(value => providers.includes(value));

export function isCatalogSnapshot(snapshot) {
  if (!snapshot || !Number.isFinite(snapshot.fetchedAt) || snapshot.fetchedAt < 0
    || snapshot.fetchedAt > Date.now() + 2 * 60 * 1000
    || !validProviders(snapshot.providers) || !Array.isArray(snapshot.titles)) return false;
  const ids = new Set();
  const imdbIds = new Set();
  return snapshot.titles.every(title => {
    if (!title || !Number.isSafeInteger(title.watchmodeId) || title.watchmodeId <= 0 || ids.has(title.watchmodeId)
      || !(title.imdbId === null || (typeof title.imdbId === 'string' && /^tt\d{7,12}$/.test(title.imdbId) && !imdbIds.has(title.imdbId)))
      || typeof title.name !== 'string' || !title.name.trim()
      || !(title.year === null || (Number.isInteger(title.year) && title.year >= 1800 && title.year <= 2200))
      || !['movie','tv'].includes(title.kind) || !validProviders(title.providers)
      || !title.providers.every(provider => snapshot.providers.includes(provider))) return false;
    ids.add(title.watchmodeId);
    if (title.imdbId) imdbIds.add(title.imdbId);
    return true;
  });
}

async function catalogFolder(parent, create) {
  if (!parent || parent.kind !== 'directory') throw new TypeError('Choose a folder for HomeTV.');
  return parent.name === folderName ? parent : parent.getDirectoryHandle(folderName,{create});
}

// Keep the shared document independent of local connection records and API keys.
function plainSnapshot(snapshot) {
  if (!isCatalogSnapshot(snapshot)) {
    throw new Error('The shared streaming catalog is malformed.');
  }
  return {
    fetchedAt:snapshot.fetchedAt,
    providers:[...snapshot.providers],
    titles:snapshot.titles.map(title => ({watchmodeId:title.watchmodeId,imdbId:title.imdbId,name:title.name,
      year:title.year,kind:title.kind,providers:[...title.providers]})),
  };
}

async function decodeCatalog(handle) {
  const file = await handle.getFile();
  if (!file.size || file.size > maxBytes) throw new Error('The shared streaming catalog is empty or too large.');
  const envelope = JSON.parse(await file.text());
  if (!envelope || envelope.schema !== 1 || !envelope.snapshot
    || Object.keys(envelope).some(key => !['schema','snapshot'].includes(key))) {
    throw new Error('The shared streaming catalog format is unsupported.');
  }
  return plainSnapshot(envelope.snapshot);
}

async function newestCatalog(folder) {
  let newest = null;
  let count = 0;
  for await (const [name,handle] of folder.entries()) {
    if (handle.kind !== 'file' || !catalogCopy.test(name)) continue;
    if (++count > maxCandidates) throw new Error('The shared streaming catalog has too many conflict copies.');
    try {
      const snapshot = await decodeCatalog(handle);
      if (!newest || snapshot.fetchedAt > newest.fetchedAt) newest = snapshot;
    } catch (error) {
      if (error.name === 'NotFoundError' || error instanceof SyntaxError
        || error.message.startsWith('The shared streaming catalog')) continue;
      throw error;
    }
  }
  return newest;
}

export async function readDriveCatalog(parent) {
  let folder;
  try { folder = await catalogFolder(parent,false); }
  catch (error) {
    if (error.name === 'NotFoundError') return null;
    throw error;
  }
  return newestCatalog(folder);
}

// The caller serializes local operations with a Web Lock. Exclusive file writes
// commit on close, but neither mechanism is a distributed Drive lock. Conflict
// copies are read above because other devices can publish concurrently.
export async function publishDriveCatalog(parent, snapshot) {
  const clean = plainSnapshot(snapshot);
  const bytes = new TextEncoder().encode(JSON.stringify({schema:1,snapshot:clean}));
  if (bytes.byteLength > maxBytes) throw new RangeError('The shared streaming catalog is too large.');
  const folder = await catalogFolder(parent,true);
  const previous = await newestCatalog(folder);
  if (previous && previous.fetchedAt >= clean.fetchedAt) return false;
  const handle = await folder.getFileHandle(catalogName,{create:true});
  const writer = await handle.createWritable({mode:'exclusive'});
  try {
    // Recheck after obtaining the local exclusive writer. Other devices remain
    // eventually consistent and can still produce a Drive conflict copy.
    const current = await newestCatalog(folder);
    if (current && current.fetchedAt >= clean.fetchedAt) {
      await writer.abort();
      return false;
    }
    await writer.write(bytes);
    await writer.close();
    return true;
  } catch (error) {
    await writer.abort().catch(() => {});
    throw error;
  }
}
