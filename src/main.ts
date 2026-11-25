import "./base.css";
import "./browse.css";
import {
  allTitles,
  clearCatalog,
  getPref,
  setPref,
  sync,
  usage,
} from "./catalog";
import { cancelBrowse, rails, renderBrowse } from "./browse";
import { canonicalProviderId, providers } from "./providers";
import { renderSetup } from "./setup";
import { bindRemote, controls, focusOn } from "./remote";
import type { Context, Prefs } from "./context";
import type { Config } from "./types";

const pages = [
  "Home",
  "Discover",
  "Movies",
  "TV Shows",
  "Watchlist",
  "Recently Opened",
  "Streaming Apps",
  "Settings",
];
const root = document.querySelector<HTMLElement>("#screen")!;
let toast = 0;
function notice(message: string) {
  const el = document.getElementById("notice")!;
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toast);
  toast = window.setTimeout(() => {
    el.hidden = true;
  }, 5500);
}
interface Installation extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: string }>;
}
let installation: Installation | null = null;
window.addEventListener("beforeinstallprompt", (ev) => {
  ev.preventDefault();
  installation = ev as Installation;
});
window.addEventListener("appinstalled", () => {
  installation = null;
  notice("HomeTV installed.");
});
async function install() {
  if (!installation) {
    notice(
      "In Chrome, open the menu and choose Cast, save, and share → Install page as app.",
    );
    return;
  }
  const event = installation;
  installation = null;
  await event.prompt();
  await event.userChoice;
}

async function boot() {
  const defaults: Config = {
    region: "CA",
    tmdb: "",
    omdb: "",
    providers: providers
      .filter((p) => [73, 538, 300, 314].includes(p.id))
      .map((p) => p.id),
    metadataDays: 30,
    availabilityDays: 3,
    ratingsDays: 30,
    maxTitles: 2500,
  };
  const initial: Prefs = {
    watchlist: [],
    recent: [],
    favorites: [],
    watched: [],
    rails: [...rails],
    hidden: [],
    filters: {},
    setup: false,
    scale: 1,
    repeatMs: 150,
  };
  const [stored, titles, trending] = await Promise.all([
    getPref("profile", { config: defaults, prefs: initial }),
    allTitles(),
    getPref<string[]>("sync:trending", []),
  ]);
  const config = { ...defaults, ...stored.config },
    prefs = { ...initial, ...stored.prefs };
  config.providers = [
    ...new Set(config.providers.map((id) => canonicalProviderId(id) ?? id)),
  ];
  const nav = document.querySelector("nav")!;
  const backstack: { page: string; selected: string }[] = [];
  const focusByScreen = new Map<string, { key: string; y: number }>();
  let task: Promise<void> | undefined, controller: AbortController | undefined;
  let timer = 0,
    lastInput = Date.now(),
    signature = JSON.stringify(config);
  const ctx: Context = {
    page: prefs.setup ? "Home" : "Setup",
    selected: "",
    config,
    prefs,
    titles,
    trending,
    root,
    go,
    back,
    save,
    refresh,
    runSync,
    resetCache,
    status: "Ready",
    install,
    notice,
  };
  function key() {
    return ctx.page + "|" + ctx.selected;
  }
  function record() {
    const el = document.activeElement as HTMLElement;
    if (el?.dataset.focus)
      focusByScreen.set(key(), { key: el.dataset.focus, y: window.scrollY });
  }
  function restore() {
    const saved = focusByScreen.get(key()),
      items = controls();
    const target =
      items.find((el) => el.dataset.focus === saved?.key) ??
      items.find((el) => root.contains(el)) ??
      items[0];
    if (saved) window.scrollTo(0, saved.y);
    else window.scrollTo(0, 0);
    focusOn(target);
  }
  function draw() {
    const scale = Math.min(1.5, Math.max(0.75, prefs.scale));
    document.documentElement.style.fontSize = `clamp(${16 * scale}px,${1.24 * scale}vw,${24 * scale}px)`;
    root.replaceChildren();
    for (const b of nav.querySelectorAll("button")) {
      if (b.textContent === ctx.page) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    }
    if (["Setup", "Streaming Apps", "Settings"].includes(ctx.page))
      renderSetup(ctx);
    else renderBrowse(ctx);
    restore();
  }
  function refresh() {
    record();
    draw();
  }
  function go(page: string, selected = "") {
    if (page === ctx.page && selected === ctx.selected) {
      refresh();
      return;
    }
    record();
    cancelBrowse();
    if (page === "Home") backstack.length = 0;
    else backstack.push({ page: ctx.page, selected: ctx.selected });
    ctx.page = page;
    ctx.selected = selected;
    draw();
  }
  function back() {
    record();
    cancelBrowse();
    const prev = backstack.pop();
    ctx.page = prev?.page ?? "Home";
    ctx.selected = prev?.selected ?? "";
    draw();
  }
  async function save() {
    const changed = JSON.stringify(config);
    if (signature !== changed) {
      controller?.abort();
      cancelBrowse();
      signature = changed;
    }
    await setPref("profile", {
      prefs: structuredClone(prefs),
      config: { ...config },
    });
    schedule();
  }
  function progress(message: string) {
    ctx.status = message;
    const node = root.querySelector("[data-sync-status]");
    if (node) node.textContent = message;
  }
  function schedule(delay = 45000) {
    clearTimeout(timer);
    if (document.hidden || !navigator.onLine || !config.tmdb || !prefs.setup)
      return;
    timer = window.setTimeout(() => {
      if (Date.now() - lastInput < 8000) {
        schedule(10000);
        return;
      }
      void runSync();
    }, delay);
  }
  async function runSync() {
    if (task) return task;
    if (!config.tmdb) {
      notice("Add a TMDB credential in Settings to sync your catalog.");
      return;
    }
    controller = new AbortController();
    const signal = controller.signal;
    const visible = Array.from(
      root.querySelectorAll<HTMLElement>("[data-title]"),
    )
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return (
          r.bottom > 0 &&
          r.top < innerHeight &&
          r.left < innerWidth &&
          r.right > 0
        );
      })
      .map((el) => el.dataset.title!);
    let nextDelay = 60000;
    task = (async () => {
      try {
        await sync(
          structuredClone(config),
          [...new Set([...visible, ...prefs.watchlist])],
          signal,
          progress,
        );
        if (!signal.aborted) {
          [ctx.titles, ctx.trending] = await Promise.all([
            allTitles(),
            getPref<string[]>("sync:trending", []),
          ]);
          if (ctx.page === "Home") refresh();
          if (ctx.page === "Settings") {
            const counts = root.querySelector("[data-sync-counts]");
            if (counts)
              counts.textContent =
                ctx.titles.length +
                " cached titles · " +
                ctx.titles.filter((t) => t.imdb !== null).length +
                " with IMDb · " +
                ctx.titles.filter((t) => t.rt !== null).length +
                " with Rotten Tomatoes";
            const detail = root.querySelector("[data-sync-usage]");
            if (detail) detail.textContent = await usage();
          }
        }
      } catch (err) {
        if (!signal.aborted) {
          progress(
            err instanceof Error ? err.message : "Catalog refresh failed.",
          );
          nextDelay = 15 * 60000;
          notice(ctx.status);
        }
      } finally {
        task = undefined;
        controller = undefined;
        schedule(nextDelay);
      }
    })();
    return task;
  }
  async function resetCache() {
    controller?.abort();
    cancelBrowse();
    await task;
    clearTimeout(timer);
    await clearCatalog();
    ctx.titles = [];
    progress("Downloaded catalog cleared.");
    refresh();
    notice(ctx.status);
  }
  for (const page of pages) {
    const button = document.createElement("button");
    button.textContent = page;
    button.dataset.focus = "nav-" + page;
    button.onclick = () => go(page);
    nav.append(button);
  }
  document.querySelector<HTMLAnchorElement>(".brand")!.onclick = (e) => {
    e.preventDefault();
    go("Home");
  };
  for (const type of ["keydown", "pointerdown", "wheel"])
    window.addEventListener(
      type,
      () => {
        lastInput = Date.now();
      },
      { passive: true },
    );
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) controller?.abort();
    schedule();
  });
  window.addEventListener("online", () => schedule(5000));
  window.addEventListener("offline", () => controller?.abort());
  bindRemote(
    back,
    () => go("Home"),
    () => prefs.repeatMs,
  );
  draw();
  schedule(12000);
}
boot().catch(() => {
  root.textContent =
    "HomeTV could not open local storage. Enable site storage for this address, then reload.";
});
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  void navigator.serviceWorker
    .register("./sw.js")
    .catch(() => notice("Offline installation unavailable on this origin."));
}
