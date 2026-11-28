import type { Context } from "./context";
import type { Title } from "./types";
import { getPref, setPref } from "./catalog";
import { providers } from "./providers";
import { companionInstalled, openInCompanion } from "./companion";
import { resolveTitleLinks, validateTitleLink } from "./title-links";

const trials = [
  [8, "Klaus", "https://www.netflix.com/ca/title/80183187"],
  [
    119,
    "The Tomorrow War",
    "https://www.primevideo.com/detail/0L8V88NU7CFYRKM857QDN2O5B4?tr=ca",
  ],
  [
    337,
    "WALL-E",
    "https://www.disneyplus.com/en-ca/browse/entity-280395a4-d5ef-4dd0-bd09-d91c31593d3d",
  ],
] as const;

// These are direct links to the three official Canadian listings, independent of catalog availability.
export function renderTrialLinks(parent: HTMLElement, ctx: Context) {
  if (!companionInstalled() || ctx.config.region !== "CA") return;
  const section = document.createElement("section");
  section.className = "home-apps";
  section.innerHTML =
    "<h2>Try a movie link</h2><p>Choose a title, then press your remote’s HomeTV Back shortcut to return here. Your provider shows its current offer.</p>";
  const row = document.createElement("div");
  row.className = "app-tiles";
  for (const [id, name, url] of trials) {
    const p = providers.find((p) => p.id === id)!;
    const btn = document.createElement("button");
    btn.className = "app-tile";
    btn.style.setProperty("--brand", p.color);
    btn.dataset.focus = "try-" + id;
    const title = document.createElement("strong");
    title.textContent = name;
    const service = document.createElement("span");
    service.textContent = p.name;
    btn.append(title, service);
    btn.onclick = () => {
      btn.focus();
      void openInCompanion(id, url).catch((e) => ctx.notice(e.message));
    };
    row.append(btn);
  }
  section.append(row);
  parent.prepend(section);
}

type Link = { provider: number; url: string };
export function bindTitleLaunch(
  ctx: Context,
  title: Title,
  recent: () => void,
  signal: AbortSignal,
) {
  if (!companionInstalled()) return;
  const choices = providers.filter(
    (p) => p.separateWindow && ctx.config.providers.includes(p.id),
  );
  if (!choices.length) return;
  const root = ctx.root;
  const section = document.createElement("section");
  section.className = "availability title-links";
  section.innerHTML = `<h2>Open this title</h2>
    <label>Service <select id="title-link-provider" data-focus="title-link-provider"></select></label>
    <button type="button" id="open-title-link" data-focus="open-title-link">Open title page</button>
    <p role="status" class="catalog-note"></p>
    <label>Official title URL <input id="title-link-url" type="url" data-focus="title-link-url" placeholder="Paste the provider’s movie or show link"></label>
    <button type="button" id="save-title-link" data-focus="save-title-link">Save link</button>`;
  root.querySelector(".availability")!.before(section);
  const select = section.querySelector("select")!;
  const input = section.querySelector("input")!;
  const status = section.querySelector("p")!;
  const open = section.querySelector<HTMLButtonElement>("#open-title-link")!;
  const save = section.querySelector<HTMLButtonElement>("#save-title-link")!;
  const key = "manual-links:" + ctx.config.region + ":" + title.id;
  let lookedUp: Link[] | undefined;
  const fresh =
    title.region === ctx.config.region &&
    title.availabilityAt > Date.now() - ctx.config.availabilityDays * 86400000;
  const included = new Set(
    (fresh ? title.offers : [])
      .filter(
        (o) =>
          ["ads", "free", "flatrate"].includes(o.type) &&
          ctx.config.providers.includes(o.provider),
      )
      .map((o) => o.provider),
  );
  for (const p of choices) select.add(new Option(p.name, String(p.id)));
  const firstIncluded = choices.find((p) => included.has(p.id));
  if (firstIncluded) select.value = String(firstIncluded.id);
  const storage = (id: number) => key + ":" + id;
  const current = () => section.isConnected && !signal.aborted;
  let formVersion = 0;
  input.oninput = () => { formVersion++; };
  async function showSaved() {
    const version = ++formVersion;
    input.value = "";
    const id = Number(select.value);
    const saved = await getPref(storage(id), "");
    if (!current() || version !== formVersion || id !== Number(select.value)) return;
    input.value = saved;
    status.textContent = saved
      ? "Your saved title link is ready."
      : ctx.config.watchmode
        ? "HomeTV can look up the title link when you open it."
        : "Paste this title’s official URL, or add a Watchmode key in Settings for automatic lookup.";
  }
  const report = (e: unknown) => {
    if (current())
      status.textContent =
        e instanceof Error ? e.message : "Title link unavailable.";
  };
  void showSaved().catch(report);
  select.onchange = () => void showSaved().catch(report);
  save.onclick = async () => {
    try {
      const id = Number(select.value);
      const value = input.value.trim();
      const url = validateTitleLink(id, value);
      if (value && !url)
        throw new Error(
          "Use a movie or show URL from the selected service’s official website.",
        );
      await setPref(storage(id), url ?? "");
      if (current())
        status.textContent = url
          ? "Title link saved."
          : "Saved title link removed.";
    } catch (e) {
      report(e);
    }
  };
  let busy = false;
  async function launch(id: number) {
    if (busy) return;
    busy = true;
    try {
      select.value = String(id);
      let url = validateTitleLink(id, await getPref(storage(id), ""));
      if (!url && ctx.config.watchmode) {
        status.textContent = "Looking up the regional title link…";
        lookedUp ??= await resolveTitleLinks(
          title,
          ctx.config.region,
          ctx.config.watchmode,
          signal,
        );
        url = lookedUp.find((link) => link.provider === id)?.url ?? null;
      }
      if (!current()) return;
      if (!url) {
        input.focus();
        throw new Error(
          "No direct link is available. Paste this movie’s official title URL and choose Save link.",
        );
      }
      await openInCompanion(id, url);
      recent();
      if (ctx.page === "Details" && ctx.selected === title.id)
        ctx.returnToPoster();
    } catch (e) {
      report(e);
    } finally {
      busy = false;
    }
  }
  open.onclick = () => void launch(Number(select.value));
  const availability = root.querySelector<HTMLElement>(".offer-list")!;
  const returnHint = availability.previousElementSibling;
  if (returnHint)
    returnHint.textContent =
      "Use your HomeTV Back shortcut to return to this poster.";
  for (const link of availability.querySelectorAll<HTMLAnchorElement>(
    "a[data-open-provider]",
  )) {
    const p = choices.find((p) => p.url === link.href);
    if (!p) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = link.className;
    button.dataset.focus = link.dataset.focus;
    button.append(...Array.from(link.childNodes));
    const label = button.querySelector("b");
    if (label) label.textContent = "Open title ↗";
    button.onclick = () => void launch(p.id);
    link.replaceWith(button);
  }
  if (ctx.config.watchmode) {
    const credit = document.createElement("a");
    credit.textContent = "Title link lookup by Watchmode";
    credit.href = "https://www.watchmode.com/";
    credit.target = "_blank";
    credit.rel = "noopener";
    credit.dataset.focus = "watchmode-credit";
    section.append(credit);
  }
  // The primary action can skip the service selector only for an unambiguous included offer.
  const watch = root.querySelector<HTMLButtonElement>("#watch-now")!;
  watch.addEventListener(
    "click",
    (event) => {
      if (!firstIncluded) return;
      event.stopImmediatePropagation();
      if (included.size === 1) void launch(firstIncluded.id);
      else {
        select.focus();
        status.textContent =
          "Choose a service, then open its title page. Other offers are listed below.";
      }
    },
    true,
  );
}
