import { test } from "node:test";
import assert from "node:assert/strict";
import { validateImport } from "../src/preferences";
function backup() {
  return {
    app: "HomeTV",
    version: 1,
    config: {
      region: "CA",
      providers: [8],
      metadataDays: 7,
      availabilityDays: 1,
      ratingsDays: 30,
      maxTitles: 1000,
      tmdb: "untrusted",
      omdb: "untrusted",
      omdbIndexAllowed: true,
    },
    prefs: {
      watchlist: ["movie:1", "movie:1"],
      watched: [],
      favorites: [],
      recent: [],
      rails: ["Trending Now"],
      hidden: [],
      filters: { Discover: { sort: "imdb-desc" } },
      scale: 1,
      repeatMs: 150,
    },
  };
}
test("preference backup whitelists credentials and indexing permission, deduplicates lists", () => {
  const result = validateImport(backup());
  assert.deepEqual(result.prefs.watchlist, ["movie:1"]);
  assert.equal("tmdb" in result.config, false);
  assert.equal("omdb" in result.config, false);
  assert.equal("omdbIndexAllowed" in result.config, false);
});
test("invalid backup rejects before any caller mutation", () => {
  for (const change of [
    (b: any) => (b.version = 2),
    (b: any) => (b.prefs.watchlist = ["https://example.com"]),
    (b: any) => (b.prefs.scale = Infinity),
    (b: any) => (b.config.region = "Canada"),
    (b: any) => (b.config.providers = [-10]),
    (b: any) => (b.prefs.filters.Discover.query = { bad: true }),
  ]) {
    const b = backup();
    change(b);
    assert.throws(() => validateImport(b));
  }
});
test("nested prototype filter input is rejected", () => {
  const b = backup();
  b.prefs.filters = JSON.parse('{"Discover":{"__proto__":"bad"}}');
  assert.throws(() => validateImport(b));
});
