// Watchmode OpenAPI /sources and /list-titles. No persistence or implicit retries:
// callers replace their previous snapshot only after this whole operation succeeds.
const SERVICE_NAMES = Object.freeze({
  netflix: ['netflix'],
  prime: ['amazon prime', 'prime video', 'amazon prime video'],
  disney: ['disney+', 'disney plus'],
});
const TYPES = Object.freeze({
  movie: 'movie', tv_movie: 'movie', short_film: 'movie', tv_special: 'movie',
  tv_series: 'tv', tv_miniseries: 'tv',
});
const SERVICE_LABELS = {netflix:'Netflix',prime:'Prime Video',disney:'Disney+'};
const LIMIT = 250;
const MAX_PAGES = 1000;
const invalid = () => new Error('Watchmode returned an incomplete or unsupported catalog. Your previous catalog was kept.');
function abort(signal) {
  if (signal?.aborted) throw new DOMException('Catalog refresh cancelled.', 'AbortError');
}
function normalizedName(name) {
  return typeof name === 'string' ? name.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ').replace(/\s*\+\s*/g, '+') : '';
}
function nonnegative(value) { return Number.isSafeInteger(value) && value >= 0; }
function sample(data) {
  return data && (data.access === 'sample' || data.sample_version != null || data.sample === true
    || data.is_sample === true || data.truncated === true || data.is_truncated === true
    || data.has_more === true);
}

// Keep destinations on the official playback origins allowed by the installed app.
const titlePages = {
  netflix: ['www.netflix.com', /^\/(?:ca(?:-en|-fr)?\/)?title\/\d+\/?$/],
  prime: ['www.primevideo.com', /^\/(?:region\/na\/)?(?:(?:-\/)?[a-z]{2}(?:[-_][a-z]{2,3})?\/)?detail\/(?:[a-z0-9-]+\/)?[a-z0-9]{10,32}\/?$/i],
  disney: ['www.disneyplus.com', /^\/(?:(?:en|fr)-ca\/)?(?:(?:movies|series)\/[a-z0-9-]+\/[a-z0-9]{8,32}|browse\/entity-[a-f0-9-]{36})\/?$/i],
};

export async function fetchTitleLink(key, id, provider, signal) {
  const response = await fetch('https://api.watchmode.com/v1/title/' + id + '/sources/?regions=CA', {
    headers:{'X-API-Key':key.trim(),Accept:'application/json'},
    credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal,
  });
  if (!response.ok) throw new Error('Watchmode could not look up this title.');
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error('Watchmode returned an invalid title response.');
  const [host,path] = titlePages[provider];
  for (const row of rows) {
    if (row?.region !== 'CA' || row.type !== 'sub' || row.host_source_id != null || row.host_source != null
      || !SERVICE_NAMES[provider].includes(normalizedName(row.name)) || typeof row.web_url !== 'string') continue;
    const url = URL.parse(row.web_url);
    if (url?.origin === 'https://' + host && !url.username && !url.password && path.test(url.pathname)) return url.href;
  }
  return null;
}

/** Fetch every advertised Canadian subscription page for the selected base services.
 * Provider keys and returned memberships are netflix / prime / disney.
 * IMDb IDs remain null when the upstream record has no verified IMDb identity.
 */
export async function fetchProviderCatalog({key, providers, signal, onProgress, fetcher = fetch}) {
  if (typeof key !== 'string' || !key.trim()) throw new Error('Enter your Watchmode API key.');
  if (!Array.isArray(providers) || !providers.length || providers.some(p => !Object.hasOwn(SERVICE_NAMES, p)))
    throw new Error('Select Netflix, Prime Video or Disney+ before refreshing.');
  const selected = [...new Set(providers)];
  async function request(path, params) {
    abort(signal);
    const url = new URL('https://api.watchmode.com/v1/' + path + '/');
    url.search = new URLSearchParams(params).toString();
    let response;
    try {
      response = await fetcher(url.href, {
        headers: {'X-API-Key': key.trim(), Accept: 'application/json'},
        credentials: 'omit', cache: 'no-store', redirect: 'error', referrerPolicy:'no-referrer',
        signal:signal ? AbortSignal.any([signal,AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000),
      });
    } catch {
      abort(signal);
      throw new Error('Watchmode could not be reached. Check your connection and try again.');
    }
    abort(signal);
    if (response.status === 401 || response.status === 403)
      throw new Error('Watchmode denied access. Check your API key and Canadian catalog access.');
    if (response.status === 429)
      throw new Error('Watchmode request or credit limit reached. Wait before refreshing again.');
    if (!response.ok) throw new Error('Watchmode catalog request failed. Try again later.');
    let data;
    try { data = await response.json(); } catch { throw invalid(); }
    abort(signal);
    if (!data || data.success === false || (Number.isFinite(data.statusCode) && data.statusCode >= 400))
      throw new Error('Watchmode could not provide this catalog. Check your account access and quota.');
    const truncated = response.headers?.get('X-Watchmode-Truncated');
    if (sample(data) || /^(?:true|1|yes)$/i.test(truncated?.trim() || '')) throw invalid();
    return data;
  }
  onProgress?.('Finding Canadian subscription services…');
  const directory = await request('sources', {regions: 'CA', types: 'sub'});
  if (!Array.isArray(directory)) throw invalid();
  const sources = new Map();
  for (const provider of selected) {
    const matches = directory.filter(s => s && SERVICE_NAMES[provider].includes(normalizedName(s.name))
      && s.type === 'sub' && Array.isArray(s.regions) && s.regions.includes('CA')
      && s.host_source_id == null && s.host_source == null && Number.isSafeInteger(s.id) && s.id > 0);
    const ids = [...new Set(matches.map(s => s.id))];
    if (ids.length !== 1) throw new Error('Watchmode did not identify a unique Canadian base service for ' + SERVICE_LABELS[provider] + '. Your previous catalog was kept.');
    sources.set(provider, ids[0]);
  }
  const byWatchmode = new Map();
  const byImdb = new Map();
  const titles = [];
  for (const provider of selected) {
    const seen = new Set();
    let totalPages, totalResults;
    for (let page = 1; ; page++) {
      onProgress?.('Loading ' + SERVICE_LABELS[provider] + ' · page ' + page + ' · ' + titles.length + ' titles');
      const data = await request('list-titles', {
        regions: 'CA', source_types: 'sub', source_ids: String(sources.get(provider)),
        types: Object.keys(TYPES).join(','), limit: String(LIMIT), page: String(page), sort_by: 'title_asc',
      });
      if (!Array.isArray(data.titles) || data.titles.length > LIMIT || data.page !== page
        || !nonnegative(data.total_pages) || !nonnegative(data.total_results)
        || data.total_pages > MAX_PAGES || data.total_results > MAX_PAGES * LIMIT) throw invalid();
      if (page === 1) { totalPages = data.total_pages; totalResults = data.total_results; }
      if (data.total_pages !== totalPages || data.total_results !== totalResults
        || totalPages < Math.ceil(totalResults / LIMIT) || (totalResults > 0 && totalPages === 0)) throw invalid();
      let added = 0;
      for (const row of data.titles) {
        if (!row || !Number.isSafeInteger(row.id) || row.id <= 0 || typeof row.title !== 'string'
          || !row.title.trim() || !Object.hasOwn(TYPES, row.type)) throw invalid();
        const imdbId = row.imdb_id == null || row.imdb_id === '' ? null : row.imdb_id;
        if (imdbId !== null && (typeof imdbId !== 'string' || !/^tt\d{7,12}$/.test(imdbId))) throw invalid();
        if (!seen.has(row.id)) { seen.add(row.id); added++; }
        const kind = TYPES[row.type];
        let item = byWatchmode.get(row.id);
        const exact = imdbId ? byImdb.get(imdbId) : null;
        if (item && (item.kind !== kind || (item.imdbId && imdbId && item.imdbId !== imdbId))) throw invalid();
        if (exact && exact.kind !== kind) throw invalid();
        if (item && exact && item !== exact) throw invalid();
        item ||= exact;
        if (!item) {
          item = {watchmodeId: row.id, imdbId, name: row.title.trim(),
            year: Number.isInteger(row.year) && row.year > 0 ? row.year : null, kind, providers: []};
          titles.push(item);
        }
        if (!item.imdbId && imdbId) item.imdbId = imdbId;
        byWatchmode.set(row.id, item);
        if (imdbId) byImdb.set(imdbId, item);
        if (!item.providers.includes(provider)) item.providers.push(provider);
      }
      if ((totalResults > 0 && added === 0) || seen.size > totalResults) throw invalid();
      if (page >= totalPages) {
        if (seen.size !== totalResults) throw invalid();
        break;
      }
      if (!data.titles.length) throw invalid();
    }
  }
  abort(signal);
  return {titles, fetchedAt: Date.now(), providers: selected};
}
