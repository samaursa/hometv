import "fake-indexeddb/auto";
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  allTitles,
  applyRatings,
  clearCatalog,
  enrich,
  getPref,
  normalizeTitle,
  searchRemote,
  setPref,
  sync,
} from "../src/catalog";
import type { Config, Title } from "../src/types";

const fetchOriginal = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = fetchOriginal;
});
const config: Config = {
  region: "CA",
  tmdb: "0123456789abcdef0123456789abcdef",
  omdb: "",
  providers: [8],
  metadataDays: 7,
  availabilityDays: 1,
  ratingsDays: 30,
  maxTitles: 500,
};
const fresh = (): Title => ({
  ...normalizeTitle(
    { id: 1, title: "Example", vote_average: 8.2 },
    "movie",
    "CA",
  ),
  detailsAt: Date.now(),
  availabilityAt: Date.now(),
  imdbId: "tt1234567",
});
const json = (body: unknown, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
async function insert(t: Title) {
  await new Promise<void>((resolve, reject) => {
    const r = indexedDB.open("hometv", 1);
    r.onsuccess = () => {
      const d = r.result;
      const tx = d.transaction("titles", "readwrite");
      tx.objectStore("titles").put(t);
      tx.oncomplete = () => {
        d.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    };
    r.onerror = () => reject(r.error);
  });
}
async function reset() {
  await clearCatalog();
  await setPref("sync:trendingAt", Date.now());
  await setPref("quota", {
    day: new Date().toISOString().slice(0, 10),
    tmdb: 0,
    omdb: 0,
    pauseTmdb: 0,
    pauseOmdb: 0,
  });
}

test("ratings stay distinct, unknown ratings stay null, IMDb votes parse commas", () => {
  const t = applyRatings(fresh(), {
    imdbRating: "N/A",
    imdbVotes: "1,234",
    Metascore: "N/A",
    Ratings: [{ Source: "Rotten Tomatoes", Value: "87%" }],
  });
  assert.equal(t.imdb, null);
  assert.equal(t.imdbVotes, 1234);
  assert.equal(t.rt, 87);
  assert.equal(t.meta, null);
  assert.equal(t.tmdb, 8.2);
});
test("cache clearing preserves user preferences and quota but removes pagination state", async () => {
  await reset();
  await setPref("watchlist", ["movie:1"]);
  await setPref("sync:CA:8", { pages: { movie: 7 } });
  await insert(fresh());
  await clearCatalog();
  assert.deepEqual(await allTitles(), []);
  assert.deepEqual(await getPref("watchlist", []), ["movie:1"]);
  assert.equal(await getPref("sync:CA:8", null), null);
  assert.ok(await getPref("quota", null));
});
test("retention deletes expired metadata and clears independently aged ratings/availability", async () => {
  await reset();
  const old = Date.now() - 181 * 86400000;
  await insert({ ...fresh(), id: "movie:2", tmdbId: 2, detailsAt: old });
  await insert({
    ...fresh(),
    ratingsAt: old,
    imdb: 9,
    rt: 90,
    availabilityAt: old,
    offers: [{ provider: 8, type: "flatrate" }],
  });
  const titles = await allTitles();
  assert.equal(titles.length, 1);
  assert.equal(titles[0].imdb, null);
  assert.equal(titles[0].rt, null);
  assert.deepEqual(titles[0].offers, []);
});
test("remote search filters people, deduplicates storage, encodes input and preserves cached ratings", async () => {
  await reset();
  await insert({ ...fresh(), imdb: 7.5 });
  let requested = "";
  globalThis.fetch = async (input) => {
    requested = String(input);
    return json({
      results: [
        { id: 1, title: "Example", media_type: "movie" },
        { id: 55, name: "Person", media_type: "person" },
      ],
    });
  };
  const results = await searchRemote(
    "A & B",
    config,
    new AbortController().signal,
  );
  assert.equal(new URL(requested).searchParams.get("query"), "A & B");
  assert.equal(results.length, 1);
  assert.equal((await allTitles())[0].imdb, 7.5);
});
test("region changes refresh availability and never invent offers from discovery", async () => {
  await reset();
  await insert({ ...fresh(), offers: [{ provider: 8, type: "flatrate" }] });
  globalThis.fetch = async () =>
    json({ results: { CA: { flatrate: [{ provider_id: 8 }] } } });
  const t = await enrich(
    fresh(),
    { ...config, region: "GB" },
    new AbortController().signal,
  );
  assert.equal(t.region, "GB");
  assert.deepEqual(t.offers, []);
  assert.ok(t.availabilityAt);
});
test("interrupted sync resumes its persisted page; default sync never calls OMDb", async () => {
  await reset();
  const control = new AbortController();
  const pages: string[] = [];
  globalThis.fetch = async (input) => {
    const u = new URL(String(input));
    pages.push(u.pathname + ":" + u.searchParams.get("page"));
    if (pages.length === 2) {
      control.abort();
      throw new DOMException("cancel", "AbortError");
    }
    return json({ results: [], total_pages: 10 });
  };
  await assert.rejects(
    sync(
      { ...config, providers: [], omdb: "example" },
      [],
      control.signal,
      () => {},
    ),
    { name: "AbortError" },
  );
  const checkpoint = await getPref<any>("sync:CA:0", null);
  assert.equal(checkpoint.pages["movie:0"], 2);
  globalThis.fetch = async (input) => {
    const u = new URL(String(input));
    pages.push(u.pathname + ":" + u.searchParams.get("page"));
    assert.equal(u.hostname, "api.themoviedb.org");
    return json({ results: [], total_pages: 10 });
  };
  await sync(
    { ...config, providers: [], omdb: "example" },
    [],
    new AbortController().signal,
    () => {},
  );
  assert.ok(pages.includes("/3/discover/movie:2"));
  assert.equal((await getPref<any>("sync:CA:0", null)).pages["movie:0"], 4);
});
test("daily OMDb budget stops network; HTTP 429 pauses later requests durably", async () => {
  await reset();
  await insert(fresh());
  await setPref("quota", {
    day: new Date().toISOString().slice(0, 10),
    tmdb: 0,
    omdb: 900,
    pauseTmdb: 0,
    pauseOmdb: 0,
  });
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return json({});
  };
  await assert.rejects(
    enrich(
      fresh(),
      { ...config, omdb: "example" },
      new AbortController().signal,
    ),
    /daily budget/,
  );
  assert.equal(calls, 0);
  await reset();
  globalThis.fetch = async () => {
    calls++;
    return json({}, 429, { "Retry-After": "60" });
  };
  await assert.rejects(
    searchRemote("test", config, new AbortController().signal),
    /rate limited/,
  );
  await assert.rejects(
    searchRemote("test2", config, new AbortController().signal),
    /paused until/,
  );
  assert.equal(calls, 1);
});
test("transient service failure retries with bounded backoff; cancellation makes no requests", async () => {
  await reset();
  let calls = 0;
  globalThis.fetch = async () =>
    ++calls < 2 ? json({}, 503) : json({ results: [] });
  await searchRemote("test", config, new AbortController().signal);
  assert.equal(calls, 2);
  const control = new AbortController();
  control.abort();
  await assert.rejects(searchRemote("cancel", config, control.signal), {
    name: "AbortError",
  });
  assert.equal(calls, 2);
});
test("sync records real weekly trending IDs independently from discovery", async () => {
  await reset();
  await setPref("sync:trendingAt", 0);
  const paths: string[] = [];
  globalThis.fetch = async (input) => {
    const u = new URL(String(input));
    paths.push(u.pathname);
    if (u.pathname.includes("/trending/"))
      return json({
        results: [{ id: 42, title: "Trending", name: "Trending" }],
      });
    if (u.pathname.includes("/discover/"))
      return json({ results: [], total_pages: 1 });
    if (u.pathname.endsWith("/watch/providers")) return json({ results: {} });
    return json({ id: 42, title: "Trending", name: "Trending" });
  };
  await sync(config, [], new AbortController().signal, () => {});
  assert.deepEqual(await getPref("sync:trending", []), ["movie:42", "tv:42"]);
  assert.ok(paths.includes("/3/trending/movie/week"));
  assert.ok(paths.includes("/3/trending/tv/week"));
});
test("automatic ratings enrichment requires explicit permission and prioritizes visible IDs", async () => {
  await reset();
  await insert(fresh());
  await insert({
    ...fresh(),
    id: "movie:2",
    tmdbId: 2,
    name: "Visible",
    imdbId: "tt7654321",
  });
  const lookups: string[] = [];
  globalThis.fetch = async (input) => {
    const u = new URL(String(input));
    if (u.hostname === "www.omdbapi.com") {
      lookups.push(u.searchParams.get("i")!);
      return json({
        Response: "True",
        imdbRating: "8.4",
        imdbVotes: "100",
        Ratings: [],
      });
    }
    return json({ results: [], total_pages: 1 });
  };
  await sync(
    { ...config, omdb: "example" },
    ["movie:2"],
    new AbortController().signal,
    () => {},
  );
  assert.deepEqual(lookups, []);
  await sync(
    { ...config, omdb: "example", omdbIndexAllowed: true },
    ["movie:2"],
    new AbortController().signal,
    () => {},
  );
  assert.deepEqual(lookups, ["tt7654321", "tt1234567"]);
  assert.equal((await allTitles()).find((t) => t.id === "movie:2")?.imdb, 8.4);
});
test("duplicate in-flight requests with one cancellation owner share the network result", async () => {
  await reset();
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return json({ results: [] });
  };
  const signal = new AbortController().signal;
  await Promise.all([
    searchRemote("same", config, signal),
    searchRemote("same", config, signal),
  ]);
  assert.equal(calls, 1);
});
test("single-title ratings are displayed but not indexed without permission", async () => {
  await reset();
  await insert(fresh());
  globalThis.fetch = async () =>
    json({
      Response: "True",
      imdbRating: "9.1",
      imdbVotes: "200",
      Metascore: "85",
      Ratings: [{ Source: "Rotten Tomatoes", Value: "90%" }],
    });
  const detailed = await enrich(
    fresh(),
    { ...config, omdb: "example" },
    new AbortController().signal,
  );
  assert.equal(detailed.imdb, 9.1);
  assert.equal(detailed.rt, 90);
  const cached = (await allTitles())[0];
  assert.equal(cached.imdb, null);
  assert.equal(cached.rt, null);
  assert.equal(cached.ratingsAt, 0);
});
test("clearing during an in-flight request prevents catalog repopulation", async () => {
  await reset();
  let release!: (r: Response) => void;
  let started!: () => void;
  const ready = new Promise<void>((r) => {
    started = r;
  });
  globalThis.fetch = async () => {
    started();
    return new Promise<Response>((r) => {
      release = r;
    });
  };
  const pending = searchRemote("pending", config, new AbortController().signal);
  await ready;
  await clearCatalog();
  release(
    json({ results: [{ id: 77, title: "Late result", media_type: "movie" }] }),
  );
  await assert.rejects(pending, { name: "AbortError" });
  assert.deepEqual(await allTitles(), []);
});
test("manual forced enrichment bypasses persisted metadata and availability TTLs", async () => {
  await reset();
  await insert(fresh());
  const paths: string[] = [];
  globalThis.fetch = async (input) => {
    const u = new URL(String(input));
    paths.push(u.pathname);
    return u.pathname.endsWith("/watch/providers")
      ? json({
          results: {
            CA: {
              flatrate: [{ provider_id: 9 }, { provider_id: 119 }],
              rent: [{ provider_id: 10 }],
            },
          },
        })
      : json({
          id: 1,
          title: "Refreshed",
          external_ids: { imdb_id: "tt1234567" },
        });
  };
  const t = await enrich(fresh(), config, new AbortController().signal, true);
  assert.equal(t.name, "Refreshed");
  assert.equal(paths.length, 2);
  assert.deepEqual(t.offers, [
    { provider: 119, type: "flatrate" },
    { provider: 10, type: "rent" },
  ]);
});
test("cached provider aliases migrate and deduplicate without changing offer types", async () => {
  await reset();
  await insert({
    ...fresh(),
    offers: [
      { provider: 9, type: "flatrate" },
      { provider: 119, type: "flatrate" },
      { provider: 10, type: "rent" },
    ],
  });
  assert.deepEqual((await allTitles())[0].offers, [
    { provider: 119, type: "flatrate" },
    { provider: 10, type: "rent" },
  ]);
});
