import { bindTitleLaunch, renderTrialLinks } from "./title-launch";
import type { Title, Config } from "./types";
import type { Context } from "./context";
import { providers } from "./providers";
import { enrich, searchRemote, titleById } from "./catalog";

export const rails = [
  "Trending Now",
  "Highest Rated on IMDb",
  "Highest Rated on Rotten Tomatoes",
  "Recently Released Movies",
  "Recently Released TV Shows",
  "Popular on Netflix",
  "Popular on Prime Video",
  "Popular on Disney+",
  "Free to Watch",
  "My Watchlist",
  "Recently Opened",
];
export interface Filters {
  query?: string;
  kind?: string;
  provider?: string;
  genre?: string;
  yearFrom?: string;
  yearTo?: string;
  imdb?: string;
  rt?: string;
  votes?: string;
  language?: string;
  offer?: string;
  watched?: string;
  watchlist?: string;
  sort?: string;
}
type Membership = { watched: string[]; watchlist: string[] };
export function filterTitles(
  titles: Title[],
  f: Filters,
  config: Config,
  prefs: Membership,
  retainUnavailable = false,
): Title[] {
  const number = (value: string | undefined) =>
    value?.trim() ? Number(value) : null;
  const result = titles.filter((t) => {
    const year = Number(t.date.slice(0, 4));
    if (
      f.query &&
      !t.name.toLocaleLowerCase().includes(f.query.toLocaleLowerCase())
    )
      return false;
    if (f.kind && t.kind !== f.kind) return false;
    if (f.genre && !t.genres.includes(f.genre)) return false;
    if (f.language && t.language !== f.language) return false;
    if (f.yearFrom && (!year || year < Number(f.yearFrom))) return false;
    if (f.yearTo && (!year || year > Number(f.yearTo))) return false;
    for (const [value, minimum] of [
      [t.imdb, number(f.imdb)],
      [t.rt, number(f.rt)],
      [t.imdbVotes, number(f.votes)],
    ])
      if (minimum !== null && (value === null || value < minimum)) return false;
    if (f.watched && prefs.watched.includes(t.id) !== (f.watched === "yes"))
      return false;
    if (
      f.watchlist &&
      prefs.watchlist.includes(t.id) !== (f.watchlist === "yes")
    )
      return false;
    // Unknown availability is never inferred to be included in a subscription.
    const fresh =
      t.availabilityAt > 0 &&
      Date.now() - t.availabilityAt <= config.availabilityDays * 86400000;
    const permitted =
      t.region === config.region && fresh
        ? t.offers.filter((o) => config.providers.includes(o.provider))
        : [];
    if (
      !(retainUnavailable && !f.provider && !f.offer) &&
      !permitted.some(
        (o) =>
          (!f.provider || o.provider === Number(f.provider)) &&
          (f.offer === "all" ||
            (f.offer
              ? o.type === f.offer
              : ["flatrate", "free", "ads"].includes(o.type))),
      )
    )
      return false;
    return true;
  });
  const sort = f.sort || "popularity-desc";
  const descending = sort.endsWith("-desc");
  const key = sort.replace(/-(asc|desc)$/, "");
  return result.sort((a, b) => {
    const value = (t: Title): string | number | null =>
      key === "name"
        ? t.name
        : key === "date"
          ? t.date || null
          : key === "added"
            ? t.added
            : key === "votes"
              ? t.imdbVotes
              : key === "runtime"
                ? t.runtime
                : key === "imdb"
                  ? t.imdb
                  : key === "rt"
                    ? t.rt
                    : key === "tmdb"
                      ? t.tmdb
                      : key === "meta"
                        ? t.meta
                        : t.popularity;
    const av = value(a),
      bv = value(b);
    if (av === null && bv === null) return a.id.localeCompare(b.id);
    if (av === null) return 1;
    if (bv === null) return -1;
    const comparison =
      typeof av === "string" && typeof bv === "string"
        ? av.localeCompare(bv)
        : Number(av) - Number(bv);
    return comparison
      ? descending
        ? -comparison
        : comparison
      : a.id.localeCompare(b.id);
  });
}
const escape = (value: unknown) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ]!,
  );
const picture = (path: string, size = "w342") =>
  /^https:\/\/image\.tmdb\.org\/t\/p\/(?:w\d+|original)\/[\w.-]+$/.test(path)
    ? path
    : /^\/[\w.-]+$/.test(path)
      ? `https://image.tmdb.org/t/p/${size}${path}`
      : "";
const score = (n: number | null, suffix = "") =>
  n === null ? "Unavailable" : `${n}${suffix}`;
function card(t: Title, prefix = "") {
  return `<button class="poster-card" data-title="${escape(t.id)}" data-focus="title-${escape(prefix)}${escape(t.id)}" aria-label="Details for ${escape(t.name)}"><span class="poster-art">${t.poster ? `<img src="${picture(t.poster)}" loading="lazy" decoding="async" alt="">` : `<span class="poster-placeholder">${escape(t.name)}</span>`}<span class="kind-badge">${t.kind === "movie" ? "FILM" : "SERIES"}</span></span><strong>${escape(t.name)}</strong><span class="card-meta">${escape(t.date.slice(0, 4) || "Date unavailable")}<span>${t.imdb === null ? "TMDB " + score(t.tmdb) : "IMDb " + score(t.imdb)}</span></span></button>`;
}
function apps(ctx: Context) {
  return `<div class="app-tiles">${providers
    .filter((p) => ctx.config.providers.includes(p.id))
    .map(
      (p) =>
        `<a data-focus="app-${p.id}" class="app-tile" href="${escape(p.url)}" target="_blank" rel="noopener" style="--brand:${p.color}"><strong>${escape(p.name)}</strong><span>OPEN APP ↗</span></a>`,
    )
    .join("")}</div>`;
}
let request: AbortController | undefined;
let searchTimer: ReturnType<typeof setTimeout> | undefined;
let page = 0;
let pageKey = "";
const pageSize = 48;
let detailSession:
  | { id: string; attempted: boolean; transient?: Title; links: AbortController }
  | undefined;
export function catalogVisibleTitle(
  updated: Title,
  previous: Title | undefined,
  config: Config,
): Title {
  if (config.omdbIndexAllowed) return updated;
  return {
    ...updated,
    imdb: previous?.imdb ?? null,
    imdbVotes: previous?.imdbVotes ?? null,
    rt: previous?.rt ?? null,
    meta: previous?.meta ?? null,
    ratingsAt: previous?.ratingsAt ?? 0,
  };
}
export function cancelBrowse(): void {
  request?.abort();
  request = undefined;
  clearTimeout(searchTimer);
  detailSession?.links.abort();
  detailSession = undefined;
}
export function renderBrowse(ctx: Context): void {
  clearTimeout(searchTimer);
  if (ctx.page === "Details") {
    if (detailSession && detailSession.id !== ctx.selected) cancelBrowse();
    renderDetails(ctx);
    return;
  }
  request?.abort();
  request = undefined;
  detailSession?.links.abort();
  detailSession = undefined;
  if (ctx.page === "Home") {
    renderHome(ctx);
    return;
  }
  renderCatalog(ctx);
}
function bindCards(ctx: Context) {
  ctx.root
    .querySelectorAll<HTMLButtonElement>("[data-title]")
    .forEach((b) => (b.onclick = () => { b.focus({preventScroll:true}); ctx.go("Details", b.dataset.title); }));
}
function renderHome(ctx: Context) {
  const available = filterTitles(ctx.titles, {}, ctx.config, ctx.prefs);
  const first = available[0];
  ctx.root.innerHTML = `<section class="home-hero ${first?.backdrop ? "with-backdrop" : ""}" ${first?.backdrop ? `style="--hero:url('${picture(first.backdrop, "w1280")}')"` : ""}><div class="hero-copy"><h1>${first ? escape(first.name) : "Your streaming apps"}</h1><p>${first ? escape(first.synopsis) : "Connect TMDB to browse movies and shows available on your services."}</p><div class="hero-actions">${first ? `<button class="primary" data-focus="hero-details" data-title="${escape(first.id)}">Explore title <span>→</span></button>` : `<button class="primary" data-focus="hero-setup" id="home-setup">Set up discovery <span>→</span></button>`}<button data-focus="hero-apps" id="home-apps">Streaming apps</button></div></div></section><section class="home-apps"><div class="section-heading"><h2>Your streaming apps</h2><button class="text-button" id="manage-apps" data-focus="manage-apps">Manage services →</button></div>${apps(ctx) || '<p class="muted">Select your streaming services in Settings to see them here.</p>'}</section><div id="home-rails"></div>`;
  ctx.root
    .querySelector("#home-setup")
    ?.addEventListener("click", () => ctx.go("Settings"));
  ctx.root
    .querySelector("#home-apps")
    ?.addEventListener("click", () => ctx.go("Streaming Apps"));
  ctx.root
    .querySelector("#manage-apps")
    ?.addEventListener("click", () => ctx.go("Settings"));
  const host = ctx.root.querySelector<HTMLElement>("#home-rails")!;
  let rendered = 0;
  for (const rail of ctx.prefs.rails.length ? ctx.prefs.rails : rails) {
    if (ctx.prefs.hidden.includes(rail)) continue;
    let items: Title[] = [];
    if (rail === "My Watchlist")
      items = ctx.titles.filter((t) => ctx.prefs.watchlist.includes(t.id));
    else if (rail === "Recently Opened")
      items = ctx.prefs.recent
        .map((id) => ctx.titles.find((t) => t.id === id))
        .filter((t): t is Title => !!t);
    else if (rail === "Trending Now")
      items = ctx.trending
        .map((id) => available.find((t) => t.id === id))
        .filter((t): t is Title => !!t);
    else {
      const f: Filters = {};
      if (rail.includes("IMDb")) f.sort = "imdb-desc";
      if (rail.includes("Rotten")) f.sort = "rt-desc";
      if (rail.includes("Recently Released")) {
        f.sort = "date-desc";
        f.kind = rail.includes("Movies") ? "movie" : "tv";
      }
      if (rail.includes("Netflix")) f.provider = "8";
      if (rail.includes("Prime")) f.provider = "119";
      if (rail.includes("Disney")) f.provider = "337";
      items = filterTitles(available, f, ctx.config, ctx.prefs);
      if (rail === "Free to Watch")
        items = items.filter((t) =>
          t.offers.some(
            (o) =>
              ctx.config.providers.includes(o.provider) &&
              ["free", "ads"].includes(o.type),
          ),
        );
      if (rail.includes("IMDb")) items = items.filter((t) => t.imdb !== null);
      if (rail.includes("Rotten")) items = items.filter((t) => t.rt !== null);
    }
    if (!items.length) continue;
    rendered++;
    host.insertAdjacentHTML(
      "beforeend",
      `<section class="content-rail"><div class="section-heading"><h2>${escape(rail)}</h2><span class="muted">${items.length} in your catalog</span></div><div class="poster-rail">${items
        .slice(0, 12)
        .map((t) => card(t, rail))
        .join("")}</div></section>`,
    );
  }
  if (!rendered)
    host.innerHTML = `<section class="discovery-callout"><h2>Build your personal catalog.</h2><p>Add a free TMDB key in Settings, then start catalog synchronization.</p></section>`;
  renderTrialLinks(host, ctx);
  bindCards(ctx);
}
function select(
  name: string,
  label: string,
  options: [string, string][],
  f: Filters,
) {
  return `<label>${label}<select data-focus="filter-${name}" name="${name}">${options.map(([v, l]) => `<option value="${escape(v)}" ${(f as any)[name] === v ? "selected" : ""}>${escape(l)}</option>`).join("")}</select></label>`;
}
function renderCatalog(ctx: Context) {
  const key = ctx.page;
  if (pageKey !== key) {
    page = 0;
    pageKey = key;
  }
  const f: Filters = { ...(ctx.prefs.filters[key] || {}) };
  if (key === "Movies") f.kind = "movie";
  if (key === "TV Shows") f.kind = "tv";
  const membership =
    key === "Watchlist"
      ? ctx.prefs.watchlist
      : key === "Recently Opened"
        ? ctx.prefs.recent
        : [];
  const missing = membership.filter(
    (id) => !ctx.titles.some((t) => t.id === id),
  );
  let source = ctx.titles;
  if (key === "Watchlist")
    source = source.filter((t) => ctx.prefs.watchlist.includes(t.id));
  if (key === "Recently Opened")
    source = source.filter((t) => ctx.prefs.recent.includes(t.id));
  const result = filterTitles(
    source,
    f,
    ctx.config,
    ctx.prefs,
    key === "Watchlist" || key === "Recently Opened",
  );
  if (key === "Recently Opened" && !f.sort)
    result.sort(
      (a, b) => ctx.prefs.recent.indexOf(a.id) - ctx.prefs.recent.indexOf(b.id),
    );
  page = Math.min(page, Math.max(0, Math.ceil(result.length / pageSize) - 1));
  const genres = [...new Set(ctx.titles.flatMap((t) => t.genres))].sort();
  const languages = [
    ...new Set(ctx.titles.map((t) => t.language).filter(Boolean)),
  ].sort();
  ctx.root.innerHTML = `<section class="catalog-page"><p class="eyebrow">YOUR PERSONAL CATALOG</p><div class="catalog-title"><h1>${escape(ctx.page)}</h1><span>${result.length} matching titles</span></div><form class="filters" id="filters"><label class="search-label">Search your catalog<input data-focus="search" name="query" type="search" value="${escape(f.query || "")}" placeholder="What are you in the mood for?" autocomplete="off"></label>${select(
    "sort",
    "Sort by",
    [
      ["popularity-desc", "Popularity"],
      ["imdb-desc", "IMDb · highest"],
      ["imdb-asc", "IMDb · lowest"],
      ["rt-desc", "Rotten Tomatoes · highest"],
      ["rt-asc", "Rotten Tomatoes · lowest"],
      ["tmdb-desc", "TMDB rating"],
      ["meta-desc", "Metacritic"],
      ["votes-desc", "IMDb vote count"],
      ["date-desc", "Release date"],
      ["added-desc", "Recently added"],
      ["name-asc", "Alphabetical"],
      ["runtime-asc", "Runtime · shortest"],
      ["runtime-desc", "Runtime · longest"],
    ],
    { sort: "popularity-desc", ...f },
  )}<button type="button" data-focus="advanced" id="advanced" aria-expanded="false">Filters +</button>${ctx.config.tmdb ? '<button type="button" data-focus="remote-search" id="remote-search">Search TMDB</button>' : ""}<div class="advanced-filters" hidden>${select("provider", "Provider", [["", "All enabled services"], ...providers.filter((p) => ctx.config.providers.includes(p.id)).map((p) => [String(p.id), p.name] as [string, string])], f)}${select(
    "kind",
    "Type",
    [
      ["", "Movies & TV"],
      ["movie", "Movies"],
      ["tv", "TV shows"],
    ],
    f,
  )}${select("genre", "Genre", [["", "All genres"], ...genres.map((g) => [g, g] as [string, string])], f)}${select(
    "offer",
    "Availability",
    [
      ["", "Included, free & ads"],
      ["flatrate", "Subscription included"],
      ["free", "Free"],
      ["ads", "Ad-supported"],
      ["rent", "Rental"],
      ["buy", "Purchase"],
      ["all", "All, including paid"],
    ],
    f,
  )}${select("language", "Original language", [["", "Any language"], ...languages.map((l) => [l, l] as [string, string])], f)}${select(
    "watched",
    "Watched",
    [
      ["", "Any"],
      ["yes", "Watched"],
      ["no", "Unwatched"],
    ],
    f,
  )}${select(
    "watchlist",
    "Watchlist",
    [
      ["", "Any"],
      ["yes", "In watchlist"],
      ["no", "Outside watchlist"],
    ],
    f,
  )}${[
    ["yearFrom", "Year from"],
    ["yearTo", "Year to"],
    ["imdb", "Minimum IMDb"],
    ["rt", "Minimum RT %"],
    ["votes", "Minimum IMDb votes"],
  ]
    .map(
      ([name, label]) =>
        `<label>${label}<input data-focus="filter-${name}" type="number" name="${name}" min="0" ${name === "imdb" ? 'max="10" step="0.1"' : name === "rt" ? 'max="100"' : ""} value="${escape((f as any)[name] || "")}"></label>`,
    )
    .join(
      "",
    )}<button data-focus="reset-filters" type="button" id="reset-filters">Reset filters</button></div></form><p class="catalog-note">Local catalog coverage is incomplete. Missing ratings appear last; availability may change. ${ctx.page === "Recently Opened" ? "These are opened titles, not playback progress." : ""}</p><p id="remote-status" role="status"></p>${missing.length ? `<div class="missing-titles"><p>${missing.length} saved title${missing.length === 1 ? " is" : "s are"} outside the current cache. Your saved list is preserved.</p><button data-focus="recover-titles" id="recover-titles" ${!ctx.config.tmdb ? "disabled" : ""}>Restore saved titles</button></div>` : ""}<div class="poster-grid">${result
    .slice(page * pageSize, (page + 1) * pageSize)
    .map((t) => card(t))
    .join(
      "",
    )}</div>${!result.length ? `<div class="empty-catalog"><h2>${ctx.titles.length ? "Nothing matches just yet." : "Your catalog starts here."}</h2><p>${ctx.titles.length ? "Try broadening your filters or refreshing availability in Settings." : "Add a TMDB key in Settings, then start synchronization to discover titles on your services."}</p><button data-focus="empty-settings" id="empty-settings">Open Settings →</button></div>` : ""}<div class="pagination"><button data-focus="previous-page" id="previous" ${page === 0 ? "disabled" : ""}>← Previous</button><span>Page ${page + 1} of ${Math.max(1, Math.ceil(result.length / pageSize))}</span><button data-focus="next-page" id="next" ${(page + 1) * pageSize >= result.length ? "disabled" : ""}>Next →</button></div></section>`;
  const form = ctx.root.querySelector<HTMLFormElement>("#filters")!;
  const commit = () => {
    const focused = (document.activeElement as HTMLElement)?.dataset.focus;
    const expanded = !(
      ctx.root.querySelector<HTMLElement>(".advanced-filters")?.hidden ?? true
    );
    ctx.prefs.filters[key] = Object.fromEntries(new FormData(form));
    page = 0;
    void ctx.save();
    ctx.refresh();
    if (expanded) {
      ctx.root.querySelector<HTMLElement>(".advanced-filters")!.hidden = false;
      ctx.root
        .querySelector("#advanced")!
        .setAttribute("aria-expanded", "true");
    }
    if (focused)
      Array.from(ctx.root.querySelectorAll<HTMLElement>("[data-focus]"))
        .find((el) => el.dataset.focus === focused)
        ?.focus();
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    commit();
  };
  form.querySelectorAll("select,input").forEach((input) =>
    input.addEventListener(
      input.tagName === "SELECT" ? "change" : "input",
      () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(commit, input.tagName === "SELECT" ? 0 : 450);
      },
    ),
  );
  ctx.root.querySelector("#advanced")!.addEventListener("click", (e) => {
    const panel = ctx.root.querySelector<HTMLElement>(".advanced-filters")!;
    panel.hidden = !panel.hidden;
    (e.currentTarget as HTMLElement).setAttribute(
      "aria-expanded",
      String(!panel.hidden),
    );
  });
  ctx.root.querySelector("#reset-filters")!.addEventListener("click", () => {
    ctx.prefs.filters[key] = {};
    page = 0;
    void ctx.save();
    ctx.refresh();
  });
  ctx.root.querySelector("#previous")!.addEventListener("click", () => {
    page--;
    ctx.refresh();
    ctx.root.querySelector<HTMLElement>(".poster-grid button")?.focus();
  });
  ctx.root.querySelector("#next")!.addEventListener("click", () => {
    page++;
    ctx.refresh();
    ctx.root.querySelector<HTMLElement>(".poster-grid button")?.focus();
  });
  ctx.root
    .querySelector("#empty-settings")
    ?.addEventListener("click", () => ctx.go("Settings"));
  ctx.root
    .querySelector("#remote-search")
    ?.addEventListener("click", async () => {
      const query = (new FormData(form).get("query") || "").toString().trim();
      const status = ctx.root.querySelector("#remote-status")!;
      if (!query) {
        status.textContent = "Enter a title to search TMDB.";
        return;
      }
      request?.abort();
      const controller = new AbortController();
      request = controller;
      status.textContent = "Searching TMDB…";
      try {
        const found = await searchRemote(query, ctx.config, controller.signal);
        if (controller.signal.aborted) return;
        for (const title of found) {
          const i = ctx.titles.findIndex((t) => t.id === title.id);
          if (i < 0) ctx.titles.push(title);
          else ctx.titles[i] = title;
        }
        await ctx.save();
        status.textContent = `Found ${found.length} titles. Availability is checked when you open details.`;
        const grid = ctx.root.querySelector(".poster-grid")!;
        grid.innerHTML = found
          .slice(0, pageSize)
          .map((t) => card(t))
          .join("");
        bindCards(ctx);
      } catch (error) {
        if (!controller.signal.aborted)
          status.textContent = `Search unavailable: ${(error as Error).message}`;
      }
    });
  ctx.root
    .querySelector("#recover-titles")
    ?.addEventListener("click", async () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      const status = ctx.root.querySelector("#remote-status")!;
      let restored = 0,
        failed = 0;
      for (const id of missing.slice(0, 12)) {
        if (controller.signal.aborted) return;
        status.textContent = `Restoring saved titles… ${restored} restored`;
        try {
          const title = await titleById(id, ctx.config, controller.signal);
          if (controller.signal.aborted) return;
          const index = ctx.titles.findIndex((t) => t.id === id);
          const catalogTitle = catalogVisibleTitle(
            title,
            index < 0 ? undefined : ctx.titles[index],
            ctx.config,
          );
          if (index < 0) ctx.titles.push(catalogTitle);
          else ctx.titles[index] = catalogTitle;
          restored++;
        } catch {
          if (controller.signal.aborted) return;
          failed++;
        }
      }
      ctx.notice(
        `${restored} saved titles restored; ${failed} unavailable. Any remaining titles can be restored in another batch.`,
      );
      ctx.refresh();
    });
  bindCards(ctx);
}
function renderDetails(ctx: Context) {
  const stored = ctx.titles.find((t) => t.id === ctx.selected);
  if (!detailSession || detailSession.id !== ctx.selected)
    detailSession = { id: ctx.selected, attempted: false, links: new AbortController() };
  const session = detailSession;
  const t = session.transient ?? stored;
  if (!t) {
    ctx.root.innerHTML =
      '<p class="empty-catalog">This title is no longer in your local catalog.</p>';
    return;
  }
  const enabled =
    t.region === ctx.config.region
      ? t.offers.filter((o) => ctx.config.providers.includes(o.provider))
      : [];
  const stale =
    !t.availabilityAt ||
    Date.now() - t.availabilityAt > ctx.config.availabilityDays * 86400000;
  const included = stale
    ? []
    : enabled.filter((o) => ["flatrate", "free", "ads"].includes(o.type));
  ctx.root.innerHTML = `<article class="details" ${t.backdrop ? `style="--hero:url('${picture(t.backdrop, "w1280")}')"` : ""}><div class="details-body">${t.poster ? `<img class="details-poster" src="${picture(t.poster, "w500")}" alt="${escape(t.name)} poster">` : ""}<div class="details-copy"><p class="eyebrow">${t.kind === "movie" ? "MOVIE" : "TV SERIES"} · ${escape(t.date.slice(0, 4) || "RELEASE DATE UNAVAILABLE")}</p><h1>${escape(t.name)}</h1><p class="details-meta">${escape(t.genres.join(" · "))}${t.runtime ? " · " + t.runtime + " min" : ""}${t.language ? " · " + escape(t.language.toUpperCase()) : ""}</p><div class="ratings"><div><span>IMDb</span><strong>${score(t.imdb)}<small> / 10</small></strong><small>${t.imdbVotes === null ? "Votes unavailable" : t.imdbVotes.toLocaleString() + " votes"}</small></div><div><span>Rotten Tomatoes</span><strong>${score(t.rt, "%")}</strong><small>Critic score</small></div><div><span>TMDB</span><strong>${score(t.tmdb)}<small> / 10</small></strong><small>${t.tmdbVotes.toLocaleString()} votes</small></div><div><span>Metacritic</span><strong>${score(t.meta)}</strong><small> / 100</small></div></div><p class="synopsis">${escape(t.synopsis || "Synopsis unavailable.")}</p><div class="details-actions"><button class="primary" data-focus="watch-now" id="watch-now" ${!included.length ? "disabled" : ""}>Watch now ↗</button><button data-focus="watchlist" id="watchlist">${ctx.prefs.watchlist.includes(t.id) ? "✓ In watchlist" : "+ Watchlist"}</button><button data-focus="watched" id="watched">${ctx.prefs.watched.includes(t.id) ? "✓ Watched" : "Mark watched"}</button><button data-focus="favorite" id="favorite">${ctx.prefs.favorites.includes(t.id) ? "♥ Favorite" : "♡ Favorite"}</button>${t.trailer ? `<a class="button" data-focus="trailer" href="${escape(t.trailer)}" target="_blank" rel="noopener">Play trailer ↗</a>` : ""}</div><section class="availability"><h2>Where to watch ${stale ? "· needs refresh " : ""}<span>${escape(ctx.config.region)}</span></h2><p class="muted">Close the provider window or tab with Ctrl+W to return here.</p><div class="offer-list">${
    enabled
      .map((o, i) => {
        const p = providers.find((p) => p.id === o.provider);
        return p
          ? `<a data-focus="offer-${i}" href="${escape(p.url)}" target="_blank" rel="noopener" class="offer" data-open-provider="true"><strong>${escape(p.name)}</strong><span>${{ flatrate: "Included with subscription", free: "Free", ads: "Free with ads", rent: "Rental · extra payment", buy: "Purchase · extra payment" }[o.type]}${stale ? " · unverified" : ""}</span><b>Open app ↗</b></a>`
          : "";
      })
      .join("") ||
    "<p>No confirmed availability on your enabled services. Refresh details or change services in Settings.</p>"
  }</div><p class="catalog-note">${t.availabilityAt ? "Availability checked " + new Date(t.availabilityAt).toLocaleDateString() : "Availability not checked yet"}. Listings can change; verify on the provider website. Availability powered by <a href="https://www.justwatch.com/" target="_blank" rel="noopener" data-focus="justwatch">JustWatch</a> via TMDB.</p></section>${t.cast.length ? `<p class="cast"><span class="muted">Cast</span> ${escape(t.cast.join(" · "))}</p>` : ""}<p id="details-status" role="status"></p><button data-focus="refresh-details" id="refresh-details">Refresh details & ratings</button></div></div></article>`;
  const toggle = (field: "watchlist" | "watched" | "favorites") => {
    const list = ctx.prefs[field];
    const i = list.indexOf(t.id);
    if (i < 0) list.push(t.id);
    else list.splice(i, 1);
    void ctx.save();
    ctx.refresh();
  };
  ctx.root
    .querySelector("#watchlist")!
    .addEventListener("click", () => toggle("watchlist"));
  ctx.root
    .querySelector("#watched")!
    .addEventListener("click", () => toggle("watched"));
  ctx.root
    .querySelector("#favorite")!
    .addEventListener("click", () => toggle("favorites"));
  const recent = () => {
    ctx.prefs.recent = [
      t.id,
      ...ctx.prefs.recent.filter((id) => id !== t.id),
    ].slice(0, 100);
    void ctx.save();
  };
  ctx.root
    .querySelectorAll("[data-open-provider]")
    .forEach((a) => a.addEventListener("click", recent));
  ctx.root.querySelector("#watch-now")!.addEventListener("click", () => {
    if (included.length === 1) {
      const provider = providers.find((p) => p.id === included[0].provider);
      if (provider) {
        const offer = Array.from(ctx.root.querySelectorAll<HTMLAnchorElement>("[data-open-provider]"))
          .find(link => link.href === provider.url);
        offer?.click();
      }
    } else {
      ctx.root.querySelector<HTMLElement>(".offer-list a")?.focus();
      ctx.notice(
        "Choose a provider below. Rental and purchase options are labeled.",
      );
    }
  });
  bindTitleLaunch(ctx,t,recent,session.links.signal);
  const load = async (force = false) => {
    session.attempted = true;
    if (!ctx.config.tmdb) {
      ctx.notice("Add your TMDB key in Settings to refresh details.");
      return;
    }
    request?.abort();
    const controller = new AbortController();
    request = controller;
    const status = ctx.root.querySelector("#details-status");
    if (status)
      status.textContent = "Updating metadata, availability and ratings…";
    try {
      const updated = await enrich(t, ctx.config, controller.signal, force);
      if (controller.signal.aborted) return;
      const index = ctx.titles.findIndex((v) => v.id === t.id);
      if (index >= 0)
        ctx.titles[index] = catalogVisibleTitle(
          updated,
          ctx.titles[index],
          ctx.config,
        );
      session.transient = updated;
      ctx.refresh();
    } catch (error) {
      if (!controller.signal.aborted && status)
        status.textContent = `Refresh unavailable: ${(error as Error).message}`;
    }
  };
  ctx.root
    .querySelector("#refresh-details")!
    .addEventListener("click", () => void load(true));
  const expired = (stamp: number, days: number) =>
    !stamp || Date.now() - stamp >= days * 86400000;
  const needsRatings =
    !!ctx.config.omdb &&
    (!t.imdbId || expired(t.ratingsAt, ctx.config.ratingsDays));
  if (
    ctx.config.tmdb &&
    (expired(t.detailsAt, ctx.config.metadataDays) ||
      t.region !== ctx.config.region ||
      stale ||
      needsRatings) &&
    !session.attempted
  ) {
    session.attempted = true;
    void load();
  }
}
