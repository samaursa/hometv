import type { Config, Kind, Offer, Title } from "./types";
import { canonicalProviderId, discoveryProviderIds } from "./providers";

const DAY = 86_400_000;
const RETENTION = 180 * DAY;
let database: Promise<IDBDatabase> | undefined;
let catalogGeneration = 0;
function db(): Promise<IDBDatabase> {
  return (database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("hometv", 1);
    request.onupgradeneeded = () => {
      const d = request.result;
      if (!d.objectStoreNames.contains("titles"))
        d.createObjectStore("titles", { keyPath: "id" });
      if (!d.objectStoreNames.contains("prefs")) d.createObjectStore("prefs");
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close();
        database = undefined;
      };
      resolve(request.result);
    };
    request.onerror = () => {
      database = undefined;
      reject(
        new Error(
          "Local database could not be opened. Check available storage.",
        ),
      );
    };
    request.onblocked = () =>
      reject(new Error("Close other HomeTV tabs to update local storage."));
  }));
}
async function read<T>(store: string, key?: IDBValidKey): Promise<T> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store);
    const s = t.objectStore(store);
    const r = key === undefined ? s.getAll() : s.get(key);
    r.onsuccess = () => resolve(r.result as T);
    r.onerror = () => reject(r.error);
  });
}
async function mutate(
  store: string,
  operation: (s: IDBObjectStore) => void,
): Promise<void> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(store, "readwrite");
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () =>
      reject(t.error ?? new Error("Storage transaction aborted"));
    try {
      operation(t.objectStore(store));
    } catch (error) {
      t.abort();
      reject(error);
    }
  });
}
export async function getPref<T>(key: string, fallback: T): Promise<T> {
  return (await read<T | undefined>("prefs", key)) ?? fallback;
}
export async function setPref(key: string, value: unknown): Promise<void> {
  await mutate("prefs", (s) => {
    s.put(value, key);
  });
}
export async function allTitles(): Promise<Title[]> {
  const generation = catalogGeneration;
  const titles = await read<Title[]>("titles");
  const now = Date.now();
  // Each data family has its own acquisition clock. Never renew old fields by refreshing another family.
  const expired = titles.filter(
    (t) => now - (t.detailsAt || t.added) > RETENTION,
  );
  if (expired.length)
    await mutate("titles", (s) => {
      checkGeneration(generation);
      for (const t of expired) s.delete(t.id);
    });
  const valid = titles.filter((t) => !expired.includes(t));
  const changed: Title[] = [];
  for (const t of valid) {
    let dirty = false;
    const offers = canonicalOffers(t.offers);
    if (JSON.stringify(offers) !== JSON.stringify(t.offers)) {
      t.offers = offers;
      dirty = true;
    }
    if (t.availabilityAt && now - t.availabilityAt > RETENTION) {
      t.offers = [];
      t.availabilityAt = 0;
      dirty = true;
    }
    if (t.ratingsAt && now - t.ratingsAt > RETENTION) {
      t.imdb = t.imdbVotes = t.rt = t.meta = null;
      t.ratingsAt = 0;
      dirty = true;
    }
    if (dirty) changed.push(t);
  }
  if (changed.length) await save(changed, generation);
  return valid;
}
async function save(
  titles: Title[],
  generation = catalogGeneration,
): Promise<void> {
  await mutate("titles", (s) => {
    checkGeneration(generation);
    titles.forEach((t) => s.put(t));
  });
}
function checkGeneration(generation: number) {
  if (generation !== catalogGeneration)
    throw new DOMException("Catalog was cleared", "AbortError");
}
export async function clearCatalog(): Promise<void> {
  catalogGeneration++;
  await mutate("titles", (s) => {
    s.clear();
  });
  const d = await db();
  await new Promise<void>((resolve, reject) => {
    const t = d.transaction("prefs", "readwrite");
    const s = t.objectStore("prefs");
    const c = s.openCursor();
    c.onsuccess = () => {
      const v = c.result;
      if (v) {
        if (String(v.key).startsWith("sync:")) v.delete();
        v.continue();
      }
    };
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

interface Quota {
  day: string;
  tmdb: number;
  omdb: number;
  pauseTmdb: number;
  pauseOmdb: number;
}
const requests = new Map<
  string,
  { signal: AbortSignal; promise: Promise<any> }
>();
let networkTail: Promise<unknown> = Promise.resolve();
const abort = (signal: AbortSignal) => {
  if (signal.aborted) throw new DOMException("Request cancelled", "AbortError");
};
function wait(ms: number, signal: AbortSignal): Promise<void> {
  abort(signal);
  return new Promise((resolve, reject) => {
    const done = () => {
      signal.removeEventListener("abort", cancel);
      resolve();
    };
    const timer = setTimeout(done, ms);
    const cancel = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      reject(new DOMException("Request cancelled", "AbortError"));
    };
    signal.addEventListener("abort", cancel, { once: true });
  });
}
async function quota(): Promise<Quota> {
  const day = new Date().toISOString().slice(0, 10);
  const q = await getPref<Quota>("quota", {
    day,
    tmdb: 0,
    omdb: 0,
    pauseTmdb: 0,
    pauseOmdb: 0,
  });
  return q.day === day
    ? q
    : { day, tmdb: 0, omdb: 0, pauseTmdb: q.pauseTmdb, pauseOmdb: q.pauseOmdb };
}
async function updateQuota(update: (q: Quota) => void): Promise<Quota> {
  const d = await db();
  return new Promise((resolve, reject) => {
    // A readwrite transaction serializes reservations across tabs sharing this origin.
    const tx = d.transaction("prefs", "readwrite");
    const store = tx.objectStore("prefs");
    const r = store.get("quota");
    let result: Quota;
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () =>
      reject(tx.error ?? new Error("Quota transaction aborted"));
    r.onsuccess = () => {
      const day = new Date().toISOString().slice(0, 10);
      const old = r.result as Quota | undefined;
      result =
        old?.day === day
          ? old
          : {
              day,
              tmdb: 0,
              omdb: 0,
              pauseTmdb: old?.pauseTmdb ?? 0,
              pauseOmdb: old?.pauseOmdb ?? 0,
            };
      try {
        update(result);
        store.put(result, "quota");
      } catch (error) {
        tx.abort();
        reject(error);
      }
    };
  });
}
async function request(
  url: string,
  headers: Record<string, string>,
  source: "tmdb" | "omdb",
  signal: AbortSignal,
): Promise<any> {
  abort(signal);
  // Share only callers with the same cancellation owner. Cancelling search must never cancel details.
  const key = url + JSON.stringify(headers);
  const previous = requests.get(key);
  if (previous?.signal === signal) return previous.promise;
  const promise = (async () => {
    let release!: () => void;
    const before = networkTail;
    networkTail = new Promise<void>((r) => {
      release = r;
    });
    await before;
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        abort(signal);
        const pauseKey = source === "tmdb" ? "pauseTmdb" : "pauseOmdb";
        await updateQuota((q) => {
          if (q[pauseKey] > Date.now())
            throw new Error(
              `${source.toUpperCase()} paused until ${new Date(q[pauseKey]).toLocaleString()}`,
            );
          // Conservative local cap; other devices/apps using this key are outside our accounting.
          if (source === "omdb" && q.omdb >= 900)
            throw new Error("OMDb local daily budget reached; try tomorrow.");
          q[source]++;
        });
        abort(signal);
        let response: Response;
        try {
          response = await fetch(url, {
            headers,
            signal,
            mode: "cors",
            credentials: "omit",
            cache: "no-store",
          });
        } catch (error) {
          if (signal.aborted || attempt === 2) throw error;
          await wait(500 * 2 ** attempt, signal);
          continue;
        }
        if (response.status === 429) {
          const raw = response.headers.get("Retry-After");
          const seconds = Number(raw);
          const delay = raw
            ? Number.isFinite(seconds)
              ? seconds * 1000
              : Date.parse(raw) - Date.now()
            : 60_000;
          await updateQuota((q) => {
            q[pauseKey] = Date.now() + Math.max(1000, delay || 60_000);
          });
          throw new Error(
            `${source.toUpperCase()} rate limited; synchronization paused.`,
          );
        }
        if (response.status >= 500 && attempt < 2) {
          await wait(500 * 2 ** attempt, signal);
          continue;
        }
        if (!response.ok)
          throw new Error(
            `${source.toUpperCase()} returned HTTP ${response.status}. Check your key and connection.`,
          );
        const data = await response.json();
        if (source === "omdb" && data.Response === "False") {
          if (/limit/i.test(data.Error ?? ""))
            await updateQuota((q) => {
              q.pauseOmdb = Date.now() + DAY;
            });
          if (/not found/i.test(data.Error ?? "")) return data;
          throw new Error(`OMDb: ${String(data.Error || "lookup failed")}`);
        }
        await wait(160, signal);
        return data;
      }
    } finally {
      release();
    }
  })();
  const entry = { signal, promise };
  requests.set(key, entry);
  try {
    return await promise;
  } finally {
    if (requests.get(key) === entry) requests.delete(key);
  }
}
function tmdb(
  path: string,
  config: Config,
  signal: AbortSignal,
  params: Record<string, string> = {},
): Promise<any> {
  if (!config.tmdb.trim())
    throw new Error("Add your TMDB API key in Settings.");
  const key = config.tmdb.trim();
  const headers: Record<string, string> = {};
  if (/^[a-f0-9]{32}$/i.test(key)) params.api_key = key;
  else headers.Authorization = `Bearer ${key}`;
  return request(
    `https://api.themoviedb.org/3/${path}?${new URLSearchParams(params)}`,
    headers,
    "tmdb",
    signal,
  );
}
const number = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "" || v === "N/A") return null;
  const n = Number(String(v).replace(/,/g, "").replace(/%$/, ""));
  return Number.isFinite(n) ? n : null;
};
function canonicalOffers(offers: Title["offers"]): Title["offers"] {
  const seen = new Set<string>();
  return offers
    .map((o) => ({ ...o, provider: canonicalProviderId(o.provider) }))
    .filter((o) => {
      const key = `${o.provider}:${o.type}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}
export function normalizeTitle(
  r: any,
  kind: Kind,
  region: string,
  old?: Title,
): Title {
  return {
    id: `${kind}:${r.id}`,
    tmdbId: r.id,
    kind,
    name: r.title ?? r.name ?? "Untitled",
    date: r.release_date ?? r.first_air_date ?? "",
    synopsis: r.overview ?? "",
    poster: r.poster_path
      ? `https://image.tmdb.org/t/p/w342${r.poster_path}`
      : "",
    backdrop: r.backdrop_path
      ? `https://image.tmdb.org/t/p/w780${r.backdrop_path}`
      : "",
    genres: r.genres?.map((g: any) => g.name) ?? old?.genres ?? [],
    runtime:
      number(r.runtime ?? r.episode_run_time?.[0]) ?? old?.runtime ?? null,
    cast:
      r.credits?.cast?.slice(0, 8).map((c: any) => c.name) ?? old?.cast ?? [],
    language: r.original_language ?? "",
    popularity: number(r.popularity) ?? 0,
    tmdb: number(r.vote_average),
    tmdbVotes: number(r.vote_count) ?? 0,
    imdbId: r.external_ids?.imdb_id ?? r.imdb_id ?? old?.imdbId ?? "",
    imdb: old?.imdb ?? null,
    imdbVotes: old?.imdbVotes ?? null,
    rt: old?.rt ?? null,
    meta: old?.meta ?? null,
    trailer: old?.trailer ?? "",
    offers: old?.region === region ? old.offers : [],
    region,
    availabilityAt: old?.region === region ? old.availabilityAt : 0,
    added: old?.added ?? Date.now(),
    detailsAt: old?.detailsAt ?? 0,
    ratingsAt: old?.ratingsAt ?? 0,
  };
}
export function applyRatings(t: Title, r: any): Title {
  if (r.Response === "False")
    return {
      ...t,
      imdb: null,
      imdbVotes: null,
      rt: null,
      meta: null,
      ratingsAt: Date.now(),
    };
  const rt = r.Ratings?.find((x: any) => x.Source === "Rotten Tomatoes")?.Value;
  return {
    ...t,
    imdb: number(r.imdbRating),
    imdbVotes: number(r.imdbVotes),
    rt: number(rt),
    meta: number(r.Metascore),
    ratingsAt: Date.now(),
  };
}
function due(timestamp: number, days: number) {
  return (
    !timestamp ||
    Date.now() - timestamp >= Math.min(180, Math.max(0, days)) * DAY
  );
}
const titleTails = new Map<string, Promise<unknown>>();
async function enrichInternal(
  title: Title,
  config: Config,
  signal: AbortSignal,
  ratings: boolean,
  force = false,
): Promise<Title> {
  const generation = catalogGeneration;
  const before = titleTails.get(title.id) ?? Promise.resolve();
  const task = before
    .catch(() => {})
    .then(() => enrichCore(title, config, signal, ratings, generation, force));
  titleTails.set(title.id, task);
  try {
    return await task;
  } finally {
    if (titleTails.get(title.id) === task) titleTails.delete(title.id);
  }
}
async function enrichCore(
  title: Title,
  config: Config,
  signal: AbortSignal,
  ratings: boolean,
  generation: number,
  force: boolean,
): Promise<Title> {
  checkGeneration(generation);
  abort(signal);
  const stored = await read<Title | undefined>("titles", title.id);
  let t = stored ?? title;
  if (force || due(t.detailsAt, config.metadataDays)) {
    const r = await tmdb(`${t.kind}/${t.tmdbId}`, config, signal, {
      append_to_response: "credits,videos,external_ids",
    });
    t = {
      ...normalizeTitle(r, t.kind, config.region, t),
      detailsAt: Date.now(),
    };
    const video = r.videos?.results?.find(
      (v: any) =>
        v.site === "YouTube" && v.type === "Trailer" && /^[\w-]+$/.test(v.key),
    );
    t.trailer = video
      ? `https://www.youtube.com/watch?v=${encodeURIComponent(video.key)}`
      : "";
    await save([t], generation);
  }
  if (
    force ||
    t.region !== config.region ||
    due(t.availabilityAt, config.availabilityDays)
  ) {
    const r = await tmdb(
      `${t.kind}/${t.tmdbId}/watch/providers`,
      config,
      signal,
    );
    const region = r.results?.[config.region];
    const offers: Title["offers"] = [];
    for (const type of ["flatrate", "free", "ads", "rent", "buy"] as Offer[])
      for (const provider of region?.[type] ?? [])
        offers.push({ provider: provider.provider_id, type });
    t = {
      ...t,
      offers: canonicalOffers(offers),
      region: config.region,
      availabilityAt: Date.now(),
    };
    await save([t], generation);
  }
  if (
    ratings &&
    config.omdb &&
    t.imdbId &&
    (force || due(t.ratingsAt, config.ratingsDays))
  ) {
    const r = await request(
      `https://www.omdbapi.com/?${new URLSearchParams({ apikey: config.omdb.trim(), i: t.imdbId })}`,
      {},
      "omdb",
      signal,
    );
    checkGeneration(generation);
    t = applyRatings(t, r);
    // Until indexing permission is established, ratings exist only in the open detail view.
    if (config.omdbIndexAllowed) await save([t], generation);
  }
  return t;
}
export async function enrich(
  title: Title,
  config: Config,
  signal: AbortSignal,
  force = false,
): Promise<Title> {
  return enrichInternal(title, config, signal, true, force);
}
export async function titleById(
  id: string,
  config: Config,
  signal: AbortSignal,
): Promise<Title> {
  const match = /^(movie|tv):(\d+)$/.exec(id);
  if (!match) throw new Error("Invalid saved title identifier.");
  const cached = await read<Title | undefined>("titles", id);
  return enrich(
    cached ??
      normalizeTitle({ id: Number(match[2]) }, match[1] as Kind, config.region),
    config,
    signal,
  );
}
export async function searchRemote(
  query: string,
  config: Config,
  signal: AbortSignal,
): Promise<Title[]> {
  const generation = catalogGeneration;
  if (!query.trim()) return [];
  const data = await tmdb("search/multi", config, signal, {
    query: query.trim(),
    include_adult: "false",
    page: "1",
  });
  const results: Title[] = [];
  for (const r of data.results ?? [])
    if (r.media_type === "movie" || r.media_type === "tv")
      results.push(
        normalizeTitle(
          r,
          r.media_type,
          config.region,
          await read<Title | undefined>("titles", `${r.media_type}:${r.id}`),
        ),
      );
  abort(signal);
  await save(results, generation);
  await trim(config.maxTitles);
  return results;
}
async function trim(maxTitles: number): Promise<void> {
  const titles = await read<Title[]>("titles");
  const limit = Math.max(100, Math.min(20000, maxTitles || 2000));
  if (titles.length > limit)
    await mutate("titles", (s) => {
      titles
        .sort((a, b) => b.added - a.added)
        .slice(limit)
        .forEach((t) => s.delete(t.id));
    });
}
let synchronizing = false;
export async function sync(
  config: Config,
  priority: string[],
  signal: AbortSignal,
  onProgress: (s: string) => void,
): Promise<void> {
  if (synchronizing) return;
  synchronizing = true;
  const generation = catalogGeneration;
  try {
    if (!config.tmdb) {
      onProgress("Add a TMDB key to begin catalog discovery.");
      return;
    }
    const cache = await allTitles();
    const known = new Map(cache.map((t) => [t.id, t]));
    if (due(await getPref("sync:trendingAt", 0), 1)) {
      const ids: string[] = [];
      for (const kind of ["movie", "tv"] as Kind[]) {
        const data = await tmdb(`trending/${kind}/week`, config, signal);
        const titles: Title[] = (data.results ?? []).map((r: any) =>
          normalizeTitle(r, kind, config.region, known.get(`${kind}:${r.id}`)),
        );
        for (const t of titles) {
          known.set(t.id, t);
          ids.push(t.id);
        }
        abort(signal);
        await save(titles, generation);
      }
      await setPref("sync:trending", ids);
      await setPref("sync:trendingAt", Date.now());
    }
    // Four pages per idle slice, round-robin across kinds and providers. Save after every page.
    const providers = config.providers.length
      ? discoveryProviderIds(config.providers)
      : [0];
    const streams = providers.flatMap((provider) =>
      (["movie", "tv"] as Kind[]).map((kind) => ({ provider, kind })),
    );
    const signature = `${config.region}:${providers.join(",")}`;
    const stateKey = `sync:${signature}`;
    const cursor = await getPref<{
      stream: number;
      pages: Record<string, number>;
      completed: Record<string, number>;
    }>(stateKey, { stream: 0, pages: {}, completed: {} });
    for (let batch = 0; batch < 4; batch++) {
      checkGeneration(generation);
      abort(signal);
      const stream = streams[cursor.stream % streams.length];
      const key = `${stream.kind}:${stream.provider}`;
      cursor.stream = (cursor.stream + 1) % streams.length;
      if (
        cursor.completed[key] &&
        !due(cursor.completed[key], config.metadataDays)
      ) {
        await setPref(stateKey, cursor);
        continue;
      }
      const page = cursor.pages[key] ?? 1;
      onProgress(
        `Discovering ${stream.kind} page ${page} · ${known.size} cached · partial catalog`,
      );
      const params: Record<string, string> = {
        page: String(page),
        watch_region: config.region,
        include_adult: "false",
        sort_by: "popularity.desc",
        with_watch_monetization_types: "flatrate|free|ads",
      };
      if (stream.provider)
        params.with_watch_providers = String(stream.provider);
      const r = await tmdb(`discover/${stream.kind}`, config, signal, params);
      const titles = (r.results ?? []).map((item: any) =>
        normalizeTitle(
          item,
          stream.kind,
          config.region,
          known.get(`${stream.kind}:${item.id}`),
        ),
      );
      for (const t of titles) known.set(t.id, t);
      abort(signal);
      await save(titles, generation);
      if (page >= Math.min(500, r.total_pages ?? 1)) {
        cursor.pages[key] = 1;
        cursor.completed[key] = Date.now();
      } else {
        cursor.pages[key] = page + 1;
        delete cursor.completed[key];
      }
      await setPref(stateKey, cursor);
    }
    // Visible/watchlisted first, then popular and oldest incomplete entries; bounded work per idle slice.
    const rank = new Map(priority.map((id, i) => [id, i]));
    const failures = await getPref<Record<string, number>>("sync:failures", {});
    const pending = [...known.values()].filter(
      (t) =>
        (!failures[t.id] || due(failures[t.id], 1)) &&
        (due(t.detailsAt, config.metadataDays) ||
          t.region !== config.region ||
          due(t.availabilityAt, config.availabilityDays) ||
          (config.omdbIndexAllowed &&
            config.omdb &&
            due(t.ratingsAt, config.ratingsDays))),
    );
    pending.sort(
      (a, b) =>
        (rank.get(a.id) ?? 100000) - (rank.get(b.id) ?? 100000) ||
        b.popularity - a.popularity,
    );
    let failed = 0;
    for (const t of pending.slice(0, 12)) {
      checkGeneration(generation);
      abort(signal);
      onProgress(
        `Refreshing ${t.name} · ${pending.length} pending · partial catalog`,
      );
      try {
        await enrichInternal(t, config, signal, !!config.omdbIndexAllowed);
        delete failures[t.id];
      } catch (error) {
        abort(signal);
        // Authentication, network and quota failures stop this slice. A missing title waits a day.
        if (!String(error).includes("HTTP 404")) throw error;
        failures[t.id] = Date.now();
        failed++;
      }
    }
    const currentIds = new Set(known.keys());
    for (const id of Object.keys(failures))
      if (!currentIds.has(id)) delete failures[id];
    await setPref("sync:failures", failures);
    await trim(config.maxTitles);
    if (!failed) await setPref("sync:lastSuccess", Date.now());
    onProgress(
      `Idle batch complete · ${(await allTitles()).length} cached · ${Math.max(0, pending.length - 12)} pending · ${failed} unavailable titles deferred · partial catalog`,
    );
  } finally {
    synchronizing = false;
  }
}
export async function testKeys(config: Config): Promise<string> {
  const signal = AbortSignal.timeout(15000);
  const messages: string[] = [];
  if (config.tmdb) {
    await tmdb("configuration", config, signal);
    messages.push("TMDB connected (browser CORS passed)");
  }
  if (config.omdb) {
    await request(
      `https://www.omdbapi.com/?${new URLSearchParams({ apikey: config.omdb.trim(), i: "tt0133093" })}`,
      {},
      "omdb",
      signal,
    );
    messages.push("OMDb connected (browser CORS passed)");
  }
  return (
    messages.join(" · ") ||
    "No keys entered. Streaming app shortcuts still work."
  );
}
export async function usage(): Promise<string> {
  const titles = await allTitles();
  const q = await quota();
  const last = await getPref<number>("sync:lastSuccess", 0);
  const fresh = titles.filter(
    (t) => t.availabilityAt && Date.now() - t.availabilityAt < DAY,
  ).length;
  return `${titles.length} cached · IMDb ${titles.filter((t) => t.imdb !== null).length} · Rotten Tomatoes ${titles.filter((t) => t.rt !== null).length} · ${titles.filter((t) => !t.ratingsAt).length} without ratings lookup · availability checked within 24h: ${fresh} · today TMDB ${q.tmdb}, OMDb ${q.omdb}/900 local budget (other apps excluded) · last completed batch ${last ? new Date(last).toLocaleString() : "never"} · catalog coverage is partial`;
}
