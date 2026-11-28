export const MAX_BATCH_BYTES = 8 * 1024 * 1024;
export const MAX_BATCH_CHANGES = 50000;
const batchId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const titleId = /^tt\d{1,16}$/;

function isBatchId(value) {
  return typeof value === 'string' && batchId.test(value);
}

function isTitleId(value) {
  return typeof value === 'string' && titleId.test(value);
}

export function validateBatch(batch) {
  if (batch?.version !== 1 || !isBatchId(batch.id) || !Array.isArray(batch.changes)
      || !batch.changes.length || batch.changes.length > MAX_BATCH_CHANGES) {
    throw new TypeError('Invalid HomeTV sync batch.');
  }
  const seen = new Set();
  let tagCount = 0;
  for (const change of batch.changes) {
    if (!isTitleId(change?.id) || seen.has(change.id)) {
      throw new TypeError('Invalid or repeated title in HomeTV sync batch.');
    }
    seen.add(change.id);
    if (Object.hasOwn(change, 'add')) {
      if (change.add !== true || Object.hasOwn(change, 'remove')) {
        throw new TypeError('Invalid HomeTV add operation.');
      }
      continue;
    }
    const tags = change.remove;
    if (!Array.isArray(tags) || !tags.length) throw new TypeError('Missing observed add identifiers.');
    tagCount += tags.length;
    if (tagCount * 36 > MAX_BATCH_BYTES || tags.some(tag => !isBatchId(tag) || tag === batch.id)
        || new Set(tags).size !== tags.length) throw new TypeError('Invalid observed add identifiers.');
  }
  if (new TextEncoder().encode(JSON.stringify(batch)).byteLength > MAX_BATCH_BYTES) {
    throw new RangeError('HomeTV sync batch is too large.');
  }
  return batch;
}

// Compare operation meaning, independent of row order, property order, or tag order.
function canonicalChanges(batch) {
  return JSON.stringify(batch.changes.map(change =>
    [change.id, change.add === true ? true : [...change.remove].sort()]
  ).sort(([a], [b]) => a.localeCompare(b)));
}

function tagsFor(index, id) {
  if (!index.has(id)) index.set(id, new Set());
  return index.get(id);
}

// Replay the full batch history. Removals can arrive before the additions they observed.
export function materialize(batches) {
  const seen = new Map();
  const live = new Map();
  const removed = new Map();
  for (const batch of batches) {
    validateBatch(batch);
    const previous = seen.get(batch.id);
    if (previous) {
      if (canonicalChanges(previous) !== canonicalChanges(batch)) {
        throw new TypeError('Two different HomeTV sync batches have the same identifier.');
      }
      continue;
    }
    seen.set(batch.id, batch);
    for (const change of batch.changes) {
      if (change.add === true) tagsFor(live, change.id).add(batch.id);
      else {
        const tags = tagsFor(removed, change.id);
        for (const tag of change.remove) tags.add(tag);
      }
    }
  }
  for (const [id, tags] of removed) {
    const current = live.get(id);
    if (!current) continue;
    for (const tag of tags) current.delete(tag);
    if (!current.size) live.delete(id);
  }
  return live;
}

// Capture observed tags when the user changes membership, including while offline.
export function createBatch(beforeState, desired) {
  if (!(beforeState instanceof Map) || !(desired instanceof Map)) {
    throw new TypeError('Expected a title state map and a membership change map.');
  }
  const changes = [];
  for (const [id, saved] of desired) {
    if (!isTitleId(id) || typeof saved !== 'boolean') throw new TypeError('Invalid membership change.');
    const observed = beforeState.get(id);
    if (saved && !observed?.size) changes.push({id, add: true});
    else if (!saved && observed?.size) changes.push({id, remove: [...observed].sort()});
  }
  if (!changes.length) return null;
  const batch = validateBatch({version: 1, id: crypto.randomUUID(), changes});
  for (const change of changes) {
    if (change.remove) Object.freeze(change.remove);
    Object.freeze(change);
  }
  Object.freeze(changes);
  return Object.freeze(batch);
}
