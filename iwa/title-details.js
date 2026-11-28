const cacheKey = 'hometv.titleDetails.v1';
const maxEntries = 40;
const freshness = 30 * 24 * 60 * 60 * 1000;

function text(value,limit) {
  return typeof value === 'string' ? value.trim().slice(0,limit) : '';
}

function names(value,limit) {
  const source = Array.isArray(value) ? value.slice(0,limit * 2) : [value];
  return [...new Set(source.map(name => text(name,100)).filter(Boolean))].slice(0,limit);
}

export function normalizeDetails(meta,imdbId,type) {
  if (meta?.id !== imdbId || meta.type !== type) return null;
  const released = text(meta.released,40).slice(0,10);
  const episodes = new Set();
  const seasons = new Set();
  if (type === 'series' && Array.isArray(meta.videos)) {
    for (const video of meta.videos) {
      const {season,episode} = video ?? {};
      if (!Number.isSafeInteger(season) || season <= 0 || !Number.isSafeInteger(episode) || episode <= 0) continue;
      seasons.add(season);
      episodes.add(season + ':' + episode);
    }
  }
  const trailer = (Array.isArray(meta.trailers) ? meta.trailers : []).slice(0,20).find(
    entry => entry?.type === 'Trailer' && typeof entry.source === 'string' && /^[A-Za-z0-9_-]{11}$/.test(entry.source)
  );
  const rating = Number(meta.imdbRating);
  return {
    summary:text(meta.description,2400),runtime:text(meta.runtime,30),period:text(meta.releaseInfo,24),
    released:/^\d{4}-\d{2}-\d{2}$/.test(released) && Number.isFinite(Date.parse(released)) ? released : '',
    country:text(meta.country,140),status:text(meta.status,45),awards:text(meta.awards,280),
    genres:names(meta.genres ?? meta.genre,8),cast:names(meta.cast,10),
    directors:names(meta.director,6),writers:names(meta.writer,6),
    seasons:seasons.size,episodes:episodes.size,trailer:trailer?.source || '',
    rating:Number.isFinite(rating) && rating > 0 && rating <= 10 ? rating : null,
  };
}

function recentEntries() {
  try {
    const values = JSON.parse(localStorage.getItem(cacheKey));
    if (Array.isArray(values)) return values.slice(0,maxEntries).filter(row =>
      Array.isArray(row) && typeof row[0] === 'string' && row[1] > Date.now() - freshness && row[2]?.summary !== undefined
    );
  } catch {}
  return [];
}

export async function loadTitleDetails(item,signal) {
  const id = item.imdbId;
  if (!/^tt\d{7,12}$/.test(id || '')) return null;
  const type = item.kind === 'tv' ? 'series' : 'movie';
  const key = type + ':' + id;
  const saved = recentEntries().find(row => row[0] === key);
  if (saved) return saved[2];

  const response = await fetch('https://v3-cinemeta.strem.io/meta/' + type + '/' + id + '.json',{
    credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',
    signal:AbortSignal.any([signal,AbortSignal.timeout(6500)]),
  });
  if (response.status === 404 || response.status === 410) return null;
  if (!response.ok) throw new Error('Title details unavailable');
  const details = normalizeDetails((await response.json()).meta,id,type);
  signal.throwIfAborted();
  if (details) {
    const entries = [[key,Date.now(),details],...recentEntries().filter(row => row[0] !== key)];
    try { localStorage.setItem(cacheKey,JSON.stringify(entries.slice(0,maxEntries))); } catch {}
  }
  return details;
}
