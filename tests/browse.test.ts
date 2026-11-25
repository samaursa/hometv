import { test } from "node:test";
import assert from "node:assert/strict";
import { filterTitles, catalogVisibleTitle } from "../src/browse";
import type { Title, Config } from "../src/types";
const config: Config = {
  region: "CA",
  tmdb: "",
  omdb: "",
  providers: [8],
  metadataDays: 7,
  availabilityDays: 7,
  ratingsDays: 30,
  maxTitles: 500,
};
const prefs = { watched: [], watchlist: [] };
const title = (id: string, overrides: Partial<Title> = {}): Title => ({
  id,
  tmdbId: Number(id),
  kind: "movie",
  name: "Title " + id,
  date: "2025-01-01",
  synopsis: "",
  poster: "",
  backdrop: "",
  genres: ["Drama"],
  runtime: 100,
  cast: [],
  language: "en",
  popularity: 5,
  tmdb: 7,
  tmdbVotes: 1,
  imdbId: "",
  imdb: 8,
  imdbVotes: 1000,
  rt: 85,
  meta: null,
  trailer: "",
  offers: [{ provider: 8, type: "flatrate" }],
  region: "CA",
  availabilityAt: Date.now(),
  added: 1,
  detailsAt: 0,
  ratingsAt: 0,
  ...overrides,
});
test("missing external ratings sort after known ratings in either direction", () => {
  const list = [
    title("1", { imdb: null }),
    title("2", { imdb: 4 }),
    title("3", { imdb: 9 }),
  ];
  assert.deepEqual(
    filterTitles(list, { sort: "imdb-asc" }, config, prefs).map((t) => t.id),
    ["2", "3", "1"],
  );
  assert.deepEqual(
    filterTitles(list, { sort: "imdb-desc" }, config, prefs).map((t) => t.id),
    ["3", "2", "1"],
  );
  assert.deepEqual(
    list.map((t) => t.id),
    ["1", "2", "3"],
  );
});
test("paid Prime-style offers are excluded by default and require an explicit filter", () => {
  const list = [
    title("1", { offers: [{ provider: 8, type: "rent" }] }),
    title("2"),
    title("3", { offers: [{ provider: 8, type: "ads" }] }),
  ];
  assert.deepEqual(
    filterTitles(list, {}, config, prefs).map((t) => t.id),
    ["2", "3"],
  );
  assert.deepEqual(
    filterTitles(list, { offer: "rent" }, config, prefs).map((t) => t.id),
    ["1"],
  );
});
test("all combined filters apply without substituting TMDB for missing IMDb", () => {
  const list = [
    title("1"),
    title("2", { imdb: null, tmdb: 10 }),
    title("3", { kind: "tv" }),
    title("4", { language: "fr" }),
    title("5", { date: "" }),
  ];
  assert.deepEqual(
    filterTitles(
      list,
      {
        kind: "movie",
        language: "en",
        yearFrom: "2020",
        imdb: "7",
        rt: "80",
        votes: "900",
        watched: "no",
        watchlist: "yes",
      },
      config,
      { ...prefs, watchlist: ["1", "2", "3", "4", "5"] },
    ).map((t) => t.id),
    ["1"],
  );
});
test("availability requires the configured region and an enabled provider", () => {
  const list = [
    title("1", { region: "US" }),
    title("2", { offers: [{ provider: 119, type: "flatrate" }] }),
    title("3", { offers: [] }),
    title("4"),
  ];
  assert.deepEqual(
    filterTitles(list, {}, config, prefs).map((t) => t.id),
    ["4"],
  );
});
test("known zero ratings are data and absent release dates sort last", () => {
  const list = [
    title("1", { date: "", imdb: null }),
    title("2", { date: "2020-01-01", imdb: 0 }),
    title("3", { date: "2025-01-01" }),
  ];
  assert.deepEqual(
    filterTitles(list, { sort: "date-asc" }, config, prefs).map((t) => t.id),
    ["2", "3", "1"],
  );
  assert.deepEqual(
    filterTitles(list, { sort: "imdb-asc" }, config, prefs).map((t) => t.id),
    ["2", "3", "1"],
  );
});
test("saved lists retain titles with missing or expired availability unless explicitly filtered", () => {
  const list = [
    title("1", { offers: [] }),
    title("2", { region: "US" }),
    title("3", { availabilityAt: 1 }),
    title("4"),
  ];
  assert.deepEqual(
    filterTitles(list, {}, config, prefs, true).map((t) => t.id),
    ["1", "2", "3", "4"],
  );
  assert.deepEqual(
    filterTitles(list, { provider: "8" }, config, prefs, true).map((t) => t.id),
    ["4"],
  );
  assert.deepEqual(
    filterTitles(list, {}, config, prefs).map((t) => t.id),
    ["4"],
  );
});
test("personal OMDb detail results never become indexed browsing ratings", () => {
  const base = title("1", {
    imdb: null,
    rt: null,
    imdbVotes: null,
    meta: null,
    ratingsAt: 0,
  });
  const enriched = title("1", {
    imdb: 9,
    rt: 99,
    ratingsAt: Date.now(),
    runtime: 144,
  });
  const safe = catalogVisibleTitle(enriched, base, config);
  assert.equal(safe.imdb, null);
  assert.equal(safe.rt, null);
  assert.equal(safe.ratingsAt, 0);
  assert.equal(safe.runtime, 144);
  assert.equal(catalogVisibleTitle(enriched, undefined, config).imdb, null);
  assert.equal(
    catalogVisibleTitle(enriched, base, { ...config, omdbIndexAllowed: true })
      .imdb,
    9,
  );
});
