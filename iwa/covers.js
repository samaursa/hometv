import {getBackdrop,getPoster} from './poster-cache.js';

const pending = new Set();
let active = 0;

async function download(url, backdrop) {
  const response = await fetch(url, {
    credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(backdrop ? 5000 : 10000)
  });
  if (response.status === 404 || response.status === 410) return null;
  if (!response.ok || !response.headers.get('content-type')?.startsWith('image/')) {
    throw new Error('Artwork unavailable');
  }
  const blob = await response.blob();
  if (!blob.size || blob.size > 5 * 1024 * 1024) throw new Error('Unsupported artwork size');
  const bitmap = await createImageBitmap(blob);
  try {
    if (backdrop && bitmap.width / bitmap.height < 1.45) return null;
    // Keep enough source detail for a large TV card, including high-DPI displays.
    const width = Math.min(780, bitmap.width);
    const height = Math.round(width * bitmap.height / bitmap.width);
    if (!width || !height || height > 1500) throw new Error('Unsupported artwork dimensions');
    const thumb = new OffscreenCanvas(width,height);
    const context = thumb.getContext('2d');
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap,0,0,width,height);
    return await thumb.convertToBlob({type:'image/webp',quality:0.92});
  } finally {
    bitmap.close();
  }
}

async function downloadBackdrop(id) {
  const path = '/background/medium/' + id + '/img';
  try {
    return await download('https://images.metahub.space' + path, true);
  } catch {
    // Some CDN responses omit CORS headers. MetaHub also serves images from this host.
    return download('https://live.metahub.space' + path, true);
  }
}

async function paint(cover) {
  const {id} = cover.dataset;
  const backdrop = await getBackdrop(id,() => downloadBackdrop(id));
  if (!cover.isConnected) return;
  const blob = backdrop || await getPoster(id,() => download(
    'https://api.ratingposterdb.com/t0-free-rpdb/imdb/poster-default/' + id + '.jpg?fallback=true', false
  ));
  if (!cover.isConnected) return;
  if (!blob) {
    cover.dataset.artworkStatus = 'unavailable';
    return;
  }
  const bitmap = await createImageBitmap(blob);
  try {
    if (!cover.isConnected) return;
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d').drawImage(bitmap,0,0);
    cover.replaceChildren(canvas);
    cover.dataset.artwork = backdrop ? 'backdrop' : 'poster';
    cover.dataset.artworkSource = backdrop ? 'metahub' : 'rpdb';
    cover.dataset.artworkStatus = 'ready';
  } finally {
    bitmap.close();
  }
}

function pump() {
  while (active < 4 && pending.size) {
    const cover = pending.values().next().value;
    pending.delete(cover);
    observer.unobserve(cover);
    if (!cover.isConnected) continue;
    active++;
    paint(cover).catch(() => {
      cover.dataset.artworkStatus = 'unavailable';
    }).finally(() => {
      active--;
      pump();
    });
  }
}

const observer = new IntersectionObserver(entries => {
  for (const entry of entries) {
    if (entry.isIntersecting) pending.add(entry.target);
    else pending.delete(entry.target);
  }
  pump();
},{rootMargin:'120px'});

customElements.define('title-cover',class extends HTMLElement {
  connectedCallback() { if (this.dataset.id) observer.observe(this); }
  disconnectedCallback() { observer.unobserve(this); pending.delete(this); }
});

export function titleCover(item) {
  const cover = document.createElement('title-cover');
  cover.setAttribute('aria-hidden','true');
  cover.dataset.artwork = 'placeholder';
  cover.dataset.artworkStatus = item.imdbId ? 'loading' : 'unavailable';
  if (item.imdbId) cover.dataset.id = item.imdbId;
  cover.style.setProperty('--cover-hue',String(Number(item.imdbId?.slice(2) || item.watchmodeId || 0) % 360));
  const fallback = document.createElement('span');
  fallback.className = 'cover-title';
  fallback.textContent = item.name;
  cover.append(fallback);
  const note = document.createElement('span');
  note.className = 'cover-placeholder-label';
  note.textContent = 'Poster unavailable';
  cover.append(note);
  return cover;
}
