import { providers } from "./providers";
/** Whitelist import fields; never import credentials or arbitrary object properties. */
export function validateImport(raw: unknown) {
  if (!raw || typeof raw !== "object")
    throw new Error("Invalid HomeTV backup.");
  const obj = raw as Record<string, unknown>;
  if (
    obj.version !== 1 ||
    obj.app !== "HomeTV" ||
    !obj.prefs ||
    typeof obj.prefs !== "object" ||
    !obj.config ||
    typeof obj.config !== "object"
  )
    throw new Error("Unsupported HomeTV backup.");
  const p = obj.prefs as Record<string, unknown>,
    c = obj.config as Record<string, unknown>;
  const ids = (key: string) => {
    const v = p[key];
    if (
      !Array.isArray(v) ||
      v.length > 50000 ||
      !v.every((s) => typeof s === "string" && /^(movie|tv):\d+$/.test(s))
    )
      throw new Error(`Invalid ${key} list.`);
    return [...new Set(v)] as string[];
  };
  const strings = (key: string) => {
    const v = p[key];
    if (
      !Array.isArray(v) ||
      v.length > 30 ||
      !v.every((s) => typeof s === "string" && s.length < 100)
    )
      throw new Error(`Invalid ${key}.`);
    return [...new Set(v)] as string[];
  };
  const number = (value: unknown, min: number, max: number) => {
    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      value < min ||
      value > max
    )
      throw new Error("Invalid numeric preference.");
    return value;
  };
  if (
    typeof c.region !== "string" ||
    !/^[A-Z]{2}$/.test(c.region) ||
    !Array.isArray(c.providers) ||
    !c.providers.every(
      (v) => typeof v === "number" && providers.some((p) => p.id === v),
    )
  )
    throw new Error("Invalid country or provider selection.");
  if (!p.filters || typeof p.filters !== "object" || Array.isArray(p.filters))
    throw new Error("Invalid filter preferences.");
  const filters = JSON.parse(JSON.stringify(p.filters)) as Record<
    string,
    unknown
  >;
  if (JSON.stringify(filters).length > 20000)
    throw new Error("Filters are too large.");
  const allowedFields = [
    "query",
    "kind",
    "provider",
    "genre",
    "yearFrom",
    "yearTo",
    "imdb",
    "rt",
    "votes",
    "language",
    "offer",
    "watched",
    "watchlist",
    "sort",
  ];
  for (const [page, values] of Object.entries(filters)) {
    if (
      ![
        "Discover",
        "Movies",
        "TV Shows",
        "Watchlist",
        "Recently Opened",
      ].includes(page) ||
      !values ||
      typeof values !== "object" ||
      Array.isArray(values)
    )
      throw new Error("Invalid filter screen.");
    for (const [key, value] of Object.entries(values)) {
      if (
        !allowedFields.includes(key) ||
        typeof value !== "string" ||
        value.length > 300
      )
        throw new Error("Invalid filter value.");
    }
  }
  for (const key of ["__proto__", "constructor", "prototype"])
    if (Object.prototype.hasOwnProperty.call(filters, key))
      throw new Error("Invalid filter keys.");
  return {
    prefs: {
      watchlist: ids("watchlist"),
      watched: ids("watched"),
      favorites: ids("favorites"),
      recent: ids("recent"),
      rails: strings("rails"),
      hidden: strings("hidden"),
      filters,
      scale: number(p.scale, 0.75, 1.5),
      repeatMs: number(p.repeatMs, 90, 500),
    },
    config: {
      region: c.region,
      providers: c.providers as number[],
      metadataDays: number(c.metadataDays, 1, 365),
      availabilityDays: number(c.availabilityDays, 1, 90),
      ratingsDays: number(c.ratingsDays, 1, 365),
      maxTitles: number(c.maxTitles, 100, 20000),
    },
  };
}
