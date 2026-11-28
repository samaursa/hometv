import {materialize,createBatch,MAX_BATCH_CHANGES} from './merge.js';
const storageKey = 'hometv.titlePreferences.v1';
const fields = ['watched', 'hidden', 'saved'];

function syncLane(sync, field) {
  return field === 'saved' ? (sync?.batches ? sync : undefined) : sync?.titleFlags?.[field];
}

function setSyncLane(sync, field, lane) {
  if (field === 'saved') Object.assign(sync,lane);
  else (sync.titleFlags ??= {})[field] = lane;
}

function queueBatch(lane, observed, changes) {
  const batch = createBatch(observed,changes);
  if (!batch) return;
  lane.batches.push(batch);
  lane.pending.push(batch.id);
}

function seedLane(lane, observed, localIds) {
  let changes = new Map();
  for (const id of localIds) {
    if (observed.has(id)) continue;
    changes.set(id,true);
    if (changes.size === MAX_BATCH_CHANGES) {
      queueBatch(lane,observed,changes);
      changes = new Map();
    }
  }
  if (changes.size) queueBatch(lane,observed,changes);
}

function readPreferences() {
  let stored;
  try {
    stored = JSON.parse(localStorage.getItem(storageKey));
  } catch {
    // An unavailable store still allows the library and title menus to open.
  }
  const state = {};
  for (const field of fields) {
    const ids = stored?.[field];
    state[field] = new Set(Array.isArray(ids)
      ? ids.filter(id => typeof id === 'string' && /^tt\d+$/.test(id))
      : []);
  }
  state.sync = stored?.sync ?? null;
  return state;
}

export function setupPreferences({catalog, onChange}) {
  let state = readPreferences();
  let sourceButton;
  let restoreFocus;
  let saving = false;
  const dialog = document.createElement('dialog');
  dialog.className = 'pref-dialog';
  dialog.setAttribute('aria-labelledby', 'pref-heading');
  const heading = document.createElement('h2');
  heading.id = 'pref-heading';
  heading.className = 'pref-heading';
  const actions = document.createElement('div');
  actions.className = 'pref-actions';
  const note = document.createElement('p');
  note.className = 'pref-note';
  note.setAttribute('role', 'status');
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'pref-close';
  close.textContent = 'Back';
  close.addEventListener('click', closeActions);
  dialog.append(heading, actions, note, close);
  document.body.append(dialog);

  function persist(next, redraw = true) {
    const record = Object.fromEntries(fields.map(name => [name, [...next[name]]]));
    if (next.sync) record.sync = next.sync;
    localStorage.setItem(storageKey, JSON.stringify(record));
    state = next;
    if (redraw) onChange();
    window.dispatchEvent(new Event('hometv-preferences'));
  }

  function recordChange(next, field, changes) {
    if (!next.sync) return;
    let lane = syncLane(next.sync,field);
    if (!lane) {
      lane = {batches:[],pending:[]};
      seedLane(lane,new Map(),next[field]);
      setSyncLane(next.sync,field,lane);
    }
    queueBatch(lane,materialize(lane.batches),changes);
  }

  const edit = action => navigator.locks.request(storageKey, () => action(readPreferences()));

  async function setFlag(field, id, requested) {
    if (!fields.includes(field) || typeof id !== 'string' || !/^tt\d+$/.test(id)) return null;
    try {
      return await edit(next => {
        const enabled = requested ?? !next[field].has(id);
        recordChange(next,field,new Map([[id,enabled]]));
        if (enabled) next[field].add(id);
        else next[field].delete(id);
        persist(next);
        return enabled;
      });
    } catch {
      note.textContent = 'HomeTV could not save this change on this device.';
      return null;
    }
  }

  function mergeSaved(ids) {
    return edit(next => {
      const known = new Set(catalog.map(item => item.imdbId));
      const result = {added: 0, existing: 0, unsupported: 0};
      const changes = new Map();
      for (const id of new Set(ids)) {
        if (!known.has(id)) result.unsupported++;
        else if (next.saved.has(id)) result.existing++;
        else {
          next.saved.add(id);
          changes.set(id,true);
          result.added++;
        }
      }
      if (changes.size) {
        recordChange(next,'saved',changes);
        persist(next);
      }
      return result;
    });
  }

  function integrateSync(link, updates, firstLink = false) {
    return edit(next => {
      if (firstLink ? next.sync : next.sync?.link !== link) throw Error('Sync folder changed.');
      next.sync ??= {link};
      let changed = false;
      let updated = false;
      for (const field of fields) {
        const incoming = updates[field];
        const existingLane = syncLane(next.sync,field);
        if (existingLane && !incoming.length) continue;
        const previous = existingLane?.batches ?? [];
        const combined = new Map(previous.map(batch => [batch.id,batch]));
        for (const batch of incoming) {
          const existing = combined.get(batch.id);
          if (existing && JSON.stringify(existing) !== JSON.stringify(batch)) throw Error('Conflicting batch identifiers.');
          combined.set(batch.id,batch);
        }
        if (existingLane && combined.size === previous.length) continue;
        const lane = {batches:[...combined.values()],pending:existingLane?.pending ?? []};
        const live = materialize(lane.batches);
        if (!existingLane) seedLane(lane,live,next[field]);
        setSyncLane(next.sync,field,lane);
        const merged = new Set(materialize(lane.batches).keys());
        changed ||= merged.size !== next[field].size || [...merged].some(id => !next[field].has(id));
        next[field] = merged;
        updated = true;
      }
      if (updated) persist(next,changed);
    });
  }

  function acknowledge(link, ids, field = 'saved') {
    return edit(next => {
      if (next.sync?.link !== link) return;
      const lane = syncLane(next.sync,field);
      if (!lane) return;
      const done = new Set(ids);
      const left = lane.pending.filter(id=>!done.has(id));
      if (left.length === lane.pending.length) return;
      lane.pending = left;
      persist(next,false);
    });
  }

  function disconnectSync(link) {
    return edit(next => {
      if (!next.sync || next.sync.link !== link) return;

      delete next.sync;
      persist(next,false);
    });
  }


  function addAction(label, listener) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pref-row';
    button.textContent = label;
    button.addEventListener('click', listener);
    actions.append(button);
    return button;
  }

  function closeActions() {
    dialog.close();
    if (sourceButton?.getClientRects().length) sourceButton.focus();
    else restoreFocus?.();
  }

  function showActions(item, trigger, returnFocus, onFeature) {
    if (dialog.open || saving) return;
    sourceButton = trigger;
    restoreFocus = returnFocus;
    heading.textContent = item.name;
    actions.replaceChildren();
    note.textContent = '';
    const id = item.imdbId;
    const options = [
      ['saved', 'Add to My List', 'Remove from My List'],
      ['watched', 'Already watched', 'Mark as unwatched'],
      ['hidden', 'Don’t show again', 'Show this title again'],
    ];
    for (const [field, add, remove] of id ? options : []) {
      const enabled = state[field].has(id);
      addAction(enabled ? remove : add, async () => {
        if (saving) return;
        saving = true;
        try {
          if (await setFlag(field, id, !enabled) !== null && dialog.open) closeActions();
        } finally {
          saving = false;
        }
      });
    }
    if (onFeature) addAction('Set as featured', () => {
      if (saving) return;
      closeActions();
      onFeature();
    });
    dialog.showModal();
    (actions.firstElementChild || close).focus();
  }

  dialog.addEventListener('keydown', event => {
    event.stopPropagation();
    if (['Escape', 'BrowserBack', 'GoBack'].includes(event.key) || (event.altKey && event.key === 'ArrowLeft')) {
      event.preventDefault();
      if (!saving) closeActions();
      return;
    }
    const direction = {ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1}[event.key];
    if (!direction) return;
    event.preventDefault();
    const buttons = [...dialog.querySelectorAll('button')];
    const index = buttons.indexOf(document.activeElement);
    buttons[Math.max(0, Math.min(index + direction, buttons.length - 1))].focus();
  });
  window.addEventListener('storage', event => {
    if (event.key !== storageKey && event.key !== null) return;
    state = readPreferences();
    onChange();
    if (dialog.open) closeActions();
  });
  return {
    isHidden: id => state.hidden.has(id),
    isWatched: id => state.watched.has(id),
    isSaved: id => state.saved.has(id),
    savedIds: () => [...readPreferences().saved],
    hiddenIds: () => [...state.hidden],
    trackedIds: () => [...new Set([...state.hidden,...state.saved,...state.watched])],
    syncInfo: (field = 'saved') => {
      const sync = readPreferences().sync;
      if (!sync) return null;
      const lane = syncLane(sync,field);
      return {link:sync.link,batches:lane?.batches ?? [],pending:lane?.pending ?? []};
    },
    integrateSync, acknowledge, disconnectSync,
    mergeSaved,
    showActions, toggleFlag:setFlag,
  };
}
